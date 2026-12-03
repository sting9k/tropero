import { isTroperoError, messageMarker, systemClock, wrapMessage, type Clock, type MessageId, type SessionId } from "@tropero/core";
import { neverSent, wasProcessed, type HostAdapter, type HostSession, type TranscriptEntry } from "@tropero/host";
import type { Ledger, NewMessage, OutboxRow, SessionRow } from "@tropero/ledger";

export interface OutboxDeps {
  host: HostAdapter;
  ledger: Ledger;
  clock?: Clock;
  /** Hạn chờ một lệnh gửi. Hết hạn không phải thất bại. */
  deliverTimeoutMs?: number;
  /** Số mục transcript đọc lại khi tìm dấu tin. */
  transcriptLimit?: number;
  /** Số mục đọc thêm một lần trước khi gửi lại một tin, phòng khi dấu đã trôi khỏi cửa sổ thường. */
  deepTranscriptLimit?: number;
  /** Chờ tối thiểu sau lần gửi gần nhất rồi mới coi tin là đã mất. */
  resendGraceMs?: number;
  /** Tin `steer` và `interrupt` không được gửi lại: chờ chừng này mà chưa thấy trong transcript thì coi là thất bại. */
  confirmGraceMs?: number;
}

export interface FlushReport {
  confirmed: MessageId[];
  resent: MessageId[];
  failed: Array<{ id: MessageId; reason: string }>;
  deferred: Array<{ id: MessageId; reason: string }>;
  /** Tin gửi một ghế đã chạm trần gửi mà chưa có biên nhận (D67): nó nằm yên, giữ nguyên id và thứ nó mang. */
  stalled: MessageId[];
}

type RecipientView = { session: HostSession | null; transcript: TranscriptEntry[] };

/**
 * Hộp thư đi: sổ cái là sổ gốc, hàng đợi của host chỉ là kênh giao.
 *
 * 1. Biên nhận = mục user chứa dấu của tin **và đã vào một lượt**: có `turnId`, hoặc ngay sau nó là đầu ra của agent
 *    (host khởi động lại thì mọi `turnId` cũ đều mất). Một mục `turnId: null` đứng cuối transcript chưa phải biên nhận.
 * 2. Mỗi lần gửi dùng id mới phía host: `msg_1.1`, `msg_1.2`… Sau restart, id cũ bị host bỏ qua.
 * 3. Chỉ gửi lại khi người nhận không còn chạy lượt nào và đã hết thời gian ân hạn.
 *    Ân hạn gấp đôi sau mỗi lần gửi, tối đa 10 phút, để một người nhận hỏng không bị dội tin liên tục.
 * 4. Số lần gửi có trần (D62): gửi đủ `maxDeliveries` lần mà không lần nào có biên nhận thì tropero thôi gửi.
 *    Lần chưa rời tiến trình (mất kết nối), lúc chờ sau một lượt và lúc bị giữ không tính.
 *    Người nhận là agent thì tin hỏng. Là ghế thì tin nằm yên (D67): ghế đọc muộn vẫn được nhận ra bằng đúng dấu của tin đó,
 *    và trần đếm lại từ `attemptsBase` khi ghế chạy xong một lượt hoặc đổi phiên host.
 */
const MAX_RESEND_GRACE_MS = 10 * 60_000;

export class Outbox {
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly clock: Clock;
  private readonly deliverTimeoutMs: number;
  private readonly transcriptLimit: number;
  private readonly deepTranscriptLimit: number;
  private readonly resendGraceMs: number;
  private readonly confirmGraceMs: number;
  private heldWhy: (recipient: SessionRow, message: OutboxRow) => string | null = () => null;
  private maxDeliveries = 5;

  constructor(deps: OutboxDeps) {
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.clock = deps.clock ?? systemClock;
    this.deliverTimeoutMs = deps.deliverTimeoutMs ?? 10_000;
    this.transcriptLimit = deps.transcriptLimit ?? 200;
    this.deepTranscriptLimit = deps.deepTranscriptLimit ?? 2_000;
    this.resendGraceMs = deps.resendGraceMs ?? 15_000;
    this.confirmGraceMs = deps.confirmGraceMs ?? 120_000;
  }

  /**
   * Đặt luật giữ tin: `why` trả về lý do (ví dụ `"recipient is moving to a new host session"`) thì tin đó của người nhận đó
   * nằm yên, không gửi, không xác nhận, không đánh hỏng, cho tới khi `why` trả về `null`.
   */
  holdWhile(why: (recipient: SessionRow, message: OutboxRow) => string | null): void {
    this.heldWhy = why;
  }

  /** Đặt trần số lần gửi một tin `queue` (D62). */
  capDeliveries(max: number): void {
    this.maxDeliveries = max;
  }

  /** Ghi tin vào sổ cái rồi thử gửi ngay. Lỗi gửi không ném ra; tin chờ `flush`. */
  async send(input: NewMessage): Promise<MessageId> {
    const row = this.ledger.enqueueMessage(input);
    await this.attempt(row);
    return row.id;
  }

  /**
   * Gửi lần đầu một tin đã được ghi sẵn vào sổ cái. Tin đã từng gửi thì bỏ qua; việc gửi lại thuộc về `flush`.
   * `"failed"`: host từ chối hẳn tin này, và nó đã bị đánh hỏng.
   */
  async deliverPending(id: MessageId): Promise<"sent" | "deferred" | "failed" | null> {
    const row = this.ledger.getMessage(id);
    return row && row.state === "pending" && row.attempts === 0 ? this.attempt(row) : null;
  }

  /** Xác nhận tin đã có biên nhận, gửi lại tin đã mất. Chỉ tin `queue` được tự gửi lại. */
  async flush(recipientId?: SessionId): Promise<FlushReport> {
    const report: FlushReport = { confirmed: [], resent: [], failed: [], deferred: [], stalled: [] };
    const views = new Map<SessionId, RecipientView | Error>();

    for (const message of this.ledger.unconfirmedMessages(recipientId)) {
      const session = this.ledger.getSession(message.recipientId);
      if (!session || session.closedAt !== null) {
        this.fail(message, "recipient is closed", report);
        continue;
      }
      const held = this.heldWhy(session, message);
      if (held !== null) {
        report.deferred.push({ id: message.id, reason: held });
        continue;
      }
      if (!this.host.isConnected()) {
        report.deferred.push({ id: message.id, reason: "host is disconnected" });
        continue;
      }
      if (!views.has(session.id)) {
        views.set(
          session.id,
          await (async (): Promise<RecipientView> => {
            const live = await this.host.getSession(session.hostSessionId);
            if (!live) return { session: null, transcript: [] };
            return { session: live, transcript: await this.host.readTranscript(session.hostSessionId, { limit: this.transcriptLimit }) };
          })().catch((error: unknown) => error as Error),
        );
      }
      const view = views.get(session.id) as RecipientView | Error;
      if (view instanceof Error) {
        if (isTroperoError(view) && view.category === "target_not_found") this.gone(message, session, report);
        else report.deferred.push({ id: message.id, reason: view.message });
        continue;
      }
      if (!view.session) {
        this.gone(message, session, report);
        continue;
      }

      const marker = messageMarker(message.id);
      if (view.transcript.some((entry, index) => entry.text.includes(marker) && wasProcessed(view.transcript, index))) {
        this.ledger.confirmDelivery(message.id, "transcript");
        report.confirmed.push(message.id);
        continue;
      }

      // Số lần gửi tính vào trần và ân hạn: kể từ lúc người nhận sống lại hoặc đổi phiên host.
      const tries = message.attempts - message.attemptsBase;
      if (message.attempts > 0) {
        if (message.behavior !== "queue") {
          // Không gửi lại: một interrupt lặp lại sẽ huỷ luôn lượt mới. Nhưng host cần một quãng để ghi tin vào transcript.
          // Lần gửi báo lỗi sau khi đã rời tiến trình (hết hạn chờ) cũng được quãng đó: host có thể đã nhận nó.
          if (this.clock.now() - (message.lastAttemptAt ?? 0) < this.confirmGraceMs) {
            report.deferred.push({ id: message.id, reason: `${message.behavior} sent; waiting for it to show up in the transcript` });
            continue;
          }
          this.fail(message, `${message.behavior} could not be confirmed; not resending`, report);
          continue;
        }
        const sent = message.state === "sent";
        if (sent && (view.session.status === "running" || view.session.status === "initializing")) {
          report.deferred.push({ id: message.id, reason: "waiting behind the recipient's current turn" });
          continue;
        }
        // Lần gửi lỗi sau khi đã rời tiến trình cũng chờ hết ân hạn: tin có thể đã tới, và host đang lỗi không bị dội liên tục.
        const grace = Math.min(this.resendGraceMs * 2 ** Math.max(0, tries - 1), MAX_RESEND_GRACE_MS);
        if (tries > 0 && this.clock.now() - (message.lastAttemptAt ?? 0) < grace) {
          report.deferred.push({ id: message.id, reason: sent ? "sent recently; still within the resend grace period" : `the last delivery failed (${message.lastError ?? "unknown error"}); waiting before the next one` });
          continue;
        }
        if (sent) {
          // Sắp gửi lại. Người nhận có thể đã chạy một lượt rất dài lúc tropero tắt, đẩy dấu ra khỏi cửa sổ thường:
          // đọc sâu hơn một lần, để không giao trùng một tin đã được xử lý.
          if (view.transcript.length >= this.transcriptLimit) {
            try {
              const deep = await this.host.readTranscript(session.hostSessionId, { limit: this.deepTranscriptLimit });
              if (deep.some((entry, index) => entry.text.includes(marker) && wasProcessed(deep, index))) {
                this.ledger.confirmDelivery(message.id, "transcript");
                report.confirmed.push(message.id);
                continue;
              }
            } catch (error) {
              report.deferred.push({ id: message.id, reason: error instanceof Error ? error.message : String(error) });
              continue;
            }
          }
        }
      }

      if (tries >= this.maxDeliveries) {
        if (session.role === "agent") this.fail(message, `no receipt after ${tries} deliveries`, report);
        else report.stalled.push(message.id);
        continue;
      }
      const outcome = await this.attempt(message);
      const reason = () => this.ledger.getMessage(message.id)?.lastError ?? "unknown error";
      if (outcome === "failed") report.failed.push({ id: message.id, reason: reason() });
      else if (outcome === "deferred") report.deferred.push({ id: message.id, reason: reason() });
      else report.resent.push(message.id);
    }
    return report;
  }

  private fail(message: OutboxRow, reason: string, report: FlushReport): void {
    this.ledger.failMessage(message.id, reason);
    report.failed.push({ id: message.id, reason });
  }

  /**
   * Người nhận không còn trên host. Agent thì tin hỏng: nhiệm vụ của nó sắp được kết thúc. Phiên gốc thì tin chờ:
   * người dùng đổi phiên cho nó (D51), hoặc host tìm lại được phiên, và tin tới nơi lúc đó.
   */
  private gone(message: OutboxRow, session: SessionRow, report: FlushReport): void {
    const reason = "recipient is gone from the host";
    if (session.role === "agent") this.fail(message, reason, report);
    else report.deferred.push({ id: message.id, reason });
  }

  private async attempt(message: OutboxRow): Promise<"sent" | "deferred" | "failed"> {
    const session = this.ledger.getSession(message.recipientId);
    if (!session || session.closedAt !== null) {
      this.ledger.failMessage(message.id, "recipient is closed");
      return "failed";
    }
    if (this.heldWhy(session, message) !== null) return "deferred";
    try {
      await this.host.deliver(
        session.hostSessionId,
        { messageId: `${message.id}.${message.attempts + 1}`, text: wrapMessage(message.id, message.body), behavior: message.behavior },
        { timeoutMs: this.deliverTimeoutMs },
      );
      this.ledger.recordAttempt(message.id);
      return "sent";
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (isTroperoError(error) && error.category === "target_not_found" && session.role !== "agent") {
        // Phiên gốc mất khỏi host: tin chờ phiên host mới, như trong `flush`.
        this.ledger.noteDeliveryError(message.id, reason);
        return "deferred";
      }
      if (isTroperoError(error) && (error.category === "target_not_found" || error.category === "invalid_request")) {
        this.ledger.failMessage(message.id, reason);
        return "failed";
      }
      // Chưa hề rời tiến trình này (đang mất kết nối): không tính là một lần gửi, nên cả `steer` lẫn `interrupt`
      // được thử lại khi nối lại, mà không sợ giao hai lần.
      if (neverSent(error)) {
        this.ledger.noteDeliveryError(message.id, reason);
        return "deferred";
      }
      this.ledger.recordAttempt(message.id, { error: reason });
      return "deferred";
    }
  }
}

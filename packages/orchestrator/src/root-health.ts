import type { Clock, MessageId, SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import { isSeat, type Ledger, type RenewReason, type SeatRole, type SessionRow } from "@tropero/ledger";
import type { Outbox } from "@tropero/runtime";
import { formatTokens, isRunning } from "./format.ts";
import { SYSTEM_PREFIX, redeliveryMessage } from "./messages.ts";
import type { InboxItem, OrchestratorLimits } from "./types.ts";

/** Tin giao lại cho phiên gốc (D40); `refId` là id của tin gốc. Tin loại này không bao giờ được giao lại. */
export const REDELIVERY_KIND = "redelivery";
const MESSAGE_MARKS = /<tropero-message id="([^"]+)"\/>/g;

export interface RootHealthDeps {
  host: HostAdapter;
  ledger: Ledger;
  outbox: Outbox;
  limits: OrchestratorLimits;
  clock: Clock;
  transcriptLimit: number;
  /** Hàng chờ của người vừa đổi: gọi người về mục mới, quên nhịp gọi của mục đã rời. */
  callHuman(): void;
}

/**
 * Sức khoẻ của phiên gốc (D40, D50, D51): lượt bị host cắt thì tin đang đọc dở được giao lại một lần; phiên mất khỏi host,
 * lượt hỏng liên tiếp hay context quá lớn thì người được khuyên đổi phiên. tropero không tự thay phiên của Lead.
 */
export class RootHealth {
  private readonly deps: RootHealthDeps;
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly outbox: Outbox;
  private readonly limits: OrchestratorLimits;
  private readonly clock: Clock;
  private readonly transcriptLimit: number;
  /** Lượt của phiên gốc mà host vừa báo hỏng. Mất khi khởi động lại; khi đó `mend` đọc lượt cuối trong transcript. */
  private readonly cutTurns = new Map<SessionId, string>();
  /** Phiên gốc mà `mend` đang gửi lại hộp thư, sau khi đã đọc xong lượt bị cắt của nó. */
  private mending: SessionId | null = null;
  /** Số tin đã xếp giao lại từ lúc tiến trình khởi động. */
  redeliveries = 0;

  constructor(deps: RootHealthDeps) {
    this.deps = deps;
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.outbox = deps.outbox;
    this.limits = deps.limits;
    this.clock = deps.clock;
    this.transcriptLimit = deps.transcriptLimit;
  }

  /** Host vừa báo lượt `turnId` của phiên gốc này hỏng. */
  noteCut(id: SessionId, turnId: string): void {
    this.cutTurns.set(id, turnId);
  }

  forget(id: SessionId): void {
    this.cutTurns.delete(id);
  }

  /** Bỏ thứ đang nhớ về các phiên đã đóng. */
  prune(): void {
    for (const id of this.cutTurns.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.cutTurns.delete(id);
  }

  /** Số lượt bị cắt đang nhớ, cho số đo nội bộ. */
  get cutTurnCount(): number {
    return this.cutTurns.size;
  }

  /**
   * Ghế có lượt vừa bị host cắt mà `mend` chưa đọc. Tin gửi cho nó lúc này mở ra lượt mới, và không còn chỉ ra được
   * lượt bị cắt để giao lại thứ ghế đang đọc dở: hộp thư đi giữ tin tới khi `mend` xét xong.
   */
  awaitsMending(recipient: SessionRow): boolean {
    const cut = isSeat(recipient.role) && (recipient.attention === "turn_lost" || recipient.attention === "turn_failed");
    return cut && this.mending !== recipient.id;
  }

  /**
   * Lời khuyên đổi phiên vì context lớn là trạng thái suy ra (D50): có khi context của phiên gốc
   * từ `retireContextTokens` trở lên, mất khi nó tụt xuống dưới hoặc khi phiên đã được đổi.
   * Lý do nặng hơn (`failing`, `gone`) do `mend` đặt và không bị lý do này đè lên.
   */
  adviseRenew(root: SessionRow, contextTokens: number): void {
    if (root.renewReason !== null && root.renewReason !== "large") return;
    const large = contextTokens >= this.limits.retireContextTokens;
    if (large !== (root.renewReason === "large")) this.advise(root.id, large ? "large" : null);
  }

  /** Đặt hoặc gỡ lời khuyên đổi phiên; người chỉ được báo lúc một lý do mới xuất hiện. */
  advise(id: SessionId, reason: RenewReason | null): void {
    if (this.ledger.adviseRenew(id, reason)) this.deps.callHuman();
  }

  /**
   * Xét một phiên gốc mang cờ, hoặc đã bị báo là mất khỏi host (D40, D51).
   * Lượt bị host cắt: mỗi tin của tropero đã vào lượt đó được xếp gửi lại, một lần trong đời tin. Lời mở tropero viết cho ghế
   * (lời Chief mở nó, lời giao việc, bản bàn giao) được coi như một tin: lượt đọc nó bị cắt thì ghế chưa từng được nói gì.
   * Lượt bị cắt là lượt đọc một bản gửi lại, hoặc phiên host không còn: người được khuyên đổi phiên.
   * Cờ luôn được gỡ ở đây; lý do của lời khuyên là thứ ở lại.
   */
  async mend(id: SessionId): Promise<void> {
    const root = this.ledger.getSession(id);
    if (!root || root.closedAt !== null) return;
    const live = await this.host.getSession(root.hostSessionId);
    if (!live) {
      this.ledger.clearAttention(root.id);
      this.cutTurns.delete(root.id);
      return this.advise(root.id, "gone");
    }
    if (root.renewReason === "gone") this.ledger.adviseRenew(root.id, null);
    const known = this.cutTurns.get(root.id);
    this.cutTurns.delete(root.id);
    if (root.attention === null) return;
    if (root.attention !== "turn_failed" && root.attention !== "turn_lost") {
      // Lượt kết thúc lúc tropero không nghe, hoặc phiên đã có lại trên host: không có gì để giao lại.
      return this.ledger.clearAttention(root.id);
    }

    // Lượt bị cắt được xác định trước khi hộp thư đi gửi gì thêm: một tin gửi lại mở ra lượt mới, và lượt cuối không còn là lượt bị cắt.
    const transcript = await this.host.readTranscript(root.hostSessionId, { limit: this.transcriptLimit });
    let cut = known ? transcript.filter((entry) => entry.turnId === known) : [];
    // Không chỉ ra được lượt bị cắt: lượt cuối là nó, trừ khi phiên đang chạy một lượt mới hơn.
    if (cut.length === 0 && !isRunning(live.status)) cut = await this.host.readLastTurn(root.hostSessionId);
    // Lời mở không qua hộp thư đi nên không mang dấu tin: nó là mục đầu của cả transcript, và do tropero viết.
    const first = transcript.length < this.transcriptLimit ? transcript[0] : undefined;
    const unmarked = first?.role === "user" && first.text.startsWith(SYSTEM_PREFIX) && first.text.search(MESSAGE_MARKS) < 0;
    const opening = first && unmarked && cut.some((entry) => entry.role === "user" && entry.text === first.text) ? first.text : null;
    // Rồi tới hộp thư đi: tin chưa vào lượt nào thì nó tự gửi lại, cùng id. Chỉ tin nó coi là giao xong mới thuộc về bước này.
    this.mending = root.id;
    await this.outbox.flush(root.id).finally(() => (this.mending = null));
    const ids = new Set(cut.filter((entry) => entry.role === "user").flatMap((entry) => [...entry.text.matchAll(MESSAGE_MARKS)].map((match) => match[1] as MessageId)));
    const read = [...ids].flatMap((messageId) => this.ledger.getMessage(messageId) ?? []).filter((message) => message.recipientId === root.id && message.state === "confirmed");
    this.ledger.transaction(() => {
      for (const message of read) {
        // Bản gửi lại, tin đã bị dọn thân, hoặc tin đã được gửi lại một lần: không gửi nữa.
        if (message.kind === REDELIVERY_KIND || message.body === "" || this.ledger.messagesByRef(message.id).some((other) => other.kind === REDELIVERY_KIND)) continue;
        this.ledger.enqueueMessage({ recipientId: root.id, kind: REDELIVERY_KIND, body: redeliveryMessage({ role: root.role as SeatRole, error: root.attentionNote, body: message.body }), behavior: "queue", refId: message.id });
        this.redeliveries++;
      }
      // Cờ được gỡ trong cùng giao dịch này, nên một lượt bị cắt chỉ được xét một lần: lời mở không được xếp gửi lại hai lần.
      if (opening !== null) {
        this.ledger.enqueueMessage({ recipientId: root.id, kind: REDELIVERY_KIND, body: redeliveryMessage({ role: root.role as SeatRole, error: root.attentionNote, body: opening }), behavior: "queue" });
        this.redeliveries++;
      }
      this.ledger.clearAttention(root.id);
    });
    if (read.some((message) => message.kind === REDELIVERY_KIND)) this.advise(root.id, "failing");
  }

  item(root: SessionRow): InboxItem {
    const handle = root.handle ?? root.id;
    const since = root.renewAdvisedAt ?? this.clock.now();
    const why = root.renewReason ?? "large";
    // Thứ ở lại khi ghế không nhận được tin: Lead có agent đang làm; ghế giám sát chỉ có thư gửi cho nó.
    const kept = root.role === "lead" ? `The agents of ${handle} keep working and their results are kept` : `What is addressed to ${handle} is kept`;
    const keptReports = root.role === "lead" ? `The agents of ${handle} keep working and what they report is kept` : `What is addressed to ${handle} is kept`;
    // Tin đang nằm yên vì chạm trần (D67). Không có tin nào như vậy thì ghế bị giữ vì host đã từ chối hẳn một tin gửi nó.
    const stalled = this.ledger.unconfirmedMessages(root.id).some((message) => message.attempts - message.attemptsBase >= this.limits.deliveryMaxAttempts);
    const words = {
      large: {
        what: `The session of ${handle} has grown very large`,
        text: `${handle} holds ${formatTokens(this.limits.retireContextTokens)} tokens of context or more. A session this large tends to lose track of what it was told early on, and every turn of it costs more.`,
        done: `Nothing, and ${handle} was not told: tropero never replaces a session on its own. ${root.role === "lead" ? `${handle} and its agents keep` : `${handle} keeps`} working.`,
      },
      failing: {
        what: `The turns of ${handle} keep failing on the agent host`,
        text: `The agent host cut short a turn in which ${handle} was reading a message from tropero, and then the turn in which it read that message again. ${handle} may not have acted on it.`,
        done: `Delivered the message a second time, and will not deliver it a third. ${kept}. This item goes away once ${handle} completes a turn.`,
      },
      gone: {
        what: `The session of ${handle} is gone from the agent host`,
        text: `tropero can no longer find the session of ${handle} on the agent host, so nothing can be delivered to it.`,
        done: `tropero can deliver nothing to it. ${kept}; a fresh session starts from ${root.role === "lead" ? "them" : "it"}.`,
      },
      undeliverable: {
        what: `${handle} is not taking tropero's updates`,
        text: stalled
          ? `tropero sent ${handle} the same update ${this.limits.deliveryMaxAttempts} times, and no turn of ${handle} ever read it. Its session is still on the agent host, but does not take what tropero queues for it.`
          : `The agent host refused an update tropero sent to ${handle}. Its session is still on the agent host.`,
        done: `Stopped sending to it. ${keptReports}. If you talk to ${handle} in the Paseo app and it completes a turn, this item goes away and what was kept is delivered then; otherwise give it a fresh session.`,
      },
    }[why];
    return {
      kind: "renew",
      key: `renew:${root.id}:${why}`,
      subject: why,
      session: handle,
      tree: handle,
      owner: null,
      title: "",
      ...words,
      next: [`tropero renew ${handle}`],
      since,
      waitingMs: this.clock.now() - since,
      needsYou: true,
      act: null,
    };
  }

  /** Phiên gốc cần `mend` xét ở vòng này: phiên mang cờ; ở vòng đầy đủ thêm phiên đã bị báo là mất khỏi host. */
  ailing(full: boolean, targets: ReadonlySet<SessionId>): SessionId[] {
    const flagged = this.ledger.sessionsNeedingAttention().filter((row) => isSeat(row.role) && (full || targets.has(row.id)));
    const gone = full ? this.ledger.renewAdvised().filter((row) => row.renewReason === "gone") : [];
    return [...new Set([...flagged, ...gone].map((row) => row.id))];
  }
}

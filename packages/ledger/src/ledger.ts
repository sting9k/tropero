import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import {
  TroperoError,
  asMessageId,
  asOperationId,
  asSessionId,
  newMessageId,
  newOperationId,
  newRequestId,
  newSessionId,
  systemClock,
  type Clock,
  type HostSessionId,
  type MessageId,
  type OperationId,
  type RequestId,
  type SessionId,
} from "@tropero/core";
import { MIGRATIONS } from "./schema.ts";

export type SessionRole = "agent" | "lead" | "manager" | "chief";
export type SessionKind = "ordinary" | "managed";
/** Lần quan sát gần nhất: phiên có đang chạy một lượt không. */
export type TurnState = "idle" | "running";
/**
 * Việc cần chủ của phiên xử lý. Không bị quan sát mới ghi đè; phải xoá tường minh.
 * - `turn_lost`: lượt biến mất không kèm sự kiện (Claude khi daemon khởi động lại).
 * - `turn_failed`: host báo lượt thất bại (Pi khi daemon khởi động lại).
 * - `turn_ended_unobserved`: lượt kết thúc lúc tropero không nghe; đọc kết quả từ transcript.
 * - `session_missing`: phiên không còn trên host.
 */
export type AttentionReason = "turn_lost" | "turn_failed" | "turn_ended_unobserved" | "session_missing";
export type OutboxState = "pending" | "sent" | "confirmed" | "failed";
export type DeliveryBehavior = "queue" | "steer" | "interrupt";
export type OperationState = "started" | "committed" | "rolled_back";
export type RequestKind = "task" | "steer" | "interrupt" | "reply";
export type RequestState = "accepted" | "settled" | "abandoned";
export type ResultStatus = "completed" | "failed" | "canceled";
/** `message`: kết quả là tin cuối của lượt. `tool`: agent phải gọi `report_result` kèm ticket. */
export type ReportMode = "message" | "tool";

export interface SessionRow {
  id: SessionId;
  host: string;
  hostSessionId: HostSessionId;
  provider: string;
  role: SessionRole;
  kind: SessionKind;
  definition: string | null;
  cwd: string;
  createdAt: number;
  closedAt: number | null;
  observedStatus: string;
  observedAt: number | null;
  turnState: TurnState;
  attention: AttentionReason | null;
  attentionNote: string | null;
  attentionAt: number | null;
  /** Tên ngắn cho agent và người đọc, ví dụ `scout-3`. Không tái dùng. */
  handle: string | null;
  /** Bắt đầu từ 1; tăng một mỗi lần phiên đã đóng được tiếp tục. */
  generation: number;
}

/** Một thứ đính kèm lần giao việc. `target`: đường dẫn tuyệt đối của file, hoặc id của kết quả. */
export interface Attachment {
  kind: "file" | "result";
  target: string;
}

export interface NewSession {
  id?: SessionId;
  handle?: string | null;
  host: string;
  hostSessionId: HostSessionId;
  provider: string;
  role: SessionRole;
  kind?: SessionKind;
  definition?: string | null;
  cwd: string;
}

export interface OutboxRow {
  id: MessageId;
  recipientId: SessionId;
  kind: string;
  body: string;
  behavior: DeliveryBehavior;
  state: OutboxState;
  attempts: number;
  refId: string | null;
  createdAt: number;
  lastAttemptAt: number | null;
  lastError: string | null;
}

export interface NewMessage {
  recipientId: SessionId;
  kind: string;
  body: string;
  behavior: DeliveryBehavior;
  refId?: string | null;
}

export interface RequestRow {
  id: RequestId;
  kind: RequestKind;
  ownerId: SessionId;
  targetId: SessionId;
  title: string | null;
  body: string;
  state: RequestState;
  createdAt: number;
  settledAt: number | null;
  reportMode: ReportMode;
  /** Ticket của lần giao hiện tại, ví dụ `tk-3f9a2c`. Đổi việc thì ticket đổi. */
  ticket: string | null;
  /** Báo cáo agent đã gửi bằng `report_result`, chờ lượt kết thúc để thành kết quả. */
  report: { status: "completed" | "failed"; body: string; at: number } | null;
  /** Số lần agent đã bị nhắc vì kết thúc lượt mà không báo cáo. */
  nudges: number;
}

export interface NewRequest {
  id?: RequestId;
  kind: RequestKind;
  ownerId: SessionId;
  targetId: SessionId;
  title?: string | null;
  body: string;
  reportMode?: ReportMode;
  ticket?: string | null;
}

export interface ResultRow {
  id: string;
  requestId: RequestId;
  sessionId: SessionId;
  /** Số thứ tự toàn cục, không tái dùng. */
  index: number;
  status: ResultStatus;
  body: string;
  /** Lý do khi không hoàn tất, ví dụ lỗi của provider. */
  detail: string | null;
  /** Tin đã mang kết quả này tới chủ. `null`: chưa xếp vào tin nào. */
  messageId: MessageId | null;
  /** Đã báo thẳng cho chủ trong một lời gọi tool; không bao giờ đi vào tin. */
  inline: boolean;
  createdAt: number;
  /** Kích thước context của agent lúc xong, tính bằng token. `null`: host không cho biết. */
  contextTokens: number | null;
}

/**
 * - `question`: agent hỏi chủ, chờ trả lời.
 * - `note`: ghi chú một chiều của agent.
 * - `escalation`: báo cho cấp trên của chủ rằng một câu hỏi chưa được trả lời.
 * - `answered`: báo cho chủ rằng người dùng đã trả lời thay.
 */
export type NoticeKind = "question" | "note" | "escalation" | "answered";
/** Câu hỏi: `open` → `answered` hoặc `canceled`. Các loại khác luôn là `posted`. */
export type NoticeState = "open" | "answered" | "canceled" | "posted";

/** Tin từ một agent gửi lên chủ của nó. */
export interface NoticeRow {
  id: string;
  kind: NoticeKind;
  sessionId: SessionId;
  ownerId: SessionId;
  requestId: RequestId;
  body: string;
  state: NoticeState;
  answer: string | null;
  /** Tin đã mang mục này tới chủ. `null`: chưa xếp vào tin nào. */
  messageId: MessageId | null;
  createdAt: number;
  closedAt: number | null;
  /** Số lần chủ đã được nhắc về câu hỏi này, và lần nhắc gần nhất. */
  reminders: number;
  remindedAt: number | null;
  /** Số bậc đã leo, và lần leo gần nhất. */
  escalations: number;
  escalatedAt: number | null;
  /** Thời điểm câu hỏi vào hàng chờ người. `null`: chưa tới người. */
  humanAt: number | null;
  answeredBy: "owner" | "human" | null;
}

/** Số dòng của các bảng chính, để theo dõi sổ cái có phình không. */
export interface LedgerCounts {
  sessions: number;
  openSessions: number;
  requests: number;
  results: number;
  notices: number;
  outbox: number;
  operations: number;
  tokens: number;
}

export interface PruneReport {
  /** Tin đã giao xong được xoá nội dung; dòng vẫn còn vì kết quả và biên nhận trỏ tới nó. */
  messageBodies: number;
  operations: number;
}

export interface OperationRow {
  id: OperationId;
  kind: string;
  state: OperationState;
  payload: unknown;
  outcome: string | null;
  createdAt: number;
  settledAt: number | null;
}

type Row = Record<string, unknown>;

const SESSION_COLUMNS =
  "id, host, host_session_id, provider, role, kind, definition, cwd, created_at, closed_at, observed_status, observed_at, turn_state, attention, attention_note, attention_at, handle, generation";
const REQUEST_COLUMNS = "id, kind, owner_id, target_id, title, body, state, created_at, settled_at, report_mode, ticket, report_status, report_body, report_at, nudges";
const RESULT_COLUMNS = "id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens";
const NOTICE_COLUMNS =
  "id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at, reminders, reminded_at, escalations, escalated_at, human_at, answered_by";
const OUTBOX_COLUMNS = "id, recipient_id, kind, body, behavior, state, attempts, ref_id, created_at, last_attempt_at, last_error";

function toSession(row: Row): SessionRow {
  return {
    id: asSessionId(row.id as string),
    host: row.host as string,
    hostSessionId: row.host_session_id as HostSessionId,
    provider: row.provider as string,
    role: row.role as SessionRole,
    kind: row.kind as SessionKind,
    definition: (row.definition as string | null) ?? null,
    cwd: row.cwd as string,
    createdAt: row.created_at as number,
    closedAt: (row.closed_at as number | null) ?? null,
    observedStatus: row.observed_status as string,
    observedAt: (row.observed_at as number | null) ?? null,
    turnState: row.turn_state as TurnState,
    attention: (row.attention as AttentionReason | null) ?? null,
    attentionNote: (row.attention_note as string | null) ?? null,
    attentionAt: (row.attention_at as number | null) ?? null,
    handle: (row.handle as string | null) ?? null,
    generation: row.generation as number,
  };
}

function toRequest(row: Row): RequestRow {
  return {
    id: row.id as RequestId,
    kind: row.kind as RequestKind,
    ownerId: asSessionId(row.owner_id as string),
    targetId: asSessionId(row.target_id as string),
    title: (row.title as string | null) ?? null,
    body: row.body as string,
    state: row.state as RequestState,
    createdAt: row.created_at as number,
    settledAt: (row.settled_at as number | null) ?? null,
    reportMode: row.report_mode as ReportMode,
    ticket: (row.ticket as string | null) ?? null,
    report: row.report_status
      ? { status: row.report_status as "completed" | "failed", body: (row.report_body as string | null) ?? "", at: (row.report_at as number | null) ?? 0 }
      : null,
    nudges: row.nudges as number,
  };
}

function toResult(row: Row): ResultRow {
  return {
    id: row.id as string,
    requestId: row.request_id as RequestId,
    sessionId: asSessionId(row.session_id as string),
    index: row.result_index as number,
    status: row.status as ResultStatus,
    body: row.body as string,
    detail: (row.detail as string | null) ?? null,
    messageId: row.message_id ? asMessageId(row.message_id as string) : null,
    inline: row.inline === 1,
    createdAt: row.created_at as number,
    contextTokens: (row.context_tokens as number | null) ?? null,
  };
}

function toNotice(row: Row): NoticeRow {
  return {
    id: row.id as string,
    kind: row.kind as NoticeKind,
    sessionId: asSessionId(row.session_id as string),
    ownerId: asSessionId(row.owner_id as string),
    requestId: row.request_id as RequestId,
    body: row.body as string,
    state: row.state as NoticeState,
    answer: (row.answer as string | null) ?? null,
    messageId: row.message_id ? asMessageId(row.message_id as string) : null,
    createdAt: row.created_at as number,
    closedAt: (row.closed_at as number | null) ?? null,
    reminders: row.reminders as number,
    remindedAt: (row.reminded_at as number | null) ?? null,
    escalations: row.escalations as number,
    escalatedAt: (row.escalated_at as number | null) ?? null,
    humanAt: (row.human_at as number | null) ?? null,
    answeredBy: (row.answered_by as "owner" | "human" | null) ?? null,
  };
}

function toOutbox(row: Row): OutboxRow {
  return {
    id: asMessageId(row.id as string),
    recipientId: asSessionId(row.recipient_id as string),
    kind: row.kind as string,
    body: row.body as string,
    behavior: row.behavior as DeliveryBehavior,
    state: row.state as OutboxState,
    attempts: row.attempts as number,
    refId: (row.ref_id as string | null) ?? null,
    createdAt: row.created_at as number,
    lastAttemptAt: (row.last_attempt_at as number | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
  };
}

function toOperation(row: Row): OperationRow {
  return {
    id: asOperationId(row.id as string),
    kind: row.kind as string,
    state: row.state as OperationState,
    payload: JSON.parse(row.payload as string) as unknown,
    outcome: (row.outcome as string | null) ?? null,
    createdAt: row.created_at as number,
    settledAt: (row.settled_at as number | null) ?? null,
  };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Sổ cái: nguồn sự thật về phiên, quan hệ sở hữu, tin nhắn và biên nhận. */
export class Ledger {
  private readonly db: DatabaseSync;
  private readonly clock: Clock;
  private depth = 0;
  /** Câu lệnh đã biên dịch, theo chuỗi SQL. Tập câu lệnh là hữu hạn; trần chỉ để phòng. */
  private readonly statements = new Map<string, StatementSync>();

  private constructor(db: DatabaseSync, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Mở và nâng cấp sổ cái. Dùng `:memory:` cho kiểm thử. */
  static open(path: string, options: { clock?: Clock } = {}): Ledger {
    const db = new DatabaseSync(path);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const ledger = new Ledger(db, options.clock ?? systemClock);
    ledger.migrate();
    return ledger;
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }

  schemaVersion(): number {
    return (this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  }

  /** Chạy `fn` trong một giao dịch, lồng nhau được. `fn` phải đồng bộ: không gọi host bên trong. */
  transaction<T>(fn: () => T): T {
    const name = `sp_${this.depth}`;
    this.db.exec(this.depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
    this.depth++;
    try {
      const result = fn();
      if (result instanceof Promise) {
        throw new TroperoError({
          category: "internal_failure",
          operation: "ledger.transaction",
          message: "A transaction callback must be synchronous.",
        });
      }
      this.db.exec(this.depth === 1 ? "COMMIT" : `RELEASE ${name}`);
      this.depth--;
      return result;
    } catch (error) {
      // `depth` chỉ giảm một lần, kể cả khi chính lệnh COMMIT ném lỗi.
      this.depth--;
      try {
        this.db.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
      } catch {
        // Giao dịch đã bị SQLite tự huỷ (ví dụ đĩa đầy): lỗi gốc mới là điều cần báo.
      }
      throw error;
    }
  }

  // --- Phiên ---

  insertSession(input: NewSession): SessionRow {
    const id = input.id ?? newSessionId();
    this.run(
      "INSERT INTO sessions (id, host, host_session_id, provider, role, kind, definition, cwd, created_at, handle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      input.host,
      input.hostSessionId,
      input.provider,
      input.role,
      input.kind ?? "ordinary",
      input.definition ?? null,
      input.cwd,
      this.clock.now(),
      input.handle ?? null,
    );
    return this.requireSession(id, "ledger.insertSession");
  }

  getSession(id: SessionId): SessionRow | null {
    const row = this.get(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = ?`, id);
    return row ? toSession(row) : null;
  }

  findSessionByHost(host: string, hostSessionId: HostSessionId): SessionRow | null {
    const row = this.get(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE host = ? AND host_session_id = ?`, host, hostSessionId);
    return row ? toSession(row) : null;
  }

  findSessionByHandle(handle: string): SessionRow | null {
    const row = this.get(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE handle = ?`, handle);
    return row ? toSession(row) : null;
  }

  /** Các phiên chưa đóng, cũ trước. */
  listOpenSessions(): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE closed_at IS NULL ORDER BY created_at, rowid`).map(toSession);
  }

  /** Ghi trạng thái vừa quan sát. `running` bật `turnState`; trạng thái khác không tự tắt nó. */
  recordObservation(id: SessionId, status: string): void {
    this.run(
      "UPDATE sessions SET observed_status = ?, observed_at = ?, " +
        "turn_state = CASE WHEN ? = 'running' THEN 'running' ELSE turn_state END WHERE id = ?",
      status,
      this.clock.now(),
      status,
      id,
    );
  }

  setTurnState(id: SessionId, state: TurnState): void {
    this.run("UPDATE sessions SET turn_state = ? WHERE id = ?", state, id);
  }

  /** Đặt cờ cần chú ý. Đã có cờ thì giữ cờ cũ. */
  flagAttention(id: SessionId, reason: AttentionReason, note: string | null = null): void {
    this.run(
      "UPDATE sessions SET attention = ?, attention_note = ?, attention_at = ? WHERE id = ? AND attention IS NULL",
      reason,
      note,
      this.clock.now(),
      id,
    );
  }

  clearAttention(id: SessionId): void {
    this.run("UPDATE sessions SET attention = NULL, attention_note = NULL, attention_at = NULL WHERE id = ?", id);
  }

  /** Các phiên đang mở có cờ cần chú ý, việc cũ trước. */
  sessionsNeedingAttention(): SessionRow[] {
    return this.all(
      `SELECT ${SESSION_COLUMNS} FROM sessions WHERE attention IS NOT NULL AND closed_at IS NULL ORDER BY attention_at, rowid`,
    ).map(toSession);
  }

  /** Đóng phiên và thu hồi token của nó. */
  closeSession(id: SessionId): void {
    this.transaction(() => {
      this.run("UPDATE sessions SET closed_at = COALESCE(closed_at, ?) WHERE id = ?", this.clock.now(), id);
      this.revokeTokens(id);
    });
  }

  /**
   * Mở lại một phiên đã đóng để tiếp tục công việc: thế hệ tăng một, quan hệ sở hữu và token cũ có hiệu lực lại
   * (token nằm sẵn trong cấu hình MCP của phiên trên host, không cấp mới được). `false`: phiên không ở trạng thái đóng.
   */
  reopenSession(id: SessionId): boolean {
    return this.transaction(() => {
      const reopened =
        this.run(
          "UPDATE sessions SET closed_at = NULL, generation = generation + 1, attention = NULL, attention_note = NULL, attention_at = NULL, turn_state = 'idle' " +
            "WHERE id = ? AND closed_at IS NOT NULL",
          id,
        ) === 1;
      if (!reopened) return false;
      this.run("UPDATE ownership_edges SET closed_at = NULL WHERE child_id = ?", id);
      this.run("UPDATE tokens SET revoked_at = NULL WHERE session_id = ?", id);
      return true;
    });
  }

  // --- Quan hệ sở hữu ---

  /** Mỗi phiên con có đúng một chủ; thêm chủ thứ hai sẽ ném lỗi. */
  addOwnership(ownerId: SessionId, childId: SessionId): void {
    this.run("INSERT INTO ownership_edges (child_id, owner_id, created_at) VALUES (?, ?, ?)", childId, ownerId, this.clock.now());
  }

  ownerOf(childId: SessionId): SessionId | null {
    const row = this.get("SELECT owner_id FROM ownership_edges WHERE child_id = ? AND closed_at IS NULL", childId);
    return row ? asSessionId(row.owner_id as string) : null;
  }

  /** Chủ của một phiên, kể cả khi quan hệ đã đóng. Dùng để kiểm quyền đọc lại một agent đã xong. */
  everOwnerOf(childId: SessionId): SessionId | null {
    const row = this.get("SELECT owner_id FROM ownership_edges WHERE child_id = ?", childId);
    return row ? asSessionId(row.owner_id as string) : null;
  }

  childrenOf(ownerId: SessionId): SessionId[] {
    return this.all(
      "SELECT child_id FROM ownership_edges WHERE owner_id = ? AND closed_at IS NULL ORDER BY created_at, rowid",
      ownerId,
    ).map((row) => asSessionId(row.child_id as string));
  }

  closeOwnership(childId: SessionId): void {
    this.run("UPDATE ownership_edges SET closed_at = COALESCE(closed_at, ?) WHERE child_id = ?", this.clock.now(), childId);
  }

  // --- Hộp thư đi và biên nhận ---

  enqueueMessage(input: NewMessage): OutboxRow {
    const id = newMessageId();
    this.run(
      "INSERT INTO outbox (id, recipient_id, kind, body, behavior, state, ref_id, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
      id,
      input.recipientId,
      input.kind,
      input.body,
      input.behavior,
      input.refId ?? null,
      this.clock.now(),
    );
    return this.requireMessage(id, "ledger.enqueueMessage");
  }

  getMessage(id: MessageId): OutboxRow | null {
    const row = this.get(`SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE id = ?`, id);
    return row ? toOutbox(row) : null;
  }

  /** Ghi một lần thử gửi. Không lỗi: `pending` → `sent`. Có lỗi: giữ nguyên trạng thái. */
  recordAttempt(id: MessageId, result: { error?: string } = {}): void {
    this.run(
      "UPDATE outbox SET attempts = attempts + 1, last_attempt_at = ?, last_error = ?, " +
        "state = CASE WHEN ? IS NULL AND state = 'pending' THEN 'sent' ELSE state END " +
        "WHERE id = ? AND state IN ('pending', 'sent')",
      this.clock.now(),
      result.error ?? null,
      result.error ?? null,
      id,
    );
  }

  /** Ghi lý do một tin chưa gửi đi được, không tính là một lần gửi. */
  noteDeliveryError(id: MessageId, error: string): void {
    this.run("UPDATE outbox SET last_error = ? WHERE id = ? AND state IN ('pending', 'sent')", error, id);
  }

  /** Xác nhận tin đã tới người nhận. Gọi lại nhiều lần là vô hại. */
  confirmDelivery(id: MessageId, evidence: string): void {
    this.transaction(() => {
      const message = this.requireMessage(id, "ledger.confirmDelivery");
      this.run("UPDATE outbox SET state = 'confirmed', last_error = NULL WHERE id = ?", id);
      this.run(
        "INSERT OR IGNORE INTO receipts (message_id, recipient_id, confirmed_at, evidence) VALUES (?, ?, ?, ?)",
        id,
        message.recipientId,
        this.clock.now(),
        evidence,
      );
    });
  }

  failMessage(id: MessageId, error: string): void {
    this.run("UPDATE outbox SET state = 'failed', last_error = ? WHERE id = ? AND state IN ('pending', 'sent')", error, id);
  }

  /** Mọi tin gắn với một tham chiếu (ví dụ id của yêu cầu), cũ trước. */
  messagesByRef(refId: string): OutboxRow[] {
    return this.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE ref_id = ? ORDER BY created_at, rowid`, refId).map(toOutbox);
  }

  /** Tin chưa có biên nhận, cũ trước. */
  unconfirmedMessages(recipientId?: SessionId): OutboxRow[] {
    const rows = recipientId
      ? this.all(
          `SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE state IN ('pending', 'sent') AND recipient_id = ? ORDER BY created_at, rowid`,
          recipientId,
        )
      : this.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE state IN ('pending', 'sent') ORDER BY created_at, rowid`);
    return rows.map(toOutbox);
  }

  // --- Yêu cầu và kết quả ---

  insertRequest(input: NewRequest): RequestRow {
    const id = input.id ?? newRequestId();
    this.run(
      "INSERT INTO requests (id, kind, owner_id, target_id, title, body, state, created_at, report_mode, ticket) VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?, ?, ?)",
      id,
      input.kind,
      input.ownerId,
      input.targetId,
      input.title ?? null,
      input.body,
      this.clock.now(),
      input.reportMode ?? "message",
      input.ticket ?? null,
    );
    return this.getRequest(id) as RequestRow;
  }

  getRequest(id: RequestId): RequestRow | null {
    const row = this.get(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE id = ?`, id);
    return row ? toRequest(row) : null;
  }

  /** Yêu cầu chưa có kết quả, cũ trước. */
  openRequests(targetId?: SessionId): RequestRow[] {
    const rows = targetId
      ? this.all(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE state = 'accepted' AND target_id = ? ORDER BY created_at, rowid`, targetId)
      : this.all(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE state = 'accepted' ORDER BY created_at, rowid`);
    return rows.map(toRequest);
  }

  /** Yêu cầu mới nhất gửi tới một phiên. */
  latestRequestFor(targetId: SessionId): RequestRow | null {
    const row = this.get(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE target_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, targetId);
    return row ? toRequest(row) : null;
  }

  /**
   * Ghi kết quả và đóng yêu cầu trong một giao dịch. Mỗi yêu cầu có đúng một kết quả:
   * gọi lần hai trả về `null` và không ghi gì.
   */
  recordResult(input: {
    requestId: RequestId;
    status: ResultStatus;
    body: string;
    detail?: string | null;
    inline?: boolean;
    contextTokens?: number | null;
  }): ResultRow | null {
    return this.transaction(() => {
      const request = this.getRequest(input.requestId);
      if (!request || request.state !== "accepted") return null;
      const now = this.clock.now();
      const id = `res_${randomBytes(12).toString("hex")}`;
      this.run(
        "INSERT INTO results (id, request_id, session_id, result_index, status, body, detail, inline, created_at, context_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        request.id,
        request.targetId,
        this.nextSequence("result"),
        input.status,
        input.body,
        input.detail ?? null,
        input.inline ? 1 : 0,
        now,
        input.contextTokens ?? null,
      );
      this.run("UPDATE requests SET state = 'settled', settled_at = ? WHERE id = ?", now, request.id);
      return this.resultForRequest(request.id);
    });
  }

  resultForRequest(requestId: RequestId): ResultRow | null {
    const row = this.get(`SELECT ${RESULT_COLUMNS} FROM results WHERE request_id = ?`, requestId);
    return row ? toResult(row) : null;
  }

  getResult(id: string): ResultRow | null {
    const row = this.get(`SELECT ${RESULT_COLUMNS} FROM results WHERE id = ?`, id);
    return row ? toResult(row) : null;
  }

  /** Kết quả theo số thứ tự toàn cục, ví dụ `4` trong `result:scout-1#4`. */
  findResultByIndex(index: number): ResultRow | null {
    const row = this.get(`SELECT ${RESULT_COLUMNS} FROM results WHERE result_index = ?`, index);
    return row ? toResult(row) : null;
  }

  // --- Đính kèm và bằng chứng ---

  /** Đặt các thứ đính kèm của một lần giao việc; thay toàn bộ danh sách cũ. */
  setAttachments(requestId: RequestId, items: Attachment[]): void {
    this.transaction(() => {
      this.run("DELETE FROM attachments WHERE request_id = ?", requestId);
      items.forEach((item, position) => this.run("INSERT INTO attachments (request_id, position, kind, target) VALUES (?, ?, ?, ?)", requestId, position, item.kind, item.target));
    });
  }

  attachmentsOf(requestId: RequestId): Attachment[] {
    return this.all("SELECT kind, target FROM attachments WHERE request_id = ? ORDER BY position", requestId).map((row) => ({
      kind: row.kind as "file" | "result",
      target: row.target as string,
    }));
  }

  /** Đặt các kết quả đi kèm báo cáo của một yêu cầu; thay toàn bộ lựa chọn cũ. */
  setHandoff(requestId: RequestId, resultIds: string[]): void {
    this.transaction(() => {
      this.run("DELETE FROM handoffs WHERE request_id = ?", requestId);
      resultIds.forEach((id, position) => this.run("INSERT INTO handoffs (request_id, position, result_id) VALUES (?, ?, ?)", requestId, position, id));
    });
  }

  handoffOf(requestId: RequestId): string[] {
    return this.all("SELECT result_id FROM handoffs WHERE request_id = ? ORDER BY position", requestId).map((row) => row.result_id as string);
  }

  /**
   * Một phiên được đọc một kết quả khi: nó viết ra kết quả đó, nó là chủ đã giao việc đó,
   * kết quả được đính kèm một việc giao cho nó, hoặc một agent của nó gửi kèm kết quả đó trong báo cáo.
   */
  canReadResult(sessionId: SessionId, resultId: string): boolean {
    return (
      this.get(
        "SELECT 1 AS ok FROM results r JOIN requests q ON q.id = r.request_id WHERE r.id = ?1 AND (" +
          "r.session_id = ?2 OR q.owner_id = ?2 " +
          "OR EXISTS (SELECT 1 FROM attachments a JOIN requests t ON t.id = a.request_id WHERE a.kind = 'result' AND a.target = ?1 AND t.target_id = ?2) " +
          "OR EXISTS (SELECT 1 FROM handoffs h JOIN requests t ON t.id = h.request_id WHERE h.result_id = ?1 AND t.owner_id = ?2))",
        resultId,
        sessionId,
      ) !== undefined
    );
  }

  /** Kết quả chưa xếp vào tin nào, của các yêu cầu do `ownerId` giao; cũ trước. */
  undeliveredResults(ownerId: SessionId): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((c) => `r.${c}`).join(", ")} FROM results r JOIN requests q ON q.id = r.request_id ` +
        "WHERE r.message_id IS NULL AND r.inline = 0 AND q.owner_id = ? ORDER BY r.result_index",
      ownerId,
    ).map(toResult);
  }

  /** Các chủ còn kết quả chưa xếp vào tin nào. */
  ownersWithUndeliveredResults(): SessionId[] {
    return this.all(
      "SELECT DISTINCT q.owner_id AS owner_id FROM results r JOIN requests q ON q.id = r.request_id WHERE r.message_id IS NULL AND r.inline = 0",
    ).map((row) => asSessionId(row.owner_id as string));
  }

  /** Gắn kết quả vào tin sẽ mang nó. Kết quả đã gắn rồi thì ném lỗi: không kết quả nào đi hai tin. */
  assignResults(resultIds: string[], messageId: MessageId): void {
    this.transaction(() => {
      for (const id of resultIds) {
        if (this.run("UPDATE results SET message_id = ? WHERE id = ? AND message_id IS NULL", messageId, id) !== 1) {
          throw new TroperoError({
            category: "internal_failure",
            operation: "ledger.assignResults",
            message: `Result ${id} is already assigned to a message.`,
          });
        }
      }
    });
  }

  /**
   * Phiên agent đã xong hẳn: có kết quả, không còn yêu cầu mở, và mọi kết quả của nó
   * nằm trong tin đã có biên nhận hoặc đã thất bại vĩnh viễn (chủ không còn).
   */
  sessionsReadyForCleanup(): SessionRow[] {
    return this.all(
      `SELECT ${SESSION_COLUMNS} FROM sessions s WHERE s.closed_at IS NULL AND s.role = 'agent' ` +
        "AND EXISTS (SELECT 1 FROM results r WHERE r.session_id = s.id) " +
        "AND NOT EXISTS (SELECT 1 FROM requests q WHERE q.target_id = s.id AND q.state = 'accepted') " +
        "AND NOT EXISTS (SELECT 1 FROM results r LEFT JOIN outbox o ON o.id = r.message_id " +
        "WHERE r.session_id = s.id AND r.inline = 0 AND (r.message_id IS NULL OR o.state IN ('pending', 'sent'))) " +
        "ORDER BY s.created_at, s.rowid",
    ).map(toSession);
  }

  /**
   * Đổi nhiệm vụ của một yêu cầu đang mở (interrupt). Yêu cầu vẫn chỉ có một kết quả.
   * Ticket mới thay ticket cũ; báo cáo đã gửi cho nhiệm vụ cũ và số lần nhắc bị xoá.
   */
  retaskRequest(id: RequestId, title: string, body: string, ticket: string | null = null): boolean {
    return (
      this.run(
        "UPDATE requests SET title = ?, body = ?, ticket = COALESCE(?, ticket), report_status = NULL, report_body = NULL, report_at = NULL, nudges = 0 " +
          "WHERE id = ? AND state = 'accepted'",
        title,
        body,
        ticket,
        id,
      ) === 1
    );
  }

  /** Ghi báo cáo của agent cho một yêu cầu đang mở. Gọi lại thì báo cáo sau thay báo cáo trước. */
  setReport(id: RequestId, status: "completed" | "failed", body: string): boolean {
    return (
      this.run("UPDATE requests SET report_status = ?, report_body = ?, report_at = ? WHERE id = ? AND state = 'accepted'", status, body, this.clock.now(), id) === 1
    );
  }

  /** Bỏ báo cáo đang chờ: agent vừa nhận thêm tin, hoặc vừa hỏi chủ, nên phải báo cáo lại. */
  clearReport(id: RequestId): void {
    this.run("UPDATE requests SET report_status = NULL, report_body = NULL, report_at = NULL WHERE id = ? AND state = 'accepted'", id);
  }

  /** Ghi thêm một lần nhắc agent báo cáo; trả về tổng số lần đã nhắc. */
  countNudge(id: RequestId): number {
    this.run("UPDATE requests SET nudges = nudges + 1 WHERE id = ?", id);
    return (this.get("SELECT nudges FROM requests WHERE id = ?", id)?.nudges as number | undefined) ?? 0;
  }

  // --- Câu hỏi và ghi chú gửi lên chủ ---

  insertNotice(input: { kind: NoticeKind; sessionId: SessionId; ownerId: SessionId; requestId: RequestId; body: string }): NoticeRow {
    const id = `ntc_${randomBytes(12).toString("hex")}`;
    this.run(
      "INSERT INTO notices (id, kind, session_id, owner_id, request_id, body, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      input.kind,
      input.sessionId,
      input.ownerId,
      input.requestId,
      input.body,
      input.kind === "question" ? "open" : "posted",
      this.clock.now(),
    );
    return this.getNotice(id) as NoticeRow;
  }

  /** Câu hỏi đang chờ trả lời của một agent. Mỗi agent chỉ có nhiều nhất một câu. */
  openQuestion(sessionId: SessionId): NoticeRow | null {
    const row = this.get(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE session_id = ? AND kind = 'question' AND state = 'open' LIMIT 1`, sessionId);
    return row ? toNotice(row) : null;
  }

  /** Các câu hỏi đang chờ một chủ trả lời, cũ trước. */
  openQuestionsFor(ownerId: SessionId): NoticeRow[] {
    return this.all(
      `SELECT ${NOTICE_COLUMNS} FROM notices WHERE owner_id = ? AND kind = 'question' AND state = 'open' ORDER BY created_at, rowid`,
      ownerId,
    ).map(toNotice);
  }

  /** Mọi câu hỏi đang mở, cũ trước. */
  openQuestions(): NoticeRow[] {
    return this.all(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE kind = 'question' AND state = 'open' ORDER BY created_at, rowid`).map(toNotice);
  }

  getNotice(id: string): NoticeRow | null {
    const row = this.get(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE id = ?`, id);
    return row ? toNotice(row) : null;
  }

  /** Ghi câu trả lời. `false`: câu hỏi không còn mở, không ghi gì. */
  answerQuestion(id: string, answer: string, by: "owner" | "human" = "owner"): boolean {
    return (
      this.run(
        "UPDATE notices SET state = 'answered', answer = ?, answered_by = ?, closed_at = ? WHERE id = ? AND kind = 'question' AND state = 'open'",
        answer,
        by,
        this.clock.now(),
        id,
      ) === 1
    );
  }

  /** Đưa một câu hỏi còn mở trở lại hàng chờ giao cho chủ, như một lời nhắc. */
  remindQuestion(id: string): boolean {
    return (
      this.run(
        "UPDATE notices SET message_id = NULL, reminders = reminders + 1, reminded_at = ? WHERE id = ? AND kind = 'question' AND state = 'open'",
        this.clock.now(),
        id,
      ) === 1
    );
  }

  /** Ghi một bậc leo thang của câu hỏi. `human`: bậc này là hàng chờ người. */
  escalateQuestion(id: string, human: boolean): void {
    const now = this.clock.now();
    this.run(
      "UPDATE notices SET escalations = escalations + 1, escalated_at = ?, human_at = CASE WHEN ? = 1 THEN COALESCE(human_at, ?) ELSE human_at END " +
        "WHERE id = ? AND kind = 'question' AND state = 'open'",
      now,
      human ? 1 : 0,
      now,
      id,
    );
  }

  /** Huỷ câu hỏi đang mở của một agent (bị dừng, bị đổi việc, hoặc đã có kết quả). Trả về số câu đã huỷ. */
  cancelQuestions(sessionId: SessionId): number {
    return this.run(
      "UPDATE notices SET state = 'canceled', closed_at = ? WHERE session_id = ? AND kind = 'question' AND state = 'open'",
      this.clock.now(),
      sessionId,
    );
  }

  /** Số câu hỏi hoặc ghi chú một yêu cầu đã dùng. */
  countNotices(requestId: RequestId, kind: NoticeKind): number {
    return (this.get("SELECT COUNT(*) AS n FROM notices WHERE request_id = ? AND kind = ?", requestId, kind)?.n as number | undefined) ?? 0;
  }

  /** Câu hỏi còn mở và ghi chú chưa xếp vào tin nào của một chủ, cũ trước. */
  undeliveredNotices(ownerId: SessionId): NoticeRow[] {
    return this.all(
      `SELECT ${NOTICE_COLUMNS} FROM notices WHERE owner_id = ? AND message_id IS NULL AND state IN ('open', 'posted') ORDER BY created_at, rowid`,
      ownerId,
    ).map(toNotice);
  }

  ownersWithUndeliveredNotices(): SessionId[] {
    return this.all("SELECT DISTINCT owner_id FROM notices WHERE message_id IS NULL AND state IN ('open', 'posted')").map((row) =>
      asSessionId(row.owner_id as string),
    );
  }

  assignNotices(ids: string[], messageId: MessageId): void {
    this.transaction(() => {
      for (const id of ids) {
        if (this.run("UPDATE notices SET message_id = ? WHERE id = ? AND message_id IS NULL", messageId, id) !== 1) {
          throw new TroperoError({ category: "internal_failure", operation: "ledger.assignNotices", message: `Notice ${id} is already assigned to a message.` });
        }
      }
    });
  }

  /** Mọi kết quả của một phiên, cũ trước. */
  resultsOf(sessionId: SessionId): ResultRow[] {
    return this.all(`SELECT ${RESULT_COLUMNS} FROM results WHERE session_id = ? ORDER BY result_index`, sessionId).map(toResult);
  }

  // --- Token ---

  /** Cấp token cho một phiên. Chỉ hàm băm được lưu; giá trị gốc chỉ trả về một lần ở đây. */
  issueToken(sessionId: SessionId): string {
    const token = `trp_${randomBytes(32).toString("base64url")}`;
    this.run("INSERT INTO tokens (hash, session_id, created_at) VALUES (?, ?, ?)", hashToken(token), sessionId, this.clock.now());
    return token;
  }

  /** Phiên sở hữu token; `null` nếu token lạ hoặc đã thu hồi. */
  resolveToken(token: string): SessionId | null {
    const row = this.get("SELECT session_id FROM tokens WHERE hash = ? AND revoked_at IS NULL", hashToken(token));
    return row ? asSessionId(row.session_id as string) : null;
  }

  revokeTokens(sessionId: SessionId): void {
    this.run("UPDATE tokens SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL", this.clock.now(), sessionId);
  }

  // --- Dãy số ---

  /** Số kế tiếp của một dãy, bắt đầu từ 1. Ví dụ `nextSequence("handle:scout")` → 1, 2, 3… */
  nextSequence(name: string): number {
    return this.transaction(() => {
      this.run("INSERT INTO sequences (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1", name);
      return (this.get("SELECT value FROM sequences WHERE name = ?", name) as Row).value as number;
    });
  }

  // --- Thao tác nhiều bước ---

  /** Ghi ý định trước khi chạm vào host, ví dụ `beginOperation("create_session", {...})`. */
  beginOperation(kind: string, payload: unknown): OperationRow {
    const id = newOperationId();
    this.run(
      "INSERT INTO operations (id, kind, state, payload, created_at) VALUES (?, ?, 'started', ?, ?)",
      id,
      kind,
      JSON.stringify(payload),
      this.clock.now(),
    );
    return toOperation(this.get("SELECT * FROM operations WHERE id = ?", id) as Row);
  }

  settleOperation(id: OperationId, state: "committed" | "rolled_back", outcome: string | null = null): void {
    this.run(
      "UPDATE operations SET state = ?, outcome = ?, settled_at = ? WHERE id = ? AND state = 'started'",
      state,
      outcome,
      this.clock.now(),
      id,
    );
  }

  /** Ý định chưa kết thúc: dấu hiệu tiến trình chết giữa chừng. */
  openOperations(): OperationRow[] {
    return this.all("SELECT * FROM operations WHERE state = 'started' ORDER BY created_at, rowid").map(toOperation);
  }

  // --- Lease ---

  /** Lấy hoặc gia hạn lease. `false`: người khác đang giữ và chưa hết hạn. */
  acquireLease(key: string, holder: string, ttlMs: number): boolean {
    return this.transaction(() => {
      const now = this.clock.now();
      this.run("DELETE FROM leases WHERE key = ? AND expires_at <= ?", key, now);
      const current = this.get("SELECT holder FROM leases WHERE key = ?", key);
      if (current && current.holder !== holder) return false;
      this.run(
        "INSERT INTO leases (key, holder, acquired_at, expires_at) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at",
        key,
        holder,
        now,
        now + ttlMs,
      );
      return true;
    });
  }

  releaseLease(key: string, holder: string): boolean {
    return this.run("DELETE FROM leases WHERE key = ? AND holder = ?", key, holder) > 0;
  }

  leaseHolder(key: string): string | null {
    const row = this.get("SELECT holder FROM leases WHERE key = ? AND expires_at > ?", key, this.clock.now());
    return row ? (row.holder as string) : null;
  }

  // --- Cấu hình ---

  getConfig(key: string): string | null {
    const row = this.get("SELECT value FROM config WHERE key = ?", key);
    return row ? (row.value as string) : null;
  }

  setConfig(key: string, value: string): void {
    this.run("INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  }

  // --- Bảo trì ---

  /**
   * Dọn dữ liệu đã xong và cũ hơn `olderThanMs`, để sổ cái không phình mãi khi chạy lâu.
   * Kết quả, câu hỏi và biên nhận được giữ nguyên: đó là bằng chứng. Tin đã giao chỉ bị xoá nội dung.
   * Token đã thu hồi cũng được giữ: `resume_agent` cần cho chúng hiệu lực lại.
   */
  prune(olderThanMs: number): PruneReport {
    const before = this.clock.now() - olderThanMs;
    return this.transaction(() => ({
      messageBodies: this.run("UPDATE outbox SET body = '' WHERE state IN ('confirmed', 'failed') AND body <> '' AND created_at < ?", before),
      operations: this.run("DELETE FROM operations WHERE state <> 'started' AND settled_at < ?", before),
    }));
  }

  /** Cập nhật thống kê cho bộ lập kế hoạch truy vấn và thu gọn file WAL. Rẻ; gọi định kỳ. */
  maintain(): void {
    this.db.exec("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);");
  }

  counts(): LedgerCounts {
    const count = (sql: string) => (this.get(sql)?.n as number | undefined) ?? 0;
    return {
      sessions: count("SELECT COUNT(*) AS n FROM sessions"),
      openSessions: count("SELECT COUNT(*) AS n FROM sessions WHERE closed_at IS NULL"),
      requests: count("SELECT COUNT(*) AS n FROM requests"),
      results: count("SELECT COUNT(*) AS n FROM results"),
      notices: count("SELECT COUNT(*) AS n FROM notices"),
      outbox: count("SELECT COUNT(*) AS n FROM outbox"),
      operations: count("SELECT COUNT(*) AS n FROM operations"),
      tokens: count("SELECT COUNT(*) AS n FROM tokens"),
    };
  }

  // --- Kiểm tra toàn vẹn ---

  /** Danh sách vi phạm; rỗng nghĩa là nhất quán. */
  check(): string[] {
    const problems: string[] = [];
    const integrity = this.all("PRAGMA integrity_check").map((row) => String(Object.values(row)[0]));
    if (!(integrity.length === 1 && integrity[0] === "ok")) problems.push(...integrity.map((line) => `integrity: ${line}`));
    for (const row of this.all("PRAGMA foreign_key_check")) problems.push(`broken foreign key: ${JSON.stringify(row)}`);
    for (const row of this.all(
      "SELECT o.id FROM outbox o LEFT JOIN receipts r ON r.message_id = o.id WHERE o.state = 'confirmed' AND r.message_id IS NULL",
    )) {
      problems.push(`message ${String(row.id)} is confirmed but has no receipt`);
    }
    for (const row of this.all(
      "SELECT r.message_id FROM receipts r JOIN outbox o ON o.id = r.message_id WHERE o.state <> 'confirmed'",
    )) {
      problems.push(`receipt ${String(row.message_id)} points to an unconfirmed message`);
    }
    return problems;
  }

  // --- Nội bộ ---

  private migrate(): void {
    const current = this.schemaVersion();
    if (current > MIGRATIONS.length) {
      throw new TroperoError({
        category: "invalid_request",
        operation: "ledger.open",
        message: `The ledger is at schema version ${current}, newer than this build supports (${MIGRATIONS.length}).`,
        nextAction: "Open this ledger with a newer tropero build.",
      });
    }
    for (let version = current; version < MIGRATIONS.length; version++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[version] as string);
        this.db.exec(`PRAGMA user_version = ${version + 1}`);
      });
    }
  }

  /** Biên dịch mỗi câu SQL một lần: vòng xử lý chạy cùng vài chục câu lệnh hàng nghìn lần mỗi giờ. */
  private statement(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      if (this.statements.size >= 512) this.statements.clear();
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  private run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.statement(sql).run(...params).changes);
  }

  private get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.statement(sql).get(...params) as Row | undefined;
  }

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.statement(sql).all(...params) as Row[];
  }

  private requireSession(id: SessionId, operation: string): SessionRow {
    const row = this.getSession(id);
    if (!row) throw new TroperoError({ category: "target_not_found", operation, message: `No session ${id} in the ledger.` });
    return row;
  }

  private requireMessage(id: MessageId, operation: string): OutboxRow {
    const row = this.getMessage(id);
    if (!row) throw new TroperoError({ category: "target_not_found", operation, message: `No message ${id} in the outbox.` });
    return row;
  }
}

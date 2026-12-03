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
import { RemoteStore } from "./remote.ts";
import { AttachedStore } from "./attached.ts";
import { TriggerStore } from "./triggers.ts";
import { WorkStore, type Sql } from "./work.ts";

export type SessionRole = "agent" | "lead" | "manager" | "chief";
/** Vai của một ghế điều phối (D56): mọi vai trừ agent. */
export const SEAT_ROLES = ["lead", "manager", "chief"] as const satisfies readonly SessionRole[];
export type SeatRole = (typeof SEAT_ROLES)[number];
export const isSeat = (role: SessionRole): role is SeatRole => role !== "agent";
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
/** `large`: context đã lớn (D50). `failing`: lượt cứ bị host cắt. `gone`: phiên host không còn (D51). */
export type RenewReason = "large" | "failing" | "gone" | "undeliverable";
export type OutboxState = "pending" | "sent" | "confirmed" | "failed";
export type DeliveryBehavior = "queue" | "steer" | "interrupt";
export type OperationState = "started" | "committed" | "rolled_back";
export type RequestKind = "task" | "steer" | "interrupt" | "reply";
export type RequestState = "accepted" | "settled" | "abandoned";
/** Cách agent tự báo một nhiệm vụ kết thúc. Cả ba đều là kết thúc hợp lệ. */
export type AgentOutcome = "completed" | "partial" | "not_done";
/** `failed` và `canceled` chỉ do hệ thống ghi. */
export type ResultStatus = AgentOutcome | "failed" | "canceled";
export const AGENT_OUTCOMES: readonly AgentOutcome[] = ["completed", "partial", "not_done"];

/** Phần có cấu trúc của một lời giao việc. Ví dụ `{ acceptance: ["Tests pass"], constraints: [], writes: ["src/auth"] }`. */
export interface Brief {
  /** Tiêu chí nhận, theo thứ tự; tiêu chí thứ n mang id `A<n>`. */
  acceptance: string[];
  constraints: string[];
  /** Làn ghi, tương đối với thư mục làm việc; `["."]` là cả thư mục. `null`: agent không ghi file. */
  writes: string[] | null;
}

export type CriterionStatus = "met" | "not_met" | "not_checked";

/** Lời khai của agent về một tiêu chí nhận. */
export interface CriterionClaim {
  id: string;
  status: CriterionStatus;
  evidence: string;
}

/** Phần có cấu trúc của một báo cáo: lời khai, không phải sự thật đã kiểm. */
export interface Claims {
  criteria: CriterionClaim[];
  /** Phần chưa làm, chưa kiểm, hoặc làm khác lời giao. */
  gaps: string;
}

export interface IntentRow {
  id: number;
  sessionId: SessionId;
  body: string;
  hash: string;
  createdAt: number;
  /** Lúc lời trong bản ghi này bị bỏ vì hết hạn lưu (D64). `null`: còn nguyên. */
  expiredAt: number | null;
}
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
  /** Dự án của một ghế (D57): thư mục Git chung, hoặc chính thư mục làm việc khi không thuộc repo nào. Agent: `null`. */
  project: string | null;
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
  /** Tổng token và tổng cache đọc gần nhất host báo cho cả phiên; chỉ dùng với provider báo tổng phiên. */
  usageMark: number;
  cacheMark: number;
  /** Cây chứa phiên này: id của phiên gốc. Phiên gốc trỏ vào chính nó. */
  treeId: SessionId;
  /** Lượt và token (vào cộng ra; cache đọc riêng) của cả đời phiên, kể cả phiên gốc. */
  turns: number;
  tokens: number;
  cacheTokens: number;
  /** Chế độ của phiên gốc; `null` với agent. */
  mode: LeadMode | null;
  /** Vì sao, và từ lúc nào, người được khuyên mở phiên kế nhiệm cho phiên gốc này. Hai trường cùng có hoặc cùng `null`. */
  renewReason: RenewReason | null;
  renewAdvisedAt: number | null;
  /** Dấu băm của cấu hình phiên lúc mở; `null` với phiên mở trước bản 9. Model thực chạy nằm ở `provider`. */
  definitionHash: string | null;
  /** Lúc người dừng ghế này (D102); `null`: ghế chạy bình thường. Agent không mang cờ: nó theo ghế gốc của cây. */
  haltedAt: number | null;
}

/** `flexible`: Lead tự làm được việc nhỏ. `orchestrate`: Lead chỉ đọc và giao việc. */
export type LeadMode = "flexible" | "orchestrate";

/** Bộ đếm hành vi của một cây, ví dụ số lần agent phải được nhắc báo cáo. */
export type TreeCounter = "nudges" | "rejections" | "alerts" | "budgetStops" | "reanchors";

/** Tổng của một cây: mọi phiên từng thuộc về nó, kể cả phiên gốc và các agent đã đóng. */
export interface TreeRow extends Record<TreeCounter, number> {
  id: SessionId;
  turns: number;
  tokens: number;
  cacheTokens: number;
  /** Token người cho thêm vào trần của cây. */
  tokensAdded: number;
  warnedAt: number | null;
  stoppedAt: number | null;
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
  project?: string | null;
  mode?: LeadMode | null;
  definitionHash?: string | null;
}

export interface OutboxRow {
  id: MessageId;
  recipientId: SessionId;
  kind: string;
  body: string;
  behavior: DeliveryBehavior;
  state: OutboxState;
  /** Tổng số lần gửi trong đời tin; id phía host của mỗi lần gửi lấy từ số này. */
  attempts: number;
  /** Số lần gửi đã có lúc người nhận sống lại hoặc đổi phiên host (D67): trần gửi tính trên `attempts - attemptsBase`. */
  attemptsBase: number;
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
  report: ({ status: AgentOutcome; body: string; at: number } & Claims) | null;
  /** Số lần agent đã bị nhắc vì kết thúc lượt mà không báo cáo. */
  nudges: number;
  brief: Brief | null;
  /** Lời của người mà nhiệm vụ này phục vụ; thừa kế từ lần giao phía trên. */
  intentId: number | null;
  /** Số lượt đã kết thúc và số token (vào cộng ra, không tính cache đọc) đã dùng cho nhiệm vụ này. */
  turns: number;
  tokens: number;
  /** Token đọc từ cache: không tính vào trần, ghi riêng để người thấy chi phí thật. */
  cacheTokens: number;
  /** Lúc nhiệm vụ hiện tại bắt đầu: lúc giao, hoặc lần đổi việc gần nhất. Mọi bộ đếm theo nhiệm vụ tính từ đây. */
  taskAt: number;
  /** Thời gian agent đã làm nhiệm vụ này, và lần cộng gần nhất. Xem `addActive`. */
  activeMs: number;
  activeAt: number | null;
  /**
   * Lúc phần thân của nhiệm vụ này bị bỏ vì hết hạn lưu (D64): lời giao, thân báo cáo, thân của các câu hỏi và ghi chú.
   * Tiêu đề, tiêu chí, lời khai và các bộ đếm ở lại. `null`: còn nguyên.
   */
  expiredAt: number | null;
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
  brief?: Brief | null;
  intentId?: number | null;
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
  /** Mã lý do của kết quả do hệ thống ghi, ví dụ `never_started`. */
  reason: string | null;
  /** Lời khai theo từng tiêu chí, khi agent báo cáo bằng tool. */
  claims: Claims | null;
  /** Số đo trên nhánh của agent; `null`: agent không có worktree riêng, hoặc kết quả chưa được đo. */
  work: ResultWork | null;
}

/**
 * Thứ tropero đọc được trên nhánh của một agent làm việc trong worktree riêng (D78, D90), lúc kết quả được giao cho chủ.
 * Đường dẫn tính từ thư mục làm việc của agent, cùng toạ độ với làn. Mỗi danh sách bị cắt; trường `…Count` là tổng thật.
 */
export interface ResultWork {
  branch: string;
  /** Thư mục làm việc của agent. */
  path: string;
  /** Commit worktree mọc ra: nơi chủ đang đứng lúc giao việc. */
  base: string;
  /** Đầu nhánh lúc đo. `null`: không đọc được, và `error` nói vì sao. */
  head: string | null;
  /** Commit mà phần của riêng agent được tính từ đó: tổ tiên chung với nhánh của chủ, hoặc `base`. Số đo cũ không có trường này. */
  from?: string;
  commits: number;
  /** File khác đi giữa `base` và `head`. */
  changed: string[];
  changedCount: number;
  /** Trong số đó, file nằm ngoài làn của nhiệm vụ. */
  outside: string[];
  outsideCount: number;
  /** Thay đổi chưa commit và file chưa theo dõi còn trong worktree: chúng không nằm trên nhánh. */
  uncommitted: string[];
  uncommittedCount: number;
  error: string | null;
}

/**
 * - `question`: agent hỏi chủ, chờ trả lời.
 * - `note`: ghi chú một chiều của agent.
 * - `escalation`: báo cho cấp trên của chủ rằng một câu hỏi chưa được trả lời.
 * - `answered`: báo cho chủ rằng người dùng đã trả lời thay.
 * - `alert`: cảnh báo do tropero viết về một agent. `open` thì đi theo thang như câu hỏi; `posted` thì chỉ báo một lần.
 * - `operator`: báo cho chủ một việc người đã làm thay nó từ dòng lệnh.
 */
export type NoticeKind = "question" | "note" | "escalation" | "answered" | "alert" | "operator";
/** Câu hỏi: `open` → `answered` hoặc `canceled`. Cảnh báo: `open` → `canceled`, hoặc `posted`. Các loại khác luôn là `posted`. */
export type NoticeState = "open" | "answered" | "canceled" | "posted";

/** Người gửi một thư là gì với người nhận (D59). `supervisor`: thư đi xuống; `staff`: thư đi lên; `peer`: hai ghế cùng vai. */
export type MailRelation = "supervisor" | "staff" | "peer";

/**
 * Thư giữa hai ghế. `senderGeneration`: phiên host thứ mấy của ghế gửi đã viết thư này, để kiểm toán (D63); 0 với thư từ máy khác.
 * Mỗi đầu là một ghế của sổ cái này, hoặc (D113) một ghế ở máy khác: đúng một trong `senderId` và `remoteSender` có giá trị, và
 * cũng thế với người nhận. Ít nhất một đầu ở đây.
 */
export interface MailRow {
  id: number;
  senderId: SessionId | null;
  senderGeneration: number;
  recipientId: SessionId | null;
  /** Dòng `remote_seats` của ghế ở máy khác. */
  remoteSender: number | null;
  remoteRecipient: number | null;
  /** Giờ gửi theo đồng hồ của máy gửi, với thư từ máy khác. Không so được với đồng hồ của máy này. */
  sentAt: number | null;
  relation: MailRelation;
  body: string;
  messageId: MessageId | null;
  createdAt: number;
  /** Lúc thân thư bị bỏ vì hết hạn lưu (D64). `null`: còn nguyên. */
  expiredAt: number | null;
}

/** Một câu hỏi đang mở mà một ghế giám sát gửi người (D104). `heard`: số lời của người mà bản ghi lời của ghế đã đếm lúc hỏi. */
export interface AskRow {
  id: number;
  sessionId: SessionId;
  question: string;
  heard: number;
  createdAt: number;
}

/** Ngày theo giờ máy của một thời điểm, ví dụ `2026-12-03`: khoá của trần token theo ngày (D107). */
export function dayOf(ms: number): string {
  const at = new Date(ms);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** Mức dùng của cả môi trường trong một ngày (D107). `added`: người cho thêm vào trần của ngày đó. */
export interface UsageDay {
  day: string;
  tokens: number;
  added: number;
  warnedAt: number | null;
  closedAt: number | null;
}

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
  /** Cảnh báo: mã của điều được báo, ví dụ `stalled`. */
  subject: string | null;
  /** Cảnh báo: khoá khử trùng, ví dụ id của tin không giao được. */
  ref: string | null;
}

/** Số dòng của các bảng chính, để theo dõi sổ cái có phình không. */
export interface LedgerCounts {
  sessions: number;
  openSessions: number;
  requests: number;
  results: number;
  notices: number;
  mail: number;
  intents: number;
  assignments: number;
  worktrees: number;
  approvals: number;
  asks: number;
  outbox: number;
  operations: number;
  tokens: number;
  /** Chỗ các dòng đang chiếm trong file, tính bằng kB: số trang đang dùng nhân kích thước trang. Trang trống chờ dùng lại không tính. */
  usedKb: number;
}

export interface PruneReport {
  /** Tin đã giao xong được xoá nội dung; dòng vẫn còn vì kết quả và biên nhận trỏ tới nó. */
  messageBodies: number;
  operations: number;
}

/** Một phiên host đã từng giữ một ghế (D65). `generation`: nó là người giữ thứ mấy. */
export interface PastHolder {
  generation: number;
  hostSessionId: HostSessionId;
  endedAt: number;
}

/** Biên nhận của một tin: lúc tropero thấy nó trong phiên nhận, và thấy bằng gì. */
export interface Receipt {
  confirmedAt: number;
  evidence: string;
}

/** Số mục vừa bị bỏ phần thân vì hết hạn lưu (D64). */
export interface ExpireReport {
  /** Nhiệm vụ: lời giao, thân báo cáo, thân của các câu hỏi và ghi chú của nó. */
  tasks: number;
  mail: number;
  intents: number;
  /** Phân công đã kết thúc: mục tiêu như Manager viết, lời khai của các lần nộp và đoạn đầu ra của các lần chạy cổng. */
  assignments: number;
  /** Mục duyệt đã có kết cục: lời xin như người đã đọc. */
  approvals: number;
  /** Lượt này đã chạm trần mỗi lượt: còn mục đủ điều kiện, nên gọi lại sớm. */
  more: boolean;
}

/** Thân của một bản ghi lời đã hết hạn: vẫn là JSON đúng dạng, không còn lời nào. */
const EXPIRED_INTENT = '{"messages":[],"dropped":0}';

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
  "id, host, host_session_id, provider, role, kind, definition, cwd, created_at, closed_at, observed_status, observed_at, turn_state, attention, attention_note, attention_at, handle, generation, usage_mark, cache_mark, tree_id, turns, tokens, cache_tokens, mode, renew_advised_at, definition_hash, renew_reason, project, halted_at";
const REQUEST_COLUMNS = "id, kind, owner_id, target_id, title, body, state, created_at, settled_at, report_mode, ticket, report, report_at, nudges, brief, intent_id, turns, tokens, cache_tokens, task_at, active_ms, active_at, expired_at";
const TREE_COLUMNS = "id, turns, tokens, cache_tokens, tokens_added, warned_at, stopped_at, nudges, rejections, alerts, budget_stops, reanchors";
const TREE_COUNTER_COLUMNS: Record<TreeCounter, string> = { nudges: "nudges", rejections: "rejections", alerts: "alerts", budgetStops: "budget_stops", reanchors: "reanchors" };
const RESULT_COLUMNS = "id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens, reason, claims, work";
const NOTICE_COLUMNS =
  "id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at, reminders, reminded_at, escalations, escalated_at, human_at, answered_by, subject, ref";
const OUTBOX_COLUMNS = "id, recipient_id, kind, body, behavior, state, attempts, attempts_base, ref_id, created_at, last_attempt_at, last_error";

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
    usageMark: row.usage_mark as number,
    cacheMark: row.cache_mark as number,
    treeId: asSessionId((row.tree_id as string | null) ?? (row.id as string)),
    turns: row.turns as number,
    tokens: row.tokens as number,
    cacheTokens: row.cache_tokens as number,
    mode: (row.mode as LeadMode | null) ?? null,
    renewReason: (row.renew_reason as RenewReason | null) ?? null,
    renewAdvisedAt: (row.renew_advised_at as number | null) ?? null,
    definitionHash: (row.definition_hash as string | null) ?? null,
    project: (row.project as string | null) ?? null,
    haltedAt: (row.halted_at as number | null) ?? null,
  };
}

function toTree(id: SessionId, row: Row | undefined): TreeRow {
  const count = (column: string) => (row?.[column] as number | undefined) ?? 0;
  return {
    id,
    turns: count("turns"),
    tokens: count("tokens"),
    cacheTokens: count("cache_tokens"),
    tokensAdded: count("tokens_added"),
    warnedAt: (row?.warned_at as number | null | undefined) ?? null,
    stoppedAt: (row?.stopped_at as number | null | undefined) ?? null,
    nudges: count("nudges"),
    rejections: count("rejections"),
    alerts: count("alerts"),
    budgetStops: count("budget_stops"),
    reanchors: count("reanchors"),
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
    report: row.report ? { ...(JSON.parse(row.report as string) as { status: AgentOutcome; body: string } & Claims), at: (row.report_at as number | null) ?? 0 } : null,
    nudges: row.nudges as number,
    brief: row.brief ? (JSON.parse(row.brief as string) as Brief) : null,
    intentId: (row.intent_id as number | null) ?? null,
    turns: row.turns as number,
    tokens: row.tokens as number,
    cacheTokens: row.cache_tokens as number,
    taskAt: row.task_at as number,
    activeMs: row.active_ms as number,
    activeAt: (row.active_at as number | null) ?? null,
    expiredAt: (row.expired_at as number | null) ?? null,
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
    reason: (row.reason as string | null) ?? null,
    claims: row.claims ? (JSON.parse(row.claims as string) as Claims) : null,
    work: row.work ? (JSON.parse(row.work as string) as ResultWork) : null,
  };
}

const MAIL_COLUMNS = "id, sender_id, sender_generation, recipient_id, relation, body, message_id, created_at, expired_at, remote_sender, remote_recipient, sent_at";
const INTENT_COLUMNS = "id, session_id, body, hash, created_at, expired_at";

function toMail(row: Row): MailRow {
  return {
    id: row.id as number,
    senderId: row.sender_id === null ? null : asSessionId(row.sender_id as string),
    senderGeneration: row.sender_generation as number,
    recipientId: row.recipient_id === null ? null : asSessionId(row.recipient_id as string),
    remoteSender: (row.remote_sender as number | null) ?? null,
    remoteRecipient: (row.remote_recipient as number | null) ?? null,
    sentAt: (row.sent_at as number | null) ?? null,
    relation: row.relation as MailRelation,
    body: row.body as string,
    messageId: (row.message_id as MessageId | null) ?? null,
    createdAt: row.created_at as number,
    expiredAt: (row.expired_at as number | null) ?? null,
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
    subject: (row.subject as string | null) ?? null,
    ref: (row.ref as string | null) ?? null,
  };
}

function toIntent(row: Row): IntentRow {
  return {
    id: row.id as number,
    sessionId: asSessionId(row.session_id as string),
    body: row.body as string,
    hash: row.hash as string,
    createdAt: row.created_at as number,
    expiredAt: (row.expired_at as number | null) ?? null,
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
    attemptsBase: row.attempts_base as number,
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
  /** Worktree, phân công, mục chờ duyệt và báo cáo lên Manager (G9). */
  readonly work: WorkStore;
  /** Tropero ở máy khác, ghế của chúng, và thư đi qua lại (G11). */
  readonly remote: RemoteStore;
  /** Trigger từ ngoài: các lần giao đã qua cổng (G11). */
  readonly triggers: TriggerStore;
  /** Phiên người tự mở trên host mà tropero đã gắn tool (G12). */
  readonly attached: AttachedStore;

  private constructor(db: DatabaseSync, clock: Clock) {
    this.db = db;
    this.clock = clock;
    const sql: Sql = {
      run: (text, ...params) => this.run(text, ...params),
      insert: (text, ...params) => Number(this.statement(text).run(...params).lastInsertRowid),
      get: (text, ...params) => this.get(text, ...params),
      all: (text, ...params) => this.all(text, ...params),
      transaction: (fn) => this.transaction(fn),
      now: () => this.clock.now(),
    };
    this.work = new WorkStore(sql);
    this.remote = new RemoteStore(sql);
    this.triggers = new TriggerStore(sql);
    this.attached = new AttachedStore(sql);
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
      "INSERT INTO sessions (id, host, host_session_id, provider, role, kind, definition, cwd, created_at, handle, tree_id, mode, definition_hash, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
      id,
      input.mode ?? null,
      input.definitionHash ?? null,
      input.project ?? null,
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

  /** Các ghế đang mở (D56), cũ trước. */
  openSeats(): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE role != 'agent' AND closed_at IS NULL ORDER BY created_at, rowid`).map(toSession);
  }

  /** Ghi dự án cho một ghế mở từ trước khi có cột này. Ghế đã có dự án thì giữ nguyên. */
  setProject(id: SessionId, project: string): void {
    this.run("UPDATE sessions SET project = ? WHERE id = ? AND project IS NULL", project, id);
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

  /** Ghi các ghế còn mở là đã bị dừng (D102). Trả về những ghế vừa đổi: ghế đã bị dừng từ trước giữ nguyên mốc cũ. */
  haltSessions(ids: readonly SessionId[]): SessionId[] {
    return this.transaction(() => {
      const now = this.clock.now();
      return ids.filter((id) => this.run("UPDATE sessions SET halted_at = ? WHERE id = ? AND halted_at IS NULL AND closed_at IS NULL AND role <> 'agent'", now, id) === 1);
    });
  }

  /** Cho các ghế đã bị dừng chạy lại. Trả về những ghế vừa đổi. */
  resumeSessions(ids: readonly SessionId[]): SessionId[] {
    return this.transaction(() => ids.filter((id) => this.run("UPDATE sessions SET halted_at = NULL WHERE id = ? AND halted_at IS NOT NULL", id) === 1));
  }

  /** Các ghế còn mở đang bị dừng, cũ trước. */
  haltedSeats(): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE halted_at IS NOT NULL AND closed_at IS NULL ORDER BY created_at, rowid`).map(toSession);
  }

  /** Đóng phiên và thu hồi token của nó. */
  closeSession(id: SessionId): void {
    this.transaction(() => {
      this.run("UPDATE sessions SET closed_at = COALESCE(closed_at, ?) WHERE id = ?", this.clock.now(), id);
      this.revokeTokens(id);
      // Workspace của một ghế vừa đóng phải được đổi tên (D99).
      this.run("UPDATE seat_workspaces SET owes = 1 WHERE session_id = ? AND workspace_id IS NOT NULL", id);
    });
  }

  /**
   * Đổi phiên host của một phiên đang mở (D32, D50), trong một giao dịch: thế hệ tăng một, mốc usage về 0 vì phiên host mới
   * đếm lại từ đầu, lời khuyên đổi phiên và cờ chú ý được gỡ, và mọi token trừ `keepTokenHash` bị **xoá** (D63):
   * token của người giữ cũ không còn trong sổ cái, nên không đường nào về sau bật lại được nó. Tin chưa có biên nhận của phiên
   * trở về `pending` với trần gửi đếm lại (D67): người giữ mới chưa nhận lần nào.
   * `false`: phiên đã đóng hoặc không còn trỏ vào `from` (đã đổi rồi), và không có gì được ghi.
   */
  renewSession(id: SessionId, input: { from: HostSessionId; to: HostSessionId; mode: LeadMode | null; definitionHash: string | null; keepTokenHash: string | null }): boolean {
    return this.transaction(() => {
      const renewed =
        this.run(
          "UPDATE sessions SET host_session_id = ?, generation = generation + 1, mode = ?, definition_hash = ?, usage_mark = 0, cache_mark = 0, renew_advised_at = NULL, renew_reason = NULL, " +
            "attention = NULL, attention_note = NULL, attention_at = NULL, turn_state = 'idle', observed_status = 'unknown', observed_at = NULL " +
            "WHERE id = ? AND host_session_id = ? AND closed_at IS NULL",
          input.to,
          input.mode,
          input.definitionHash,
          id,
          input.from,
        ) === 1;
      if (!renewed) return false;
      this.run("DELETE FROM tokens WHERE session_id = ? AND hash IS NOT ?", id, input.keepTokenHash);
      this.run("UPDATE outbox SET state = 'pending', attempts_base = attempts, last_attempt_at = NULL WHERE recipient_id = ? AND state IN ('pending', 'sent')", id);
      this.run("INSERT INTO past_holders (session_id, generation, host_session_id, ended_at) SELECT id, generation - 1, ?, ? FROM sessions WHERE id = ?", input.from, this.clock.now(), id);
      return true;
    });
  }

  /** Các phiên host đã từng giữ một ghế, cũ trước. Lần đổi phiên trước bản 15 của sổ cái không có ở đây. */
  pastHolders(id: SessionId): PastHolder[] {
    return this.all("SELECT generation, host_session_id, ended_at FROM past_holders WHERE session_id = ? ORDER BY generation", id).map((row) => ({
      generation: row.generation as number,
      hostSessionId: row.host_session_id as HostSessionId,
      endedAt: row.ended_at as number,
    }));
  }

  /** Đặt lý do của lời khuyên đổi phiên cho một phiên gốc, hoặc gỡ lời khuyên (`null`). `false`: không có gì đổi. */
  adviseRenew(id: SessionId, reason: RenewReason | null): boolean {
    return reason
      ? this.run("UPDATE sessions SET renew_reason = ?, renew_advised_at = ? WHERE id = ? AND renew_reason IS NOT ?", reason, this.clock.now(), id, reason) === 1
      : this.run("UPDATE sessions SET renew_reason = NULL, renew_advised_at = NULL WHERE id = ? AND renew_reason IS NOT NULL", id) === 1;
  }

  /** Phiên gốc đang mở mà người được khuyên đổi phiên, cũ trước. */
  renewAdvised(): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE renew_reason IS NOT NULL AND closed_at IS NULL ORDER BY renew_advised_at, rowid`).map(toSession);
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

  /** Mỗi phiên con có đúng một chủ; thêm chủ thứ hai sẽ ném lỗi. Agent vào cây của chủ; vai khác vẫn là gốc của cây riêng. */
  addOwnership(ownerId: SessionId, childId: SessionId): void {
    this.transaction(() => {
      this.run("INSERT INTO ownership_edges (child_id, owner_id, created_at) VALUES (?, ?, ?)", childId, ownerId, this.clock.now());
      this.run("UPDATE sessions SET tree_id = (SELECT tree_id FROM sessions WHERE id = ?) WHERE id = ? AND role = 'agent'", ownerId, childId);
    });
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

  /** Viết lại nội dung một tin chưa từng được gửi thử. Trả về `false` khi tin đã lên đường: lúc đó nó giữ nguyên. */
  rewriteMessage(id: MessageId, body: string): boolean {
    return this.run("UPDATE outbox SET body = ? WHERE id = ? AND state = 'pending' AND attempts = 0", body, id) === 1;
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

  /**
   * Đếm lại trần gửi cho mọi tin chưa có biên nhận của một người nhận (D67): nó vừa cho thấy nó còn chạy lượt.
   * Trạng thái `sent` giữ nguyên, nên bước tìm biên nhận xét transcript trước khi có lần gửi nào nữa.
   */
  regrantDeliveries(recipientId: SessionId): void {
    this.run("UPDATE outbox SET attempts_base = attempts WHERE recipient_id = ? AND state IN ('pending', 'sent') AND attempts_base <> attempts", recipientId);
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

  /**
   * Đánh hỏng một tin chưa có biên nhận. Người nhận còn mở thì kết quả, ghi chú và thư tin đang mang trở lại "chưa giao" (D62):
   * chúng thuộc về người nhận, không thuộc về tin. Người nhận đã đóng thì chúng nằm lại với tin hỏng.
   */
  failMessage(id: MessageId, error: string): void {
    this.transaction(() => {
      if (this.run("UPDATE outbox SET state = 'failed', last_error = ? WHERE id = ? AND state IN ('pending', 'sent')", error, id) !== 1) return;
      // Báo cáo thuộc về dự án, không thuộc về ghế Manager đã được gửi (D76): ghế đó đóng rồi thì nó chờ Manager kế tiếp.
      this.run("UPDATE work_reports SET message_id = NULL WHERE message_id = ?", id);
      if (!this.get("SELECT 1 FROM outbox o JOIN sessions s ON s.id = o.recipient_id WHERE o.id = ? AND s.closed_at IS NULL", id)) return;
      this.run("UPDATE results SET message_id = NULL WHERE message_id = ?", id);
      this.run("UPDATE notices SET message_id = NULL WHERE message_id = ?", id);
      this.run("UPDATE mail SET message_id = NULL WHERE message_id = ?", id);
    });
  }

  /** Các tin một loại đã gửi cho một phiên kể từ `since`, cũ trước. */
  messagesTo(recipientId: SessionId, kind: string, since: number): OutboxRow[] {
    return this.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE recipient_id = ? AND kind = ? AND created_at >= ? ORDER BY created_at, rowid`, recipientId, kind, since).map(toOutbox);
  }

  /** Mọi tin gắn với một tham chiếu (ví dụ id của yêu cầu), cũ trước. */
  messagesByRef(refId: string): OutboxRow[] {
    return this.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE ref_id = ? ORDER BY created_at, rowid`, refId).map(toOutbox);
  }

  receiptOf(id: MessageId): Receipt | null {
    const row = this.get("SELECT confirmed_at, evidence FROM receipts WHERE message_id = ?", id);
    return row ? { confirmedAt: row.confirmed_at as number, evidence: row.evidence as string } : null;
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
    const now = this.clock.now();
    this.run(
      "INSERT INTO requests (id, kind, owner_id, target_id, title, body, state, created_at, task_at, report_mode, ticket, brief, intent_id) VALUES (?, ?, ?, ?, ?, ?, 'accepted', ?, ?, ?, ?, ?, ?)",
      id,
      input.kind,
      input.ownerId,
      input.targetId,
      input.title ?? null,
      input.body,
      now,
      now,
      input.reportMode ?? "message",
      input.ticket ?? null,
      input.brief ? JSON.stringify(input.brief) : null,
      input.intentId ?? null,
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

  /** Yêu cầu đang mở của một phiên. Một phiên chỉ làm một nhiệm vụ tại một thời điểm. */
  openRequestOf(targetId: SessionId): RequestRow | null {
    const row = this.get(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE state = 'accepted' AND target_id = ? ORDER BY created_at, rowid LIMIT 1`, targetId);
    return row ? toRequest(row) : null;
  }

  /** Số lần `ownerId` đã giao việc kể từ `since`; dùng cho trần số lần giao của một nhiệm vụ. */
  countRequestsBy(ownerId: SessionId, since: number): number {
    return (this.get("SELECT COUNT(*) AS n FROM requests WHERE owner_id = ? AND created_at >= ?", ownerId, since)?.n as number | undefined) ?? 0;
  }

  /**
   * Cộng lượt và token vào một phiên, vào cây của nó, và vào nhiệm vụ nó đang làm nếu có (phiên gốc thì không có).
   * Nhận cả nhiệm vụ đã có kết quả: có host báo usage sau khi lượt cuối đã xong.
   */
  addUsage(sessionId: SessionId, requestId: RequestId | null, usage: { turns?: number; tokens?: number; cacheTokens?: number }): void {
    const amounts = [usage.turns ?? 0, usage.tokens ?? 0, usage.cacheTokens ?? 0];
    if (amounts.every((amount) => amount === 0)) return;
    this.transaction(() => {
      if (requestId) this.run("UPDATE requests SET turns = turns + ?, tokens = tokens + ?, cache_tokens = cache_tokens + ? WHERE id = ?", ...amounts, requestId);
      this.run("UPDATE sessions SET turns = turns + ?, tokens = tokens + ?, cache_tokens = cache_tokens + ? WHERE id = ?", ...amounts, sessionId);
      if (amounts[1] !== 0) this.run("INSERT INTO usage_days (day, tokens) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET tokens = tokens + excluded.tokens", dayOf(this.clock.now()), amounts[1] as number);
      this.run(
        "INSERT INTO trees (id, turns, tokens, cache_tokens) SELECT tree_id, ?, ?, ? FROM sessions WHERE id = ? " +
          "ON CONFLICT(id) DO UPDATE SET turns = turns + excluded.turns, tokens = tokens + excluded.tokens, cache_tokens = cache_tokens + excluded.cache_tokens",
        ...amounts,
        sessionId,
      );
    });
  }

  // --- Cây ---

  /** Tổng của một cây; cây chưa dùng gì thì mọi số là 0. */
  getTree(id: SessionId): TreeRow {
    return toTree(id, this.get(`SELECT ${TREE_COLUMNS} FROM trees WHERE id = ?`, id));
  }

  /** Token mọi cây của một dự án đã dùng tới giờ, cây đã đóng cũng tính. */
  tokensOfProject(project: string): number {
    return (this.get("SELECT COALESCE(SUM(t.tokens), 0) AS n FROM trees t JOIN sessions s ON s.id = t.id WHERE s.project = ?", project)?.n as number | undefined) ?? 0;
  }

  /** Mọi phiên từng thuộc một cây, kể cả đã đóng, cũ trước. */
  sessionsOfTree(id: SessionId): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE tree_id = ? ORDER BY created_at, rowid`, id).map(toSession);
  }

  /** Các phiên còn mở của một cây, cũ trước. Thứ được đọc ở mỗi nhịp: giá của nó theo số phiên đang mở, không theo lịch sử của cây. */
  openSessionsOfTree(id: SessionId): SessionRow[] {
    return this.all(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE tree_id = ? AND closed_at IS NULL ORDER BY created_at, rowid`, id).map(toSession);
  }

  /** Các cây đang mang mốc gần chạm trần hoặc đã chạm trần token, cũ trước. */
  flaggedTrees(): TreeRow[] {
    return this.all(`SELECT ${TREE_COLUMNS} FROM trees WHERE warned_at IS NOT NULL OR stopped_at IS NOT NULL ORDER BY COALESCE(stopped_at, warned_at), rowid`).map((row) =>
      toTree(asSessionId(row.id as string), row),
    );
  }

  countTree(id: SessionId, counter: TreeCounter, by = 1): void {
    const column = TREE_COUNTER_COLUMNS[counter];
    this.run(`INSERT INTO trees (id, ${column}) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET ${column} = ${column} + excluded.${column}`, id, by);
  }

  /** Tổng các bộ đếm hành vi của mọi cây. */
  treeTotals(): Record<TreeCounter, number> {
    const sums = Object.entries(TREE_COUNTER_COLUMNS).map(([counter, column]) => `COALESCE(SUM(${column}), 0) AS ${counter}`);
    return this.get(`SELECT ${sums.join(", ")} FROM trees`) as Record<TreeCounter, number>;
  }

  /** Ghi lúc cây được báo gần chạm trần (`warned`) hoặc bị dừng vì chạm trần (`stopped`). `false`: đã ghi từ trước. */
  markTree(id: SessionId, what: "warned" | "stopped"): boolean {
    const column = what === "warned" ? "warned_at" : "stopped_at";
    this.run("INSERT INTO trees (id) VALUES (?) ON CONFLICT(id) DO NOTHING", id);
    return this.run(`UPDATE trees SET ${column} = ? WHERE id = ? AND ${column} IS NULL`, this.clock.now(), id) === 1;
  }

  /** Gỡ một mốc của cây: mức dùng đã lùi xuống dưới ngưỡng của mốc đó vì trần được nới. `false`: mốc không có. */
  unmarkTree(id: SessionId, what: "warned" | "stopped"): boolean {
    const column = what === "warned" ? "warned_at" : "stopped_at";
    return this.run(`UPDATE trees SET ${column} = NULL WHERE id = ? AND ${column} IS NOT NULL`, id) === 1;
  }

  /** Người cho cây thêm token vào trần. Các mốc `warned`, `stopped` không tự gỡ: người gọi xét lại theo trần mới. */
  addTreeTokens(id: SessionId, tokens: number): TreeRow {
    this.run("INSERT INTO trees (id, tokens_added) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET tokens_added = tokens_added + excluded.tokens_added", id, tokens);
    return this.getTree(id);
  }

  /** Ghi tổng host vừa báo cho cả phiên. */
  setUsageMark(id: SessionId, mark: { tokens: number; cacheTokens: number }): void {
    this.run("UPDATE sessions SET usage_mark = ?, cache_mark = ? WHERE id = ?", mark.tokens, mark.cacheTokens, id);
  }

  /** `limit` kết quả mới nhất của các việc `ownerId` đã giao, cũ trước. */
  latestResultsOwnedBy(ownerId: SessionId, limit: number): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((column) => `r.${column}`).join(", ")} FROM results r JOIN requests q ON q.id = r.request_id ` +
        "WHERE q.owner_id = ? ORDER BY r.result_index DESC LIMIT ?",
      ownerId,
      limit,
    )
      .map(toResult)
      .reverse();
  }

  /** Kết quả của mọi việc `ownerId` đã giao kể từ `since`, cũ trước. Dùng khi `ownerId` không tự chuyển chúng lên được. */
  /** Kết quả do hệ thống ghi với một trong các lý do `reasons`, từ `since` trở đi, cho các agent của một cây; cũ trước (con trước cha). */
  resultsEndedIn(treeId: SessionId, reasons: readonly string[], since: number): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((column) => `r.${column}`).join(", ")} FROM results r JOIN sessions s ON s.id = r.session_id ` +
        `WHERE s.tree_id = ? AND r.reason IN (${reasons.map(() => "?").join(", ")}) AND r.created_at >= ? ORDER BY r.result_index`,
      treeId,
      ...reasons,
      since,
    ).map(toResult);
  }

  resultsOwnedBy(ownerId: SessionId, since: number): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((column) => `r.${column}`).join(", ")} FROM results r JOIN requests q ON q.id = r.request_id ` +
        "WHERE q.owner_id = ? AND q.created_at >= ? ORDER BY r.result_index",
      ownerId,
      since,
    ).map(toResult);
  }

  /**
   * Cộng thời gian hoạt động của một nhiệm vụ tới lúc này, mỗi lần tối đa `maxStepMs`: một quãng dài không ai đếm
   * (máy ngủ, tropero tắt) không bị tính là agent đã làm việc. `counts: false` (agent đang chờ chủ trả lời) chỉ dời mốc.
   * Ví dụ lần cộng trước cách 15 giây → cộng 15 giây; cách 9 giờ với `maxStepMs` 5 phút → cộng 5 phút.
   */
  addActive(id: RequestId, maxStepMs: number, counts: boolean): void {
    const now = this.clock.now();
    this.run(
      "UPDATE requests SET active_ms = active_ms + CASE WHEN ? THEN MIN(MAX(? - COALESCE(active_at, task_at), 0), ?) ELSE 0 END, active_at = ? WHERE id = ? AND state = 'accepted'",
      counts ? 1 : 0,
      now,
      Math.max(0, Math.round(maxStepMs)),
      now,
      id,
    );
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
    reason?: string | null;
    claims?: Claims | null;
  }): ResultRow | null {
    return this.transaction(() => {
      const request = this.getRequest(input.requestId);
      if (!request || request.state !== "accepted") return null;
      const now = this.clock.now();
      const id = `res_${randomBytes(12).toString("hex")}`;
      this.run(
        "INSERT INTO results (id, request_id, session_id, result_index, status, body, detail, inline, created_at, context_tokens, reason, claims) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
        input.reason ?? null,
        input.claims ? JSON.stringify(input.claims) : null,
      );
      this.run("UPDATE requests SET state = 'settled', settled_at = ? WHERE id = ?", now, request.id);
      // Nhiệm vụ đã có kết quả thì không còn câu hỏi hay cảnh báo nào về nó đáng chờ.
      this.run("UPDATE notices SET state = 'canceled', closed_at = ? WHERE request_id = ? AND state = 'open'", now, request.id);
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

  // --- Ý định gốc ---

  /**
   * Ghi lời của người gửi cho phiên gốc `sessionId`. Nội dung trùng bản ghi gần nhất của phiên đó thì dùng lại bản ghi ấy:
   * nhiều lần giao trong một lượt của Lead chung một ý định.
   */
  recordIntent(sessionId: SessionId, body: string): IntentRow {
    const hash = createHash("sha256").update(body).digest("hex");
    const latest = this.latestIntent(sessionId);
    if (latest && latest.hash === hash) return latest;
    const id = Number(this.statement("INSERT INTO intents (session_id, body, hash, created_at) VALUES (?, ?, ?, ?)").run(sessionId, body, hash, this.clock.now()).lastInsertRowid);
    return this.getIntent(id) as IntentRow;
  }

  /** Bản ghi lời của người gần nhất của một phiên gốc. */
  latestIntent(sessionId: SessionId): IntentRow | null {
    const row = this.get(`SELECT ${INTENT_COLUMNS} FROM intents WHERE session_id = ? ORDER BY id DESC LIMIT 1`, sessionId);
    return row ? toIntent(row) : null;
  }

  getIntent(id: number): IntentRow | null {
    const row = this.get(`SELECT ${INTENT_COLUMNS} FROM intents WHERE id = ?`, id);
    return row ? toIntent(row) : null;
  }

  /** Bản ghi lời của một phiên gốc như nó đứng ở thời điểm `at`; `null`: lúc đó chưa có bản ghi nào. */
  intentAsOf(sessionId: SessionId, at: number): IntentRow | null {
    const row = this.get(`SELECT ${INTENT_COLUMNS} FROM intents WHERE session_id = ? AND created_at <= ? ORDER BY id DESC LIMIT 1`, sessionId, at);
    return row ? toIntent(row) : null;
  }

  /**
   * Một phiên đọc được một ý định khi nó là phiên gốc đã nhận lời đó, từng được giao một việc phục vụ ý định đó, hoặc là Lead
   * của một phân công mang ý định đó (D70).
   */
  canReadIntent(sessionId: SessionId, intentId: number): boolean {
    return (
      this.get(
        "SELECT 1 AS ok FROM intents i WHERE i.id = ?1 AND (i.session_id = ?2 OR EXISTS (SELECT 1 FROM requests q WHERE q.intent_id = ?1 AND q.target_id = ?2) OR EXISTS (SELECT 1 FROM assignments a WHERE a.intent_id = ?1 AND a.lead_id = ?2))",
        intentId,
        sessionId,
      ) !== undefined
    );
  }

  /** Mọi nhiệm vụ từng giao cho một phiên, cũ trước. */
  requestsFor(targetId: SessionId): RequestRow[] {
    return this.all(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE target_id = ? ORDER BY created_at, rowid`, targetId).map(toRequest);
  }

  /** Nhiệm vụ mà một phiên đang mang tại thời điểm `at`: lần giao gần nhất không muộn hơn lúc đó. */
  requestCurrentAt(targetId: SessionId, at: number): RequestRow | null {
    const row = this.get(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE target_id = ? AND created_at <= ? ORDER BY created_at DESC, rowid DESC LIMIT 1`, targetId, at);
    return row ? toRequest(row) : null;
  }

  /**
   * Lúc một phiên giao việc gần nhất trước `before` mà lời của người đi kèm khác với `intentId`; `null` nếu chưa có lần nào.
   * Từ mốc đó tới `before`, mọi việc phiên giao đều mang cùng một bản lời của người.
   */
  lastTaskUnderOtherIntent(ownerId: SessionId, intentId: number | null, before: number): number | null {
    return (this.get("SELECT MAX(task_at) AS at FROM requests WHERE owner_id = ? AND task_at < ? AND intent_id IS NOT ?", ownerId, before, intentId)?.at as number | null | undefined) ?? null;
  }

  /** Số nhiệm vụ một phiên đã giao sau mốc `since`, và số kết quả đã về cho các việc nó giao sau mốc đó. */
  ownedSince(ownerId: SessionId, since: number): { tasks: number; results: number } {
    const tasks = this.get("SELECT COUNT(*) AS n FROM requests WHERE owner_id = ? AND kind = 'task' AND created_at > ?", ownerId, since);
    const results = this.get("SELECT COUNT(*) AS n FROM results r JOIN requests q ON q.id = r.request_id WHERE q.owner_id = ? AND r.created_at > ?", ownerId, since);
    return { tasks: Number(tasks?.n ?? 0), results: Number(results?.n ?? 0) };
  }

  /** `limit` kết quả mới nhất, ghi sau mốc `since`, của các việc `ownerId` đã giao; cũ trước. */
  resultsOwnedSince(ownerId: SessionId, since: number, limit: number): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((column) => `r.${column}`).join(", ")} FROM results r JOIN requests q ON q.id = r.request_id ` +
        "WHERE q.owner_id = ? AND r.created_at > ? ORDER BY r.result_index DESC LIMIT ?",
      ownerId,
      since,
      limit,
    )
      .map(toResult)
      .reverse();
  }

  /** `limit` nhiệm vụ gần nhất một phiên đã giao, cũ trước. */
  requestsOwnedBy(ownerId: SessionId, limit: number): RequestRow[] {
    return this.all(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE owner_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`, ownerId, limit).map(toRequest).reverse();
  }

  /** Mọi câu hỏi, ghi chú, cảnh báo và tin báo thuộc một nhiệm vụ, cũ trước. */
  noticesOf(requestId: RequestId): NoticeRow[] {
    return this.all(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE request_id = ? ORDER BY created_at, rowid`, requestId).map(toNotice);
  }

  /** Những nhiệm vụ đã dùng một kết quả: được đính kèm lúc giao (`attachedTo`), hoặc mang nó lên chủ kèm báo cáo (`handedUpBy`). */
  usesOfResult(resultId: string): { attachedTo: RequestId[]; handedUpBy: RequestId[] } {
    const ids = (sql: string) => this.all(sql, resultId).map((row) => row.request_id as RequestId);
    return {
      attachedTo: ids("SELECT a.request_id FROM attachments a JOIN requests q ON q.id = a.request_id WHERE a.kind = 'result' AND a.target = ? ORDER BY q.created_at, q.rowid"),
      handedUpBy: ids("SELECT h.request_id FROM handoffs h JOIN requests q ON q.id = h.request_id WHERE h.result_id = ? ORDER BY q.created_at, q.rowid"),
    };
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

  /** Kết quả mà chủ chưa nhận: chưa xếp vào tin nào, hoặc tin mang nó chưa có biên nhận. Cũ trước. */
  unreceivedResults(ownerId: SessionId): ResultRow[] {
    return this.all(
      `SELECT ${RESULT_COLUMNS.split(", ").map((c) => `r.${c}`).join(", ")} FROM results r JOIN requests q ON q.id = r.request_id LEFT JOIN outbox o ON o.id = r.message_id ` +
        "WHERE q.owner_id = ? AND r.inline = 0 AND (r.message_id IS NULL OR o.state IN ('pending', 'sent')) ORDER BY r.created_at, r.rowid",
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
  retaskRequest(id: RequestId, task: { title: string; body: string; ticket?: string | null; brief?: Brief | null; intentId?: number | null }): boolean {
    return (
      this.run(
        // Nhiệm vụ mới thì các bộ đếm của nhiệm vụ tính lại từ đầu: trần là của một nhiệm vụ, không phải của một phiên.
        "UPDATE requests SET title = ?, body = ?, ticket = COALESCE(?, ticket), brief = ?, intent_id = ?, report = NULL, report_at = NULL, nudges = 0, " +
          "task_at = ?, turns = 0, tokens = 0, cache_tokens = 0, active_ms = 0, active_at = NULL WHERE id = ? AND state = 'accepted'",
        task.title,
        task.body,
        task.ticket ?? null,
        task.brief ? JSON.stringify(task.brief) : null,
        task.intentId ?? null,
        this.clock.now(),
        id,
      ) === 1
    );
  }

  /** Đổi làn ghi của một nhiệm vụ đang mở, giữ nguyên phần còn lại của lời giao. */
  setLane(id: RequestId, writes: string[]): boolean {
    return this.run("UPDATE requests SET brief = json_set(brief, '$.writes', json(?)) WHERE id = ? AND state = 'accepted' AND brief IS NOT NULL", JSON.stringify(writes), id) === 1;
  }

  /** Ghi báo cáo của agent cho một yêu cầu đang mở. Gọi lại thì báo cáo sau thay báo cáo trước. */
  setReport(id: RequestId, report: { status: AgentOutcome; body: string } & Claims): boolean {
    const stored = JSON.stringify({ status: report.status, body: report.body, criteria: report.criteria, gaps: report.gaps });
    return this.run("UPDATE requests SET report = ?, report_at = ? WHERE id = ? AND state = 'accepted'", stored, this.clock.now(), id) === 1;
  }

  /** Bỏ báo cáo đang chờ: agent vừa nhận thêm tin, hoặc vừa hỏi chủ, nên phải báo cáo lại. */
  clearReport(id: RequestId): void {
    this.run("UPDATE requests SET report = NULL, report_at = NULL WHERE id = ? AND state = 'accepted'", id);
  }

  /** Ghi thêm một lần nhắc agent báo cáo; trả về tổng số lần đã nhắc. */
  countNudge(id: RequestId): number {
    this.run("UPDATE requests SET nudges = nudges + 1 WHERE id = ?", id);
    return (this.get("SELECT nudges FROM requests WHERE id = ?", id)?.nudges as number | undefined) ?? 0;
  }

  // --- Câu hỏi và ghi chú gửi lên chủ ---

  /** `open`: mục chờ người nhận xử lý và đi theo thang nhắc, leo. Mặc định chỉ câu hỏi là `open`. */
  insertNotice(input: {
    kind: NoticeKind;
    sessionId: SessionId;
    ownerId: SessionId;
    requestId: RequestId;
    body: string;
    open?: boolean;
    subject?: string | null;
    ref?: string | null;
  }): NoticeRow {
    const id = `ntc_${randomBytes(12).toString("hex")}`;
    this.run(
      "INSERT INTO notices (id, kind, session_id, owner_id, request_id, body, state, created_at, subject, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      input.kind,
      input.sessionId,
      input.ownerId,
      input.requestId,
      input.body,
      (input.open ?? input.kind === "question") ? "open" : "posted",
      this.clock.now(),
      input.subject ?? null,
      input.ref ?? null,
    );
    return this.getNotice(id) as NoticeRow;
  }

  /** Cảnh báo còn mở về một agent, theo mã. */
  openAlert(sessionId: SessionId, subject: string): NoticeRow | null {
    const row = this.get(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE session_id = ? AND kind = 'alert' AND state = 'open' AND subject = ? LIMIT 1`, sessionId, subject);
    return row ? toNotice(row) : null;
  }

  /** Đóng cảnh báo còn mở của một agent: điều được báo không còn đúng. Bỏ `subject` thì đóng mọi cảnh báo. */
  closeAlerts(sessionId: SessionId, subject?: string): number {
    const now = this.clock.now();
    return subject === undefined
      ? this.run("UPDATE notices SET state = 'canceled', closed_at = ? WHERE session_id = ? AND kind = 'alert' AND state = 'open'", now, sessionId)
      : this.run("UPDATE notices SET state = 'canceled', closed_at = ? WHERE session_id = ? AND kind = 'alert' AND state = 'open' AND subject = ?", now, sessionId, subject);
  }

  /** Đã từng có cảnh báo mang khoá này chưa. */
  hasAlert(ref: string): boolean {
    return this.get("SELECT 1 AS ok FROM notices WHERE ref = ? AND kind = 'alert' LIMIT 1", ref) !== undefined;
  }

  /** Mọi mục còn mở (câu hỏi và cảnh báo), cũ trước: đây là những thứ đi theo thang. */
  openLadder(): NoticeRow[] {
    return this.all(`SELECT ${NOTICE_COLUMNS} FROM notices WHERE state = 'open' ORDER BY created_at, rowid`).map(toNotice);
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
        "UPDATE notices SET message_id = NULL, reminders = reminders + 1, reminded_at = ? WHERE id = ? AND state = 'open'",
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
        "WHERE id = ? AND state = 'open'",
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

  // --- Thư giữa các ghế (D59) ---

  /**
   * Ghi một thư. Mỗi đầu là một ghế ở đây (`senderId`, `recipientId`) hoặc một ghế ở máy khác (`remoteSender`, `remoteRecipient`:
   * dòng của `remote_seats`). `sentAt`: giờ gửi theo đồng hồ của máy gửi, với thư từ máy khác.
   */
  insertMail(
    input: { relation: MailRelation; body: string } & ({ senderId: SessionId; senderGeneration: number } | { remoteSender: number; sentAt: number }) & ({ recipientId: SessionId } | { remoteRecipient: number }),
  ): MailRow {
    const id = Number(
      this.statement(
        "INSERT INTO mail (sender_id, sender_generation, recipient_id, relation, body, created_at, remote_sender, remote_recipient, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        "senderId" in input ? input.senderId : null,
        "senderId" in input ? input.senderGeneration : 0,
        "recipientId" in input ? input.recipientId : null,
        input.relation,
        input.body,
        this.clock.now(),
        "remoteSender" in input ? input.remoteSender : null,
        "remoteRecipient" in input ? input.remoteRecipient : null,
        "remoteSender" in input ? input.sentAt : null,
      ).lastInsertRowid,
    );
    return this.getMail(id) as MailRow;
  }

  getMail(id: number): MailRow | null {
    const row = this.get(`SELECT ${MAIL_COLUMNS} FROM mail WHERE id = ?`, id);
    return row ? toMail(row) : null;
  }

  /** Thư chưa xếp vào tin nào của một ghế nhận, cũ trước. */
  undeliveredMail(recipientId: SessionId): MailRow[] {
    return this.all(`SELECT ${MAIL_COLUMNS} FROM mail WHERE recipient_id = ? AND message_id IS NULL ORDER BY id`, recipientId).map(toMail);
  }

  ownersWithUndeliveredMail(): SessionId[] {
    return this.all("SELECT DISTINCT recipient_id FROM mail WHERE message_id IS NULL AND recipient_id IS NOT NULL").map((row) => asSessionId(row.recipient_id as string));
  }

  assignMail(ids: number[], messageId: MessageId): void {
    this.transaction(() => {
      for (const id of ids) {
        if (this.run("UPDATE mail SET message_id = ? WHERE id = ? AND message_id IS NULL", messageId, id) !== 1) {
          throw new TroperoError({ category: "internal_failure", operation: "ledger.assignMail", message: `Mail ${id} is already assigned to a message.` });
        }
      }
    });
  }

  /** Thư mà ghế nhận chưa đọc: chưa xếp vào tin nào, hoặc tin mang nó chưa có biên nhận. Cũ trước. */
  unreceivedMail(recipientId: SessionId): MailRow[] {
    return this.all(
      `SELECT ${MAIL_COLUMNS.split(", ").map((c) => `m.${c}`).join(", ")} FROM mail m LEFT JOIN outbox o ON o.id = m.message_id ` +
        "WHERE m.recipient_id = ? AND (m.message_id IS NULL OR o.state IN ('pending', 'sent')) ORDER BY m.id",
      recipientId,
    ).map(toMail);
  }

  /**
   * Thư một ghế đã đọc (tin mang nó có biên nhận) trong khoảng `(after, until]`, mới trước, nhiều nhất `limit` thư;
   * `readAt` là lúc có biên nhận. Cho chuỗi truy vết (D65, D68).
   */
  mailReadBetween(recipientId: SessionId, after: number, until: number, limit: number): Array<MailRow & { readAt: number }> {
    return this.all(
      `SELECT ${MAIL_COLUMNS.split(", ").map((c) => `m.${c}`).join(", ")}, r.confirmed_at AS read_at FROM mail m JOIN receipts r ON r.message_id = m.message_id ` +
        "WHERE m.recipient_id = ? AND r.confirmed_at > ? AND r.confirmed_at <= ? ORDER BY r.confirmed_at DESC, m.id DESC LIMIT ?",
      recipientId,
      after,
      until,
      limit,
    ).map((row) => ({ ...toMail(row), readAt: row.read_at as number }));
  }

  /** Số thư một ghế đã gửi từ thời điểm `since`. */
  countMailSentSince(senderId: SessionId, since: number): number {
    return (this.get("SELECT COUNT(*) AS n FROM mail WHERE sender_id = ? AND created_at >= ?", senderId, since)?.n as number | undefined) ?? 0;
  }

  /** `limit` thư gần nhất còn thân mà một ghế đã gửi hoặc được gửi, cũ trước. */
  recentMailOf(seatId: SessionId, limit: number): MailRow[] {
    return this.all(`SELECT ${MAIL_COLUMNS} FROM mail WHERE (sender_id = ? OR recipient_id = ?) AND expired_at IS NULL ORDER BY id DESC LIMIT ?`, seatId, seatId, limit)
      .map(toMail)
      .reverse();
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

  /**
   * Nối một token do người gọi tự dựng vào một phiên (D121): token của một phiên mở tay được suy ra từ id của nó, nên mọi lần mở
   * nhận cùng một chuỗi. Token đã có dòng thì giữ nguyên, kể cả khi đã bị thu hồi.
   */
  bindToken(token: string, sessionId: SessionId): void {
    this.run("INSERT INTO tokens (hash, session_id, created_at) VALUES (?, ?, ?) ON CONFLICT(hash) DO NOTHING", hashToken(token), sessionId, this.clock.now());
  }

  /** Phiên sở hữu token; `null` nếu token lạ hoặc đã thu hồi. */
  resolveToken(token: string): SessionId | null {
    const row = this.get("SELECT session_id FROM tokens WHERE hash = ? AND revoked_at IS NULL", hashToken(token));
    return row ? asSessionId(row.session_id as string) : null;
  }

  /**
   * Ghi tên các tool vừa trả cho một lần `tools/list` mang token này (D66). Chỉ ghi khi danh sách đổi. Ghi theo token, không
   * theo dòng phiên: client của một phiên hỏi ngay khi tiến trình của nó chạy, có khi trước cả lúc phiên được ghi vào sổ cái.
   */
  noteListed(token: string, names: string[]): void {
    const listed = JSON.stringify(names);
    this.run("UPDATE tokens SET listed = ?1 WHERE hash = ?2 AND revoked_at IS NULL AND listed IS NOT ?1", listed, hashToken(token));
  }

  /**
   * Tên các tool mà người giữ hiện tại của một ghế đã lấy ở lần hỏi gần nhất (D66). `null`: chưa có số liệu, vì phiên chưa hỏi
   * lần nào hoặc mở trước khi sổ cái ghi việc này.
   */
  listedBy(sessionId: SessionId): string[] | null {
    const row = this.get("SELECT listed FROM tokens WHERE session_id = ? AND revoked_at IS NULL AND listed IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1", sessionId);
    return row ? (JSON.parse(row.listed as string) as string[]) : null;
  }

  revokeTokens(sessionId: SessionId): void {
    this.run("UPDATE tokens SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL", this.clock.now(), sessionId);
  }

  /** Dấu băm lưu trong sổ cái của một token: thứ duy nhất về token được phép ghi lại, ví dụ trong một ý định. */
  tokenHash(token: string): string {
    return hashToken(token);
  }

  /** Thu hồi đúng một token, theo dấu băm của nó. */
  revokeToken(hash: string): void {
    this.run("UPDATE tokens SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL", this.clock.now(), hash);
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

  /** Danh tính của sổ cái này, sinh một lần: thứ phân biệt nó với một sổ cái khác từng dùng cùng host (D112). Ví dụ `9f2c41d07a3be518`. */
  identity(): string {
    return this.transaction(() => {
      const known = this.getConfig("ledger.id");
      if (known !== null) return known;
      const id = randomBytes(8).toString("hex");
      this.setConfig("ledger.id", id);
      return id;
    });
  }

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

  /**
   * Bỏ phần thân của thứ đã cũ hơn `olderThanMs` (D64). Dòng, khoá, trạng thái, tiêu đề, tiêu chí, lời khai và các mốc thời gian ở lại,
   * kèm mốc `expired_at`: mọi tham chiếu vẫn trỏ đúng, chỉ không còn chữ để đọc. Không đụng tới:
   * - nhiệm vụ còn mở;
   * - nhiệm vụ có kết quả, câu hỏi hay ghi chú chưa có biên nhận trong khi chủ của nó còn mở;
   * - nhiệm vụ có kết quả đang được một nhiệm vụ chưa hết hạn đính kèm hoặc gửi kèm báo cáo;
   * - thư chưa có biên nhận khi ghế nhận còn mở, và thư gửi sang máy khác chưa có câu trả lời của máy đó;
   * - bản ghi lời mà một nhiệm vụ hay một phân công chưa hết hạn còn trỏ tới, và bản mới nhất của một phiên gốc còn mở;
   * - mọi nhiệm vụ trong cây của một phân công chưa kết thúc (D82): Manager quyết việc tích hợp trên chính những văn bản đó;
   * - lời xin của một mục duyệt còn mở, và của một mục đã duyệt mà việc chưa xong.
   * Mỗi lần gọi làm nhiều nhất `limit` mục mỗi loại, trong một giao dịch: một sổ cái tồn đọng lớn không chặn vòng điều phối.
   */
  expire(olderThanMs: number, limit = 500): ExpireReport {
    const now = this.clock.now();
    const before = now - olderThanMs;
    const waiting = (item: string) =>
      `(${item}.message_id IS NULL OR EXISTS (SELECT 1 FROM outbox o WHERE o.id = ${item}.message_id AND o.state IN ('pending', 'sent')))`;
    return this.transaction(() => {
      const tasks = this.all(
        "SELECT q.id FROM requests q WHERE q.expired_at IS NULL AND q.state <> 'accepted' AND q.settled_at < ?1 " +
          `AND NOT EXISTS (SELECT 1 FROM results r JOIN sessions w ON w.id = q.owner_id WHERE r.request_id = q.id AND r.inline = 0 AND w.closed_at IS NULL AND ${waiting("r")}) ` +
          `AND NOT EXISTS (SELECT 1 FROM notices n JOIN sessions w ON w.id = n.owner_id WHERE n.request_id = q.id AND n.state IN ('open', 'posted') AND w.closed_at IS NULL AND ${waiting("n")}) ` +
          "AND NOT EXISTS (SELECT 1 FROM results r JOIN attachments a ON a.kind = 'result' AND a.target = r.id JOIN requests t ON t.id = a.request_id WHERE r.request_id = q.id AND t.expired_at IS NULL) " +
          "AND NOT EXISTS (SELECT 1 FROM results r JOIN handoffs h ON h.result_id = r.id JOIN requests t ON t.id = h.request_id WHERE r.request_id = q.id AND t.expired_at IS NULL) " +
          "AND NOT EXISTS (SELECT 1 FROM sessions w JOIN assignments a ON a.lead_id = w.tree_id WHERE w.id = q.target_id AND a.ended_at IS NULL) " +
          "ORDER BY q.settled_at LIMIT ?2",
        before,
        limit,
      ).map((row) => row.id as string);
      for (const id of tasks) {
        this.run("UPDATE requests SET body = '', report = NULL, expired_at = ? WHERE id = ?", now, id);
        this.run("UPDATE results SET body = '' WHERE request_id = ?", id);
        this.run("UPDATE gate_runs SET excerpt = '' WHERE request_id = ?", id);
        this.run("UPDATE notices SET body = '', answer = CASE WHEN answer IS NULL THEN NULL ELSE '' END WHERE request_id = ?", id);
      }
      const local = this.run(
        "UPDATE mail SET body = '', expired_at = ?1 WHERE id IN (SELECT m.id FROM mail m JOIN sessions s ON s.id = m.recipient_id " +
          `WHERE m.expired_at IS NULL AND m.created_at < ?2 AND (s.closed_at IS NOT NULL OR NOT ${waiting("m")}) ORDER BY m.created_at LIMIT ?3)`,
        now,
        before,
        limit,
      );
      const mail =
        local +
        this.run(
          "UPDATE mail SET body = '', expired_at = ?1 WHERE id IN (SELECT m.id FROM mail m WHERE m.recipient_id IS NULL AND m.expired_at IS NULL AND m.created_at < ?2 " +
            "AND NOT EXISTS (SELECT 1 FROM remote_outbox o WHERE o.mail_id = m.id AND o.state = 'queued') ORDER BY m.created_at LIMIT ?3)",
          now,
          before,
          limit - local,
        );
      const intents = this.run(
        "UPDATE intents SET body = ?1, expired_at = ?2 WHERE id IN (SELECT i.id FROM intents i JOIN sessions s ON s.id = i.session_id " +
          "WHERE i.expired_at IS NULL AND i.created_at < ?3 AND NOT EXISTS (SELECT 1 FROM requests q WHERE q.intent_id = i.id AND q.expired_at IS NULL) " +
          "AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.intent_id = i.id AND a.expired_at IS NULL) " +
          "AND (s.closed_at < ?3 OR i.id <> (SELECT MAX(id) FROM intents WHERE session_id = i.session_id)) ORDER BY i.created_at LIMIT ?4)",
        EXPIRED_INTENT,
        now,
        before,
        limit,
      );
      const assignments = this.all("SELECT id FROM assignments WHERE expired_at IS NULL AND ended_at IS NOT NULL AND ended_at < ?1 ORDER BY ended_at LIMIT ?2", before, limit).map((row) => Number(row.id));
      for (const id of assignments) {
        this.run("UPDATE assignments SET body = '', expired_at = ? WHERE id = ?", now, id);
        this.work.expireSubmissions(id);
      }
      const approvals = this.work.expireApprovalText(before, limit);
      const full = [tasks.length, mail, intents, assignments.length, approvals].includes(limit);
      return { tasks: tasks.length, mail, intents, assignments: assignments.length, approvals, more: full };
    });
  }

  // --- Lời gọi người (D103) ---

  /** Một mục của hàng chờ người đã được gọi mấy lần, lần cuối lúc nào. `null`: chưa lần nào. */
  humanCall(item: string): { count: number; firstAt: number; lastAt: number } | null {
    const row = this.get("SELECT count, first_at, last_at FROM human_calls WHERE item = ?", item);
    return row ? { count: Number(row.count), firstAt: Number(row.first_at), lastAt: Number(row.last_at) } : null;
  }

  /** Ghi một lần gọi người về một mục. */
  noteHumanCall(item: string): void {
    const now = this.clock.now();
    this.run("INSERT INTO human_calls (item, count, first_at, last_at) VALUES (?, 1, ?, ?) ON CONFLICT(item) DO UPDATE SET count = count + 1, last_at = excluded.last_at", item, now, now);
  }

  /** Quên mọi mục không còn trong hàng chờ. `waiting`: khoá của các mục đang chờ. */
  keepHumanCalls(waiting: readonly string[]): void {
    const keep = new Set(waiting);
    for (const row of this.all("SELECT item FROM human_calls")) if (!keep.has(String(row.item))) this.run("DELETE FROM human_calls WHERE item = ?", String(row.item));
  }

  // --- Trần token theo ngày của môi trường (D107) ---

  /** Mức dùng của một ngày; ngày chưa dùng gì thì mọi số là 0. */
  usageDay(day: string): UsageDay {
    const row = this.get("SELECT tokens, added, warned_at, closed_at FROM usage_days WHERE day = ?", day);
    return { day, tokens: Number(row?.tokens ?? 0), added: Number(row?.added ?? 0), warnedAt: (row?.warned_at as number | null | undefined) ?? null, closedAt: (row?.closed_at as number | null | undefined) ?? null };
  }

  /** Người cho một ngày thêm token vào trần. Các mốc không tự gỡ: người gọi xét lại theo trần mới. */
  addDayTokens(day: string, tokens: number): void {
    this.run("INSERT INTO usage_days (day, added) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET added = added + excluded.added", day, tokens);
  }

  /** Ghi hoặc gỡ một mốc của ngày: `warned` (gần chạm trần), `closed` (cửa nhận việc đã đóng). */
  markDay(day: string, what: "warned" | "closed", on: boolean): void {
    const column = what === "warned" ? "warned_at" : "closed_at";
    this.run("INSERT INTO usage_days (day) VALUES (?) ON CONFLICT(day) DO NOTHING", day);
    this.run(`UPDATE usage_days SET ${column} = ? WHERE day = ?`, on ? this.clock.now() : null, day);
  }

  /** Ghi rằng một ghế gốc vừa bị từ chối việc mới vì trần ngày. Một ghế một dòng. */
  noteBudgetRefusal(sessionId: SessionId, day: string): void {
    this.run("INSERT INTO budget_refusals (session_id, day) VALUES (?, ?) ON CONFLICT(session_id) DO NOTHING", sessionId, day);
  }

  /** Lấy ra, và quên, các ghế đã bị từ chối: gọi lúc cửa mở lại, trong giao dịch xếp tin báo cho chúng. */
  takeBudgetRefusals(): Array<{ sessionId: SessionId; day: string }> {
    const rows = this.all("SELECT session_id, day FROM budget_refusals ORDER BY rowid").map((row) => ({ sessionId: asSessionId(row.session_id as string), day: row.day as string }));
    if (rows.length > 0) this.run("DELETE FROM budget_refusals");
    return rows;
  }

  // --- Ghế do Chief mở (D100) ---

  /** Ghi ai đã mở một ghế và phần việc viết cho nó. Gọi trong giao dịch ghi phiên của ghế đó. */
  noteOrigin(sessionId: SessionId, openedBy: SessionId, part: string): void {
    this.run("INSERT INTO seat_origins (session_id, opened_by, part) VALUES (?, ?, ?)", sessionId, openedBy, part);
  }

  /** `null`: ghế do người mở, hoặc là Lead của một phân công. */
  originOf(sessionId: SessionId): { openedBy: SessionId; part: string } | null {
    const row = this.get("SELECT opened_by, part FROM seat_origins WHERE session_id = ?", sessionId);
    return row ? { openedBy: asSessionId(row.opened_by as string), part: row.part as string } : null;
  }

  // --- Workspace của ghế (D99) ---

  /** Ghi workspace mà phiên host hiện tại của một ghế đang ở; `null`: host không có. Workspace mới thì còn nợ một lần đặt tên. */
  noteWorkspace(sessionId: SessionId, workspaceId: string | null): void {
    this.run(
      "INSERT INTO seat_workspaces (session_id, workspace_id, owes) VALUES (?, ?, ?) " +
        "ON CONFLICT(session_id) DO UPDATE SET owes = CASE WHEN workspace_id IS excluded.workspace_id THEN owes ELSE excluded.owes END, workspace_id = excluded.workspace_id",
      sessionId,
      workspaceId,
      workspaceId === null ? 0 : 1,
    );
  }

  workspaceOf(sessionId: SessionId): string | null {
    return (this.get("SELECT workspace_id FROM seat_workspaces WHERE session_id = ?", sessionId)?.workspace_id as string | null | undefined) ?? null;
  }

  /** Các ghế, đang mở hay đã đóng, có workspace còn nợ một lần đặt tên. */
  workspacesOwed(): Array<{ seat: SessionRow; workspaceId: string }> {
    return this.all(
      `SELECT ${SESSION_COLUMNS}, (SELECT workspace_id FROM seat_workspaces WHERE session_id = sessions.id) AS workspace_id FROM sessions ` +
        "WHERE id IN (SELECT session_id FROM seat_workspaces WHERE owes = 1) ORDER BY created_at, rowid",
    ).map((row) => ({ seat: toSession(row), workspaceId: row.workspace_id as string }));
  }

  /** Workspace đã mang đúng tên, hoặc không còn để đặt tên. Không làm gì nếu ghế đã sang workspace khác. */
  settleWorkspace(sessionId: SessionId, workspaceId: string): void {
    this.run("UPDATE seat_workspaces SET owes = 0 WHERE session_id = ? AND workspace_id = ?", sessionId, workspaceId);
  }

  /** Các ghế đang mở mà tropero chưa hỏi workspace: ghế mở trước bản 23, hoặc được nhận về sau một lần chết giữa chừng. */
  seatsWithoutWorkspace(): SessionRow[] {
    return this.all(
      `SELECT ${SESSION_COLUMNS} FROM sessions WHERE role != 'agent' AND closed_at IS NULL AND id NOT IN (SELECT session_id FROM seat_workspaces) ORDER BY created_at, rowid`,
    ).map(toSession);
  }

  // --- Câu hỏi của một ghế gửi người (D104) ---

  insertAsk(input: { sessionId: SessionId; question: string; heard: number }): AskRow {
    const createdAt = this.clock.now();
    const id = Number(this.statement("INSERT INTO asks (session_id, question, heard, created_at) VALUES (?, ?, ?, ?)").run(input.sessionId, input.question, input.heard, createdAt).lastInsertRowid);
    return { id, ...input, createdAt };
  }

  /** Câu hỏi đang mở, cũ trước. `sessionId`: chỉ của một ghế. */
  openAsks(sessionId?: SessionId): AskRow[] {
    const rows = sessionId === undefined ? this.all("SELECT id, session_id, question, heard, created_at FROM asks ORDER BY id") : this.all("SELECT id, session_id, question, heard, created_at FROM asks WHERE session_id = ? ORDER BY id", sessionId);
    return rows.map((row) => ({ id: Number(row.id), sessionId: asSessionId(row.session_id as string), question: row.question as string, heard: Number(row.heard), createdAt: Number(row.created_at) }));
  }

  /** Đóng các câu hỏi: dòng bị xoá. */
  closeAsks(ids: readonly number[]): void {
    for (const id of ids) this.run("DELETE FROM asks WHERE id = ?", id);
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
      mail: count("SELECT COUNT(*) AS n FROM mail"),
      intents: count("SELECT COUNT(*) AS n FROM intents"),
      assignments: count("SELECT COUNT(*) AS n FROM assignments"),
      worktrees: count("SELECT COUNT(*) AS n FROM worktrees"),
      approvals: count("SELECT COUNT(*) AS n FROM approvals"),
      asks: count("SELECT COUNT(*) AS n FROM asks"),
      outbox: count("SELECT COUNT(*) AS n FROM outbox"),
      operations: count("SELECT COUNT(*) AS n FROM operations"),
      tokens: count("SELECT COUNT(*) AS n FROM tokens"),
      usedKb: Math.round(((count("SELECT page_count AS n FROM pragma_page_count") - count("SELECT freelist_count AS n FROM pragma_freelist_count")) * count("SELECT page_size AS n FROM pragma_page_size")) / 1024),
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
    for (const row of this.all(
      "SELECT c.id FROM ownership_edges e JOIN sessions c ON c.id = e.child_id JOIN sessions o ON o.id = e.owner_id WHERE c.tree_id <> CASE WHEN c.role = 'agent' THEN o.tree_id ELSE c.id END",
    )) {
      problems.push(`session ${String(row.id)} is in the wrong tree`);
    }
    for (const row of this.all(
      "SELECT s.tree_id AS id FROM sessions s LEFT JOIN trees t ON t.id = s.tree_id GROUP BY s.tree_id " +
        "HAVING SUM(s.turns) <> COALESCE(MAX(t.turns), 0) OR SUM(s.tokens) <> COALESCE(MAX(t.tokens), 0) OR SUM(s.cache_tokens) <> COALESCE(MAX(t.cache_tokens), 0)",
    )) {
      problems.push(`the totals of tree ${String(row.id)} differ from the sum of its sessions`);
    }
    for (const row of this.all("SELECT a.handle FROM assignments a LEFT JOIN sessions s ON s.id = a.lead_id WHERE a.state = 'open' AND (s.id IS NULL OR s.closed_at IS NOT NULL OR s.kind <> 'managed')")) {
      problems.push(`assignment ${String(row.handle)} is open but has no open managed Lead`);
    }
    for (const row of this.all("SELECT s.handle FROM sessions s LEFT JOIN assignments a ON a.lead_id = s.id WHERE s.kind = 'managed' AND s.closed_at IS NULL AND (a.id IS NULL OR a.state <> 'open')")) {
      problems.push(`managed Lead ${String(row.handle)} is open without an open assignment`);
    }
    for (const row of this.all("SELECT a.handle FROM assignments a JOIN worktrees w ON w.id = a.worktree_id WHERE a.state = 'open' AND w.state <> 'ready'")) {
      problems.push(`assignment ${String(row.handle)} is open but its worktree is not ready`);
    }
    for (const row of this.all(
      "SELECT a.handle, COUNT(*) AS n, MAX(a.state) AS state FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE s.state IN ('queued', 'checking', 'waiting', 'integrating') GROUP BY a.id HAVING COUNT(*) > 1 OR MAX(a.state) <> 'open'",
    )) {
      problems.push(Number(row.n) > 1 ? `assignment ${String(row.handle)} has ${Number(row.n)} submissions in the queue` : `assignment ${String(row.handle)} is ${String(row.state)} but still has a submission in the queue`);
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
    if (current === MIGRATIONS.length) return;
    // Dựng lại một bảng đang được bảng khác trỏ tới thì phải tắt khoá ngoại; lệnh này vô hiệu bên trong giao dịch.
    this.db.exec("PRAGMA foreign_keys = OFF");
    try {
      for (let version = current; version < MIGRATIONS.length; version++) {
        this.transaction(() => {
          this.db.exec(MIGRATIONS[version] as string);
          const broken = this.db.prepare("PRAGMA foreign_key_check").all();
          if (broken.length > 0) {
            throw new TroperoError({
              category: "internal_failure",
              operation: "ledger.open",
              message: `Upgrading the ledger to schema version ${version + 1} would leave ${broken.length} broken references; nothing was changed.`,
            });
          }
          this.db.exec(`PRAGMA user_version = ${version + 1}`);
        });
      }
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON");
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

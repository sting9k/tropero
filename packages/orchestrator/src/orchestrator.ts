import { createHash, randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";
import {
  TroperoError,
  isTroperoError,
  messageMarker,
  newRequestId,
  newSessionId,
  requestMarker,
  sleep,
  systemClock,
  type Clock,
  type MessageId,
  type SessionId,
  type ToolDefinition,
  type ToolResult,
  type ToolSurface,
} from "@tropero/core";
import { planLaunch, type AgentDefinition, type Roster } from "@tropero/definitions";
import { finalMessage, wasProcessed, type AgentCapability, type HostAdapter, type HostEvent, type HostModel, type HostSession, type McpServerSpec, type TranscriptEntry, type TurnOutcome } from "@tropero/host";
import {
  AGENT_OUTCOMES,
  type AgentOutcome,
  type Attachment,
  type Brief,
  type Claims,
  type CriterionClaim,
  type IntentRow,
  type LeadMode,
  type Ledger,
  type NoticeRow,
  type OutboxRow,
  type RenewReason,
  type RequestRow,
  type ResultRow,
  type ResultStatus,
  type SessionRole,
  type SessionRow,
  type TreeCounter,
  type TreeRow,
} from "@tropero/ledger";
import { OPERATION_LABEL, createTrackedSession, renewTrackedSession, type FlushReport, type Outbox } from "@tropero/runtime";
import { describeLane, laneOutside, lanesOverlap, normalizeLane, WHOLE_DIRECTORY } from "./lanes.ts";
import {
  SYSTEM_PREFIX,
  answerMessage,
  budgetRaisedMessage,
  budgetWarningMessage,
  childBrief,
  criterionId,
  describeAge,
  formatUpdates,
  handoffNoteRequest,
  handoffPrompt,
  inputCore,
  interruptBrief,
  leadPrompt,
  nudgeMessage,
  plural,
  quoteAgentText,
  reanchorMessage,
  redeliveryMessage,
  renderClaims,
  resumeBrief,
  steerMessage,
  truncateMiddle,
  type BriefTerms,
  type CriterionView,
  type IntentView,
  type NoticeView,
  type ResultView,
} from "./messages.ts";
import {
  AGENT_TOOLS,
  OWNER_TOOLS,
  cleanTitle,
  delegateTool,
  optionalCount,
  optionalList,
  optionalText,
  parseCriteria,
  parseLimit,
  parseOutcome,
  requireList,
  requireText,
} from "./tools.ts";

/** `kind` của tin gửi chủ: câu hỏi, ghi chú và kết quả của các agent. */
export const UPDATES_KIND = "updates";
/** `kind` của các tin tropero gửi cho agent để đẩy nhiệm vụ đi tiếp. */
const INPUT_KINDS = ["answer", "steer", "interrupt", "nudge", "resume", "reanchor"];
/** Tin chỉ là lời khuyên hoặc lời nhắc lại: không giao được thì nhiệm vụ vẫn chạy tiếp như cũ. */
const ADVISORY_KINDS = ["steer", "reanchor"];
/** Ý định dừng một cây agent, ghi trước khi chạm vào host. */
export const STOP_AGENT = "stop_agent";
/** Loại tin trong hộp thư đi: tropero báo phiên gốc về trần token của cây. */
export const BUDGET_KIND = "budget";
/** Tin giao lại cho phiên gốc (D40); `refId` là id của tin gốc. Tin loại này không bao giờ được giao lại. */
export const REDELIVERY_KIND = "redelivery";
/** Danh sách model của host được giữ chừng này: nó chỉ đổi khi người cài lại provider. */
const MODEL_LIST_TTL_MS = 10 * 60_000;
const MESSAGE_MARKS = /<tropero-message id="([^"]+)"\/>/g;
/** Quá chừng này mà vẫn không dừng xong một cây sau khi khởi động lại thì thôi thử. */
const STOP_RECOVERY_WINDOW_MS = 10 * 60_000;
/** Các tool agent dùng để nói về nhiệm vụ đang làm của chính nó. */
const WORKER_TOOLS = new Set(["report_result", "await_owner", "notify_owner", "attach_handoff"]);
/**
 * Tool của chủ làm thay đổi cây, và phần lời mà người gõ khi gọi nó từ dòng lệnh: tham số nào, và lời đó là gì đối với agent được nhắc tới.
 * Tool không có ở đây chỉ đọc: gọi thay thì không ai cần được báo.
 */
const TYPED_AS: Record<string, { field: string; what: string } | null> = {
  delegate_agent: { field: "task", what: "a task for" },
  interrupt_agent: { field: "task", what: "a new task for" },
  resume_agent: { field: "task", what: "a further task for" },
  steer_agent: { field: "message", what: "an instruction to" },
  reply_agent: { field: "answer", what: "an answer to a question from" },
  // Lý do dừng không phải lời dặn cho agent nào.
  stop_agent: null,
};
/** Độ dài tối đa của một dòng khi đọc báo cáo theo trang. */
const EVIDENCE_LINE_CHARS = 4_000;
const RESULT_REF = /^result:([A-Za-z0-9_-]+)#(\d+)$/;
const RESULT_REFS = /result:[A-Za-z0-9_-]+#\d+/g;
const INTENT_REF = /^intent:(\d+)$/;
/** Tin do tropero gửi: mang tiền tố hệ thống, hoặc dấu của một tin hay một yêu cầu. Mọi tin user khác là của người. */
const TROPERO_MARK = /<tropero-(?:message|request) id="/;
/** Một tên do agent đặt (tên tool, tiêu đề phiên), trước khi in vào câu của tropero: một dòng, ngắn. */
const label = (text: string) => text.replaceAll(/\s+/g, " ").trim().slice(0, 80);
/**
 * Vị trí trong `said` (những gì vừa đọc từ transcript) của tin đầu tiên chưa có trong `kept` (bản đã ghi). Tìm đoạn đuôi dài nhất
 * của `kept` xuất hiện liền mạch trong `said`; cả hai đều có thể đã mất phần đầu (bản ghi có trần, transcript có tầm đọc).
 * Ví dụ `kept = [c, d]`, `said = [a, b, c, d, e]` → `4`. Không trùng đoạn nào thì mọi tin vừa đọc là mới: `0`.
 */
function newFrom(kept: string[], said: string[]): number {
  for (let length = Math.min(kept.length, said.length); length > 0; length--) {
    const tail = kept.slice(-length);
    // Đoạn dài hơn chỉ khớp được khi nó bắt đầu từ đầu `said` hoặc phủ trọn `kept`: nếu không thì còn tin của `kept` đứng trước mà lệch.
    for (let end = length; end <= said.length; end++) {
      const start = end - length;
      if (length < kept.length && start > 0) break;
      if (tail.every((text, index) => text === said[start + index])) return end;
    }
  }
  return 0;
}

/** Bản bàn giao của một Lead đổi phiên: số kết quả gần nhất được liệt kê, và độ dài tối đa của ghi chú phiên trước viết. */
const HANDOFF_RESULTS = 10;
const HANDOFF_NOTE_CHARS = 8_000;

/** Các chế độ của Lead, và nhóm tool gốc của chế độ chỉ điều phối: không sửa file, không shell, không web. */
export const LEAD_MODES: readonly LeadMode[] = ["flexible", "orchestrate"];
const ORCHESTRATE_CAPABILITIES: readonly AgentCapability[] = ["read", "search", "skills"];

/** Giới hạn tropero tự thêm cho agent loại chỉ đọc chạy trên provider không giới hạn được tool. */
const READ_ONLY_LIMIT = "Do not change any files: your agent type is read-only.";
const ACCEPTANCE_MAX = 8;
const CONSTRAINTS_MAX = 8;
const WRITES_MAX = 20;

/**
 * Vì sao hệ thống tự ghi một kết quả. Tập đóng: chủ dựa vào mã này để quyết giao lại hay không.
 * - `quota`, `auth`: provider từ chối; giao lại cho cùng provider sẽ hỏng y như cũ.
 * - `budget_exceeded`: tropero dừng agent ở một trần cứng của nhiệm vụ.
 * - `tree_budget_exceeded`: cả cây chạm trần token; agent không làm gì sai, và tiếp tục được khi người nới trần.
 * - `owner_ended`: bị dừng vì chủ của nó kết thúc mà không báo cáo.
 * - `stopped`: bị chính chủ dừng bằng `stop_agent`.
 * - `turn_canceled`: lượt bị huỷ ngay trên host (ví dụ người bấm dừng trong giao diện của host), không qua tropero.
 */
export type EndReason =
  | "session_missing"
  | "session_error"
  | "turn_failed"
  | "turn_lost"
  | "never_started"
  | "undeliverable"
  | "no_report"
  | "quota"
  | "auth"
  | "budget_exceeded"
  | "tree_budget_exceeded"
  | "owner_gone"
  | "owner_ended"
  | "stopped"
  | "turn_canceled";

/** Ví dụ `"API Error: 429 rate_limit_error"` → `quota`; `"Invalid API key · Please run /login"` → `auth`. */
export function classifyFailure(error: string): "quota" | "auth" | "turn_failed" {
  if (/\b429\b|rate.?limit|quota|usage limit|credit balance|overloaded|insufficient.{0,20}(balance|credit)/i.test(error)) return "quota";
  if (/\b401\b|\b403\b|unauthori[sz]ed|authenticat|not logged in|invalid api key|\/login|oauth/i.test(error)) return "auth";
  return "turn_failed";
}
/** Tên MCP server của tropero trong cấu hình agent; Claude thấy tool dưới dạng `mcp__tropero__delegate_agent`. */
export const MCP_SERVER_NAME = "tropero";

export interface OrchestratorLimits {
  /** Số agent một chủ được cho chạy cùng lúc. */
  maxActiveAgents: number;
  /** Số ký tự tối đa của một kết quả trong tin gửi chủ. Bản đầy đủ vẫn nằm trong sổ cái. */
  resultMaxChars: number;
  /** Số kết quả tối đa trong một tin. */
  batchMaxResults: number;
  /** Số câu hỏi một agent được hỏi chủ trong một nhiệm vụ. */
  maxQuestionsPerTask: number;
  /** Số ghi chú một agent được gửi chủ trong một nhiệm vụ. */
  maxNotesPerTask: number;
  /** Số ký tự tối đa của một câu hỏi hay một ghi chú gửi chủ. */
  noticeMaxChars: number;
  /** Số ký tự tối đa của một mục, và của cả lần đọc transcript. */
  entryMaxChars: number;
  transcriptMaxChars: number;
  /** Số lần nhắc một agent kết thúc lượt mà không báo cáo, trước khi nhiệm vụ bị ghi là thất bại. */
  maxReportNudges: number;
  /** Quãng chờ trước mỗi lần nhắc chủ về một câu hỏi chưa trả lời. Ví dụ `[5 phút, 10 phút]`: nhắc ở phút 5 và phút 15. */
  questionRemindAfterMs: number[];
  /** Cứ chừng này chưa ai trả lời thì câu hỏi leo một bậc: cấp trên của chủ, rồi tới người. `0`: không leo. */
  questionEscalateAfterMs: number;
  /** Câu hỏi đã tới người mà vẫn mở thì báo lại sau mỗi quãng này. */
  humanRepeatMs: number;
  /** Số thứ đính kèm tối đa của một lần giao việc, và kích thước tối đa của một file đính kèm. */
  maxAttachments: number;
  attachmentMaxBytes: number;
  /** Kết quả đính kèm dài hơn chừng này thì chỉ chép phần đầu và cuối vào lời giao việc. */
  attachmentInlineChars: number;
  /** Context của agent lúc xong từ mức này trở lên thì chủ được nhắc: mở agent mới kèm ref thường rẻ hơn tiếp tục. */
  largeContextTokens: number;
  /** Độ sâu tối đa của một cây, tính từ phiên gốc (độ sâu 0). `2`: gốc → agent → agent con. */
  maxAgentDepth: number;
  /** Số agent cùng mở trong một cây. */
  maxTreeAgents: number;
  /** Số lần một agent được giao việc trong một nhiệm vụ của nó. */
  maxDelegationsPerTask: number;
  /** Số lần một phiên được tiếp tục bằng `resume_agent`. */
  maxResumes: number;
  /** Lời của người chép vào một lời giao: tối đa chừng này ký tự, tin mới trước. `0`: không mang lời của người (D24 tắt). */
  intentMaxChars: number;
  /** Lời của người giữ trong sổ cái, đọc được bằng `read_evidence`. */
  intentStoreChars: number;
  /** Số ký tự tối đa của bằng chứng cho một tiêu chí trong tin gửi chủ. */
  evidenceMaxChars: number;
  /** Trần của một nhiệm vụ: số lượt, số token (vào cộng ra), và thời gian không kể lúc chờ chủ trả lời. `0`: không trần. */
  taskMaxTurns: number;
  taskMaxTokens: number;
  taskMaxWallMs: number;
  /** Tới phần này của một trần thì chủ được cảnh báo. */
  budgetWarnRatio: number;
  /**
   * Trần của một cây: tổng token (vào cộng ra) của phiên gốc và mọi agent từng làm cho nó. Chạm trần thì mọi agent trong cây
   * bị dừng và không giao thêm được, tới khi người nới bằng `tropero budget`. `0`: không trần.
   */
  treeMaxTokens: number;
  /** Agent đang chạy mà chừng này không có bước mới nào thì chủ được cảnh báo. `0`: không dò. */
  stalledAfterMs: number;
  /** Cùng một lời gọi tool, cùng một kết quả, liên tiếp: tới lần này thì nhắc agent, và tới lần sau thì báo chủ. */
  repeatNoteAt: number;
  repeatAlertAt: number;
  /** Phiên đã có context từ mức này trở lên thì không được tiếp tục bằng `resume_agent`; là phiên gốc thì người được khuyên đổi phiên (D50). */
  retireContextTokens: number;
  /** Context tụt quá nửa từ một mức ít nhất chừng này thì coi là vừa bị nén. */
  compactionMinTokens: number;
  /** Lúc đổi phiên của một Lead (D50): chờ phiên cũ viết ghi chú bàn giao tối đa chừng này, rồi đổi phiên mà không có ghi chú. */
  renewNoteWaitMs: number;
  /**
   * Thời gian hoạt động của một nhiệm vụ được cộng theo từng vòng xử lý, mỗi lần tối đa chừng này. Một quãng dài hơn
   * giữa hai vòng nghĩa là máy đã ngủ hoặc tropero đã tắt, không phải agent đã làm việc suốt quãng đó.
   * Phải dài hơn chu kỳ quét (`sweepMs`), nếu không trần thời gian đếm thiếu.
   */
  activeStepMaxMs: number;
}

/**
 * Một thứ đang chờ được xử lý, nhìn từ phía người (D39): một câu hỏi hay một cảnh báo trên thang, trần token của một cây, hoặc một Lead nên đổi phiên.
 * Ví dụ: `{ kind: "question", session: "scout-1", tree: "lead-1", what: "scout-1 is waiting for an answer from lead-1", … }`.
 */
export interface InboxItem {
  /**
   * `budget`: cây gần chạm trần token (`subject` là `warned`) hoặc đã chạm và bị dừng (`stopped`).
   * `renew`: context của phiên gốc đã lớn tới mức nên đổi phiên (D50).
   */
  kind: "question" | "alert" | "budget" | "renew";
  /** Cảnh báo: mã của điều được báo, ví dụ `stalled`. */
  subject: string | null;
  /** Phiên mà mục này nói về: agent đã hỏi hoặc bị cảnh báo; với `budget` là phiên gốc của cây. */
  session: string;
  /** Phiên gốc của cây chứa `session`. */
  tree: string;
  /** Phiên bên dưới người đang nợ việc xử lý; `null` với mục của cả cây. */
  owner: string | null;
  /** Tên nhiệm vụ của agent; rỗng với mục của cả cây. */
  title: string;
  /** Điều cần quyết, một dòng. */
  what: string;
  /** Nguyên văn câu hỏi hoặc cảnh báo; với `budget` là mức dùng so với trần. */
  text: string;
  /** Việc tropero đã làm về mục này. */
  done: string;
  /** Lệnh gõ được ngay; lệnh đầu là lệnh thường dùng nhất. */
  next: string[];
  since: number;
  waitingMs: number;
  /** `false`: còn ở một cấp bên dưới người, chưa tới lượt người. */
  needsYou: boolean;
}

/** Kết quả một lần đổi phiên của Lead. */
export interface RenewReport {
  handle: string;
  provider: string;
  cwd: string;
  mode: LeadMode;
  /** Phiên host thứ mấy của Lead này. */
  generation: number;
  hostSessionId: string;
  /** Phiên host vừa bị thay. */
  replaced: string;
  /** Số agent của Lead còn nhiệm vụ đang mở; chúng chạy tiếp và báo kết quả về phiên mới. */
  agents: number;
  /** Bản bàn giao có ghi chú của phiên trước không; không thì `noteMissing` nói vì sao. */
  note: boolean;
  noteMissing: string | null;
}

/** Trần token của một cây và mức đã dùng. */
export interface TreeBudget {
  /** Trần hiệu lực: trần trong cấu hình cộng phần người cho thêm. `null`: không trần. */
  limit: number | null;
  /** Phần người đã cho thêm bằng `tropero budget --add`. */
  added: number;
  used: number;
  /** `warned`: đã qua ngưỡng cảnh báo. `stopped`: đã chạm trần, mọi agent bị dừng và không giao thêm được. */
  state: "open" | "warned" | "stopped";
}

export interface OrchestratorOptions {
  host: HostAdapter;
  ledger: Ledger;
  outbox: Outbox;
  /** Các định nghĩa hiệu lực cho một thư mục làm việc. Được gọi lại mỗi lần cần, nên file sửa xong là có hiệu lực. */
  rosterFor: (cwd: string) => Roster;
  /** URL MCP của tropero, ví dụ `http://127.0.0.1:6810/mcp`. Bỏ trống: phiên không được gắn tool. */
  mcpUrl?: string | null;
  /** Phần gắn thêm vào mọi phiên của một provider, ví dụ room: thư mục cấu hình riêng của agent. */
  sessionDefaults?: (provider: string) => SessionDefaults | null | Promise<SessionDefaults | null>;
  /** Một câu hỏi vừa leo tới người, hoặc vẫn chưa ai trả lời sau một quãng nữa. */
  onNeedsHuman?: (item: InboxItem) => void;
  /** Giữ dữ liệu đã xong trong sổ cái chừng này rồi dọn. */
  retentionMs?: number;
  clock?: Clock;
  limits?: Partial<OrchestratorLimits>;
  /**
   * Khi provider không thực hiện được một trường của định nghĩa (ví dụ Pi không giới hạn được tool):
   * `drop` (mặc định) vẫn chạy và báo rõ cho chủ; `fail` từ chối giao việc.
   */
  onUnsupported?: "fail" | "drop";
  /** Model mà Lead và agent được chọn cho từng lần giao, dạng `provider/model` (D52). Rỗng (mặc định): không có lựa chọn nào. */
  modelChoices?: readonly string[];
  /** Chu kỳ quét toàn bộ, phòng khi lỡ sự kiện. */
  sweepMs?: number;
  /** Gom các sự kiện tới sát nhau vào một lần xử lý. */
  debounceMs?: number;
  /** Chờ thêm chừng này sau kết quả mới nhất rồi mới giao, để các agent xong gần nhau đi chung một tin. */
  coalesceMs?: number;
  /** Phiên rảnh mà quá hạn này vẫn chưa nhận nhiệm vụ thì coi là không bao giờ bắt đầu. */
  neverStartedGraceMs?: number;
  /** Số mục transcript đọc lại khi tìm lượt của một yêu cầu. */
  transcriptLimit?: number;
  /** Chu kỳ xét sức khoẻ: agent đứng lâu, context bị nén, agent lạ trên host. */
  healthEveryMs?: number;
  onError?: (error: unknown) => void;
}

export interface SessionDefaults {
  env?: Record<string, string>;
  providerSettings?: Record<string, unknown>;
}

export type AgentState = "working" | "waiting" | "blocked" | "settling" | "lost" | "unknown";

export interface AgentView {
  handle: string;
  definition: string | null;
  provider: string;
  title: string;
  /**
   * - `working`: đang làm nhiệm vụ.
   * - `waiting`: đang chờ kết quả của các agent do chính nó giao.
   * - `blocked`: đã hỏi chủ và đang chờ trả lời.
   * - `settling`: đã có kết quả, đang chờ giao cho chủ.
   * - `lost`: lượt hoặc phiên biến mất; kết quả thất bại sẽ được giao.
   * - `unknown`: không nối được host nên không biết.
   */
  state: AgentState;
  ageMs: number;
  /** Câu hỏi đang chờ trả lời, khi `state` là `blocked`. */
  question?: string;
}

/** Một phiên trong khung nhìn của một cây. */
export interface TreeNodeView {
  handle: string;
  role: SessionRole;
  definition: string | null;
  /** Provider và model thực chạy, ví dụ `claude/claude-sonnet-5-5`. */
  provider: string;
  /** Phiên gốc là 0. */
  depth: number;
  /** Chủ của phiên; `null` với phiên gốc. */
  owner: string | null;
  /** Agent: như `AgentView.state`. Phiên gốc: trạng thái trên host (`running`, `idle`…) hoặc cờ cần chú ý. Phiên đã đóng: `closed`. */
  state: string;
  /** Tên nhiệm vụ đang làm, hoặc nhiệm vụ gần nhất của phiên đã đóng. `null` với phiên gốc. */
  title: string | null;
  /** Tuổi của nhiệm vụ đang mở. */
  ageMs: number | null;
  /** Lượt và token của cả đời phiên. */
  turns: number;
  tokens: number;
  cacheTokens: number;
  /** Làn ghi của nhiệm vụ đang mở; `null`: không giữ làn nào. */
  writes: string[] | null;
  question: string | null;
  /** Mã của các cảnh báo còn mở về phiên này, ví dụ `stalled`. */
  alerts: string[];
  hostSessionId: string;
  definitionHash: string | null;
  /** Cỡ ước lượng, tính bằng token, của lược đồ tool tropero mà phiên này mang theo ở mọi lượt (số ký tự JSON chia 4). `null` với phiên đã đóng. */
  toolTokens: number | null;
}

/** Một cây: phiên gốc mà người nói chuyện, và mọi agent làm việc cho nó. */
export interface TreeView {
  root: string;
  mode: LeadMode | null;
  /** Phiên host thứ mấy của phiên gốc: 1 lúc mở, tăng một sau mỗi lần đổi phiên. */
  generation: number;
  cwd: string;
  /** Cha trước con; phiên gốc đứng đầu. */
  nodes: TreeNodeView[];
  /** Tổng của mọi phiên từng thuộc cây, kể cả phiên đã đóng không có trong `nodes`. */
  total: { turns: number; tokens: number; cacheTokens: number };
  budget: TreeBudget;
  counters: Record<TreeCounter, number>;
}

/** Kết quả của `stopAgent`. */
export interface StopReport {
  /** Các agent đã dừng, con trước cha sau. */
  stopped: string[];
  /** Agent không dừng được trên host. */
  failed: Array<{ handle: string; reason: string }>;
  /** Agent được giữ lại vì một agent con của nó không dừng được. */
  kept: string[];
  /** Tin cuối của agent bị dừng, nếu đọc được. */
  lastMessage: string;
  /** Tham chiếu tới kết quả `canceled` của agent bị dừng: dùng để tiếp tục nó hoặc chuyển cho agent khác. */
  ref: string | null;
}

export interface Delegation {
  handle: string;
  definition: string;
  provider: string;
  /** Mức suy luận người giao chọn cho lần này; `null`: của loại agent hoặc của model. */
  thinking: string | null;
  /** Trường của định nghĩa không được áp dụng trên provider này. */
  unsupported: Array<{ field: string; reason: string }>;
  /** Làn ghi agent đang giữ; `null`: agent không ghi file. */
  writes: string[] | null;
}

export const DEFAULT_LIMITS: OrchestratorLimits = {
  maxActiveAgents: 5,
  resultMaxChars: 30_000,
  batchMaxResults: 8,
  maxQuestionsPerTask: 3,
  maxNotesPerTask: 5,
  noticeMaxChars: 4_000,
  entryMaxChars: 2_000,
  transcriptMaxChars: 20_000,
  maxReportNudges: 2,
  questionRemindAfterMs: [5 * 60_000, 10 * 60_000],
  questionEscalateAfterMs: 30 * 60_000,
  humanRepeatMs: 30 * 60_000,
  maxAttachments: 20,
  attachmentMaxBytes: 10 * 1024 * 1024,
  attachmentInlineChars: 8_000,
  largeContextTokens: 80_000,
  maxAgentDepth: 2,
  maxTreeAgents: 10,
  maxDelegationsPerTask: 20,
  maxResumes: 5,
  intentMaxChars: 6_000,
  intentStoreChars: 60_000,
  evidenceMaxChars: 600,
  taskMaxTurns: 50,
  taskMaxTokens: 2_000_000,
  taskMaxWallMs: 8 * 60 * 60_000,
  budgetWarnRatio: 0.8,
  treeMaxTokens: 20_000_000,
  stalledAfterMs: 20 * 60_000,
  repeatNoteAt: 3,
  repeatAlertAt: 5,
  retireContextTokens: 150_000,
  compactionMinTokens: 30_000,
  renewNoteWaitMs: 2 * 60_000,
  activeStepMaxMs: 5 * 60_000,
};
export const DEFAULT_HEALTH_EVERY_MS = 5 * 60_000;

/** Phần có cấu trúc của một lời giao như người gọi tool đưa vào, chưa chuẩn hoá. */
export interface TermsInput {
  acceptance: string[];
  constraints?: string[];
  writes?: string[] | null;
}

/** Thứ `toolsFor` cần biết về một phiên, kể cả phiên chưa kịp vào sổ cái. */
type Identity = { role: SessionRole; cwd: string; definition: string | null; depth: number };
/** Ai nói: chủ của agent, hoặc người dùng gõ thay chủ ở dòng lệnh. Lời tới agent ghi đúng tên người nói. */
type Actor = "owner" | "human";
/** Một phiên đang được tạo: chưa có trong sổ cái nhưng đã chiếm chỗ trong cây và đã giữ làn. */
type Starting = Identity & { ownerId: SessionId | null; rootId: SessionId; handle: string; writes: string[] | null };
/** Mức dùng so với một trần đang bật, ví dụ `{ what: "turns", text: "41 of 50 turns", ratio: 0.82 }`. */
type BudgetUse = { what: "turns" | "tokens" | "time"; text: string; ratio: number };
/** Cách một nhiệm vụ bị hệ thống kết thúc. */
/** `whole`: mọi agent bên dưới cũng kết thúc với đúng lý do này, thay vì "bị dừng theo chủ". */
type SystemEnd = { status: "failed" | "canceled"; reason: EndReason; detail: string; inline: boolean; whole?: boolean };

type TurnHint = { outcome: TurnOutcome; turnId: string | null; contextTokens: number | null };

/** Ví dụ `tk-3f9a2c`. Ngắn để agent chép lại không sai; chỉ cần khác ticket trước của cùng nhiệm vụ. */
const newTicket = () => `tk-${randomBytes(3).toString("hex")}`;

const formatBytes = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Ví dụ `chunksOf("abcdef", 4)` → `["abcd", "ef"]`; chuỗi rỗng vẫn là một dòng. */
const chunksOf = (line: string, size: number): string[] =>
  line.length <= size ? [line] : Array.from({ length: Math.ceil(line.length / size) }, (_, index) => line.slice(index * size, (index + 1) * size));

/** Ví dụ `850` → `850`, `41_200` → `41k`, `1_250_000` → `1.3M`. */
const formatTokens = (tokens: number) => (tokens < 1000 ? String(tokens) : tokens < 1_000_000 ? `${Math.round(tokens / 1000)}k` : `${(tokens / 1_000_000).toFixed(1)}M`);

/** Lời của người như đã ghi trong sổ cái: các tin, cũ trước, và số tin cũ hơn đã không giữ. */
/**
 * Dấu băm ngắn của cấu hình một phiên lúc mở. Hai phiên cùng dấu thì chạy cùng system prompt, cùng nhóm tool gốc và cùng tool của tropero,
 * nên số đo của chúng so được với nhau; model không nằm trong dấu, nó là một cột riêng.
 */
const configHash = (spec: { systemPrompt?: string; thinking?: string | null; capabilities?: readonly string[] | null }, tools: ToolDefinition[]) =>
  createHash("sha256")
    .update(JSON.stringify([spec.systemPrompt ?? "", spec.thinking ?? null, spec.capabilities ?? null, tools]))
    .digest("hex")
    .slice(0, 12);

/**
 * Một lời của người trong bản ghi của cây: tin nhắn cho phiên gốc (chuỗi trần), hoặc lời gõ ở dòng lệnh kèm việc nó được gõ để làm,
 * ví dụ `{ text: "Use spaces.", via: "an answer to a question from scout-1" }`. `via` do tropero viết, không chứa chữ nào của agent.
 */
type Said = string | { text: string; via: string };
const saidText = (entry: Said) => (typeof entry === "string" ? entry : entry.text);
const withText = (entry: Said, text: string): Said => (typeof entry === "string" ? text : { ...entry, text });
/** `sealed`: số tin đứng đầu `messages` thuộc về các phiên host trước của phiên gốc (D50); chúng không còn so được với transcript. */
const parseIntent = (row: IntentRow) => JSON.parse(row.body) as { messages: Said[]; dropped: number; sealed?: number };

/** In các tin từ vị trí `from`. Nhiều tin thì mỗi tin mang số thứ tự trong cả chuỗi, ví dụ `[message 2 of 3]`. */
function renderIntent(messages: Said[], from = 0): string {
  const only = messages[0];
  if (messages.length === 1 && typeof only === "string") return only;
  return messages
    .slice(from)
    .map((entry, index) => `[message ${from + index + 1} of ${messages.length}${typeof entry === "string" ? "" : `, typed at the command line as ${entry.via}`}]\n${saidText(entry)}`)
    .join("\n\n");
}

/** Ví dụ `16.0M of the 20.0M tokens allowed for this tree`. */
const spent = (budget: TreeBudget) => (budget.limit === null ? `${formatTokens(budget.used)} tokens` : `${formatTokens(budget.used)} of the ${formatTokens(budget.limit)} tokens allowed for this tree`);

/** Agent kết thúc sạch: tự báo cáo, bị chính chủ dừng, hoặc bị dừng vì cây chạm trần. Chỉ khi đó phiên của nó mới tiếp tục được. */
const endedCleanly = (result: ResultRow) =>
  AGENT_OUTCOMES.includes(result.status as AgentOutcome) || (result.status === "canceled" && (result.reason === "stopped" || result.reason === "tree_budget_exceeded"));

const isRunning = (status: string) => status === "running" || status === "initializing";

/**
 * Luật uỷ quyền và đường đi của kết quả.
 *
 * Vòng đời một agent được giao việc:
 * `delegate` → working → lượt kết thúc → ghi kết quả (settling) → giao cho chủ đúng một lần → dừng phiên.
 * Giữa chừng agent có thể hỏi chủ (`blocked`, chờ `reply`), và chủ có thể `steer`, `interrupt` hoặc `stop`.
 *
 * Một nhiệm vụ kết thúc khi **lượt gần nhất có một tin của tropero cho nhiệm vụ đó** (lời giao việc, câu trả lời,
 * chỉ dẫn, lời đổi việc, lời nhắc) đã kết thúc, không còn tin nào đang trên đường tới agent, và agent không còn
 * câu hỏi nào đang mở. Kết quả khi đó là:
 * - báo cáo agent đã gửi bằng `report_result`, nếu agent có tool của tropero. Lượt kết thúc mà không có báo cáo
 *   thì agent bị nhắc, tối đa `maxReportNudges` lần, rồi nhiệm vụ bị ghi là thất bại: không bao giờ suy ra "xong" từ việc lượt kết thúc;
 * - tin cuối của lượt đó, nếu agent không có tool.
 *
 * Mọi bước đều đọc lại từ sổ cái và host, không dựa vào trạng thái trong bộ nhớ:
 * tiến trình chết ở bất kỳ đâu thì lần `pump` sau làm tiếp từ đúng chỗ đó.
 */
export class Orchestrator implements ToolSurface {
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly outbox: Outbox;
  private readonly options: OrchestratorOptions;
  private readonly clock: Clock;
  private readonly limits: OrchestratorLimits;
  private readonly sweepMs: number;
  private readonly debounceMs: number;
  private readonly coalesceMs: number;
  private readonly neverStartedGraceMs: number;
  private readonly transcriptLimit: number;
  private readonly modelChoices: readonly string[];
  /** Theo provider (`claude`, `pi`): số khoá bằng số provider trong cấu hình và trong các định nghĩa. */
  private readonly modelLists = new Map<string, { at: number; models: HostModel[] }>();

  /** Lượt của phiên gốc mà host vừa báo hỏng. Mất khi khởi động lại; khi đó `mendRoot` đọc lượt cuối trong transcript. */
  private readonly cutTurns = new Map<SessionId, string>();
  /** Phiên gốc đang được đổi phiên host: mỗi phiên một lần đổi tại một thời điểm. */
  private readonly renewing = new Set<SessionId>();
  /** Phiên gốc mà `mendRoot` đang gửi lại hộp thư, sau khi đã đọc xong lượt bị cắt của nó. */
  private mending: SessionId | null = null;
  /** Phiên đã được cấp token nhưng chưa có bản ghi trong sổ cái. */
  private readonly starting = new Map<SessionId, Starting>();
  /** Dấu tiến triển gần nhất của từng agent đang chạy, và kích thước context lần đo trước. Mất khi khởi động lại: đồng hồ đứng lâu tính lại từ đầu. */
  private readonly watch = new Map<SessionId, { mark: string | null; since: number; contextTokens: number | null }>();
  /** Lời gọi tool gần nhất của từng phiên và số lần nó lặp lại y hệt. */
  private readonly repeats = new Map<SessionId, { signature: string; count: number }>();
  /** Agent vừa bị nén context và chưa được gửi lại lời giao. */
  private readonly compacted = new Set<SessionId>();
  /** Kết cục lượt gần nhất theo sự kiện; chính xác hơn suy từ trạng thái phiên. */
  private readonly hints = new Map<SessionId, TurnHint>();
  private readonly dirty = new Set<SessionId>();
  /** Trạng thái host báo gần nhất của từng phiên đang mở: chỉ khi nó đổi mới cần xét lại phiên. */
  private readonly lastStatus = new Map<SessionId, string>();
  private readonly counters = {
    pumps: 0,
    lastPumpMs: 0,
    maxPumpMs: 0,
    reminders: 0,
    escalations: 0,
    recoveredStops: 0,
    pruned: 0,
    orphansStopped: 0,
    redeliveries: 0,
  };
  private lastPrunedAt = 0;
  private lastHealthAt = 0;
  private readonly healthEveryMs: number;
  private fullPending = false;
  private chain: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private timerDue = 0;
  private sweep: NodeJS.Timeout | null = null;
  private detach: (() => void) | null = null;

  constructor(options: OrchestratorOptions) {
    this.options = options;
    this.host = options.host;
    this.ledger = options.ledger;
    this.outbox = options.outbox;
    this.outbox.holdWhile((recipient) => this.mailHeld(recipient));
    this.clock = options.clock ?? systemClock;
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.sweepMs = options.sweepMs ?? 15_000;
    this.debounceMs = options.debounceMs ?? 100;
    this.coalesceMs = options.coalesceMs ?? 1_500;
    this.neverStartedGraceMs = options.neverStartedGraceMs ?? 120_000;
    this.transcriptLimit = options.transcriptLimit ?? 500;
    this.modelChoices = [...new Set(options.modelChoices ?? [])];
    this.healthEveryMs = options.healthEveryMs ?? DEFAULT_HEALTH_EVERY_MS;
  }

  // --- Vòng đời ---

  /** Bắt đầu nghe sự kiện của host và quét định kỳ. */
  start(): void {
    if (this.detach) return;
    this.detach = this.host.subscribe((event) => this.onEvent(event));
    this.sweep = setInterval(() => this.schedule(0, true), this.sweepMs);
    this.sweep.unref();
    this.schedule(0, true);
  }

  stop(): void {
    this.detach?.();
    this.detach = null;
    if (this.sweep) clearInterval(this.sweep);
    if (this.timer) clearTimeout(this.timer);
    this.sweep = this.timer = null;
  }

  /** Chờ mọi lần xử lý đã xếp hàng chạy xong. */
  async settled(): Promise<void> {
    for (;;) {
      if (this.timer) {
        await sleep(Math.max(1, this.timerDue - Date.now()));
        continue;
      }
      const seen = this.chain;
      await seen;
      if (seen === this.chain && !this.timer) return;
    }
  }

  // --- Phiên Lead ---

  /**
   * Mở một phiên Lead có sẵn tool của tropero. Chế độ (D31) là bộ tool gốc của phiên, cố định từ lúc mở:
   * `flexible` có mọi nhóm; `orchestrate` chỉ đọc, tìm và nạp skill, nên chỉ mở được trên provider giới hạn được tool gốc.
   */
  async createLead(input: { provider: string; cwd: string; prompt?: string; title?: string; mode?: LeadMode }): Promise<SessionRow> {
    const setup = this.leadSetup(input.provider, input.cwd, input.mode ?? "flexible", "orchestrator.createLead");
    const id = newSessionId();
    const handle = `lead-${this.ledger.nextSequence("handle:lead")}`;
    return this.launch(
      id,
      { provider: input.provider, cwd: input.cwd, title: input.title ?? handle, ...setup.spec, ...(input.prompt !== undefined ? { prompt: input.prompt } : {}) },
      { role: "lead", id, handle, mode: setup.mode, recovery: "adopt", definitionHash: setup.definitionHash },
    );
  }

  /** Phần của một phiên host do chế độ của Lead quyết định. Ném lỗi khi chế độ không có, hoặc provider không giữ được nó. */
  private leadSetup(provider: string, cwd: string, mode: LeadMode, operation: string) {
    if (!LEAD_MODES.includes(mode)) {
      throw new TroperoError({ category: "invalid_request", operation, message: `Unknown Lead mode "${String(mode)}".`, nextAction: `Use one of: ${LEAD_MODES.join(", ")}.` });
    }
    if (mode === "orchestrate" && !this.host.capabilities(provider).restrictCapabilities) {
      throw new TroperoError({
        category: "host_unsupported",
        operation,
        message: `A Lead in "orchestrate" mode must be unable to change files or run commands, and the built-in tools of ${provider} cannot be limited on this host.`,
        nextAction: 'Open it in "flexible" mode, or on a provider whose tools can be limited, such as Claude Code.',
      });
    }
    const systemPrompt = leadPrompt(mode);
    const capabilities = mode === "orchestrate" ? ORCHESTRATE_CAPABILITIES : null;
    return {
      mode,
      spec: { systemPrompt, unattended: true, ...(capabilities ? { capabilities: [...capabilities] } : {}) },
      definitionHash: configHash({ systemPrompt, capabilities }, this.toolsOf({ role: "lead", cwd, definition: null, depth: 0 })),
    };
  }

  // --- Phiên kế nhiệm của phiên gốc (D32, D50) ---

  /**
   * Chuyển một Lead sang phiên host mới. Phiên tropero giữ nguyên: tên, agent đang mở, kết quả, bộ đếm; phiên host mới mở đầu
   * bằng bản bàn giao dựng từ sổ cái. `note: false`: không hỏi phiên cũ ghi chú bàn giao. `mode`: bỏ trống thì giữ chế độ cũ.
   */
  async renewLead(input: { session: string; mode?: LeadMode; note?: boolean }): Promise<RenewReport> {
    const operation = "orchestrator.renewLead";
    const root = this.ledger.findSessionByHandle(input.session);
    if (!root || root.role !== "lead") {
      throw new TroperoError({ category: "target_not_found", operation, message: `No Lead is called "${input.session}".`, nextAction: 'Only a Lead can be renewed. Run "tropero status" to see the Leads.' });
    }
    const handle = root.handle ?? root.id;
    if (root.closedAt !== null) throw new TroperoError({ category: "invalid_request", operation, message: `${handle} is closed.`, nextAction: 'Open a new Lead with "tropero lead".' });
    if (this.renewing.has(root.id)) throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already being renewed.`, nextAction: "Wait for that renewal to finish." });
    const setup = this.leadSetup(root.provider, root.cwd, input.mode ?? root.mode ?? "flexible", operation);

    // Từ đây hộp thư đi giữ tin của phiên này (`mailHeld`): tin giao lúc này sẽ tới phiên host sắp bị dừng.
    this.renewing.add(root.id);
    try {
      const note = input.note === false ? { text: null, why: "not asked for" } : await this.askHandoffNote(root);
      // Lời người nói sau lần giao gần nhất chỉ nằm trong transcript của phiên cũ: chép vào sổ cái trước khi phiên đó mất.
      const intent = await this.intentFor(root, null, null, { always: true }).catch(() => this.ledger.latestIntent(root.id));
      // Provider chỉ báo tổng theo phiên: đọc số cuối của phiên cũ, vì phiên mới đếm lại từ 0.
      const last = await this.host.getSession(root.hostSessionId).catch(() => null);
      if (last) this.meter(root, last, null);

      const prompt = handoffPrompt({
        handle,
        intent: intent ? this.wholeIntent(intent) : null,
        agents: describeAgents(this.listAgents(root.id)),
        // Kết quả chưa tới được phiên cũ không nằm ở đây: nó tới phiên mới bằng tin, như mọi kết quả.
        results: this.ledger.latestResultsOwnedBy(root.id, HANDOFF_RESULTS).filter((result) => result.messageId !== null && this.ledger.getMessage(result.messageId)?.state === "confirmed").map((result) => {
          const { ref, handle: agent, definition, title, status } = this.viewOf(result);
          return { ref, handle: agent, definition, title, status };
        }),
        note: note.text,
      });
      // Agent đang được tạo dưới phiên host cũ phải có mặt trên host trước khi phiên đó bị dừng, để được cắt ra kịp (D54).
      while ([...this.starting.values()].some((entry) => entry.ownerId === root.id)) await sleep(20);
      const token = this.hasTools("lead", root.provider) ? this.ledger.issueToken(root.id) : null;
      const spec = await this.withDefaults({ provider: root.provider, cwd: root.cwd, title: last?.title ?? handle, ...setup.spec, prompt }, token);
      const renewed = await renewTrackedSession({ host: this.host, ledger: this.ledger }, root, spec, {
        mode: setup.mode,
        definitionHash: setup.definitionHash,
        tokenHash: token ? this.ledger.tokenHash(token) : null,
        onMove: () => this.sealIntent(root.id),
      });
      // Mọi thứ trong bộ nhớ về phiên này là của phiên host cũ.
      this.forget(root.id);
      return {
        handle,
        provider: renewed.provider,
        cwd: renewed.cwd,
        mode: setup.mode,
        generation: renewed.generation,
        hostSessionId: renewed.hostSessionId,
        replaced: root.hostSessionId,
        agents: this.openAgents(root.id).length,
        note: note.text !== null,
        noteMissing: note.why,
      };
    } finally {
      this.renewing.delete(root.id);
      this.touch(root.id);
    }
  }

  /** Hỏi phiên host sắp bị thay một ghi chú bàn giao. Không có ghi chú thì `text` là `null` kèm lý do, và việc đổi phiên vẫn đi tiếp. */
  private async askHandoffNote(root: SessionRow): Promise<{ text: string | null; why: string | null }> {
    const none = (why: string) => ({ text: null, why });
    const id = newRequestId();
    const marker = requestMarker(id);
    try {
      const live = await this.host.getSession(root.hostSessionId);
      if (!live || live.archived || live.status === "closed" || live.status === "error") return none("the earlier session was no longer running");
      // `interrupt`: lượt đang chạy của phiên cũ đằng nào cũng mất, và `queue` thì phải chờ hết lượt đó.
      await this.host.deliver(root.hostSessionId, { messageId: id, text: handoffNoteRequest({ handle: root.handle ?? root.id, id }), behavior: "interrupt" });
      // Chờ theo đồng hồ thật: đây là thời gian một lượt của host, không phải thời gian của sổ cái.
      const deadline = Date.now() + this.limits.renewNoteWaitMs;
      for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) return none(`the earlier session did not answer within ${describeAge(this.limits.renewNoteWaitMs)}`);
        const wait = await this.host.waitForTurn(root.hostSessionId, left);
        if (wait.status === "timeout") continue;
        if (wait.status !== "idle") return none("the turn of the earlier session failed");
        const turn = await this.host.readLastTurn(root.hostSessionId);
        if (turn.some((entry) => entry.role === "user" && entry.text.includes(marker))) {
          const text = finalMessage(turn);
          return text === "" ? none("the earlier session answered with nothing") : { text: truncateMiddle(text, HANDOFF_NOTE_CHARS), why: null };
        }
        // Lượt trả lời chưa bắt đầu.
        await sleep(100);
      }
    } catch (error) {
      return none(`the earlier session could not be asked (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  // --- Uỷ quyền ---

  /**
   * Giao một nhiệm vụ cho một agent mới. Trả về ngay khi agent được chấp nhận; kết quả tới sau bằng tin nhắn.
   * Lời giao gồm phần văn tự do (`task`) và phần tropero giữ nguyên rồi kiểm lại lúc báo cáo: tiêu chí nhận, ràng buộc, làn ghi.
   */
  async delegate(
    callerId: SessionId,
    input: TermsInput & { agentType: string; title: string; task: string; files?: string[]; model?: string; thinking?: string },
  ): Promise<Delegation> {
    const operation = "orchestrator.delegate";
    const caller = this.requireCaller(callerId, operation);
    const own = this.requireDelegator(caller, operation);
    const definition = this.resolveDefinition(caller, input.agentType, operation);
    const plan = await this.planFor(caller, definition, input, operation);
    // Từ đây tới lúc giữ chỗ không có lần `await` nào: sức chứa và làn được xét rồi giữ trong cùng một nhịp.
    this.requireSettledHost(caller, operation);
    this.requireCapacity(caller, own, operation);
    const writes = this.claimLane(caller, own, definition.name, input.writes ?? null, null, operation);

    const id = newSessionId();
    const requestId = newRequestId();
    const handle = `${definition.name}-${this.ledger.nextSequence(`handle:${definition.name}`)}`;
    const identity: Identity = { role: "agent", cwd: caller.cwd, definition: definition.name, depth: this.depthOf(caller.id) + 1 };
    // Giữ chỗ trước lần `await` đầu tiên: từ đây agent này đã tính vào sức chứa của chủ và của cây, và đã giữ làn của nó.
    this.starting.set(id, { ...identity, ownerId: caller.id, rootId: this.rootOf(caller.id), handle, writes });
    try {
      // Agent có tool của tropero thì phải kết thúc bằng `report_result` kèm ticket; không có thì tin cuối là kết quả.
      const ticket = this.hasTools("agent", plan.spec.provider) ? newTicket() : null;
      const attached = this.attach(caller, input.files ?? [], operation, ticket !== null);
      const intent = await this.intentFor(caller, own);
      // Loại chỉ đọc mà provider không giới hạn được tool: lời dặn là thứ duy nhất còn lại.
      const unenforced = writes === null && plan.unsupported.some((field) => field.field === "capabilities") ? [READ_ONLY_LIMIT] : [];
      const terms: Brief = { acceptance: input.acceptance, constraints: this.limitsFor(own, [...unenforced, ...(input.constraints ?? [])]), writes };
      const brief = childBrief({
        handle,
        ownerHandle: caller.handle ?? "your owner",
        title: input.title,
        task: input.task,
        requestId,
        ticket,
        attachments: attached.text,
        ...terms,
        intent: intent ? this.viewOfIntent(intent) : null,
        delegates: ticket ? this.delegatesOf(identity) : [],
      });

      await this.launch(
        id,
        {
          ...plan.spec,
          cwd: caller.cwd,
          parentId: caller.hostSessionId,
          title: `${handle}: ${input.title}`,
          labels: { "tropero.handle": handle },
          prompt: brief,
        },
        {
          role: "agent",
          definition: definition.name,
          ownerId: caller.id,
          id,
          handle,
          definitionHash: configHash(plan.spec, this.toolsOf(identity)),
          // Chết giữa chừng thì dừng phiên con: chủ chưa từng được báo "đã nhận".
          recovery: "discard",
          onCommit: (row) => {
            this.requireStillOwning(caller, own, operation);
            this.ledger.insertRequest({
              id: requestId,
              kind: "task",
              ownerId: caller.id,
              targetId: row.id,
              title: input.title,
              body: input.task,
              reportMode: ticket ? "tool" : "message",
              ticket,
              brief: terms,
              intentId: intent?.id ?? null,
            });
            this.ledger.setAttachments(requestId, attached.items);
          },
        },
      );
    } finally {
      this.starting.delete(id);
    }
    this.touch(id);
    return { handle, definition: definition.name, provider: plan.spec.provider, thinking: input.thinking ?? null, unsupported: plan.unsupported, writes };
  }

  /**
   * Cấu hình sẽ thật sự chạy cho một lần giao: model và mức suy luận người giao chọn (D52) đè lên của loại agent,
   * rồi cả hai được đối chiếu với host. Pi nhận mức suy luận sai thì lặng lẽ chạy `medium`, nên phải hỏi trước khi tạo.
   */
  private async planFor(caller: SessionRow, definition: AgentDefinition, chosen: { model?: string; thinking?: string }, operation: string) {
    const choosing = chosen.model !== undefined || chosen.thinking !== undefined;
    if (choosing && this.modelChoices.length === 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Choosing a model or a reasoning level per agent is turned off.", nextAction: 'Leave "model" and "thinking" out.' });
    }
    if (chosen.model !== undefined && !this.modelChoices.includes(chosen.model)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${chosen.model}" is not a model you may choose.`,
        nextAction: `Use one of: ${this.modelChoices.join(", ")}; or leave "model" out.`,
      });
    }
    const [chosenFamily = "", ...chosenModel] = (chosen.model ?? "").split("/");
    const effective: AgentDefinition = {
      ...definition,
      ...(chosen.model !== undefined ? { provider: chosenFamily, model: chosenModel.join("/") } : {}),
      ...(chosen.thinking !== undefined ? { thinking: chosen.thinking } : {}),
    };
    const [family = "", ...model] = caller.provider.split("/");
    const onUnsupported = this.options.onUnsupported ?? "drop";
    const plan = planLaunch(effective, { provider: family, model: model.join("/") || null }, (provider) => this.host.capabilities(provider), { onUnsupported });
    if (!choosing && !plan.spec.thinking) return plan;

    const [planFamily = "", ...planModel] = plan.spec.provider.split("/");
    const id = planModel.join("/");
    let listed: HostModel | undefined;
    try {
      listed = (await this.modelsOf(planFamily)).find((candidate) => candidate.id === id || candidate.aliases.includes(id));
    } catch (error) {
      // Loại agent tự khai mức suy luận mà host không liệt kê được model: chạy như trước nay, host tự xét lúc tạo.
      if (choosing || (isTroperoError(error) && error.category === "host_unavailable")) throw error;
      return plan;
    }
    if (!listed) {
      if (chosen.model === undefined) return plan;
      throw new TroperoError({ category: "host_unsupported", operation, message: `The agent host has no model "${chosen.model}".`, nextAction: 'Use another model, or leave "model" out.' });
    }
    const level = plan.spec.thinking;
    if (!level || listed.thinking.includes(level)) return plan;
    const has = listed.thinking.length > 0 ? `it has: ${listed.thinking.join(", ")}` : "it has none to choose from";
    if (chosen.thinking !== undefined || onUnsupported === "fail") {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Model ${plan.spec.provider} has no reasoning level "${level}" (${has}).`,
        nextAction:
          chosen.thinking !== undefined
            ? 'Use one of those, or leave "thinking" out.'
            : caller.role === "lead"
              ? `Use another agent type for now, and tell the user that the "${definition.name}" agent type asks for a reasoning level its model does not have.`
              : `Use another agent type, and say in your report that the "${definition.name}" agent type asks for a reasoning level its model does not have.`,
      });
    }
    // Mức suy luận sai nằm trong file định nghĩa: bỏ nó, chạy với mức mặc định của model, và nói rõ với người giao.
    const { thinking: _dropped, ...spec } = plan.spec;
    return { spec, unsupported: [...plan.unsupported, { field: "thinking", reason: `model ${plan.spec.provider} has no reasoning level "${level}"; ${has}` }] };
  }

  private async modelsOf(provider: string): Promise<HostModel[]> {
    const cached = this.modelLists.get(provider);
    if (cached && this.clock.now() - cached.at < MODEL_LIST_TTL_MS) return cached.models;
    const models = await this.host.listModels(provider);
    this.modelLists.set(provider, { at: this.clock.now(), models });
    return models;
  }

  /** Các model trong `modelChoices` mà host không chạy được, kèm lý do: để báo cho người lúc khởi động. */
  async unusableModelChoices(): Promise<Array<{ model: string; reason: string }>> {
    const unusable: Array<{ model: string; reason: string }> = [];
    for (const choice of this.modelChoices) {
      const [family = "", ...model] = choice.split("/");
      const id = model.join("/");
      try {
        if (!(await this.modelsOf(family)).some((candidate) => candidate.id === id || candidate.aliases.includes(id))) unusable.push({ model: choice, reason: "the agent host does not list it" });
      } catch (error) {
        unusable.push({ model: choice, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    return unusable;
  }

  /** Các agent đang làm việc cho `callerId`, đang chờ trả lời, hoặc đang chờ giao kết quả. */
  listAgents(callerId: SessionId): AgentView[] {
    const connected = this.host.isConnected();
    const now = this.clock.now();
    const views: AgentView[] = [];
    for (const childId of this.ledger.childrenOf(callerId)) {
      const child = this.ledger.getSession(childId);
      const request = this.ledger.latestRequestFor(childId);
      if (!child || child.closedAt !== null || !request) continue;
      const question = this.ledger.openQuestion(childId);
      views.push({
        handle: child.handle ?? child.id,
        definition: child.definition,
        provider: child.provider,
        title: request.title ?? "",
        state: this.stateOf(child, request, question, connected),
        ageMs: now - (question?.createdAt ?? request.taskAt),
        ...(question ? { question: question.body } : {}),
      });
    }
    return views;
  }

  private stateOf(agent: SessionRow, request: RequestRow, question: NoticeRow | null, connected: boolean): AgentState {
    if (request.state !== "accepted") return "settling";
    if (question) return "blocked";
    if (agent.attention === "turn_lost" || agent.attention === "session_missing") return "lost";
    if (!connected) return "unknown";
    return this.openAgents(agent.id).length > 0 ? "waiting" : "working";
  }

  /**
   * Khung nhìn của người đứng ngoài: mỗi cây một mục, từng phiên kèm trạng thái, việc đang làm và mức đã dùng.
   * `root`: chỉ cây chứa phiên mang tên này (kể cả cây đã đóng). `closed`: kể cả các phiên đã đóng, cho thống kê.
   */
  trees(options: { root?: string; closed?: boolean } = {}): TreeView[] {
    let roots: SessionRow[];
    if (options.root === undefined) {
      // Cây nào còn một phiên mở thì được in, kể cả khi phiên gốc của nó đã đóng.
      const ids = new Set(this.ledger.listOpenSessions().map((session) => session.treeId));
      roots = [...ids].flatMap((id) => this.ledger.getSession(id) ?? []);
    } else {
      const named = this.ledger.findSessionByHandle(options.root);
      const root = named && this.ledger.getSession(named.treeId);
      if (!root) {
        throw new TroperoError({ category: "invalid_request", operation: "orchestrator.trees", message: `No session is called "${options.root}".`, nextAction: 'Run "tropero status" to see the sessions.' });
      }
      roots = [root];
    }
    const connected = this.host.isConnected();
    const now = this.clock.now();
    const alerts = new Map<SessionId, string[]>();
    for (const item of this.ledger.openLadder()) if (item.kind === "alert") alerts.set(item.sessionId, [...(alerts.get(item.sessionId) ?? []), item.subject ?? "alert"]);

    return roots.map((root) => {
      const shown = this.ledger.sessionsOfTree(root.id).filter((session) => session.id !== root.id && (session.closedAt === null || options.closed));
      const ids = new Set<SessionId>([root.id, ...shown.map((session) => session.id)]);
      const children = new Map<SessionId, SessionRow[]>();
      for (const session of shown) {
        // Chủ đã đóng và không được in thì phiên này treo dưới tổ tiên gần nhất còn in: một agent đang chạy không bao giờ biến mất khỏi cây.
        let owner = this.ledger.everOwnerOf(session.id);
        while (owner && !ids.has(owner)) owner = this.ledger.everOwnerOf(owner);
        children.set(owner ?? root.id, [...(children.get(owner ?? root.id) ?? []), session]);
      }
      const nodes: TreeNodeView[] = [];
      const visit = (session: SessionRow, depth: number): void => {
        const open = session.closedAt === null;
        const request = session.role === "agent" ? this.ledger.latestRequestFor(session.id) : null;
        const question = open ? this.ledger.openQuestion(session.id) : null;
        nodes.push({
          handle: session.handle ?? session.id,
          role: session.role,
          definition: session.definition,
          provider: session.provider,
          depth,
          owner: session.id === root.id ? null : (this.ledger.getSession(this.ledger.everOwnerOf(session.id) ?? root.id)?.handle ?? null),
          state: !open ? "closed" : request ? this.stateOf(session, request, question, connected) : (session.attention ?? session.observedStatus ?? "unknown"),
          title: request?.title ?? null,
          ageMs: open && request ? now - request.taskAt : null,
          turns: session.turns,
          tokens: session.tokens,
          cacheTokens: session.cacheTokens,
          writes: open && request?.state === "accepted" ? (request.brief?.writes ?? null) : null,
          question: question?.body ?? null,
          alerts: alerts.get(session.id) ?? [],
          hostSessionId: session.hostSessionId,
          definitionHash: session.definitionHash,
          toolTokens: !open ? null : this.hasTools(session.role, session.provider) ? Math.ceil(JSON.stringify(this.toolsFor(session.id)).length / 4) : 0,
        });
        for (const child of children.get(session.id) ?? []) visit(child, depth + 1);
      };
      visit(root, 0);
      const tree = this.ledger.getTree(root.id);
      const { turns, tokens, cacheTokens, nudges, rejections, alerts: alerted, budgetStops, reanchors } = tree;
      return {
        root: root.handle ?? root.id,
        mode: root.mode,
        generation: root.generation,
        cwd: root.cwd,
        nodes,
        total: { turns, tokens, cacheTokens },
        budget: this.budgetView(tree),
        counters: { nudges, rejections, alerts: alerted, budgetStops, reanchors },
      };
    });
  }

  // --- Agent hỏi chủ ---

  /**
   * Ghi một câu hỏi của agent gửi chủ. Trả về ngay, không chờ câu trả lời: lời gọi tool chặn lâu
   * sẽ đụng hạn chờ MCP của từng agent. Agent kết thúc lượt; câu trả lời tới bằng một tin mới.
   */
  askOwner(callerId: SessionId, question: string): { owner: string } {
    const { owner, request } = this.requireWorkingAgent(callerId, "orchestrator.askOwner");
    this.requireShort(question, "question", "orchestrator.askOwner");
    const used = this.ledger.countNotices(request.id, "question");
    if (used >= this.limits.maxQuestionsPerTask) {
      throw new TroperoError({
        category: "invalid_request",
        operation: "orchestrator.askOwner",
        message: `You have already asked ${used} questions on this task, which is the limit.`,
        nextAction: "Do not ask again. If deciding it yourself would take you outside your limits or against the user's words, leave that part undone and list it under gaps. Otherwise decide, and state the assumption in your report.",
      });
    }
    this.ledger.transaction(() => {
      // Hỏi sau khi đã báo cáo: lời gọi sau thắng, báo cáo bị bỏ.
      this.ledger.clearReport(request.id);
      this.ledger.insertNotice({ kind: "question", sessionId: callerId, ownerId: owner.id, requestId: request.id, body: question });
    });
    this.touch(callerId);
    return { owner: owner.handle ?? "your owner" };
  }

  /**
   * Ghi báo cáo cuối của một agent. Báo cáo chỉ thành kết quả khi lượt của agent kết thúc; gọi lại thì báo cáo sau thay báo cáo trước.
   * Ticket phải là của lần giao hiện tại: báo cáo cho nhiệm vụ đã bị thay thì bị từ chối.
   * tropero kiểm hình dạng của báo cáo, không kiểm sự thật: đủ từng tiêu chí, "đạt" phải có bằng chứng, và agent còn agent con
   * đang làm thì chưa báo cáo được. Báo cáo sai hình dạng bị từ chối trọn vẹn: không có gì được ghi.
   */
  reportResult(callerId: SessionId, input: { ticket: string; status: AgentOutcome; report: string } & Claims): { title: string } {
    const operation = "orchestrator.reportResult";
    const caller = this.requireCaller(callerId, operation);
    const request = this.ledger.openRequestOf(caller.id);
    if (!request) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Your task has already ended, so there is nothing to report.", nextAction: "End your turn." });
    }
    const title = request.title ?? "";
    if (request.ticket !== input.ticket) {
      // Lời đổi việc chưa tới agent thì không đọc ticket mới ra: lượt cũ sẽ dùng nó để nộp báo cáo của việc cũ.
      const arriving = this.replacementInFlight(request);
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Ticket "${input.ticket}" does not belong to your current task, so this report was not recorded.`,
        nextAction: arriving
          ? `Your owner has replaced your task with "${title}". The message assigning it is on its way to you: end your turn, do that task when it arrives, and report with the ticket in that message.`
          : `Your current task is "${title}", ticket ${request.ticket ?? "(none)"}. If your earlier task was replaced, do not report on it: do the current task, then report with the current ticket.`,
      });
    }
    const refuse = (message: string, nextAction: string) => {
      this.ledger.countTree(caller.treeId, "rejections");
      return new TroperoError({ category: "invalid_request", operation, message: `${message} This report was not recorded.`, nextAction });
    };
    const pending = this.pendingFromAgents(caller.id);
    if (pending) throw refuse(pending.message, pending.nextAction);
    const problems = this.reportProblems(caller.id, request.brief?.acceptance ?? [], input);
    if (problems.length > 0) {
      throw refuse(
        `The report does not match your task:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n`,
        'Fix those entries and call report_result again. If something is not done or not checked, say so: use "partial" or "not_done" and list it under gaps.',
      );
    }
    this.ledger.transaction(() => {
      // Báo cáo sau khi đã hỏi: câu hỏi được rút lại, agent tự coi là xong.
      this.ledger.cancelQuestions(caller.id);
      this.ledger.setReport(request.id, { status: input.status, body: input.report, criteria: input.criteria, gaps: input.gaps });
    });
    this.touch(caller.id);
    return { title };
  }

  /**
   * Agent của `id` còn đang làm, hoặc tin của chúng còn trên đường tới `id`: khi đó `id` chưa biết hết kết quả của việc nó đã giao,
   * nên chưa báo cáo được. `null`: không còn gì đang chờ.
   */
  private pendingFromAgents(id: SessionId): { message: string; nextAction: string } | null {
    const open = [
      ...this.openAgents(id).map((agent) => `${agent.handle} ("${agent.title}")`),
      ...[...this.starting.values()].filter((entry) => entry.ownerId === id).map((entry) => `${entry.handle} (still starting)`),
    ];
    if (open.length > 0) {
      return {
        message: `You still have ${open.length === 1 ? "an agent" : `${open.length} agents`} working for you: ${open.join(", ")}.`,
        nextAction: "Either end your turn now to wait (each result arrives as a message and starts your next turn), or stop the ones you no longer need with stop_agent. Then report.",
      };
    }
    if (this.updatesInFlight(id)) {
      return {
        message: "Results or messages from your agents are on their way to you and you have not read them yet.",
        nextAction: "End your turn now. They arrive as a message and start your next turn; report after you have read them.",
      };
    }
    return null;
  }

  /** Còn kết quả, câu hỏi hay cảnh báo của các agent con chưa tới được `id`. */
  private updatesInFlight(id: SessionId): boolean {
    return (
      this.ledger.undeliveredResults(id).length > 0 ||
      this.ledger.undeliveredNotices(id).length > 0 ||
      this.ledger.unconfirmedMessages(id).some((message) => message.kind === UPDATES_KIND)
    );
  }

  /** Các chỗ một báo cáo không khớp với lời giao. Rỗng: báo cáo đủ hình dạng. */
  private reportProblems(callerId: SessionId, acceptance: string[], input: { status: AgentOutcome; criteria: CriterionClaim[] }): string[] {
    const problems: string[] = [];
    const ids = acceptance.map((_, index) => criterionId(index));
    const seen = new Set<string>();
    for (const claim of input.criteria) {
      if (!ids.includes(claim.id)) problems.push(`${claim.id} is not a criterion of your task. Your criteria are: ${ids.join(", ") || "(none)"}.`);
      else if (seen.has(claim.id)) problems.push(`${claim.id} is answered more than once.`);
      seen.add(claim.id);
      if (claim.status !== "met") continue;
      if (claim.evidence === "") problems.push(`${claim.id} is marked "met" without evidence. Say what you observed, or mark it "not_checked".`);
      // Việc của agent con chỉ chứng minh được một tiêu chí khi chính agent con đó báo là đã xong.
      for (const ref of new Set(claim.evidence.match(RESULT_REFS) ?? [])) {
        let cited: ResultRow;
        try {
          cited = this.resolveResult(callerId, ref, "orchestrator.reportResult").result;
        } catch {
          problems.push(`${claim.id} cites ${ref}, which is not a result you were given.`);
          continue;
        }
        if (cited.status !== "completed") problems.push(`${claim.id} is marked "met" but cites ${ref}, whose status is "${cited.status}". A result that is not completed cannot show that a criterion is met.`);
      }
    }
    for (const id of ids) if (!seen.has(id)) problems.push(`${id} has no entry: "${truncateMiddle(acceptance[ids.indexOf(id)] as string, 120)}".`);
    const unmet = input.criteria.filter((claim) => ids.includes(claim.id) && claim.status !== "met").map((claim) => claim.id);
    if (input.status === "completed" && unmet.length > 0) problems.push(`Status is "completed" but ${unmet.join(", ")} ${unmet.length === 1 ? "is" : "are"} not marked "met".`);
    return problems;
  }

  /** Chọn các kết quả đi kèm báo cáo của agent. Mỗi lần gọi thay lựa chọn trước. */
  attachHandoff(callerId: SessionId, refs: string[]): { refs: string[] } {
    const operation = "orchestrator.attachHandoff";
    const caller = this.requireCaller(callerId, operation);
    const request = this.ledger.openRequestOf(caller.id);
    if (!request) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Your task has already ended, so nothing more can be attached to it.", nextAction: "End your turn." });
    }
    if (this.replacementInFlight(request)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: "Your owner has replaced your task, so nothing more can be attached to the old one.",
        nextAction: "End your turn now. The new assignment will arrive as a message.",
      });
    }
    const results = [...new Set(refs)].map((ref) => this.resolveResult(caller.id, ref, operation));
    this.ledger.setHandoff(request.id, results.map((entry) => entry.result.id));
    return { refs: results.map((entry) => entry.ref) };
  }

  /**
   * Đọc một trang của thứ đứng sau một tham chiếu: báo cáo của một agent kèm lời khai theo tiêu chí, hoặc lời của người
   * đã được chép cho một cây. Đọc được cả khi agent viết ra nó đã bị dọn.
   */
  readEvidence(callerId: SessionId, input: { ref: string; offset: number; limit: number }): string {
    const operation = "orchestrator.readEvidence";
    this.requireCaller(callerId, operation);
    const intent = INTENT_REF.exec(input.ref.trim());
    if (intent) {
      const row = this.ledger.getIntent(Number(intent[1]));
      if (!row || !this.ledger.canReadIntent(callerId, row.id)) {
        throw new TroperoError({
          category: "target_not_found",
          operation,
          message: `You have no "${input.ref}".`,
          nextAction: "Use the ref exactly as it appears in the message that assigned your task.",
        });
      }
      const { messages, dropped } = parseIntent(row);
      const older = dropped > 0 ? ` ${dropped} older ${dropped === 1 ? "message was" : "messages were"} not kept.` : "";
      const head = `intent:${row.id}: the user's own messages to ${this.ledger.getSession(row.sessionId)?.handle ?? "the lead"}, copied unchanged by tropero.${older}`;
      return this.page(head, renderIntent(messages), input, operation, "End of the user's messages.");
    }
    const { result, ref } = this.resolveResult(callerId, input.ref, operation);
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    const cause = result.reason ? `, cause ${result.reason}` : "";
    const head = `${ref}: report of ${session?.handle ?? result.sessionId} on "${request?.title ?? ""}", status ${result.status}${cause}${result.detail ? ` (${result.detail})` : ""}.`;
    const handoff = this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow));
    const attached = handoff.length > 0 ? `\nResults attached to it: ${handoff.join(", ")}.` : "";
    // Bằng chứng ở đây không cắt: đây là nơi đọc bản đầy đủ.
    const claims = renderClaims(this.criteriaOf(result, request), result.claims?.gaps ?? null, Number.MAX_SAFE_INTEGER);
    const body = result.body.trim() === "" ? "" : quoteAgentText(result.body);
    if (claims === "" && body === "") return `${head} The agent left no report.${attached}`;
    return this.page(`${head}${attached}`, `${claims}${body}`, input, operation, "End of the report.");
  }

  /** Một trang của `text`: dừng ở số dòng xin đọc hoặc ở trần ký tự, cái nào tới trước. */
  private page(head: string, text: string, input: { ref: string; offset: number; limit: number }, operation: string, closing: string): string {
    // Một dòng rất dài được chia thành nhiều dòng, để không phần nào nằm ngoài tầm của `offset`.
    const lines = text.trimEnd().split("\n").flatMap((line) => chunksOf(line, EVIDENCE_LINE_CHARS));
    if (input.offset >= lines.length) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.ref.trim()} has ${lines.length} lines; offset ${input.offset} is past the end.`,
        nextAction: `Call read_evidence again with an offset below ${lines.length}, or without one to start from the top.`,
      });
    }
    const page: string[] = [];
    let size = 0;
    let end = input.offset;
    while (end < lines.length && page.length < input.limit) {
      const line = lines[end] as string;
      if (page.length > 0 && size + line.length > this.limits.transcriptMaxChars) break;
      page.push(line);
      size += line.length + 1;
      end++;
    }
    const more = end < lines.length ? `More follows: call read_evidence again with offset ${end}.` : closing;
    const [first = "", ...rest] = head.split("\n");
    return `${first} Lines ${input.offset + 1}-${end} of ${lines.length}.${rest.length > 0 ? `\n${rest.join("\n")}` : ""}\n\n${page.join("\n")}\n\n${more}`;
  }

  /** Ghi một ghi chú một chiều của agent gửi chủ. */
  notifyOwner(callerId: SessionId, message: string): { owner: string } {
    const { owner, request } = this.requireWorkingAgent(callerId, "orchestrator.notifyOwner");
    this.requireShort(message, "note", "orchestrator.notifyOwner");
    const used = this.ledger.countNotices(request.id, "note");
    if (used >= this.limits.maxNotesPerTask) {
      throw new TroperoError({
        category: "invalid_request",
        operation: "orchestrator.notifyOwner",
        message: `You have already sent ${used} notes on this task, which is the limit.`,
        nextAction: "Put the rest in your final report.",
      });
    }
    this.ledger.insertNotice({ kind: "note", sessionId: callerId, ownerId: owner.id, requestId: request.id, body: message });
    this.touch(callerId);
    return { owner: owner.handle ?? "your owner" };
  }

  // --- Chủ điều khiển agent ---

  /** Trả lời câu hỏi đang mở của một agent; agent tiếp tục đúng nhiệm vụ cũ. */
  async reply(callerId: SessionId, input: { agent: string; answer: string; writes?: string[] | null; by?: Actor }): Promise<{ handle: string; writes: string[] | null }> {
    const operation = "orchestrator.reply";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const question = this.ledger.openQuestion(target.id);
    if (!question) {
      const working = this.ledger.openRequestOf(target.id) !== null;
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.agent} has no question waiting for an answer.`,
        nextAction: working ? "To send it guidance while it works, use steer_agent." : "It has already finished; its result is about to be delivered.",
      });
    }
    // Nới làn (D43): kiểm như lúc giao, và ghi cùng giao dịch với câu trả lời. Không có `await` nào ở giữa hai việc đó.
    const lane = input.writes && input.writes.length > 0 ? this.claimLane(caller, this.ledger.openRequestOf(caller.id), target.definition, input.writes, target.id, operation) : null;
    await this.deliverAnswer(question, target, { ownerHandle: caller.handle ?? "your owner", answer: input.answer, by: input.by ?? "owner", lane }, operation);
    return { handle: input.agent, writes: lane };
  }

  /**
   * Người dùng trả lời thẳng một câu hỏi đang mở, thay cho chủ của agent. Dùng được với mọi câu hỏi, ở mọi lúc:
   * đây là lối ra khi chủ bỏ quên, bận, hoặc không còn ai trò chuyện với nó. Chủ được báo lại để không trả lời lần nữa.
   */
  async answerAsUser(input: { agent: string; answer: string }): Promise<{ handle: string; owner: string | null }> {
    const operation = "orchestrator.answerAsUser";
    const target = this.ledger.findSessionByHandle(input.agent);
    const question = target && target.closedAt === null ? this.ledger.openQuestion(target.id) : null;
    if (!target || !question) {
      const waiting = this.ledger.openQuestions().map((entry) => this.ledger.getSession(entry.sessionId)?.handle ?? entry.sessionId);
      throw new TroperoError({
        category: target ? "invalid_request" : "target_not_found",
        operation,
        message: target ? `${input.agent} has no question waiting for an answer.` : `There is no agent named "${input.agent}".`,
        nextAction: waiting.length > 0 ? `Agents waiting for an answer: ${waiting.join(", ")}.` : "No agent is waiting for an answer.",
      });
    }
    const owner = this.ledger.getSession(question.ownerId);
    await this.deliverAnswer(question, target, { ownerHandle: owner?.handle ?? "your owner", answer: input.answer, by: "human" }, operation);
    await this.noteTyped(target.id, input.answer, `an answer to a question from ${input.agent}`);
    return { handle: input.agent, owner: owner?.handle ?? null };
  }

  /**
   * Người gọi một tool của chủ thay cho một phiên, từ dòng lệnh (D33): giao việc, trả lời, chỉ dẫn, đổi việc, tiếp tục, dừng, xem.
   * Lời gọi qua đúng các bước kiểm của tool đó. Việc làm thay đổi cây thì phiên được báo trong tin `[tropero]` kế tiếp, mang nhãn
   * là hành động của người, và lời người gõ đi vào bản ghi lời của cây.
   */
  async callAsUser(input: { session: string; tool: string; args: unknown }): Promise<ToolResult> {
    const operation = "orchestrator.callAsUser";
    const session = this.requireNamed(input.session, operation);
    // Tool của agent (báo cáo, hỏi chủ, ghi chú) là lời của chính agent: không ai nói thay nó được.
    const offered = this.toolsOf(this.identityOf(session), this.openAgents(session.id).length > 0)
      .map((tool) => tool.name)
      .filter((name) => !WORKER_TOOLS.has(name));
    if (!offered.includes(input.tool)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: offered.length > 0 ? `"${input.tool}" is not a tool that can be called for ${input.session}.` : `${input.session} has no tools that can be called in its place.`,
        nextAction: offered.length > 0 ? `Use one of: ${offered.join(", ")}.` : 'Name the session that owns the agents; "tropero status" shows it.',
      });
    }
    let result: ToolResult;
    try {
      result = await this.run(session, input.tool, input.args, "human");
    } catch (error) {
      if (!isTroperoError(error)) this.options.onError?.(error);
      return { isError: true, text: describeError(error) };
    }
    if (result.isError || !(input.tool in TYPED_AS)) return result;

    const args = (typeof input.args === "object" && input.args !== null ? input.args : {}) as Record<string, unknown>;
    const handle = /^Accepted: (\S+)/.exec(result.text)?.[1] ?? (typeof args.agent === "string" ? args.agent : RESULT_REF.exec(String(args.ref ?? ""))?.[1]);
    const agent = handle ? this.ledger.findSessionByHandle(handle) : null;
    const request = agent ? this.ledger.latestRequestFor(agent.id) : null;
    if (agent && request && input.tool !== "reply_agent") {
      const given = Object.entries(args).map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
      // Người dừng có chủ ý: câu trả lời của tool mời tiếp tục agent, nên tin báo nói rõ là không.
      const keep = input.tool === "stop_agent" ? ["", `Continue or replace ${handle} only if the user asks for that.`] : [];
      this.ledger.insertNotice({ kind: "operator", sessionId: agent.id, ownerId: session.id, requestId: request.id, body: [`Called ${input.tool} in your place.`, ...given, "", "What tropero answered:", result.text, ...keep].join("\n") });
      this.touch(session.id);
    }
    const via = TYPED_AS[input.tool];
    const typed = via ? args[via.field] : null;
    if (via && typeof typed === "string") await this.noteTyped(session.id, typed, `${via.what} ${handle ?? "an agent"}`);
    return result;
  }

  /**
   * Người dừng một agent cùng mọi agent nó đã giao, từ dòng lệnh; tên một phiên gốc thì dừng mọi agent của phiên đó (D33).
   * Chủ của từng agent bị dừng được báo: dừng những ai, và tham chiếu tới phần đã làm.
   */
  async stopAsUser(input: { session: string; reason?: string }): Promise<Array<{ agent: string; owner: string | null; report: StopReport }>> {
    const operation = "orchestrator.stopAsUser";
    const named = this.requireNamed(input.session, operation);
    const detail = `Stopped by the user from the command line${input.reason ? `: ${input.reason}` : "."}`;
    const targets = named.role === "agent" ? [named] : this.ledger.childrenOf(named.id).flatMap((id) => this.ledger.getSession(id) ?? []).filter((child) => this.ledger.openRequestOf(child.id));
    if (targets.length === 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: `${input.session} has no agents at work.`, nextAction: 'Run "tropero status" to see what is running.' });
    }
    const done: Array<{ agent: string; owner: string | null; report: StopReport }> = [];
    for (const target of targets) {
      const agent = target.handle ?? target.id;
      let report: StopReport;
      try {
        report = await this.stopOpenTask(target, detail, operation);
      } catch (error) {
        // Dừng cả cây của một Lead: agent tự xong trong lúc các agent trước nó được dừng thì không còn gì để dừng.
        if (named.role !== "agent" && !this.ledger.openRequestOf(target.id)) continue;
        throw error;
      }
      const owner = this.ledger.getSession(this.ledger.everOwnerOf(target.id) ?? target.id);
      const request = this.ledger.latestRequestFor(target.id);
      if (owner && owner.id !== target.id && owner.closedAt === null && request) {
        const others = report.stopped.filter((handle) => handle !== agent);
        // Người dừng có chủ ý: tin này không gợi ý chủ tiếp tục agent đó, chỉ nói phần đã làm nằm ở đâu.
        const body = report.stopped.includes(agent)
          ? [
              `The user stopped ${agent} from the command line${input.reason ? `, giving this reason: ${input.reason}` : "."}`,
              others.length > 0 ? `Stopped with it, because ${agent} had started them: ${others.join(", ")}.` : "",
              report.ref ? `What ${agent} had done is kept as ${report.ref}; read it with read_evidence. No result message will arrive for it.` : "No result message will arrive for it.",
              `Continue or replace ${agent} only if the user asks for that.`,
            ]
              .filter(Boolean)
              .join("\n")
          : `The user tried to stop ${agent} from the command line; it is still running, and the user has been told.\n${stopFailures(report).join("\n")}`;
        this.ledger.insertNotice({ kind: "operator", sessionId: target.id, ownerId: owner.id, requestId: request.id, body });
        this.touch(owner.id);
      }
      done.push({ agent, owner: owner && owner.id !== target.id ? owner.handle : null, report });
    }
    return done;
  }

  /** Một phiên còn mở, theo tên người gõ ở dòng lệnh. */
  private requireNamed(handle: string, operation: string): SessionRow {
    const session = this.ledger.findSessionByHandle(handle);
    if (!session || session.closedAt !== null) {
      throw new TroperoError({
        category: "target_not_found",
        operation,
        message: session ? `${handle} has ended.` : `No session is called "${handle}".`,
        nextAction: 'Run "tropero status" to see the sessions.',
      });
    }
    return session;
  }

  /**
   * Hàng chờ của người (D39): mọi câu hỏi và cảnh báo đang mở, và các cây gần chạm hoặc đã chạm trần token.
   * Mục cần người (`needsYou`) đứng trước, cũ trước; mục còn nằm ở chủ của agent đứng sau.
   */
  inbox(): InboxItem[] {
    const items: InboxItem[] = [];
    for (const tree of this.ledger.flaggedTrees()) {
      const root = this.ledger.getSession(tree.id);
      // Phiên gốc đã đóng thì không còn ai để giao thêm: trần của cây đó không còn là việc phải quyết.
      if (root && root.closedAt === null) items.push(this.budgetItem(root, tree));
    }
    for (const root of this.ledger.renewAdvised()) items.push(this.renewItem(root));
    for (const item of this.ledger.openLadder()) items.push(this.ladderItem(item));
    return items.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || a.since - b.since);
  }

  // --- Trần token của cây (D35) ---

  /** Mức dùng và trần của cây chứa `handle`. */
  budgetOfTree(handle: string): { root: string; budget: TreeBudget } {
    const root = this.requireRoot(handle, "orchestrator.budgetOfTree");
    return { root: root.handle ?? root.id, budget: this.budgetView(this.ledger.getTree(root.id)) };
  }

  /**
   * Người cho cây chứa `session` thêm token. Cây đang bị dừng mà trần mới cao hơn mức đã dùng thì giao được tiếp;
   * các agent đã bị dừng không tự chạy lại: phiên gốc quyết tiếp tục agent nào bằng `resume_agent`.
   */
  addBudget(input: { session: string; tokens: number }): { root: string; budget: TreeBudget } {
    const operation = "orchestrator.addBudget";
    if (!Number.isSafeInteger(input.tokens) || input.tokens <= 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "The number of tokens to add must be a whole number above 0.", nextAction: 'For example: tropero budget lead-1 --add 5000000' });
    }
    const root = this.requireRoot(input.session, operation);
    const handle = root.handle ?? root.id;
    if (this.limits.treeMaxTokens <= 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Trees have no token limit (limits.treeMaxTokens is 0), so there is nothing to add to.", nextAction: 'Set one with "tropero config set limits.treeMaxTokens <tokens>" and restart the daemon.' });
    }
    const before = this.budgetView(this.ledger.getTree(root.id));
    this.ledger.addTreeTokens(root.id, input.tokens);
    const budget = this.budgetView(this.syncTree(root.id, { quiet: true }));
    // Phiên gốc chỉ biết tới trần khi đã được báo gần chạm hoặc đã bị từ chối: chưa từng thì việc nới không liên quan tới nó.
    if (root.closedAt === null && before.state !== "open") {
      this.tellRoot(root, budgetRaisedMessage({ added: formatTokens(input.tokens), spent: spent(budget), was: before.state, now: budget.state }));
    }
    return { root: handle, budget };
  }

  private budgetView(tree: TreeRow): TreeBudget {
    const limit = this.limits.treeMaxTokens > 0 ? this.limits.treeMaxTokens + tree.tokensAdded : null;
    return { limit, added: tree.tokensAdded, used: tree.tokens, state: limit === null ? "open" : tree.stoppedAt !== null ? "stopped" : tree.warnedAt !== null ? "warned" : "open" };
  }

  /**
   * Đưa các mốc của một cây về đúng với mức dùng và trần hiện tại, và báo khi một mốc đổi. Gọi sau mỗi lần cộng usage,
   * sau khi người nới trần, và ở mỗi vòng quét cho cây đang mang mốc (trần trong cấu hình có thể đã đổi qua một lần khởi động lại).
   * `quiet`: người gọi tự báo cho phiên gốc.
   */
  private syncTree(treeId: SessionId, options: { quiet?: boolean } = {}): TreeRow {
    const tree = this.ledger.getTree(treeId);
    const cap = this.limits.treeMaxTokens;
    const allowed = cap + tree.tokensAdded;
    const over = cap > 0 && tree.tokens >= allowed;
    const near = cap > 0 && tree.tokens >= allowed * this.limits.budgetWarnRatio;
    if (over === (tree.stoppedAt !== null) && near === (tree.warnedAt !== null)) return tree;

    const root = this.ledger.getSession(treeId);
    const live = root !== null && root.closedAt === null ? root : null;
    if (over && tree.stoppedAt === null) {
      // Cây nhảy thẳng qua ngưỡng cảnh báo thì mốc `warned` vẫn được ghi: nới trần xong không báo "gần chạm" cho một cây vừa được nới.
      this.ledger.transaction(() => {
        this.ledger.markTree(treeId, "warned");
        this.ledger.markTree(treeId, "stopped");
      });
      // Việc dừng agent chạm host nên thuộc về vòng xử lý: `holdTrees` ở vòng đầy đủ kế tiếp.
      this.schedule(this.debounceMs, true);
    } else if (!over && tree.stoppedAt !== null) {
      this.ledger.unmarkTree(treeId, "stopped");
      if (!near) this.ledger.unmarkTree(treeId, "warned");
      const now = this.ledger.getTree(treeId);
      if (live && !options.quiet) this.tellRoot(live, budgetRaisedMessage({ added: null, spent: spent(this.budgetView(now)), was: "stopped", now: "open" }));
      return now;
    } else if (near && tree.warnedAt === null) {
      this.ledger.markTree(treeId, "warned");
      if (live) this.tellRoot(live, budgetWarningMessage({ root: live.handle ?? live.id, spent: spent(this.budgetView(this.ledger.getTree(treeId))) }));
    } else if (!near && tree.warnedAt !== null) {
      this.ledger.unmarkTree(treeId, "warned");
      return this.ledger.getTree(treeId);
    }
    const now = this.ledger.getTree(treeId);
    if (live) this.options.onNeedsHuman?.(this.budgetItem(live, now));
    return now;
  }

  /**
   * Giữ các cây đã chạm trần ở trạng thái dừng: mọi agent còn mở trong cây bị dừng với mã `tree_budget_exceeded`.
   * Chạy ở mỗi vòng đầy đủ chứ không chỉ lúc chạm trần: tiến trình chết giữa chừng, một agent không dừng được trên host,
   * hay một agent được tạo xong đúng lúc cây dừng, đều được xử lý ở vòng sau.
   */
  private async holdTrees(): Promise<void> {
    for (const flagged of this.ledger.flaggedTrees()) {
      const tree = this.syncTree(flagged.id);
      if (tree.stoppedAt === null) continue;
      const detail = `Stopped by tropero: ${this.ledger.getSession(tree.id)?.handle ?? tree.id} and its agents have used ${spent(this.budgetView(tree))}.`;
      for (const child of this.ledger.childrenOf(tree.id)) {
        if (!this.ledger.openRequestOf(child)) continue;
        // Người dùng vừa nới trần trong lúc agent trước đang được dừng: các agent còn lại chạy tiếp.
        if (this.ledger.getTree(tree.id).stoppedAt === null) break;
        await this.guarded(async () => {
          const report = await this.stopTree(child, { status: "canceled", reason: "tree_budget_exceeded", detail, inline: false, whole: true });
          if (report.stopped.length > 0) this.ledger.countTree(tree.id, "budgetStops", report.stopped.length);
        });
      }
    }
  }

  /** Cây đã chạm trần thì không ai trong cây khởi động hay tiếp tục được agent nào. */
  private requireOpenTree(caller: SessionRow, operation: string): void {
    if (this.limits.treeMaxTokens <= 0) return;
    const tree = this.ledger.getTree(caller.treeId);
    if (tree.stoppedAt === null) return;
    const root = this.ledger.getSession(caller.treeId)?.handle ?? caller.treeId;
    throw new TroperoError({
      category: "agent_busy",
      operation,
      message: `${root} and its agents have used ${spent(this.budgetView(tree))}, so no agent can be started or continued.`,
      nextAction:
        caller.role === "agent"
          ? "tropero is stopping every agent in this tree, you included. End your turn."
          : `Only the user can raise the limit, with "tropero budget ${root} --add <tokens>". Tell the user what is left to do.`,
    });
  }

  /** Một tin của tropero gửi thẳng cho phiên gốc, ngoài tin gom kết quả. Vòng xử lý kế tiếp gửi nó đi. */
  private tellRoot(root: SessionRow, body: string): void {
    this.ledger.enqueueMessage({ recipientId: root.id, kind: BUDGET_KIND, body, behavior: "queue", refId: null });
    this.touch(root.id);
  }

  /**
   * Lời khuyên đổi phiên vì context lớn là trạng thái suy ra (D50): có khi context của phiên gốc
   * từ `retireContextTokens` trở lên, mất khi nó tụt xuống dưới hoặc khi phiên đã được đổi.
   * Lý do nặng hơn (`failing`, `gone`) do `mendRoot` đặt và không bị lý do này đè lên.
   */
  private adviseRenew(root: SessionRow, contextTokens: number): void {
    if (root.renewReason !== null && root.renewReason !== "large") return;
    const large = contextTokens >= this.limits.retireContextTokens;
    if (large !== (root.renewReason === "large")) this.adviseRoot(root.id, large ? "large" : null);
  }

  /** Đặt hoặc gỡ lời khuyên đổi phiên; người chỉ được báo lúc một lý do mới xuất hiện. */
  private adviseRoot(id: SessionId, reason: RenewReason | null): void {
    if (this.ledger.adviseRenew(id, reason) && reason) this.options.onNeedsHuman?.(this.renewItem(this.ledger.getSession(id) as SessionRow));
  }

  /**
   * Xét một phiên gốc mang cờ, hoặc đã bị báo là mất khỏi host (D40, D51).
   * Lượt bị host cắt: mỗi tin của tropero đã vào lượt đó được xếp gửi lại, một lần trong đời tin.
   * Lượt bị cắt là lượt đọc một bản gửi lại, hoặc phiên host không còn: người được khuyên đổi phiên.
   * Cờ luôn được gỡ ở đây; lý do của lời khuyên là thứ ở lại.
   */
  private async mendRoot(id: SessionId): Promise<void> {
    const root = this.ledger.getSession(id);
    if (!root || root.closedAt !== null) return;
    const live = await this.host.getSession(root.hostSessionId);
    if (!live) {
      this.ledger.clearAttention(root.id);
      this.cutTurns.delete(root.id);
      return this.adviseRoot(root.id, "gone");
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
    let cut = known ? (await this.host.readTranscript(root.hostSessionId, { limit: this.transcriptLimit })).filter((entry) => entry.turnId === known) : [];
    // Không chỉ ra được lượt bị cắt: lượt cuối là nó, trừ khi phiên đang chạy một lượt mới hơn.
    if (cut.length === 0 && !isRunning(live.status)) cut = await this.host.readLastTurn(root.hostSessionId);
    // Rồi tới hộp thư đi: tin chưa vào lượt nào thì nó tự gửi lại, cùng id. Chỉ tin nó coi là giao xong mới thuộc về bước này.
    this.mending = root.id;
    await this.outbox.flush(root.id).finally(() => (this.mending = null));
    const ids = new Set(cut.filter((entry) => entry.role === "user").flatMap((entry) => [...entry.text.matchAll(MESSAGE_MARKS)].map((match) => match[1] as MessageId)));
    const read = [...ids].flatMap((messageId) => this.ledger.getMessage(messageId) ?? []).filter((message) => message.recipientId === root.id && message.state === "confirmed");
    this.ledger.transaction(() => {
      for (const message of read) {
        // Bản gửi lại, tin đã bị dọn thân, hoặc tin đã được gửi lại một lần: không gửi nữa.
        if (message.kind === REDELIVERY_KIND || message.body === "" || this.ledger.messagesByRef(message.id).some((other) => other.kind === REDELIVERY_KIND)) continue;
        this.ledger.enqueueMessage({ recipientId: root.id, kind: REDELIVERY_KIND, body: redeliveryMessage({ error: root.attentionNote, body: message.body }), behavior: "queue", refId: message.id });
        this.counters.redeliveries++;
      }
      this.ledger.clearAttention(root.id);
    });
    if (read.some((message) => message.kind === REDELIVERY_KIND)) this.adviseRoot(root.id, "failing");
  }

  /**
   * Lý do hộp thư đi phải giữ tin của một phiên, hoặc `null`.
   * - Đang đổi phiên host: tin gửi lúc này tới phiên sắp bị dừng.
   * - Lead có lượt vừa bị host cắt mà `mendRoot` chưa đọc: tin gửi lúc này mở ra lượt mới, và không còn chỉ ra được
   *   lượt bị cắt để giao lại thứ Lead đang đọc dở.
   */
  private mailHeld(recipient: SessionRow): string | null {
    if (this.renewing.has(recipient.id)) return "recipient is moving to a new host session";
    const cut = recipient.role === "lead" && (recipient.attention === "turn_lost" || recipient.attention === "turn_failed");
    return cut && this.mending !== recipient.id ? "the turn of the recipient was cut short and has not been looked at yet" : null;
  }

  private renewItem(root: SessionRow): InboxItem {
    const handle = root.handle ?? root.id;
    const since = root.renewAdvisedAt ?? this.clock.now();
    const why = root.renewReason ?? "large";
    const words = {
      large: {
        what: `The session of ${handle} has grown very large`,
        text: `${handle} holds ${formatTokens(this.limits.retireContextTokens)} tokens of context or more. A session this large tends to lose track of what it was told early on, and every turn of it costs more.`,
        done: `Nothing, and ${handle} was not told: tropero never replaces a Lead's session on its own. ${handle} and its agents keep working.`,
      },
      failing: {
        what: `The turns of ${handle} keep failing on the agent host`,
        text: `The agent host cut short a turn in which ${handle} was reading a message from tropero, and then the turn in which it read that message again. ${handle} may not have acted on it.`,
        done: `Delivered the message a second time, and will not deliver it a third. The agents of ${handle} keep working and their results are kept. This item goes away once ${handle} completes a turn.`,
      },
      gone: {
        what: `The session of ${handle} is gone from the agent host`,
        text: `tropero can no longer find the session of ${handle} on the agent host, so nothing can be delivered to it.`,
        done: `tropero can deliver nothing to it. The agents of ${handle} keep working and their results are kept; a fresh session starts from them.`,
      },
    }[why];
    return {
      kind: "renew",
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
    };
  }

  private budgetItem(root: SessionRow, tree: TreeRow): InboxItem {
    const handle = root.handle ?? root.id;
    const stopped = tree.stoppedAt !== null;
    const since = tree.stoppedAt ?? tree.warnedAt ?? this.clock.now();
    return {
      kind: "budget",
      subject: stopped ? "stopped" : "warned",
      session: handle,
      tree: handle,
      owner: null,
      title: "",
      what: stopped ? `The tree of ${handle} has reached its token limit` : `The tree of ${handle} is close to its token limit`,
      text: `${handle} and its agents have used ${spent(this.budgetView(tree))}.`,
      done: stopped
        ? `tropero stops every agent in the tree. ${handle} itself keeps running, but cannot start or continue agents until you raise the limit.`
        : `Told ${handle}. Nothing is stopped yet; at the limit every agent in the tree is stopped.`,
      next: [`tropero budget ${handle} --add <tokens>`, `tropero stats ${handle}`],
      since,
      waitingMs: this.clock.now() - since,
      needsYou: true,
    };
  }

  /** Phiên gốc của cây chứa phiên mang tên `handle`. */
  private requireRoot(handle: string, operation: string): SessionRow {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    return root;
  }

  private async deliverAnswer(
    question: NoticeRow,
    target: SessionRow,
    input: { ownerHandle: string; answer: string; by: Actor; lane?: string[] | null },
    operation: string,
  ): Promise<void> {
    const request = this.ledger.getRequest(question.requestId);
    const body = answerMessage({
      ownerHandle: input.ownerHandle,
      question: question.body,
      answer: input.answer,
      ticket: request?.reportMode === "tool" ? request.ticket : null,
      byUser: input.by === "human",
      lane: input.lane ?? null,
    });
    // Đánh dấu đã trả lời và xếp tin trong một giao dịch: trả lời hai lần thì lần sau không tìm thấy câu hỏi mở.
    const message = this.ledger.transaction(() => {
      if (!this.ledger.answerQuestion(question.id, input.answer, input.by)) {
        throw new TroperoError({
          category: "invalid_request",
          operation,
          message: `${target.handle ?? target.id}'s question has already been answered or withdrawn.`,
          nextAction: "Nothing more to do: do not answer it again.",
        });
      }
      this.ledger.clearReport(question.requestId);
      if (input.lane) this.ledger.setLane(question.requestId, input.lane);
      const owner = this.ledger.getSession(question.ownerId);
      if (input.by === "human" && owner && owner.closedAt === null) {
        this.ledger.insertNotice({
          kind: "answered",
          sessionId: target.id,
          ownerId: owner.id,
          requestId: question.requestId,
          // Câu trả lời đứng trước và câu hỏi được trích từng dòng: câu hỏi không giả được thành lời của người.
          body: `The user's answer:\n${input.answer.trim()}\n\nThe question it answers, as ${target.handle ?? "the agent"} wrote it:\n${question.body.trim().split("\n").map((line) => `> ${line}`).join("\n")}`,
        });
      }
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "answer", body, behavior: "queue", refId: question.requestId });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    this.touch(question.ownerId);
  }

  /** Gửi chỉ dẫn thêm cho agent đang làm việc mà không huỷ lượt của nó. */
  async steer(callerId: SessionId, input: { agent: string; message: string; by?: Actor }): Promise<{ handle: string }> {
    const operation = "orchestrator.steer";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const message = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const body = steerMessage({ ownerHandle: caller.handle ?? "your owner", text: input.message, ticket: request.reportMode === "tool" ? request.ticket : null, byUser: input.by === "human" });
      if (this.ledger.openQuestion(target.id)) {
        throw new TroperoError({
          category: "invalid_request",
          operation,
          message: `${input.agent} is paused, waiting for your answer to its question.`,
          nextAction: "Answer it with reply_agent; put the guidance in the answer.",
        });
      }
      // Báo cáo gửi trước chỉ dẫn này không còn tính: agent phải báo cáo lại sau khi áp chỉ dẫn.
      this.ledger.clearReport(request.id);
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "steer", body, behavior: "steer", refId: request.id });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    return { handle: input.agent };
  }

  /**
   * Thay nhiệm vụ đang chạy của một agent. Yêu cầu vẫn là một, nên chỉ có một kết quả. Tiêu chí, ràng buộc và làn của
   * nhiệm vụ cũ bị thay trọn; các agent mà nó đã giao cho nhiệm vụ cũ bị dừng.
   */
  async interrupt(
    callerId: SessionId,
    input: TermsInput & { agent: string; title?: string; task: string; files?: string[]; by?: Actor },
  ): Promise<{ handle: string; title: string; stopped: string[] }> {
    const operation = "orchestrator.interrupt";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const attached = this.attach(caller, input.files ?? [], operation, this.requireOpenTask(target, operation).reportMode === "tool");
    const own = this.ledger.openRequestOf(caller.id);
    const intent = await this.intentFor(caller, own);
    // Mọi thứ có thể từ chối lời gọi được kiểm trước khi đụng tới agent con của nó: một lời gọi sai không được làm mất việc đang chạy.
    this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation);
    const { stopped, left } = await this.exclusive(() => this.stopOrphans(target, "was given a different task"));
    if (left.length > 0) {
      throw new TroperoError({
        category: "host_unavailable",
        operation,
        message: `${input.agent} was not given the new task: the agents it had started for the old one could not be stopped (${left.join(", ")}).`,
        nextAction: "Try interrupt_agent again in a moment.",
      });
    }
    // Từ đây không còn `await`: việc giữ làn và việc ghi nhiệm vụ mới không bị lần giao nào khác chen vào giữa.
    const writes = this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation);
    const { message, title } = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const title = input.title ?? request.title ?? "New task";
      // Ticket mới cho nhiệm vụ mới: báo cáo của nhiệm vụ cũ tới muộn sẽ mang ticket cũ và bị từ chối.
      const ticket = request.reportMode === "tool" ? newTicket() : null;
      const terms: Brief = { acceptance: input.acceptance, constraints: this.limitsFor(own, [...(request.brief?.constraints.includes(READ_ONLY_LIMIT) ? [READ_ONLY_LIMIT] : []), ...(input.constraints ?? [])]), writes };
      const body = interruptBrief({
        ownerHandle: caller.handle ?? "your owner",
        title,
        task: input.task,
        ticket,
        attachments: attached.text,
        ...terms,
        // Lời của người chỉ in lại khi nó đã đổi; không đổi thì agent vẫn giữ bản cũ.
        intent: intent && intent.id !== request.intentId ? this.viewOfIntent(intent) : null,
        delegates: ticket ? this.delegatesOf(this.identityOf(target)) : [],
        stopped,
        byUser: input.by === "human",
      });
      // Câu hỏi và cảnh báo của nhiệm vụ cũ không còn nghĩa: huỷ, để câu trả lời tới muộn bị từ chối rõ ràng.
      this.ledger.cancelQuestions(target.id);
      this.ledger.closeAlerts(target.id);
      this.ledger.retaskRequest(request.id, { title, body: input.task, ticket, brief: terms, intentId: intent?.id ?? request.intentId });
      this.ledger.setAttachments(request.id, attached.items);
      this.ledger.setHandoff(request.id, []);
      return { message: this.ledger.enqueueMessage({ recipientId: target.id, kind: "interrupt", body, behavior: "interrupt", refId: request.id }), title };
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    return { handle: input.agent, title, stopped };
  }

  /**
   * Dừng hẳn một agent cùng mọi agent nó đã tạo, con trước cha sau. Agent nào không dừng được trên host
   * thì giữ nguyên trong sổ cái, và các agent phía trên nó cũng được giữ lại: không tạo ra agent mồ côi.
   */
  stopAgent(callerId: SessionId, input: { agent: string; reason?: string; by?: Actor }): Promise<StopReport> {
    const operation = "orchestrator.stopAgent";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const who = input.by === "human" ? `the user, in place of ${caller.handle ?? "its owner"}` : (caller.handle ?? "its owner");
    return this.stopOpenTask(target, `Stopped by ${who}${input.reason ? `: ${input.reason}` : "."}`, operation);
  }

  /** Dừng một agent đang có nhiệm vụ mở, cùng cây con của nó. `detail` nói ai dừng và vì sao; nó đi vào kết quả `canceled` của agent. */
  private stopOpenTask(target: SessionRow, detail: string, operation: string): Promise<StopReport> {
    this.requireOpenTask(target, operation);
    // Chạy nối đuôi với vòng xử lý nền, để việc ghi kết quả không chen vào giữa lúc đang dừng.
    return this.exclusive(async () => {
      // Trong lúc chờ tới lượt, vòng xử lý nền có thể đã ghi kết quả: khi đó agent đã xong, không còn gì để dừng.
      this.requireOpenTask(target, operation);
      // Ghi ý định trước khi chạm vào host: tiến trình chết giữa chừng thì lần khởi động sau dừng nốt (`recoverStops`).
      const intent = this.ledger.beginOperation(STOP_AGENT, { rootId: target.id, generation: target.generation, detail });
      const report = await this.stopTree(target.id, { status: "canceled", reason: "stopped", detail, inline: true });
      this.ledger.settleOperation(intent.id, "committed", report.failed.length > 0 ? "partial" : "stopped");
      return report;
    });
  }

  /**
   * Dừng `rootId` và mọi hậu duệ còn mở, con trước cha sau. Chạy lại nhiều lần là vô hại: phiên đã đóng thì bỏ qua.
   * `end` là cách nhiệm vụ của `rootId` kết thúc. Hậu duệ luôn kết thúc là "bị dừng theo chủ", không gửi tin cho ai:
   * chủ của chúng cũng vừa bị dừng. Những gì chúng đã làm được gắn vào kết quả của chủ dưới dạng tham chiếu.
   */
  private async stopTree(rootId: SessionId, end: SystemEnd): Promise<StopReport> {
    const report: StopReport = { stopped: [], failed: [], kept: [], lastMessage: "", ref: null };
    const unstoppable = new Set<SessionId>();
    for (const id of this.subtree(rootId)) {
      const row = this.ledger.getSession(id);
      if (!row || row.closedAt !== null) continue;
      const handle = row.handle ?? row.id;
      if (this.ledger.childrenOf(id).some((child) => unstoppable.has(child))) {
        unstoppable.add(id);
        report.kept.push(handle);
        continue;
      }
      let lastMessage = "";
      let contextTokens: number | null = this.contextOf(id);
      try {
        // Provider chỉ báo tổng phiên: đọc lần cuối trước khi phiên biến mất.
        const open = this.ledger.openRequestOf(id);
        const live = open ? await this.host.getSession(row.hostSessionId) : null;
        if (open && live) this.meter(row, live, open.id);
        contextTokens = this.contextOf(id, live);
        lastMessage = finalMessage(await this.host.readLastTurn(row.hostSessionId).catch(() => []));
        // Đặt `idle` trước, để bộ theo dõi không hiểu việc dừng phiên thành mất lượt.
        this.ledger.setTurnState(id, "idle");
        await this.host.terminate(row.hostSessionId);
      } catch (error) {
        if (!(isTroperoError(error) && error.category === "target_not_found")) {
          unstoppable.add(id);
          report.failed.push({ handle, reason: error instanceof Error ? error.message : String(error) });
          continue;
        }
      }
      const owner = this.ledger.getSession(this.ledger.ownerOf(id) ?? id);
      const how: SystemEnd =
        id === rootId ? end : end.whole ? { ...end, inline: true } : { status: "canceled", reason: "owner_ended", detail: `Stopped together with its owner ${owner?.handle ?? "(unknown)"}.`, inline: true };
      this.ledger.transaction(() => {
        const request = this.ledger.openRequestOf(id);
        // Agent đã kịp báo cáo trước khi bị dừng thì giữ báo cáo đó, vẫn với trạng thái của lần dừng.
        const result = request ? this.endBySystem(request, request.report?.body ?? lastMessage, how, request.report ? { criteria: request.report.criteria, gaps: request.report.gaps } : null, contextTokens) : null;
        if (id === rootId && result) report.ref = this.refOf(result);
        this.ledger.closeSession(id);
        this.ledger.closeOwnership(id);
      });
      this.forget(id);
      report.stopped.push(handle);
      if (id === rootId) report.lastMessage = lastMessage;
    }
    return report;
  }

  /**
   * Ghi một kết quả do hệ thống tạo, và gắn vào nó mọi kết quả của các agent mà agent này đã giao trong nhiệm vụ đó:
   * agent không tự báo cáo được nên không tự chuyển chúng lên, mà chủ của nó vẫn cần đọc được những gì đã làm.
   */
  private endBySystem(request: RequestRow, body: string, end: SystemEnd, claims: Claims | null = null, contextTokens: number | null = null): ResultRow | null {
    return this.ledger.transaction(() => {
      const result = this.ledger.recordResult({ requestId: request.id, status: end.status, body, detail: end.detail, reason: end.reason, inline: end.inline, claims, contextTokens });
      if (!result) return null;
      const left = this.ledger.resultsOwnedBy(request.targetId, request.taskAt).map((entry) => entry.id);
      if (left.length > 0) this.ledger.setHandoff(request.id, [...new Set([...this.ledger.handoffOf(request.id), ...left])]);
      return result;
    });
  }

  /**
   * Dừng các agent mà `owner` đã giao và còn mở, vì `owner` không còn dùng tới kết quả của chúng nữa.
   * `left`: các agent không dừng được trên host; người gọi không được coi việc của `owner` là đã khép khi còn agent như vậy.
   * Ví dụ `why`: `ended without a report`.
   */
  private async stopOrphans(owner: SessionRow, why: string): Promise<{ stopped: string[]; left: string[] }> {
    const stopped: string[] = [];
    const left: string[] = [];
    for (const child of this.ledger.childrenOf(owner.id)) {
      if (!this.ledger.openRequestOf(child)) continue;
      const report = await this.stopTree(child, { status: "canceled", reason: "owner_ended", detail: `Stopped because its owner ${owner.handle ?? owner.id} ${why}.`, inline: true });
      stopped.push(...report.stopped);
      left.push(...report.failed.map((failure) => failure.handle), ...report.kept);
    }
    this.counters.orphansStopped += stopped.length;
    return { stopped, left };
  }

  /**
   * Làm nốt các lệnh dừng mà tiến trình trước chết giữa chừng. Chạy trước mọi bước khác của vòng xử lý,
   * để một agent đã bị dừng trên host không bị hiểu thành "mất" và sinh ra một tin thất bại giả.
   * Chủ chưa từng nhận câu trả lời của lời gọi dừng, nên kết quả `canceled` lần này đi bằng tin.
   */
  private async recoverStops(): Promise<void> {
    for (const intent of this.ledger.openOperations()) {
      if (intent.kind !== STOP_AGENT) continue;
      await this.guarded(async () => {
        const { rootId, generation, detail } = intent.payload as { rootId: SessionId; generation?: number; detail: string };
        // Agent đã được tiếp tục sau lệnh dừng này (thế hệ mới): lệnh cũ không còn nói về nó nữa.
        if (generation !== undefined && this.ledger.getSession(rootId)?.generation !== generation) {
          return this.ledger.settleOperation(intent.id, "committed", "superseded");
        }
        const report = await this.stopTree(rootId, { status: "canceled", reason: "stopped", detail: `${detail} (completed after tropero restarted)`, inline: false });
        this.counters.recoveredStops++;
        const expired = this.clock.now() - intent.createdAt > STOP_RECOVERY_WINDOW_MS;
        if (report.failed.length === 0 || expired) this.ledger.settleOperation(intent.id, "committed", report.failed.length === 0 ? "recovered" : "partial");
      });
    }
  }

  /**
   * Tiếp tục một agent đã xong trong đúng phiên cũ của nó, với một nhiệm vụ mới. Chỉ chủ đã giao việc đó,
   * và chỉ khi agent kết thúc sạch: tự báo cáo, hoặc bị chính chủ dừng. Mỗi lần tiếp tục là một lần giao mới:
   * yêu cầu mới, ticket mới, tiêu chí mới, thế hệ của phiên tăng một.
   */
  async resume(
    callerId: SessionId,
    input: TermsInput & { ref: string; title?: string; task: string; files?: string[] },
  ): Promise<{ handle: string; title: string; generation: number }> {
    const operation = "orchestrator.resume";
    const caller = this.requireCaller(callerId, operation);
    const { result, ref } = this.resolveResult(caller.id, input.ref, operation);
    const previous = this.ledger.getRequest(result.requestId) as RequestRow;
    const target = this.ledger.getSession(result.sessionId) as SessionRow;
    const handle = target.handle ?? target.id;
    const fresh = 'Delegate a new agent and pass the ref in "files" so it can read what was done.';
    if (previous.ownerId !== caller.id) {
      // Đọc được một kết quả (ví dụ được đính kèm) chưa phải là sở hữu agent đã viết ra nó.
      throw new TroperoError({
        category: "not_authorized",
        operation,
        message: `${ref} is not a result of one of your own agents, so you cannot continue that agent.`,
        nextAction: 'You can still hand the result to a new agent: pass the ref in "files" of delegate_agent.',
      });
    }
    if (!endedCleanly(result)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} did not end by its own report (status "${result.status}"${result.reason ? `, cause ${result.reason}` : ""}), so its session cannot be continued.`,
        nextAction: fresh,
      });
    }
    if (target.closedAt === null) {
      const working = this.ledger.openRequestOf(target.id) !== null;
      throw new TroperoError({
        category: "agent_busy",
        operation,
        message: working ? `${handle} is already working again.` : `${handle}'s previous result is still being delivered.`,
        nextAction: working ? "Use steer_agent or interrupt_agent to change what it is doing." : "Try again in a moment.",
      });
    }
    // Các cổng bên dưới xét đúng kết quả mới nhất: một ref cũ không được dùng để vòng qua lần dừng vì trần hay ngưỡng context.
    const latest = this.ledger.latestRequestFor(target.id);
    const newest = latest && latest.id !== result.requestId ? this.ledger.resultForRequest(latest.id) : null;
    if (newest) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${ref} is not the latest result of ${handle}: it has worked on "${latest?.title ?? ""}" since.`,
        nextAction: `Continue it from its latest result, ${this.refOf(newest)}, or delegate a new agent and pass a ref in "files".`,
      });
    }
    if (target.generation > this.limits.maxResumes) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} has already been continued ${plural(target.generation - 1, "time", "times")}, which is the limit.`,
        nextAction: fresh,
      });
    }
    if (result.contextTokens !== null && result.contextTokens >= this.limits.retireContextTokens) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} ended with about ${Math.round(result.contextTokens / 1000)}k tokens of context, which is too large to continue well.`,
        nextAction: fresh,
      });
    }
    const own = this.requireDelegator(caller, operation);

    // Cấu hình MCP của phiên đã cố định từ lúc tạo: cách báo cáo đi theo lần giao trước.
    const ticket = previous.reportMode === "tool" ? newTicket() : null;
    const attached = this.attach(caller, input.files ?? [], operation, ticket !== null);
    const title = input.title ?? previous.title ?? "Follow-up";
    const intent = await this.intentFor(caller, own);
    // Từ đây không còn `await`: việc kiểm sức chứa, giữ làn và ghi nhiệm vụ mới không bị lần giao nào khác chen vào giữa.
    this.requireSettledHost(caller, operation);
    this.requireCapacity(caller, own, operation);
    const terms: Brief = {
      acceptance: input.acceptance,
      constraints: this.limitsFor(own, [...(previous.brief?.constraints.includes(READ_ONLY_LIMIT) ? [READ_ONLY_LIMIT] : []), ...(input.constraints ?? [])]),
      writes: this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation),
    };
    const body = resumeBrief({
      ownerHandle: caller.handle ?? "your owner",
      title,
      task: input.task,
      previous: ref,
      ticket,
      attachments: attached.text,
      ...terms,
      intent: intent && intent.id !== previous.intentId ? this.viewOfIntent(intent) : null,
      delegates: ticket ? this.delegatesOf({ ...this.identityOf(target), depth: this.depthOf(caller.id) + 1 }) : [],
    });
    const message = this.ledger.transaction(() => {
      if (!this.ledger.reopenSession(target.id)) {
        throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already working again.`, nextAction: "Use steer_agent or interrupt_agent to change what it is doing." });
      }
      const request = this.ledger.insertRequest({
        kind: "task",
        ownerId: caller.id,
        targetId: target.id,
        title,
        body: input.task,
        reportMode: ticket ? "tool" : "message",
        ticket,
        brief: terms,
        intentId: intent?.id ?? null,
      });
      this.ledger.setAttachments(request.id, attached.items);
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "resume", body, behavior: "queue", refId: request.id });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    return { handle, title, generation: this.ledger.getSession(target.id)?.generation ?? target.generation + 1 };
  }

  /** Trạng thái hiện tại của một agent, kể cả agent đã xong. */
  async inspect(callerId: SessionId, handle: string): Promise<string> {
    const operation = "orchestrator.inspect";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, handle, operation, { closed: true });
    const request = this.ledger.latestRequestFor(target.id);
    const lines = [`${handle} (${target.definition ?? "agent"} on ${target.provider})`, `Task: "${request?.title ?? ""}"`];
    // Xét theo yêu cầu mới nhất: agent được tiếp tục vẫn còn kết quả của các lần trước.
    const result = request ? this.ledger.resultForRequest(request.id) : null;
    if (target.closedAt !== null || result) {
      lines.push(
        result
          ? `State: finished with status "${result.status}"${result.detail ? ` (${result.detail})` : ""}; ${target.closedAt !== null ? "its session is closed" : "its result is about to be delivered"}. Result ref: ${this.refOf(result)}.`
          : "State: closed without a result.",
      );
      return lines.join("\n");
    }
    const question = this.ledger.openQuestion(target.id);
    const age = describeAge(this.clock.now() - (question?.createdAt ?? request?.createdAt ?? this.clock.now()));
    const agents = this.openAgents(target.id);
    lines.push(
      question
        ? `State: paused for ${age}, waiting for your answer. Answer with reply_agent.`
        : agents.length > 0
          ? `State: started ${age} ago; it has agents of its own working: ${agents.map((agent) => `${agent.handle} ("${agent.title}")`).join(", ")}.`
          : `State: working for ${age}.`,
    );
    if (question) lines.push(`Its question:\n${quoteAgentText(truncateMiddle(question.body, this.limits.entryMaxChars))}`);
    if (request?.brief?.writes) lines.push(`Lane: ${describeLane(request.brief.writes)}.`);
    if (request) lines.push(this.describeUsage(request, target));
    if (!this.host.isConnected()) {
      lines.push("The agent host is unreachable, so its live activity is unknown.");
      return lines.join("\n");
    }
    const live = await this.host.getSession(target.hostSessionId);
    if (!live) {
      lines.push("Its session is gone from the host; a failure report is about to be delivered.");
      return lines.join("\n");
    }
    lines.push(`Host status: ${live.status}${live.lastError ? ` (last error: ${live.lastError})` : ""}.`);
    const turn = await this.host.readLastTurn(target.hostSessionId);
    const tools = turn.filter((entry) => entry.role === "tool").map((entry) => entry.text);
    if (tools.length > 0) lines.push(`Tool calls this turn: ${tools.length}; latest: ${tools.slice(-5).join(", ")}.`);
    const latest = turn.findLast((entry) => entry.role === "assistant" && entry.text.trim() !== "");
    lines.push(latest ? `Its latest message:\n${quoteAgentText(truncateMiddle(latest.text.trim(), this.limits.entryMaxChars))}` : "It has not written a message this turn.");
    return lines.join("\n");
  }

  /** Các bước gần nhất của một agent, cũ trước. Mục dài bị cắt; quá dài thì bỏ bớt mục cũ. */
  async readAgentTranscript(callerId: SessionId, handle: string, limit: number): Promise<string> {
    const operation = "orchestrator.readTranscript";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, handle, operation, { closed: true });
    let entries: TranscriptEntry[];
    try {
      entries = await this.host.readTranscript(target.hostSessionId, { limit });
    } catch (error) {
      if (isTroperoError(error) && error.category === "target_not_found") {
        throw new TroperoError({
          category: "target_not_found",
          operation,
          message: `The transcript of ${handle} is no longer on the agent host.`,
          nextAction: "Its report, if it left one, is still readable: use inspect_agent to get the result ref, then read_evidence.",
        });
      }
      throw error;
    }
    // `user` trên host là tin gửi vào phiên của agent (lời giao, chỉ dẫn, câu trả lời), không phải lời của người.
    const label = (role: string) => (role === "user" ? "to the agent" : role === "assistant" ? "agent" : role);
    const lines = entries.map((entry) => (entry.role === "tool" ? `[tool] ${entry.text}` : `[${label(entry.role)}] ${quoteAgentText(truncateMiddle(entry.text.trim(), this.limits.entryMaxChars))}`));
    let size = 0;
    let from = lines.length;
    while (from > 0 && size + (lines[from - 1] as string).length <= this.limits.transcriptMaxChars) size += (lines[--from] as string).length + 2;
    const shown = lines.slice(from);
    const omitted = from > 0 ? ` ${from} older ${from === 1 ? "entry was" : "entries were"} left out to keep this short.` : "";
    const more = entries.length >= limit ? " Pass a larger limit to see further back." : "";
    return [`The last ${shown.length} ${shown.length === 1 ? "entry" : "entries"} of ${handle}, oldest first.${omitted}${more}`, ...shown].join("\n\n");
  }

  // --- Bề mặt tool ---

  toolsFor(caller: SessionId): ToolDefinition[] {
    const who = this.identify(caller);
    return who ? this.toolsOf(who, this.openAgents(caller).length > 0) : [];
  }

  async call(caller: SessionId, name: string, args: unknown): Promise<ToolResult> {
    let session: SessionRow | null = null;
    try {
      session = await this.awaitSession(caller);
      if (!this.toolsOf(this.identityOf(session), this.openAgents(session.id).length > 0).some((tool) => tool.name === name)) {
        throw new TroperoError({
          category: "not_authorized",
          operation: `tool.${name}`,
          message: `Tool "${name}" is not available to this session.`,
          nextAction: "Use only the tools listed for you.",
        });
      }
      return this.noteRepeat(session, name, args, await this.run(session, name, args));
    } catch (error) {
      if (!isTroperoError(error)) this.options.onError?.(error);
      const failure = { isError: true, text: describeError(error) };
      // Một lời gọi bị từ chối y hệt nhiều lần liên tiếp là kiểu lặp hay gặp nhất.
      return session ? this.noteRepeat(session, name, args, failure) : failure;
    }
  }

  private async run(session: SessionRow, name: string, args: unknown, by: Actor = "owner"): Promise<ToolResult> {
    {
      const input = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
      const text = (field: string) => requireText(input, name, field);
      const files = () => optionalList(input, name, "files", this.limits.maxAttachments);
      const terms = (): TermsInput => ({
        acceptance: requireList(input, name, "acceptance", ACCEPTANCE_MAX),
        constraints: optionalList(input, name, "constraints", CONSTRAINTS_MAX),
        writes: input.writes === undefined || input.writes === null ? null : optionalList(input, name, "writes", WRITES_MAX),
      });
      if (WORKER_TOOLS.has(name)) await this.confirmArrivals(session.id);
      switch (name) {
        case "delegate_agent": {
          const title = cleanTitle(text("title"));
          const chosen = { model: optionalText(input, "model"), thinking: optionalText(input, "thinking") };
          const delegation = await this.delegate(session.id, {
            agentType: text("agent_type"),
            title,
            task: text("task"),
            ...terms(),
            files: files(),
            ...(chosen.model !== undefined ? { model: chosen.model } : {}),
            ...(chosen.thinking !== undefined ? { thinking: chosen.thinking } : {}),
          });
          return { text: this.describeDelegation(delegation, title) };
        }
        case "list_agents":
          return { text: describeAgents(this.listAgents(session.id)) };
        case "reply_agent": {
          const { handle, writes } = await this.reply(session.id, { agent: text("agent"), answer: text("answer"), writes: optionalList(input, name, "writes", 20), by });
          const lane = writes ? ` Its lane is now ${describeLane(writes)}.` : "";
          return { text: `Answer sent. ${handle} continues its task; its result will arrive as a message when it finishes.${lane}` };
        }
        case "steer_agent": {
          const { handle } = await this.steer(session.id, { agent: text("agent"), message: text("message"), by });
          return {
            text: `Sent. ${handle} will read it at its next step and keep working on its task. Its result will arrive as a message, as before.`,
          };
        }
        case "interrupt_agent": {
          const title = optionalText(input, "title");
          const done = await this.interrupt(session.id, { agent: text("agent"), task: text("task"), ...terms(), files: files(), ...(title ? { title: cleanTitle(title) } : {}), by });
          const stopped = done.stopped.length > 0 ? ` The agents it had started for the old task were stopped: ${done.stopped.join(", ")}.` : "";
          return { text: `${done.handle} has been told to drop its previous task and work on "${done.title}". One result will arrive, for the new task.${stopped}` };
        }
        case "resume_agent": {
          const title = optionalText(input, "title");
          const done = await this.resume(session.id, { ref: text("ref"), task: text("task"), ...terms(), files: files(), ...(title ? { title: cleanTitle(title) } : {}) });
          return {
            text: `${done.handle} is back in its earlier session and is now working on "${done.title}". Its result will arrive as a message, as before.`,
          };
        }
        case "read_evidence":
          return { text: this.readEvidence(session.id, { ref: text("ref"), offset: optionalCount(input, name, "offset", 0, Number.MAX_SAFE_INTEGER), limit: parseLimit(input, name, 200, 200) }) };
        case "report_result": {
          const { title } = this.reportResult(session.id, {
            ticket: text("ticket"),
            status: parseOutcome(input, name),
            criteria: parseCriteria(input, name),
            gaps: text("gaps"),
            report: text("report"),
          });
          return {
            text: `Report recorded for "${title}". End your turn now: do not call any other tool. Your owner receives the report when your turn ends, and your session is then closed.`,
          };
        }
        case "attach_handoff": {
          const { refs } = this.attachHandoff(session.id, optionalList(input, name, "results", 10));
          return { text: refs.length === 0 ? "No results will travel with your report." : `These results will travel with your report: ${refs.join(", ")}.` };
        }
        case "stop_agent": {
          const agent = text("agent");
          const reason = optionalText(input, "reason");
          return describeStop(agent, await this.stopAgent(session.id, { agent, ...(reason ? { reason } : {}), by }), this.limits.entryMaxChars);
        }
        case "inspect_agent":
          return { text: await this.inspect(session.id, text("agent")) };
        case "read_agent_transcript":
          return { text: await this.readAgentTranscript(session.id, text("agent"), parseLimit(input, name, 30, 200)) };
        case "await_owner": {
          const { owner } = this.askOwner(session.id, text("question"));
          return {
            text:
              `Question recorded and sent to ${owner}. You will NOT receive the answer in this turn. ` +
              "End your turn now with one line saying you are waiting: do not call any other tool and do not continue the task. " +
              "The answer arrives as a new message, and you continue from there. When the task is finally done, finish with report_result.",
          };
        }
        case "notify_owner": {
          const { owner } = this.notifyOwner(session.id, text("message"));
          return { text: `Note sent to ${owner}. There will be no reply; keep working.` };
        }
        default:
          throw new TroperoError({ category: "invalid_request", operation: `tool.${name}`, message: `Unknown tool "${name}".`, nextAction: "Use only the tools listed for you." });
      }
    }
  }

  /**
   * Cùng một lời gọi, cùng một kết quả, nhiều lần liên tiếp: agent đang hỏi dồn một thứ sẽ không đổi. Nhắc nó ngay trong
   * kết quả của lời gọi, và nếu nó vẫn tiếp tục thì báo chủ. Kết quả có đổi (ví dụ agent con vừa xong) thì không tính là lặp.
   */
  private noteRepeat(session: SessionRow, name: string, args: unknown, result: ToolResult): ToolResult {
    // Tuổi (`45s`, `3m`) đổi theo từng lời gọi dù không có gì mới: bỏ khỏi phép so.
    const signature = `${name}\n${JSON.stringify(args ?? null)}\n${result.text.replaceAll(/\b\d+[smh]\b/g, "~")}`;
    const seen = this.repeats.get(session.id);
    const count = seen?.signature === signature ? seen.count + 1 : 1;
    this.repeats.set(session.id, { signature, count });
    if (count < this.limits.repeatNoteAt) {
      // Chuỗi lặp đã đứt. Không biết gì về chuỗi trước (`seen` mất khi tiến trình khởi động lại) thì cũng đóng: phía an toàn.
      if (count === 1 && (!seen || seen.count >= this.limits.repeatAlertAt)) this.ledger.closeAlerts(session.id, "repeating");
      return result;
    }
    const request = this.ledger.openRequestOf(session.id);
    if (count >= this.limits.repeatAlertAt && request) {
      this.alert(session, request, "repeating", `${session.handle ?? session.id} has called ${label(name)} ${count} times in a row with the same input and got the same answer each time. It may be stuck in a loop.`, { open: true });
    }
    const note = `Note from tropero: this is call ${count} in a row of ${label(name)} with the same input, and the answer has not changed. Calling it again will not change it. If you are waiting for something, end your turn: results and answers arrive on their own. Otherwise change your approach.`;
    return { ...result, text: `${result.text}\n\n${note}` };
  }

  // --- Xử lý nền ---

  /**
   * Một vòng xử lý: ghi kết quả của các lượt đã kết thúc, xác nhận và gửi lại tin, giao tin đang chờ cho chủ, dọn phiên đã xong.
   * `full: false` chỉ xét các phiên vừa có sự kiện. Các lần gọi không bao giờ chạy chồng nhau.
   */
  pump(options: { full?: boolean } = {}): Promise<void> {
    if (options.full ?? true) this.fullPending = true;
    return this.exclusive(() => this.runPump());
  }

  /** Xếp một việc vào sau mọi việc đang chạy; lỗi của nó chỉ tới người gọi. */
  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async runPump(): Promise<void> {
    if (!this.host.isConnected()) {
      // Mất kết nối thì không biết thêm gì về agent; lúc nối lại sẽ có một vòng đầy đủ.
      // Riêng thang câu hỏi vẫn phải leo: người dùng cần được báo dù host đang chết.
      if (this.fullPending) await this.guarded(async () => this.followUpQuestions(false));
      return;
    }
    const started = Date.now();
    const full = this.fullPending;
    this.fullPending = false;
    const targets = new Set(this.dirty);
    this.dirty.clear();

    if (full) await this.recoverStops();
    if (full) await this.guarded(() => this.holdTrees());
    for (const request of this.ledger.openRequests()) {
      if (!full && !targets.has(request.targetId)) continue;
      await this.guarded(() => this.settle(request));
    }
    for (const id of [...this.compacted]) await this.guarded(() => this.reanchor(id));
    for (const root of this.ailingRoots(full, targets)) await this.guarded(() => this.mendRoot(root));
    if (full && this.clock.now() - this.lastHealthAt >= this.healthEveryMs) {
      this.lastHealthAt = this.clock.now();
      await this.guarded(() => this.checkHealth());
    }
    // Vòng theo sự kiện chỉ xét hộp thư của các phiên vừa có sự kiện; vòng quét định kỳ mới xét tất cả.
    // Nếu không, mỗi sự kiện của một agent đang bận lại kéo theo một lượt đọc transcript của mọi người nhận.
    if (full) await this.guarded(async () => this.afterFlush(await this.outbox.flush()));
    else for (const id of targets) await this.guarded(async () => this.afterFlush(await this.outbox.flush(id)));
    if (full) await this.guarded(async () => this.followUpQuestions(true));
    const owners = new Set([...this.ledger.ownersWithUndeliveredNotices(), ...this.ledger.ownersWithUndeliveredResults()]);
    for (const ownerId of owners) await this.guarded(() => this.dispatch(ownerId));
    // Dọn sau cùng: tin gửi cho chủ đã đóng thất bại ngay trong bước giao ở trên.
    await this.guarded(() => this.cleanup());
    if (full) await this.guarded(async () => this.housekeep());

    const elapsed = Date.now() - started;
    this.counters.pumps++;
    this.counters.lastPumpMs = elapsed;
    this.counters.maxPumpMs = Math.max(this.counters.maxPumpMs, elapsed);
  }

  /**
   * `settle` không kết luận gì khi còn tin đang trên đường tới agent. Tin đó vừa có biên nhận hoặc vừa hỏng thì xét lại agent ngay:
   * một agent đã chết không còn sự kiện nào khác để gọi `settle`, và kết quả của nó sẽ nằm chờ tới vòng quét định kỳ.
   */
  private afterFlush(report: FlushReport): void {
    for (const id of [...report.confirmed, ...report.failed.map((failure) => failure.id)]) {
      const recipient = this.ledger.getMessage(id)?.recipientId;
      if (recipient && this.ledger.openRequestOf(recipient)) this.touch(recipient);
    }
  }

  /** Số đo nội bộ, để thấy sớm khi một bảng trong bộ nhớ phình ra hoặc một vòng xử lý chậm dần. */
  stats(): Record<string, number> {
    // Bộ đếm hành vi nằm trong sổ cái, theo cây: chúng không về 0 khi tropero khởi động lại.
    const behaviour = this.ledger.treeTotals();
    return {
      ...this.counters,
      nudges: behaviour.nudges,
      reportRejections: behaviour.rejections,
      alerts: behaviour.alerts,
      budgetStops: behaviour.budgetStops,
      reanchors: behaviour.reanchors,
      starting: this.starting.size,
      hints: this.hints.size,
      dirty: this.dirty.size,
      watchedStatuses: this.lastStatus.size,
      watched: this.watch.size,
      repeats: this.repeats.size,
      compacted: this.compacted.size,
      cutTurns: this.cutTurns.size,
    };
  }

  /** Bỏ mọi thứ trong bộ nhớ về một phiên đã đóng. */
  private forget(id: SessionId): void {
    this.hints.delete(id);
    this.lastStatus.delete(id);
    this.dirty.delete(id);
    this.watch.delete(id);
    this.repeats.delete(id);
    this.compacted.delete(id);
    this.cutTurns.delete(id);
  }

  /** Giữ các bảng trong bộ nhớ và sổ cái ở kích thước của việc đang chạy, không phải của mọi việc đã từng chạy. */
  private housekeep(): void {
    for (const id of this.hints.keys()) if (!this.ledger.openRequestOf(id)) this.hints.delete(id);
    for (const id of this.lastStatus.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.lastStatus.delete(id);
    // Hai bảng này chỉ có nghĩa với agent đang làm việc; bảng lặp còn dùng cho phiên gốc nên giữ tới khi phiên đóng.
    for (const id of [...this.watch.keys(), ...this.compacted]) if (!this.ledger.openRequestOf(id)) this.forgetHealth(id);
    for (const id of this.repeats.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.repeats.delete(id);
    for (const id of this.cutTurns.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.cutTurns.delete(id);
    const now = this.clock.now();
    if (now - this.lastPrunedAt < 60 * 60_000) return;
    this.lastPrunedAt = now;
    const pruned = this.ledger.prune(this.options.retentionMs ?? 7 * 24 * 60 * 60_000);
    this.counters.pruned += pruned.messageBodies + pruned.operations;
    this.ledger.maintain();
  }

  /** Phiên gốc cần `mendRoot` xét ở vòng này: phiên mang cờ; ở vòng đầy đủ thêm phiên đã bị báo là mất khỏi host. */
  private ailingRoots(full: boolean, targets: ReadonlySet<SessionId>): SessionId[] {
    const flagged = this.ledger.sessionsNeedingAttention().filter((row) => row.role === "lead" && (full || targets.has(row.id)));
    const gone = full ? this.ledger.renewAdvised().filter((row) => row.renewReason === "gone") : [];
    return [...new Set([...flagged, ...gone].map((row) => row.id))];
  }

  private forgetHealth(id: SessionId): void {
    this.watch.delete(id);
    this.compacted.delete(id);
  }

  /** Lỗi mất kết nối là chuyện thường: bước đó sẽ chạy lại ở vòng sau. */
  private async guarded(step: () => Promise<void>): Promise<void> {
    try {
      await step();
    } catch (error) {
      if (isTroperoError(error) && error.category === "host_unavailable") return;
      this.options.onError?.(error);
    }
  }

  private onEvent(event: HostEvent): void {
    if (event.type === "connection") {
      if (event.state === "connected") this.schedule(this.debounceMs, true);
      return;
    }
    const row = this.ledger.findSessionByHost(this.host.info().host, event.type === "session" ? event.session.id : event.sessionId);
    if (!row || row.closedAt !== null) return;
    if (event.type === "session") {
      const context = event.session.usage?.contextWindowUsedTokens;
      if (context !== undefined) this.observeContext(row.id, context);
      if (context !== undefined && row.role === "lead") this.adviseRenew(row, context);
      // Phiên gốc không có nhiệm vụ nào để vòng xử lý đo giúp: provider chỉ báo tổng phiên thì đo ngay ở đây.
      if (row.role !== "agent") this.meter(row, event.session, null);
      // Host báo cập nhật phiên liên tục trong lúc agent chạy; chỉ lần đổi trạng thái mới có điều đáng xét.
      if (this.lastStatus.get(row.id) === event.session.status) return;
      this.lastStatus.set(row.id, event.session.status);
    } else {
      const request = this.ledger.openRequestOf(row.id);
      const usage = event.usage;
      if (request) this.hints.set(row.id, { outcome: event.outcome, turnId: event.turnId, contextTokens: usage?.contextWindowUsedTokens ?? null });
      // Ghi ngay: host không giữ lại số này, và không phát lại sự kiện đã lỡ.
      // Mọi lượt đều vào phiên và vào cây, kể cả lượt của phiên gốc; có nhiệm vụ đang mở thì vào cả nhiệm vụ đó.
      const perTurn = usage !== null && this.host.capabilities(row.provider).usage === "turn";
      this.ledger.addUsage(row.id, request?.id ?? null, {
        turns: 1,
        ...(perTurn ? { tokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0), cacheTokens: usage.cachedInputTokens ?? 0 } : {}),
      });
      if (perTurn) this.syncTree(row.treeId);
      if (request && usage?.contextWindowUsedTokens !== undefined) this.observeContext(row.id, usage.contextWindowUsedTokens);
      if (row.role === "lead") {
        if (event.outcome.kind === "failed" && event.turnId !== null) this.cutTurns.set(row.id, event.turnId);
        // Phiên gốc từng bị báo là hỏng hoặc mất, nay chạy xong một lượt: nó sống lại.
        const revived = event.outcome.kind === "completed" && row.renewReason !== null && row.renewReason !== "large" && this.ledger.adviseRenew(row.id, null);
        if (usage?.contextWindowUsedTokens !== undefined) this.adviseRenew(revived ? { ...row, renewReason: null } : row, usage.contextWindowUsedTokens);
      }
    }
    this.touch(row.id);
  }

  /** Context của một agent đang làm việc tụt quá nửa giữa hai lần đo: nó vừa bị nén, và lời giao có thể đã mất theo. */
  private observeContext(id: SessionId, contextTokens: number): void {
    const seen = this.watch.get(id);
    if (!seen && !this.ledger.openRequestOf(id)) return;
    const before = seen?.contextTokens ?? null;
    this.watch.set(id, { mark: seen?.mark ?? null, since: seen?.since ?? this.clock.now(), contextTokens });
    if (before !== null && before >= this.limits.compactionMinTokens && contextTokens < before / 2) {
      this.compacted.add(id);
      this.touch(id);
    }
  }

  /** Đánh dấu một phiên cần xét lại ở vòng xử lý kế tiếp. */
  private touch(id: SessionId): void {
    this.dirty.add(id);
    this.schedule(this.debounceMs);
  }

  private schedule(delayMs: number, full = false): void {
    if (full) this.fullPending = true;
    const due = Date.now() + delayMs;
    if (this.timer && this.timerDue <= due) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerDue = due;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pump({ full: false }).catch((error: unknown) => this.options.onError?.(error));
    }, delayMs);
  }

  /**
   * Chỉ dẫn và các cặp hỏi–đáp agent đã nhận cho nhiệm vụ hiện tại, cũ trước: thứ phải nhắc lại cùng lời giao sau khi context bị nén.
   * Tin của nhiệm vụ trước lần đổi việc hay lần tiếp tục gần nhất thì không tính.
   */
  private inputsSince(request: RequestRow): string[] {
    const inputs = this.inputsOf(request).filter((message) => message.state !== "failed");
    const from = inputs.findLastIndex((message) => message.kind === "interrupt" || message.kind === "resume") + 1;
    return inputs.slice(from).flatMap((message) => (message.kind === "steer" || message.kind === "answer" ? [inputCore(message.body) ?? ""] : [])).filter((core) => core !== "");
  }

  /** Các tin tropero đã gửi cho agent để đẩy một nhiệm vụ đi tiếp: câu trả lời, chỉ dẫn, lời đổi việc. */
  private inputsOf(request: RequestRow): OutboxRow[] {
    return this.ledger.messagesByRef(request.id).filter((message) => INPUT_KINDS.includes(message.kind));
  }

  /**
   * Ghi kết quả cho một yêu cầu nếu nhiệm vụ đã thật sự kết thúc. Bằng chứng là transcript của phiên con:
   * tìm lượt gần nhất có một tin của tropero cho yêu cầu này, và lượt đó phải đã chạy rồi kết thúc.
   * Agent còn agent con đang làm, hoặc còn tin của chúng trên đường tới nó, thì đang chờ: lượt kết thúc lúc đó không nói gì.
   */
  private async settle(stale: RequestRow): Promise<void> {
    // Đọc lại: bản trong tay người gọi có thể cũ hơn một báo cáo hay một lần nhắc vừa ghi.
    const request = this.ledger.getRequest(stale.id);
    if (!request || request.state !== "accepted") return;
    const target = this.ledger.getSession(request.targetId);
    if (!target) return;
    const stored = this.hints.get(target.id);
    const inputs = this.inputsOf(request);
    // Tin mang kết quả của các agent con mở một lượt mới của agent này: chúng cũng là mốc của nhiệm vụ.
    const updatesOf = () => this.ledger.messagesTo(target.id, UPDATES_KIND, request.taskAt);
    const question = this.ledger.openQuestion(target.id);
    const report = request.reportMode === "tool" ? request.report : null;
    // Dấu vân tay của những gì chủ, agent và các agent con có thể đổi trong lúc hàm này chờ host.
    const stampOf = () =>
      [
        this.inputsOf(request).map((message) => `${message.id}:${message.state}`).join(","),
        updatesOf().map((message) => `${message.id}:${message.state}`).join(","),
        this.ledger.openQuestion(target.id)?.id ?? "",
        this.ledger.getRequest(request.id)?.report?.at ?? "",
        this.openAgents(target.id).length,
      ].join("|");
    const stamp = stampOf();
    /** Nhiệm vụ kết thúc theo lời của chính agent. */
    const accept = (status: AgentOutcome, body: string, claims: Claims | null) => {
      // Có tin mới cho agent, agent vừa hỏi, hoặc vừa báo cáo: kết luận vừa rút ra đã cũ, xét lại ở vòng sau.
      if (stampOf() !== stamp) return this.touch(target.id);
      this.ledger.recordResult({ requestId: request.id, status, body, claims, contextTokens: this.contextOf(target.id, live) });
      this.hints.delete(target.id);
    };
    /** Nhiệm vụ kết thúc mà agent không tự báo cáo được: hệ thống ghi kết quả, và các agent nó đã giao bị dừng theo. */
    const fail = async (reason: EndReason, body: string, detail: string, status: "failed" | "canceled" = "failed") => {
      if (stampOf() !== stamp) return this.touch(target.id);
      // Còn agent con chưa dừng được thì chưa khép nhiệm vụ: vòng quét sau thử lại, không để lại agent mồ côi.
      if ((await this.stopOrphans(target, "ended without a report")).left.length > 0) return;
      this.endBySystem(request, body, { status, reason, detail, inline: false }, null, this.contextOf(target.id, live));
      this.hints.delete(target.id);
    };
    /**
     * Lượt đã chắc chắn không còn chạy. Agent phải báo cáo thì kết quả là báo cáo của nó, dù lượt kết thúc kiểu gì;
     * chưa báo cáo mà lượt kết thúc bình thường thì nhắc, không bao giờ coi tin cuối là kết quả.
     */
    const conclude = (how: "completed" | { reason: EndReason; detail: string; status?: "canceled" }, body: string) => {
      if (report) return accept(report.status, report.body, { criteria: report.criteria, gaps: report.gaps });
      if (how !== "completed") return fail(how.reason, body, how.detail, how.status ?? "failed");
      if (request.reportMode !== "tool") return accept("completed", body, null);
      if (stampOf() !== stamp) return this.touch(target.id);
      // Hết trần thì không nhắc để agent chạy thêm lượt nữa.
      return over ? stopOver(over) : this.nudge(request, target, body, fail);
    };
    const failedTurn = (error: string) => ({ reason: classifyFailure(error), detail: error });
    let live: HostSession | null = null;
    /** Agent vừa báo cáo hoặc vừa hỏi trong lúc hàm này chờ host thì không dừng nó vì trần: xét lại ở vòng sau. */
    const stopOver = (use: BudgetUse) => (stampOf() !== stamp ? this.touch(target.id) : this.stopForBudget(target, use));
    let over: BudgetUse | null = null;

    live = await this.host.getSession(target.hostSessionId);
    if (!live) return conclude({ reason: "session_missing", detail: "The agent's session no longer exists on the host." }, "");
    this.meter(target, live, request.id);
    // Lúc agent chờ chủ trả lời không tính vào thời gian của nhiệm vụ.
    this.ledger.addActive(request.id, this.limits.activeStepMaxMs, question === null);
    // Agent đã báo cáo thì đang kết thúc: không còn gì để cảnh báo hay chặn.
    const budget = report ? [] : this.budgetOf(this.ledger.getRequest(request.id) ?? request);

    // B5: chỉ dẫn là lời khuyên nên nhiệm vụ không hỏng theo nó, nhưng chủ phải biết là nó không tới.
    for (const lost of inputs.filter((message) => message.kind === "steer" && message.state === "failed")) {
      this.alert(target, request, "guidance_lost", `Your guidance to ${target.handle ?? target.id} did not reach it (${lost.lastError ?? "unknown error"}). It is still working on its task without that guidance. If it still applies, send it again with steer_agent.`, {
        ref: `steer:${lost.id}`,
      });
    }

    if (inputs.some((message) => message.state === "pending" || message.state === "sent")) {
      // Một tin đang trên đường tới agent: lượt vừa kết thúc (nếu có) chưa phải lượt quyết định kết quả.
      this.hints.delete(target.id);
      return;
    }
    const lastInput = inputs.findLast((message) => !ADVISORY_KINDS.includes(message.kind));
    if (lastInput?.state === "failed") {
      const what = { answer: "its owner's answer", interrupt: "its replacement task", resume: "its follow-up task", nudge: "the reminder to report" }[lastInput.kind] ?? "a message";
      return conclude({ reason: "undeliverable", detail: `tropero could not deliver ${what} to the agent: ${lastInput.lastError ?? "unknown error"}.` }, "");
    }
    if (question) {
      this.hints.delete(target.id);
      const owner = this.ledger.getSession(request.ownerId);
      if (!owner || owner.closedAt !== null) return fail("owner_gone", "", "The agent was waiting for an answer, but its owner is gone.", "canceled");
      if (live.status === "error") return fail("session_error", "", live.lastError ?? "The agent's session ended in an error while it waited for an answer.");
      return;
    }
    // Trần cứng (D28) chỉ chặn việc còn đang tiêu thêm: agent đang chạy, đang chờ agent con, hoặc sắp bị nhắc để chạy tiếp.
    // Một lượt đã kết thúc bằng báo cáo hay bằng câu trả lời cuối thì giữ kết quả, dù nó vừa vượt trần.
    over = budget.find((use) => use.ratio >= 1) ?? null;
    if (!over) this.warnBudget(target, request, budget);
    if (this.openAgents(target.id).length > 0 || this.updatesInFlight(target.id)) {
      // Đang chờ agent con (D26). Ngoài trần ra, chỉ một phiên đã hỏng hẳn mới kết thúc nhiệm vụ ở đây.
      this.hints.delete(target.id);
      if (live.status === "error") return conclude(failedTurn(live.lastError ?? "The agent's session ended in an error while its own agents were working."), "");
      return over ? stopOver(over) : undefined;
    }
    // Sự kiện kết thúc lượt đáng tin hơn trạng thái, vốn có thể chưa kịp đổi.
    if (isRunning(live.status) && !stored) return over ? stopOver(over) : undefined;

    const delivered = [...inputs, ...updatesOf()].filter((message) => message.state === "confirmed").sort((a, b) => a.createdAt - b.createdAt);
    const markers = [requestMarker(request.id), ...delivered.map((message) => messageMarker(message.id))];
    const carriesTask = (entry: TranscriptEntry) => entry.role === "user" && markers.some((marker) => entry.text.includes(marker));
    let turn = await this.host.readLastTurn(target.hostSessionId);
    if (!turn.some(carriesTask)) {
      // Lượt cuối không phải lượt của yêu cầu này (ví dụ có người nhắn thêm cho agent): tìm rộng hơn.
      const all = await this.host.readTranscript(target.hostSessionId, { limit: this.transcriptLimit });
      const last = all.findLastIndex(carriesTask);
      const turnId = all[last]?.turnId ?? null;
      turn = last === -1 ? [] : turnId === null ? all.slice(last) : all.filter((entry) => entry.turnId === turnId);
    }
    const at = turn.findLastIndex(carriesTask);
    const origin = turn[at];
    // Tin của tropero chen giữa lượt (chỉ dẫn) không phải là ranh giới của câu trả lời cuối.
    const output = finalMessage(turn.slice(turn.findIndex(carriesTask) + 1).filter((entry) => !carriesTask(entry)));
    const dead = live.status === "error" || live.status === "closed";

    // Sự kiện của một lượt khác (ví dụ lượt vừa bị interrupt huỷ) không nói gì về lượt này.
    let hint = stored?.outcome;
    if (stored && origin && stored.turnId !== null && origin.turnId !== null && stored.turnId !== origin.turnId) {
      hint = undefined;
      this.hints.delete(target.id);
    }
    if (isRunning(live.status) && !hint) return over ? stopOver(over) : undefined;

    if (!origin || !wasProcessed(turn, at)) {
      // Nhiệm vụ chưa từng vào một lượt, hoặc lượt bị giết trước khi agent kịp làm gì.
      if (hint?.kind === "failed") return conclude(failedTurn(hint.error), "");
      const since = delivered.at(-1)?.lastAttemptAt ?? request.taskAt;
      const overdue = this.clock.now() - since >= this.neverStartedGraceMs;
      if (isRunning(live.status) || (!dead && !overdue)) return;
      if (live.lastError) return conclude(failedTurn(live.lastError), "");
      return conclude(
        origin
          ? { reason: "turn_lost", detail: "The agent's turn was lost: the host stopped while it was running." }
          : { reason: "never_started", detail: "The agent never started the task." },
        "",
      );
    }
    if (hint?.kind === "failed") return conclude(failedTurn(hint.error), output);
    if (hint?.kind === "canceled") return conclude({ reason: "turn_canceled", detail: "The agent's turn was canceled on the host before it reported.", status: "canceled" }, output);
    if (hint) return conclude("completed", output);
    if (origin.turnId === null && dead) {
      // Host đã khởi động lại và không còn dấu vết nào cho biết lượt này kết thúc hay bị giết: không đoán.
      // (Agent đã kịp gọi `report_result` thì `conclude` dùng báo cáo đó: nó nằm trong sổ cái, không mất theo host.)
      const detail = "The host restarted before tropero saw this agent finish, so its work may be incomplete. Its last message, if any, is included.";
      return conclude(live.lastError ? failedTurn(live.lastError) : { reason: "turn_lost", detail }, output);
    }
    if (live.status === "error") return conclude(live.lastError ? failedTurn(live.lastError) : { reason: "session_error", detail: "The agent's session ended in an error." }, output);
    return conclude("completed", output);
  }

  /**
   * Agent kết thúc lượt mà không báo cáo cũng không hỏi: nhắc nó, tối đa `maxReportNudges` lần.
   * Hết lượt nhắc thì ghi thất bại kèm tin cuối của agent; một lượt kết thúc không bao giờ tự nó là "xong".
   */
  private async nudge(request: RequestRow, target: SessionRow, output: string, fail: (reason: EndReason, body: string, detail: string) => Promise<void> | void): Promise<void> {
    if (request.nudges >= this.limits.maxReportNudges) {
      const turns = request.nudges + 1;
      return fail("no_report", output, `The agent ended its turn ${turns} times without calling report_result or await_owner. Its last message is included; treat it as unverified.`);
    }
    const message = this.ledger.transaction(() => {
      const sent = this.ledger.countNudge(request.id);
      const body = nudgeMessage({ title: request.title ?? "", ticket: request.ticket ?? "", final: sent >= this.limits.maxReportNudges });
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "nudge", body, behavior: "queue", refId: request.id });
    });
    this.ledger.countTree(target.treeId, "nudges");
    this.hints.delete(target.id);
    await this.outbox.deliverPending(message.id);
  }

  // --- Ngân sách và sức khoẻ ---

  /**
   * Cộng token của một provider chỉ báo tổng phiên (Pi): lấy hiệu giữa tổng host vừa báo và mốc đã ghi.
   * Tổng nhỏ hơn mốc nghĩa là host đã mở lại phiên và đếm lại từ đầu.
   */
  private meter(stale: SessionRow, live: HostSession, requestId: RequestRow["id"] | null): void {
    if (!live.usage || this.host.capabilities(stale.provider).usage !== "session") return;
    const row = this.ledger.getSession(stale.id);
    if (!row) return;
    const tokens = (live.usage.inputTokens ?? 0) + (live.usage.outputTokens ?? 0);
    const cacheTokens = live.usage.cachedInputTokens ?? 0;
    if (tokens === row.usageMark && cacheTokens === row.cacheMark) return;
    const since = (total: number, mark: number) => (total >= mark ? total - mark : total);
    this.ledger.transaction(() => {
      this.ledger.addUsage(row.id, requestId, { tokens: since(tokens, row.usageMark), cacheTokens: since(cacheTokens, row.cacheMark) });
      this.ledger.setUsageMark(row.id, { tokens, cacheTokens });
    });
    this.syncTree(row.treeId);
  }

  /** Mức dùng của một nhiệm vụ so với từng trần đang bật. Thời gian là thời gian hoạt động đã cộng dồn (`addActive`). */
  private budgetOf(request: RequestRow): BudgetUse[] {
    const { taskMaxTurns, taskMaxTokens, taskMaxWallMs } = this.limits;
    const uses: BudgetUse[] = [];
    if (taskMaxTurns > 0) uses.push({ what: "turns", text: `${request.turns} of ${taskMaxTurns} turns`, ratio: request.turns / taskMaxTurns });
    if (taskMaxTokens > 0) uses.push({ what: "tokens", text: `${formatTokens(request.tokens)} of ${formatTokens(taskMaxTokens)} tokens`, ratio: request.tokens / taskMaxTokens });
    if (taskMaxWallMs > 0) uses.push({ what: "time", text: `${describeAge(request.activeMs)} of ${describeAge(taskMaxWallMs)}`, ratio: request.activeMs / taskMaxWallMs });
    return uses;
  }

  private warnBudget(target: SessionRow, request: RequestRow, budget: BudgetUse[]): void {
    for (const use of budget) {
      if (use.ratio < this.limits.budgetWarnRatio) continue;
      this.alert(
        target,
        request,
        "budget",
        `${target.handle ?? target.id} has used ${use.text} allowed for "${request.title ?? ""}". At the limit tropero stops it and its result arrives as failed, without answers to its criteria. If it is on track, let it finish or steer it to report what it has now; if it is going in circles, steer it or stop it.`,
        { ref: `budget:${request.id}:${request.ticket ?? ""}:${use.what}` },
      );
    }
  }

  /**
   * Kích thước context gần nhất biết được của một phiên: từ sự kiện của lượt vừa xong, không có thì từ trạng thái host vừa đọc,
   * không có nữa thì từ lần xét sức khoẻ gần nhất. Ngưỡng tiếp tục phiên (D29) dựa vào số này.
   */
  private contextOf(id: SessionId, live?: HostSession | null): number | null {
    return this.hints.get(id)?.contextTokens ?? live?.usage?.contextWindowUsedTokens ?? this.watch.get(id)?.contextTokens ?? null;
  }

  /** Chạm trần cứng: dừng agent cùng cây con của nó. Chủ nhận một kết quả `failed` nêu rõ trần nào. */
  private async stopForBudget(target: SessionRow, over: BudgetUse): Promise<void> {
    this.ledger.countTree(target.treeId, "budgetStops");
    await this.stopTree(target.id, {
      status: "failed",
      reason: "budget_exceeded",
      detail: `Stopped by tropero at a hard limit: the task used ${over.text}.`,
      inline: false,
    });
  }

  /**
   * Ghi một cảnh báo của tropero về một agent, gửi cho chủ của nó. `open`: cảnh báo còn đúng thì còn mở, và đi theo thang
   * nhắc, leo như một câu hỏi. `ref`: khoá khử trùng cho cảnh báo chỉ báo một lần.
   */
  private alert(target: SessionRow, request: RequestRow, subject: string, body: string, options: { open?: boolean; ref?: string }): void {
    const owner = this.ledger.getSession(request.ownerId);
    if (!owner || owner.closedAt !== null) return;
    if (options.ref && this.ledger.hasAlert(options.ref)) return;
    if (options.open && this.ledger.openAlert(target.id, subject)) return;
    this.ledger.insertNotice({ kind: "alert", sessionId: target.id, ownerId: owner.id, requestId: request.id, body, open: options.open ?? false, subject, ref: options.ref ?? null });
    this.ledger.countTree(target.treeId, "alerts");
    this.touch(owner.id);
  }

  /**
   * Xét sức khoẻ của mọi agent đang làm việc, theo chu kỳ `healthEveryMs`: agent đang chạy mà không có bước mới nào
   * quá `stalledAfterMs` thì chủ được cảnh báo. tropero không tự dừng và không tự khởi động lại agent nào ở đây.
   */
  private async checkHealth(): Promise<void> {
    const now = this.clock.now();
    for (const request of this.ledger.openRequests()) {
      await this.guarded(async () => {
        const target = this.ledger.getSession(request.targetId);
        if (!target || target.closedAt !== null) return;
        const live = await this.host.getSession(target.hostSessionId);
        if (!live) return;
        this.meter(target, live, request.id);
        const seen = this.watch.get(target.id);
        const contextTokens = seen?.contextTokens ?? live.usage?.contextWindowUsedTokens ?? null;
        // Chỉ agent đang chạy một lượt mới có thể "đứng": agent rảnh thì `settle` đã lo (nhắc, hoặc chờ con, chờ chủ).
        if (!isRunning(live.status)) {
          this.watch.set(target.id, { mark: null, since: now, contextTokens });
          this.ledger.closeAlerts(target.id, "stalled");
          // Agent đã kết thúc lượt thì không còn gọi dồn gì nữa.
          this.repeats.delete(target.id);
          this.ledger.closeAlerts(target.id, "repeating");
          return;
        }
        const mark = await this.host.progressMark(target.hostSessionId);
        if (!seen || seen.mark !== mark) {
          this.watch.set(target.id, { mark, since: now, contextTokens });
          this.ledger.closeAlerts(target.id, "stalled");
          return;
        }
        if (this.limits.stalledAfterMs <= 0 || now - seen.since < this.limits.stalledAfterMs) return;
        this.alert(
          target,
          request,
          "stalled",
          `${target.handle ?? target.id} is running but has shown no new step for ${describeAge(now - seen.since)} on "${request.title ?? ""}". It may be inside one long command, or it may be stuck.`,
          { open: true },
        );
      });
    }
    await this.guarded(() => this.findStrangers());
  }

  /**
   * Đối soát với host: một agent có trên host, mang nhãn cha là một agent của tropero, mà tropero không tạo ra,
   * là agent đó đã tự mở agent bằng lệnh của host. tropero không theo dõi và không dừng nó; chủ của agent cha được báo.
   * Agent cha đã xong thì không báo: host dừng agent lạ cùng lúc dừng phiên của agent cha.
   */
  private async findStrangers(): Promise<void> {
    const host = this.host.info().host;
    for (const live of await this.host.listSessions()) {
      if (!live.parentId || live.labels[OPERATION_LABEL] !== undefined || this.ledger.findSessionByHost(host, live.id)) continue;
      const parent = this.ledger.findSessionByHost(host, live.parentId);
      if (!parent || parent.role !== "agent" || parent.closedAt !== null) continue;
      const request = this.ledger.openRequestOf(parent.id);
      if (!request) continue;
      const handle = parent.handle ?? parent.id;
      this.alert(
        parent,
        request,
        "untracked_agent",
        `${handle} started another agent outside tropero${live.title ? ` ("${label(live.title)}")` : ""}, probably with the agent host's own command line. tropero does not track it: it is not counted, holds no lane, and no result will arrive from it. The agent host stops it when ${handle} finishes or is stopped. Ask ${handle} what it is for with steer_agent, or stop ${handle}.`,
        { ref: `untracked:${live.id}` },
      );
    }
  }

  /** Gửi lại lời giao cho một agent vừa bị nén context, nguyên văn từ sổ cái. Agent đang rảnh thì chờ tới lượt kế của nó. */
  private async reanchor(id: SessionId): Promise<void> {
    const request = this.ledger.openRequestOf(id);
    const target = this.ledger.getSession(id);
    if (!request || !target || request.reportMode !== "tool" || !request.ticket) return void this.compacted.delete(id);
    // Đã báo cáo thì nó đang kết thúc; còn một lời nhắc lại trên đường thì không gửi thêm.
    if (request.report || this.inputsOf(request).some((message) => message.kind === "reanchor" && (message.state === "pending" || message.state === "sent"))) return;
    const live = await this.host.getSession(target.hostSessionId);
    if (!live || !isRunning(live.status)) return;
    const intent = request.intentId === null ? null : this.ledger.getIntent(request.intentId);
    const agents = [
      ...this.openAgents(id).map((agent) => `${agent.handle} "${agent.title}": still working`),
      ...this.ledger.resultsOwnedBy(id, request.taskAt).map((result) => `${this.ledger.getSession(result.sessionId)?.handle ?? result.sessionId}: ${result.status}, ${this.refOf(result)}`),
    ];
    const body = reanchorMessage({
      title: request.title ?? "",
      task: request.body,
      ticket: request.ticket,
      acceptance: request.brief?.acceptance ?? [],
      constraints: request.brief?.constraints ?? [],
      writes: request.brief?.writes ?? null,
      intent: intent ? this.viewOfIntent(intent) : null,
      delegates: this.delegatesOf(this.identityOf(target)),
      agents,
      inputs: this.inputsSince(request),
      attached: this.ledger.attachmentsOf(request.id).map((item) => item.target),
    });
    const message = this.ledger.enqueueMessage({ recipientId: id, kind: "reanchor", body, behavior: "steer", refId: request.id });
    this.compacted.delete(id);
    this.ledger.countTree(target.treeId, "reanchors");
    await this.outbox.deliverPending(message.id);
  }

  /**
   * Thang xử lý những gì còn mở mà chưa ai xử lý: câu hỏi của agent, và cảnh báo còn đúng. Bộ hẹn giờ nằm ở đây, không nằm ở agent:
   * 1. Nhắc chủ: mục đó được giao lại, tức là mở một lượt mới của chủ, theo các quãng `questionRemindAfterMs`.
   * 2. Leo thang: cứ mỗi `questionEscalateAfterMs`, báo cho cấp trên kế tiếp của chủ. Cấp trên thúc chủ, không làm thay.
   * 3. Hết cấp trên thì mục đó vào hàng chờ người, và được báo lại sau mỗi `humanRepeatMs` cho tới khi nó đóng.
   * Không bước nào tự huỷ câu hỏi hay tự dừng agent.
   */
  private followUpQuestions(connected: boolean): void {
    const now = this.clock.now();
    for (const item of this.ledger.openLadder()) {
      const owner = this.ledger.getSession(item.ownerId);
      // Chủ đã đóng: `settle` huỷ nhiệm vụ này ở vòng kế tiếp.
      if (!owner || owner.closedAt !== null) continue;

      const gap = this.limits.questionRemindAfterMs[item.reminders];
      const delivered = item.messageId !== null && this.ledger.getMessage(item.messageId)?.state === "confirmed";
      // Chỉ nhắc mục chủ đã thật sự nhận; mục còn trên đường thì chưa có gì để nhắc.
      // Mất host thì lời nhắc không tới được chủ: giữ lại, không tiêu lượt nhắc vào chỗ trống.
      if (connected && gap !== undefined && delivered && now - (item.remindedAt ?? item.createdAt) >= gap && this.ledger.remindQuestion(item.id)) {
        this.counters.reminders++;
      }

      const step = this.limits.questionEscalateAfterMs;
      if (step <= 0) continue;
      if (item.humanAt !== null) {
        if (now - (item.escalatedAt ?? item.humanAt) < this.limits.humanRepeatMs) continue;
        this.ledger.escalateQuestion(item.id, true);
        this.options.onNeedsHuman?.(this.ladderItem(this.ledger.getNotice(item.id) as NoticeRow));
        continue;
      }
      // Tính từ lần leo trước, không từ lúc mở: sau một quãng tropero tắt, mỗi cấp vẫn có đủ một quãng để xử lý.
      if (now - (item.escalatedAt ?? item.createdAt) < step) continue;
      // Bậc thứ n đi tới tổ tiên thứ n phía trên chủ của agent.
      let superior: SessionId | null = owner.id;
      for (let level = 0; level <= item.escalations && superior; level++) superior = this.ledger.ownerOf(superior);
      const recipient = superior ? this.ledger.getSession(superior) : null;
      this.counters.escalations++;
      if (recipient && recipient.closedAt === null) {
        this.ledger.transaction(() => {
          this.ledger.insertNotice({ kind: "escalation", sessionId: item.sessionId, ownerId: recipient.id, requestId: item.requestId, body: item.body, subject: item.subject });
          this.ledger.escalateQuestion(item.id, false);
        });
        continue;
      }
      this.ledger.escalateQuestion(item.id, true);
      this.options.onNeedsHuman?.(this.ladderItem(this.ledger.getNotice(item.id) as NoticeRow));
    }
  }

  /**
   * Giao các câu hỏi, ghi chú và kết quả đang chờ của một chủ trong một tin. Chủ đang chạy thì chờ hết lượt;
   * mỗi chủ chỉ có một tin như vậy chưa xác nhận tại một thời điểm.
   */
  private async dispatch(ownerId: SessionId): Promise<void> {
    const notices = this.ledger.undeliveredNotices(ownerId).slice(0, this.limits.batchMaxResults);
    const results = this.ledger.undeliveredResults(ownerId).slice(0, this.limits.batchMaxResults);
    if (notices.length === 0 && results.length === 0) return;
    if (this.renewing.has(ownerId) || this.ledger.unconfirmedMessages(ownerId).some((message) => message.kind === UPDATES_KIND)) return;

    const owner = this.ledger.getSession(ownerId);
    if (owner && owner.closedAt === null) {
      const live = await this.host.getSession(owner.hostSessionId);
      // Phiên của Lead mất khỏi host: ghi chú và kết quả nằm lại trong sổ cái cho phiên thay nó, và người dùng được báo ngay.
      if (!live && owner.role === "lead") return this.adviseRoot(owner.id, "gone");
      if (live && isRunning(live.status)) return;
      const newest = Math.max(...notices.map((notice) => notice.createdAt), ...results.map((result) => result.createdAt));
      const wait = newest + this.coalesceMs - this.clock.now();
      if (wait > 0) return this.schedule(wait);
    }

    const asked = new Set(notices.filter((notice) => notice.kind === "question").map((notice) => notice.sessionId));
    const open = this.openAgents(ownerId);
    const body = formatUpdates(
      notices.map((notice) => this.viewOfNotice(notice, ownerId)),
      results.map((result) => this.viewOf(result)),
      {
        working: open.filter((agent) => !agent.blocked),
        waiting: open.filter((agent) => agent.blocked && !asked.has(agent.id)).map((agent) => agent.handle),
        maxChars: this.limits.resultMaxChars,
        evidenceMaxChars: this.limits.evidenceMaxChars,
        largeContextTokens: this.limits.largeContextTokens,
        toRoot: owner?.role === "lead",
      },
    );
    // Tin và việc gắn các mục vào tin nằm trong một giao dịch: không mục nào đi hai tin.
    const message = this.ledger.transaction(() => {
      const row = this.ledger.enqueueMessage({ recipientId: ownerId, kind: UPDATES_KIND, body, behavior: "queue", refId: results[0]?.id ?? notices[0]?.id ?? null });
      this.ledger.assignNotices(notices.map((notice) => notice.id), row.id);
      this.ledger.assignResults(results.map((result) => result.id), row.id);
      return row;
    });
    await this.outbox.deliverPending(message.id);
  }

  /** Dừng các phiên con đã giao xong kết quả. */
  private async cleanup(): Promise<void> {
    for (const row of this.ledger.sessionsReadyForCleanup()) {
      // Từng phiên một: một phiên host không chịu dừng không được chặn việc dọn các phiên còn lại.
      await this.guarded(async () => {
        // Provider chỉ báo tổng phiên thì báo trễ, sau khi lượt cuối đã xong: đọc lần cuối trước khi phiên biến mất.
        const last = this.ledger.latestRequestFor(row.id);
        const live = last && this.host.capabilities(row.provider).usage === "session" ? await this.host.getSession(row.hostSessionId) : null;
        if (last && live) this.meter(row, live, last.id);
        // Đặt `idle` trước, để bộ theo dõi không hiểu việc dừng phiên thành mất lượt.
        this.ledger.setTurnState(row.id, "idle");
        try {
          await this.host.terminate(row.hostSessionId);
        } catch (error) {
          if (!(isTroperoError(error) && error.category === "target_not_found")) throw error;
        }
        this.ledger.transaction(() => {
          this.ledger.closeSession(row.id);
          this.ledger.closeOwnership(row.id);
        });
        this.forget(row.id);
      });
    }
  }

  // --- Nội bộ ---

  private async launch(id: SessionId, spec: Parameters<typeof createTrackedSession>[1], meta: Parameters<typeof createTrackedSession>[2]): Promise<SessionRow> {
    // Giữ chỗ trước lần `await` đầu tiên. Agent được giao việc đã giữ chỗ (kèm làn của nó) trong `delegate`; phiên gốc giữ chỗ ở đây.
    const reserved = this.starting.has(id);
    if (!reserved) {
      this.starting.set(id, { role: meta.role, cwd: spec.cwd, definition: meta.definition ?? null, depth: 0, ownerId: null, rootId: id, handle: meta.handle ?? id, writes: null });
    }
    try {
      const token = this.hasTools(meta.role, spec.provider) ? this.ledger.issueToken(id) : null;
      return await createTrackedSession({ host: this.host, ledger: this.ledger }, await this.withDefaults(spec, token), meta);
    } finally {
      if (!reserved) this.starting.delete(id);
    }
  }

  /** Phiên với vai trò này trên provider này có tool của tropero không. */
  private hasTools(role: SessionRole, provider: string): boolean {
    return Boolean(this.options.mcpUrl) && this.host.capabilities(provider).mcpServers && (role === "agent" || role === "lead");
  }

  /** Thêm vào một cấu hình phiên phần chung của mọi phiên tropero tạo: mặc định của room, và tool của tropero khi phiên có `token`. */
  private async withDefaults<Spec extends Parameters<typeof createTrackedSession>[1]>(spec: Spec, token: string | null): Promise<Spec> {
    const defaults = (await this.options.sessionDefaults?.(spec.provider)) ?? null;
    return {
      ...spec,
      ...(defaults?.env ? { env: { ...defaults.env, ...spec.env } } : {}),
      ...(defaults?.providerSettings ? { providerSettings: defaults.providerSettings } : {}),
      ...(token && this.options.mcpUrl ? { mcpServers: { [MCP_SERVER_NAME]: { type: "http", url: this.options.mcpUrl, headers: { Authorization: `Bearer ${token}` } } } } : {}),
    };
  }

  private identify(caller: SessionId): Identity | null {
    const row = this.ledger.getSession(caller);
    if (row) return row.closedAt === null ? this.identityOf(row) : null;
    return this.starting.get(caller) ?? null;
  }

  private identityOf(row: SessionRow): Identity {
    return { role: row.role, cwd: row.cwd, definition: row.definition, depth: this.depthOf(row.id) };
  }

  /** Chuỗi chủ của một phiên, gần trước: chủ, chủ của chủ, … tới phiên gốc. Quan hệ đã đóng vẫn tính: chủ của một phiên không bao giờ đổi. */
  private ancestors(id: SessionId): SessionId[] {
    const chain: SessionId[] = [];
    for (let at = this.starting.get(id)?.ownerId ?? this.ledger.everOwnerOf(id); at; at = this.ledger.everOwnerOf(at)) chain.push(at);
    return chain;
  }

  /** Phiên gốc của cây chứa `id`: phiên mà người nói chuyện trực tiếp. */
  private rootOf(id: SessionId): SessionId {
    return this.ancestors(id).at(-1) ?? id;
  }

  /** Độ sâu tính theo chuỗi chủ: phiên gốc là 0. Không lưu ở đâu, nên đổi `maxAgentDepth` có hiệu lực ngay với lần giao kế tiếp. */
  private depthOf(id: SessionId): number {
    return this.ancestors(id).length;
  }

  /** Agent có thể gọi tool trước khi bản ghi phiên của nó kịp vào sổ cái: chờ một chút. */
  private async awaitSession(caller: SessionId): Promise<SessionRow> {
    for (let attempt = 0; attempt < 200 && this.starting.has(caller) && !this.ledger.getSession(caller); attempt++) await sleep(50);
    return this.requireCaller(caller, "tool.call");
  }

  private requireCaller(callerId: SessionId, operation: string): SessionRow {
    const row = this.ledger.getSession(callerId);
    if (!row || row.closedAt !== null) {
      throw new TroperoError({
        category: "not_authorized",
        operation,
        message: "This session is not registered with tropero, or has been closed.",
        nextAction: "tropero tools are not available to this session: carry on without them.",
      });
    }
    return row;
  }

  /** Một agent của `caller`, tìm theo handle. Mặc định chỉ nhận agent còn mở. */
  private resolveAgent(caller: SessionRow, handle: string, operation: string, options: { closed?: boolean } = {}): SessionRow {
    const row = this.ledger.findSessionByHandle(handle);
    if (!row || this.ledger.everOwnerOf(row.id) !== caller.id) {
      const mine = this.openAgents(caller.id).map((agent) => agent.handle);
      throw new TroperoError({
        category: "target_not_found",
        operation,
        message: `You have no agent named "${handle}".`,
        nextAction: mine.length > 0 ? `Your agents: ${mine.join(", ")}.` : "You have no agents right now.",
      });
    }
    if (row.closedAt !== null && !options.closed) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} has already finished and its session is closed.`,
        nextAction: 'To continue it, call resume_agent with its result ref (inspect_agent shows the ref), or delegate a new agent with that ref in "files".',
      });
    }
    return row;
  }

  private requireOpenTask(target: SessionRow, operation: string): RequestRow {
    const request = this.ledger.openRequestOf(target.id);
    if (!request) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${target.handle ?? target.id} has already finished; its result is about to be delivered.`,
        nextAction: "The result arrives as a message on its own: do not poll. For more work from it, call resume_agent with the result's ref then.",
      });
    }
    return request;
  }

  /** Agent gọi tool phải đang làm một nhiệm vụ, có chủ, và không có câu hỏi nào đang mở. */
  private requireWorkingAgent(callerId: SessionId, operation: string): { owner: SessionRow; request: RequestRow } {
    const caller = this.requireCaller(callerId, operation);
    const ownerId = this.ledger.ownerOf(caller.id);
    const owner = ownerId ? this.ledger.getSession(ownerId) : null;
    const request = this.ledger.openRequestOf(caller.id);
    if (!owner || owner.closedAt !== null || !request) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: owner && owner.closedAt === null ? "Your task has already ended, so nothing more can be sent to your owner." : "You have no owner to send this to.",
        nextAction: "End your turn.",
      });
    }
    if (this.ledger.openQuestion(caller.id)) {
      throw new TroperoError({
        category: "agent_busy",
        operation,
        message: "You already have a question waiting for your owner's answer.",
        nextAction: "End your turn now. The answer will arrive as a new message.",
      });
    }
    if (this.replacementInFlight(request)) {
      // Câu hỏi hay ghi chú của lượt cũ không được gắn vào nhiệm vụ mới.
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: "Your owner has replaced your task, so nothing more can be sent about the old one.",
        nextAction: "End your turn now. The new assignment will arrive as a message.",
      });
    }
    return { owner, request };
  }

  /**
   * Trước một lời gọi của agent về nhiệm vụ của nó: nếu lời đổi việc, hoặc tin mang kết quả của các agent con, còn chưa có biên nhận
   * thì xét lại ngay, vì agent có thể vừa nhận nó trong chính lượt này và vòng xử lý nền chưa kịp ghi nhận.
   */
  private async confirmArrivals(id: SessionId): Promise<void> {
    const request = this.ledger.openRequestOf(id);
    if (!request) return;
    const arriving = this.replacementInFlight(request) || this.ledger.unconfirmedMessages(id).some((message) => message.kind === UPDATES_KIND);
    if (arriving) await this.guarded(async () => void (await this.outbox.flush(id)));
  }

  /** Lời đổi việc hoặc lời tiếp tục gần nhất của nhiệm vụ này còn trên đường tới agent: agent chưa biết việc mới. */
  private replacementInFlight(request: RequestRow): boolean {
    const latest = this.inputsOf(request).findLast((message) => message.kind === "interrupt" || message.kind === "resume");
    return latest !== undefined && (latest.state === "pending" || latest.state === "sent");
  }

  /** Câu hỏi và ghi chú mở một lượt của chủ: phải ngắn. Phần dài thuộc về báo cáo cuối. */
  private requireShort(text: string, what: "question" | "note", operation: string): void {
    if (text.length <= this.limits.noticeMaxChars) return;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `That ${what} is ${text.length} characters long; the limit is ${this.limits.noticeMaxChars}.`,
      nextAction: `Send a short ${what} that stands on its own, and keep the details for your final report.`,
    });
  }

  /**
   * Phiên này có được giao việc lúc này không. Trả về nhiệm vụ nó đang làm; `null` với phiên gốc, vốn không làm theo lời giao của ai.
   * Agent chỉ giao việc trong lúc đang làm nhiệm vụ của chính nó: agent con luôn thuộc về một nhiệm vụ còn mở.
   */
  private requireDelegator(caller: SessionRow, operation: string): RequestRow | null {
    this.requireOpenTree(caller, operation);
    if (caller.role !== "agent") return null;
    const own = this.ledger.openRequestOf(caller.id);
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    if (!own) throw refuse("Your task has already ended, so you cannot start or continue agents.", "End your turn.");
    if (this.replacementInFlight(own)) {
      throw refuse("Your owner has replaced your task, so nothing more can be started for the old one.", "End your turn now. The new assignment will arrive as a message.");
    }
    if (own.report) {
      throw refuse("You have already reported on your task, so you cannot start more work for it.", "End your turn now. If more work is needed, your owner will give it to you.");
    }
    return own;
  }

  /**
   * Gọi lúc ghi một agent vừa tạo xong trên host. Trong lúc nó được tạo, người giao có thể đã bị dừng hoặc bị đổi việc:
   * khi đó không ai còn chờ agent này, nên nó không được ghi nhận (và bị dừng trên host) thay vì thành agent mồ côi.
   */
  private requireStillOwning(caller: SessionRow, own: RequestRow | null, operation: string): void {
    const owner = this.ledger.getSession(caller.id);
    const current = this.ledger.openRequestOf(caller.id);
    if (owner && owner.closedAt === null && (!own || (current?.id === own.id && current.ticket === own.ticket && current.taskAt === own.taskAt))) return;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: "Your task ended or was replaced while the agent was being started, so the agent was not started.",
      nextAction: "End your turn.",
    });
  }

  /**
   * Agent mới được gắn dưới phiên host của người giao. Phiên host đó đang bị thay (D54) thì chưa giao được:
   * agent tạo ra lúc này có thể bị host dừng cùng phiên cũ.
   */
  private requireSettledHost(caller: SessionRow, operation: string): void {
    if (!this.renewing.has(caller.id) && this.ledger.getSession(caller.id)?.hostSessionId === caller.hostSessionId) return;
    throw new TroperoError({
      category: "agent_busy",
      operation,
      message: `${caller.handle ?? caller.id} is being moved to a new session, so no agent can be started for it right now.`,
      nextAction: "Delegate again in a moment. If you were asked for a handoff note, write it instead and end your turn.",
    });
  }

  /**
   * Ba trần của việc giao (D25): số agent cùng lúc của một chủ, số agent cùng mở trong cả cây, và số lần giao trong một nhiệm vụ.
   * Phiên đang được tạo chưa có trong sổ cái nhưng đã chiếm chỗ: nhiều lời gọi song song không vượt được trần.
   */
  private requireCapacity(caller: SessionRow, own: RequestRow | null, operation: string): void {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "agent_busy", operation, message, nextAction });
    const reserved = [...this.starting.values()];
    const active = this.openAgents(caller.id);
    const starting = reserved.filter((entry) => entry.ownerId === caller.id).length;
    if (active.length + starting >= this.limits.maxActiveAgents) {
      throw refuse(
        active.length > 0
          ? `You already have ${active.length + starting} agents working, which is the limit: ${active.map((agent) => agent.handle).join(", ")}${starting > 0 ? `, and ${starting} still starting` : ""}.`
          : `You already have ${starting} agents starting, which is the limit.`,
        "Do other work or end your turn; delegate more once a result has arrived.",
      );
    }
    const rootId = this.rootOf(caller.id);
    const inTree = this.subtree(rootId).filter((id) => this.ledger.openRequestOf(id) !== null).length + reserved.filter((entry) => entry.rootId === rootId && entry.ownerId !== null).length;
    if (inTree >= this.limits.maxTreeAgents) {
      throw refuse(
        `${inTree} agents are already working under ${this.ledger.getSession(rootId)?.handle ?? "the lead"}, counting the agents of your agents, which is the limit for one tree.`,
        "Wait for a result to arrive, or do this part yourself.",
      );
    }
    if (!own) return;
    const given = this.ledger.countRequestsBy(caller.id, own.taskAt) + starting;
    if (given >= this.limits.maxDelegationsPerTask) {
      throw refuse(`You have already delegated ${plural(given, "time", "times")} on this task, which is the limit.`, 'Do the rest yourself, or report what is left under "gaps".');
    }
  }

  /**
   * Xét và trả về làn ghi của một agent sắp nhận việc (D27). Loại agent không sửa file thì không có làn (`null`).
   * Loại sửa file mà không được cho `writes` thì giữ cả thư mục làm việc. Làn phải nằm trong làn của chính người giao,
   * và không chồng lên làn của agent nào khác còn làm việc trong cùng cây. `exceptId`: agent đang được giao lại, làn cũ của nó không tính.
   */
  private claimLane(caller: SessionRow, own: RequestRow | null, definitionName: string | null, writes: string[] | null, exceptId: SessionId | null, operation: string): string[] | null {
    const definition = definitionName === null ? undefined : this.options.rosterFor(caller.cwd).definitions.get(definitionName);
    // Định nghĩa đã bị xoá từ lúc agent được tạo: coi như có sửa file, phía an toàn.
    const writer = !definition || definition.capabilities === null || definition.capabilities.includes("edit");
    const asked = writes && writes.length > 0 ? writes : null;
    if (!writer) {
      if (!asked) return null;
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${definitionName}" is a read-only agent type: it cannot change files, so it cannot be given "writes".`,
        nextAction: 'Leave out "writes", or use an agent type that edits files.',
      });
    }
    const lane = asked ? normalizeLane(asked, operation) : [WHOLE_DIRECTORY];
    // Phiên gốc giữ cả thư mục. Nhiệm vụ ghi từ trước khi có làn (`brief` trống) cũng vậy.
    const mine = own?.brief ? own.brief.writes : [WHOLE_DIRECTORY];
    if (!mine) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Your own task does not include changing files, so you cannot start an agent that changes files ("${definitionName}").`,
        nextAction: "Use a read-only agent type, or ask your owner with await_owner.",
      });
    }
    const outside = laneOutside(lane, mine);
    if (outside) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${outside}" is outside your own lane (${describeLane(mine)}). An agent you start can change only files that you may change yourself.`,
        nextAction: 'Give it paths inside your lane in "writes", or ask your owner with await_owner for a wider lane.',
      });
    }
    // Người giao và các cấp trên của nó không tính: làn của agent mới là phần họ nhường ra.
    const above = new Set<SessionId>([caller.id, ...this.ancestors(caller.id)]);
    // Agent đang được đổi làn và cây con của nó cũng không tính: làn của chúng nằm trong làn đang được thay.
    const below = new Set<SessionId>(exceptId ? this.subtree(exceptId) : []);
    const rootId = this.rootOf(caller.id);
    const holders: Array<{ handle: string; writes: string[] }> = [];
    for (const id of this.subtree(rootId)) {
      const held = above.has(id) || below.has(id) ? null : (this.ledger.openRequestOf(id)?.brief?.writes ?? null);
      if (held) holders.push({ handle: this.ledger.getSession(id)?.handle ?? id, writes: held });
    }
    for (const entry of this.starting.values()) {
      if (entry.rootId === rootId && entry.writes && !(entry.ownerId && below.has(entry.ownerId))) holders.push({ handle: entry.handle, writes: entry.writes });
    }
    for (const holder of holders) {
      const overlap = lanesOverlap(lane, holder.writes);
      if (!overlap) continue;
      throw new TroperoError({
        category: "agent_busy",
        operation,
        message: `Nothing was started: ${describeLane(lane)} overlaps the lane of ${holder.handle} (${describeLane(holder.writes)}), which is still working. Two agents may not change the same files at once.`,
        nextAction: asked
          ? `Give this agent paths that ${holder.handle} does not hold, or wait for ${holder.handle}'s result and then start it.`
          : `This agent type changes files and you gave no "writes", so it would hold the whole working directory. Name the files or directories it may change in "writes", away from ${holder.handle}'s, or wait for ${holder.handle}'s result.`,
      });
    }
    return lane;
  }

  /**
   * Giới hạn của một lời giao (D42): mọi giới hạn của nhiệm vụ người giao đang làm, nguyên văn, rồi tới phần người giao tự viết.
   * Một lệnh cấm ràng buộc cả cây con: giao việc không phải là đường vòng qua nó.
   */
  private limitsFor(own: RequestRow | null, written: string[]): string[] {
    return [...new Set([...(own?.brief?.constraints ?? []), ...written])];
  }

  /**
   * Lời của người mà một lần giao của `caller` phục vụ (D24). Phiên gốc: chép từ transcript của chính nó, nối vào bản đã ghi lần trước,
   * để tin cũ không mất khi transcript dài quá tầm đọc. Agent: chuyển tiếp đúng bản mà nhiệm vụ của nó đang mang, không tự chép gì.
   */
  private async intentFor(caller: SessionRow, own: RequestRow | null, typed: Said | null = null, options: { always?: boolean } = {}): Promise<IntentRow | null> {
    // `always`: bản bàn giao của chính phiên gốc cần lời của người kể cả khi việc chép cho agent đang tắt.
    if (this.limits.intentMaxChars <= 0 && !options.always) return null;
    if (own) return own.intentId === null ? null : this.ledger.getIntent(own.intentId);
    let transcript: TranscriptEntry[] = [];
    try {
      transcript = await this.host.readTranscript(caller.hostSessionId, { limit: this.transcriptLimit });
    } catch (error) {
      // Mất host thì không đọc được gì mới; lời đổi việc và lời tiếp tục vẫn xếp hàng được, với bản đã ghi lần trước.
      if (!(isTroperoError(error) && error.category === "host_unavailable")) throw error;
      if (!typed) return this.ledger.latestIntent(caller.id);
    }
    // Đọc bản ghi sau lần chờ ở trên: từ đây tới lúc ghi không còn `await`, nên một lần ghi chen giữa (lời gõ ở dòng lệnh) không bị đè mất.
    const latest = this.ledger.latestIntent(caller.id);
    // Mọi tin `user` không do tropero hay một agent khác gửi là lời của người.
    const said = transcript
      .filter((entry) => entry.role === "user" && !entry.viaAgent && entry.text.trim() !== "" && !entry.text.startsWith(SYSTEM_PREFIX) && !TROPERO_MARK.test(entry.text))
      .map((entry) => entry.text.trim());
    const before = latest ? parseIntent(latest) : { messages: [], dropped: 0 };
    const sealed = before.sealed ?? 0;
    // Chỉ tin nhắn của phiên host hiện tại so được với transcript: lời gõ ở dòng lệnh không nằm trong đó, tin đã niêm thì thuộc về transcript của phiên host trước.
    const chat = before.messages.slice(sealed).filter((entry) => typeof entry === "string");
    const all: Said[] = [...before.messages, ...said.slice(newFrom(chat, said)), ...(typed ? [typed] : [])];
    if (all.length === 0) return null;
    let size = 0;
    let from = all.length;
    while (from > 0 && size + saidText(all[from - 1] as Said).length <= this.limits.intentStoreChars) size += saidText(all[--from] as Said).length;
    // Tin mới nhất luôn được giữ, kể cả khi một mình nó đã quá trần.
    const last = all.at(-1) as Said;
    const kept = from === all.length ? [withText(last, truncateMiddle(saidText(last), this.limits.intentStoreChars))] : all.slice(from);
    const cut = all.length - kept.length;
    const stillSealed = Math.min(kept.length, Math.max(0, sealed - cut));
    return this.ledger.recordIntent(caller.id, JSON.stringify({ messages: kept, dropped: before.dropped + cut, ...(stillSealed > 0 ? { sealed: stillSealed } : {}) }));
  }

  /** Niêm bản ghi lời của một phiên gốc lúc nó đổi phiên host: các tin đã ghi không còn được so với transcript. Gọi trong giao dịch chuyển phiên. */
  private sealIntent(rootId: SessionId): void {
    const latest = this.ledger.latestIntent(rootId);
    if (!latest) return;
    const { messages, dropped } = parseIntent(latest);
    this.ledger.recordIntent(rootId, JSON.stringify({ messages, dropped, sealed: messages.length }));
  }

  /** Toàn bộ bản ghi lời của một phiên gốc, cho bản bàn giao của chính nó: không cắt theo `intentMaxChars`. */
  private wholeIntent(row: IntentRow): IntentView {
    const { messages, dropped } = parseIntent(row);
    return { ref: `intent:${row.id}`, to: this.ledger.getSession(row.sessionId)?.handle ?? "the lead", text: renderIntent(messages), shortened: dropped > 0 };
  }

  /**
   * Lời người gõ ở dòng lệnh đi vào bản ghi lời của cây (B16): agent được giao sau đó thấy nó cùng với lời người nhắn cho phiên gốc.
   * `via` nói lời đó được gõ để làm gì, ví dụ `an answer to a question from scout-1`.
   */
  private async noteTyped(sessionId: SessionId, text: string, via: string): Promise<void> {
    const root = this.ledger.getSession(this.rootOf(sessionId));
    if (root && root.closedAt === null && text.trim() !== "") await this.intentFor(root, null, { text: text.trim(), via });
  }

  /**
   * Lời của người như các agent trong cây chứa `handle` nhận nó, đọc mới từ transcript của phiên gốc.
   * `null`: người chưa nói gì với phiên gốc, hoặc việc chép lời đang tắt (`intentMaxChars` bằng 0).
   */
  async intentOf(handle: string): Promise<IntentView | null> {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "invalid_request", operation: "orchestrator.intentOf", message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    // Phiên gốc đã đóng thì transcript có thể không còn: in bản đã ghi lần cuối.
    const intent = root.closedAt === null ? await this.intentFor(root, null) : this.limits.intentMaxChars > 0 ? this.ledger.latestIntent(root.id) : null;
    return intent ? this.viewOfIntent(intent) : null;
  }

  /** Phần lời của người được chép thẳng vào một lời giao: tin mới trước, tới `intentMaxChars`. Phần còn lại đọc bằng `read_evidence`. */
  private viewOfIntent(row: IntentRow): IntentView {
    const { messages, dropped } = parseIntent(row);
    let size = 0;
    let from = messages.length;
    while (from > 0 && size + saidText(messages[from - 1] as Said).length <= this.limits.intentMaxChars) size += saidText(messages[--from] as Said).length;
    const fits = from < messages.length;
    const last = messages.at(-1) ?? "";
    const text = fits ? renderIntent(messages, from) : renderIntent([...messages.slice(0, -1), withText(last, truncateMiddle(saidText(last), this.limits.intentMaxChars))], messages.length - 1);
    return { ref: `intent:${row.id}`, to: this.ledger.getSession(row.sessionId)?.handle ?? "the lead", text, shortened: dropped > 0 || from > 0 || !fits };
  }

  /** Ví dụ `result:scout-1#4`: agent viết ra nó và số thứ tự toàn cục, không tái dùng. */
  private refOf(result: ResultRow): string {
    return `result:${this.ledger.getSession(result.sessionId)?.handle ?? result.sessionId}#${result.index}`;
  }

  /** Kết quả đứng sau một tham chiếu mà `callerId` được đọc. Không tồn tại và không được đọc trả cùng một lỗi. */
  private resolveResult(callerId: SessionId, ref: string, operation: string): { result: ResultRow; ref: string } {
    const match = RESULT_REF.exec(ref.trim());
    if (!match) {
      throw new TroperoError({ category: "invalid_request", operation, message: `"${ref}" is not a result ref.`, nextAction: 'A result ref looks like "result:scout-1#4".' });
    }
    const result = this.ledger.findResultByIndex(Number(match[2]));
    if (!result || this.refOf(result) !== ref.trim() || !this.ledger.canReadResult(callerId, result.id)) {
      throw new TroperoError({
        category: "target_not_found",
        operation,
        message: `You have no result "${ref}".`,
        nextAction: "Use a ref exactly as it appears on a result you received or on an attachment of your task.",
      });
    }
    return { result, ref: ref.trim() };
  }

  /**
   * Kiểm và dựng phần đính kèm của một lần giao việc. Mỗi mục là một đường dẫn file hoặc một tham chiếu kết quả.
   * Một mục hỏng thì từ chối cả lần giao, nêu đủ mọi mục hỏng: agent không bao giờ bắt đầu với bộ tài liệu thiếu.
   */
  private attach(caller: SessionRow, files: string[], operation: string, canRead: boolean): { items: Attachment[]; text: string } {
    if (files.length === 0) return { items: [], text: "" };
    const items: Attachment[] = [];
    const lines: string[] = [];
    const problems: string[] = [];
    for (const entry of [...new Set(files)]) {
      if (entry.startsWith("result:")) {
        try {
          const { result, ref } = this.resolveResult(caller.id, entry, operation);
          items.push({ kind: "result", target: result.id });
          lines.push(this.renderAttachedResult(result, ref, canRead));
        } catch (error) {
          problems.push(`${entry}: ${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      const file = path.resolve(caller.cwd, entry);
      let stat;
      try {
        stat = statSync(file);
      } catch {
        problems.push(`${entry}: no such file (looked for ${file})`);
        continue;
      }
      if (!stat.isFile()) problems.push(`${entry}: not a file; name the files one by one`);
      else if (stat.size > this.limits.attachmentMaxBytes) problems.push(`${entry}: ${formatBytes(stat.size)} is over the ${formatBytes(this.limits.attachmentMaxBytes)} limit`);
      else {
        items.push({ kind: "file", target: file });
        lines.push(`- \`${file}\` (file, ${formatBytes(stat.size)})`);
      }
    }
    if (problems.length > 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Nothing was started: ${problems.length} of ${files.length} attachments cannot be used.\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
        nextAction: 'Fix "files" and call again.',
      });
    }
    return { items, text: `# Attached\nRead these before you start.\n${lines.join("\n")}` };
  }

  private renderAttachedResult(result: ResultRow, ref: string, canRead: boolean): string {
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    const body = result.body.trim();
    const cut = body.length > this.limits.attachmentInlineChars;
    const claims = renderClaims(this.criteriaOf(result, request), result.claims?.gaps ?? null, this.limits.evidenceMaxChars);
    // Thân là lời của agent đã viết ra nó: không để nó đóng được khối này hay giả tin hệ thống trong lời giao của agent khác.
    const shown = body === "" ? "(the agent left no report)" : quoteAgentText(truncateMiddle(body, this.limits.attachmentInlineChars));
    const more = cut ? (canRead ? `\n[Shortened. Read all of it with read_evidence, ref "${ref}".]` : "\n[Shortened by tropero.]") : "";
    const cause = result.reason ? `, cause ${result.reason}` : "";
    return `- \`${ref}\`: the report of ${session?.handle ?? "an agent"} on "${request?.title ?? ""}" (status ${result.status}${cause}). It is that agent's account, not a verified fact.\n<attached-result ref="${ref}">\n${claims}${shown}${more}\n</attached-result>`;
  }

  /** Lời khai theo tiêu chí của một kết quả, ghép với nguyên văn tiêu chí trong lời giao. `null`: agent không khai theo tiêu chí. */
  private criteriaOf(result: ResultRow, request: RequestRow | null): CriterionView[] | null {
    if (!result.claims) return null;
    const claims = new Map(result.claims.criteria.map((claim) => [claim.id, claim]));
    return (request?.brief?.acceptance ?? []).map((text, index) => {
      const claim = claims.get(criterionId(index));
      return { id: criterionId(index), text, status: claim?.status ?? "not_checked", evidence: claim?.evidence ?? "" };
    });
  }

  /** Ví dụ `Used so far: 12 of 50 turns; 340k of 2.0M tokens; 14m of 8h. Another 1.2M tokens were read from cache.` */
  private describeUsage(request: RequestRow, target: SessionRow): string {
    const metered = this.host.capabilities(target.provider).usage !== "none";
    const uses = this.budgetOf(request).filter((use) => metered || use.what !== "tokens");
    const cache = request.cacheTokens > 0 ? ` Another ${formatTokens(request.cacheTokens)} tokens were read from cache.` : "";
    return `Used so far: ${uses.length > 0 ? uses.map((use) => use.text).join("; ") : `${request.turns} turns`}.${metered ? cache : " Tokens are not metered for this provider."}`;
  }

  /** Một câu hỏi hoặc một cảnh báo đang mở, dưới dạng một mục của hàng chờ. */
  private ladderItem(item: NoticeRow): InboxItem {
    const session = this.ledger.getSession(item.sessionId);
    const handle = session?.handle ?? item.sessionId;
    const owner = this.ledger.getSession(item.ownerId)?.handle ?? null;
    const asked = item.kind !== "alert";
    const needsYou = item.humanAt !== null;
    const told = `Delivered to ${owner ?? "its owner"}${item.reminders > 0 ? ` and repeated ${plural(item.reminders, "time", "times")}` : ""}`;
    const stop = `tropero stop ${handle}`;
    return {
      kind: asked ? "question" : "alert",
      subject: item.subject,
      session: handle,
      tree: (session && this.ledger.getSession(session.treeId)?.handle) ?? handle,
      owner,
      title: this.ledger.getRequest(item.requestId)?.title ?? "",
      what: asked ? `${handle} is waiting for an answer${owner ? ` from ${owner}` : ""}` : `An alert about ${handle} (${item.subject ?? "alert"}) is open`,
      text: item.body,
      done: needsYou
        ? `${told}; nobody ${asked ? "answered" : "acted on it"}, and no level is left below you.`
        : `${told}${item.escalations > 0 ? ", then raised above it" : ""}. It reaches you only if nobody below deals with it.`,
      // Cảnh báo do tropero viết: không trả lời được, chỉ xem agent rồi xử lý.
      next: asked ? [`tropero answer ${handle} "<your answer>"`, stop] : [...(owner ? [`tropero call ${owner} inspect_agent '{"agent":"${handle}"}'`] : []), stop],
      since: item.createdAt,
      waitingMs: this.clock.now() - item.createdAt,
      needsYou,
    };
  }

  /** `rootId` và mọi hậu duệ còn mở, con trước cha sau. */
  private subtree(rootId: SessionId): SessionId[] {
    return [...this.ledger.childrenOf(rootId).flatMap((child) => this.subtree(child)), rootId];
  }

  /**
   * Các định nghĩa mà một phiên được giao việc (D25). Lead: mọi định nghĩa đang bật. Agent: các tên trong `agents` của định nghĩa
   * của chính nó. Phiên đã ở độ sâu tối đa thì không được giao cho ai.
   */
  private delegableFor(identity: Identity): AgentDefinition[] {
    if (identity.depth >= this.limits.maxAgentDepth) return [];
    const definitions = this.options.rosterFor(identity.cwd).definitions;
    const enabled = (definition: AgentDefinition | undefined): definition is AgentDefinition => definition?.enabled === true;
    if (identity.role === "lead") return [...definitions.values()].filter(enabled);
    if (identity.role !== "agent" || identity.definition === null) return [];
    return (definitions.get(identity.definition)?.agents ?? []).map((name) => definitions.get(name)).filter(enabled);
  }

  /** Tên các loại agent in vào lời giao. File định nghĩa hỏng thì coi như không có: tool cũng không được liệt kê cho agent khi đó. */
  private delegatesOf(identity: Identity): string[] {
    try {
      return this.delegableFor(identity).map((definition) => definition.name);
    } catch {
      return [];
    }
  }

  private resolveDefinition(caller: SessionRow, name: string, operation: string): AgentDefinition {
    const available = this.delegableFor(this.identityOf(caller));
    if (available.length === 0) {
      throw new TroperoError({
        category: "not_authorized",
        operation,
        message: "This session may not start agents.",
        nextAction:
          caller.role !== "lead"
            ? "Do this part of the work yourself, or list it under gaps in your report."
            : caller.mode === "orchestrate"
              ? 'Tell the user that no agent type is available to this session; "tropero definitions" shows the definitions.'
              : "Do this part of the work yourself.",
      });
    }
    const definition = available.find((candidate) => candidate.name === name);
    if (!definition) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `There is no agent type named "${name}" that you can start.`,
        nextAction: `Use one of: ${available.map((candidate) => candidate.name).join(", ")}.`,
      });
    }
    return definition;
  }

  /** Tool của một phiên. Agent được giao việc tiếp thì có thêm đúng bộ tool của một chủ. */
  private toolsOf(identity: Identity, owns = false): ToolDefinition[] {
    if (identity.role !== "agent" && identity.role !== "lead") return [];
    const own = identity.role === "agent" ? AGENT_TOOLS : [];
    // Agent còn agent con mà không còn được giao tiếp (định nghĩa hay trần độ sâu vừa đổi): vẫn phải trả lời, xem và dừng được chúng.
    const keeping = owns ? [...own, ...OWNER_TOOLS.filter((tool) => !own.some((mine) => mine.name === tool.name))] : own;
    let roster: string;
    try {
      const available = this.delegableFor(identity);
      if (available.length === 0 && identity.role === "agent") return keeping;
      roster = available.map((definition) => `- ${definition.name}: ${definition.description ?? "(no description)"}`).join("\n");
    } catch (error) {
      if (identity.role === "agent") return keeping;
      // File định nghĩa hỏng: Lead vẫn thấy tool, để lời gọi trả về đúng lỗi của file đó.
      roster = `(agent definitions failed to load: ${error instanceof Error ? error.message : String(error)})`;
    }
    const names = new Set(own.map((tool) => tool.name));
    return [...own, delegateTool(roster, this.limits.maxActiveAgents, this.modelChoices), ...OWNER_TOOLS.filter((tool) => !names.has(tool.name))];
  }

  /** Agent của một chủ còn nhiệm vụ đang mở. `blocked`: đang chờ chủ trả lời. */
  private openAgents(ownerId: SessionId): Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> {
    const open: Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> = [];
    for (const childId of this.ledger.childrenOf(ownerId)) {
      const request = this.ledger.openRequestOf(childId);
      if (!request) continue;
      open.push({
        id: childId,
        handle: this.ledger.getSession(childId)?.handle ?? childId,
        title: request.title ?? "",
        blocked: this.ledger.openQuestion(childId) !== null,
      });
    }
    return open;
  }

  private viewOf(result: ResultRow): ResultView {
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    return {
      handle: session?.handle ?? result.sessionId,
      definition: session?.definition ?? null,
      model: this.modelChoices.length > 0 ? (session?.provider ?? null) : null,
      title: request?.title ?? "",
      status: result.status,
      body: result.body,
      detail: result.detail,
      reason: result.reason,
      ref: this.refOf(result),
      handoff: this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow)),
      resumable: endedCleanly(result),
      contextTokens: result.contextTokens,
      criteria: this.criteriaOf(result, request),
      gaps: result.claims?.gaps ?? null,
    };
  }

  private viewOfNotice(notice: NoticeRow, recipientId: SessionId): NoticeView {
    const session = this.ledger.getSession(notice.sessionId);
    const view: NoticeView = {
      kind: notice.kind,
      handle: session?.handle ?? notice.sessionId,
      definition: session?.definition ?? null,
      title: this.ledger.getRequest(notice.requestId)?.title ?? "",
      body: notice.body,
      ...(notice.subject ? { subject: notice.subject } : {}),
    };
    if ((notice.kind === "question" || notice.kind === "alert") && notice.reminders > 0) return { ...view, reminders: notice.reminders, waitingMs: this.clock.now() - notice.createdAt };
    if (notice.kind !== "escalation") return view;
    // Người nhận chỉ điều khiển được agent trực tiếp của mình: tìm agent đó trên đường từ agent được nói tới đi lên.
    const open = notice.subject ? this.ledger.openAlert(notice.sessionId, notice.subject) : this.ledger.openQuestion(notice.sessionId);
    let via = this.ledger.ownerOf(notice.sessionId);
    while (via && this.ledger.ownerOf(via) !== recipientId) via = this.ledger.ownerOf(via);
    return {
      ...view,
      waitingMs: this.clock.now() - (open?.createdAt ?? notice.createdAt),
      owner: this.ledger.getSession(this.ledger.ownerOf(notice.sessionId) ?? notice.sessionId)?.handle ?? "its owner",
      via: via ? (this.ledger.getSession(via)?.handle ?? via) : "",
    };
  }

  private describeDelegation(delegation: Delegation, title: string): string {
    const lines = [
      `Accepted: ${delegation.handle} (${delegation.definition} on ${delegation.provider}${delegation.thinking ? `, reasoning ${delegation.thinking}` : ""}) is now working on "${title}".`,
      "Its result will arrive in this conversation as a message when it finishes. Do not poll or wait in a loop: delegate more work, continue with something else, or end your turn.",
    ];
    if (delegation.writes) {
      lines.push(`It may change files in ${describeLane(delegation.writes)}. Until it finishes, no other agent can be given those files, so do not change them yourself either.`);
    }
    for (const field of delegation.unsupported) {
      lines.push(
        field.field === "capabilities" && !delegation.writes
          ? `Note: ${field.reason}, so nothing stops this read-only agent from changing files or running commands, and it holds no lane. It has been told not to change any files.`
          : `Note: the "${field.field}" setting of this agent type is not enforced for this agent (${field.reason}).`,
      );
    }
    return lines.join("\n");
  }
}

const STATE_NOTES: Record<AgentState, string> = {
  working: "working",
  waiting: "waiting for the agents it started",
  blocked: "paused, waiting for your answer",
  settling: "finished; its result is about to be delivered",
  lost: "lost; a failure report is about to be delivered",
  unknown: "unknown; the agent host is unreachable",
};

/** Ví dụ một dòng: `- scout-3 (scout) "Map the auth module": working, 2m`. */
export function describeAgents(agents: AgentView[]): string {
  if (agents.length === 0) return "No agents are working for you.";
  const lines = agents.map((agent) => {
    const question = agent.question ? `\n  Its question: ${quoteAgentText(truncateMiddle(agent.question.replaceAll(/\s+/g, " "), 300))}` : "";
    return `- ${agent.handle} (${agent.definition ?? "agent"}) "${agent.title}": ${STATE_NOTES[agent.state]}, ${describeAge(agent.ageMs)}${question}`;
  });
  const blocked = agents.some((agent) => agent.state === "blocked");
  const footer = blocked
    ? "Answer a paused agent with reply_agent. Results arrive as messages."
    : "Results arrive as messages; there is nothing to do until then.";
  return `${agents.length === 1 ? "1 agent" : `${agents.length} agents`}:\n${lines.join("\n")}\n${footer}`;
}

/** Biên nhận dừng: nói rõ agent nào đã dừng, agent nào chưa, và agent bị dừng đã nói gì sau cùng. */
function describeStop(agent: string, report: StopReport, maxChars: number): ToolResult {
  const lines: string[] = [];
  if (report.stopped.includes(agent)) {
    const others = report.stopped.filter((handle) => handle !== agent);
    lines.push(`Stopped ${agent}${others.length > 0 ? ` and the agents it had started (${others.join(", ")})` : ""}. No result message will arrive for a stopped agent.`);
    lines.push(report.lastMessage.trim() === "" ? `${agent} had not written a message in its last turn.` : `The last message of ${agent}:\n${quoteAgentText(truncateMiddle(report.lastMessage.trim(), maxChars))}`);
    if (report.ref) lines.push(`What it had done is kept as ${report.ref}: pass that ref to resume_agent to continue this agent, or put it in "files" of delegate_agent to hand it to another.`);
    return { text: lines.join("\n") };
  }
  lines.push(...stopFailures(report), `${agent} is still running. Try stop_agent again in a moment.`);
  return { isError: true, text: lines.join("\n") };
}

/** Một lần dừng không trọn: ai chưa dừng được và vì sao, ai đã dừng. */
function stopFailures(report: StopReport): string[] {
  return [
    ...report.failed.map((failure) => `Could not stop ${failure.handle}: ${failure.reason}`),
    ...(report.kept.length > 0 ? [`Left running because an agent below it could not be stopped: ${report.kept.join(", ")}.`] : []),
    ...(report.stopped.length > 0 ? [`Stopped: ${report.stopped.join(", ")}.`] : []),
  ];
}

/** Lỗi viết cho agent đọc: chuyện gì xảy ra và nên làm gì tiếp. */
export function describeError(error: unknown): string {
  if (isTroperoError(error)) {
    if (error.category === "internal_failure") return `tropero failed internally: ${error.message}`;
    return error.nextAction ? `${error.message}\n${error.nextAction}` : error.message;
  }
  return `tropero failed internally: ${error instanceof Error ? error.message : String(error)}`;
}

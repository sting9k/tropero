import type { Clock } from "@tropero/core";
import type { Roster } from "@tropero/definitions";
import type { HostAdapter } from "@tropero/host";
import type { LeadMode, Ledger, NoticeKind, NoticeState, OutboxState, ResultStatus, SeatRole, SessionRole, TreeCounter } from "@tropero/ledger";
import type { Outbox } from "@tropero/runtime";
import type { CriterionView } from "./messages.ts";

/** Các chế độ của Lead. */
export const LEAD_MODES: readonly LeadMode[] = ["flexible", "orchestrate"];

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
  /** Số phân công đang mở nhiều nhất của một dự án (D82): mỗi cái là một Lead, một worktree và một trần cây. */
  maxOpenAssignments: number;
  /** Số lần nộp bị trả về liền nhau của một phân công thì Manager được báo (D75). */
  submitMaxReturns: number;
  /** Lead mang phân công đứng yên chừng này giây, không agent nào còn việc và không lần nộp nào đang chờ, thì Manager được báo (D88). 0: tắt. */
  idleReportSeconds: number;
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
  /** Một tin được gửi tối đa chừng này lần; không lần nào có biên nhận thì người nhận bị coi là không giao được (D62). */
  deliveryMaxAttempts: number;
  /** Số ký tự tối đa của một thư giữa hai ghế (D59). */
  mailMaxChars: number;
  /** Số thư của một ghế gửi được nằm chờ một ghế nhận; thư kế tiếp bị từ chối tới khi ghế nhận đọc bớt. */
  mailMaxWaiting: number;
  /** Số thư một ghế gửi được trong một giờ. */
  mailPerHour: number;
  /** Thư gửi sang máy khác chưa tới sau chừng này giờ thì ghế gửi được báo một lần (D112). Thư không có hạn: nó vẫn nằm chờ. */
  remoteMailNoticeHours: number;
  /** Token vào cộng ra mà mọi phiên cùng được dùng trong một ngày theo giờ máy (D107); 0 là tắt. Chạm trần thì không việc mới nào được nhận. */
  environmentTokensPerDay: number;
  /** Số câu một ghế giám sát được để mở với người cùng lúc (D104); câu kế tiếp bị từ chối. */
  askMaxOpen: number;
  /** Số việc một phiên được để chờ người duyệt cùng lúc (D103); lời xin kế tiếp bị từ chối. */
  approvalMaxOpen: number;
  /** Một việc do một phiên xin chờ người duyệt lâu nhất chừng này giờ, rồi hết hạn mà không gì được làm (D103). */
  approvalExpireHours: number;
  /** Số ghế (Lead, Manager, Chief) đang mở mà từ đó Chief không mở thêm được ghế nào (D100). Lệnh của chính người không bị chặn. */
  maxOpenSeats: number;
  /**
   * Thời gian hoạt động của một nhiệm vụ được cộng theo từng vòng xử lý, mỗi lần tối đa chừng này. Một quãng dài hơn
   * giữa hai vòng nghĩa là máy đã ngủ hoặc tropero đã tắt, không phải agent đã làm việc suốt quãng đó.
   * Phải dài hơn chu kỳ quét (`sweepMs`), nếu không trần thời gian đếm thiếu.
   */
  activeStepMaxMs: number;
}

/**
 * Trần token theo ngày của cả môi trường (D107). `limit`: trần của hôm nay kể cả phần người cho thêm; `null` khi tắt.
 * `closed`: cửa nhận việc đang đóng tới `reopensAt`. `exposure`: phần các agent đang làm còn có thể dùng thêm theo trần của chính
 * chúng; `null` khi không trần nào chặn.
 */
export interface DayBudgetView {
  day: string;
  limit: number | null;
  added: number;
  used: number;
  state: "open" | "warned" | "closed";
  reopensAt: number;
  exposure: number | null;
}

/**
 * Một thứ đang chờ được xử lý, nhìn từ phía người (D39): một câu hỏi hay một cảnh báo trên thang, trần token của một cây, hoặc một Lead nên đổi phiên.
 * Ví dụ: `{ kind: "question", session: "scout-1", tree: "lead-1", what: "scout-1 is waiting for an answer from lead-1", … }`.
 */
/** Việc làm được ngay trên một mục của hàng chờ mà không cần gõ lệnh (D123). `confirm`: chuỗi người phải gõ lại để duyệt. */
export type InboxAct = { kind: "decide"; id: number; confirm: string | null } | { kind: "answer"; agent: string };

export interface InboxItem {
  /**
   * `budget`: cây gần chạm trần token (`subject` là `warned`) hoặc đã chạm và bị dừng (`stopped`); hoặc cả môi trường gần chạm
   * hay đã chạm trần ngày (`environment_warned`, `environment_closed`; khi đó `session` và `tree` là `environment`).
   * `renew`: context của phiên gốc đã lớn tới mức nên đổi phiên (D50).
   * `approval`: một việc chỉ người quyết được (D73); `subject` là loại việc, ví dụ `remove_worktree`.
   * `ask`: câu hỏi một Manager hay Chief gửi người bằng `ask_user` (D104).
   * `trigger`: sự kiện từ ngoài mà một nguồn đã không làm gì (D115); `subject` là mã lý do, ví dụ `per_day`.
   */
  kind: "question" | "alert" | "budget" | "renew" | "approval" | "ask" | "trigger";
  /** Tên của mục trong hàng chờ, không đổi chừng nào mục còn đó: nhịp gọi người đếm theo nó (D103). */
  key: string;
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
  /** Duyệt hay từ chối, hoặc trả lời, dưới dạng dữ liệu cho một giao diện có nút; `null`: mục này chỉ làm được bằng lệnh trong `next`. */
  act: InboxAct | null;
}

/** Kết quả một lần đổi phiên của Lead. */
export interface RenewReport {
  handle: string;
  role: SeatRole;
  provider: string;
  cwd: string;
  mode: LeadMode;
  /** Phiên host thứ mấy của ghế này. */
  generation: number;
  hostSessionId: string;
  /** Phiên host vừa bị thay. */
  replaced: string;
  /** Số agent của ghế còn nhiệm vụ đang mở; chúng chạy tiếp và báo kết quả về phiên mới. */
  agents: number;
  /** Bản bàn giao có ghi chú của phiên trước không; không thì `noteMissing` nói vì sao. */
  note: boolean;
  noteMissing: string | null;
}

/** Kết quả của `tropero close`: ghế đã nghỉ, và thứ chưa kịp tới nó, để người đọc thay. */
export interface CloseReport {
  handle: string;
  role: SeatRole;
  /** Phiên host của ghế. */
  hostSessionId: string;
  /** Lỗi của host khi dừng phiên đó; `null`: nó đã dừng. Ghế đã nghỉ trong sổ cái ở cả hai trường hợp. */
  stopError: string | null;
  /** Kết quả của các agent đã xong mà ghế chưa nhận: tham chiếu, agent, tên việc, trạng thái. */
  undelivered: Array<{ ref: string; agent: string; title: string; status: string }>;
  /** Thư các ghế khác gửi mà ghế này chưa đọc, cũ trước. */
  mail: Array<{ from: string; sentMs: number; body: string }>;
  /** Các ghế gửi còn mở, vừa được báo rằng thư của chúng không được đọc (D108). */
  mailTold: string[];
  /** Sự kiện của trigger đã gửi cho ghế này mà không có dấu hiệu nó đã đọc: chúng trở về hàng chờ của người (D116). */
  events: Array<{ trigger: string; type: string; author: string; title: string | null; url: string }>;
  /** Các ghế mà ghế này giám sát lúc nghỉ, và ghế chúng thuộc về từ giờ; `null`: không ai giám sát chúng nữa. */
  staff: string[];
  staffNow: string | null;
  /** Ghế là một Manager: việc đang đứng của dự án lúc nó nghỉ, mỗi mục một dòng (D89). Việc ở lại với dự án. */
  standing: string[];
  /** Ghế là Lead của một phân công (D69): phân công kết thúc cùng nó, và đây là việc gỡ worktree đã đi tới đâu. */
  work?: WorkEnd;
}

/**
 * Việc gỡ một worktree đã đi tới đâu (D72).
 * - `removed`: thư mục và nhánh đã gỡ; `keptRef` là ref giữ các commit chưa nằm trong nhánh đích, nếu có.
 * - `approval`: còn thứ sẽ mất (`losing`), nên chờ người quyết mục số `approval`.
 * - `kept`: người đã từ chối, worktree ở lại.
 * - `busy`: còn phiên mở trong thư mục; tropero tự thử lại.
 * - `failed`: Git báo lỗi; tropero tự thử lại.
 */
export type Retirement =
  | { state: "removed"; keptRef: string | null }
  | { state: "approval"; approval: number; losing: string[] }
  | { state: "kept" }
  | { state: "busy"; sessions: string[] }
  | { state: "failed"; reason: string };

/** Kết quả của `end_work`, và phần về phân công trong báo cáo của `tropero close` trên một Managed Lead. */
/** Một lần nộp đã có quyết định đang ở đâu trên đường vào nhánh đích (D75). */
export type Landing =
  /** Nhánh đích nay ở `commit`, và `head` (đầu nhánh đã nộp) là tổ tiên của nó. `checkout`: thư mục của người đã được tiến cùng. */
  | { state: "integrated"; target: string; head: string; commit: string; merged: boolean; checkout: string | null }
  /** Chờ người: `user` là dự án đòi người duyệt, `checkout` là nhánh đích đang mở ở một thư mục có thay đổi. */
  | { state: "approval"; approval: number; why: "user" | "checkout"; target: string }
  /** Nhánh đích đã đổi từ lúc xét: lần nộp được xét lại trên nhánh đích mới, quyết định còn nguyên. */
  | { state: "rechecking"; target: string }
  /** Bị trả về Lead; `reason` thuộc tập đóng của D75. */
  | { state: "returned"; reason: string }
  /** Người dừng Lead của việc này trước khi nhánh đích được ghi (D102): quyết định còn nguyên, tropero làm tiếp khi Lead chạy lại. */
  | { state: "halted"; target: string }
  /** Git báo lỗi; tropero tự thử lại. */
  | { state: "failed"; reason: string };

/** Câu trả lời của `submit_work`. */
export interface Submitted {
  handle: string;
  branch: string;
  target: string;
  head: string;
  /** Làn của phân công; `null` khi không đặt. */
  lane: string[] | null;
  /** Tên các cổng của dự án ở nhánh đích lúc nộp; `null` khi file khai báo không đọc được. */
  gates: string[] | null;
  /** Lần nộp trước chưa có kết cục đã bị thay bằng lần này. */
  replaced: boolean;
}

/** Câu trả lời của `integrate_branch`. */
export interface Integration {
  handle: string;
  title: string;
  branch: string;
  landing: Landing;
}

/** Kết cục của một quyết định của người (D73). */
export type Decision =
  | { kind: "remove_worktree"; id: number; approved: boolean; what: string; outcome: Retirement }
  | { kind: "integrate"; id: number; approved: boolean; what: string; work: { handle: string; branch: string }; landing: Landing }
  /**
   * Việc một phiên đã xin (D103). `request`: loại việc, ví dụ `prepare_repository`. `running`: người đã duyệt và việc còn đang chạy;
   * kết cục tới phiên đã xin, và `tropero approve <số>` lần nữa in nó ra. `askedBy` là `null` với mục tropero tự đặt cho một sự
   * kiện từ ngoài (D115): không phiên nào chờ kết cục.
   */
  | { kind: "request"; request: string; id: number; approved: boolean; what: string; askedBy: string | null; state: "denied" | "done" | "failed" | "running"; outcome: string | null };

/** Một ghế trong báo cáo của một lần dừng (D102). */
export interface HaltNode {
  handle: string;
  role: SeatRole;
  /** `already_halted`: ghế đã bị dừng từ trước lần này, và giữ mốc cũ. */
  state: "halted" | "already_halted";
  /** Host không huỷ được lượt đang chạy của ghế: lý do. Ghế vẫn bị dừng trong sổ cái, nên mọi tool của nó bị từ chối. */
  turnKept: string | null;
  /** Agent của ghế đã bị dừng từ lúc ghế bị dừng; và agent mà host không chịu dừng. */
  stopped: string[];
  running: string[];
}

/** Kết cục của một lần dừng: một dòng cho mỗi ghế trong phạm vi, cấp trên trước cấp dưới. */
export interface HaltReport {
  nodes: HaltNode[];
}

export interface ResumeReport {
  /** Các ghế vừa được cho chạy lại, cấp trên trước cấp dưới. */
  resumed: string[];
}

export interface WorkEnd {
  handle: string;
  title: string;
  /** Nhánh của phân công và nhánh đích, tên ngắn. */
  branch: string;
  target: string | null;
  path: string;
  outcome: Retirement;
}

/** Thứ tầng Manager cần ngoài sổ cái và host (G9). Bỏ trống thì không Manager nào có tool giao việc. */
export interface WorkOptions {
  /** Thư mục của tropero trên máy này, ví dụ `~/.tropero`: worktree nằm dưới `worktrees/`, log của lệnh `setup` dưới `logs/`. */
  dir: string;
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
  /** Giữ nội dung của tin đã giao và các thao tác đã xong chừng này rồi dọn. Mặc định bảy ngày. */
  retentionMs?: number;
  /** Giữ phần thân của nhiệm vụ đã xong, thư và bản ghi lời chừng này rồi bỏ, để lại dòng (D64). Mặc định 90 ngày; 0: giữ mãi. */
  expireAfterMs?: number;
  clock?: Clock;
  limits?: Partial<OrchestratorLimits>;
  /**
   * Khi provider không thực hiện được một trường của định nghĩa (ví dụ Pi không giới hạn được tool):
   * `drop` (mặc định) vẫn chạy và báo rõ cho chủ; `fail` từ chối giao việc.
   */
  onUnsupported?: "fail" | "drop";
  /** Tầng Manager (G9): giao việc cho Lead trong worktree riêng. Bỏ trống: tắt, ví dụ khi Git trên máy quá cũ (D81). */
  work?: WorkOptions;
  /**
   * Dự án (theo khoá của D57) đã được người tin chưa (D80). Chưa thì `.tropero/project.json` của nó không được đọc, không lệnh nào
   * trong đó chạy, và Chief không mở được ghế nào ở đó (D100). Bỏ trống: không dự án nào được tin.
   */
  trusted?: (project: string) => boolean;
  /** Ghi một dự án vào danh sách người đã tin. Chỉ được gọi sau khi người duyệt một mục nói rõ điều đó: repo mới do tropero tạo (D101). */
  trust?: (project: string) => void;
  /** Bỏ một dự án khỏi danh sách người đã tin: khoá của nó sắp thuộc về một repo vừa lấy về, thứ người chưa xem (D101). */
  distrust?: (project: string) => void;
  /** Nhà của tropero: sổ cái, định nghĩa agent, worktree. Không repo nào được dựng trong đó (D101). Bỏ trống: không chỗ nào bị cấm vì lý do này. */
  home?: string;
  /** Sau khi duyệt một việc do một phiên xin, lệnh của người chờ kết cục lâu nhất chừng này; việc dài hơn chạy tiếp ở nền (D103). Mặc định 20 giây. */
  approveWaitMs?: number;
  /**
   * Provider và chế độ của Lead mà tropero mở thay một ghế giám sát: Lead nhận việc của một Manager (D83) và Lead do Chief mở
   * (D100). Bỏ trống: provider của ghế đó, chế độ `flexible`.
   */
  lead?: { provider?: string | null; mode?: LeadMode };
  /** Kênh peer giữa các ghế cùng vai (D61). Mặc định tắt: khi đó không phiên nào thấy `list_peers` và `message_peer`. */
  peers?: boolean;
  /**
   * Kênh peer sang tropero ở máy khác (D111): `enabled` là khoá `peers.remote`, và chỉ có nghĩa khi `peers` bật và có `home`
   * (hộp thư nằm ở `<home>/mailbox`). `name`: tên máy này tự xưng với máy khác; `null`: mấy ký tự đầu của id host.
   */
  remote?: { enabled: boolean; name: string | null; everyMs?: number };
  /**
   * Trigger từ ngoài (D114, D115): các nguồn người đã khai, đọc mới ở mỗi lần gọi, và bí mật của từng nguồn. Không có: cửa nhận
   * từ chối mọi lần giao.
   */
  triggers?: { sources(): TriggerSource[]; secretOf(name: string): string | null };
  /**
   * Phiên người tự mở trong app của host (D121, D122): provider mà phiên như vậy được gắn tool, theo tên host gọi, ví dụ `claude`.
   * Bỏ trống hoặc rỗng: không phiên nào được gắn. `onAdopted`: một phiên như vậy vừa thành Lead.
   */
  attach?: { providers: readonly string[]; secret: string; onAdopted?: (seat: { handle: string; cwd: string; provider: string }) => void };
  /** Model mà Lead và agent được chọn cho từng lần giao, dạng `provider/model` (D52). Rỗng (mặc định): không có lựa chọn nào. */
  modelChoices?: readonly string[];
  /** Số agent nhiều nhất mà một lần giao được mở cho cùng một việc (D79): 1 (mặc định, tắt), 2 hoặc 3. */
  candidates?: number;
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
  /** Cấu hình của provider này đọc token MCP của phiên từ biến môi trường mang tên này (D109). */
  mcpTokenEnv?: string;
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
  /** Ứng viên đã xong của một nhóm chưa có bảng: kết quả của nó không đi riêng (D91). */
  compared?: true;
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
  /** Vai của ghế đứng đầu cây (D56). */
  role: SeatRole;
  /** Dự án của ghế đó (D57). */
  project: string | null;
  /** Ghế đang giám sát ghế này, và các ghế nó đang giám sát (D58); đều suy ra từ các ghế đang mở. */
  supervisor: string | null;
  staff: string[];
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

/** Một dự án trong bản đọc môi trường (G10): những gì host và sổ cái biết về nó. */
export interface EnvironmentProject {
  /** Khoá dự án (D57), ví dụ `/work/shop/.git`. */
  key: string;
  name: string;
  /** Thư mục để mở một ghế ở dự án này. */
  root: string;
  /** `folder`: thư mục không thuộc repo Git nào. `missing`: thư mục không còn trên đĩa. */
  kind: "git" | "folder" | "missing";
  /** Người đã tin dự án này (D80). */
  trusted: boolean;
  /** Các ghế đang mở. `work`: tên việc một Manager đã giao cho Lead này. `agents`: số agent còn mở của nó. */
  seats: Array<{ handle: string; role: SeatRole; state: string; supervisor: string | null; agents: number; work: string | null }>;
  /** Việc Manager đã giao còn đứng mà không Manager nào đang mở giữ (D89), mỗi việc một dòng. */
  standing: string[];
}

/**
 * Một nguồn trigger như người khai bằng `tropero trigger add` (D115). Ví dụ:
 * `{ name: "issues", repo: "acme/shop", project: "/work/shop", on: ["issues.opened"], say: "Reproduce each new issue.", from: [], auto: false, perDay: 20, tokensPerDay: 20_000_000, provider: "claude/claude-sonnet-5-5" }`.
 */
export interface TriggerSource {
  name: string;
  /** Repo GitHub mà nguồn nghe, dạng `owner/name`. Lần giao từ repo khác bị bỏ qua. */
  repo: string;
  /** Thư mục dự án, đường dẫn tuyệt đối: việc từ nguồn này vào qua Manager của dự án đó. */
  project: string;
  /** Sự kiện nguồn nghe: một loại (`issues`) hoặc một loại kèm hành động (`issues.opened`). */
  on: string[];
  /** Lời dặn thường trực của người: lời duy nhất mang quyền của người trong mọi việc nguồn này gây ra. */
  say: string;
  /** Login được kích hoạt nguồn. Rỗng: người mà GitHub ghi là OWNER, MEMBER hay COLLABORATOR của repo. */
  from: string[];
  /** `false` (mặc định): mỗi sự kiện chờ người duyệt. `true`: người đã duyệt trước mọi sự kiện qua được cổng. */
  auto: boolean;
  /** Số sự kiện nhiều nhất nguồn nhận trong một ngày, và số token nhiều nhất các phiên của dự án dùng từ sự kiện đầu của ngày (0: không trần riêng). */
  perDay: number;
  tokensPerDay: number;
  /** Provider của Manager mà nguồn này mở, dạng `provider/model`. */
  provider: string;
}

/** Các nguồn trigger và việc chúng đã làm, cho `tropero trigger list`. */
export interface TriggerOverview {
  /** Số lần giao tới một tên nguồn không có, từ lúc daemon chạy. */
  unknown: number;
  /** Người đã dừng mọi ghế bằng `halt --all` và chưa cho chạy lại bằng `resume --all` (D119): nguồn tự chạy không mở ghế nào. */
  stopped: boolean;
  sources: Array<{
    source: TriggerSource;
    root: string;
    trusted: boolean;
    /** Manager đang mở của dự án: sự kiện kế tới nó. `null`: sự kiện kế mở một Manager. */
    manager: string | null;
    /** Hôm nay: số lần giao đã qua cổng, theo điều đã xảy ra với chúng. */
    today: { taken: number; asked: number; acted: number; held: number };
    tokensToday: number;
    /** Từ lúc daemon chạy: câu trả lời cho bên gửi và số lần, ví dụ `{ "taken": 2, "ignored:author": 5, "refused:bad_signature": 1 }`. */
    answers: Record<string, number>;
  }>;
}

/** Đường sang tropero ở các máy khác, cho `tropero status` (D111). `name`: tên máy này tự xưng; `null`: chưa nối được host lần nào. */
export interface RemoteLinks {
  enabled: boolean;
  name: string | null;
  machines: Array<{
    name: string;
    /** `calls`: máy này gọi sang được host đó. `called`: chỉ host đó gọi sang được máy này. */
    reach: "calls" | "called";
    /** Từ lần cuối nghe được tropero ở đó; `null`: chưa nghe được lần nào. */
    heardMs: number | null;
    quiet: boolean;
    seats: number;
    /** Thư và lời báo máy này gửi sang đó mà chưa có câu trả lời. */
    waiting: number;
  }>;
}

/** Bản đọc môi trường cho Chief (`list_environment`) và cho người (`tropero status --environment`). */
export interface EnvironmentView {
  /** Chuỗi lọc đã dùng, chữ thường; `null`: mọi dự án. */
  filter: string | null;
  /** Dự án có ghế đứng trước, rồi dự án có việc đang đứng, rồi theo tên. */
  projects: EnvironmentProject[];
  /** Số dự án khớp mà không có trong `projects` vì trần số dòng. */
  moreProjects: number;
  /** Mọi thứ đang chờ người (D105): cùng danh sách với `tropero inbox`, chờ lâu nhất trước. */
  waiting: InboxItem[];
  moreWaiting: number;
  day: DayBudgetView;
  /** Phần không đọc được, mỗi phần một câu. Rỗng: bản đọc đầy đủ. */
  unread: string[];
}

/** Việc các Manager đã giao trong một dự án, cho người đứng ngoài (`tropero status`). */
export interface ProjectWorkView {
  /** Thư mục Git chung của dự án, ví dụ `/src/app/.git`. */
  project: string;
  /** Phân công chưa kết thúc, cũ trước. */
  work: Array<{
    lead: string;
    title: string;
    /** `preparing`: worktree đang được dựng. `open`. `ending`: Lead đã đóng, worktree chờ gỡ. */
    state: "preparing" | "open" | "ending";
    branch: string;
    /** Nhánh đích, tên ngắn, ví dụ `main`. */
    target: string;
    path: string;
    ageMs: number;
    /** Lần nộp gần nhất; `null`: chưa nộp gì. `reason`: vì sao bị trả về hay rút lại. */
    submission: { head: string; state: string; reason: string | null } | null;
    /** Lần nộp đó đang ở đâu, trong một vế câu, ví dụ `submission 4f2a9c01d3 being checked by tropero`. */
    standing: string;
  }>;
  /** Các Lead có lần nộp tropero chưa xét xong, theo thứ tự xét. */
  queue: string[];
}

/** Ghế đứng đầu một cây, trong chuỗi truy vết (D65). Mọi mốc thời gian của chuỗi là mili giây từ epoch. */
export interface AuditSeat {
  handle: string;
  role: SeatRole;
  mode: LeadMode | null;
  provider: string;
  cwd: string;
  openedAt: number;
  closedAt: number | null;
  /** Các phiên host đã giữ ghế, cũ trước; mục cuối là người đang giữ, hoặc người giữ lúc ghế đóng. Thiếu số nào thì lần đổi đó có trước khi sổ cái ghi lại. */
  holders: Array<{ generation: number; hostSessionId: string; endedAt: number | null }>;
}

/** Một bản ghi lời của người. `via`: lời gõ ở dòng lệnh, kèm việc nó được gõ để làm. `to`: lời nói với một ghế giám sát, đi cùng việc ghế đó giao (D70). */
export interface AuditSaid {
  ref: string;
  to: string;
  recordedAt: number;
  expiredAt: number | null;
  dropped: number;
  messages: Array<{ text: string; via: string | null; to: string | null }>;
}

/** Một mục tới người nhận bằng cách nào và tới đâu rồi. `waiting`: chưa xếp vào tin nào. `dropped`: sẽ không bao giờ được gửi (người nhận đã đóng, hoặc mục đã bị huỷ trước). */
export interface AuditDelivery {
  how: "message" | "tool_call";
  state: OutboxState | "waiting" | "dropped";
  attempts: number;
  confirmedAt: number | null;
}

/** Câu hỏi, ghi chú, cảnh báo hay tin báo thuộc một nhiệm vụ. `about`: agent mà mục này nói tới; `to`: phiên được báo. */
export interface AuditNotice {
  kind: NoticeKind;
  at: number;
  about: string;
  to: string;
  subject: string | null;
  text: string;
  state: NoticeState;
  answer: string | null;
  answeredBy: "owner" | "human" | null;
  closedAt: number | null;
  delivery: AuditDelivery;
}

/** Một nhiệm vụ đã dùng một kết quả. `ref`: kết quả của chính nhiệm vụ đó, nếu đã có. */
export interface AuditUse {
  agent: string;
  title: string;
  ref: string | null;
}

/** Việc một Manager đã giao cho một Lead (D69), như Manager đã viết, và các lần Lead nộp nhánh của nó. */
export interface AuditWork {
  /** Ghế Manager đã giao. */
  from: string;
  title: string;
  givenAt: number;
  endedAt: number | null;
  /** Mục tiêu đã hết hạn lưu từ lúc này (D64); `goal` khi đó là chuỗi rỗng. */
  expiredAt: number | null;
  goal: string;
  acceptance: string[];
  constraints: string[];
  lane: string[] | null;
  branch: string;
  /** Nhánh mà việc phải vào; `null`: việc mọc từ một commit không thuộc nhánh nào. */
  target: string | null;
  /** Bản ghi lời của người với Manager lúc giao, ví dụ `intent:12`. */
  said: string | null;
  submissions: Array<{ head: string; at: number; state: string; reason: string | null; decidedBy: string | null; integratedAs: string | null }>;
}

/** Một lần giao trong chuỗi: lời giao như chủ đã viết, thứ được gửi và hỏi trong lúc làm, và kết quả. */
export interface AuditTask {
  agent: string;
  definition: string | null;
  model: string;
  owner: string;
  title: string;
  givenAt: number;
  endedAt: number | null;
  /** Phần thân (lời giao, báo cáo, câu hỏi, ghi chú) đã hết hạn lưu từ lúc này (D64); các trường chữ tương ứng là chuỗi rỗng. */
  expiredAt: number | null;
  task: string;
  acceptance: string[];
  constraints: string[];
  lane: string[] | null;
  /** Tham chiếu tới lời của người đi cùng lời giao, ví dụ `intent:3`. */
  said: string | null;
  /** Đường dẫn file hoặc tham chiếu kết quả. */
  attachments: string[];
  turns: number;
  tokens: number;
  cacheTokens: number;
  /** Tin tropero gửi cho agent trong lúc làm: chỉ dẫn, lời đổi việc, câu trả lời, lời nhắc. Nội dung không in lại: nó chỉ được giữ vài ngày. */
  messages: Array<{ kind: string; at: number; state: OutboxState; attempts: number; confirmedAt: number | null; error: string | null }>;
  notices: AuditNotice[];
  result: {
    ref: string;
    status: ResultStatus;
    reason: string | null;
    detail: string | null;
    at: number;
    criteria: CriterionView[] | null;
    gaps: string | null;
    report: string;
    delivery: AuditDelivery;
    /** Kết quả agent gửi kèm báo cáo này. */
    carried: string[];
    attachedTo: AuditUse[];
    handedUpBy: AuditUse[];
  } | null;
}

export interface AuditLine {
  agent: string;
  title: string;
  givenAt: number;
  status: ResultStatus | "open";
  ref: string | null;
}

/**
 * Chuỗi truy vết của một việc (D65). Chủ thể là một kết quả hay một agent: `chain` đi từ lần giao của ghế xuống tới việc đó,
 * `earlier` là các lần giao trước của agent. Chủ thể là một ghế: `chain` rỗng, `given` là các việc nó đã giao, `mail` là thư gần đây.
 */
export interface AuditReport {
  subject: string;
  seat: AuditSeat | null;
  said: AuditSaid | null;
  /** Ghế trong `seat` là một Lead nhận việc từ một Manager: việc đó, mắt xích giữa lời của người và các việc Lead giao. */
  work: AuditWork | null;
  chain: AuditTask[];
  earlier: AuditLine[];
  given: AuditLine[];
  /** `lost`: ghế nhận đã bị đóng trước khi đọc thư. */
  mail: Array<{ at: number; from: string; to: string; read: boolean; lost: boolean; far?: "queued" | "accepted" | "refused"; text: string }>;
  /**
   * Chủ thể là một việc mà ghế giao: thư ghế đó đã đọc trước khi giao, từ lần giao gần nhất mang lời cũ hơn của người (D68),
   * mới trước. Sổ cái không biết thư nào, nếu có, đã dẫn tới việc này.
   */
  heard: Array<{ readAt: number; from: string; text: string; expiredAt: number | null }>;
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
  /** Agent làm việc trong worktree riêng (D78): nhánh, commit nó mọc ra, và số thay đổi chưa commit của chủ không có trong đó. */
  place?: { branch: string; base: string; ownerDirty: number } | null;
}

/** Trần của `candidates` (D79): quá ba thì bộ chọn, không phải việc sinh, là nút cổ chai. */
export const MAX_CANDIDATES = 3;

/** Thứ một lời gọi `delegate_agent` mang. */
export type DelegateInput = TermsInput & { agentType: string; title: string; task: string; files?: string[]; model?: string; thinking?: string; isolation?: "worktree" };

/** Kết quả của một lời giao: một agent, hoặc một nhóm ứng viên cho cùng một việc (D79, D91). */
export interface CandidateDelegation {
  title: string;
  /** Số agent đã xin, và các agent đã mở được. */
  asked: number;
  started: Delegation[];
  /** Lý do của từng agent không mở được. */
  failed: string[];
  /** Commit các ứng viên mọc ra; `null`: lời giao thường. */
  base: string | null;
  /** Tên các lệnh của người sẽ chạy trên mỗi ứng viên, theo thứ tự. */
  gates: string[];
}

export const DEFAULT_LIMITS: OrchestratorLimits = {
  maxActiveAgents: 5,
  maxOpenAssignments: 4,
  submitMaxReturns: 5,
  idleReportSeconds: 900,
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
  deliveryMaxAttempts: 5,
  mailMaxChars: 4_000,
  mailMaxWaiting: 5,
  mailPerHour: 20,
  remoteMailNoticeHours: 24,
  askMaxOpen: 3,
  approvalMaxOpen: 5,
  approvalExpireHours: 24,
  maxOpenSeats: 12,
  environmentTokensPerDay: 100_000_000,
  activeStepMaxMs: 5 * 60_000,
};
export const DEFAULT_HEALTH_EVERY_MS = 5 * 60_000;

/** Phần có cấu trúc của một lời giao như người gọi tool đưa vào, chưa chuẩn hoá. */
export interface TermsInput {
  acceptance: string[];
  constraints?: string[];
  writes?: string[] | null;
}

/** Cách một nhiệm vụ bị hệ thống kết thúc. */
/** `whole`: mọi agent bên dưới cũng kết thúc với đúng lý do này, thay vì "bị dừng theo chủ". */
export type SystemEnd = { status: "failed" | "canceled"; reason: EndReason; detail: string; inline: boolean; whole?: boolean };

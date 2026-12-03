import { createHash, randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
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
import { projectKey, projectName, projectRoot, type AgentDefinition } from "@tropero/definitions";
import { finalMessage, wasProcessed, type AgentCapability, type HostAdapter, type HostEvent, type HostSession, type TranscriptEntry, type TurnOutcome } from "@tropero/host";
import {
  isSeat,
  type AgentOutcome,
  type Brief,
  type Claims,
  type ContestRow,
  type CriterionClaim,
  type LeadMode,
  type Ledger,
  type NoticeRow,
  type OutboxRow,
  type RequestRow,
  type ResultRow,
  type SeatRole,
  type SessionRole,
  type SessionRow,
} from "@tropero/ledger";
import { OPERATION_LABEL, createTrackedSession, renewTrackedSession, type FlushReport, type Outbox } from "@tropero/runtime";
import { Approvals, type DecideInput } from "./approvals.ts";
import { Attachments, type AttachInput, type AttachReply } from "./attach.ts";
import { TreeBudgets } from "./budget.ts";
import { HumanCalls } from "./calls.ts";
import { Audit } from "./audit.ts";
import { Evidence, RESULT_REF, RESULT_REFS, endedCleanly } from "./evidence.ts";
import { formatTokens, isRunning, label } from "./format.ts";
import { describeAgents, describeCandidates, describeDelegatedWork, describeDelegation, describeError, describeIntegration, describeStop, describeSubmitted, describeWorkEnd, describeWorkStop, stopFailures } from "./describe.ts";
import { Intents } from "./intent.ts";
import { Models } from "./models.ts";
import { RootHealth } from "./root-health.ts";
import { Views } from "./views.ts";
import { describeLane, laneOutside, lanesOverlap, normalizeLane, WHOLE_DIRECTORY } from "./lanes.ts";
import {
  answerMessage,
  childBrief,
  coordinatorBrief,
  criterionId,
  describeAge,
  expiredOn,
  formatUpdates,
  handoffNoteRequest,
  handoffPrompt,
  workStandingMessage,
  inputCore,
  interruptBrief,
  attachedPrompt,
  leadPrompt,
  nudgeMessage,
  operatorMessage,
  plural,
  quoteAgentText,
  quotePath,
  reanchorMessage,
  resumeBrief,
  SEAT_TITLE,
  SYSTEM_PREFIX,
  steerMessage,
  supervisorPrompt,
  truncateMiddle,
  type IntentView,
} from "./messages.ts";
import { canonicalPath } from "@tropero/git";
import { Asks } from "./asks.ts";
import { PREPARE_KIND, Preparations, describePreparationRequest, planPreparation } from "./prepare.ts";
import { Requests } from "./requests.ts";
import { HALT_NOTICE_KIND, Halts, STOP_KIND, StopRequests, describeStopRequest, haltedAll, scopeOf, type HaltScope, type StopPayload } from "./halts.ts";
import { DayBudget } from "./day-budget.ts";
import { Environment, describeEnvironment } from "./environment.ts";
import { rowOf, toolNames, type Condition } from "./roles.ts";
import { MAILBOX_DIR, Remote } from "./remote.ts";
import { Supervision, staffOf, supervisorOf } from "./supervision.ts";
import { Triggers, type TriggerReply, type TriggerRequest } from "./triggers.ts";
import type { Place } from "./isolation.ts";
import { Work } from "./work.ts";
import { frameTranscript } from "./transcript.ts";
import {
  AGENT_EVIDENCE,
  FAR_PEER_TOOLS,
  FIXED_TOOLS,
  MESSAGE_PEER,
  MESSAGE_SUPERVISOR,
  STAFF_EVIDENCE,
  START_COORDINATOR,
  PREPARE_REPOSITORY,
  STOP_HIERARCHY,
  cleanTitle,
  delegateTool,
  optionalCount,
  optionalList,
  optionalText,
  parseCriteria,
  parseLimit,
  parseCandidates,
  parseIsolation,
  parseOutcome,
  requireList,
  requireText,
} from "./tools.ts";
import {
  DEFAULT_HEALTH_EVERY_MS,
  DEFAULT_LIMITS,
  LEAD_MODES,
  MAX_CANDIDATES,
  MCP_SERVER_NAME,
  classifyFailure,
  type AgentView,
  type AuditReport,
  type CandidateDelegation,
  type DelegateInput,
  type Delegation,
  type EndReason,
  type InboxItem,
  type OrchestratorLimits,
  type OrchestratorOptions,
  type ProjectWorkView,
  type CloseReport,
  type DayBudgetView,
  type RemoteLinks,
  type TriggerOverview,
  type EnvironmentView,
  type Decision,
  type HaltReport,
  type RenewReport,
  type ResumeReport,
  type StopReport,
  type SystemEnd,
  type TermsInput,
  type TreeBudget,
  type TreeView,
} from "./types.ts";

/** `kind` của tin gửi chủ: câu hỏi, ghi chú và kết quả của các agent. */
export const UPDATES_KIND = "updates";
/** `kind` của các tin tropero gửi cho agent để đẩy nhiệm vụ đi tiếp. */
const INPUT_KINDS = ["answer", "steer", "interrupt", "nudge", "resume", "reanchor"];
/** Tin chỉ là lời khuyên hoặc lời nhắc lại: không giao được thì nhiệm vụ vẫn chạy tiếp như cũ. */
const ADVISORY_KINDS = ["steer", "reanchor"];
/** Ý định dừng một cây agent, ghi trước khi chạm vào host. */
export const STOP_AGENT = "stop_agent";
/** Quá chừng này mà vẫn không dừng xong một cây sau khi khởi động lại thì thôi thử. */
const STOP_RECOVERY_WINDOW_MS = 10 * 60_000;
/** D64: phần thân của việc đã xong được giữ chừng này khi không ai đặt `expireAfterMs`. */
const DEFAULT_EXPIRE_AFTER_MS = 90 * 24 * 60 * 60_000;
/** Các tool agent dùng để nói về nhiệm vụ đang làm của chính nó. */
/** `kind` của tin trao việc đang đứng của một dự án cho Manager vừa mở (D89). */
const WORK_STANDING_KIND = "work_standing";
const WORKER_TOOLS = new Set(["report_result", "await_owner", "notify_owner", "attach_handoff"]);
/** Tool của Manager làm thay đổi việc đã giao (D77). Người gọi thay từ dòng lệnh thì Manager được báo bằng một tin riêng. */
const WORK_TOOLS = new Set(["delegate_work", "integrate_branch", "stop_lead", "end_work"]);
/** `kind` của tin báo một ghế giám sát rằng người vừa gọi một tool của nó từ dòng lệnh. */
const OPERATOR_KIND = "operator";
/** Tool nhận việc mới: trần ngày của môi trường (D107) chặn chúng. Người gọi thay từ dòng lệnh thì nghe lời từ chối dành cho người. */
const TAKES_WORK = new Set(["delegate_agent", "resume_agent", "interrupt_agent", "delegate_work"]);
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

/** Bản bàn giao của một Lead đổi phiên: số kết quả gần nhất được liệt kê, và độ dài tối đa của ghi chú phiên trước viết. */
const HANDOFF_RESULTS = 10;
const HANDOFF_NOTE_CHARS = 8_000;

/** Dự án chứa `cwd` (D57). Thư mục không tồn tại thì là chính đường dẫn đó: host sẽ từ chối mở phiên ở đó. */
function projectOf(cwd: string): string {
  try {
    return projectKey(cwd);
  } catch {
    return path.resolve(cwd);
  }
}

/** Tên workspace của một ghế trong app của host (D99). Ví dụ `manager-1 · shop`; ghế đã đóng: `manager-1 (closed)`. */
function workspaceTitle(seat: SessionRow): string {
  return seat.closedAt === null ? `${seat.handle} · ${projectName(seat.project ?? seat.cwd)}` : `${seat.handle} (closed)`;
}

const ORCHESTRATE_CAPABILITIES: readonly AgentCapability[] = ["read", "search", "skills"];
/** Chế độ của một ghế khi người không chọn. Ghế giám sát chỉ có `orchestrate` (D56). */
const DEFAULT_MODE: Record<SeatRole, LeadMode> = { lead: "flexible", manager: "orchestrate", chief: "orchestrate" };
type Seat = SessionRow & { role: SeatRole };

/** Giới hạn tropero tự thêm cho agent loại chỉ đọc chạy trên provider không giới hạn được tool. */
const READ_ONLY_LIMIT = "Do not change any files: your agent type is read-only.";
const ACCEPTANCE_MAX = 8;
const CONSTRAINTS_MAX = 8;
const WRITES_MAX = 20;

/** Thứ `toolsFor` cần biết về một phiên, kể cả phiên chưa kịp vào sổ cái. */
/** `managed`: ghế Lead của một phân công (D69). */
type Identity = { role: SessionRole; cwd: string; project: string | null; definition: string | null; depth: number; managed: boolean };
/** Ai nói: chủ của agent, hoặc người dùng gõ thay chủ ở dòng lệnh. Lời tới agent ghi đúng tên người nói. */
type Actor = "owner" | "human";
/** Một phiên đang được tạo: chưa có trong sổ cái nhưng đã chiếm chỗ trong cây và đã giữ làn. */
type Starting = Identity & { ownerId: SessionId | null; rootId: SessionId; handle: string; writes: string[] | null; /** Sẽ làm việc trong worktree riêng (D78): không chia thư mục với ai. */ apart?: boolean };
/** Mức dùng so với một trần đang bật, ví dụ `{ what: "turns", text: "41 of 50 turns", ratio: 0.82 }`. */
type BudgetUse = { what: "turns" | "tokens" | "time"; text: string; ratio: number };

type TurnHint = { outcome: TurnOutcome; turnId: string | null; contextTokens: number | null };

/** Ví dụ `tk-3f9a2c`. Ngắn để agent chép lại không sai; chỉ cần khác ticket trước của cùng nhiệm vụ. */
const newTicket = () => `tk-${randomBytes(3).toString("hex")}`;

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
  private readonly intents: Intents;
  private readonly supervision: Supervision;
  private readonly work: Work;
  private readonly approvals: Approvals;
  private readonly asks: Asks;
  private readonly requests: Requests;
  private readonly halts: Halts;
  private readonly remote: Remote;
  private readonly triggers: Triggers;
  private readonly attachments: Attachments;
  private readonly day: DayBudget;
  private readonly environment: Environment;
  private readonly calls: HumanCalls;
  private readonly evidence: Evidence;
  private readonly audit: Audit;
  private readonly budgets: TreeBudgets;
  private readonly roots: RootHealth;
  private readonly models: Models;
  private readonly views: Views;
  private readonly options: OrchestratorOptions;
  private readonly clock: Clock;
  private readonly limits: OrchestratorLimits;
  private readonly sweepMs: number;
  private readonly debounceMs: number;
  private readonly coalesceMs: number;
  private readonly neverStartedGraceMs: number;
  private readonly transcriptLimit: number;
  private readonly modelChoices: readonly string[];

  /** Phiên gốc đang được đổi phiên host: mỗi phiên một lần đổi tại một thời điểm. */
  private readonly renewing = new Set<SessionId>();
  /** Một lượt đặt tên workspace đang chạy: lượt thứ hai không chen vào. */
  private naming = false;
  /** Dự án mà một ghế đang được mở cho Chief (D100): hai lời gọi sát nhau không mở hai ghế ở một chỗ, và không cùng lọt qua trần số ghế. */
  private readonly seating = new Set<string>();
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
    expired: 0,
    orphansStopped: 0,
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
    this.outbox.holdWhile((recipient, message) => this.heldWhy(recipient, message));
    this.clock = options.clock ?? systemClock;
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.outbox.capDeliveries(this.limits.deliveryMaxAttempts);
    this.sweepMs = options.sweepMs ?? 15_000;
    this.debounceMs = options.debounceMs ?? 100;
    this.coalesceMs = options.coalesceMs ?? 1_500;
    this.neverStartedGraceMs = options.neverStartedGraceMs ?? 120_000;
    this.transcriptLimit = options.transcriptLimit ?? 500;
    this.modelChoices = [...new Set(options.modelChoices ?? [])];
    this.healthEveryMs = options.healthEveryMs ?? DEFAULT_HEALTH_EVERY_MS;
    this.models = new Models({ host: this.host, clock: this.clock, modelChoices: this.modelChoices, onUnsupported: options.onUnsupported ?? "drop" });
    // Một nhịp gọi người cho mọi thứ đang chờ người (D103): hàng chờ là danh sách, sổ cái nhớ đã gọi mấy lần.
    this.calls = new HumanCalls({
      ledger: this.ledger,
      clock: this.clock,
      repeatMs: () => this.limits.humanRepeatMs,
      waiting: () => this.views.inbox(),
      notify: (item) => this.options.onNeedsHuman?.(item),
    });
    const callHuman = () => this.calls.sweep();
    const mailbox = options.home === undefined ? null : path.join(options.home, MAILBOX_DIR);
    this.approvals = new Approvals({ ledger: this.ledger, callHuman, lapse: () => this.requests.sweep() });
    this.day = new DayBudget({ ledger: this.ledger, limits: this.limits, clock: this.clock, callHuman, touch: (id) => this.touch(id), exposure: () => this.exposure() });
    this.environment = new Environment({
      host: this.host,
      trees: () => this.trees(),
      work: () => this.workOverview(),
      standing: (project) => this.work.standing(project),
      trusted: (project) => this.trusted(project),
      inbox: () => this.inbox(),
      day: () => this.environmentBudget(),
      mailbox: () => mailbox,
    });
    this.roots = new RootHealth({
      host: this.host,
      ledger: this.ledger,
      outbox: this.outbox,
      limits: this.limits,
      clock: this.clock,
      transcriptLimit: this.transcriptLimit,
      callHuman,
    });
    this.budgets = new TreeBudgets({
      ledger: this.ledger,
      limits: this.limits,
      clock: this.clock,
      callHuman,
      touch: (id) => this.touch(id),
      fullPump: () => this.schedule(this.debounceMs, true),
      stopTree: (rootId, end) => this.stopTree(rootId, end),
      guarded: (step) => this.guarded(step),
    });
    this.views = new Views({
      host: this.host,
      ledger: this.ledger,
      clock: this.clock,
      budgets: this.budgets,
      roots: this.roots,
      hasTools: (provider) => this.hasTools(provider),
      toolsFor: (id) => this.toolsFor(id),
      approvals: () => this.approvals.items(),
      asks: () => this.asks.items(),
      day: () => this.day.items(),
      triggers: () => this.triggers.items(),
    });
    this.evidence = new Evidence({ ledger: this.ledger, limits: this.limits, modelChoices: this.modelChoices, oversees: (callerId, treeId) => this.supervision.oversees(callerId, treeId) });
    this.intents = new Intents({ host: this.host, ledger: this.ledger, limits: this.limits, transcriptLimit: this.transcriptLimit });
    this.asks = new Asks({ ledger: this.ledger, clock: this.clock, limits: this.limits, intents: this.intents, requireStanding: (seat, operation) => this.requireStanding(seat, operation), callHuman, touch: (id) => this.touch(id) });
    this.requests = new Requests({
      ledger: this.ledger,
      clock: this.clock,
      limits: this.limits,
      approvals: this.approvals,
      intents: this.intents,
      requireStanding: (caller, operation) => this.requireStanding(caller, operation),
      approveWaitMs: options.approveWaitMs ?? 20_000,
      callHuman,
      touch: (id) => this.touch(id),
      onError: (error) => options.onError?.(error),
    });
    this.requests.register(
      PREPARE_KIND,
      new Preparations({ note: (approval, progress) => this.ledger.work.noteApprovalProgress(approval, progress), trust: { has: (project) => this.trusted(project), add: (project) => options.trust?.(project), remove: (project) => options.distrust?.(project) }, trusts: (directory) => this.trusted(projectOf(directory)), projectOf }),
    );
    this.halts = new Halts({
      host: this.host,
      ledger: this.ledger,
      clock: this.clock,
      stopAgents: (seat, detail, operation) => this.stopAgentsOf(seat, detail, operation),
      stopGates: (seats) => this.work.release(seats.map((seat) => seat.id)),
      refOf: (result) => this.evidence.refOf(result),
      touch: (id) => this.touch(id),
      wake: () => this.schedule(this.debounceMs, true),
      onError: (error) => options.onError?.(error),
    });
    this.requests.register(STOP_KIND, new StopRequests({ halts: this.halts, clock: this.clock }));
    this.triggers = new Triggers({
      ledger: this.ledger,
      clock: this.clock,
      limits: this.limits,
      approvals: this.approvals,
      requests: this.requests,
      intents: this.intents,
      sources: () => options.triggers?.sources() ?? [],
      secretOf: (name) => options.triggers?.secretOf(name) ?? null,
      projectOf,
      trusted: (project) => this.trusted(project),
      gives: (project) => this.work.gives({ role: "manager", project }),
      manager: (project) => this.ledger.openSeats().find((seat) => seat.role === "manager" && seat.project === project) ?? null,
      dayClosed: () => {
        this.day.sync();
        return this.day.view().state === "closed";
      },
      reachable: () => this.host.isConnected(),
      seatsFull: () => this.ledger.openSeats().length + this.seating.size >= this.limits.maxOpenSeats,
      open: (input) => this.openForTrigger(input),
      callHuman,
      touch: (id) => this.touch(id),
      onError: (error) => options.onError?.(error),
    });
    this.audit = new Audit({ ledger: this.ledger, evidence: this.evidence });
    this.attachments = new Attachments({
      host: this.host,
      ledger: this.ledger,
      mcpUrl: options.mcpUrl ?? null,
      providers: options.attach?.providers ?? [],
      secret: options.attach?.secret ?? "",
      admit: (operation) => {
        this.day.requireOpen(null, operation, "session");
        if (haltedAll(this.ledger)) {
          throw new TroperoError({
            category: "agent_busy",
            operation,
            message: "The user halted every session, so this session cannot become a Lead until they let sessions work again.",
            nextAction: 'Carry on without tropero tools, and tell the user that "tropero resume --all" lets sessions work again.',
          });
        }
      },
      describe: (cwd) => {
        const project = projectOf(cwd);
        return { project, definitionHash: configHash({ systemPrompt: attachedPrompt(), capabilities: null }, this.toolsOf({ role: "lead", cwd, project, definition: null, depth: 0, managed: false })) };
      },
      adopted: (seat) => {
        options.attach?.onAdopted?.({ handle: seat.handle ?? seat.id, cwd: seat.cwd, provider: seat.provider });
        this.touch(seat.id);
      },
    });
    this.remote = new Remote({
      host: this.host,
      ledger: this.ledger,
      clock: this.clock,
      limits: this.limits,
      peers: options.peers === true,
      options: { enabled: options.remote?.enabled === true && mailbox !== null, directory: mailbox ?? "", name: options.remote?.name ?? null, ...(options.remote?.everyMs ? { everyMs: options.remote.everyMs } : {}) },
      has: (seat, tool) => this.supervision.has(seat, tool),
      writeTool: MESSAGE_PEER.name,
      touch: (id) => this.touch(id),
      onError: (error) => options.onError?.(error),
    });
    this.supervision = new Supervision({
      host: this.host,
      ledger: this.ledger,
      clock: this.clock,
      limits: this.limits,
      views: this.views,
      evidence: this.evidence,
      audit: this.audit,
      intents: this.intents,
      budgets: this.budgets,
      touch: (id) => this.touch(id),
      renewing: (id) => this.renewing.has(id),
      peers: options.peers === true,
      remote: this.remote,
      work: { line: (seat) => this.work.staffLine(seat), section: (seat) => this.work.staffSection(seat), unopened: (project) => this.work.unopened(project) },
    });
    this.work = new Work({
      ledger: this.ledger,
      clock: this.clock,
      limits: this.limits,
      intents: this.intents,
      evidence: this.evidence,
      budgets: this.budgets,
      options: options.work ?? null,
      wake: () => this.schedule(this.debounceMs),
      touch: (id) => this.touch(id),
      approvals: this.approvals,
      onError: (error) => this.options.onError?.(error),
      checkLead: (lead) => void this.seatSetup("lead", lead.provider, lead.cwd, lead.project, lead.mode, "tool.delegate_work", true),
      leadFor: (caller) => this.leadFor(caller),
      requireDay: (caller, operation) => this.day.requireOpen(caller, operation),
      trusted: (project) => this.trusted(project),
      openLead: (lead) =>
        this.launchSeat({
          role: "lead",
          kind: "managed",
          // Chết giữa lúc mở: phân công được ghi là chưa bắt đầu (`Work.recover`), nên phiên host tạo dở không được nhận về.
          recovery: "discard",
          setup: this.seatSetup("lead", lead.provider, lead.cwd, lead.project, lead.mode, "tool.delegate_work", true),
          ...lead,
        }),
      closeLead: (seat, by, onClose) => this.retireSeat(seat as Seat, "orchestrator.closeSeat", by, onClose),
      agentsAtWork: (seatId) => this.atWork(seatId),
      stopAgents: (seat, detail, operation) => this.stopAgentsOf(seat, detail, operation),
      // Một lần nộp chưa nói việc đã xong: lời khai được kiểm như của một báo cáo `partial`, nên tiêu chí chưa đạt vẫn nộp được.
      claimProblems: (callerId, acceptance, criteria) => this.reportProblems(callerId, acceptance, { status: "partial", criteria }),
      candidates: Math.min(Math.max(Math.trunc(options.candidates ?? 1), 1), MAX_CANDIDATES),
      rootOf: (id) => this.ledger.getSession(this.rootOf(id)),
      alert: (requestId, body) => {
        const request = this.ledger.getRequest(requestId);
        const target = request ? this.ledger.getSession(request.targetId) : null;
        if (request && target) this.alert(target, request, "candidates", body, { ref: `candidates:${requestId}` });
      },
    });
  }

  // --- Vòng đời ---

  /** Bắt đầu nghe sự kiện của host và quét định kỳ. */
  start(): void {
    if (this.detach) return;
    this.backfillProjects();
    // Trước vòng xử lý đầu tiên: phân công mà tiến trình trước bỏ dở được dọn và Manager của nó được báo.
    void this.exclusive(() => this.guarded(() => this.work.recover()));
    // Việc người đã duyệt mà tiến trình trước chưa làm xong (D103).
    this.requests.recover();
    // Lần giao của một trigger đã ghi mà tiến trình trước chưa làm (D114).
    this.triggers.sweep();
    this.remote.start();
    this.detach = this.host.subscribe((event) => this.onEvent(event));
    this.sweep = setInterval(() => this.schedule(0, true), this.sweepMs);
    this.sweep.unref();
    this.schedule(0, true);
  }

  stop(): void {
    this.work.stop();
    this.requests.stop();
    this.triggers.stop();
    this.remote.stop();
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
      // Việc đang chạy ở nền (phân công đang được chuẩn bị, lần nộp đang được xét): xong hoặc hỏng hẳn thì mới coi là yên.
      if (this.work.busy) {
        await this.work.settled();
        continue;
      }
      if (this.requests.busy) {
        await this.requests.settled();
        continue;
      }
      if (this.halts.busy) {
        await this.halts.settled();
        continue;
      }
      if (this.remote.busy) {
        await this.remote.settled();
        continue;
      }
      if (this.triggers.busy) {
        await this.triggers.settled();
        continue;
      }
      if (seen === this.chain && !this.timer) return;
    }
  }

  // --- Ghế điều phối (D56) ---

  /**
   * Mở một ghế: một phiên gốc bền mang tên riêng (`lead-2`, `manager-1`, `chief-1`) và có sẵn tool của tropero.
   * Chế độ (D31) là bộ tool gốc của phiên, cố định từ lúc mở: `flexible` có mọi nhóm; `orchestrate` chỉ đọc, tìm và nạp skill,
   * nên chỉ mở được trên provider giới hạn được tool gốc. Manager và Chief luôn ở `orchestrate`.
   * Mỗi dự án (D57) có nhiều nhất một Manager đang mở, mỗi sổ cái nhiều nhất một Chief.
   */
  async openSeat(input: { role: SeatRole; provider: string; cwd: string; prompt?: string; title?: string; mode?: LeadMode }): Promise<SessionRow> {
    const operation = "orchestrator.openSeat";
    this.day.requireOpen(null, operation);
    const project = projectOf(input.cwd);
    const setup = this.seatSetup(input.role, input.provider, input.cwd, project, input.mode ?? DEFAULT_MODE[input.role], operation);
    this.requireVacant(input.role, project, operation);
    return (await this.seatAt({ ...input, project, setup, operation })).seat;
  }

  /**
   * Mở một ghế đã qua các phép kiểm của người gọi: đặt tên, và với một Manager thì trao việc Manager trước để lại (D89).
   * `prompt` nhận tên ghế, để lời mở gọi được ghế bằng tên. `tookOver`: Manager này đã nhận việc đang đứng.
   */
  private async seatAt(input: {
    role: SeatRole;
    provider: string;
    cwd: string;
    project: string;
    setup: ReturnType<Orchestrator["seatSetup"]>;
    operation: string;
    prompt?: string | ((handle: string) => string);
    title?: string;
    recovery?: "adopt" | "discard";
    onCommit?: (row: SessionRow) => void;
  }): Promise<{ seat: SessionRow; tookOver: boolean }> {
    const { role, project } = input;
    const handle = `${role}-${this.ledger.nextSequence(`handle:${role}`)}`;
    const prompt = typeof input.prompt === "function" ? input.prompt(handle) : input.prompt;
    let tookOver = false;
    // Manager mở trên một dự án còn việc do Manager trước giao: nó nhận việc đó bằng một tin, ghi cùng giao dịch với phiên (D89).
    const takeOver = (row: SessionRow) => {
      const lines = this.work.standing(project);
      tookOver = lines.length > 0;
      if (tookOver) this.ledger.enqueueMessage({ recipientId: row.id, kind: WORK_STANDING_KIND, body: workStandingMessage({ handle, lines }), behavior: "queue", refId: null });
    };
    try {
      const seat = await this.launchSeat({
        role,
        provider: input.provider,
        cwd: input.cwd,
        project,
        handle,
        setup: input.setup,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(prompt !== undefined ? { prompt } : {}),
        ...(input.recovery ? { recovery: input.recovery } : {}),
        onCommit: (row) => {
          if (role === "manager") takeOver(row);
          input.onCommit?.(row);
        },
      });
      if (role === "manager") this.touch(seat.id);
      return { seat, tookOver };
    } catch (error) {
      // Hai lệnh mở cùng một ghế chạy sát nhau: chỉ mục duy nhất của sổ cái chặn lệnh sau, và lý do được nói lại bằng lời của ghế.
      this.requireVacant(role, project, input.operation);
      throw error;
    }
  }

  /**
   * Mở Manager của một dự án cho một nguồn trigger (D115). Người gọi đã xét dự án được tin, trần ngày, trần số ghế và việc dự án
   * chưa có Manager; ở đây chỉ còn phép kiểm của chính việc mở ghế. Chết giữa lúc mở: phiên host tạo dở bị bỏ, vì ghế chỉ có
   * nghĩa cùng lời dặn mà `onCommit` ghi.
   */
  private async openForTrigger(input: { provider: string; cwd: string; project: string; prompt(handle: string): string; onCommit(seat: SessionRow): void }): Promise<SessionRow> {
    const operation = "triggers.open";
    const { project } = input;
    if (this.seating.has(project)) throw new TroperoError({ category: "agent_busy", operation, message: "A session is being opened in this project right now." });
    const setup = this.seatSetup("manager", input.provider, input.cwd, project, DEFAULT_MODE.manager, operation);
    this.requireVacant("manager", project, operation);
    this.seating.add(project);
    try {
      return (await this.seatAt({ role: "manager", provider: input.provider, cwd: input.cwd, project, setup, operation, recovery: "discard", prompt: input.prompt, onCommit: input.onCommit })).seat;
    } finally {
      this.seating.delete(project);
    }
  }

  /** Một lần giao tới cửa nhận trigger (D114). Trả lời ngay: thứ được nhận đã nằm trong sổ cái. */
  receiveTrigger(request: TriggerRequest): TriggerReply {
    return this.triggers.receive(request);
  }

  /** Có nguồn trigger nào mang tên này không. */
  hasTrigger(name: string): boolean {
    return this.triggers.has(name);
  }

  /** Các nguồn trigger và việc chúng đã làm, cho `tropero trigger list`. */
  triggerOverview(): TriggerOverview {
    return this.triggers.overview();
  }

  /**
   * `prepare_repository` (D101): Chief xin người cho tropero dựng một repo. Không gì được làm ở đây: lời xin thành một mục chờ
   * duyệt mang đúng việc sẽ làm, và kết cục tới Chief bằng tin (D103).
   */
  private async askToPrepare(caller: SessionRow, input: { directory: string; clone: string | null }): Promise<string> {
    const operation = `tool.${PREPARE_REPOSITORY.name}`;
    // Dạng chuẩn của tham số: cùng đích và cùng địa chỉ là cùng một lời xin, dù đích được viết qua một symlink.
    const directory = path.isAbsolute(input.directory) ? await canonicalPath(input.directory) : input.directory;
    return this.requests.ask(caller, { kind: PREPARE_KIND, tool: PREPARE_REPOSITORY.name, subject: JSON.stringify([directory, input.clone]) }, async (signal) => {
      const plan = await planPreparation({ directory, clone: input.clone }, { operation, home: this.options.home ?? null, trusts: (target) => this.trusted(projectOf(target)), signal });
      return { project: null, body: describePreparationRequest(caller.handle ?? caller.id, plan), payload: plan.payload };
    });
  }

  /**
   * `stop_hierarchy` (D102): Chief xin người cho tropero dừng một phạm vi. Không gì bị dừng ở đây: lời xin thành một mục chờ duyệt,
   * và phạm vi được đọc lại lúc người duyệt (D103).
   */
  private askToStop(caller: SessionRow, input: { scope: string; staff: string | null; reason: string }): Promise<string> {
    const operation = `tool.${STOP_HIERARCHY.name}`;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const { scope } = input;
    if (scope !== "target" && scope !== "staff" && scope !== "all") throw refuse(`"scope" must be "target", "staff" or "all"; you passed "${label(scope)}".`, "Call again with one of the three.");
    if (scope === "target" && input.staff === null) throw refuse('With "scope": "target", "staff" must name the session to halt.', "Take the name from list_staff.");
    if (scope !== "target" && input.staff !== null) throw refuse(`"staff" goes with "scope": "target" only, and you passed "scope": "${scope}".`, `To halt ${label(input.staff)} alone, pass "scope": "target".`);
    if (input.reason.length > this.limits.noticeMaxChars) throw refuse(`"reason" has ${input.reason.length} characters, and the limit is ${this.limits.noticeMaxChars}.`, "Say why in a sentence or two.");
    const target = scope === "target" ? this.supervision.requireStaff(caller, input.staff as string, operation) : null;
    const payload: StopPayload = { scope, seat: target?.id ?? null, handle: target ? (target.handle ?? target.id) : null, reason: input.reason };
    return this.requests.ask(caller, { kind: STOP_KIND, tool: STOP_HIERARCHY.name, subject: JSON.stringify([scope, payload.seat]) }, async () => {
      const seats = this.halts.seatsIn(scopeOf(payload));
      if (seats.length === 0) throw refuse("You supervise no session right now, so there is nothing to halt.", "list_staff shows who is under you.");
      if (seats.every((seat) => seat.haltedAt !== null)) throw refuse("Every session in that scope is halted already.", "Nothing runs there until the user resumes it. There is nothing more to ask for.");
      return { project: null, body: describeStopRequest(caller.handle ?? caller.id, payload, seats.map((seat) => ({ seat, agents: this.atWork(seat.id).length }))), payload };
    });
  }

  /**
   * `tropero halt` (D102): người dừng một ghế cùng mọi ghế dưới nó, mọi ghế dưới Chief, hoặc mọi ghế. Làm ngay, không qua mục duyệt:
   * chính người vừa ra lệnh. Không tool nào của agent tới được đây.
   */
  async haltSeats(input: { session: string } | { staff: true } | { all: true }): Promise<HaltReport> {
    const operation = "orchestrator.haltSeats";
    const scope: HaltScope = "session" in input ? { scope: "target", seat: this.requireSeat(input.session, operation).id } : "staff" in input ? { scope: "staff" } : { scope: "all" };
    // Dừng tất cả khi chưa ghế nào mở vẫn có việc để làm: đặt mốc giữ các trigger tự chạy (D119).
    if (scope.scope !== "all" && this.halts.seatsIn(scope).length === 0) {
      const chief = this.ledger.openSeats().some((seat) => seat.role === "chief");
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: chief ? "No session is open under the Chief." : "No Chief is open, so no session is under one.",
        nextAction: chief ? 'Run "tropero status" to see the sessions.' : 'Name a session, or halt every session with "tropero halt --all".',
      });
    }
    return this.halts.halt(scope, { since: this.clock.now(), asker: null, operation });
  }

  /** `tropero resume` (D102): người cho một ghế cùng mọi ghế đang bị dừng dưới nó, hoặc mọi ghế, chạy lại. Chỉ lệnh của người gọi tới đây. */
  resumeSeats(input: { session: string } | { all: true }): ResumeReport {
    const operation = "orchestrator.resumeSeats";
    return this.halts.resume("session" in input ? { seat: this.requireSeat(input.session, operation).id } : { all: true }, operation);
  }

  /** Provider và chế độ của Lead mà tropero mở thay một ghế giám sát (D83, D100). */
  private leadFor(caller: SessionRow): { provider: string; mode: LeadMode } {
    return { provider: this.options.lead?.provider ?? caller.provider, mode: this.options.lead?.mode ?? "flexible" };
  }

  /**
   * Chief mở một Manager hoặc một Lead cho một dự án (D100). Lời của người với Chief đi cùng nguyên văn: bản ghi lời của ghế mới
   * được gieo từ bản của Chief, nên việc ghế đó giao về sau phục vụ đúng lời đó. Chief chỉ viết `part`. Không mở gì ở chỗ đã có
   * một ghế giữ: khi đó câu trả lời nêu tên ghế ấy, để Chief chỉ người tới nó (D98).
   */
  private async startCoordinator(caller: SessionRow, input: { role: string; directory: string; part: string }): Promise<string> {
    const operation = `tool.${START_COORDINATOR.name}`;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const chief = caller.handle ?? caller.id;
    if (input.role !== "manager" && input.role !== "lead") throw refuse(`"role" must be "manager" or "lead"; you passed "${label(input.role)}".`, "Call again with one of the two.");
    const role = input.role;
    if (input.part.length > this.limits.mailMaxChars) {
      throw refuse(`"part" has ${input.part.length} characters, and the limit is ${this.limits.mailMaxChars}.`, "Say only which part of what the user asked is for this session: it gets the user's own messages from tropero.");
    }
    if (!path.isAbsolute(input.directory)) throw refuse(`"directory" must be an absolute path; you passed ${quotePath(input.directory)}.`, "Take the path from list_environment.");
    const cwd = await realpath(input.directory).catch(() => null);
    if (cwd === null || !(await stat(cwd)).isDirectory()) {
      throw refuse(`There is no folder at ${quotePath(input.directory)}.`, "Take the path from list_environment. For a project that has no folder yet, ask for a repository there with prepare_repository.");
    }
    if (await this.work.owns(cwd)) {
      throw refuse(`${quotePath(cwd)} is a worktree that tropero made for one piece of work, and it is removed when that work ends: no session is opened there.`, "Take the folder of the project from list_environment.");
    }
    this.day.requireOpen(caller, operation);
    const project = projectOf(cwd);
    const root = quotePath(projectRoot(project));
    const splits = this.work.gives({ role: "manager", project });
    if (role === "manager" && !splits) {
      throw refuse(`${root} is not a Git repository, and a Manager works by giving each piece of work to a Lead on a branch of its own: it could give no work there.`, 'Open a Lead there instead: "role": "lead".');
    }
    if (!this.trusted(project)) {
      throw new TroperoError({
        category: "not_authorized",
        operation,
        message: `The user has not trusted the project at ${root}, so no session is opened there for you: a session that starts in a folder loads the settings and commands that folder carries.`,
        nextAction: `Only the user can trust it, with "tropero trust ${root}". Tell them that; do not look for another folder that reaches the same files.`,
      });
    }
    // Chỗ đã có ghế giữ, và trần số ghế: xét lại sau lần chờ đọc transcript, ngay trước khi mở.
    const toIt = (name: string) => {
      const stopped = this.ledger.findSessionByHandle(name)?.haltedAt != null ? ` The user halted ${name}: it runs again only after "tropero resume ${name}".` : "";
      return `Nothing was opened, and nothing was sent to ${name}. What the user wants there, the user says to ${name} in the Paseo app: tell them its name.${stopped}`;
    };
    const held = (): string | null => {
      const here = this.ledger.openSeats().filter((seat) => seat.project === project);
      const manager = here.find((seat) => seat.role === "manager")?.handle;
      if (manager) return `Already open: ${manager} is the Manager of this project${role === "lead" ? ", and work in a project that has a Manager goes through it" : ""}. ${toIt(manager)}`;
      const lead = role === "lead" ? here.find((seat) => seat.role === "lead" && seat.kind !== "managed")?.handle : undefined;
      if (!lead) return null;
      const several = splits ? " For several pieces of work in this repository, open a Manager here instead: it gives each piece to a Lead on a branch of its own." : "";
      return `Already open: ${lead} is a Lead in this project. ${toIt(lead)}${several}`;
    };
    const room = () => {
      if (this.seating.has(project)) throw new TroperoError({ category: "agent_busy", operation, message: "A session is being opened in this project right now.", nextAction: "Call list_staff in a moment to see it." });
      const open = this.ledger.openSeats().length + this.seating.size;
      if (open < this.limits.maxOpenSeats) return;
      throw refuse(
        `${plural(open, "Lead, Manager or Chief is", "Leads, Managers and Chiefs are")} open, and from ${this.limits.maxOpenSeats} on you cannot open another.`,
        'Only the user can make room: "tropero close <name>" retires a session, and "tropero config set limits.maxOpenSeats <n>" raises the limit from the next start of the daemon. Tell them which sessions list_environment shows idle with no agent open.',
      );
    };
    const already = held();
    if (already) return already;
    room();
    const { provider, mode } = role === "manager" ? { provider: caller.provider, mode: DEFAULT_MODE.manager } : this.leadFor(caller);
    const setup = this.seatSetup(role, provider, cwd, project, mode, operation);
    // Lời của người được chép sau mọi phép kiểm khác (như D70): không có lời nào thì không có gì để một ghế mới phục vụ.
    const intent = await this.intents.capture(caller, null, null, { always: true });
    if (!intent) throw refuse("The user has not asked you for anything yet. A session is opened only to carry out something the user asked for.", "Wait until the user tells you what they want.");
    this.requireStanding(caller, operation);
    const now = held();
    if (now) return now;
    room();
    this.seating.add(project);
    try {
      const shown = this.limits.intentMaxChars > 0 ? this.intents.view(intent) : null;
      const { seat, tookOver } = await this.seatAt({
        role,
        provider,
        cwd,
        project,
        setup,
        operation,
        // Chết giữa lúc mở: phiên host tạo dở không được nhận về làm một ghế thiếu lời người; Chief hoặc người mở lại.
        recovery: "discard",
        prompt: (handle) => coordinatorBrief({ handle, role, chief, root: projectRoot(project), intent: shown, part: input.part }),
        onCommit: (row) => {
          // Phiên host của ghế đã được tạo, nhưng Chief vừa bị dừng hay bị đóng: ghế không được ghi, và phiên host đó bị dừng.
          this.requireStanding(caller, operation);
          this.intents.seed(row.id, intent);
          this.ledger.noteOrigin(row.id, caller.id, input.part.trim());
        },
      });
      return [
        `Started: ${seat.handle}, ${role === "manager" ? "the Manager of the project" : "a Lead"} in ${root}, on ${provider}.`,
        `It opened with ${shown ? "the user's messages to you, unchanged, and with your part." : "your part only: this environment does not copy the user's words (limits.intentMaxChars is 0), so it has none of their messages."}${tookOver ? " It also took over the unfinished work that the Manager before it gave in this project." : ""}`,
        `You supervise it: list_staff shows it. The user talks to it in the Paseo app, in the workspace named "${workspaceTitle(seat)}".`,
      ].join("\n");
    } finally {
      this.seating.delete(project);
    }
  }

  /** Tạo phiên host của một ghế đã qua mọi phép kiểm. `kind: "managed"`: ghế Lead của một phân công (D69). */
  private async launchSeat(input: {
    role: SeatRole;
    provider: string;
    cwd: string;
    project: string;
    handle: string;
    setup: ReturnType<Orchestrator["seatSetup"]>;
    title?: string;
    prompt?: string;
    kind?: "managed";
    recovery?: "adopt" | "discard";
    onCommit?: (row: SessionRow) => void;
  }): Promise<SessionRow> {
    const id = newSessionId();
    const seat = await this.launch(
      id,
      { provider: input.provider, cwd: input.cwd, title: input.title ?? input.handle, ...input.setup.spec, ...(input.prompt !== undefined ? { prompt: input.prompt } : {}) },
      {
        role: input.role,
        id,
        handle: input.handle,
        project: input.project,
        mode: input.setup.mode,
        recovery: input.recovery ?? "adopt",
        definitionHash: input.setup.definitionHash,
        ...(input.kind ? { kind: input.kind } : {}),
        onCommit: (row, live) => {
          input.onCommit?.(row);
          this.ledger.noteWorkspace(row.id, live.workspaceId);
        },
      },
    );
    await this.guarded(() => this.nameWorkspaces());
    return seat;
  }

  /**
   * Đặt tên các workspace mà tropero còn nợ (D99): của ghế vừa mở, vừa sang workspace khác, hoặc vừa đóng. Người tìm một ghế trong
   * app của host bằng tên này. Ghế chưa có dòng nào (mở trước khi có bảng, hoặc được nhận về sau một lần chết giữa chừng) thì
   * workspace của nó được hỏi từ host ở đây. Host không trả lời thì món nợ ở lại cho vòng sau; workspace không còn thì hết nợ.
   */
  private async nameWorkspaces(): Promise<void> {
    if (this.naming) return;
    this.naming = true;
    try {
      for (const seat of this.ledger.seatsWithoutWorkspace()) {
        const live = await this.host.getSession(seat.hostSessionId);
        this.ledger.noteWorkspace(seat.id, live?.workspaceId ?? null);
      }
      // Một workspace mà host không chịu đặt tên không giữ chân các workspace sau nó: món nợ của nó ở lại, lỗi đầu tiên được báo sau cùng.
      const failures: unknown[] = [];
      for (const { seat, workspaceId } of this.ledger.workspacesOwed()) {
        try {
          await this.host.renameWorkspace(workspaceId, workspaceTitle(seat));
        } catch (error) {
          if (!isTroperoError(error) || error.category !== "target_not_found") {
            failures.push(error);
            continue;
          }
        }
        // Ghế đóng trong lúc chờ host thì cái tên vừa đặt đã cũ: món nợ ở lại cho vòng sau.
        if ((this.ledger.getSession(seat.id)?.closedAt === null) === (seat.closedAt === null)) this.ledger.settleWorkspace(seat.id, workspaceId);
      }
      if (failures.length > 0) throw failures[0];
    } finally {
      this.naming = false;
    }
  }

  /**
   * Cấp trên và các cấp dưới trực tiếp của một ghế lúc này, theo tên (D58). `mute`: các cấp dưới mà người giữ hiện tại
   * không có tool viết lên (D66), vì phiên của chúng mở khi chưa có cấp trên.
   */
  supervisionOf(seat: SessionRow): { supervisor: string | null; staff: string[]; mute: string[] } {
    const open = this.ledger.openSeats();
    const staff = staffOf(seat, open);
    const name = (other: SessionRow) => other.handle ?? other.id;
    return { supervisor: supervisorOf(seat, open)?.handle ?? null, staff: staff.map(name), mute: staff.filter((other) => !this.supervision.canWriteUp(other)).map(name) };
  }

  /** Ném lỗi khi ghế Manager của dự án, hoặc ghế Chief, đang có phiên giữ. */
  private requireVacant(role: SeatRole, project: string, operation: string): void {
    if (role === "lead") return;
    const holder = this.ledger.openSeats().find((seat) => seat.role === role && (role === "chief" || seat.project === project));
    if (!holder) return;
    const handle = holder.handle ?? holder.id;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      // Dự án của một repo là thư mục `.git` chung của nó (D57): nói bằng thư mục repo, thứ người nhận ra.
      message:
        role === "chief"
          ? `${handle} is already the Chief.`
          : `${handle} is already the Manager of this project (${project.endsWith(`${path.sep}.git`) ? `the Git repository at ${path.dirname(project)}, every worktree of it included` : `the directory ${project}`}).`,
      nextAction: `Talk to ${handle}. "tropero renew ${handle}" gives it a fresh session; "tropero close ${handle}" retires it, and a new one can be opened after that.`,
    });
  }

  /** Phần của một phiên host do vai và chế độ của ghế quyết định. Ném lỗi khi chế độ không có, hoặc provider không giữ được nó. */
  private seatSetup(role: SeatRole, provider: string, cwd: string, project: string | null, mode: LeadMode, operation: string, managed = false) {
    const title = SEAT_TITLE[role];
    if (role !== "lead" && mode !== "orchestrate") {
      throw new TroperoError({ category: "invalid_request", operation, message: `A ${title} has no "${String(mode)}" mode: it supervises and does not carry out work.`, nextAction: "Leave the mode out." });
    }
    if (!LEAD_MODES.includes(mode)) {
      throw new TroperoError({ category: "invalid_request", operation, message: `Unknown Lead mode "${String(mode)}".`, nextAction: `Use one of: ${LEAD_MODES.join(", ")}.` });
    }
    if (mode === "orchestrate" && !this.host.capabilities(provider).restrictCapabilities) {
      throw new TroperoError({
        category: "host_unsupported",
        operation,
        message: `A ${role === "lead" ? 'Lead in "orchestrate" mode' : title} must be unable to change files or run commands, and the built-in tools of ${provider} cannot be limited on this host.`,
        nextAction: `Open it ${role === "lead" ? 'in "flexible" mode, or ' : ""}on a provider whose tools can be limited, such as Claude Code.`,
      });
    }
    const systemPrompt = role === "lead" ? leadPrompt(mode) : supervisorPrompt(role, this.work.gives({ role, project }));
    const capabilities = mode === "orchestrate" ? ORCHESTRATE_CAPABILITIES : null;
    return {
      mode,
      spec: { systemPrompt, unattended: true, ...(capabilities ? { capabilities: [...capabilities] } : {}) },
      definitionHash: configHash({ systemPrompt, capabilities }, this.toolsOf({ role, cwd, project, definition: null, depth: 0, managed })),
    };
  }

  /** Ghế đang mở mang tên này. Tên lạ, tên của một agent và ghế đã nghỉ bị từ chối kèm việc nên làm. */
  private requireSeat(name: string, operation: string): Seat {
    const seat = this.ledger.findSessionByHandle(name);
    if (!seat || !isSeat(seat.role)) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No Lead, Manager or Chief is called "${name}".`, nextAction: 'Run "tropero status" to see them.' });
    }
    if (seat.closedAt !== null) throw new TroperoError({ category: "invalid_request", operation, message: `${name} is closed.`, nextAction: `Open a new one with "tropero ${seat.role}".` });
    return seat as Seat;
  }

  /** Điền dự án cho các ghế mở từ trước khi sổ cái có cột này (D57). */
  private backfillProjects(): void {
    for (const seat of this.ledger.openSeats()) if (seat.project === null) this.ledger.setProject(seat.id, projectOf(seat.cwd));
  }

  // --- Người giữ mới của một ghế (D32, D50) ---

  /**
   * Chuyển một ghế sang phiên host mới. Phiên tropero giữ nguyên: tên, agent đang mở, kết quả, bộ đếm; phiên host mới mở đầu
   * bằng bản bàn giao dựng từ sổ cái. `note: false`: không hỏi phiên cũ ghi chú bàn giao. `mode`: bỏ trống thì giữ chế độ cũ.
   */
  async renewSeat(input: { session: string; mode?: LeadMode; note?: boolean }): Promise<RenewReport> {
    const operation = "orchestrator.renewSeat";
    const root = this.requireSeat(input.session, operation);
    const handle = root.handle ?? root.id;
    if (this.renewing.has(root.id)) throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already being renewed.`, nextAction: "Wait for that renewal to finish." });
    // Phiên mới sẽ mở một lượt để đọc bản bàn giao: trong một ghế bị dừng không gì được chạy (D102). Hỏi lại trong giao dịch chuyển
    // phiên: người có thể dừng ghế trong lúc phiên cũ viết ghi chú bàn giao hay phiên host mới đang được tạo.
    const halted = () =>
      this.ledger.getSession(root.id)?.haltedAt != null ? new TroperoError({ category: "invalid_request", operation, message: `${handle} is halted.`, nextAction: `Resume it first with "tropero resume ${handle}", then renew it.` }) : null;
    const refusal = halted();
    if (refusal) throw refusal;
    const setup = this.seatSetup(root.role, root.provider, root.cwd, root.project, input.mode ?? root.mode ?? DEFAULT_MODE[root.role], operation, root.kind === "managed");

    // Từ đây hộp thư đi giữ tin của phiên này (xem constructor): tin giao lúc này sẽ tới phiên host sắp bị dừng.
    this.renewing.add(root.id);
    try {
      const note = input.note === false ? { text: null, why: "not asked for" } : await this.askHandoffNote(root);
      // Lời người nói sau lần giao gần nhất chỉ nằm trong transcript của phiên cũ: chép vào sổ cái trước khi phiên đó mất.
      const intent = await this.intents.capture(root, null, null, { always: true }).catch(() => this.ledger.latestIntent(root.id));
      // Provider chỉ báo tổng theo phiên: đọc số cuối của phiên cũ, vì phiên mới đếm lại từ 0.
      const last = await this.host.getSession(root.hostSessionId).catch(() => null);
      if (last) this.meter(root, last, null);

      const prompt = handoffPrompt({
        handle,
        role: root.role,
        intent: intent ? this.intents.whole(intent) : null,
        work:
          root.role === "lead"
            ? {
                agents: describeAgents(this.views.listAgents(root.id)),
                // Kết quả chưa tới được phiên cũ không nằm ở đây: nó tới phiên mới bằng tin, như mọi kết quả.
                results: this.ledger.latestResultsOwnedBy(root.id, HANDOFF_RESULTS).filter((result) => result.messageId !== null && this.ledger.getMessage(result.messageId)?.state === "confirmed").map((result) => {
                  const { ref, handle: agent, definition, title, status } = this.evidence.view(result);
                  return { ref, handle: agent, definition, title, status };
                }),
              }
            : null,
        mail: this.supervision.handoffMail(root),
        origin: ((origin) => (origin ? { chief: this.ledger.getSession(origin.openedBy)?.handle ?? "the Chief", part: origin.part } : null))(this.ledger.originOf(root.id)),
        asked: this.asks.openOf(root.id).map((ask) => ({ question: ask.question, ageMs: this.clock.now() - ask.createdAt })),
        requested: this.requests.openOf(root.id),
        note: note.text,
        standing: root.role === "manager" && root.project !== null ? this.work.standing(root.project) : [],
        events: root.role === "manager" ? this.triggers.handoff(root.id) : [],
        ...((assignment) => (assignment ? { assignment: this.work.view(assignment), submitted: this.work.submitted(assignment) } : {}))(this.work.assignmentOf(root)),
      });
      // Agent đang được tạo dưới phiên host cũ phải có mặt trên host trước khi phiên đó bị dừng, để được cắt ra kịp (D54).
      while ([...this.starting.values()].some((entry) => entry.ownerId === root.id)) await sleep(20);
      // Mỗi lần thử một token riêng: lần thử hỏng thu hồi token của nó.
      const renew = async (workspaceId: string | null) => {
        const token = this.hasTools(root.provider) ? this.ledger.issueToken(root.id) : null;
        const spec = await this.withDefaults({ provider: root.provider, cwd: root.cwd, title: last?.title ?? handle, ...setup.spec, prompt, ...(workspaceId !== null ? { workspaceId } : {}) }, token);
        return renewTrackedSession({ host: this.host, ledger: this.ledger }, root, spec, {
          mode: setup.mode,
          definitionHash: setup.definitionHash,
          tokenHash: token ? this.ledger.tokenHash(token) : null,
          refusal: halted,
          onMove: (live) => {
            this.intents.seal(root.id);
            this.ledger.noteWorkspace(root.id, live.workspaceId);
          },
        });
      };
      // Phiên mới mở trong chính workspace của ghế (D99): một ghế là một dòng trong app của host, đổi phiên bao nhiêu lần cũng vậy.
      // Người đã archive workspace đó thì host mở một workspace mới, và nó được đặt tên như lúc mở ghế.
      // Ghế nhận về từ một phiên người mở tay (D122) đang ở workspace của người: phiên tropero mở thay nó có workspace riêng.
      const workspaceId = this.attachments.handOpened(root) ? null : (this.ledger.workspaceOf(root.id) ?? last?.workspaceId ?? null);
      const renewed = await renew(workspaceId).catch((error: unknown) => {
        if (workspaceId === null || !isTroperoError(error) || error.category !== "target_not_found") throw error;
        return renew(null);
      });
      await this.guarded(() => this.nameWorkspaces());
      // Mọi thứ trong bộ nhớ về phiên này là của phiên host cũ.
      this.forget(root.id);
      return {
        handle,
        role: root.role,
        provider: renewed.provider,
        cwd: renewed.cwd,
        mode: setup.mode,
        generation: renewed.generation,
        hostSessionId: renewed.hostSessionId,
        replaced: root.hostSessionId,
        agents: this.views.openAgents(root.id).length,
        note: note.text !== null,
        noteMissing: note.why,
      };
    } finally {
      this.renewing.delete(root.id);
      this.touch(root.id);
    }
  }

  /**
   * Cho một ghế nghỉ hẳn (D56): dừng phiên host của nó và đóng phiên. Ghế còn agent có nhiệm vụ đang mở thì bị từ chối.
   * Kết quả đã có và thư đã gửi mà ghế chưa nhận được kể lại trong báo cáo, để người đọc thay.
   */
  async closeSeat(input: { session: string }): Promise<CloseReport> {
    const operation = "orchestrator.closeSeat";
    const seat = this.requireSeat(input.session, operation);
    // Ghế của một phân công: phân công kết thúc cùng nó, và worktree của nó đi qua phép chứng minh trước khi gỡ (D72, D77).
    const assignment = this.work.assignmentOf(seat);
    if (!assignment) return this.retireSeat(seat, operation);
    const { closed, work } = await this.work.end(assignment, seat, null);
    return { ...closed, work };
  }

  /** Tên các agent còn nhiệm vụ mở hoặc đang được tạo dưới một ghế. */
  private atWork(seatId: SessionId): string[] {
    return [...this.views.openAgents(seatId).map((agent) => agent.handle), ...[...this.starting.values()].filter((entry) => entry.ownerId === seatId).map((entry) => entry.handle)];
  }

  /** Đóng một ghế đã được xác định. `by`: ghế đã ra lệnh đóng, `null` khi là người. `onClose` chạy trong cùng giao dịch đóng phiên trong sổ cái. */
  private async retireSeat(seat: Seat, operation: string, by: SessionId | null = null, onClose?: () => void): Promise<CloseReport> {
    const handle = seat.handle ?? seat.id;
    // Sổ cái chỉ đếm lượt nó thấy kết thúc. Ghế do một sự kiện mở ra mà chưa có lượt nào được hỏi lại ở host trước khi gì được
    // đóng: phiên đã trả lời hay đã gọi tool thì nó đã đọc sự kiện, dù lượt đầu còn chạy hay tropero đã lỡ lúc lượt đó kết thúc.
    const idle = seat.turns === 0 && this.triggers.openedSeat(seat.id) && !(await this.hasActed(seat));
    if (this.renewing.has(seat.id)) throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is being renewed.`, nextAction: "Wait for that renewal to finish." });
    const working = this.atWork(seat.id);
    if (working.length > 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} still has ${plural(working.length, "agent", "agents")} at work: ${working.join(", ")}.`,
        nextAction: `Wait for their results, or stop them with "tropero stop ${handle}". Then close ${handle}.`,
      });
    }
    const undelivered = this.ledger.unreceivedResults(seat.id).map((result) => {
      const { ref, handle: agent, title, status } = this.evidence.view(result);
      return { ref, agent, title, status };
    });
    const mail = this.supervision.unread(seat);
    const staff = staffOf(seat, this.ledger.openSeats());
    // Đóng trong sổ cái ngay, cùng khối đồng bộ với báo cáo ở trên (D68): từ đây thư gửi ghế này bị từ chối và lệnh đổi phiên
    // không chen vào được, nên không gì lọt vào phiên host sắp dừng. Đóng trước cũng để bộ theo dõi không hiểu việc dừng thành mất lượt.
    const { told, events } = this.ledger.transaction(() => {
      this.ledger.closeSession(seat.id);
      this.asks.drop(seat.id);
      this.requests.drop(seat.id);
      onClose?.();
      // Ghế đã gửi thư mà ghế này chưa đọc: nó được báo, để không chờ một câu trả lời sẽ không tới (D108). Sự kiện của trigger mà
      // ghế này chưa đọc trở về hàng chờ của người (D116).
      return { told: this.supervision.tellSenders(seat, by), events: this.triggers.seatClosed(seat.id, idle && this.ledger.getSession(seat.id)?.turns === 0) };
    });
    this.forget(seat.id);
    // Cổng đang chạy cho các nhóm ứng viên của ghế này không còn ai chờ.
    this.work.release([seat.id]);
    // Mục của ghế này rời hàng chờ của người.
    this.calls.sweep();
    const above = staff[0] ? supervisorOf(staff[0], this.ledger.openSeats()) : null;
    let stopError: string | null = null;
    try {
      await this.host.terminate(seat.hostSessionId);
    } catch (error) {
      // Ghế đã nghỉ trong sổ cái; phiên host còn sống thì người dừng nó bằng tay.
      if (!(isTroperoError(error) && error.category === "target_not_found")) stopError = error instanceof Error ? error.message : String(error);
    }
    // Tin còn chờ của ghế hỏng ở vòng sau, và agent đã xong của nó được dọn.
    this.schedule(0, true);
    return {
      handle,
      role: seat.role,
      hostSessionId: seat.hostSessionId,
      stopError,
      undelivered,
      mail,
      mailTold: told,
      events,
      staff: staff.map((other) => other.handle ?? other.id),
      staffNow: above ? (above.handle ?? above.id) : null,
      standing: seat.role === "manager" && seat.project !== null ? this.work.standing(seat.project) : [],
    };
  }

  /** Phiên host của một ghế đã nói hay đã gọi tool lần nào chưa. Host không trả lời thì không có dấu hiệu nào: `false`. */
  private async hasActed(seat: Seat): Promise<boolean> {
    try {
      return (await this.host.readTranscript(seat.hostSessionId, { limit: 20 })).some((entry) => entry.role !== "user");
    } catch {
      return false;
    }
  }

  /** Hỏi phiên host sắp bị thay một ghi chú bàn giao. Không có ghi chú thì `text` là `null` kèm lý do, và việc đổi phiên vẫn đi tiếp. */
  private async askHandoffNote(root: Seat): Promise<{ text: string | null; why: string | null }> {
    const none = (why: string) => ({ text: null, why });
    const id = newRequestId();
    const marker = requestMarker(id);
    try {
      const live = await this.host.getSession(root.hostSessionId);
      if (!live || live.archived || live.status === "closed" || live.status === "error") return none("the earlier session was no longer running");
      // `interrupt`: lượt đang chạy của phiên cũ đằng nào cũng mất, và `queue` thì phải chờ hết lượt đó.
      await this.host.deliver(root.hostSessionId, { messageId: id, text: handoffNoteRequest({ handle: root.handle ?? root.id, role: root.role, id }), behavior: "interrupt" });
      // Tin này đi thẳng, không qua hộp thư đi, nên không gì giữ nó lại khi người dừng ghế giữa lúc nó được gửi (D102): lệnh
      // dừng đã huỷ lượt đang chạy trước khi lượt này mở ra thì chính chỗ này huỷ nó.
      if (this.ledger.getSession(root.id)?.haltedAt != null) {
        await this.host.cancelTurn(root.hostSessionId).catch(() => undefined);
        return none("the user halted the session");
      }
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
  async delegate(callerId: SessionId, input: DelegateInput): Promise<Delegation> {
    return (await this.startAgents(callerId, input, null)).started[0] as Delegation;
  }

  /**
   * Giao cùng một nhiệm vụ cho `candidates` agent, mỗi agent một worktree từ cùng một commit (D79, D91). Chủ nhận một bảng so các
   * bản qua được cổng của dự án, không nhận từng kết quả. Ứng viên nào không mở được thì nằm ở `failed`; không cái nào mở được
   * thì lời gọi ném lỗi của cái đầu tiên.
   */
  delegateCandidates(callerId: SessionId, input: DelegateInput, candidates: number): Promise<CandidateDelegation> {
    return this.startAgents(callerId, input, candidates);
  }

  private async startAgents(callerId: SessionId, input: DelegateInput, candidates: number | null): Promise<CandidateDelegation> {
    const operation = "orchestrator.delegate";
    const caller = this.requireCaller(callerId, operation);
    const own = this.requireDelegator(caller, operation);
    const definition = this.resolveDefinition(caller, input.agentType, operation);
    const plan = await this.models.plan(caller, definition, input, operation);
    const terms = candidates === null ? null : await this.work.contests.terms(caller, candidates, operation);
    // Từ đây tới lúc giữ chỗ không có lần `await` nào: sức chứa và làn được xét rồi giữ trong cùng một nhịp. Mốc dừng cũng thế
    // (D102): lệnh dừng chờ mọi agent đã giữ chỗ rồi dừng chúng, nên agent giữ chỗ sau mốc là agent không ai dừng.
    this.requireStanding(caller, operation);
    this.requireSettledHost(caller, operation);
    const count = candidates ?? 1;
    this.requireCapacity(caller, own, operation, count);
    const isolated = terms !== null || input.isolation === "worktree";
    // Agent có worktree riêng không chia thư mục với ai: làn của nó chỉ phải nằm trong làn của người giao (D78).
    const writes = this.claimLane(caller, own, definition.name, input.writes ?? null, null, operation, isolated ? null : caller.cwd);
    const identity: Identity = { role: "agent", cwd: caller.cwd, project: null, definition: definition.name, depth: this.depthOf(caller.id) + 1, managed: false };
    // Giữ chỗ trước lần `await` đầu tiên: từ đây các agent này đã tính vào sức chứa của chủ và của cây, và đã giữ làn của chúng.
    const seats = Array.from({ length: count }, () => {
      const seat = { id: newSessionId(), requestId: newRequestId(), handle: `${definition.name}-${this.ledger.nextSequence(`handle:${definition.name}`)}` };
      this.starting.set(seat.id, { ...identity, ownerId: caller.id, rootId: this.rootOf(caller.id), handle: seat.handle, writes, apart: isolated });
      return seat;
    });
    const contest = terms ? this.work.contests.open(caller, terms, input.title, count) : null;
    const started: Delegation[] = [];
    const failed: unknown[] = [];
    try {
      // Từng agent một: hai lệnh `git worktree add` chạy cùng lúc trên một repo tranh khoá của nhau.
      for (const seat of seats) {
        try {
          started.push(await this.startAgent(caller, own, definition, plan, input, { ...seat, identity, writes, isolated, contest, base: terms?.base ?? null }, operation));
        } catch (error) {
          // Một lời giao thường hỏng thì hỏng; một nhóm thì chạy với các ứng viên mở được.
          if (!contest) throw error;
          failed.push(error);
        }
      }
    } finally {
      for (const seat of seats) this.starting.delete(seat.id);
      if (contest) this.work.contests.launched(contest);
    }
    if (started.length === 0) throw failed[0];
    return { title: input.title, asked: count, started, failed: failed.map((error) => (error instanceof Error ? error.message : String(error))), base: terms?.base ?? null, gates: terms?.gates ?? [] };
  }

  /** Mở một agent đã được giữ chỗ, và ghi nhiệm vụ của nó trong cùng giao dịch ghi phiên. */
  private async startAgent(
    caller: SessionRow,
    own: RequestRow | null,
    definition: AgentDefinition,
    plan: Awaited<ReturnType<Models["plan"]>>,
    input: DelegateInput,
    seat: { id: SessionId; requestId: RequestRow["id"]; handle: string; identity: Identity; writes: string[] | null; isolated: boolean; contest: ContestRow | null; base: string | null },
    operation: string,
  ): Promise<Delegation> {
    const { id, requestId, handle, identity, writes } = seat;
    let place: Place | null = null;
    let opened: SessionRow | null = null;
    try {
      place = seat.isolated ? await this.work.isolation.create(caller, handle, operation, seat.base) : null;
      const cwd = place?.cwd ?? caller.cwd;
      // Agent có tool của tropero thì phải kết thúc bằng `report_result` kèm ticket; không có thì tin cuối là kết quả.
      const ticket = this.hasTools(plan.spec.provider) ? newTicket() : null;
      const attached = this.evidence.attach(caller, input.files ?? [], operation, ticket !== null);
      const intent = await this.intents.capture(caller, own);
      // Loại chỉ đọc mà provider không giới hạn được tool: lời dặn là thứ duy nhất còn lại.
      const unenforced = writes === null && plan.unsupported.some((field) => field.field === "capabilities") ? [READ_ONLY_LIMIT] : [];
      const terms: Brief = { acceptance: input.acceptance, constraints: this.limitsFor(caller, own, [...unenforced, ...(input.constraints ?? [])]), writes };
      const brief = childBrief({
        handle,
        ownerHandle: caller.handle ?? "your owner",
        title: input.title,
        task: input.task,
        requestId,
        ticket,
        attachments: attached.text,
        ...terms,
        intent: intent ? this.intents.view(intent) : null,
        delegates: ticket ? this.delegatesOf({ ...identity, cwd }) : [],
        place: place ? { cwd, branch: place.worktree.branch, base: place.worktree.base, setup: place.setup } : null,
      });

      opened = await this.launch(
        id,
        {
          ...plan.spec,
          cwd,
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
          definitionHash: configHash(plan.spec, this.toolsOf({ ...identity, cwd })),
          // Chết giữa chừng thì dừng phiên con: chủ chưa từng được báo "đã nhận".
          recovery: "discard",
          onCommit: (row) => {
            this.requireStillOwning(caller, own, operation);
            if (place) this.work.isolation.bind(place, row.id);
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
            if (seat.contest) this.ledger.work.addContestEntry(seat.contest.id, requestId);
          },
        },
      );
    } finally {
      // Agent không mở được thì worktree vừa tạo được gỡ ngay: chưa ai làm gì trong đó.
      if (place) this.work.isolation.opened(place, opened);
      this.starting.delete(id);
    }
    this.touch(id);
    return {
      handle,
      definition: definition.name,
      provider: plan.spec.provider,
      thinking: input.thinking ?? null,
      unsupported: plan.unsupported,
      writes,
      place: place ? { branch: place.worktree.branch, base: place.worktree.base, ownerDirty: place.ownerDirty } : null,
    };
  }

  // --- Khung nhìn và trần của cây: phần làm việc nằm ở `Views`, `Models`, `TreeBudgets` ---

  /** Các agent đang mở của `callerId`. */
  listAgents(callerId: SessionId): AgentView[] {
    return this.views.listAgents(callerId);
  }

  /** Mỗi cây một mục, cho người đứng ngoài. */
  trees(options: { root?: string; closed?: boolean } = {}): TreeView[] {
    return this.views.trees(options);
  }

  /** Việc các Manager đã giao, theo dự án, cho người đứng ngoài. */
  workOverview(): ProjectWorkView[] {
    return this.work.overview();
  }

  /** Thứ đang chờ người dùng: trần của cây, phiên gốc nên đổi, câu hỏi và cảnh báo đang mở. */
  inbox(): InboxItem[] {
    return this.views.inbox();
  }

  /** Các model trong `modelChoices` mà host không chạy được, kèm lý do: để báo cho người lúc khởi động. */
  unusableModelChoices(): Promise<Array<{ model: string; reason: string }>> {
    return this.models.unusable();
  }

  /** Dự án này đã được người tin chưa (D80). */
  private trusted(project: string): boolean {
    return this.options.trusted?.(project) === true;
  }

  /**
   * Bản đọc môi trường (G10): dự án, ghế, việc đang đứng, điều chờ người, mức dùng hôm nay. `text` là bảng mà Chief và người
   * cùng đọc (D98). `filter`: chỉ dự án có tên hoặc đường dẫn chứa chuỗi này.
   */
  async readEnvironment(filter: string | null = null): Promise<{ view: EnvironmentView; text: string }> {
    const view = await this.environment.read(filter);
    return { view, text: describeEnvironment(view, this.clock.now()) };
  }

  /** Mức dùng hôm nay của cả môi trường so với trần ngày (D107). */
  environmentBudget(): DayBudgetView {
    this.day.sync();
    return this.day.view();
  }

  /** Người cho hôm nay thêm token vào trần ngày. */
  addEnvironmentBudget(tokens: number): DayBudgetView {
    return this.day.add(tokens);
  }

  /** Phần các agent đang làm còn có thể dùng thêm theo trần nhiệm vụ và trần cây của chính chúng (D107); `null`: không trần nào chặn. */
  private exposure(): number | null {
    const { taskMaxTokens, treeMaxTokens } = this.limits;
    const open = this.ledger.openRequests();
    if (open.length === 0) return 0;
    if (taskMaxTokens <= 0 && treeMaxTokens <= 0) return null;
    const tasks = new Map<SessionId, number>();
    for (const request of open) {
      const treeId = this.ledger.getSession(request.targetId)?.treeId;
      if (treeId) tasks.set(treeId, (tasks.get(treeId) ?? 0) + (taskMaxTokens > 0 ? Math.max(0, taskMaxTokens - request.tokens) : Number.POSITIVE_INFINITY));
    }
    let total = 0;
    for (const [treeId, left] of tasks) {
      const tree = this.ledger.getTree(treeId);
      total += Math.min(left, treeMaxTokens > 0 ? Math.max(0, treeMaxTokens + tree.tokensAdded - tree.tokens) : Number.POSITIVE_INFINITY);
    }
    return total;
  }

  // Trần token của cây (D35): xem `TreeBudgets`.

  /** Mức dùng và trần của cây chứa `handle`. */
  budgetOfTree(handle: string): { root: string; budget: TreeBudget } {
    return this.budgets.ofTree(handle);
  }

  /** Người cho cây chứa `session` thêm token. */
  addBudget(input: { session: string; tokens: number }): { root: string; budget: TreeBudget } {
    return this.budgets.add(input);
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
   * Agent có worktree riêng chỉ báo cáo được việc đã nằm trên nhánh của nó (D90): chủ của nó không nhận thứ gì khác. Thay đổi
   * chưa commit và file chưa theo dõi còn trong worktree thì báo cáo bị từ chối, lúc agent còn trong lượt và sửa được ngay.
   */
  private async requireOnBranch(caller: SessionRow): Promise<void> {
    const place = this.work.isolation.placeOf(caller.id);
    if (!place) return;
    // Không đọc được worktree thì không chặn: số đo trên kết quả sẽ nói vì sao.
    const left = await this.work.isolation.loose(caller.id).catch(() => []);
    if (left.length === 0) return;
    this.ledger.countTree(caller.treeId, "rejections");
    const shown = left.slice(0, 10).map((line) => `- ${line}`);
    if (left.length > shown.length) shown.push(`- … and ${left.length - shown.length} more`);
    throw new TroperoError({
      category: "invalid_request",
      operation: "orchestrator.reportResult",
      message: `Your worktree holds ${plural(left.length, "thing that is", "things that are")} not on your branch ${place.branch}, and your owner receives only what is committed there:\n${shown.join("\n")}\nThis report was not recorded.`,
      nextAction: 'Commit what belongs to your work, unfinished work included, and delete what does not. Then call report_result again. If you cannot commit, report "not_done" and say why under gaps.',
    });
  }

  /**
   * Agent của `id` còn đang làm, hoặc tin của chúng còn trên đường tới `id`: khi đó `id` chưa biết hết kết quả của việc nó đã giao,
   * nên chưa báo cáo được. `null`: không còn gì đang chờ.
   */
  private pendingFromAgents(id: SessionId): { message: string; nextAction: string } | null {
    const open = [
      ...this.views.openAgents(id).map((agent) => `${agent.handle} ("${agent.title}")`),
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
          cited = this.evidence.resolve(callerId, ref, "orchestrator.reportResult").result;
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
    const results = [...new Set(refs)].map((ref) => this.evidence.resolve(caller.id, ref, operation));
    for (const { result, ref } of results) {
      const expiredAt = this.evidence.expiredAt(result);
      if (expiredAt === null) continue;
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Nothing was attached: the text of ${ref} ${expiredOn(expiredAt)}, so it would hand your owner nothing to read.`,
        nextAction: "Attach only results that still have their text, and say in your own report what the old one found.",
      });
    }
    this.ledger.setHandoff(request.id, results.map((entry) => entry.result.id));
    return { refs: results.map((entry) => entry.ref) };
  }

  /** Đọc một trang của thứ đứng sau một tham chiếu; xem `Evidence.read`. */
  readEvidence(callerId: SessionId, input: { ref: string; offset: number; limit: number }): string {
    this.requireCaller(callerId, "orchestrator.readEvidence");
    return this.evidence.read(callerId, input);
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
    const lane = input.writes && input.writes.length > 0 ? this.claimLane(caller, this.ledger.openRequestOf(caller.id), target.definition, input.writes, target.id, operation, target.cwd) : null;
    await this.deliverAnswer(question, target, { ownerHandle: caller.handle ?? "your owner", answer: input.answer, by: input.by ?? "owner", lane }, operation);
    return { handle: input.agent, writes: lane };
  }

  /**
   * Người dùng trả lời thẳng một câu hỏi đang mở, thay cho chủ của agent. Dùng được với mọi câu hỏi, ở mọi lúc:
   * đây là lối ra khi chủ bỏ quên, bận, hoặc không còn ai trò chuyện với nó. Chủ được báo lại để không trả lời lần nữa.
   * Tên là một ghế giám sát đang hỏi người bằng `ask_user` thì lời này trả lời nó; `closed` là số câu được đóng.
   * `item`: khoá của mục hàng chờ mà người đang đọc lúc trả lời (ví dụ `notice:12`). Mục đó đã đóng thì lời này bị từ chối, thay vì
   * rơi vào một câu hỏi khác của cùng phiên mà người chưa đọc.
   */
  async answerAsUser(input: { agent: string; answer: string; item?: string }): Promise<{ handle: string; owner: string | null; closed?: number }> {
    const operation = "orchestrator.answerAsUser";
    const target = this.ledger.findSessionByHandle(input.agent);
    if (input.item !== undefined && target && target.closedAt === null) {
      const open = [...this.asks.openOf(target.id).map((ask) => `ask:${ask.id}`), ...[this.ledger.openQuestion(target.id)].flatMap((question) => (question ? [`notice:${question.id}`] : []))];
      if (!open.includes(input.item)) {
        throw new TroperoError({
          category: "invalid_request",
          operation,
          message: `The question of ${input.agent} that you were reading is closed, so your answer was not sent.`,
          nextAction: open.length > 0 ? `${input.agent} has another question open: read it in "tropero inbox" before you answer.` : `${input.agent} is not waiting for an answer any more.`,
        });
      }
    }
    // Một ghế giám sát đang hỏi người (D104): lời này là câu trả lời cho nó, và đóng mọi câu nó đang để mở.
    const closed = target && target.closedAt === null && this.asks.openOf(target.id).length > 0 ? await this.asks.answer(target, input.answer.trim()) : 0;
    if (target && closed > 0) return { handle: input.agent, owner: null, closed };
    const question = target && target.closedAt === null ? this.ledger.openQuestion(target.id) : null;
    if (!target || !question) {
      const waiting = [...new Set([...this.ledger.openQuestions(), ...this.ledger.openAsks()].map((entry) => this.ledger.getSession(entry.sessionId)?.handle ?? entry.sessionId))];
      throw new TroperoError({
        category: target ? "invalid_request" : "target_not_found",
        operation,
        message: target ? `${input.agent} has no question waiting for an answer.` : `There is no session named "${input.agent}".`,
        nextAction: waiting.length > 0 ? `Waiting for an answer: ${waiting.join(", ")}.` : "No session is waiting for an answer.",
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
    // Tool của agent (báo cáo, hỏi chủ, ghi chú), thư và lần nộp của một Lead là lời của chính phiên đó: không ai nói thay nó được.
    const offered = this.toolsOf(this.identityOf(session), this.views.openAgents(session.id).length > 0)
      .map((tool) => tool.name)
      .filter((name) => rowOf(name)?.asUser === true);
    if (!offered.includes(input.tool)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: offered.length > 0 ? `"${input.tool}" is not a tool that can be called for ${input.session}.` : `${input.session} has no tools that can be called in its place.`,
        nextAction: offered.length > 0 ? `Use one of: ${offered.join(", ")}.` : 'Name the session that owns the agents; "tropero status" shows it.',
      });
    }
    // Chính người bị từ chối, không phải ghế: ghế không được ghi là đang chờ cửa mở, và không nhận tin "nhận việc lại được".
    if (TAKES_WORK.has(input.tool)) this.day.requireOpen(null, `tool.${input.tool}`);
    // Không gì chạy trong một ghế bị dừng (D102), kể cả việc người gõ thay nó: người cho nó chạy lại trước.
    const halted = this.halts.haltOf(session);
    if (halted) {
      const name = halted.handle ?? halted.id;
      throw new TroperoError({ category: "invalid_request", operation, message: `${name} is halted: nothing runs in it until you resume it.`, nextAction: `Run "tropero resume ${name}" first.` });
    }
    let result: ToolResult;
    try {
      result = await this.run(session, input.tool, input.args, "human");
    } catch (error) {
      if (!isTroperoError(error)) this.options.onError?.(error);
      return { isError: true, text: describeError(error) };
    }
    if (!result.isError && WORK_TOOLS.has(input.tool)) {
      // Ghế giám sát không có agent nào để gắn một ghi chú vào: nó được báo bằng một tin riêng, ở lượt kế tiếp.
      const given = Object.entries((typeof input.args === "object" && input.args !== null ? input.args : {}) as Record<string, unknown>).map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
      this.ledger.enqueueMessage({ recipientId: session.id, kind: OPERATOR_KIND, body: operatorMessage({ tool: input.tool, given, answer: result.text }), behavior: "queue" });
      this.touch(session.id);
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
    const targets = named.role === "agent" ? [named] : this.agentsOf(named);
    if (targets.length === 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: `${input.session} has no agents at work.`, nextAction: 'Run "tropero status" to see what is running.' });
    }
    const done: Array<{ agent: string; owner: string | null; report: StopReport }> = [];
    for (const { target, report } of await this.stopEach(targets, detail, operation, named.role !== "agent")) {
      const agent = target.handle ?? target.id;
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

  /** Các agent đang có nhiệm vụ mở mà một phiên trực tiếp làm chủ. */
  private agentsOf(owner: SessionRow): SessionRow[] {
    return this.ledger.childrenOf(owner.id).flatMap((id) => this.ledger.getSession(id) ?? []).filter((child) => this.ledger.openRequestOf(child.id));
  }

  /** Dừng mọi agent đang làm của một ghế, cùng cây con của chúng; trả về từng agent kèm kết cục. */
  private async stopAgentsOf(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>> {
    // Agent đang được mở dở dưới ghế này phải vào sổ cái trước đã: nếu không nó mọc ra sau lệnh dừng và không ai dừng nó.
    while ([...this.starting.values()].some((entry) => entry.ownerId !== null && entry.rootId === seat.id)) await sleep(20);
    return (await this.stopEach(this.agentsOf(seat), detail, operation, true)).map(({ target, report }) => ({ agent: target.handle ?? target.id, report }));
  }

  /**
   * Dừng lần lượt từng agent cùng cây con của nó. `tolerant`: đang dừng cả một nhóm, nên agent tự xong trong lúc các agent trước nó
   * được dừng thì bỏ qua, vì không còn gì để dừng.
   */
  private async stopEach(targets: SessionRow[], detail: string, operation: string, tolerant: boolean): Promise<Array<{ target: SessionRow; report: StopReport }>> {
    const done: Array<{ target: SessionRow; report: StopReport }> = [];
    for (const target of targets) {
      try {
        done.push({ target, report: await this.stopOpenTask(target, detail, operation) });
      } catch (error) {
        if (tolerant && !this.ledger.openRequestOf(target.id)) continue;
        throw error;
      }
    }
    return done;
  }

  /** Quyết định của người về một mục chờ duyệt (D73): `tropero approve` và `tropero deny`. Không tool nào của agent tới được đây. */
  decide(input: DecideInput): Promise<Decision> {
    return this.approvals.decide(input);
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
    // Một ứng viên đổi việc thì nhóm của nó không còn so được gì (D91).
    const contest = this.work.contests.openContestOf(target.id);
    if (contest) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.agent} is one of the candidates for "${contest.title}", so it cannot be given a different task while they are being compared.`,
        nextAction: "Use steer_agent to add guidance, or stop_agent to take it out of the comparison.",
      });
    }
    // Một nhiệm vụ mới là việc mới, kể cả khi agent nhận nó đang chạy: nó mang một trần nhiệm vụ mới (D107).
    this.day.requireOpen(caller, operation);
    const attached = this.evidence.attach(caller, input.files ?? [], operation, this.requireOpenTask(target, operation).reportMode === "tool");
    const own = this.ledger.openRequestOf(caller.id);
    const intent = await this.intents.capture(caller, own);
    // Mọi thứ có thể từ chối lời gọi được kiểm trước khi đụng tới agent con của nó: một lời gọi sai không được làm mất việc đang chạy.
    this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation, target.cwd);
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
    const writes = this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation, target.cwd);
    const { message, title } = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const title = input.title ?? request.title ?? "New task";
      // Ticket mới cho nhiệm vụ mới: báo cáo của nhiệm vụ cũ tới muộn sẽ mang ticket cũ và bị từ chối.
      const ticket = request.reportMode === "tool" ? newTicket() : null;
      const terms: Brief = { acceptance: input.acceptance, constraints: this.limitsFor(caller, own, [...(request.brief?.constraints.includes(READ_ONLY_LIMIT) ? [READ_ONLY_LIMIT] : []), ...(input.constraints ?? [])]), writes };
      const body = interruptBrief({
        ownerHandle: caller.handle ?? "your owner",
        title,
        task: input.task,
        ticket,
        attachments: attached.text,
        ...terms,
        // Lời của người chỉ in lại khi nó đã đổi; không đổi thì agent vẫn giữ bản cũ.
        intent: intent && intent.id !== request.intentId ? this.intents.view(intent) : null,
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
        if (id === rootId && result) report.ref = this.evidence.refOf(result);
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
    const { result, ref } = this.evidence.resolve(caller.id, input.ref, operation);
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
    if (previous.expiredAt !== null) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `The text of ${ref} ${expiredOn(previous.expiredAt)}. tropero no longer has what ${handle} was asked or what it reported, so its session cannot be continued.`,
        nextAction: "Delegate a new agent and give it the whole task afresh.",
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
        nextAction: `Continue it from its latest result, ${this.evidence.refOf(newest)}, or delegate a new agent and pass a ref in "files".`,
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
    const attached = this.evidence.attach(caller, input.files ?? [], operation, ticket !== null);
    const title = input.title ?? previous.title ?? "Follow-up";
    const intent = await this.intents.capture(caller, own);
    // Từ đây không còn `await`: việc kiểm sức chứa, giữ làn và ghi nhiệm vụ mới không bị lần giao nào khác chen vào giữa.
    this.requireSettledHost(caller, operation);
    this.requireCapacity(caller, own, operation);
    const terms: Brief = {
      acceptance: input.acceptance,
      constraints: this.limitsFor(caller, own, [...(previous.brief?.constraints.includes(READ_ONLY_LIMIT) ? [READ_ONLY_LIMIT] : []), ...(input.constraints ?? [])]),
      writes: this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation, target.cwd),
    };
    const body = resumeBrief({
      ownerHandle: caller.handle ?? "your owner",
      title,
      task: input.task,
      previous: ref,
      ticket,
      attachments: attached.text,
      ...terms,
      intent: intent && intent.id !== previous.intentId ? this.intents.view(intent) : null,
      delegates: ticket ? this.delegatesOf({ ...this.identityOf(target), depth: this.depthOf(caller.id) + 1 }) : [],
    });
    // Agent có worktree riêng chỉ làm tiếp được khi thư mục đó còn: tropero gỡ nó khi nhánh đã được ghép hoặc chủ đã đóng (D78).
    // Xét ở đây, sau mọi lần chờ: từ đây tới lúc phiên mở lại trong sổ cái không còn lần chờ nào, nên việc gỡ không chen vào được.
    const place = this.work.isolation.everOf(target.id);
    if (place && (place.state !== "ready" || this.work.isRetiring(place.id))) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} worked in a worktree of its own, which tropero has removed${place.keptRef ? `; its commits are kept at ${place.keptRef}` : ""}. Its session cannot be continued without that directory.`,
        nextAction: fresh,
      });
    }
    const message = this.ledger.transaction(() => {
      if (!this.ledger.reopenSession(target.id)) {
        throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already working again.`, nextAction: "Use steer_agent or interrupt_agent to change what it is doing." });
      }
      if (place) this.work.reoccupied(place);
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
          ? `State: finished with status "${result.status}"${result.detail ? ` (${result.detail})` : ""}; ${target.closedAt !== null ? "its session is closed" : "its result is about to be delivered"}. Result ref: ${this.evidence.refOf(result)}.`
          : "State: closed without a result.",
      );
      return lines.join("\n");
    }
    const question = this.ledger.openQuestion(target.id);
    const age = describeAge(this.clock.now() - (question?.createdAt ?? request?.createdAt ?? this.clock.now()));
    const agents = this.views.openAgents(target.id);
    lines.push(
      question
        ? `State: paused for ${age}, waiting for your answer. Answer with reply_agent.`
        : agents.length > 0
          ? `State: started ${age} ago; it has agents of its own working: ${agents.map((agent) => `${agent.handle} ("${agent.title}")`).join(", ")}.`
          : `State: working for ${age}.`,
    );
    if (question) lines.push(`Its question:\n${quoteAgentText(truncateMiddle(question.body, this.limits.entryMaxChars))}`);
    if (request?.brief?.writes) lines.push(`Lane: ${describeLane(request.brief.writes)}.`);
    const place = this.work.isolation.placeOf(target.id);
    if (place) lines.push(`It works in a worktree of its own: ${target.cwd}, on branch ${place.branch}, which started from ${place.base.slice(0, 10)}.`);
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

  /** Các bước gần nhất của một agent, cũ trước, trong khung chống tiêm lệnh của mọi transcript (D60). */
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
    return frameTranscript({ handle, seat: false, entries, limit, entryMaxChars: this.limits.entryMaxChars, maxChars: this.limits.transcriptMaxChars });
  }

  // --- Phiên người tự mở trên host (D121, D122) ---

  /** Một phiên vừa được mở trên host mà không qua tropero: có gắn tool cho nó không, và gắn bằng gì. */
  attachSession(input: AttachInput): AttachReply {
    return this.attachments.attach(input);
  }

  // --- Bề mặt tool ---

  toolsFor(caller: SessionId): ToolDefinition[] {
    const who = this.identify(caller);
    return who ? this.toolsOf(who, this.views.openAgents(caller).length > 0) : [];
  }

  async call(caller: SessionId, name: string, args: unknown): Promise<ToolResult> {
    let session: SessionRow | null = null;
    try {
      session = await this.awaitSession(caller);
      // Cây của một ghế bị người dừng (D102): không tool nào chạy, kể cả tool chỉ đọc, tới khi người cho nó chạy lại.
      const halted = this.halts.refusal(session, `tool.${name}`);
      if (halted) throw halted;
      // Danh sách tool của một phiên đóng băng từ lúc nó nối vào (D59): ghế gọi `message_supervisor` khi cấp trên vừa nghỉ
      // phải nghe đúng lý do, không phải "tool này không có". Chỉ cho vai có ô đó trong bảng: Chief không bao giờ có cấp trên.
      const late = name === MESSAGE_SUPERVISOR.name && rowOf(name)?.roles[session.role] !== undefined;
      if (!late && !this.toolsOf(this.identityOf(session), this.views.openAgents(session.id).length > 0).some((tool) => tool.name === name)) {
        throw new TroperoError({
          category: "not_authorized",
          operation: `tool.${name}`,
          message: `Tool "${name}" is not available to this session.`,
          nextAction: "Use only the tools listed for you.",
        });
      }
      const result = this.noteRepeat(session, name, args, await this.run(session, name, args));
      const greeting = this.attachments.greeting(session);
      return greeting === null ? result : { ...result, text: `${greeting}\n\n${result.text}` };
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
          const given: DelegateInput = {
            agentType: text("agent_type"),
            title,
            task: text("task"),
            ...terms(),
            files: files(),
            ...(chosen.model !== undefined ? { model: chosen.model } : {}),
            ...(chosen.thinking !== undefined ? { thinking: chosen.thinking } : {}),
            ...(parseIsolation(input, name) ? { isolation: "worktree" as const } : {}),
          };
          const candidates = parseCandidates(input, name);
          if (candidates !== null) return { text: describeCandidates(await this.delegateCandidates(session.id, given, candidates)) };
          return { text: describeDelegation(await this.delegate(session.id, given), title) };
        }
        case "list_agents":
          return { text: describeAgents(this.views.listAgents(session.id)) };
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
          const status = parseOutcome(input, name);
          if (status !== "not_done") await this.requireOnBranch(session);
          const { title } = this.reportResult(session.id, {
            ticket: text("ticket"),
            status,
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
        case "message_supervisor":
          return { text: this.supervision.send(session, { supervisor: true }, text("message")) };
        case "message_staff":
          return { text: this.supervision.send(session, { staff: text("staff") }, text("message")) };
        case "message_peer":
          return { text: this.supervision.send(session, { peer: text("peer") }, text("message")) };
        case "ask_user":
          return { text: await this.asks.ask(session, text("question")) };
        case "list_environment":
          return { text: (await this.readEnvironment(optionalText(input, "filter") ?? null)).text };
        case "start_coordinator":
          return { text: await this.startCoordinator(session, { role: text("role"), directory: text("directory"), part: text("part") }) };
        case "prepare_repository":
          return { text: await this.askToPrepare(session, { directory: text("directory"), clone: optionalText(input, "clone") ?? null }) };
        case "stop_hierarchy":
          return { text: await this.askToStop(session, { scope: text("scope"), staff: optionalText(input, "staff") ?? null, reason: text("reason") }) };
        case "list_peers":
          return { text: this.supervision.peers(session) };
        case "delegate_work": {
          const goal = text("goal");
          const { acceptance, constraints = [], writes = null } = terms();
          // Người tự giao từ dòng lệnh: mục tiêu họ gõ là lời của người, và đi cùng phân công như mọi lời khác (D70).
          const done = await this.work.delegate(session, { title: cleanTitle(text("title")), goal, acceptance, constraints, writes }, by === "human" ? { text: goal, via: "a piece of work for a new Lead" } : null);
          return { text: describeDelegatedWork(done) };
        }
        case "stop_lead": {
          const done = await this.work.stopLead(session, { staff: text("staff"), reason: optionalText(input, "reason") ?? null, byUser: by === "human" });
          return describeWorkStop(done);
        }
        case "end_work":
          return { text: describeWorkEnd(await this.work.endWork(session, { staff: text("staff") })) };
        case "submit_work":
          return { text: describeSubmitted(await this.work.submit(session, { criteria: parseCriteria(input, name), gaps: text("gaps") })) };
        case "integrate_branch":
          return { text: describeIntegration(await this.work.integrate(session, { staff: text("staff"), head: text("head"), byUser: by === "human" })) };
        case "list_staff":
          return { text: this.supervision.list(session) };
        case "inspect_staff":
          return { text: await this.supervision.inspect(session, text("staff"), optionalText(input, "agent") ?? null) };
        case "read_staff_transcript":
          return { text: await this.supervision.transcript(session, text("staff"), parseLimit(input, name, 30, 200)) };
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
      // Riêng thang câu hỏi vẫn phải leo: người dùng cần được báo dù host đang chết. Hạn của mục chờ duyệt cũng không chờ host.
      if (this.fullPending) await this.guarded(async () => this.followUpQuestions(false));
      if (this.fullPending) await this.guarded(async () => this.requests.sweep());
      return;
    }
    const started = Date.now();
    const full = this.fullPending;
    this.fullPending = false;
    const targets = new Set(this.dirty);
    this.dirty.clear();

    if (full) await this.recoverStops();
    // Lần dừng ghế mà tiến trình trước bỏ dở (D102). Chạy ở nền: việc dừng agent của nó tự xếp hàng sau vòng này.
    if (full) this.halts.recover();
    if (full) await this.guarded(() => this.budgets.hold());
    // Ngày có thể vừa đổi: cửa nhận việc mở lại và các ghế từng bị từ chối được báo (D107).
    if (full) await this.guarded(async () => this.day.sync());
    if (full) await this.guarded(() => this.nameWorkspaces());
    for (const request of this.ledger.openRequests()) {
      if (!full && !targets.has(request.targetId)) continue;
      await this.guarded(() => this.settle(request));
    }
    for (const id of [...this.compacted]) await this.guarded(() => this.reanchor(id));
    await this.guarded(() => this.asks.sweep(targets));
    if (full) await this.guarded(async () => this.requests.sweep());
    if (full) await this.guarded(async () => this.triggers.sweep());
    for (const root of this.roots.ailing(full, targets)) await this.guarded(() => this.roots.mend(root));
    if (full && this.clock.now() - this.lastHealthAt >= this.healthEveryMs) {
      this.lastHealthAt = this.clock.now();
      await this.guarded(() => this.checkHealth());
    }
    // Vòng theo sự kiện chỉ xét hộp thư của các phiên vừa có sự kiện; vòng quét định kỳ mới xét tất cả.
    // Nếu không, mỗi sự kiện của một agent đang bận lại kéo theo một lượt đọc transcript của mọi người nhận.
    if (full) await this.guarded(async () => this.afterFlush(await this.outbox.flush()));
    else for (const id of targets) await this.guarded(async () => this.afterFlush(await this.outbox.flush(id)));
    if (full) await this.guarded(async () => this.followUpQuestions(true));
    if (full) await this.guarded(() => this.work.advance());
    // Báo cáo về việc đã giao thuộc về dự án (D76): nó tới Manager đang mở của dự án đó, và nằm chờ khi dự án không có Manager.
    const reported = new Set(this.ledger.work.projectsWithUndeliveredReports());
    const managers = reported.size > 0 ? this.ledger.openSeats().filter((seat) => seat.role === "manager" && seat.project !== null && reported.has(seat.project)) : [];
    const owners = new Set([...this.ledger.ownersWithUndeliveredNotices(), ...this.ledger.ownersWithUndeliveredResults(), ...this.ledger.ownersWithUndeliveredMail(), ...managers.map((seat) => seat.id)]);
    for (const ownerId of owners) await this.guarded(() => this.dispatch(ownerId));
    // Dọn sau cùng: tin gửi cho chủ đã đóng thất bại ngay trong bước giao ở trên.
    await this.guarded(() => this.cleanup());
    if (full) await this.guarded(() => this.housekeep());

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
    for (const failure of report.failed) this.afterFailure(failure.id);
    // Ghế không đọc tin sau đủ số lần gửi (D62, D67): tin nằm yên với nguyên id, người được khuyên đổi phiên, và mọi thứ
    // gửi ghế đó chờ tới khi nó chạy xong một lượt hoặc được đổi phiên.
    for (const id of report.stalled) {
      const recipient = this.ledger.getMessage(id)?.recipientId;
      if (recipient) this.roots.advise(recipient, "undeliverable");
    }
  }

  /**
   * Vì sao tin của một người nhận phải nằm yên lúc này, hoặc `null` (D55, D62). Hộp thư đi hỏi trước mỗi lần gửi và mỗi lần xét biên nhận;
   * `dispatch` hỏi trước khi gom một lô mới (`message` là `null`).
   */
  private heldWhy(recipient: SessionRow, message: { kind: string } | null = null): string | null {
    // Ghế bị người dừng, hoặc agent của một ghế như vậy (D102): mọi thứ gửi nó nằm yên tới khi người cho chạy lại.
    if (this.halts.haltOf(recipient)) return "the user halted the recipient";
    // Ghế vừa chạy lại đọc trước hết rằng nó đã bị dừng: tin đó đi trước mọi thứ đang chờ nó, kể cả thứ có từ trước lúc dừng.
    if (message?.kind !== HALT_NOTICE_KIND && this.ledger.unconfirmedMessages(recipient.id).some((waiting) => waiting.kind === HALT_NOTICE_KIND)) return "the recipient reads first that it was halted";
    // Tin gửi lúc này tới phiên host sắp bị dừng.
    if (this.renewing.has(recipient.id)) return "recipient is moving to a new host session";
    if (this.roots.awaitsMending(recipient)) return "the turn of the recipient was cut short and has not been looked at yet";
    if (recipient.renewReason === "undeliverable") return "recipient is not taking tropero's updates";
    return null;
  }

  /**
   * Một tin xếp hàng hỏng khi ghế nhận nó còn mở: host đã từ chối hẳn tin đó (tin chỉ chạm trần thì nằm yên, xem `afterFlush`).
   * Thứ tin mang đã trở lại "chưa giao"; người được khuyên đổi phiên, và mọi thứ gửi ghế nằm yên tới khi nó chạy xong một lượt
   * hoặc được đổi phiên, để cùng một lô không bị dựng lại rồi bị từ chối lại ở mỗi vòng.
   * Agent thì khác: `settle` kết thúc nhiệm vụ của nó với lý do `undeliverable`.
   */
  private afterFailure(id: MessageId): void {
    const message = this.ledger.getMessage(id);
    const recipient = message && message.behavior === "queue" ? this.ledger.getSession(message.recipientId) : null;
    if (recipient && recipient.closedAt === null && isSeat(recipient.role)) this.roots.advise(recipient.id, "undeliverable");
  }

  /** Đường sang tropero ở các máy khác (D111), cho `tropero status`. */
  remoteLinks(): RemoteLinks {
    return this.remote.links();
  }

  /** Một vòng chở thư liên máy ngay bây giờ, thay vì chờ nhịp kế tiếp. */
  carryRemote(): Promise<void> {
    return this.remote.scan();
  }

  /** Số đo nội bộ, để thấy sớm khi một bảng trong bộ nhớ phình ra hoặc một vòng xử lý chậm dần. */
  stats(): Record<string, number> {
    // Bộ đếm hành vi nằm trong sổ cái, theo cây: chúng không về 0 khi tropero khởi động lại.
    const behaviour = this.ledger.treeTotals();
    return {
      ...this.counters,
      redeliveries: this.roots.redeliveries,
      nudges: behaviour.nudges,
      reportRejections: behaviour.rejections,
      alerts: behaviour.alerts,
      budgetStops: behaviour.budgetStops,
      reanchors: behaviour.reanchors,
      starting: this.starting.size,
      seating: this.seating.size,
      renewing: this.renewing.size,
      hints: this.hints.size,
      dirty: this.dirty.size,
      watchedStatuses: this.lastStatus.size,
      watched: this.watch.size,
      repeats: this.repeats.size,
      compacted: this.compacted.size,
      cutTurns: this.roots.cutTurnCount,
      ...this.work.counts,
      ...this.requests.counts,
      ...this.halts.counts,
      ...this.remote.counts,
      ...this.triggers.counts,
      ...this.attachments.counts,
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
    this.roots.forget(id);
    this.attachments.closed(id);
  }

  /** Giữ các bảng trong bộ nhớ và sổ cái ở kích thước của việc đang chạy, không phải của mọi việc đã từng chạy. */
  private async housekeep(): Promise<void> {
    for (const id of this.hints.keys()) if (!this.ledger.openRequestOf(id)) this.hints.delete(id);
    for (const id of this.lastStatus.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.lastStatus.delete(id);
    // Hai bảng này chỉ có nghĩa với agent đang làm việc; bảng lặp còn dùng cho phiên gốc nên giữ tới khi phiên đóng.
    for (const id of [...this.watch.keys(), ...this.compacted]) if (!this.ledger.openRequestOf(id)) this.forgetHealth(id);
    for (const id of this.repeats.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.repeats.delete(id);
    this.roots.prune();
    const now = this.clock.now();
    if (now - this.lastPrunedAt < 60 * 60_000) return;
    this.lastPrunedAt = now;
    const pruned = this.ledger.prune(this.options.retentionMs ?? 7 * 24 * 60 * 60_000);
    this.counters.pruned += pruned.messageBodies + pruned.operations;
    const expireAfterMs = this.options.expireAfterMs ?? DEFAULT_EXPIRE_AFTER_MS;
    if (expireAfterMs > 0) {
      const expired = this.ledger.expire(expireAfterMs);
      this.counters.expired += expired.tasks + expired.mail + expired.intents + expired.assignments + expired.approvals;
      // Còn tồn đọng (lần đầu bật trên một sổ cái cũ): làm tiếp sau một phút, không chờ hết giờ.
      if (expired.more) this.lastPrunedAt = now - 59 * 60_000;
      await this.work.pruneLogs(expireAfterMs);
    }
    // Dòng giữ chỗ của một phiên mở tay không phải thứ người bảo giữ: nó được dọn cả khi thân việc được giữ mãi (`expireAfterMs` là 0).
    this.counters.pruned += this.attachments.prune(now - (expireAfterMs > 0 ? expireAfterMs : DEFAULT_EXPIRE_AFTER_MS));
    this.ledger.maintain();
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
      if (event.state === "connected") {
        this.asks.resync();
        this.schedule(this.debounceMs, true);
      }
      return;
    }
    const row = this.ledger.findSessionByHost(this.host.info().host, event.type === "session" ? event.session.id : event.sessionId);
    if (!row || row.closedAt !== null) return;
    if (event.type === "session") {
      const context = event.session.usage?.contextWindowUsedTokens;
      if (context !== undefined) this.observeContext(row.id, context);
      if (context !== undefined && isSeat(row.role)) this.roots.adviseRenew(row, context);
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
      if (perTurn) {
        this.budgets.sync(row.treeId);
        this.day.sync();
      }
      if (request && usage?.contextWindowUsedTokens !== undefined) this.observeContext(row.id, usage.contextWindowUsedTokens);
      if (isSeat(row.role)) {
        if (event.outcome.kind === "failed" && event.turnId !== null) this.roots.noteCut(row.id, event.turnId);
        // Phiên gốc từng bị báo là hỏng hoặc mất, nay chạy xong một lượt: nó sống lại.
        const revived = event.outcome.kind === "completed" && row.renewReason !== null && row.renewReason !== "large" && this.ledger.adviseRenew(row.id, null);
        // Tin đang nằm yên vì chạm trần được xét lại (D67): lượt vừa xong đã đọc nó thì có biên nhận, chưa thì gửi tiếp.
        if (revived) this.ledger.regrantDeliveries(row.id);
        if (usage?.contextWindowUsedTokens !== undefined) this.roots.adviseRenew(revived ? { ...row, renewReason: null } : row, usage.contextWindowUsedTokens);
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
    // Cây đang bị người dừng (D102): lượt của agent vừa bị huỷ không phải là một kết cục; lệnh dừng tự khép nhiệm vụ của nó.
    if (this.halts.haltOf(target)) return;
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
        this.views.openAgents(target.id).length,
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
    // Tin mang kết quả của các agent con không tới được agent này: nó không thể làm tiếp việc của mình (D62).
    const lostUpdates = updatesOf().findLast((message) => message.state === "failed");
    if (lostUpdates) {
      return conclude({ reason: "undeliverable", detail: `tropero could not deliver the results of its agents to the agent: ${lostUpdates.lastError ?? "unknown error"}.` }, "");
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
    if (this.views.openAgents(target.id).length > 0 || this.updatesInFlight(target.id)) {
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
    this.budgets.sync(row.treeId);
    this.day.sync();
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
      ...this.views.openAgents(id).map((agent) => `${agent.handle} "${agent.title}": still working`),
      ...this.ledger.resultsOwnedBy(id, request.taskAt).map((result) => `${this.ledger.getSession(result.sessionId)?.handle ?? result.sessionId}: ${result.status}, ${this.evidence.refOf(result)}`),
    ];
    const body = reanchorMessage({
      title: request.title ?? "",
      task: request.body,
      ticket: request.ticket,
      acceptance: request.brief?.acceptance ?? [],
      constraints: request.brief?.constraints ?? [],
      writes: request.brief?.writes ?? null,
      intent: intent ? this.intents.view(intent) : null,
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
   * 3. Hết cấp trên thì mục đó vào hàng chờ người; từ đó nhịp gọi người chung lo việc nhắc (`HumanCalls`).
   * `questionEscalateAfterMs = 0` bỏ bước 2, không bỏ bước 3: không cài đặt nào làm một câu hỏi nằm im mãi.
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
      if (item.humanAt !== null) continue;
      if (step <= 0) {
        // Không hỏi cấp trên nào: mục này là của người khi các lượt nhắc đã hết, sau thêm một quãng bằng quãng nhắc cuối.
        // Tính theo giờ, không theo số lượt đã nhắc: lời nhắc không tới được chủ cũng không giữ mục này lại mãi.
        const waits = this.limits.questionRemindAfterMs;
        if (now - item.createdAt < waits.reduce((sum, wait) => sum + wait, 0) + (waits.at(-1) ?? 0)) continue;
        this.counters.escalations++;
        this.ledger.escalateQuestion(item.id, true);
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
    }
    // Mục vừa tới người được gọi ngay; mục đã chờ từ trước được nhắc khi tới hạn.
    this.calls.sweep();
  }

  /**
   * Giao các câu hỏi, ghi chú, kết quả và thư đang chờ của một người nhận trong một tin. Người nhận đang chạy thì chờ hết lượt;
   * mỗi chủ chỉ có một tin như vậy chưa xác nhận tại một thời điểm.
   */
  private async dispatch(ownerId: SessionId): Promise<void> {
    const notices = this.ledger.undeliveredNotices(ownerId).slice(0, this.limits.batchMaxResults);
    // Kết quả của một nhóm ứng viên không đi lẻ (D91): nhóm chưa có kết luận thì chúng được giữ lại, có rồi thì đi thành một bảng.
    const pending = this.ledger.undeliveredResults(ownerId);
    const sorted = this.work.contests.sort(pending);
    const results = sorted.plain.slice(0, this.limits.batchMaxResults);
    const contests = sorted.judged;
    const compared = contests.flatMap((group) => group.results);
    // Còn kết quả bị giữ: nhóm của chúng có thể vừa đủ, và được xét ngay thay vì chờ vòng quét.
    if (pending.length > sorted.plain.length + compared.length) this.work.contests.advance(this.clock.now());
    const mail = this.ledger.undeliveredMail(ownerId).slice(0, this.limits.batchMaxResults);
    const owner = this.ledger.getSession(ownerId);
    const reports = owner && owner.closedAt === null && owner.role === "manager" && owner.project !== null ? this.work.pendingReports(owner.project, this.limits.batchMaxResults) : [];
    if (notices.length === 0 && results.length === 0 && compared.length === 0 && mail.length === 0 && reports.length === 0) return;
    if ((owner && this.heldWhy(owner) !== null) || this.ledger.unconfirmedMessages(ownerId).some((message) => message.kind === UPDATES_KIND)) return;

    if (owner && owner.closedAt === null) {
      const live = await this.host.getSession(owner.hostSessionId);
      // Phiên của một ghế mất khỏi host: ghi chú, kết quả và thư nằm lại trong sổ cái cho phiên thay nó, và người dùng được báo ngay.
      if (!live && isSeat(owner.role)) return this.roots.advise(owner.id, "gone");
      if (live && isRunning(live.status)) return;
      const newest = Math.max(...[...notices, ...results, ...compared, ...mail, ...reports].map((item) => item.createdAt));
      const wait = newest + this.coalesceMs - this.clock.now();
      if (wait > 0) return this.schedule(wait);
    }

    // Đọc Git và transcript trước khi dựng tin: từ dòng kế tới lúc ghi tin không còn lần chờ nào. Kết quả của agent có worktree
    // riêng được đo trên nhánh của nó ở đây (D90), rồi đọc lại từ sổ cái kèm số đo.
    if (results.length > 0) await this.work.isolation.measure();
    const contestViews = contests.map((group) => this.work.contests.view(group.contest));
    const measured = results.map((result) => this.ledger.getResult(result.id) ?? result);
    const reportViews = await this.work.reportViews(reports, ownerId);
    const asked = new Set(notices.filter((notice) => notice.kind === "question").map((notice) => notice.sessionId));
    const open = this.views.openAgents(ownerId);
    const body = formatUpdates(
      notices.map((notice) => this.views.notice(notice, ownerId)),
      measured.map((result) => this.evidence.view(result)),
      mail.map((entry) => this.supervision.view(entry)),
      reportViews,
      contestViews,
      {
        // Ghế giám sát không có agent của riêng nó: không có gì để kể ở dòng trạng thái.
        working: owner && owner.role !== "lead" && owner.role !== "agent" ? null : open.filter((agent) => !agent.blocked),
        waiting: open.filter((agent) => agent.blocked && !asked.has(agent.id)).map((agent) => agent.handle),
        maxChars: this.limits.resultMaxChars,
        evidenceMaxChars: this.limits.evidenceMaxChars,
        largeContextTokens: this.limits.largeContextTokens,
        toRoot: owner ? isSeat(owner.role) : false,
        canWriteUp: owner ? this.supervision.canWriteUp(owner) : false,
        managed: owner ? this.work.assignmentOf(owner) !== null : false,
      },
    );
    // Tin và việc gắn các mục vào tin nằm trong một giao dịch: không mục nào đi hai tin.
    const message = this.ledger.transaction(() => {
      const row = this.ledger.enqueueMessage({ recipientId: ownerId, kind: UPDATES_KIND, body, behavior: "queue", refId: results[0]?.id ?? compared[0]?.id ?? notices[0]?.id ?? null });
      this.ledger.assignNotices(notices.map((notice) => notice.id), row.id);
      this.ledger.assignResults([...results, ...compared].map((result) => result.id), row.id);
      this.ledger.assignMail(mail.map((entry) => entry.id), row.id);
      this.ledger.work.assignReports(reports.map((report) => report.id), row.id);
      return row;
    });
    if ((await this.outbox.deliverPending(message.id)) === "failed") this.afterFailure(message.id);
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
      this.starting.set(id, { role: meta.role, cwd: spec.cwd, project: meta.project ?? null, definition: meta.definition ?? null, depth: 0, managed: meta.kind === "managed", ownerId: null, rootId: id, handle: meta.handle ?? id, writes: null });
    }
    try {
      const token = this.hasTools(spec.provider) ? this.ledger.issueToken(id) : null;
      return await createTrackedSession({ host: this.host, ledger: this.ledger }, await this.withDefaults(spec, token), meta);
    } finally {
      if (!reserved) this.starting.delete(id);
    }
  }

  /** Phiên trên provider này có tool của tropero không. Mọi vai đều có: agent và Lead có tool làm việc, mọi ghế có tool thư. */
  private hasTools(provider: string): boolean {
    return Boolean(this.options.mcpUrl) && this.host.capabilities(provider).mcpServers;
  }

  /** Thêm vào một cấu hình phiên phần chung của mọi phiên tropero tạo: mặc định của room, và tool của tropero khi phiên có `token`. */
  private async withDefaults<Spec extends Parameters<typeof createTrackedSession>[1]>(spec: Spec, token: string | null): Promise<Spec> {
    const defaults = (await this.options.sessionDefaults?.(spec.provider)) ?? null;
    // Có token nghĩa là phiên có tool (`hasTools`): room nào đọc token từ môi trường thì nhận nó ở đây (D109).
    const env = { ...defaults?.env, ...spec.env, ...(token && defaults?.mcpTokenEnv ? { [defaults.mcpTokenEnv]: token } : {}) };
    return {
      ...spec,
      ...(Object.keys(env).length > 0 ? { env } : {}),
      ...(defaults?.providerSettings ? { providerSettings: defaults.providerSettings } : {}),
      ...(token && this.options.mcpUrl ? { mcpServers: { [MCP_SERVER_NAME]: { type: "http", url: this.options.mcpUrl, headers: { Authorization: `Bearer ${token}` } } } } : {}),
    };
  }

  private identify(caller: SessionId): Identity | null {
    const row = this.ledger.getSession(caller);
    if (row) return row.closedAt === null ? this.identityOf(row) : null;
    const starting = this.starting.get(caller);
    if (starting) return starting;
    // Phiên người mở tay chưa gọi tool nào (D122): nó thấy bộ tool của Lead mà nó sẽ thành.
    const pending = this.attachments.pending(caller);
    return pending ? { role: "lead", cwd: pending.cwd, project: projectOf(pending.cwd), definition: null, depth: 0, managed: false } : null;
  }

  private identityOf(row: SessionRow): Identity {
    return { role: row.role, cwd: row.cwd, project: row.project, definition: row.definition, depth: this.depthOf(row.id), managed: row.kind === "managed" };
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
    // Lời gọi tool đầu tiên của một phiên người mở tay: nó thành một Lead ở đây (D122).
    const pending = this.ledger.getSession(caller) === null ? this.attachments.pending(caller) : null;
    if (pending) return this.attachments.adopt(pending);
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
      const mine = this.views.openAgents(caller.id).map((agent) => agent.handle);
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
    this.budgets.requireOpen(caller, operation);
    this.day.requireOpen(caller, operation);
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
   * Phiên gọi còn mở và cây của nó không bị người dừng (D102), đọc lại từ sổ cái. Cửa nhận lời gọi tool đã hỏi một lần; hỏi lại
   * sau mỗi quãng chờ đứng trước một thứ sắp được mở, và trong chính giao dịch ghi một ghế mới: lệnh dừng chỉ thấy thứ đã ghi.
   */
  private requireStanding(caller: SessionRow, operation: string): void {
    const halted = this.halts.refusal(this.requireCaller(caller.id, operation), operation);
    if (halted) throw halted;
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
  private requireCapacity(caller: SessionRow, own: RequestRow | null, operation: string, count = 1): void {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "agent_busy", operation, message, nextAction });
    const reserved = [...this.starting.values()];
    const active = this.views.openAgents(caller.id);
    const starting = reserved.filter((entry) => entry.ownerId === caller.id).length;
    const rootId = this.rootOf(caller.id);
    const inTree = this.subtree(rootId).filter((id) => this.ledger.openRequestOf(id) !== null).length + reserved.filter((entry) => entry.rootId === rootId && entry.ownerId !== null).length;
    const given = own ? this.ledger.countRequestsBy(caller.id, own.taskAt) + starting : 0;
    if (count > 1) {
      // Một nhóm ứng viên vào cả nhóm hoặc không vào: thiếu chỗ cho một ứng viên là thiếu chỗ cho lời gọi.
      const room = Math.min(this.limits.maxActiveAgents - active.length - starting, this.limits.maxTreeAgents - inTree, own ? this.limits.maxDelegationsPerTask - given : count);
      if (room < count) {
        throw refuse(
          `${count} candidates need room for ${count} agents, and ${room <= 0 ? "there is none" : `there is room for ${room}`}: the limits are ${this.limits.maxActiveAgents} agents of yours at once, ${this.limits.maxTreeAgents} in one tree${own ? `, and ${this.limits.maxDelegationsPerTask} delegations in one task` : ""}.`,
          room >= 2 ? `Ask for ${room} candidates, or wait for a result to arrive.` : 'Leave out "candidates" to start one agent, or wait for a result to arrive.',
        );
      }
    }
    if (active.length + starting >= this.limits.maxActiveAgents) {
      throw refuse(
        active.length > 0
          ? `You already have ${active.length + starting} agents working, which is the limit: ${active.map((agent) => agent.handle).join(", ")}${starting > 0 ? `, and ${starting} still starting` : ""}.`
          : `You already have ${starting} agents starting, which is the limit.`,
        "Do other work or end your turn; delegate more once a result has arrived.",
      );
    }
    if (inTree >= this.limits.maxTreeAgents) {
      throw refuse(
        `${inTree} agents are already working under ${this.ledger.getSession(rootId)?.handle ?? "the lead"}, counting the agents of your agents, which is the limit for one tree.`,
        "Wait for a result to arrive, or do this part yourself.",
      );
    }
    if (own && given >= this.limits.maxDelegationsPerTask) {
      throw refuse(`You have already delegated ${plural(given, "time", "times")} on this task, which is the limit.`, 'Do the rest yourself, or report what is left under "gaps".');
    }
  }

  /**
   * Xét và trả về làn ghi của một agent sắp nhận việc (D27). Loại agent không sửa file thì không có làn (`null`).
   * Loại sửa file mà không được cho `writes` thì giữ cả làn của người giao (D92). Làn phải nằm trong làn của chính người giao,
   * và không chồng lên làn của agent nào khác còn làm việc trong cùng cây. `exceptId`: agent đang được giao lại, làn cũ của nó không tính.
   */
  private claimLane(caller: SessionRow, own: RequestRow | null, definitionName: string | null, writes: string[] | null, exceptId: SessionId | null, operation: string, place: string | null): string[] | null {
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
    const mine = this.boundsOf(caller, own).writes;
    if (!mine) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Your own task does not include changing files, so you cannot start an agent that changes files ("${definitionName}").`,
        nextAction: "Use a read-only agent type, or ask your owner with await_owner.",
      });
    }
    const lane = asked ? normalizeLane(asked, operation) : mine;
    const outside = laneOutside(lane, mine);
    if (outside) {
      const supervisor = own ? null : (supervisorOf(caller, this.ledger.openSeats())?.handle ?? null);
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${outside}" is outside your own lane (${describeLane(mine)}). An agent you start can change only files that you may change yourself.`,
        nextAction: own
          ? 'Give it paths inside your lane in "writes", or ask your owner with await_owner for a wider lane.'
          : `Give it paths inside your lane in "writes". If the work cannot be done inside it, tell ${supervisor ?? "your supervisor"} with message_supervisor.`,
      });
    }
    // Hai phiên chỉ giẫm lên file của nhau khi chung một thư mục làm việc (`place`); agent sắp có worktree riêng (`null`) không chung với ai.
    // Người giao và các cấp trên của nó không tính: làn của agent mới là phần họ nhường ra.
    const above = new Set<SessionId>([caller.id, ...this.ancestors(caller.id)]);
    // Agent đang được đổi làn và cây con của nó cũng không tính: làn của chúng nằm trong làn đang được thay.
    const below = new Set<SessionId>(exceptId ? this.subtree(exceptId) : []);
    const rootId = this.rootOf(caller.id);
    const holders: Array<{ handle: string; writes: string[] }> = [];
    for (const id of this.subtree(rootId)) {
      const held = above.has(id) || below.has(id) ? null : (this.ledger.openRequestOf(id)?.brief?.writes ?? null);
      const holder = held ? this.ledger.getSession(id) : null;
      if (held && holder?.cwd === place) holders.push({ handle: holder.handle ?? id, writes: held });
    }
    for (const entry of this.starting.values()) {
      if (entry.rootId === rootId && entry.writes && !entry.apart && entry.cwd === place && !(entry.ownerId && below.has(entry.ownerId))) holders.push({ handle: entry.handle, writes: entry.writes });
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
  private limitsFor(caller: SessionRow, own: RequestRow | null, written: string[]): string[] {
    return [...new Set([...this.boundsOf(caller, own).constraints, ...written])];
  }

  /**
   * Giới hạn và làn mà một người giao đang mang: của nhiệm vụ nó đang làm, hoặc của phân công nếu nó là Lead nhận việc từ một
   * Manager (D92). `writes` là `null` khi nó không được sửa file. Phiên gốc khác, và nhiệm vụ ghi từ trước khi có làn, giữ cả thư mục.
   */
  private boundsOf(caller: SessionRow, own: RequestRow | null): { constraints: string[]; writes: string[] | null } {
    if (own) return own.brief ? { constraints: own.brief.constraints, writes: own.brief.writes } : { constraints: [], writes: [WHOLE_DIRECTORY] };
    const assignment = this.work.assignmentOf(caller);
    return { constraints: assignment?.brief.constraints ?? [], writes: assignment?.brief.writes ?? [WHOLE_DIRECTORY] };
  }

  /** Chuỗi truy vết của một kết quả, một agent hoặc một ghế, dựng từ sổ cái (D65); xem `Audit.of`. */
  auditOf(subject: string): AuditReport {
    return this.audit.of(subject);
  }

  /** Lời của người như các agent trong cây chứa `handle` nhận nó; xem `Intents.ofTree`. */
  intentOf(handle: string): Promise<IntentView | null> {
    return this.intents.ofTree(handle);
  }

  /**
   * Lời người gõ ở dòng lệnh đi vào bản ghi lời của cây (B16): agent được giao sau đó thấy nó cùng với lời người nhắn cho phiên gốc.
   * `via` nói lời đó được gõ để làm gì, ví dụ `an answer to a question from scout-1`.
   */
  private async noteTyped(sessionId: SessionId, text: string, via: string): Promise<void> {
    const root = this.ledger.getSession(this.rootOf(sessionId));
    if (root && root.closedAt === null && text.trim() !== "") await this.intents.capture(root, null, { text: text.trim(), via });
  }

  /** Ví dụ `Used so far: 12 of 50 turns; 340k of 2.0M tokens; 14m of 8h. Another 1.2M tokens were read from cache.` */
  private describeUsage(request: RequestRow, target: SessionRow): string {
    const metered = this.host.capabilities(target.provider).usage !== "none";
    const uses = this.budgetOf(request).filter((use) => metered || use.what !== "tokens");
    const cache = request.cacheTokens > 0 ? ` Another ${formatTokens(request.cacheTokens)} tokens were read from cache.` : "";
    return `Used so far: ${uses.length > 0 ? uses.map((use) => use.text).join("; ") : `${request.turns} turns`}.${metered ? cache : " Tokens are not metered for this provider."}`;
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

  /**
   * Tool của một phiên, theo bảng tool × vai (D106). `owns`: phiên còn agent của chính nó; một agent như thế mà không còn được
   * giao tiếp (định nghĩa hay trần độ sâu vừa đổi) vẫn phải trả lời, xem và dừng được chúng.
   */
  private toolsOf(identity: Identity, owns = false): ToolDefinition[] {
    // Chỉ đọc một lần cho cả danh sách: bảng hỏi `delegates`, mô tả của `delegate_agent` cần đúng các loại agent đó.
    let roster: AgentDefinition[] | Error | null = null;
    const delegable = (): AgentDefinition[] => {
      if (roster === null) {
        try {
          roster = this.delegableFor(identity);
        } catch (error) {
          roster = error instanceof Error ? error : new Error(String(error));
        }
      }
      if (roster instanceof Error) throw roster;
      return roster;
    };
    const holds = (condition: Condition): boolean => {
      switch (condition) {
        case "delegates":
          return delegable().length > 0;
        case "owns":
          return owns;
        case "supervised":
          return this.supervision.supervised(identity);
        case "peers":
          return this.supervision.peersOn;
        case "gives_work":
          return this.work.gives(identity);
        case "carries_work":
          return this.work.carries(identity);
      }
    };
    const define = (name: string): ToolDefinition => {
      if (name === "read_evidence") return isSeat(identity.role) && identity.role !== "lead" ? STAFF_EVIDENCE : AGENT_EVIDENCE;
      if (name === "delegate_work") return this.work.delegateWork;
      if (name !== "delegate_agent") return ((this.remote.enabled ? FAR_PEER_TOOLS.get(name) : undefined) ?? FIXED_TOOLS.get(name)) as ToolDefinition;
      let listed: string;
      try {
        listed = delegable().map((definition) => `- ${definition.name}: ${definition.description ?? "(no description)"}`).join("\n");
      } catch (error) {
        // File định nghĩa hỏng: Lead vẫn thấy tool, để lời gọi trả về đúng lỗi của file đó.
        listed = `(agent definitions failed to load: ${error instanceof Error ? error.message : String(error)})`;
      }
      return delegateTool(listed, this.limits.maxActiveAgents, this.modelChoices, this.work.isolation.offered(identity.cwd), identity.role === "lead" ? this.work.contests.max : 1);
    };
    return toolNames(identity.role, holds).map(define);
  }

}

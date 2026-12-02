import { randomBytes } from "node:crypto";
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
  type SessionId,
  type ToolDefinition,
  type ToolResult,
  type ToolSurface,
} from "@tropero/core";
import { planLaunch, type AgentDefinition, type Roster } from "@tropero/definitions";
import { finalMessage, wasProcessed, type HostAdapter, type HostEvent, type McpServerSpec, type TranscriptEntry, type TurnOutcome } from "@tropero/host";
import type { Attachment, Ledger, NoticeRow, OperationRow, OutboxRow, RequestRow, ResultRow, ResultStatus, SessionRole, SessionRow } from "@tropero/ledger";
import { createTrackedSession, type Outbox } from "@tropero/runtime";
import {
  LEAD_PROMPT,
  answerMessage,
  childBrief,
  describeAge,
  formatUpdates,
  interruptBrief,
  nudgeMessage,
  resumeBrief,
  steerMessage,
  truncateMiddle,
  type NoticeView,
  type ResultView,
} from "./messages.ts";
import { AGENT_TOOLS, OWNER_TOOLS, cleanTitle, delegateTool, optionalCount, optionalList, optionalText, parseLimit, requireText } from "./tools.ts";

/** `kind` của tin gửi chủ: câu hỏi, ghi chú và kết quả của các agent. */
export const UPDATES_KIND = "updates";
/** `kind` của các tin tropero gửi cho agent để đẩy nhiệm vụ đi tiếp. */
const INPUT_KINDS = ["answer", "steer", "interrupt", "nudge", "resume"];
/** Ý định dừng một cây agent, ghi trước khi chạm vào host. */
export const STOP_AGENT = "stop_agent";
/** Quá chừng này mà vẫn không dừng xong một cây sau khi khởi động lại thì thôi thử. */
const STOP_RECOVERY_WINDOW_MS = 10 * 60_000;
/** Các tool agent dùng để nói về nhiệm vụ đang làm của chính nó. */
const WORKER_TOOLS = new Set(["report_result", "await_owner", "notify_owner", "attach_handoff"]);
/** Độ dài tối đa của một dòng khi đọc báo cáo theo trang. */
const EVIDENCE_LINE_CHARS = 4_000;
const RESULT_REF = /^result:([A-Za-z0-9_-]+)#(\d+)$/;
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
}

/** Một câu hỏi đang mở, nhìn từ phía người vận hành. */
export interface QuestionView {
  agent: string;
  owner: string | null;
  title: string;
  question: string;
  askedAt: number;
  waitingMs: number;
  reminders: number;
  /** Đã leo tới người: không còn cấp nào bên dưới xử lý được. */
  needsHuman: boolean;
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
  onNeedsHuman?: (question: QuestionView) => void;
  /** Giữ dữ liệu đã xong trong sổ cái chừng này rồi dọn. */
  retentionMs?: number;
  clock?: Clock;
  limits?: Partial<OrchestratorLimits>;
  /**
   * Khi provider không thực hiện được một trường của định nghĩa (ví dụ Pi không giới hạn được tool):
   * `drop` (mặc định) vẫn chạy và báo rõ cho chủ; `fail` từ chối giao việc.
   */
  onUnsupported?: "fail" | "drop";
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
  onError?: (error: unknown) => void;
}

export interface SessionDefaults {
  env?: Record<string, string>;
  providerSettings?: Record<string, unknown>;
}

export type AgentState = "working" | "blocked" | "settling" | "lost" | "unknown";

export interface AgentView {
  handle: string;
  definition: string | null;
  provider: string;
  title: string;
  /**
   * - `working`: đang làm nhiệm vụ.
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
}

export interface Delegation {
  handle: string;
  definition: string;
  provider: string;
  /** Trường của định nghĩa không được áp dụng trên provider này. */
  unsupported: Array<{ field: string; reason: string }>;
}

const DEFAULT_LIMITS: OrchestratorLimits = {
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
};

type TurnHint = { outcome: TurnOutcome; turnId: string | null; contextTokens: number | null };

/** Ví dụ `tk-3f9a2c`. Ngắn để agent chép lại không sai; chỉ cần khác ticket trước của cùng nhiệm vụ. */
const newTicket = () => `tk-${randomBytes(3).toString("hex")}`;

const formatBytes = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Ví dụ `chunksOf("abcdef", 4)` → `["abcd", "ef"]`; chuỗi rỗng vẫn là một dòng. */
const chunksOf = (line: string, size: number): string[] =>
  line.length <= size ? [line] : Array.from({ length: Math.ceil(line.length / size) }, (_, index) => line.slice(index * size, (index + 1) * size));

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

  /** Phiên đã được cấp token nhưng chưa có bản ghi trong sổ cái. */
  private readonly starting = new Map<SessionId, { role: SessionRole; cwd: string; ownerId: SessionId | null }>();
  /** Kết cục lượt gần nhất theo sự kiện; chính xác hơn suy từ trạng thái phiên. */
  private readonly hints = new Map<SessionId, TurnHint>();
  private readonly dirty = new Set<SessionId>();
  /** Trạng thái host báo gần nhất của từng phiên đang mở: chỉ khi nó đổi mới cần xét lại phiên. */
  private readonly lastStatus = new Map<SessionId, string>();
  private readonly counters = { pumps: 0, lastPumpMs: 0, maxPumpMs: 0, nudges: 0, reminders: 0, escalations: 0, recoveredStops: 0, pruned: 0 };
  private lastPrunedAt = 0;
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
    this.clock = options.clock ?? systemClock;
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.sweepMs = options.sweepMs ?? 15_000;
    this.debounceMs = options.debounceMs ?? 100;
    this.coalesceMs = options.coalesceMs ?? 1_500;
    this.neverStartedGraceMs = options.neverStartedGraceMs ?? 120_000;
    this.transcriptLimit = options.transcriptLimit ?? 500;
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

  /** Mở một phiên Lead có sẵn tool của tropero. */
  async createLead(input: { provider: string; cwd: string; prompt?: string; title?: string }): Promise<SessionRow> {
    const id = newSessionId();
    const handle = `lead-${this.ledger.nextSequence("handle:lead")}`;
    return this.launch(
      id,
      "lead",
      {
        provider: input.provider,
        cwd: input.cwd,
        title: input.title ?? handle,
        systemPrompt: LEAD_PROMPT,
        unattended: true,
        ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      },
      { role: "lead", id, handle, recovery: "adopt" },
    );
  }

  // --- Uỷ quyền ---

  /** Giao một nhiệm vụ cho một agent mới. Trả về ngay khi agent được chấp nhận; kết quả tới sau bằng tin nhắn. */
  async delegate(callerId: SessionId, input: { agent: string; title: string; task: string; files?: string[] }): Promise<Delegation> {
    const operation = "orchestrator.delegate";
    const caller = this.requireCaller(callerId, operation);
    const definition = this.resolveDefinition(caller, input.agent, operation);
    this.requireCapacity(caller, operation);

    const [family = "", ...model] = caller.provider.split("/");
    const plan = planLaunch(definition, { provider: family, model: model.join("/") || null }, (provider) => this.host.capabilities(provider), {
      onUnsupported: this.options.onUnsupported ?? "drop",
    });

    const id = newSessionId();
    const requestId = newRequestId();
    const handle = `${definition.name}-${this.ledger.nextSequence(`handle:${definition.name}`)}`;
    // Agent có tool của tropero thì phải kết thúc bằng `report_result` kèm ticket; không có thì tin cuối là kết quả.
    const ticket = this.hasTools("agent", plan.spec.provider, caller.cwd) ? newTicket() : null;
    const attached = this.attach(caller, input.files ?? [], operation, ticket !== null);
    const brief = childBrief({
      handle,
      ownerHandle: caller.handle ?? "your owner",
      title: input.title,
      task: input.task,
      requestId,
      ticket,
      attachments: attached.text,
    });

    await this.launch(
      id,
      "agent",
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
        // Chết giữa chừng thì dừng phiên con: chủ chưa từng được báo "đã nhận".
        recovery: "discard",
        onCommit: (row) => {
          this.ledger.insertRequest({
            id: requestId,
            kind: "task",
            ownerId: caller.id,
            targetId: row.id,
            title: input.title,
            body: input.task,
            reportMode: ticket ? "tool" : "message",
            ticket,
          });
          this.ledger.setAttachments(requestId, attached.items);
        },
      },
    );
    this.touch(id);
    return { handle, definition: definition.name, provider: plan.spec.provider, unsupported: plan.unsupported };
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
      let state: AgentState;
      if (request.state !== "accepted") state = "settling";
      else if (question) state = "blocked";
      else if (child.attention === "turn_lost" || child.attention === "session_missing") state = "lost";
      else state = connected ? "working" : "unknown";
      views.push({
        handle: child.handle ?? child.id,
        definition: child.definition,
        provider: child.provider,
        title: request.title ?? "",
        state,
        ageMs: now - (question?.createdAt ?? request.createdAt),
        ...(question ? { question: question.body } : {}),
      });
    }
    return views;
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
        nextAction: "Decide this one yourself, and state the assumption in your final report.",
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
   */
  reportResult(callerId: SessionId, input: { ticket: string; status: "completed" | "failed"; report: string }): { title: string } {
    const operation = "orchestrator.reportResult";
    const caller = this.requireCaller(callerId, operation);
    const request = this.ledger.openRequests(caller.id)[0];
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
    this.ledger.transaction(() => {
      // Báo cáo sau khi đã hỏi: câu hỏi được rút lại, agent tự coi là xong.
      this.ledger.cancelQuestions(caller.id);
      this.ledger.setReport(request.id, input.status, input.report);
    });
    this.touch(caller.id);
    return { title };
  }

  /** Chọn các kết quả đi kèm báo cáo của agent. Mỗi lần gọi thay lựa chọn trước. */
  attachHandoff(callerId: SessionId, refs: string[]): { refs: string[] } {
    const operation = "orchestrator.attachHandoff";
    const caller = this.requireCaller(callerId, operation);
    const request = this.ledger.openRequests(caller.id)[0];
    if (!request) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Your task has already ended, so nothing more can be attached to it." });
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

  /** Đọc một trang của báo cáo đứng sau một tham chiếu kết quả. Đọc được cả khi agent viết ra nó đã bị dọn. */
  readEvidence(callerId: SessionId, input: { ref: string; offset: number; limit: number }): string {
    const operation = "orchestrator.readEvidence";
    this.requireCaller(callerId, operation);
    const { result, ref } = this.resolveResult(callerId, input.ref, operation);
    const session = this.ledger.getSession(result.sessionId);
    const title = this.ledger.getRequest(result.requestId)?.title ?? "";
    // Một dòng rất dài được chia thành nhiều dòng, để không phần nào của báo cáo nằm ngoài tầm của `offset`.
    const lines = result.body.trim() === "" ? [] : result.body.split("\n").flatMap((line) => chunksOf(line, EVIDENCE_LINE_CHARS));
    const head = `${ref}: report of ${session?.handle ?? result.sessionId} on "${title}", status ${result.status}${result.detail ? ` (${result.detail})` : ""}.`;
    const handoff = this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow));
    const attached = handoff.length > 0 ? `\nResults attached to it: ${handoff.join(", ")}.` : "";
    if (lines.length === 0) return `${head} The agent left no report.${attached}`;
    if (input.offset >= lines.length) {
      throw new TroperoError({ category: "invalid_request", operation, message: `${ref} has ${lines.length} lines; offset ${input.offset} is past the end.` });
    }
    // Một trang dừng ở số dòng xin đọc hoặc ở trần ký tự, cái nào tới trước.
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
    const more = end < lines.length ? `More follows: call read_evidence again with offset ${end}.` : "End of the report.";
    return `${head} Lines ${input.offset + 1}-${end} of ${lines.length}.${attached}\n\n${page.join("\n")}\n\n${more}`;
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
  async reply(callerId: SessionId, input: { agent: string; answer: string }): Promise<{ handle: string }> {
    const operation = "orchestrator.reply";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const question = this.ledger.openQuestion(target.id);
    if (!question) {
      const working = this.ledger.openRequests(target.id).length > 0;
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.agent} has no question waiting for an answer.`,
        nextAction: working ? "To send it guidance while it works, use steer_agent." : "It has already finished; its result is about to be delivered.",
      });
    }
    await this.deliverAnswer(question, target, { ownerHandle: caller.handle ?? "your owner", answer: input.answer, by: "owner" }, operation);
    return { handle: input.agent };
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
      const waiting = this.openQuestions().map((entry) => entry.agent);
      throw new TroperoError({
        category: target ? "invalid_request" : "target_not_found",
        operation,
        message: target ? `${input.agent} has no question waiting for an answer.` : `There is no agent named "${input.agent}".`,
        nextAction: waiting.length > 0 ? `Agents waiting for an answer: ${waiting.join(", ")}.` : "No agent is waiting for an answer.",
      });
    }
    const owner = this.ledger.getSession(question.ownerId);
    await this.deliverAnswer(question, target, { ownerHandle: owner?.handle ?? "your owner", answer: input.answer, by: "human" }, operation);
    return { handle: input.agent, owner: owner?.handle ?? null };
  }

  /** Mọi câu hỏi đang mở, cũ trước. */
  openQuestions(): QuestionView[] {
    return this.ledger.openQuestions().map((question) => this.viewOfQuestion(question));
  }

  private async deliverAnswer(
    question: NoticeRow,
    target: SessionRow,
    input: { ownerHandle: string; answer: string; by: "owner" | "human" },
    operation: string,
  ): Promise<void> {
    const request = this.ledger.getRequest(question.requestId);
    const body = answerMessage({
      ownerHandle: input.ownerHandle,
      question: question.body,
      answer: input.answer,
      ticket: request?.reportMode === "tool" ? request.ticket : null,
      byUser: input.by === "human",
    });
    // Đánh dấu đã trả lời và xếp tin trong một giao dịch: trả lời hai lần thì lần sau không tìm thấy câu hỏi mở.
    const message = this.ledger.transaction(() => {
      if (!this.ledger.answerQuestion(question.id, input.answer, input.by)) {
        throw new TroperoError({ category: "invalid_request", operation, message: `${target.handle ?? target.id}'s question has already been answered or withdrawn.` });
      }
      this.ledger.clearReport(question.requestId);
      const owner = this.ledger.getSession(question.ownerId);
      if (input.by === "human" && owner && owner.closedAt === null) {
        this.ledger.insertNotice({
          kind: "answered",
          sessionId: target.id,
          ownerId: owner.id,
          requestId: question.requestId,
          body: `Question:\n${question.body.trim()}\n\nThe user's answer:\n${input.answer.trim()}`,
        });
      }
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "answer", body, behavior: "queue", refId: question.requestId });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    this.touch(question.ownerId);
  }

  /** Gửi chỉ dẫn thêm cho agent đang làm việc mà không huỷ lượt của nó. */
  async steer(callerId: SessionId, input: { agent: string; message: string }): Promise<{ handle: string }> {
    const operation = "orchestrator.steer";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const message = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const body = steerMessage({ ownerHandle: caller.handle ?? "your owner", text: input.message, ticket: request.reportMode === "tool" ? request.ticket : null });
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

  /** Thay nhiệm vụ đang chạy của một agent. Yêu cầu vẫn là một, nên chỉ có một kết quả. */
  async interrupt(callerId: SessionId, input: { agent: string; title?: string; task: string; files?: string[] }): Promise<{ handle: string; title: string }> {
    const operation = "orchestrator.interrupt";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const attached = this.attach(caller, input.files ?? [], operation, this.requireOpenTask(target, operation).reportMode === "tool");
    const { message, title } = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const title = input.title ?? request.title ?? "New task";
      // Ticket mới cho nhiệm vụ mới: báo cáo của nhiệm vụ cũ tới muộn sẽ mang ticket cũ và bị từ chối.
      const ticket = request.reportMode === "tool" ? newTicket() : null;
      const body = interruptBrief({ ownerHandle: caller.handle ?? "your owner", title, task: input.task, ticket, attachments: attached.text });
      // Câu hỏi của nhiệm vụ cũ không còn nghĩa: huỷ, để câu trả lời tới muộn bị từ chối rõ ràng.
      this.ledger.cancelQuestions(target.id);
      this.ledger.retaskRequest(request.id, title, input.task, ticket);
      this.ledger.setAttachments(request.id, attached.items);
      this.ledger.setHandoff(request.id, []);
      return { message: this.ledger.enqueueMessage({ recipientId: target.id, kind: "interrupt", body, behavior: "interrupt", refId: request.id }), title };
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    return { handle: input.agent, title };
  }

  /**
   * Dừng hẳn một agent cùng mọi agent nó đã tạo, con trước cha sau. Agent nào không dừng được trên host
   * thì giữ nguyên trong sổ cái, và các agent phía trên nó cũng được giữ lại: không tạo ra agent mồ côi.
   */
  stopAgent(callerId: SessionId, input: { agent: string; reason?: string }): Promise<StopReport> {
    const operation = "orchestrator.stopAgent";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    this.requireOpenTask(target, operation);
    const detail = `Stopped by ${caller.handle ?? "its owner"}${input.reason ? `: ${input.reason}` : "."}`;
    // Chạy nối đuôi với vòng xử lý nền, để việc ghi kết quả không chen vào giữa lúc đang dừng.
    return this.exclusive(async () => {
      // Trong lúc chờ tới lượt, vòng xử lý nền có thể đã ghi kết quả: khi đó agent đã xong, không còn gì để dừng.
      this.requireOpenTask(target, operation);
      // Ghi ý định trước khi chạm vào host: tiến trình chết giữa chừng thì lần khởi động sau dừng nốt (`recoverStops`).
      const intent = this.ledger.beginOperation(STOP_AGENT, { rootId: target.id, generation: target.generation, detail });
      const report = await this.stopTree(target.id, detail, true);
      this.ledger.settleOperation(intent.id, "committed", report.failed.length > 0 ? "partial" : "stopped");
      return report;
    });
  }

  /**
   * Dừng `rootId` và mọi hậu duệ còn mở, con trước cha sau. Chạy lại nhiều lần là vô hại: phiên đã đóng thì bỏ qua.
   * `inline`: người gọi nhận báo cáo ngay trong lời gọi, nên không gửi tin kết quả nào.
   */
  private async stopTree(rootId: SessionId, detail: string, inline: boolean): Promise<StopReport> {
    const report: StopReport = { stopped: [], failed: [], kept: [], lastMessage: "" };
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
      try {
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
      this.ledger.transaction(() => {
        this.ledger.cancelQuestions(id);
        for (const request of this.ledger.openRequests(id)) {
          // Agent đã kịp báo cáo trước khi bị dừng thì giữ báo cáo đó, vẫn với trạng thái `canceled`.
          this.ledger.recordResult({ requestId: request.id, status: "canceled", body: request.report?.body ?? lastMessage, detail, inline });
        }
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
        const report = await this.stopTree(rootId, `${detail} (completed after tropero restarted)`, false);
        this.counters.recoveredStops++;
        const expired = this.clock.now() - intent.createdAt > STOP_RECOVERY_WINDOW_MS;
        if (report.failed.length === 0 || expired) this.ledger.settleOperation(intent.id, "committed", report.failed.length === 0 ? "recovered" : "partial");
      });
    }
  }

  /**
   * Tiếp tục một agent đã xong trong đúng phiên cũ của nó, với một nhiệm vụ mới. Chỉ chủ đã giao việc đó,
   * và chỉ khi agent kết thúc sạch: hoàn tất, hoặc bị chính chủ dừng. Mỗi lần tiếp tục là một lần giao mới:
   * yêu cầu mới, ticket mới, thế hệ của phiên tăng một.
   */
  async resume(callerId: SessionId, input: { session: string; title?: string; task: string; files?: string[] }): Promise<{ handle: string; title: string; generation: number }> {
    const operation = "orchestrator.resume";
    const caller = this.requireCaller(callerId, operation);
    const { result, ref } = this.resolveResult(caller.id, input.session, operation);
    const previous = this.ledger.getRequest(result.requestId) as RequestRow;
    const target = this.ledger.getSession(result.sessionId) as SessionRow;
    const handle = target.handle ?? target.id;
    if (previous.ownerId !== caller.id) {
      // Đọc được một kết quả (ví dụ được đính kèm) chưa phải là sở hữu agent đã viết ra nó.
      throw new TroperoError({
        category: "not_authorized",
        operation,
        message: `${ref} is not a result of one of your own agents, so you cannot continue that agent.`,
        nextAction: 'You can still hand the result to a new agent: pass the ref in "files" of delegate_agent.',
      });
    }
    if (!(result.status === "completed" || (result.status === "canceled" && result.inline))) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${handle} did not end cleanly (status "${result.status}"), so its session cannot be continued.`,
        nextAction: 'Delegate a new agent and pass the ref in "files" so it can read what was done.',
      });
    }
    if (target.closedAt === null) {
      const working = this.ledger.openRequests(target.id).length > 0;
      throw new TroperoError({
        category: "agent_busy",
        operation,
        message: working ? `${handle} is already working again.` : `${handle}'s previous result is still being delivered.`,
        nextAction: working ? "Use steer_agent or interrupt_agent to change what it is doing." : "Try again in a moment.",
      });
    }
    this.requireCapacity(caller, operation);

    // Cấu hình MCP của phiên đã cố định từ lúc tạo: cách báo cáo đi theo lần giao trước.
    const ticket = previous.reportMode === "tool" ? newTicket() : null;
    const attached = this.attach(caller, input.files ?? [], operation, ticket !== null);
    const title = input.title ?? previous.title ?? "Follow-up";
    const body = resumeBrief({ ownerHandle: caller.handle ?? "your owner", title, task: input.task, previous: ref, ticket, attachments: attached.text });
    const message = this.ledger.transaction(() => {
      if (!this.ledger.reopenSession(target.id)) {
        throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already working again.` });
      }
      const request = this.ledger.insertRequest({
        kind: "task",
        ownerId: caller.id,
        targetId: target.id,
        title,
        body: input.task,
        reportMode: ticket ? "tool" : "message",
        ticket,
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
    lines.push(question ? `State: paused for ${age}, waiting for your answer. Answer with reply_agent.` : `State: working for ${age}.`);
    if (question) lines.push(`Its question:\n${truncateMiddle(question.body, this.limits.entryMaxChars)}`);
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
    lines.push(latest ? `Its latest message:\n${truncateMiddle(latest.text.trim(), this.limits.entryMaxChars)}` : "It has not written a message this turn.");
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
        throw new TroperoError({ category: "target_not_found", operation, message: `The transcript of ${handle} is no longer on the agent host.` });
      }
      throw error;
    }
    const lines = entries.map((entry) => (entry.role === "tool" ? `[tool] ${entry.text}` : `[${entry.role}] ${truncateMiddle(entry.text.trim(), this.limits.entryMaxChars)}`));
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
    return who ? this.toolsForRole(who.role, who.cwd) : [];
  }

  async call(caller: SessionId, name: string, args: unknown): Promise<ToolResult> {
    try {
      const session = await this.awaitSession(caller);
      if (!this.toolsForRole(session.role, session.cwd).some((tool) => tool.name === name)) {
        throw new TroperoError({
          category: "not_authorized",
          operation: `tool.${name}`,
          message: `Tool "${name}" is not available to this session.`,
        });
      }
      const input = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
      const text = (field: string) => requireText(input, name, field);
      if (WORKER_TOOLS.has(name)) await this.confirmReplacement(session.id);
      switch (name) {
        case "delegate_agent": {
          const title = cleanTitle(text("title"));
          const files = optionalList(input, name, "files", this.limits.maxAttachments);
          return { text: this.describeDelegation(await this.delegate(session.id, { agent: text("agent"), title, task: text("task"), files }), title) };
        }
        case "list_agents":
          return { text: describeAgents(this.listAgents(session.id)) };
        case "reply_agent": {
          const { handle } = await this.reply(session.id, { agent: text("agent"), answer: text("answer") });
          return { text: `Answer sent. ${handle} continues its task; its result will arrive as a message when it finishes.` };
        }
        case "steer_agent": {
          const { handle } = await this.steer(session.id, { agent: text("agent"), message: text("message") });
          return {
            text: `Sent. ${handle} will read it at its next step and keep working on its task. Its result will arrive as a message, as before.`,
          };
        }
        case "interrupt_agent": {
          const title = optionalText(input, "title");
          const files = optionalList(input, name, "files", this.limits.maxAttachments);
          const done = await this.interrupt(session.id, { agent: text("agent"), task: text("task"), files, ...(title ? { title: cleanTitle(title) } : {}) });
          return { text: `${done.handle} has been told to drop its previous task and work on "${done.title}". One result will arrive, for the new task.` };
        }
        case "resume_agent": {
          const title = optionalText(input, "title");
          const files = optionalList(input, name, "files", this.limits.maxAttachments);
          const done = await this.resume(session.id, { session: text("session"), task: text("task"), files, ...(title ? { title: cleanTitle(title) } : {}) });
          return {
            text: `${done.handle} is back in its earlier session and is now working on "${done.title}". Its result will arrive as a message, as before.`,
          };
        }
        case "read_evidence":
          return { text: this.readEvidence(session.id, { ref: text("ref"), offset: optionalCount(input, name, "offset", 0, Number.MAX_SAFE_INTEGER), limit: parseLimit(input, name, 200, 200) }) };
        case "report_result": {
          const status = input.status;
          if (status !== "completed" && status !== "failed") {
            throw new TroperoError({ category: "invalid_request", operation: `tool.${name}`, message: '"status" must be "completed" or "failed".' });
          }
          const { title } = this.reportResult(session.id, { ticket: text("ticket"), status, report: text("report") });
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
          return describeStop(agent, await this.stopAgent(session.id, { agent, ...(reason ? { reason } : {}) }), this.limits.entryMaxChars);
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
          throw new TroperoError({ category: "invalid_request", operation: `tool.${name}`, message: `Unknown tool "${name}".` });
      }
    } catch (error) {
      if (!isTroperoError(error)) this.options.onError?.(error);
      return { isError: true, text: describeError(error) };
    }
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
    for (const request of this.ledger.openRequests()) {
      if (!full && !targets.has(request.targetId)) continue;
      await this.guarded(() => this.settle(request));
    }
    // Vòng theo sự kiện chỉ xét hộp thư của các phiên vừa có sự kiện; vòng quét định kỳ mới xét tất cả.
    // Nếu không, mỗi sự kiện của một agent đang bận lại kéo theo một lượt đọc transcript của mọi người nhận.
    if (full) await this.guarded(async () => void (await this.outbox.flush()));
    else for (const id of targets) await this.guarded(async () => void (await this.outbox.flush(id)));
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

  /** Số đo nội bộ, để thấy sớm khi một bảng trong bộ nhớ phình ra hoặc một vòng xử lý chậm dần. */
  stats(): Record<string, number> {
    return { ...this.counters, starting: this.starting.size, hints: this.hints.size, dirty: this.dirty.size, watchedStatuses: this.lastStatus.size };
  }

  /** Bỏ mọi thứ trong bộ nhớ về một phiên đã đóng. */
  private forget(id: SessionId): void {
    this.hints.delete(id);
    this.lastStatus.delete(id);
    this.dirty.delete(id);
  }

  /** Giữ các bảng trong bộ nhớ và sổ cái ở kích thước của việc đang chạy, không phải của mọi việc đã từng chạy. */
  private housekeep(): void {
    for (const id of this.hints.keys()) if (this.ledger.openRequests(id).length === 0) this.hints.delete(id);
    for (const id of this.lastStatus.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.lastStatus.delete(id);
    const now = this.clock.now();
    if (now - this.lastPrunedAt < 60 * 60_000) return;
    this.lastPrunedAt = now;
    const pruned = this.ledger.prune(this.options.retentionMs ?? 7 * 24 * 60 * 60_000);
    this.counters.pruned += pruned.messageBodies + pruned.operations;
    this.ledger.maintain();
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
      // Host báo cập nhật phiên liên tục trong lúc agent chạy; chỉ lần đổi trạng thái mới có điều đáng xét.
      if (this.lastStatus.get(row.id) === event.session.status) return;
      this.lastStatus.set(row.id, event.session.status);
    } else if (this.ledger.openRequests(row.id).length > 0) {
      this.hints.set(row.id, { outcome: event.outcome, turnId: event.turnId, contextTokens: event.usage?.contextWindowUsedTokens ?? null });
    }
    this.touch(row.id);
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

  /** Các tin tropero đã gửi cho agent để đẩy một nhiệm vụ đi tiếp: câu trả lời, chỉ dẫn, lời đổi việc. */
  private inputsOf(request: RequestRow): OutboxRow[] {
    return this.ledger.messagesByRef(request.id).filter((message) => INPUT_KINDS.includes(message.kind));
  }

  /**
   * Ghi kết quả cho một yêu cầu nếu nhiệm vụ đã thật sự kết thúc. Bằng chứng là transcript của phiên con:
   * tìm lượt gần nhất có một tin của tropero cho yêu cầu này, và lượt đó phải đã chạy rồi kết thúc.
   */
  private async settle(stale: RequestRow): Promise<void> {
    // Đọc lại: bản trong tay người gọi có thể cũ hơn một báo cáo hay một lần nhắc vừa ghi.
    const request = this.ledger.getRequest(stale.id);
    if (!request || request.state !== "accepted") return;
    const target = this.ledger.getSession(request.targetId);
    if (!target) return;
    const stored = this.hints.get(target.id);
    const inputs = this.inputsOf(request);
    const question = this.ledger.openQuestion(target.id);
    const report = request.reportMode === "tool" ? request.report : null;
    // Dấu vân tay của những gì chủ và agent có thể đổi trong lúc hàm này chờ host.
    const stampOf = () =>
      `${this.inputsOf(request).map((message) => `${message.id}:${message.state}`).join(",")}|${this.ledger.openQuestion(target.id)?.id ?? ""}|${this.ledger.getRequest(request.id)?.report?.at ?? ""}`;
    const stamp = stampOf();
    const record = (status: ResultStatus, body: string, detail: string | null) => {
      // Có tin mới cho agent, agent vừa hỏi, hoặc vừa báo cáo: kết luận vừa rút ra đã cũ, xét lại ở vòng sau.
      if (stampOf() !== stamp) return this.touch(target.id);
      this.ledger.transaction(() => {
        this.ledger.cancelQuestions(target.id);
        this.ledger.recordResult({ requestId: request.id, status, body, detail, contextTokens: stored?.contextTokens ?? null });
      });
      this.hints.delete(target.id);
    };
    /**
     * Lượt đã chắc chắn không còn chạy. Agent phải báo cáo thì kết quả là báo cáo của nó, dù lượt kết thúc kiểu gì;
     * chưa báo cáo mà lượt kết thúc bình thường thì nhắc, không bao giờ coi tin cuối là kết quả.
     */
    const conclude = (status: ResultStatus, body: string, detail: string | null) => {
      if (report) return record(report.status, report.body, null);
      if (request.reportMode !== "tool" || status !== "completed") return record(status, body, detail);
      if (stampOf() !== stamp) return this.touch(target.id);
      return this.nudge(request, target, body, record);
    };

    const live = await this.host.getSession(target.hostSessionId);
    if (!live) return conclude("failed", "", "The agent's session no longer exists on the host.");

    if (inputs.some((message) => message.state === "pending" || message.state === "sent")) {
      // Một tin đang trên đường tới agent: lượt vừa kết thúc (nếu có) chưa phải lượt quyết định kết quả.
      this.hints.delete(target.id);
      return;
    }
    const lastInput = inputs.at(-1);
    if (lastInput?.state === "failed" && lastInput.kind !== "steer") {
      const what = { answer: "its owner's answer", interrupt: "its replacement task", resume: "its follow-up task", nudge: "the reminder to report" }[lastInput.kind] ?? "a message";
      return conclude("failed", "", `tropero could not deliver ${what} to the agent: ${lastInput.lastError ?? "unknown error"}.`);
    }
    if (question) {
      this.hints.delete(target.id);
      const owner = this.ledger.getSession(request.ownerId);
      if (!owner || owner.closedAt !== null) return record("canceled", "", "The agent was waiting for an answer, but its owner is gone.");
      if (live.status === "error") return record("failed", "", live.lastError ?? "The agent's session ended in an error while it waited for an answer.");
      return;
    }
    // Sự kiện kết thúc lượt đáng tin hơn trạng thái, vốn có thể chưa kịp đổi.
    if (isRunning(live.status) && !stored) return;

    const delivered = inputs.filter((message) => message.state === "confirmed");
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
    if (isRunning(live.status) && !hint) return;

    if (!origin || !wasProcessed(turn, at)) {
      // Nhiệm vụ chưa từng vào một lượt, hoặc lượt bị giết trước khi agent kịp làm gì.
      if (hint?.kind === "failed") return conclude("failed", "", hint.error);
      const since = delivered.at(-1)?.lastAttemptAt ?? request.createdAt;
      const overdue = this.clock.now() - since >= this.neverStartedGraceMs;
      if (isRunning(live.status) || (!dead && !overdue)) return;
      const reason = origin ? "The agent's turn was lost: the host stopped while it was running." : "The agent never started the task.";
      return conclude("failed", "", live.lastError ?? reason);
    }
    if (hint) return conclude(hint.kind, output, hint.kind === "failed" ? hint.error : null);
    if (origin.turnId === null && dead) {
      // Host đã khởi động lại và không còn dấu vết nào cho biết lượt này kết thúc hay bị giết: không đoán.
      // (Agent đã kịp gọi `report_result` thì `conclude` dùng báo cáo đó: nó nằm trong sổ cái, không mất theo host.)
      const reason = "The host restarted before tropero saw this agent finish, so its work may be incomplete. Its last message, if any, is included.";
      return conclude("failed", output, live.lastError ?? reason);
    }
    if (live.status === "error") return conclude("failed", output, live.lastError ?? "The agent's session ended in an error.");
    return conclude("completed", output, null);
  }

  /**
   * Agent kết thúc lượt mà không báo cáo cũng không hỏi: nhắc nó, tối đa `maxReportNudges` lần.
   * Hết lượt nhắc thì ghi thất bại kèm tin cuối của agent; một lượt kết thúc không bao giờ tự nó là "xong".
   */
  private async nudge(request: RequestRow, target: SessionRow, output: string, record: (status: ResultStatus, body: string, detail: string | null) => void): Promise<void> {
    if (request.nudges >= this.limits.maxReportNudges) {
      const turns = request.nudges + 1;
      return record(
        "failed",
        output,
        `The agent ended its turn ${turns} times without calling report_result or await_owner. Its last message is included; treat it as unverified.`,
      );
    }
    const message = this.ledger.transaction(() => {
      const sent = this.ledger.countNudge(request.id);
      const body = nudgeMessage({ title: request.title ?? "", ticket: request.ticket ?? "", final: sent >= this.limits.maxReportNudges });
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "nudge", body, behavior: "queue", refId: request.id });
    });
    this.counters.nudges++;
    this.hints.delete(target.id);
    await this.outbox.deliverPending(message.id);
  }

  /**
   * Thang xử lý câu hỏi chưa ai trả lời. Bộ hẹn giờ nằm ở đây, không nằm ở agent:
   * 1. Nhắc chủ: câu hỏi được giao lại, tức là mở một lượt mới của chủ, theo các quãng `questionRemindAfterMs`.
   * 2. Leo thang: cứ mỗi `questionEscalateAfterMs`, báo cho cấp trên kế tiếp của chủ. Cấp trên thúc chủ, không trả lời thay.
   * 3. Hết cấp trên thì câu hỏi vào hàng chờ người, và được báo lại sau mỗi `humanRepeatMs` cho tới khi có người trả lời.
   * Không bước nào tự huỷ câu hỏi hay tự dừng agent.
   */
  private followUpQuestions(connected: boolean): void {
    const now = this.clock.now();
    for (const question of this.ledger.openQuestions()) {
      const owner = this.ledger.getSession(question.ownerId);
      // Chủ đã đóng: `settle` huỷ nhiệm vụ này ở vòng kế tiếp.
      if (!owner || owner.closedAt !== null) continue;

      const gap = this.limits.questionRemindAfterMs[question.reminders];
      const delivered = question.messageId !== null && this.ledger.getMessage(question.messageId)?.state === "confirmed";
      // Chỉ nhắc câu hỏi chủ đã thật sự nhận; câu hỏi còn trên đường thì chưa có gì để nhắc.
      // Mất host thì lời nhắc không tới được chủ: giữ lại, không tiêu lượt nhắc vào chỗ trống.
      if (connected && gap !== undefined && delivered && now - (question.remindedAt ?? question.createdAt) >= gap && this.ledger.remindQuestion(question.id)) {
        this.counters.reminders++;
      }

      const step = this.limits.questionEscalateAfterMs;
      if (step <= 0) continue;
      if (question.humanAt !== null) {
        if (now - (question.escalatedAt ?? question.humanAt) < this.limits.humanRepeatMs) continue;
        this.ledger.escalateQuestion(question.id, true);
        this.options.onNeedsHuman?.(this.viewOfQuestion(this.ledger.getNotice(question.id) as NoticeRow));
        continue;
      }
      // Tính từ lần leo trước, không từ lúc hỏi: sau một quãng tropero tắt, mỗi cấp vẫn có đủ một quãng để xử lý.
      if (now - (question.escalatedAt ?? question.createdAt) < step) continue;
      // Bậc thứ n đi tới tổ tiên thứ n phía trên chủ của agent.
      let superior: SessionId | null = owner.id;
      for (let level = 0; level <= question.escalations && superior; level++) superior = this.ledger.ownerOf(superior);
      const recipient = superior ? this.ledger.getSession(superior) : null;
      this.counters.escalations++;
      if (recipient && recipient.closedAt === null) {
        this.ledger.transaction(() => {
          this.ledger.insertNotice({ kind: "escalation", sessionId: question.sessionId, ownerId: recipient.id, requestId: question.requestId, body: question.body });
          this.ledger.escalateQuestion(question.id, false);
        });
        continue;
      }
      this.ledger.escalateQuestion(question.id, true);
      this.options.onNeedsHuman?.(this.viewOfQuestion(this.ledger.getNotice(question.id) as NoticeRow));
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
    if (this.ledger.unconfirmedMessages(ownerId).some((message) => message.kind === UPDATES_KIND)) return;

    const owner = this.ledger.getSession(ownerId);
    if (owner && owner.closedAt === null) {
      const live = await this.host.getSession(owner.hostSessionId);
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
        largeContextTokens: this.limits.largeContextTokens,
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

  private async launch(
    id: SessionId,
    role: SessionRole,
    spec: Parameters<typeof createTrackedSession>[1],
    meta: Parameters<typeof createTrackedSession>[2],
  ): Promise<SessionRow> {
    // Ghi chỗ trước lần `await` đầu tiên: từ đây tới khi phiên vào sổ cái, nó đã tính vào sức chứa của chủ.
    this.starting.set(id, { role, cwd: spec.cwd, ownerId: meta.ownerId ?? null });
    try {
      const defaults = (await this.options.sessionDefaults?.(spec.provider)) ?? null;
      const mcpServers = this.mcpServersFor(id, role, spec.provider, spec.cwd);
      const full = {
        ...spec,
        ...(defaults?.env ? { env: { ...defaults.env, ...spec.env } } : {}),
        ...(defaults?.providerSettings ? { providerSettings: defaults.providerSettings } : {}),
        ...(mcpServers ? { mcpServers } : {}),
      };
      return await createTrackedSession({ host: this.host, ledger: this.ledger }, full, meta);
    } finally {
      this.starting.delete(id);
    }
  }

  /** Phiên với vai trò này trên provider này có tool của tropero không. */
  private hasTools(role: SessionRole, provider: string, cwd: string): boolean {
    return Boolean(this.options.mcpUrl) && this.host.capabilities(provider).mcpServers && this.toolsForRole(role, cwd).length > 0;
  }

  /** Cấp token và trả về cấu hình MCP cho một phiên sắp tạo. `null`: phiên này không có tool nào của tropero. */
  private mcpServersFor(id: SessionId, role: SessionRole, provider: string, cwd: string): Record<string, McpServerSpec> | null {
    if (!this.options.mcpUrl || !this.hasTools(role, provider, cwd)) return null;
    const token = this.ledger.issueToken(id);
    return { [MCP_SERVER_NAME]: { type: "http", url: this.options.mcpUrl, headers: { Authorization: `Bearer ${token}` } } };
  }

  private identify(caller: SessionId): { role: SessionRole; cwd: string } | null {
    const row = this.ledger.getSession(caller);
    if (row) return row.closedAt === null ? row : null;
    return this.starting.get(caller) ?? null;
  }

  /** Agent có thể gọi tool trước khi bản ghi phiên của nó kịp vào sổ cái: chờ một chút. */
  private async awaitSession(caller: SessionId): Promise<SessionRow> {
    for (let attempt = 0; attempt < 200 && this.starting.has(caller) && !this.ledger.getSession(caller); attempt++) await sleep(50);
    return this.requireCaller(caller, "tool.call");
  }

  private requireCaller(callerId: SessionId, operation: string): SessionRow {
    const row = this.ledger.getSession(callerId);
    if (!row || row.closedAt !== null) {
      throw new TroperoError({ category: "not_authorized", operation, message: "This session is not registered with tropero, or has been closed." });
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
        nextAction: "Delegate a new agent to continue its work.",
      });
    }
    return row;
  }

  private requireOpenTask(target: SessionRow, operation: string): RequestRow {
    const request = this.ledger.openRequests(target.id)[0];
    if (!request) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${target.handle ?? target.id} has already finished; its result is about to be delivered.`,
        nextAction: "Wait for the result. Delegate a new agent if more work is needed.",
      });
    }
    return request;
  }

  /** Agent gọi tool phải đang làm một nhiệm vụ, có chủ, và không có câu hỏi nào đang mở. */
  private requireWorkingAgent(callerId: SessionId, operation: string): { owner: SessionRow; request: RequestRow } {
    const caller = this.requireCaller(callerId, operation);
    const ownerId = this.ledger.ownerOf(caller.id);
    const owner = ownerId ? this.ledger.getSession(ownerId) : null;
    const request = this.ledger.openRequests(caller.id)[0];
    if (!owner || owner.closedAt !== null || !request) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: owner && owner.closedAt === null ? "Your task has already ended, so nothing more can be sent to your owner." : "You have no owner to send this to.",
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
   * Trước một lời gọi của agent về nhiệm vụ của nó: nếu lời đổi việc còn chưa có biên nhận thì xét lại ngay,
   * vì agent có thể vừa nhận nó trong chính lượt này và vòng xử lý nền chưa kịp ghi nhận.
   */
  private async confirmReplacement(id: SessionId): Promise<void> {
    const request = this.ledger.openRequests(id)[0];
    if (request && this.replacementInFlight(request)) await this.guarded(async () => void (await this.outbox.flush(id)));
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

  /** Một chủ chỉ được cho chừng này agent chạy cùng lúc. */
  private requireCapacity(caller: SessionRow, operation: string): void {
    const active = this.openAgents(caller.id);
    // Phiên đang được tạo chưa có trong sổ cái nhưng đã chiếm chỗ: nhiều lời gọi song song không được vượt trần.
    const starting = [...this.starting.values()].filter((entry) => entry.ownerId === caller.id).length;
    if (active.length + starting < this.limits.maxActiveAgents) return;
    throw new TroperoError({
      category: "agent_busy",
      operation,
      message:
        active.length > 0
          ? `You already have ${active.length + starting} agents working, which is the limit: ${active.map((agent) => agent.handle).join(", ")}${starting > 0 ? `, and ${starting} still starting` : ""}.`
          : `You already have ${starting} agents starting, which is the limit.`,
      nextAction: "Wait for a result to arrive before delegating more work.",
    });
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
    const title = this.ledger.getRequest(result.requestId)?.title ?? "";
    const body = result.body.trim();
    const cut = body.length > this.limits.attachmentInlineChars;
    const shown = body === "" ? "(the agent left no report)" : truncateMiddle(body, this.limits.attachmentInlineChars);
    const more = cut ? (canRead ? `\n[Shortened. Read all of it with read_evidence, ref "${ref}".]` : "\n[Shortened by tropero.]") : "";
    return `- \`${ref}\`: the report of ${session?.handle ?? "an agent"} on "${title}" (status ${result.status})\n<attached-result ref="${ref}">\n${shown}${more}\n</attached-result>`;
  }

  private viewOfQuestion(question: NoticeRow): QuestionView {
    return {
      agent: this.ledger.getSession(question.sessionId)?.handle ?? question.sessionId,
      owner: this.ledger.getSession(question.ownerId)?.handle ?? null,
      title: this.ledger.getRequest(question.requestId)?.title ?? "",
      question: question.body,
      askedAt: question.createdAt,
      waitingMs: this.clock.now() - question.createdAt,
      reminders: question.reminders,
      needsHuman: question.humanAt !== null,
    };
  }

  /** `rootId` và mọi hậu duệ còn mở, con trước cha sau. */
  private subtree(rootId: SessionId): SessionId[] {
    return [...this.ledger.childrenOf(rootId).flatMap((child) => this.subtree(child)), rootId];
  }

  /** Các định nghĩa mà một phiên được giao việc. Hiện chỉ Lead, và được giao mọi định nghĩa đang bật. */
  private delegable(role: SessionRole, cwd: string): AgentDefinition[] {
    if (role !== "lead") return [];
    return [...this.options.rosterFor(cwd).definitions.values()].filter((definition) => definition.enabled);
  }

  private resolveDefinition(caller: SessionRow, name: string, operation: string): AgentDefinition {
    const available = this.delegable(caller.role, caller.cwd);
    if (available.length === 0) {
      throw new TroperoError({ category: "not_authorized", operation, message: "This session may not delegate work." });
    }
    const definition = available.find((candidate) => candidate.name === name);
    if (!definition) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `There is no agent named "${name}".`,
        nextAction: `Use one of: ${available.map((candidate) => candidate.name).join(", ")}.`,
      });
    }
    return definition;
  }

  private toolsForRole(role: SessionRole, cwd: string): ToolDefinition[] {
    if (role === "agent") return AGENT_TOOLS;
    if (role !== "lead") return [];
    let roster: string;
    try {
      roster = this.delegable(role, cwd)
        .map((definition) => `- ${definition.name}: ${definition.description ?? "(no description)"}`)
        .join("\n");
    } catch (error) {
      // File định nghĩa hỏng: vẫn liệt kê tool, để lời gọi trả về đúng lỗi của file đó.
      roster = `(agent definitions failed to load: ${error instanceof Error ? error.message : String(error)})`;
    }
    return [delegateTool(roster, this.limits.maxActiveAgents), ...OWNER_TOOLS];
  }

  /** Agent của một chủ còn nhiệm vụ đang mở. `blocked`: đang chờ chủ trả lời. */
  private openAgents(ownerId: SessionId): Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> {
    const open: Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> = [];
    for (const childId of this.ledger.childrenOf(ownerId)) {
      const request = this.ledger.openRequests(childId)[0];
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
    return {
      handle: session?.handle ?? result.sessionId,
      definition: session?.definition ?? null,
      title: this.ledger.getRequest(result.requestId)?.title ?? "",
      status: result.status,
      body: result.body,
      detail: result.detail,
      ref: this.refOf(result),
      handoff: this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow)),
      resumable: result.status === "completed",
      contextTokens: result.contextTokens,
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
    };
    if (notice.kind === "question" && notice.reminders > 0) return { ...view, reminders: notice.reminders, waitingMs: this.clock.now() - notice.createdAt };
    if (notice.kind !== "escalation") return view;
    // Người nhận chỉ điều khiển được agent trực tiếp của mình: tìm agent đó trên đường từ người hỏi đi lên.
    const question = this.ledger.openQuestion(notice.sessionId);
    let via = this.ledger.ownerOf(notice.sessionId);
    while (via && this.ledger.ownerOf(via) !== recipientId) via = this.ledger.ownerOf(via);
    return {
      ...view,
      waitingMs: this.clock.now() - (question?.createdAt ?? notice.createdAt),
      owner: this.ledger.getSession(this.ledger.ownerOf(notice.sessionId) ?? notice.sessionId)?.handle ?? "its owner",
      via: via ? (this.ledger.getSession(via)?.handle ?? via) : "",
    };
  }

  private describeDelegation(delegation: Delegation, title: string): string {
    const lines = [
      `Accepted: ${delegation.handle} (${delegation.definition} on ${delegation.provider}) is now working on "${title}".`,
      "Its result will arrive in this conversation as a message when it finishes. Do not poll or wait in a loop: delegate more work, continue with something else, or end your turn.",
    ];
    for (const field of delegation.unsupported) {
      lines.push(`Note: the definition's "${field.field}" setting is not enforced for this agent (${field.reason}).`);
    }
    return lines.join("\n");
  }
}

const STATE_NOTES: Record<AgentState, string> = {
  working: "working",
  blocked: "paused, waiting for your answer",
  settling: "finished; its result is about to be delivered",
  lost: "lost; a failure report is about to be delivered",
  unknown: "unknown; the agent host is unreachable",
};

/** Ví dụ một dòng: `- scout-3 (scout) "Map the auth module": working, 2m`. */
export function describeAgents(agents: AgentView[]): string {
  if (agents.length === 0) return "No agents are working for you.";
  const lines = agents.map((agent) => {
    const question = agent.question ? `\n  Its question: ${truncateMiddle(agent.question.replaceAll(/\s+/g, " "), 300)}` : "";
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
    lines.push(`Stopped ${agent}${others.length > 0 ? ` and the agents it had started (${others.join(", ")})` : ""}. No result will be delivered for a stopped agent.`);
    lines.push(report.lastMessage.trim() === "" ? `${agent} had not written a message in its last turn.` : `The last message of ${agent}:\n${truncateMiddle(report.lastMessage.trim(), maxChars)}`);
    return { text: lines.join("\n") };
  }
  for (const failure of report.failed) lines.push(`Could not stop ${failure.handle}: ${failure.reason}`);
  if (report.kept.length > 0) lines.push(`Left running because an agent below it could not be stopped: ${report.kept.join(", ")}.`);
  if (report.stopped.length > 0) lines.push(`Stopped: ${report.stopped.join(", ")}.`);
  lines.push(`${agent} is still running. Try stop_agent again in a moment.`);
  return { isError: true, text: lines.join("\n") };
}

/** Lỗi viết cho agent đọc: chuyện gì xảy ra và nên làm gì tiếp. */
export function describeError(error: unknown): string {
  if (isTroperoError(error)) {
    if (error.category === "internal_failure") return `tropero failed internally: ${error.message}`;
    return error.nextAction ? `${error.message}\n${error.nextAction}` : error.message;
  }
  return `tropero failed internally: ${error instanceof Error ? error.message : String(error)}`;
}

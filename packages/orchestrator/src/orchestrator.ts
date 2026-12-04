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

export const UPDATES_KIND = "updates";
const INPUT_KINDS = ["answer", "steer", "interrupt", "nudge", "resume", "reanchor"];
/** Advice or repeats only: if one cannot be delivered, the task carries on as before. */
const ADVISORY_KINDS = ["steer", "reanchor"];
/** The intent to stop an agent tree, written before touching the host. */
export const STOP_AGENT = "stop_agent";
/** Give up stopping a tree after a restart once this long has passed. */
const STOP_RECOVERY_WINDOW_MS = 10 * 60_000;
/** How long the body of finished work is kept when nobody sets `expireAfterMs` (D64). */
const DEFAULT_EXPIRE_AFTER_MS = 90 * 24 * 60 * 60_000;
const WORK_STANDING_KIND = "work_standing";
const WORKER_TOOLS = new Set(["report_result", "await_owner", "notify_owner", "attach_handoff"]);
/** When the user calls one from the command line, the Manager is told in its own message. */
const WORK_TOOLS = new Set(["delegate_work", "integrate_branch", "stop_lead", "end_work"]);
const OPERATOR_KIND = "operator";
/** The day cap (D107) blocks these. When the user calls one from the command line, they get the refusal meant for the user. */
const TAKES_WORK = new Set(["delegate_agent", "resume_agent", "interrupt_agent", "delegate_work"]);
/**
 * Owner tools that change the tree, and which typed parameter is what to the agent named. Tools not listed only read: calling them
 * on someone's behalf needs no notice.
 */
const TYPED_AS: Record<string, { field: string; what: string } | null> = {
  delegate_agent: { field: "task", what: "a task for" },
  interrupt_agent: { field: "task", what: "a new task for" },
  resume_agent: { field: "task", what: "a further task for" },
  steer_agent: { field: "message", what: "an instruction to" },
  reply_agent: { field: "answer", what: "an answer to a question from" },
  // A stop reason is not an instruction to any agent.
  stop_agent: null,
};

const HANDOFF_RESULTS = 10;
const HANDOFF_NOTE_CHARS = 8_000;

/** A folder that does not exist is its own project: the host will refuse to open a session there. */
function projectOf(cwd: string): string {
  try {
    return projectKey(cwd);
  } catch {
    return path.resolve(cwd);
  }
}

/** Example: `manager-1 · shop`; a closed seat: `manager-1 (closed)` (D99). */
function workspaceTitle(seat: SessionRow): string {
  return seat.closedAt === null ? `${seat.handle} · ${projectName(seat.project ?? seat.cwd)}` : `${seat.handle} (closed)`;
}

const ORCHESTRATE_CAPABILITIES: readonly AgentCapability[] = ["read", "search", "skills"];
/** Supervising seats only have `orchestrate` (D56). */
const DEFAULT_MODE: Record<SeatRole, LeadMode> = { lead: "flexible", manager: "orchestrate", chief: "orchestrate" };
type Seat = SessionRow & { role: SeatRole };

const READ_ONLY_LIMIT = "Do not change any files: your agent type is read-only.";
const ACCEPTANCE_MAX = 8;
const CONSTRAINTS_MAX = 8;
const WRITES_MAX = 20;

type Identity = { role: SessionRole; cwd: string; project: string | null; definition: string | null; depth: number; managed: boolean };
/** `human`: the user, typing at the command line on the owner's behalf. Messages to the agent name exactly who spoke. */
type Actor = "owner" | "human";
/** A session being created: not in the ledger yet, but already holding its place in the tree and its lane. */
type Starting = Identity & { ownerId: SessionId | null; rootId: SessionId; handle: string; writes: string[] | null; apart?: boolean };
type BudgetUse = { what: "turns" | "tokens" | "time"; text: string; ratio: number };

type TurnHint = { outcome: TurnOutcome; turnId: string | null; contextTokens: number | null };

/** Short so agents copy it right; it only has to differ from the task's previous ticket. */
const newTicket = () => `tk-${randomBytes(3).toString("hex")}`;

/**
 * Two sessions with the same hash run the same system prompt, base tool groups and tropero tools, so their figures compare; the
 * model is not in the hash, it is a column of its own.
 */
const configHash = (spec: { systemPrompt?: string; thinking?: string | null; capabilities?: readonly string[] | null }, tools: ToolDefinition[]) =>
  createHash("sha256")
    .update(JSON.stringify([spec.systemPrompt ?? "", spec.thinking ?? null, spec.capabilities ?? null, tools]))
    .digest("hex")
    .slice(0, 12);

/**
 * Delegation rules and the path of results. An agent's life: `delegate` → working → turn ends → result recorded (settling) →
 * delivered to the owner exactly once → session stopped. Meanwhile the agent may ask its owner (`blocked`, waiting for `reply`),
 * and the owner may `steer`, `interrupt` or `stop`. A task ends when **the latest turn that carries a tropero message for that
 * task** (brief, answer, guidance, retask, nudge) has ended, no message is on its way to the agent, and the agent has no open
 * question. The result then is: the report sent with `report_result`, if the agent has tropero's tools (a turn ending without a
 * report gets a nudge, up to `maxReportNudges` times, then the task is recorded as failed: "done" is never inferred from a turn
 * ending); or the last message of that turn, if the agent has no tools. Every step reads the ledger and the host again, never state held
 * in memory: wherever the process dies, the next `pump` continues from exactly there.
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

  /** One renewal per session at a time. */
  private readonly renewing = new Set<SessionId>();
  private naming = false;
  /**
   * Projects where a seat is being opened for the Chief (D100): two calls close together do not open two seats in one place, nor
   * both get past the seat cap.
   */
  private readonly seating = new Set<string>();
  private readonly starting = new Map<SessionId, Starting>();
  /** Lost on restart: the stall clock starts over. */
  private readonly watch = new Map<SessionId, { mark: string | null; since: number; contextTokens: number | null }>();
  private readonly repeats = new Map<SessionId, { signature: string; count: number }>();
  private readonly compacted = new Set<SessionId>();
  private readonly hints = new Map<SessionId, TurnHint>();
  private readonly dirty = new Set<SessionId>();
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
    // One calling rhythm for everything waiting on the user (D103): the queue is the list, and the ledger remembers how many times it
    // called.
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
          // A crash during opening records the assignment as not started (`Work.recover`), so a half-created host session is not adopted.
          recovery: "discard",
          setup: this.seatSetup("lead", lead.provider, lead.cwd, lead.project, lead.mode, "tool.delegate_work", true),
          ...lead,
        }),
      closeLead: (seat, by, onClose) => this.retireSeat(seat as Seat, "orchestrator.closeSeat", by, onClose),
      agentsAtWork: (seatId) => this.atWork(seatId),
      stopAgents: (seat, detail, operation) => this.stopAgentsOf(seat, detail, operation),
      // A submission does not claim the work is done: its claims are checked like a `partial` report, so unmet criteria can still be
      // submitted.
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

  start(): void {
    if (this.detach) return;
    this.backfillProjects();
    // Before the first pump: assignments the previous process left half done are cleaned up and their Manager told.
    void this.exclusive(() => this.guarded(() => this.work.recover()));
    // Approved work the previous process did not finish (D103).
    this.requests.recover();
    // Trigger deliveries recorded but not acted on by the previous process (D114).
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

  async settled(): Promise<void> {
    for (;;) {
      if (this.timer) {
        await sleep(Math.max(1, this.timerDue - Date.now()));
        continue;
      }
      const seen = this.chain;
      await seen;
      // Background work (an assignment being prepared, a submission being checked) counts as settled only once it finishes or fails for
      // good.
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

  /**
   * A seat is a durable root session with its own name (`lead-2`, `manager-1`, `chief-1`) and tropero's tools. The mode (D31) is the
   * session's base tool set, fixed at opening: `flexible` has every group; `orchestrate` only reads, searches and loads skills, so
   * it can only open on a provider that can limit base tools. Managers and the Chief are always `orchestrate`. Each project (D57)
   * has at most one open Manager, each ledger at most one Chief.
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
   * The caller has done its checks. Here: naming, and for a Manager taking over the work its predecessor left (D89). `prompt` gets
   * the seat's name, so the opening can call the seat by name. `tookOver`: this Manager took over standing work.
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
    // A Manager opened on a project with work its predecessor gave takes that work over in a message, written in the same transaction
    // as the session (D89).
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
      // Two opens of the same seat close together: only the ledger's unique index stops the second, and the reason is said again in seat
      // terms.
      this.requireVacant(role, project, input.operation);
      throw error;
    }
  }

  /**
   * The caller already checked trust, the day cap, the seat cap and that the project has no Manager; only the checks of opening a
   * seat itself are left. A crash during opening drops the half-created host session, since the seat only means something with the
   * instruction `onCommit` writes.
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

  receiveTrigger(request: TriggerRequest): TriggerReply {
    return this.triggers.receive(request);
  }

  hasTrigger(name: string): boolean {
    return this.triggers.has(name);
  }

  triggerOverview(): TriggerOverview {
    return this.triggers.overview();
  }

  /**
   * Nothing is done here: the request becomes an approval item carrying exactly what will be done, and the outcome reaches the Chief
   * as a message (D103).
   */
  private async askToPrepare(caller: SessionRow, input: { directory: string; clone: string | null }): Promise<string> {
    const operation = `tool.${PREPARE_REPOSITORY.name}`;
    // Canonical parameters: the same destination and address are the same request, even when the destination is written through a
    // symlink.
    const directory = path.isAbsolute(input.directory) ? await canonicalPath(input.directory) : input.directory;
    return this.requests.ask(caller, { kind: PREPARE_KIND, tool: PREPARE_REPOSITORY.name, subject: JSON.stringify([directory, input.clone]) }, async (signal) => {
      const plan = await planPreparation({ directory, clone: input.clone }, { operation, home: this.options.home ?? null, trusts: (target) => this.trusted(projectOf(target)), signal });
      return { project: null, body: describePreparationRequest(caller.handle ?? caller.id, plan), payload: plan.payload };
    });
  }

  /**
   * Nothing is stopped here: the request becomes an approval item, and the scope is read again when the user approves (D103).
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

  /** Done at once, without an approval item: the user just gave the order. No agent tool reaches here. */
  async haltSeats(input: { session: string } | { staff: true } | { all: true }): Promise<HaltReport> {
    const operation = "orchestrator.haltSeats";
    const scope: HaltScope = "session" in input ? { scope: "target", seat: this.requireSeat(input.session, operation).id } : "staff" in input ? { scope: "staff" } : { scope: "all" };
    // Stopping everything with no seat open still has work to do: set the mark that holds self-running triggers (D119).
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

  /** Only the user's commands reach here. */
  resumeSeats(input: { session: string } | { all: true }): ResumeReport {
    const operation = "orchestrator.resumeSeats";
    return this.halts.resume("session" in input ? { seat: this.requireSeat(input.session, operation).id } : { all: true }, operation);
  }

  private leadFor(caller: SessionRow): { provider: string; mode: LeadMode } {
    return { provider: this.options.lead?.provider ?? caller.provider, mode: this.options.lead?.mode ?? "flexible" };
  }

  /**
   * The Chief opens a Manager or a Lead for a project (D100). The user's words to the Chief go along verbatim: the new seat's record
   * is seeded from the Chief's, so the work that seat assigns later serves exactly those words. The Chief only writes `part`.
   * Nothing opens where a seat already holds the place: the reply names that seat, so the Chief points the user to it (D98).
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
    // The place being held, and the seat cap: checked again after the wait to read the transcript, right before opening.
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
    // The user's words are copied after every other check (as D70): without any, a new seat has nothing to serve.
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
        // A crash during opening does not adopt the half-created host session as a seat without the user's words; the Chief or the user
        // opens it again.
        recovery: "discard",
        prompt: (handle) => coordinatorBrief({ handle, role, chief, root: projectRoot(project), intent: shown, part: input.part }),
        onCommit: (row) => {
          // The seat's host session was created, but the Chief was just stopped or closed: the seat is not recorded, and that host session
          // is stopped.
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
   * Names the workspaces tropero still owes a name (D99): of a seat just opened, just moved to another workspace, or just closed.
   * The user finds a seat in the host's app by this name. A seat with no row yet (opened before the table existed, or adopted after
   * a crash) has its workspace asked from the host here. If the host does not answer the debt stays for the next round; if the
   * workspace is gone the debt is cleared.
   */
  private async nameWorkspaces(): Promise<void> {
    if (this.naming) return;
    this.naming = true;
    try {
      for (const seat of this.ledger.seatsWithoutWorkspace()) {
        const live = await this.host.getSession(seat.hostSessionId);
        this.ledger.noteWorkspace(seat.id, live?.workspaceId ?? null);
      }
      // A workspace the host refuses to name does not hold up those after it: its debt stays, and the first error is reported last.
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
        // The seat closed while we waited for the host, so the name just set is stale: the debt stays for the next round.
        if ((this.ledger.getSession(seat.id)?.closedAt === null) === (seat.closedAt === null)) this.ledger.settleWorkspace(seat.id, workspaceId);
      }
      if (failures.length > 0) throw failures[0];
    } finally {
      this.naming = false;
    }
  }

  /**
   * `mute`: staff whose current holder has no tool to write up (D66), because their session opened when there was no supervisor.
   */
  supervisionOf(seat: SessionRow): { supervisor: string | null; staff: string[]; mute: string[] } {
    const open = this.ledger.openSeats();
    const staff = staffOf(seat, open);
    const name = (other: SessionRow) => other.handle ?? other.id;
    return { supervisor: supervisorOf(seat, open)?.handle ?? null, staff: staff.map(name), mute: staff.filter((other) => !this.supervision.canWriteUp(other)).map(name) };
  }

  private requireVacant(role: SeatRole, project: string, operation: string): void {
    if (role === "lead") return;
    const holder = this.ledger.openSeats().find((seat) => seat.role === role && (role === "chief" || seat.project === project));
    if (!holder) return;
    const handle = holder.handle ?? holder.id;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      // A repo's project is its shared `.git` folder (D57): speak of the repo folder, which the user recognises.
      message:
        role === "chief"
          ? `${handle} is already the Chief.`
          : `${handle} is already the Manager of this project (${project.endsWith(`${path.sep}.git`) ? `the Git repository at ${path.dirname(project)}, every worktree of it included` : `the directory ${project}`}).`,
      nextAction: `Talk to ${handle}. "tropero renew ${handle}" gives it a fresh session; "tropero close ${handle}" retires it, and a new one can be opened after that.`,
    });
  }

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

  private requireSeat(name: string, operation: string): Seat {
    const seat = this.ledger.findSessionByHandle(name);
    if (!seat || !isSeat(seat.role)) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No Lead, Manager or Chief is called "${name}".`, nextAction: 'Run "tropero status" to see them.' });
    }
    if (seat.closedAt !== null) throw new TroperoError({ category: "invalid_request", operation, message: `${name} is closed.`, nextAction: `Open a new one with "tropero ${seat.role}".` });
    return seat as Seat;
  }

  /** For seats opened before the ledger had this column (D57). */
  private backfillProjects(): void {
    for (const seat of this.ledger.openSeats()) if (seat.project === null) this.ledger.setProject(seat.id, projectOf(seat.cwd));
  }

  /**
   * The tropero session stays: name, open agents, results, counters; the new host session opens with a handover built from the
   * ledger. `note: false`: do not ask the old session for a handover note. `mode`: empty keeps the old mode.
   */
  async renewSeat(input: { session: string; mode?: LeadMode; note?: boolean }): Promise<RenewReport> {
    const operation = "orchestrator.renewSeat";
    const root = this.requireSeat(input.session, operation);
    const handle = root.handle ?? root.id;
    if (this.renewing.has(root.id)) throw new TroperoError({ category: "agent_busy", operation, message: `${handle} is already being renewed.`, nextAction: "Wait for that renewal to finish." });
    // The new session will open a turn to read the handover: nothing may run in a stopped seat (D102). Ask again in the renew
    // transaction: the user may stop the seat while the old session writes its note or the new host session is being created.
    const halted = () =>
      this.ledger.getSession(root.id)?.haltedAt != null ? new TroperoError({ category: "invalid_request", operation, message: `${handle} is halted.`, nextAction: `Resume it first with "tropero resume ${handle}", then renew it.` }) : null;
    const refusal = halted();
    if (refusal) throw refusal;
    const setup = this.seatSetup(root.role, root.provider, root.cwd, root.project, input.mode ?? root.mode ?? DEFAULT_MODE[root.role], operation, root.kind === "managed");

    // From here the outbox holds this session's messages (see the constructor): a message delivered now would reach the host session
    // about to be stopped.
    this.renewing.add(root.id);
    try {
      const note = input.note === false ? { text: null, why: "not asked for" } : await this.askHandoffNote(root);
      // Words the user said since the last delegation are only in the old session's transcript: copy them into the ledger before it
      // goes.
      const intent = await this.intents.capture(root, null, null, { always: true }).catch(() => this.ledger.latestIntent(root.id));
      // The provider only reports session totals: read the old session's last figure, since the new one counts from 0.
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
                // Results that never reached the old session are not here: they reach the new one as messages, like every result.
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
      // Agents being created under the old host session must exist on the host before it is stopped, so they can be cut loose in time
      // (D54).
      while ([...this.starting.values()].some((entry) => entry.ownerId === root.id)) await sleep(20);
      // Each try has its own token: a failed try revokes its token.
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
      // The new session opens in the seat's own workspace (D99): a seat is one row in the host's app however many times it is renewed.
      // If the user archived that workspace, the host opens a new one, named as at seat opening.
      // A seat adopted from a session the user opened by hand (D122) sits in the user's workspace: the session tropero opens in its
      // place gets its own.
      const workspaceId = this.attachments.handOpened(root) ? null : (this.ledger.workspaceOf(root.id) ?? last?.workspaceId ?? null);
      const renewed = await renew(workspaceId).catch((error: unknown) => {
        if (workspaceId === null || !isTroperoError(error) || error.category !== "target_not_found") throw error;
        return renew(null);
      });
      await this.guarded(() => this.nameWorkspaces());
      // Everything in memory about this session belongs to the old host session.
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
   * Retires a seat for good (D56): stops its host session and closes it. Refused while the seat has agents with open tasks. Results
   * and mail it never received are listed in the report, for the user to read instead.
   */
  async closeSeat(input: { session: string }): Promise<CloseReport> {
    const operation = "orchestrator.closeSeat";
    const seat = this.requireSeat(input.session, operation);
    // An assignment's seat: the assignment ends with it, and its worktree passes the proof before removal (D72, D77).
    const assignment = this.work.assignmentOf(seat);
    if (!assignment) return this.retireSeat(seat, operation);
    const { closed, work } = await this.work.end(assignment, seat, null);
    return { ...closed, work };
  }

  private atWork(seatId: SessionId): string[] {
    return [...this.views.openAgents(seatId).map((agent) => agent.handle), ...[...this.starting.values()].filter((entry) => entry.ownerId === seatId).map((entry) => entry.handle)];
  }

  /**
   * `by`: the seat that ordered the close, `null` for the user. `onClose` runs in the same ledger transaction that closes the
   * session.
   */
  private async retireSeat(seat: Seat, operation: string, by: SessionId | null = null, onClose?: () => void): Promise<CloseReport> {
    const handle = seat.handle ?? seat.id;
    // The ledger only counts turns it saw end. For a seat an event opened with no turn yet, ask the host again before closing
    // anything: if the session answered or called a tool it read the event, even if its first turn is still running or tropero missed
    // its end.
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
    // Close in the ledger now, in the same synchronous block as the report above (D68): from here mail to this seat is refused and a
    // renewal cannot slip in, so nothing reaches the host session about to stop. Closing first also keeps the watcher from reading the
    // stop as a lost turn.
    const { told, events } = this.ledger.transaction(() => {
      this.ledger.closeSession(seat.id);
      this.asks.drop(seat.id);
      this.requests.drop(seat.id);
      onClose?.();
      // Seats that sent mail this seat did not read are told, so they do not wait for an answer that will not come (D108). Trigger
      // events this seat did not read go back to the user's queue (D116).
      return { told: this.supervision.tellSenders(seat, by), events: this.triggers.seatClosed(seat.id, idle && this.ledger.getSession(seat.id)?.turns === 0) };
    });
    this.forget(seat.id);
    // Gates running for this seat's candidate groups have nobody waiting.
    this.work.release([seat.id]);
    // This seat's items leave the user's queue.
    this.calls.sweep();
    const above = staff[0] ? supervisorOf(staff[0], this.ledger.openSeats()) : null;
    let stopError: string | null = null;
    try {
      await this.host.terminate(seat.hostSessionId);
    } catch (error) {
      // The seat is retired in the ledger; if the host session still lives, the user stops it by hand.
      if (!(isTroperoError(error) && error.category === "target_not_found")) stopError = error instanceof Error ? error.message : String(error);
    }
    // The seat's waiting messages fail next round, and its finished agents are cleaned up.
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

  /** If the host does not answer there is no sign: `false`. */
  private async hasActed(seat: Seat): Promise<boolean> {
    try {
      return (await this.host.readTranscript(seat.hostSessionId, { limit: 20 })).some((entry) => entry.role !== "user");
    } catch {
      return false;
    }
  }

  /** Without a note, `text` is `null` with the reason, and the renewal goes on. */
  private async askHandoffNote(root: Seat): Promise<{ text: string | null; why: string | null }> {
    const none = (why: string) => ({ text: null, why });
    const id = newRequestId();
    const marker = requestMarker(id);
    try {
      const live = await this.host.getSession(root.hostSessionId);
      if (!live || live.archived || live.status === "closed" || live.status === "error") return none("the earlier session was no longer running");
      // `interrupt`: the old session's running turn is lost anyway, and `queue` would have to wait for it to end.
      await this.host.deliver(root.hostSessionId, { messageId: id, text: handoffNoteRequest({ handle: root.handle ?? root.id, role: root.role, id }), behavior: "interrupt" });
      // This message goes directly, not through the outbox, so nothing holds it if the user stops the seat while it is being sent
      // (D102): when the stop cancelled the running turn before this one opened, this is where it is cancelled.
      if (this.ledger.getSession(root.id)?.haltedAt != null) {
        await this.host.cancelTurn(root.hostSessionId).catch(() => undefined);
        return none("the user halted the session");
      }
      // Wait by the real clock: this is the length of a host turn, not ledger time.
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
        // The reply turn has not started yet.
        await sleep(100);
      }
    } catch (error) {
      return none(`the earlier session could not be asked (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  /**
   * Returns as soon as the agent is accepted; the result arrives later as a message. A brief is free text (`task`) plus the part
   * tropero keeps verbatim and checks again at report time: acceptance criteria, constraints, write lane.
   */
  async delegate(callerId: SessionId, input: DelegateInput): Promise<Delegation> {
    return (await this.startAgents(callerId, input, null)).started[0] as Delegation;
  }

  /**
   * The same task for `candidates` agents, each in a worktree from the same commit (D79, D91). The owner gets one table comparing
   * the versions that passed the project's gates, not each result. A candidate that cannot open goes in `failed`; if none opens, the
   * call throws the first one's error.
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
    // No `await` from here until the places are held: capacity and lane are checked and held in one tick. Likewise the stop mark
    // (D102): a stop waits for every agent already holding a place and then stops it, so an agent holding a place after the mark would
    // be one nobody stops.
    this.requireStanding(caller, operation);
    this.requireSettledHost(caller, operation);
    const count = candidates ?? 1;
    this.requireCapacity(caller, own, operation, count);
    const isolated = terms !== null || input.isolation === "worktree";
    // An agent with its own worktree shares no folder: its lane only has to sit inside the delegator's lane (D78).
    const writes = this.claimLane(caller, own, definition.name, input.writes ?? null, null, operation, isolated ? null : caller.cwd);
    const identity: Identity = { role: "agent", cwd: caller.cwd, project: null, definition: definition.name, depth: this.depthOf(caller.id) + 1, managed: false };
    // Hold places before the first `await`: from here these agents count toward the owner's and the tree's capacity, and hold their
    // lanes.
    const seats = Array.from({ length: count }, () => {
      const seat = { id: newSessionId(), requestId: newRequestId(), handle: `${definition.name}-${this.ledger.nextSequence(`handle:${definition.name}`)}` };
      this.starting.set(seat.id, { ...identity, ownerId: caller.id, rootId: this.rootOf(caller.id), handle: seat.handle, writes, apart: isolated });
      return seat;
    });
    const contest = terms ? this.work.contests.open(caller, terms, input.title, count) : null;
    const started: Delegation[] = [];
    const failed: unknown[] = [];
    try {
      // One agent at a time: two `git worktree add` on one repo fight over each other's lock.
      for (const seat of seats) {
        try {
          started.push(await this.startAgent(caller, own, definition, plan, input, { ...seat, identity, writes, isolated, contest, base: terms?.base ?? null }, operation));
        } catch (error) {
          // A single delegation that fails, fails; a group runs with the candidates that opened.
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

  /** Records its task in the same transaction that records the session. */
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
      // An agent with tropero's tools must end with `report_result` and the ticket; without tools, its last message is the result.
      const ticket = this.hasTools(plan.spec.provider) ? newTicket() : null;
      const attached = this.evidence.attach(caller, input.files ?? [], operation, ticket !== null);
      const intent = await this.intents.capture(caller, own);
      // A read-only kind on a provider that cannot limit tools: the instruction is all that is left.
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
          // A crash halfway stops the child session: its owner was never told "accepted".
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
      // The agent could not open, so the new worktree is removed at once: nobody did anything in it.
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

  listAgents(callerId: SessionId): AgentView[] {
    return this.views.listAgents(callerId);
  }

  trees(options: { root?: string; closed?: boolean } = {}): TreeView[] {
    return this.views.trees(options);
  }

  workOverview(): ProjectWorkView[] {
    return this.work.overview();
  }

  inbox(): InboxItem[] {
    return this.views.inbox();
  }

  unusableModelChoices(): Promise<Array<{ model: string; reason: string }>> {
    return this.models.unusable();
  }

  private trusted(project: string): boolean {
    return this.options.trusted?.(project) === true;
  }

  /** `text` is the table the Chief and the user both read (D98). */
  async readEnvironment(filter: string | null = null): Promise<{ view: EnvironmentView; text: string }> {
    const view = await this.environment.read(filter);
    return { view, text: describeEnvironment(view, this.clock.now()) };
  }

  environmentBudget(): DayBudgetView {
    this.day.sync();
    return this.day.view();
  }

  addEnvironmentBudget(tokens: number): DayBudgetView {
    return this.day.add(tokens);
  }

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

  budgetOfTree(handle: string): { root: string; budget: TreeBudget } {
    return this.budgets.ofTree(handle);
  }

  addBudget(input: { session: string; tokens: number }): { root: string; budget: TreeBudget } {
    return this.budgets.add(input);
  }

  /**
   * Returns at once without waiting for the answer: a tool call that blocks long would hit each agent's MCP timeout. The agent ends
   * its turn; the answer arrives as a new message.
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
      // A question after a report: the later call wins, the report is dropped.
      this.ledger.clearReport(request.id);
      this.ledger.insertNotice({ kind: "question", sessionId: callerId, ownerId: owner.id, requestId: request.id, body: question });
    });
    this.touch(callerId);
    return { owner: owner.handle ?? "your owner" };
  }

  /**
   * A report becomes the result only when the agent's turn ends; calling again replaces the earlier report. The ticket must be the
   * current delegation's: a report for a replaced task is refused. tropero checks the report's shape, not its truth: every criterion
   * covered, "met" needs evidence, and an agent with child agents still working cannot report yet. A malformed report is refused
   * whole: nothing is recorded.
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
      // While the retask has not reached the agent, do not hand out the new ticket: the old turn would use it to file the old task's
      // report.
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
      // A report after a question: the question is withdrawn, the agent considers itself done.
      this.ledger.cancelQuestions(caller.id);
      this.ledger.setReport(request.id, { status: input.status, body: input.report, criteria: input.criteria, gaps: input.gaps });
    });
    this.touch(caller.id);
    return { title };
  }

  /**
   * An agent with its own worktree can only report work that is on its branch (D90): its owner receives nothing else. Uncommitted
   * changes and untracked files left in the worktree refuse the report while the agent is still in its turn and can fix it.
   */
  private async requireOnBranch(caller: SessionRow): Promise<void> {
    const place = this.work.isolation.placeOf(caller.id);
    if (!place) return;
    // An unreadable worktree does not block: the result's figures will say why.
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
   * While these agents work or their messages are on the way, `id` does not know all the results of the work it gave, so it cannot
   * report yet. `null`: nothing pending.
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

  private updatesInFlight(id: SessionId): boolean {
    return (
      this.ledger.undeliveredResults(id).length > 0 ||
      this.ledger.undeliveredNotices(id).length > 0 ||
      this.ledger.unconfirmedMessages(id).some((message) => message.kind === UPDATES_KIND)
    );
  }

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
      // A child agent's work only proves a criterion when that child itself reported it done.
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

  /** Each call replaces the previous choice. */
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

  readEvidence(callerId: SessionId, input: { ref: string; offset: number; limit: number }): string {
    this.requireCaller(callerId, "orchestrator.readEvidence");
    return this.evidence.read(callerId, input);
  }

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
    // Widening the lane (D43): checked as at delegation, and written in the same transaction as the answer. No `await` between the
    // two.
    const lane = input.writes && input.writes.length > 0 ? this.claimLane(caller, this.ledger.openRequestOf(caller.id), target.definition, input.writes, target.id, operation, target.cwd) : null;
    await this.deliverAnswer(question, target, { ownerHandle: caller.handle ?? "your owner", answer: input.answer, by: input.by ?? "owner", lane }, operation);
    return { handle: input.agent, writes: lane };
  }

  /**
   * Works for any question at any time: the way out when the owner forgot, is busy, or nobody talks to it any more. The owner is
   * told so it does not answer again. If the name is a supervising seat asking the user with `ask_user`, this answers it; `closed`
   * is how many questions closed. `item`: the key of the queue item the user was reading when answering (e.g. `notice:12`). If that
   * item is closed the answer is refused, instead of landing on another question of the same session the user has not read.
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
    // A supervising seat is asking the user (D104): these words answer it and close every question it has open.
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
   * The user calls an owner tool on a session's behalf from the command line (D33): delegate, reply, steer, retask, resume, stop,
   * inspect. The call goes through that tool's own checks. When the call changes the tree, the session is told in its next
   * `[tropero]` message, labelled as the user's action, and the typed words go into the tree's record of the user's words.
   */
  async callAsUser(input: { session: string; tool: string; args: unknown }): Promise<ToolResult> {
    const operation = "orchestrator.callAsUser";
    const session = this.requireNamed(input.session, operation);
    // Agent tools (report, ask the owner, note), mail and a Lead's submission are that session's own words: nobody can speak for it.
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
    // The user is refused, not the seat: the seat is not recorded as waiting for the door, and gets no "work is accepted again"
    // message.
    if (TAKES_WORK.has(input.tool)) this.day.requireOpen(null, `tool.${input.tool}`);
    // Nothing runs in a stopped seat (D102), not even what the user types for it: the user lets it run first.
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
      // A supervising seat has no agent to attach a note to: it is told in a message of its own, next turn.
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
      // The user stopped it on purpose: the tool's reply invites continuing the agent, so the notice says not to.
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
   * Stops an agent and every agent it delegated to; a root session's name stops all of that session's agents (D33). Each stopped
   * agent's owner is told who was stopped, with references to the work done.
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
        // The user stopped it on purpose: this message does not suggest continuing that agent, it only says where the work done is.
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

  private agentsOf(owner: SessionRow): SessionRow[] {
    return this.ledger.childrenOf(owner.id).flatMap((id) => this.ledger.getSession(id) ?? []).filter((child) => this.ledger.openRequestOf(child.id));
  }

  private async stopAgentsOf(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>> {
    // Agents still being opened under this seat must reach the ledger first: otherwise they appear after the stop and nobody stops
    // them.
    while ([...this.starting.values()].some((entry) => entry.ownerId !== null && entry.rootId === seat.id)) await sleep(20);
    return (await this.stopEach(this.agentsOf(seat), detail, operation, true)).map(({ target, report }) => ({ agent: target.handle ?? target.id, report }));
  }

  /**
   * `tolerant`: stopping a whole group, so an agent that finished on its own while earlier ones were stopped is skipped: nothing
   * left to stop.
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

  /** No agent tool reaches here. */
  decide(input: DecideInput): Promise<Decision> {
    return this.approvals.decide(input);
  }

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
    // Mark answered and queue the message in one transaction: answering twice, the second finds no open question.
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
          // The answer comes first and the question is quoted line by line: the question cannot pass for the user's words.
          body: `The user's answer:\n${input.answer.trim()}\n\nThe question it answers, as ${target.handle ?? "the agent"} wrote it:\n${question.body.trim().split("\n").map((line) => `> ${line}`).join("\n")}`,
        });
      }
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "answer", body, behavior: "queue", refId: question.requestId });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    this.touch(question.ownerId);
  }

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
      // A report sent before this guidance no longer counts: the agent must report again after applying it.
      this.ledger.clearReport(request.id);
      return this.ledger.enqueueMessage({ recipientId: target.id, kind: "steer", body, behavior: "steer", refId: request.id });
    });
    await this.outbox.deliverPending(message.id);
    this.touch(target.id);
    return { handle: input.agent };
  }

  /**
   * Still one request, so still one result. The old task's criteria, constraints and lane are replaced entirely; agents it delegated
   * for the old task are stopped.
   */
  async interrupt(
    callerId: SessionId,
    input: TermsInput & { agent: string; title?: string; task: string; files?: string[]; by?: Actor },
  ): Promise<{ handle: string; title: string; stopped: string[] }> {
    const operation = "orchestrator.interrupt";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    // A candidate that changes task leaves its group nothing to compare (D91).
    const contest = this.work.contests.openContestOf(target.id);
    if (contest) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.agent} is one of the candidates for "${contest.title}", so it cannot be given a different task while they are being compared.`,
        nextAction: "Use steer_agent to add guidance, or stop_agent to take it out of the comparison.",
      });
    }
    // A new task is new work, even for an agent already running: it gets a new task cap (D107).
    this.day.requireOpen(caller, operation);
    const attached = this.evidence.attach(caller, input.files ?? [], operation, this.requireOpenTask(target, operation).reportMode === "tool");
    const own = this.ledger.openRequestOf(caller.id);
    const intent = await this.intents.capture(caller, own);
    // Everything that can refuse the call is checked before touching the agent's children: a bad call must not lose running work.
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
    // No `await` from here on: holding the lane and recording the new task cannot be split by another delegation.
    const writes = this.claimLane(caller, own, target.definition, input.writes ?? null, target.id, operation, target.cwd);
    const { message, title } = this.ledger.transaction(() => {
      const request = this.requireOpenTask(target, operation);
      const title = input.title ?? request.title ?? "New task";
      // A new ticket for the new task: a late report for the old task carries the old ticket and is refused.
      const ticket = request.reportMode === "tool" ? newTicket() : null;
      const terms: Brief = { acceptance: input.acceptance, constraints: this.limitsFor(caller, own, [...(request.brief?.constraints.includes(READ_ONLY_LIMIT) ? [READ_ONLY_LIMIT] : []), ...(input.constraints ?? [])]), writes };
      const body = interruptBrief({
        ownerHandle: caller.handle ?? "your owner",
        title,
        task: input.task,
        ticket,
        attachments: attached.text,
        ...terms,
        // The user's words are printed again only when they changed; otherwise the agent keeps the old copy.
        intent: intent && intent.id !== request.intentId ? this.intents.view(intent) : null,
        delegates: ticket ? this.delegatesOf(this.identityOf(target)) : [],
        stopped,
        byUser: input.by === "human",
      });
      // The old task's questions and alerts mean nothing now: cancel them, so a late answer is refused clearly.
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
   * Children before parents. An agent the host cannot stop stays as it is in the ledger, and the agents above it are kept too: no
   * orphan agents.
   */
  stopAgent(callerId: SessionId, input: { agent: string; reason?: string; by?: Actor }): Promise<StopReport> {
    const operation = "orchestrator.stopAgent";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, input.agent, operation);
    const who = input.by === "human" ? `the user, in place of ${caller.handle ?? "its owner"}` : (caller.handle ?? "its owner");
    return this.stopOpenTask(target, `Stopped by ${who}${input.reason ? `: ${input.reason}` : "."}`, operation);
  }

  /** `detail` says who stopped it and why; it goes into the agent's `canceled` result. */
  private stopOpenTask(target: SessionRow, detail: string, operation: string): Promise<StopReport> {
    this.requireOpenTask(target, operation);
    // Queued behind the background pump, so recording a result cannot slip into the middle of a stop.
    return this.exclusive(async () => {
      // While waiting its turn, the background pump may have recorded the result: the agent is done, nothing left to stop.
      this.requireOpenTask(target, operation);
      // Write the intent before touching the host: if the process dies halfway, the next start finishes the stop (`recoverStops`).
      const intent = this.ledger.beginOperation(STOP_AGENT, { rootId: target.id, generation: target.generation, detail });
      const report = await this.stopTree(target.id, { status: "canceled", reason: "stopped", detail, inline: true });
      this.ledger.settleOperation(intent.id, "committed", report.failed.length > 0 ? "partial" : "stopped");
      return report;
    });
  }

  /**
   * Children before parents. Safe to run many times: closed sessions are skipped. `end` is how `rootId`'s task ends. Descendants
   * always end as "stopped with their owner", without telling anyone: their owner was just stopped too. What they did is attached to
   * the owner's result as references.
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
        // The provider only reports session totals: read them one last time before the session disappears.
        const open = this.ledger.openRequestOf(id);
        const live = open ? await this.host.getSession(row.hostSessionId) : null;
        if (open && live) this.meter(row, live, open.id);
        contextTokens = this.contextOf(id, live);
        lastMessage = finalMessage(await this.host.readLastTurn(row.hostSessionId).catch(() => []));
        // Set `idle` first, so the watcher does not read stopping the session as a lost turn.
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
        // An agent that reported before being stopped keeps that report, still with the stop's status.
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
   * Attaches every result of the agents this one delegated in that task: the agent cannot report, so cannot pass them up itself, and
   * its owner still needs to read what was done.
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
   * `owner` no longer uses their results. `left`: agents the host could not stop; the caller must not treat `owner`'s work as closed
   * while any remain. Example `why`: `ended without a report`.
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
   * Finishes stops the previous process died in the middle of. Runs before every other pump step, so an agent already stopped on the
   * host is not read as "lost" and does not produce a false failure. The owner never got the stop call's reply, so this `canceled`
   * result goes as a message.
   */
  private async recoverStops(): Promise<void> {
    for (const intent of this.ledger.openOperations()) {
      if (intent.kind !== STOP_AGENT) continue;
      await this.guarded(async () => {
        const { rootId, generation, detail } = intent.payload as { rootId: SessionId; generation?: number; detail: string };
        // The agent was resumed after this stop (a new generation): the old stop no longer concerns it.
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
   * Only the owner that gave the work, and only when the agent ended cleanly: it reported, or its own owner stopped it. Each resume
   * is a new delegation: new request, new ticket, new criteria, and the session's generation goes up by one.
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
      // Being able to read a result (attached, say) is not owning the agent that wrote it.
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
    // The checks below look at the latest result: an old ref must not get around a stop for the cap or the context threshold.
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

    // The session's MCP config was fixed at creation: the report mode follows the previous delegation.
    const ticket = previous.reportMode === "tool" ? newTicket() : null;
    const attached = this.evidence.attach(caller, input.files ?? [], operation, ticket !== null);
    const title = input.title ?? previous.title ?? "Follow-up";
    const intent = await this.intents.capture(caller, own);
    // No `await` from here on: checking capacity, holding the lane and recording the new task cannot be split by another delegation.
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
    // An agent with its own worktree can only resume while that folder exists: tropero removes it once the branch is merged or the
    // owner closed (D78). Checked here, after every wait: from here until the session reopens in the ledger there is no wait, so
    // removal cannot slip in.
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

  async inspect(callerId: SessionId, handle: string): Promise<string> {
    const operation = "orchestrator.inspect";
    const caller = this.requireCaller(callerId, operation);
    const target = this.resolveAgent(caller, handle, operation, { closed: true });
    const request = this.ledger.latestRequestFor(target.id);
    const lines = [`${handle} (${target.definition ?? "agent"} on ${target.provider})`, `Task: "${request?.title ?? ""}"`];
    // Judge by the latest request: a resumed agent still has the results of earlier ones.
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

  attachSession(input: AttachInput): AttachReply {
    return this.attachments.attach(input);
  }

  toolsFor(caller: SessionId): ToolDefinition[] {
    const who = this.identify(caller);
    return who ? this.toolsOf(who, this.views.openAgents(caller).length > 0) : [];
  }

  async call(caller: SessionId, name: string, args: unknown): Promise<ToolResult> {
    let session: SessionRow | null = null;
    try {
      session = await this.awaitSession(caller);
      // A seat the user stopped (D102): no tool runs, not even a read-only one, until the user lets it run again.
      const halted = this.halts.refusal(session, `tool.${name}`);
      if (halted) throw halted;
      // A session's tool list is frozen when it connects (D59): a seat calling `message_supervisor` just after its supervisor retired
      // must hear the real reason, not "no such tool". Only for roles with that cell in the table: the Chief never has a supervisor.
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
      // The same refused call over and over is the most common kind of loop.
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
          // The user delegated from the command line: the goal they typed is the user's words and goes with the assignment like any other
          // (D70).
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
   * The same call with the same result many times in a row: the agent keeps asking for something that will not change. Remind it in
   * the call's own result, and if it keeps going, tell its owner. A changed result (a child agent just finished, say) is not a
   * repeat.
   */
  private noteRepeat(session: SessionRow, name: string, args: unknown, result: ToolResult): ToolResult {
    // Ages (`45s`, `3m`) change on every call with nothing new: leave them out of the comparison.
    const signature = `${name}\n${JSON.stringify(args ?? null)}\n${result.text.replaceAll(/\b\d+[smh]\b/g, "~")}`;
    const seen = this.repeats.get(session.id);
    const count = seen?.signature === signature ? seen.count + 1 : 1;
    this.repeats.set(session.id, { signature, count });
    if (count < this.limits.repeatNoteAt) {
      // The run of repeats broke. Knowing nothing about the earlier run (`seen` is lost on restart) also closes it: the safe side.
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

  /**
   * One pump: record results of ended turns, confirm and resend messages, deliver waiting messages to owners, clean up finished
   * sessions. `full: false` only looks at sessions that just had events. Calls never overlap.
   */
  pump(options: { full?: boolean } = {}): Promise<void> {
    if (options.full ?? true) this.fullPending = true;
    return this.exclusive(() => this.runPump());
  }

  /** Its error reaches only the caller. */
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
      // Without a connection nothing more is known about the agents; reconnecting brings a full round.
      // Only the question ladder must still climb: the user needs telling even when the host is down. Approval deadlines do not wait for
      // the host either.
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
    // Seat stops the previous process left half done (D102). In the background: stopping their agents queues behind this pump itself.
    if (full) this.halts.recover();
    if (full) await this.guarded(() => this.budgets.hold());
    // The day may have changed: the door reopens and refused seats are told (D107).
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
    // An event round only checks the outboxes of sessions with events; the periodic sweep checks all. Otherwise every event of a busy
    // agent would trigger a transcript read for every recipient.
    if (full) await this.guarded(async () => this.afterFlush(await this.outbox.flush()));
    else for (const id of targets) await this.guarded(async () => this.afterFlush(await this.outbox.flush(id)));
    if (full) await this.guarded(async () => this.followUpQuestions(true));
    if (full) await this.guarded(() => this.work.advance());
    // Reports on assigned work belong to the project (D76): they go to the project's open Manager, and wait while the project has
    // none.
    const reported = new Set(this.ledger.work.projectsWithUndeliveredReports());
    const managers = reported.size > 0 ? this.ledger.openSeats().filter((seat) => seat.role === "manager" && seat.project !== null && reported.has(seat.project)) : [];
    const owners = new Set([...this.ledger.ownersWithUndeliveredNotices(), ...this.ledger.ownersWithUndeliveredResults(), ...this.ledger.ownersWithUndeliveredMail(), ...managers.map((seat) => seat.id)]);
    for (const ownerId of owners) await this.guarded(() => this.dispatch(ownerId));
    // Clean up last: messages to closed owners already failed in the delivery step above.
    await this.guarded(() => this.cleanup());
    if (full) await this.guarded(() => this.housekeep());

    const elapsed = Date.now() - started;
    this.counters.pumps++;
    this.counters.lastPumpMs = elapsed;
    this.counters.maxPumpMs = Math.max(this.counters.maxPumpMs, elapsed);
  }

  /**
   * `settle` concludes nothing while a message is on its way to the agent. When that message was just confirmed or just failed,
   * settle the agent now: a dead agent has no other event to call `settle`, and its result would wait for the periodic sweep.
   */
  private afterFlush(report: FlushReport): void {
    for (const id of [...report.confirmed, ...report.failed.map((failure) => failure.id)]) {
      const recipient = this.ledger.getMessage(id)?.recipientId;
      if (recipient && this.ledger.openRequestOf(recipient)) this.touch(recipient);
    }
    for (const failure of report.failed) this.afterFailure(failure.id);
    // A seat that does not read messages after enough sends (D62, D67): the message stays with the same id, the user is advised to
    // renew, and everything for that seat waits until it finishes a turn or is renewed.
    for (const id of report.stalled) {
      const recipient = this.ledger.getMessage(id)?.recipientId;
      if (recipient) this.roots.advise(recipient, "undeliverable");
    }
  }

  /**
   * Why a recipient's messages must stay put now, or `null` (D55, D62). The outbox asks before every send and every receipt check;
   * `dispatch` asks before building a new batch (`message` is `null`).
   */
  private heldWhy(recipient: SessionRow, message: { kind: string } | null = null): string | null {
    // A seat the user stopped, or an agent of such a seat (D102): everything for it waits until the user lets it run again.
    if (this.halts.haltOf(recipient)) return "the user halted the recipient";
    // A seat that runs again first reads that it was stopped: that message goes before everything waiting for it, even what was there
    // before the stop.
    if (message?.kind !== HALT_NOTICE_KIND && this.ledger.unconfirmedMessages(recipient.id).some((waiting) => waiting.kind === HALT_NOTICE_KIND)) return "the recipient reads first that it was halted";
    // A message sent now would reach the host session about to be stopped.
    if (this.renewing.has(recipient.id)) return "recipient is moving to a new host session";
    if (this.roots.awaitsMending(recipient)) return "the turn of the recipient was cut short and has not been looked at yet";
    if (recipient.renewReason === "undeliverable") return "recipient is not taking tropero's updates";
    return null;
  }

  /**
   * A queued message failed while its seat is open: the host refused it for good (a message only at the cap stays put, see
   * `afterFlush`). What it carried is back to "not delivered"; the user is advised to renew, and everything for the seat waits until
   * it finishes a turn or is renewed, so the same batch is not rebuilt and refused again every round. Agents differ: `settle` ends
   * their task with reason `undeliverable`.
   */
  private afterFailure(id: MessageId): void {
    const message = this.ledger.getMessage(id);
    const recipient = message && message.behavior === "queue" ? this.ledger.getSession(message.recipientId) : null;
    if (recipient && recipient.closedAt === null && isSeat(recipient.role)) this.roots.advise(recipient.id, "undeliverable");
  }

  remoteLinks(): RemoteLinks {
    return this.remote.links();
  }

  carryRemote(): Promise<void> {
    return this.remote.scan();
  }

  stats(): Record<string, number> {
    // Behaviour counters live in the ledger, per tree: they do not reset when tropero restarts.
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

  private async housekeep(): Promise<void> {
    for (const id of this.hints.keys()) if (!this.ledger.openRequestOf(id)) this.hints.delete(id);
    for (const id of this.lastStatus.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.lastStatus.delete(id);
    // These two maps only mean something for working agents; the repeat map is also used by root sessions, so it stays until the
    // session closes.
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
      // A backlog remains (first run on an old ledger): continue in a minute instead of waiting the full hour.
      if (expired.more) this.lastPrunedAt = now - 59 * 60_000;
      await this.work.pruneLogs(expireAfterMs);
    }
    // The placeholder row of a hand-opened session is not something the user asked to keep: it is pruned even when work bodies are
    // kept forever (`expireAfterMs` is 0).
    this.counters.pruned += this.attachments.prune(now - (expireAfterMs > 0 ? expireAfterMs : DEFAULT_EXPIRE_AFTER_MS));
    this.ledger.maintain();
  }

  private forgetHealth(id: SessionId): void {
    this.watch.delete(id);
    this.compacted.delete(id);
  }

  /** Losing the connection is normal: the step runs again next round. */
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
      // A root session has no task for the pump to meter: if the provider only reports session totals, meter right here.
      if (row.role !== "agent") this.meter(row, event.session, null);
      // The host reports session updates constantly while an agent runs; only a status change is worth a look.
      if (this.lastStatus.get(row.id) === event.session.status) return;
      this.lastStatus.set(row.id, event.session.status);
    } else {
      const request = this.ledger.openRequestOf(row.id);
      const usage = event.usage;
      if (request) this.hints.set(row.id, { outcome: event.outcome, turnId: event.turnId, contextTokens: usage?.contextWindowUsedTokens ?? null });
      // Record it now: the host does not keep this figure and does not replay missed events.
      // Every turn counts toward the session and the tree, root turns included; with an open task, toward that task too.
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
        // A root session once reported failing or gone has finished a turn: it is alive again.
        const revived = event.outcome.kind === "completed" && row.renewReason !== null && row.renewReason !== "large" && this.ledger.adviseRenew(row.id, null);
        // Messages held at the cap are looked at again (D67): if the turn just finished read them they get a receipt, otherwise they are
        // sent on.
        if (revived) this.ledger.regrantDeliveries(row.id);
        if (usage?.contextWindowUsedTokens !== undefined) this.roots.adviseRenew(revived ? { ...row, renewReason: null } : row, usage.contextWindowUsedTokens);
      }
    }
    this.touch(row.id);
  }

  /**
   * A working agent's context dropped by more than half between two readings: it was just compacted, and the brief may have gone
   * with it.
   */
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
   * What must be repeated with the brief after compaction. Messages of the task before the latest retask or resume do not count.
   */
  private inputsSince(request: RequestRow): string[] {
    const inputs = this.inputsOf(request).filter((message) => message.state !== "failed");
    const from = inputs.findLastIndex((message) => message.kind === "interrupt" || message.kind === "resume") + 1;
    return inputs.slice(from).flatMap((message) => (message.kind === "steer" || message.kind === "answer" ? [inputCore(message.body) ?? ""] : [])).filter((core) => core !== "");
  }

  private inputsOf(request: RequestRow): OutboxRow[] {
    return this.ledger.messagesByRef(request.id).filter((message) => INPUT_KINDS.includes(message.kind));
  }

  /**
   * The evidence is the child session's transcript: find the latest turn with a tropero message for this request; that turn must
   * have run and ended. While the agent has children working, or their messages on the way, it is waiting: a turn ending then says
   * nothing.
   */
  private async settle(stale: RequestRow): Promise<void> {
    // Read again: the caller's copy may predate a report or a nudge just recorded.
    const request = this.ledger.getRequest(stale.id);
    if (!request || request.state !== "accepted") return;
    const target = this.ledger.getSession(request.targetId);
    if (!target) return;
    // The tree is stopped by the user (D102): the agent's just-cancelled turn is not an outcome; the stop closes its task itself.
    if (this.halts.haltOf(target)) return;
    const stored = this.hints.get(target.id);
    const inputs = this.inputsOf(request);
    // Messages carrying children's results open a new turn of this agent: they mark the task too.
    const updatesOf = () => this.ledger.messagesTo(target.id, UPDATES_KIND, request.taskAt);
    const question = this.ledger.openQuestion(target.id);
    const report = request.reportMode === "tool" ? request.report : null;
    // A fingerprint of what the owner, the agent and its children can change while this function waits on the host.
    const stampOf = () =>
      [
        this.inputsOf(request).map((message) => `${message.id}:${message.state}`).join(","),
        updatesOf().map((message) => `${message.id}:${message.state}`).join(","),
        this.ledger.openQuestion(target.id)?.id ?? "",
        this.ledger.getRequest(request.id)?.report?.at ?? "",
        this.views.openAgents(target.id).length,
      ].join("|");
    const stamp = stampOf();
    const accept = (status: AgentOutcome, body: string, claims: Claims | null) => {
      // A new message for the agent, or it just asked or reported: the conclusion just drawn is stale, look again next round.
      if (stampOf() !== stamp) return this.touch(target.id);
      this.ledger.recordResult({ requestId: request.id, status, body, claims, contextTokens: this.contextOf(target.id, live) });
      this.hints.delete(target.id);
    };
    /**
     * The task ended without the agent reporting: the system records the result, and the agents it delegated are stopped with it.
     */
    const fail = async (reason: EndReason, body: string, detail: string, status: "failed" | "canceled" = "failed") => {
      if (stampOf() !== stamp) return this.touch(target.id);
      // With children not yet stopped the task stays open: the next sweep tries again, so no orphan agents are left.
      if ((await this.stopOrphans(target, "ended without a report")).left.length > 0) return;
      this.endBySystem(request, body, { status, reason, detail, inline: false }, null, this.contextOf(target.id, live));
      this.hints.delete(target.id);
    };
    /**
     * The turn is surely no longer running. An agent that must report gets its report as the result, however the turn ended; with no
     * report and a normal end it is nudged; the last message is never taken as the result.
     */
    const conclude = (how: "completed" | { reason: EndReason; detail: string; status?: "canceled" }, body: string) => {
      if (report) return accept(report.status, report.body, { criteria: report.criteria, gaps: report.gaps });
      if (how !== "completed") return fail(how.reason, body, how.detail, how.status ?? "failed");
      if (request.reportMode !== "tool") return accept("completed", body, null);
      if (stampOf() !== stamp) return this.touch(target.id);
      // Over a cap, do not nudge the agent into another turn.
      return over ? stopOver(over) : this.nudge(request, target, body, fail);
    };
    const failedTurn = (error: string) => ({ reason: classifyFailure(error), detail: error });
    let live: HostSession | null = null;
    /** If the agent reported or asked while this waited on the host, do not stop it for the cap: look again next round. */
    const stopOver = (use: BudgetUse) => (stampOf() !== stamp ? this.touch(target.id) : this.stopForBudget(target, use));
    let over: BudgetUse | null = null;

    live = await this.host.getSession(target.hostSessionId);
    if (!live) return conclude({ reason: "session_missing", detail: "The agent's session no longer exists on the host." }, "");
    this.meter(target, live, request.id);
    // Time waiting for the owner's answer does not count toward the task's time.
    this.ledger.addActive(request.id, this.limits.activeStepMaxMs, question === null);
    // An agent that reported is ending: nothing left to warn about or block.
    const budget = report ? [] : this.budgetOf(this.ledger.getRequest(request.id) ?? request);

    // B5: guidance is advice, so the task does not fail with it, but the owner must know it did not arrive.
    for (const lost of inputs.filter((message) => message.kind === "steer" && message.state === "failed")) {
      this.alert(target, request, "guidance_lost", `Your guidance to ${target.handle ?? target.id} did not reach it (${lost.lastError ?? "unknown error"}). It is still working on its task without that guidance. If it still applies, send it again with steer_agent.`, {
        ref: `steer:${lost.id}`,
      });
    }

    if (inputs.some((message) => message.state === "pending" || message.state === "sent")) {
      // A message is on its way to the agent: the turn that just ended (if any) is not the one that decides the result.
      this.hints.delete(target.id);
      return;
    }
    const lastInput = inputs.findLast((message) => !ADVISORY_KINDS.includes(message.kind));
    if (lastInput?.state === "failed") {
      const what = { answer: "its owner's answer", interrupt: "its replacement task", resume: "its follow-up task", nudge: "the reminder to report" }[lastInput.kind] ?? "a message";
      return conclude({ reason: "undeliverable", detail: `tropero could not deliver ${what} to the agent: ${lastInput.lastError ?? "unknown error"}.` }, "");
    }
    // Messages carrying children's results cannot reach this agent: it cannot continue its own work (D62).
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
    // Hard caps (D28) only stop work still spending: an agent running, waiting for children, or about to be nudged into running. A
    // turn that ended with a report or a final answer keeps its result, even if it just went over.
    over = budget.find((use) => use.ratio >= 1) ?? null;
    if (!over) this.warnBudget(target, request, budget);
    if (this.views.openAgents(target.id).length > 0 || this.updatesInFlight(target.id)) {
      // Waiting for children (D26). Apart from caps, only a session that failed for good ends the task here.
      this.hints.delete(target.id);
      if (live.status === "error") return conclude(failedTurn(live.lastError ?? "The agent's session ended in an error while its own agents were working."), "");
      return over ? stopOver(over) : undefined;
    }
    // The turn-end event is more reliable than the status, which may not have changed yet.
    if (isRunning(live.status) && !stored) return over ? stopOver(over) : undefined;

    const delivered = [...inputs, ...updatesOf()].filter((message) => message.state === "confirmed").sort((a, b) => a.createdAt - b.createdAt);
    const markers = [requestMarker(request.id), ...delivered.map((message) => messageMarker(message.id))];
    const carriesTask = (entry: TranscriptEntry) => entry.role === "user" && markers.some((marker) => entry.text.includes(marker));
    let turn = await this.host.readLastTurn(target.hostSessionId);
    if (!turn.some(carriesTask)) {
      // The last turn is not this request's (someone messaged the agent more, say): search wider.
      const all = await this.host.readTranscript(target.hostSessionId, { limit: this.transcriptLimit });
      const last = all.findLastIndex(carriesTask);
      const turnId = all[last]?.turnId ?? null;
      turn = last === -1 ? [] : turnId === null ? all.slice(last) : all.filter((entry) => entry.turnId === turnId);
    }
    const at = turn.findLastIndex(carriesTask);
    const origin = turn[at];
    // A tropero message in the middle of a turn (guidance) is not the boundary of the final answer.
    const output = finalMessage(turn.slice(turn.findIndex(carriesTask) + 1).filter((entry) => !carriesTask(entry)));
    const dead = live.status === "error" || live.status === "closed";

    // An event of another turn (one just cancelled by an interrupt, say) says nothing about this turn.
    let hint = stored?.outcome;
    if (stored && origin && stored.turnId !== null && origin.turnId !== null && stored.turnId !== origin.turnId) {
      hint = undefined;
      this.hints.delete(target.id);
    }
    if (isRunning(live.status) && !hint) return over ? stopOver(over) : undefined;

    if (!origin || !wasProcessed(turn, at)) {
      // The task never got into a turn, or the turn was killed before the agent did anything.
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
      // The host restarted and nothing shows whether this turn ended or was killed: do not guess. (If the agent already called
      // `report_result`, `conclude` uses that report: it is in the ledger and survives the host.)
      const detail = "The host restarted before tropero saw this agent finish, so its work may be incomplete. Its last message, if any, is included.";
      return conclude(live.lastError ? failedTurn(live.lastError) : { reason: "turn_lost", detail }, output);
    }
    if (live.status === "error") return conclude(live.lastError ? failedTurn(live.lastError) : { reason: "session_error", detail: "The agent's session ended in an error." }, output);
    return conclude("completed", output);
  }

  /**
   * At most `maxReportNudges` nudges; after that the task fails with the agent's last message. A turn ending is never "done" on its
   * own.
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

  /**
   * Adds tokens for a provider that only reports session totals (Pi): the difference between the host's new total and the recorded
   * mark. A total below the mark means the host reopened the session and counted from zero.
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

  /** Time is the accumulated active time (`addActive`). */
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
   * From the event of the turn just ended, else from the host status just read, else from the last health check. The resume
   * threshold (D29) rests on this figure.
   */
  private contextOf(id: SessionId, live?: HostSession | null): number | null {
    return this.hints.get(id)?.contextTokens ?? live?.usage?.contextWindowUsedTokens ?? this.watch.get(id)?.contextTokens ?? null;
  }

  /** The owner gets a `failed` result naming which cap. */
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
   * `open`: an alert stays open while it is still true, and climbs the reminder ladder like a question. `ref`: a dedup key for
   * alerts reported only once.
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
   * Every `healthEveryMs`: the owner of an agent running with no new step for longer than `stalledAfterMs` is alerted. tropero never
   * stops or restarts an agent here.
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
        // Only an agent running a turn can "stall": `settle` takes care of idle ones (nudge, or wait for children or the owner).
        if (!isRunning(live.status)) {
          this.watch.set(target.id, { mark: null, since: now, contextTokens });
          this.ledger.closeAlerts(target.id, "stalled");
          // An agent whose turn ended is not calling anything any more.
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
   * An agent on the host whose parent label is a tropero agent, but which tropero did not create, was opened by that agent with a
   * host command. tropero neither tracks nor stops it; the parent agent's owner is told. Not when the parent is done: the host stops
   * the stray agent along with the parent's session.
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

  /** Verbatim from the ledger. An idle agent gets it on its next turn. */
  private async reanchor(id: SessionId): Promise<void> {
    const request = this.ledger.openRequestOf(id);
    const target = this.ledger.getSession(id);
    if (!request || !target || request.reportMode !== "tool" || !request.ticket) return void this.compacted.delete(id);
    // An agent that reported is ending; a repeat already on its way is enough.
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
   * The ladder for what is still open with nobody handling it: agents' questions and alerts still true. The timers live here, not in
   * agents. 1. Remind the owner: the item is delivered again, opening a new owner turn, every `questionRemindAfterMs`. 2. Escalate:
   * every `questionEscalateAfterMs`, tell the owner's next superior. The superior pushes the owner, it does not do the work. 3. Past
   * the last superior the item goes to the user's queue; from then the shared calling rhythm reminds (`HumanCalls`).
   * `questionEscalateAfterMs = 0` skips step 2, not step 3: no setting leaves a question silent forever. No step cancels a question
   * or stops an agent.
   */
  private followUpQuestions(connected: boolean): void {
    const now = this.clock.now();
    for (const item of this.ledger.openLadder()) {
      const owner = this.ledger.getSession(item.ownerId);
      // The owner is closed: `settle` cancels this task next round.
      if (!owner || owner.closedAt !== null) continue;

      const gap = this.limits.questionRemindAfterMs[item.reminders];
      const delivered = item.messageId !== null && this.ledger.getMessage(item.messageId)?.state === "confirmed";
      // Only remind about items the owner really received; one still on its way has nothing to remind about.
      // Without the host the reminder cannot reach the owner: hold it, do not spend a reminder on nothing.
      if (connected && gap !== undefined && delivered && now - (item.remindedAt ?? item.createdAt) >= gap && this.ledger.remindQuestion(item.id)) {
        this.counters.reminders++;
      }

      const step = this.limits.questionEscalateAfterMs;
      if (item.humanAt !== null) continue;
      if (step <= 0) {
        // Asks no superior: the item belongs to the user once reminders run out, after one more gap as long as the last reminder's.
        // Counted by time, not by reminders sent: reminders that never reached the owner do not hold the item back forever.
        const waits = this.limits.questionRemindAfterMs;
        if (now - item.createdAt < waits.reduce((sum, wait) => sum + wait, 0) + (waits.at(-1) ?? 0)) continue;
        this.counters.escalations++;
        this.ledger.escalateQuestion(item.id, true);
        continue;
      }
      // Counted from the previous escalation, not from opening: after a stretch with tropero off, each level still gets a full span to
      // act.
      if (now - (item.escalatedAt ?? item.createdAt) < step) continue;
      // Step n goes to the n-th ancestor above the agent's owner.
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
    // Items just reaching the user are called now; older ones are reminded when due.
    this.calls.sweep();
  }

  /** If the recipient is running, wait for its turn to end; each owner has at most one such message unconfirmed at a time. */
  private async dispatch(ownerId: SessionId): Promise<void> {
    const notices = this.ledger.undeliveredNotices(ownerId).slice(0, this.limits.batchMaxResults);
    // A candidate group's results do not go one by one (D91): held while the group has no verdict, sent as one table once it has.
    const pending = this.ledger.undeliveredResults(ownerId);
    const sorted = this.work.contests.sort(pending);
    const results = sorted.plain.slice(0, this.limits.batchMaxResults);
    const contests = sorted.judged;
    const compared = contests.flatMap((group) => group.results);
    // Results still held: their group may have just completed, so judge it now instead of waiting for the sweep.
    if (pending.length > sorted.plain.length + compared.length) this.work.contests.advance(this.clock.now());
    const mail = this.ledger.undeliveredMail(ownerId).slice(0, this.limits.batchMaxResults);
    const owner = this.ledger.getSession(ownerId);
    const reports = owner && owner.closedAt === null && owner.role === "manager" && owner.project !== null ? this.work.pendingReports(owner.project, this.limits.batchMaxResults) : [];
    if (notices.length === 0 && results.length === 0 && compared.length === 0 && mail.length === 0 && reports.length === 0) return;
    if ((owner && this.heldWhy(owner) !== null) || this.ledger.unconfirmedMessages(ownerId).some((message) => message.kind === UPDATES_KIND)) return;

    if (owner && owner.closedAt === null) {
      const live = await this.host.getSession(owner.hostSessionId);
      // A seat's session is gone from the host: notes, results and mail stay in the ledger for the session that replaces it, and the
      // user is told at once.
      if (!live && isSeat(owner.role)) return this.roots.advise(owner.id, "gone");
      if (live && isRunning(live.status)) return;
      const newest = Math.max(...[...notices, ...results, ...compared, ...mail, ...reports].map((item) => item.createdAt));
      const wait = newest + this.coalesceMs - this.clock.now();
      if (wait > 0) return this.schedule(wait);
    }

    // Read Git and transcripts before building the message: from the next line until the message is written there is no wait. Results
    // of agents with their own worktree are measured on their branch here (D90), then read back from the ledger with the figures.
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
        // A supervising seat has no agents of its own: nothing to tell in the status line.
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
    // The message and attaching items to it are one transaction: no item goes in two messages.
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

  private async cleanup(): Promise<void> {
    for (const row of this.ledger.sessionsReadyForCleanup()) {
      // One session at a time: a host session that refuses to stop must not block cleaning up the rest.
      await this.guarded(async () => {
        // A provider that only reports session totals reports late, after the last turn: read it one last time before the session
        // disappears.
        const last = this.ledger.latestRequestFor(row.id);
        const live = last && this.host.capabilities(row.provider).usage === "session" ? await this.host.getSession(row.hostSessionId) : null;
        if (last && live) this.meter(row, live, last.id);
        // Set `idle` first, so the watcher does not read stopping the session as a lost turn.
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

  private async launch(id: SessionId, spec: Parameters<typeof createTrackedSession>[1], meta: Parameters<typeof createTrackedSession>[2]): Promise<SessionRow> {
    // Hold the place before the first `await`. A delegated agent already holds its place (with its lane) in `delegate`; a root session
    // holds it here.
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

  /** Every role has them: agents and Leads have work tools, every seat has mail tools. */
  private hasTools(provider: string): boolean {
    return Boolean(this.options.mcpUrl) && this.host.capabilities(provider).mcpServers;
  }

  private async withDefaults<Spec extends Parameters<typeof createTrackedSession>[1]>(spec: Spec, token: string | null): Promise<Spec> {
    const defaults = (await this.options.sessionDefaults?.(spec.provider)) ?? null;
    // A token means the session has tools (`hasTools`): a room that reads the token from the environment gets it here (D109).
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
    // A hand-opened session that has not called a tool yet (D122): it sees the tool set of the Lead it will become.
    const pending = this.attachments.pending(caller);
    return pending ? { role: "lead", cwd: pending.cwd, project: projectOf(pending.cwd), definition: null, depth: 0, managed: false } : null;
  }

  private identityOf(row: SessionRow): Identity {
    return { role: row.role, cwd: row.cwd, project: row.project, definition: row.definition, depth: this.depthOf(row.id), managed: row.kind === "managed" };
  }

  /** Closed relations still count: a session's owner never changes. */
  private ancestors(id: SessionId): SessionId[] {
    const chain: SessionId[] = [];
    for (let at = this.starting.get(id)?.ownerId ?? this.ledger.everOwnerOf(id); at; at = this.ledger.everOwnerOf(at)) chain.push(at);
    return chain;
  }

  private rootOf(id: SessionId): SessionId {
    return this.ancestors(id).at(-1) ?? id;
  }

  /** Not stored anywhere, so changing `maxAgentDepth` takes effect on the next delegation. */
  private depthOf(id: SessionId): number {
    return this.ancestors(id).length;
  }

  /** An agent may call a tool before its session row reaches the ledger: wait a moment. */
  private async awaitSession(caller: SessionId): Promise<SessionRow> {
    for (let attempt = 0; attempt < 200 && this.starting.has(caller) && !this.ledger.getSession(caller); attempt++) await sleep(50);
    // The first tool call of a hand-opened session: it becomes a Lead here (D122).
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
      // A question or note from an old turn must not attach to the new task.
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
   * If a retask, or a message carrying children's results, has no receipt yet, settle now: the agent may have received it in this
   * very turn before the background pump recorded it.
   */
  private async confirmArrivals(id: SessionId): Promise<void> {
    const request = this.ledger.openRequestOf(id);
    if (!request) return;
    const arriving = this.replacementInFlight(request) || this.ledger.unconfirmedMessages(id).some((message) => message.kind === UPDATES_KIND);
    if (arriving) await this.guarded(async () => void (await this.outbox.flush(id)));
  }

  private replacementInFlight(request: RequestRow): boolean {
    const latest = this.inputsOf(request).findLast((message) => message.kind === "interrupt" || message.kind === "resume");
    return latest !== undefined && (latest.state === "pending" || latest.state === "sent");
  }

  /** Questions and notes open an owner turn: they must be short. The long part belongs in the final report. */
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
   * Returns the task the session is working on; `null` for a root session, which works on nobody's brief. An agent only delegates
   * while working on its own task: a child agent always belongs to an open task.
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
   * The caller is still open and its tree not halted (D102), read again from the ledger. The tool-call check asked once; ask again after every wait that precedes opening something, and
   * inside the transaction that records a new seat: a stop only sees what is recorded.
   */
  private requireStanding(caller: SessionRow, operation: string): void {
    const halted = this.halts.refusal(this.requireCaller(caller.id, operation), operation);
    if (halted) throw halted;
  }

  /**
   * While the agent was being created, its delegator may have been stopped or retasked: then nobody waits for it, so it is not
   * recorded (and is stopped on the host) rather than left an orphan.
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
   * New agents attach under the delegator's host session. While that session is being replaced (D54), delegating must wait: an agent
   * created now could be stopped by the host along with the old session.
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
   * The three delegation caps (D25): an owner's concurrent agents, open agents in the whole tree, and delegations per task. Sessions
   * being created are not in the ledger but hold places: parallel calls cannot get past the caps.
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
      // A candidate group goes in whole or not at all: no room for one candidate is no room for the call.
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
   * (D27) A kind that does not edit files has no lane (`null`). A kind that edits files without `writes` holds the delegator's whole
   * lane (D92). The lane must sit inside the delegator's own lane and not overlap the lane of any other agent still working in the
   * same tree. `exceptId`: an agent being delegated again; its old lane does not count.
   */
  private claimLane(caller: SessionRow, own: RequestRow | null, definitionName: string | null, writes: string[] | null, exceptId: SessionId | null, operation: string, place: string | null): string[] | null {
    const definition = definitionName === null ? undefined : this.options.rosterFor(caller.cwd).definitions.get(definitionName);
    // A definition deleted since the agent was created: assume it edits files, the safe side.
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
    // Two sessions only step on each other's files when they share a working folder (`place`); an agent about to get its own worktree
    // (`null`) shares with nobody.
    // The delegator and its superiors do not count: the new agent's lane is what they give up.
    const above = new Set<SessionId>([caller.id, ...this.ancestors(caller.id)]);
    // The agent being re-laned and its subtree do not count: their lanes sit inside the lane being replaced.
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
   * Constraints of a brief (D42): every constraint of the delegator's own task, verbatim, then what the delegator writes. A
   * prohibition binds the whole subtree: delegating is not a way around it.
   */
  private limitsFor(caller: SessionRow, own: RequestRow | null, written: string[]): string[] {
    return [...new Set([...this.boundsOf(caller, own).constraints, ...written])];
  }

  /**
   * From its current task, or from its assignment if it is a Lead given work by a Manager (D92). `writes` is `null` when it may not
   * edit files. Other root sessions, and tasks recorded before lanes existed, hold the whole folder.
   */
  private boundsOf(caller: SessionRow, own: RequestRow | null): { constraints: string[]; writes: string[] | null } {
    if (own) return own.brief ? { constraints: own.brief.constraints, writes: own.brief.writes } : { constraints: [], writes: [WHOLE_DIRECTORY] };
    const assignment = this.work.assignmentOf(caller);
    return { constraints: assignment?.brief.constraints ?? [], writes: assignment?.brief.writes ?? [WHOLE_DIRECTORY] };
  }

  auditOf(subject: string): AuditReport {
    return this.audit.of(subject);
  }

  intentOf(handle: string): Promise<IntentView | null> {
    return this.intents.ofTree(handle);
  }

  /**
   * Words typed at the command line go into the tree's record (B16): agents delegated afterwards see them along with the user's
   * messages to the root session. `via` says what they were typed for, e.g. `an answer to a question from scout-1`.
   */
  private async noteTyped(sessionId: SessionId, text: string, via: string): Promise<void> {
    const root = this.ledger.getSession(this.rootOf(sessionId));
    if (root && root.closedAt === null && text.trim() !== "") await this.intents.capture(root, null, { text: text.trim(), via });
  }

  /** Example: `Used so far: 12 of 50 turns; 340k of 2.0M tokens; 14m of 8h. Another 1.2M tokens were read from cache.` */
  private describeUsage(request: RequestRow, target: SessionRow): string {
    const metered = this.host.capabilities(target.provider).usage !== "none";
    const uses = this.budgetOf(request).filter((use) => metered || use.what !== "tokens");
    const cache = request.cacheTokens > 0 ? ` Another ${formatTokens(request.cacheTokens)} tokens were read from cache.` : "";
    return `Used so far: ${uses.length > 0 ? uses.map((use) => use.text).join("; ") : `${request.turns} turns`}.${metered ? cache : " Tokens are not metered for this provider."}`;
  }

  private subtree(rootId: SessionId): SessionId[] {
    return [...this.ledger.childrenOf(rootId).flatMap((child) => this.subtree(child)), rootId];
  }

  /**
   * (D25) Lead: every enabled definition. Agent: the names in its own definition's `agents`. A session at maximum depth delegates to
   * nobody.
   */
  private delegableFor(identity: Identity): AgentDefinition[] {
    if (identity.depth >= this.limits.maxAgentDepth) return [];
    const definitions = this.options.rosterFor(identity.cwd).definitions;
    const enabled = (definition: AgentDefinition | undefined): definition is AgentDefinition => definition?.enabled === true;
    if (identity.role === "lead") return [...definitions.values()].filter(enabled);
    if (identity.role !== "agent" || identity.definition === null) return [];
    return (definitions.get(identity.definition)?.agents ?? []).map((name) => definitions.get(name)).filter(enabled);
  }

  /** A broken definition file counts as none: the tool is not listed for the agent either. */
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
   * (D106) `owns`: the session still has agents of its own; such an agent that may no longer delegate (definition or depth cap just
   * changed) must still be able to reply to, inspect and stop them.
   */
  private toolsOf(identity: Identity, owns = false): ToolDefinition[] {
    // Read once for the whole list: the table asks `delegates`, and `delegate_agent`'s description needs exactly those agent kinds.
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
        // A broken definition file: the Lead still sees the tool, so a call returns that file's own error.
        listed = `(agent definitions failed to load: ${error instanceof Error ? error.message : String(error)})`;
      }
      return delegateTool(listed, this.limits.maxActiveAgents, this.modelChoices, this.work.isolation.offered(identity.cwd), identity.role === "lead" ? this.work.contests.max : 1);
    };
    return toolNames(identity.role, holds).map(define);
  }

}

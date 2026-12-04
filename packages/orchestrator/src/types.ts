import type { Clock } from "@tropero/core";
import type { Roster } from "@tropero/definitions";
import type { HostAdapter } from "@tropero/host";
import type { LeadMode, Ledger, NoticeKind, NoticeState, OutboxState, ResultStatus, SeatRole, SessionRole, TreeCounter } from "@tropero/ledger";
import type { Outbox } from "@tropero/runtime";
import type { CriterionView } from "./messages.ts";

export const LEAD_MODES: readonly LeadMode[] = ["flexible", "orchestrate"];

/**
 * Why the system recorded a result itself. A closed set: owners rely on it to decide whether to delegate again. `quota`, `auth`:
 * the provider refused; delegating to the same provider fails the same way. `budget_exceeded`: tropero stopped the agent at a hard
 * task cap. `tree_budget_exceeded`: the whole tree hit its token cap; the agent did nothing wrong and can resume once the user
 * raises the cap. `owner_ended`: stopped because its owner ended without reporting. `stopped`: stopped by its own owner with
 * `stop_agent`. `turn_canceled`: the turn was cancelled on the host itself (e.g. the user pressed stop in the host's UI), not
 * through tropero.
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

/** Example: `"API Error: 429 rate_limit_error"` → `quota`; `"Invalid API key · Please run /login"` → `auth`. */
export function classifyFailure(error: string): "quota" | "auth" | "turn_failed" {
  if (/\b429\b|rate.?limit|quota|usage limit|credit balance|overloaded|insufficient.{0,20}(balance|credit)/i.test(error)) return "quota";
  if (/\b401\b|\b403\b|unauthori[sz]ed|authenticat|not logged in|invalid api key|\/login|oauth/i.test(error)) return "auth";
  return "turn_failed";
}
/** Claude sees the tools as `mcp__tropero__delegate_agent`. */
export const MCP_SERVER_NAME = "tropero";

/** Every limit, its unit and its default: docs/configuration.md. */
export interface OrchestratorLimits {
  maxActiveAgents: number;
  maxOpenAssignments: number;
  submitMaxReturns: number;
  idleReportSeconds: number;
  resultMaxChars: number;
  batchMaxResults: number;
  maxQuestionsPerTask: number;
  maxNotesPerTask: number;
  noticeMaxChars: number;
  entryMaxChars: number;
  transcriptMaxChars: number;
  maxReportNudges: number;
  questionRemindAfterMs: number[];
  questionEscalateAfterMs: number;
  humanRepeatMs: number;
  maxAttachments: number;
  attachmentMaxBytes: number;
  attachmentInlineChars: number;
  largeContextTokens: number;
  maxAgentDepth: number;
  maxTreeAgents: number;
  maxDelegationsPerTask: number;
  maxResumes: number;
  intentMaxChars: number;
  intentStoreChars: number;
  evidenceMaxChars: number;
  taskMaxTurns: number;
  taskMaxTokens: number;
  taskMaxWallMs: number;
  budgetWarnRatio: number;
  treeMaxTokens: number;
  stalledAfterMs: number;
  repeatNoteAt: number;
  repeatAlertAt: number;
  retireContextTokens: number;
  compactionMinTokens: number;
  renewNoteWaitMs: number;
  deliveryMaxAttempts: number;
  mailMaxChars: number;
  mailMaxWaiting: number;
  mailPerHour: number;
  remoteMailNoticeHours: number;
  environmentTokensPerDay: number;
  askMaxOpen: number;
  approvalMaxOpen: number;
  approvalExpireHours: number;
  maxOpenSeats: number;
  activeStepMaxMs: number;
}

export interface DayBudgetView {
  day: string;
  limit: number | null;
  added: number;
  used: number;
  state: "open" | "warned" | "closed";
  reopensAt: number;
  exposure: number | null;
}

/** An action on a queue item without typing a command (D123). `confirm`: the text the user must type back to approve. */
export type InboxAct = { kind: "decide"; id: number; confirm: string | null } | { kind: "answer"; agent: string };

export interface InboxItem {
  kind: "question" | "alert" | "budget" | "renew" | "approval" | "ask" | "trigger";
  key: string;
  subject: string | null;
  session: string;
  tree: string;
  owner: string | null;
  title: string;
  what: string;
  text: string;
  done: string;
  next: string[];
  since: number;
  waitingMs: number;
  needsYou: boolean;
  act: InboxAct | null;
}

export interface RenewReport {
  handle: string;
  role: SeatRole;
  provider: string;
  cwd: string;
  mode: LeadMode;
  generation: number;
  hostSessionId: string;
  replaced: string;
  agents: number;
  note: boolean;
  noteMissing: string | null;
}

export interface CloseReport {
  handle: string;
  role: SeatRole;
  hostSessionId: string;
  stopError: string | null;
  undelivered: Array<{ ref: string; agent: string; title: string; status: string }>;
  mail: Array<{ from: string; sentMs: number; body: string }>;
  mailTold: string[];
  events: Array<{ trigger: string; type: string; author: string; title: string | null; url: string }>;
  staff: string[];
  staffNow: string | null;
  standing: string[];
  work?: WorkEnd;
}

/**
 * How far removing a worktree got (D72). `removed`: folder and branch removed; `keptRef` holds commits not in the target branch,
 * if any. `approval`: something would be lost (`losing`), so it waits for the user to decide item `approval`. `kept`: the user
 * refused, the worktree stays. `busy`: a session is still open in the folder; tropero retries. `failed`: Git failed; tropero
 * retries.
 */
export type Retirement =
  | { state: "removed"; keptRef: string | null }
  | { state: "approval"; approval: number; losing: string[] }
  | { state: "kept" }
  | { state: "busy"; sessions: string[] }
  | { state: "failed"; reason: string };

/** Where a decided submission is on its way into the target branch (D75). */
export type Landing =
  | { state: "integrated"; target: string; head: string; commit: string; merged: boolean; checkout: string | null }
  /** `user`: the project requires the user's approval. `checkout`: the target branch is checked out in a folder with changes. */
  | { state: "approval"; approval: number; why: "user" | "checkout"; target: string }
  /** The target branch moved since judging: the submission is checked again on the new target, and the decision stands. */
  | { state: "rechecking"; target: string }
  | { state: "returned"; reason: string }
  /**
   * The user stopped this work's Lead before the target branch was written (D102): the decision stands, and tropero carries on when
   * the Lead runs again.
   */
  | { state: "halted"; target: string }
  | { state: "failed"; reason: string };

export interface Submitted {
  handle: string;
  branch: string;
  target: string;
  head: string;
  lane: string[] | null;
  gates: string[] | null;
  replaced: boolean;
}

export interface Integration {
  handle: string;
  title: string;
  branch: string;
  landing: Landing;
}

export type Decision =
  | { kind: "remove_worktree"; id: number; approved: boolean; what: string; outcome: Retirement }
  | { kind: "integrate"; id: number; approved: boolean; what: string; work: { handle: string; branch: string }; landing: Landing }
  /**
   * Work a session asked for (D103). `running`: approved and still running; the outcome goes to the asking session, and `tropero
   * approve <n>` again prints it. `askedBy` is `null` for items tropero put for an outside event (D115): no session waits for the
   * outcome.
   */
  | { kind: "request"; request: string; id: number; approved: boolean; what: string; askedBy: string | null; state: "denied" | "done" | "failed" | "running"; outcome: string | null };

export interface HaltNode {
  handle: string;
  role: SeatRole;
  state: "halted" | "already_halted";
  turnKept: string | null;
  stopped: string[];
  running: string[];
}

export interface HaltReport {
  nodes: HaltNode[];
}

export interface ResumeReport {
  resumed: string[];
}

export interface WorkEnd {
  handle: string;
  title: string;
  branch: string;
  target: string | null;
  path: string;
  outcome: Retirement;
}

export interface WorkOptions {
  dir: string;
}

export interface TreeBudget {
  limit: number | null;
  added: number;
  used: number;
  state: "open" | "warned" | "stopped";
}

export interface OrchestratorOptions {
  host: HostAdapter;
  ledger: Ledger;
  outbox: Outbox;
  rosterFor: (cwd: string) => Roster;
  mcpUrl?: string | null;
  sessionDefaults?: (provider: string) => SessionDefaults | null | Promise<SessionDefaults | null>;
  onNeedsHuman?: (item: InboxItem) => void;
  retentionMs?: number;
  expireAfterMs?: number;
  clock?: Clock;
  limits?: Partial<OrchestratorLimits>;
  onUnsupported?: "fail" | "drop";
  work?: WorkOptions;
  /** Whether the user trusts the project (D80). If not, its `.tropero/project.json` is not read and none of its commands run. */
  trusted?: (project: string) => boolean;
  trust?: (project: string) => void;
  distrust?: (project: string) => void;
  home?: string;
  approveWaitMs?: number;
  lead?: { provider?: string | null; mode?: LeadMode };
  peers?: boolean;
  remote?: { enabled: boolean; name: string | null; everyMs?: number };
  /** Without it the receiver refuses every delivery. */
  triggers?: { sources(): TriggerSource[]; secretOf(name: string): string | null };
  attach?: { providers: readonly string[]; secret: string; onAdopted?: (seat: { handle: string; cwd: string; provider: string }) => void };
  modelChoices?: readonly string[];
  candidates?: number;
  sweepMs?: number;
  debounceMs?: number;
  coalesceMs?: number;
  neverStartedGraceMs?: number;
  transcriptLimit?: number;
  healthEveryMs?: number;
  onError?: (error: unknown) => void;
}

export interface SessionDefaults {
  env?: Record<string, string>;
  providerSettings?: Record<string, unknown>;
  mcpTokenEnv?: string;
}

export type AgentState = "working" | "waiting" | "blocked" | "settling" | "lost" | "unknown";

export interface AgentView {
  handle: string;
  definition: string | null;
  provider: string;
  title: string;
  state: AgentState;
  ageMs: number;
  question?: string;
  compared?: true;
}

export interface TreeNodeView {
  handle: string;
  role: SessionRole;
  definition: string | null;
  provider: string;
  depth: number;
  owner: string | null;
  state: string;
  title: string | null;
  ageMs: number | null;
  turns: number;
  tokens: number;
  cacheTokens: number;
  writes: string[] | null;
  question: string | null;
  alerts: string[];
  hostSessionId: string;
  definitionHash: string | null;
  toolTokens: number | null;
  /**
   * What the user can do with this session right now (D128). A seat: any of `renew`, `halt`, `resume`, `stop_agents`, `raise`, `close`.
   * An agent: `steer`, `stop`.
   */
  acts: string[];
}

export interface TreeView {
  root: string;
  role: SeatRole;
  project: string | null;
  supervisor: string | null;
  staff: string[];
  mode: LeadMode | null;
  generation: number;
  cwd: string;
  nodes: TreeNodeView[];
  total: { turns: number; tokens: number; cacheTokens: number };
  budget: TreeBudget;
  counters: Record<TreeCounter, number>;
}

export interface EnvironmentProject {
  key: string;
  name: string;
  root: string;
  kind: "git" | "folder" | "missing";
  trusted: boolean;
  seats: Array<{ handle: string; role: SeatRole; state: string; supervisor: string | null; agents: number; work: string | null }>;
  standing: string[];
}

export interface TriggerSource {
  name: string;
  repo: string;
  project: string;
  on: string[];
  say: string;
  from: string[];
  auto: boolean;
  perDay: number;
  tokensPerDay: number;
  provider: string;
}

export interface TriggerOverview {
  unknown: number;
  stopped: boolean;
  sources: Array<{
    source: TriggerSource;
    root: string;
    trusted: boolean;
    manager: string | null;
    today: { taken: number; asked: number; acted: number; held: number };
    tokensToday: number;
    answers: Record<string, number>;
  }>;
}

export interface RemoteLinks {
  enabled: boolean;
  name: string | null;
  machines: Array<{
    name: string;
    reach: "calls" | "called";
    heardMs: number | null;
    quiet: boolean;
    seats: number;
    waiting: number;
  }>;
}

export interface EnvironmentView {
  filter: string | null;
  projects: EnvironmentProject[];
  moreProjects: number;
  waiting: InboxItem[];
  moreWaiting: number;
  day: DayBudgetView;
  unread: string[];
}

export interface ProjectWorkView {
  project: string;
  work: Array<{
    lead: string;
    title: string;
    state: "preparing" | "open" | "ending";
    branch: string;
    target: string;
    path: string;
    ageMs: number;
    submission: { head: string; state: string; reason: string | null } | null;
    standing: string;
  }>;
  queue: string[];
}

/** Every timestamp in the trail is milliseconds since the epoch. */
export interface AuditSeat {
  handle: string;
  role: SeatRole;
  mode: LeadMode | null;
  provider: string;
  cwd: string;
  openedAt: number;
  closedAt: number | null;
  holders: Array<{ generation: number; hostSessionId: string; endedAt: number | null }>;
}

export interface AuditSaid {
  ref: string;
  to: string;
  recordedAt: number;
  expiredAt: number | null;
  dropped: number;
  messages: Array<{ text: string; via: string | null; to: string | null }>;
}

export interface AuditDelivery {
  how: "message" | "tool_call";
  state: OutboxState | "waiting" | "dropped";
  attempts: number;
  confirmedAt: number | null;
}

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

export interface AuditUse {
  agent: string;
  title: string;
  ref: string | null;
}

export interface AuditWork {
  from: string;
  title: string;
  givenAt: number;
  endedAt: number | null;
  expiredAt: number | null;
  goal: string;
  acceptance: string[];
  constraints: string[];
  lane: string[] | null;
  branch: string;
  target: string | null;
  said: string | null;
  submissions: Array<{ head: string; at: number; state: string; reason: string | null; decidedBy: string | null; integratedAs: string | null }>;
}

export interface AuditTask {
  agent: string;
  definition: string | null;
  model: string;
  owner: string;
  title: string;
  givenAt: number;
  endedAt: number | null;
  expiredAt: number | null;
  task: string;
  acceptance: string[];
  constraints: string[];
  lane: string[] | null;
  said: string | null;
  attachments: string[];
  turns: number;
  tokens: number;
  cacheTokens: number;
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
 * The audit trail of a task (D65). For a result or an agent: `chain` runs from the seat's delegation down to that task, `earlier`
 * holds the agent's earlier tasks. For a seat: `chain` is empty, `given` holds the work it assigned, `mail` its recent mail.
 */
export interface AuditReport {
  subject: string;
  seat: AuditSeat | null;
  said: AuditSaid | null;
  work: AuditWork | null;
  chain: AuditTask[];
  earlier: AuditLine[];
  given: AuditLine[];
  mail: Array<{ at: number; from: string; to: string; read: boolean; lost: boolean; far?: "queued" | "accepted" | "refused"; text: string }>;
  heard: Array<{ readAt: number; from: string; text: string; expiredAt: number | null }>;
}

export interface StopReport {
  stopped: string[];
  failed: Array<{ handle: string; reason: string }>;
  kept: string[];
  lastMessage: string;
  ref: string | null;
}

export interface Delegation {
  handle: string;
  definition: string;
  provider: string;
  thinking: string | null;
  unsupported: Array<{ field: string; reason: string }>;
  writes: string[] | null;
  place?: { branch: string; base: string; ownerDirty: number } | null;
}

/** Above three the chooser, not the generation, is the bottleneck (D79). */
export const MAX_CANDIDATES = 3;

export type DelegateInput = TermsInput & { agentType: string; title: string; task: string; files?: string[]; model?: string; thinking?: string; isolation?: "worktree" };

export interface CandidateDelegation {
  title: string;
  asked: number;
  started: Delegation[];
  failed: string[];
  base: string | null;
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

export interface TermsInput {
  acceptance: string[];
  constraints?: string[];
  writes?: string[] | null;
}

/** `whole`: every agent below ends with this same reason, instead of "stopped with its owner". */
export type SystemEnd = { status: "failed" | "canceled"; reason: EndReason; detail: string; inline: boolean; whole?: boolean };

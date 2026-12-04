import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { TroperoError, isTroperoError, type Clock, type RequestId, type SessionId, type ToolDefinition } from "@tropero/core";
import { addWorktree, blockers, canonicalPath, currentBranch, inspectRemoval, removeWorktree, repoFacts, resolveCommit, withPrefix, type RemovalFindings } from "@tropero/git";
import type { ApprovalRow, AssignmentRow, Claims, CriterionClaim, LeadMode, Ledger, SessionRow, WorkReportRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import { NO_DECLARATION, declarationAt, runCommand, type Declared, type ProjectDeclaration } from "@tropero/project";
import type { ApprovalHandler, Approvals, DecideInput } from "./approvals.ts";
import type { TreeBudgets } from "./budget.ts";
import type { Evidence } from "./evidence.ts";
import type { Intents, Said } from "./intent.ts";
import { Contests } from "./contests.ts";
import { GateLine } from "./gates.ts";
import { haltedAll } from "./halts.ts";
import { Isolation } from "./isolation.ts";
import { normalizeLane } from "./lanes.ts";
import { assignmentBrief, plural, quoteAgentText, quotePath, truncateMiddle, workStopMessage, type AssignmentView, type WorkReportView } from "./messages.ts";
import { WorkReports } from "./reports.ts";
import { INTEGRATE, Submissions } from "./submissions.ts";
import { delegateWorkTool } from "./tools.ts";
import type { CloseReport, Decision, InboxItem, Integration, OrchestratorLimits, ProjectWorkView, Retirement, StopReport, Submitted, WorkEnd, WorkOptions } from "./types.ts";

export const WORK_STOP_KIND = "work_stop";
export const REMOVE_WORKTREE = "remove_worktree";
export const NOT_STARTED = "not_started";

/**
 * Retry a worktree that could not be removed (a session still open, a Git error) after this long; one waiting for the user is
 * checked less often.
 */
const RETRY_MS = 60_000;
const RECHECK_MS = 10 * 60_000;
const LOSING_LINES = 40;
const SLUG_CHARS = 32;

const subjectOf = (worktree: WorktreeRow) => `worktree:${worktree.id}`;
const shortRef = (ref: string) => ref.replace(/^refs\/heads\//, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Example: `"Retry the login, twice!"` → `retry-the-login-twice`. Empty when the title has no ASCII letter or digit. */
const slug = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, SLUG_CHARS)
    .replace(/-+$/, "");

export interface WorkDeps {
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  intents: Intents;
  evidence: Evidence;
  budgets: TreeBudgets;
  /** `null`: the Manager tier is off. Existing assignments can still be viewed, ended and removed; no new one is given. */
  options: WorkOptions | null;
  wake(): void;
  touch(id: SessionId): void;
  approvals: Approvals;
  onError(error: unknown): void;
  checkLead(input: { provider: string; mode: LeadMode; cwd: string; project: string }): void;
  requireDay(caller: SessionRow, operation: string): void;
  trusted(project: string): boolean;
  leadFor(caller: SessionRow): { provider: string; mode: LeadMode };
  /** `onCommit` runs in the transaction that records the session; if it throws, the host session is stopped. */
  openLead(input: { handle: string; provider: string; mode: LeadMode; cwd: string; project: string; title: string; prompt: string; onCommit(row: SessionRow): void }): Promise<SessionRow>;
  closeLead(seat: SessionRow, by: SessionId | null, onClose: () => void): Promise<CloseReport>;
  agentsAtWork(seatId: SessionId): string[];
  stopAgents(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>>;
  claimProblems(callerId: SessionId, acceptance: string[], criteria: CriterionClaim[]): string[];
  candidates: number;
  rootOf(id: SessionId): SessionRow | null;
  alert(requestId: RequestId, body: string): void;
}

export interface Delegated {
  handle: string;
  title: string;
  branch: string;
  target: string;
  base: string;
  setup: boolean;
}

/**
 * Work a Manager gives to Leads: the assignment, its worktree, and worktree removal with its proof. Submitting and integrating an
 * assignment's branch live in `Submissions`; this class is the only way in. An assignment's life: `preparing` (worktree being
 * created, `setup` running) → `open` (Lead working) → `ending` (seat closed, worktree waiting for removal) → `ended`; or
 * `preparing` → `failed` when the worktree cannot be built. A Manager's right over an assignment is "same project" (D69), not
 * "gave it": a renewed Manager, or a new one opened later, can still end work its predecessor gave. Every step writes the ledger
 * before touching Git and can run again: wherever the process dies, `recover` and `advance` continue from there.
 */
export async function inWorktrees(dir: string, cwd: string): Promise<boolean> {
  const inside = path.relative(path.join(await canonicalPath(dir), "worktrees"), cwd);
  return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
}

export class Work {
  private readonly deps: WorkDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  private readonly clock: Clock;
  private readonly limits: OrchestratorLimits;
  private readonly options: WorkOptions | null;
  private readonly preparing = new Map<number, Promise<void>>();
  /** So the user's stop can cut that command (D102). */
  private readonly settingUp = new Map<number, { giver: SessionId; cut: AbortController }>();
  private readonly retries = new Map<number, { at: number; why: string }>();
  private readonly closing = new AbortController();
  /** The user's command, the Manager's tool and the sweep must not run Git on one folder at the same time. */
  private readonly settling = new Map<number, Promise<Retirement>>();
  private readonly sweeping = new Map<number, Promise<void>>();
  /**
   * Removals in one repo run one after another: checking an agent's worktree reads its owner's branch and saved ref, which removing
   * the owner's worktree deletes and writes; and two Git commands editing the worktree list read each other's half-written state.
   * Creating a worktree does not queue here: removing a large folder takes minutes.
   */
  private readonly removals = new Map<string, Promise<void>>();
  private readonly gates: GateLine;
  private readonly submissions: Submissions;
  private readonly reports: WorkReports;
  readonly isolation: Isolation;
  readonly contests: Contests;

  constructor(deps: WorkDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
    this.clock = deps.clock;
    this.limits = deps.limits;
    this.options = deps.options;
    const removal: ApprovalHandler = { item: (approval) => this.item(approval), decide: (approval, input) => this.decide(approval, input) };
    deps.approvals.register(REMOVE_WORKTREE, removal);
    deps.approvals.register(INTEGRATE, { item: (approval) => this.submissions.item(approval), decide: (approval, input) => this.submissions.decide(approval, input) });
    this.gates = new GateLine({ store: deps.ledger.work, dir: deps.options?.dir ?? null, root: (project) => this.root(project) });
    this.submissions = new Submissions({
      ledger: deps.ledger,
      clock: deps.clock,
      limits: deps.limits,
      dir: deps.options?.dir ?? null,
      closing: this.closing.signal,
      wake: deps.wake,
      touch: deps.touch,
      approvals: deps.approvals,
      onError: deps.onError,
      declared: (project, commit) => this.declared(project, commit),
      trusted: deps.trusted,
      gates: this.gates,
      claimProblems: deps.claimProblems,
    });
    this.reports = new WorkReports({
      ledger: deps.ledger,
      clock: deps.clock,
      limits: deps.limits,
      intents: deps.intents,
      evidence: deps.evidence,
      budgets: deps.budgets,
      wake: deps.wake,
      agentsAtWork: deps.agentsAtWork,
      bodyOf: (report, assignment) => this.reportBody(report, assignment),
      standing: (assignment) => this.submissions.standing(assignment),
      history: (assignment) => this.submissions.history(assignment),
    });
    this.isolation = new Isolation({
      ledger: deps.ledger,
      dir: deps.options?.dir ?? null,
      root: (project) => this.root(project),
      freeName: (project, root, wanted) => this.freeName(project, root, wanted),
      declaredFor: (worktree) => this.declaredFor(worktree),
      discard: (worktree) => void this.settle(worktree, null).catch(deps.onError),
    });
    this.contests = new Contests({
      ledger: deps.ledger,
      isolation: this.isolation,
      evidence: deps.evidence,
      gates: this.gates,
      max: deps.options === null ? 1 : deps.candidates,
      closing: this.closing.signal,
      declared: (project, commit) => this.declared(project, commit),
      targetTip: (owner) => this.targetTip(owner),
      touch: deps.touch,
      alert: deps.alert,
      onError: deps.onError,
    });
  }

  private async targetTip(owner: SessionRow): Promise<string | null> {
    const root = this.deps.rootOf(owner.id);
    const assignment = root ? this.assignmentOf(root) : null;
    const target = assignment ? (this.store.getWorktree(assignment.worktreeId)?.target ?? null) : null;
    return target === null || assignment === null ? null : resolveCommit(assignment.project, target);
  }

  /**
   * A repo's project key is its shared Git directory (D57), so two `stat` calls are enough, without running Git on every tool list.
   */
  gives(seat: Pick<SessionRow, "role" | "project">): boolean {
    if (this.options === null || seat.role !== "manager" || seat.project === null) return false;
    return existsSync(path.join(seat.project, "HEAD")) && existsSync(path.join(seat.project, "objects"));
  }

  carries(seat: Pick<SessionRow, "role"> & { managed: boolean }): boolean {
    return this.options !== null && seat.role === "lead" && seat.managed;
  }

  get delegateWork(): ToolDefinition {
    return delegateWorkTool(this.limits.maxOpenAssignments);
  }

  /**
   * Assignments being prepared stay `preparing` and submissions being checked stay `checking`; the next run's `recover` cleans up
   * both.
   */
  stop(): void {
    this.closing.abort();
  }

  release(seats: readonly SessionId[]): void {
    const set = new Set(seats);
    this.submissions.release(set);
    this.contests.release(set);
    // Work of a closed seat is still built; only a stopped seat must have nothing run for it.
    for (const { giver, cut } of this.settingUp.values()) if (set.has(giver) && this.ledger.getSession(giver)?.haltedAt != null) cut.abort();
  }

  get counts(): Record<string, number> {
    const { queues, holds } = this.submissions.counts;
    return { preparingWork: this.preparing.size, setupCommands: this.settingUp.size, settlingWorktrees: this.settling.size, removalQueues: this.removals.size, worktreeRetries: this.retries.size, submissionQueues: queues, submissionHolds: holds, gateLines: this.gates.waiting, ...this.contests.counts, ...this.reports.counts };
  }

  get busy(): boolean {
    return this.preparing.size > 0 || this.sweeping.size > 0 || this.settling.size > 0 || this.submissions.busy || this.contests.busy;
  }

  async settled(): Promise<void> {
    while (this.busy) {
      await Promise.all([...this.preparing.values(), ...this.sweeping.values(), ...[...this.settling.values()].map((run) => run.catch(() => undefined))]);
      await this.submissions.settled();
      await this.contests.settled();
    }
  }


  /**
   * Records an assignment and returns at once; the worktree is created and the Lead opened in the background. Refused when the user
   * has said nothing to the Manager: the user's words are the only thing an assignment may serve. `typed`: the user assigned it from
   * the command line, and these are the words they typed.
   */
  async delegate(caller: SessionRow, input: { title: string; goal: string; acceptance: string[]; constraints: string[]; writes: string[] | null }, typed: Said | null = null): Promise<Delegated> {
    const operation = "tool.delegate_work";
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const options = this.options;
    if (options === null) throw new TroperoError({ category: "not_authorized", operation, message: "Delegating work is turned off on this machine.", nextAction: 'Tell the user; "tropero status" says why.' });
    const facts = await repoFacts(caller.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so there is no branch a Lead could work on.", "Tell the user: work can be delegated only inside a Git repository.");
    const project = facts.commonDir;
    this.requireRoom(project, operation);
    this.deps.requireDay(caller, operation);
    const branch = await currentBranch(caller.cwd);
    if (branch === null) {
      throw refuse("Your working directory is not on a branch (detached HEAD), so there is no branch for the finished work to go into.", "Tell the user to check out the branch the work should go into.");
    }
    const target = `refs/heads/${branch}`;
    const base = await resolveCommit(project, target);
    if (base === null) throw refuse(`The branch ${branch} has no commits yet, so a Lead has nothing to start from.`, "Tell the user to make a first commit.");
    const writes = input.writes === null ? null : normalizeLane(input.writes, operation);
    const { provider, mode } = this.deps.leadFor(caller);
    this.deps.checkLead({ provider, mode, cwd: caller.cwd, project });
    const declaration = await this.declared(project, base);
    if (!declaration.ok) {
      throw refuse(
        `The project file .tropero/project.json on ${branch} cannot be used:\n${declaration.problems.map((problem) => `- ${problem}`).join("\n")}`,
        "Only the user changes that file. Tell the user what is wrong with it; delegate again once it is fixed on that branch.",
      );
    }

    // The user's words are copied after every other check: typed words go into the record only when the work is really given.
    const intent = await this.deps.intents.capture(caller, null, typed, { always: true });
    if (!intent) {
      throw refuse("The user has not asked you for anything yet. Work is delegated only to carry out something the user asked for.", "Wait until the user tells you what they want.");
    }
    const handle = `lead-${this.ledger.nextSequence("handle:lead")}`;
    const words = slug(input.title);
    const root = await this.root(project);
    const name = await this.freeName(project, root, words === "" ? handle : `${handle}-${words}`);
    const directory = path.join(root, name);
    // No `await` from here until the assignment is in the ledger: two delegations close together cannot both get past the cap.
    const assignment = this.ledger.transaction(() => {
      this.requireRoom(project, operation);
      const worktree = this.store.insertWorktree({ project, name, path: directory, branch: `tropero/${name}`, base, target });
      return this.store.insertAssignment({
        project,
        worktreeId: worktree.id,
        handle,
        delegatedBy: caller.id,
        delegatedGeneration: caller.generation,
        provider,
        mode,
        cwd: withPrefix(directory, facts.prefix),
        title: input.title,
        body: input.goal,
        brief: { acceptance: input.acceptance, constraints: input.constraints, writes },
        intentId: intent.id,
      });
    });
    const run = this.prepare(assignment.id, declaration.declaration, options.dir).finally(() => this.preparing.delete(assignment.id));
    this.preparing.set(assignment.id, run);
    return { handle, title: input.title, branch: `tropero/${name}`, target: branch, base, setup: declaration.declaration.worktree.setup !== null };
  }

  private requireRoom(project: string, operation: string): void {
    const standing = this.store.standingAssignments(project);
    if (standing.length < this.limits.maxOpenAssignments) return;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `This project already has ${plural(standing.length, "piece", "pieces")} of work open, the most allowed at once: ${standing.map((entry) => `${entry.handle} ("${entry.title}")`).join(", ")}.`,
      nextAction: "End one with end_work once its branch is integrated or the user no longer wants it, then delegate again. Only the user can raise the limit.",
    });
  }

  /** Untrusted project: the file is not read, so none of its commands run (D74, D80). */
  private async declared(project: string, commit: string): Promise<Declared> {
    return this.deps.trusted(project) ? declarationAt(project, commit) : { ok: true, declaration: NO_DECLARATION, declared: false };
  }

  /** The real path: Git, the host and the ledger must call it by the same name. */
  private async root(project: string): Promise<string> {
    const named = slug(path.basename(project) === ".git" ? path.basename(path.dirname(project)) : path.basename(project)) || "project";
    return path.join(await canonicalPath((this.options as WorkOptions).dir), "worktrees", `${named}-${createHash("sha256").update(project).digest("hex").slice(0, 8)}`);
  }

  /** A tropero worktree for a task is removed when the task ends, so no seat may open in it. */
  async owns(cwd: string): Promise<boolean> {
    return this.options !== null && (await inWorktrees(this.options.dir, cwd));
  }

  /**
   * Unused by this ledger, by branches, saved refs and folders. Another tropero home on the same repo may have taken the same
   * number.
   */
  private async freeName(project: string, root: string, wanted: string): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const name = attempt === 1 ? wanted : `${wanted}-${attempt}`;
      const taken =
        this.store.worktreeNameTaken(project, name) ||
        existsSync(path.join(root, name)) ||
        (await resolveCommit(project, `refs/heads/tropero/${name}`)) !== null ||
        (await resolveCommit(project, `refs/tropero/kept/${name}`)) !== null;
      if (!taken) return name;
    }
  }

  /** Never throws: when a step fails, the assignment becomes `failed` and the Manager is told. */
  private async prepare(id: number, declaration: ProjectDeclaration, dir: string): Promise<void> {
    const assignment = this.store.getAssignment(id) as AssignmentRow;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const stopping = this.closing.signal;
    try {
      await addWorktree(worktree.project, { path: worktree.path, branch: worktree.branch, base: worktree.base, reason: `tropero: work of ${assignment.handle}` });
      if (stopping.aborted) return;
      if (!existsSync(assignment.cwd)) {
        throw new Error(`the directory ${path.relative(worktree.path, assignment.cwd)} does not exist on ${shortRef(worktree.target ?? worktree.base)} at ${worktree.base.slice(0, 10)}: commit it first`);
      }
      // The user stopped the Manager that gave this work while the worktree was being built (D102): no seat opens under a stopped seat.
      const unlessHalted = () => {
        const giver = this.ledger.getSession(assignment.delegatedBy);
        if (giver && giver.closedAt === null && giver.haltedAt !== null) throw new Error(`the user halted ${giver.handle ?? giver.id} before ${assignment.handle} was opened. Give the work again if it is still wanted`);
        // A closed giver has no stop mark to check: if the user just stopped every session, this new seat does not open either (D119).
        if ((!giver || giver.closedAt !== null) && haltedAll(this.ledger)) throw new Error(`the user halted every session before ${assignment.handle} was opened. Give the work again if it is still wanted`);
      };
      const setup = declaration.worktree.setup;
      if (setup !== null) {
        const logPath = path.join(dir, "logs", "setup", `${worktree.name}.log`);
        const cut = new AbortController();
        this.settingUp.set(id, { giver: assignment.delegatedBy, cut });
        const outcome = await runCommand({ command: setup, cwd: worktree.path, timeoutMs: declaration.worktree.setupTimeoutSeconds * 1_000, logPath, signal: AbortSignal.any([stopping, cut.signal]) }).finally(() =>
          this.settingUp.delete(id),
        );
        if (stopping.aborted) return;
        // The command was cut because the user stopped the giving seat: say exactly that, not "setup failed".
        if (cut.signal.aborted) unlessHalted();
        if (outcome.verdict !== "pass") {
          const how = outcome.verdict === "timed_out" ? `did not finish within ${declaration.worktree.setupTimeoutSeconds} seconds` : outcome.verdict === "error" ? "could not be started" : `ended with exit code ${outcome.exitCode}`;
          throw new Error(`the project's setup command (worktree.setup in .tropero/project.json) ${how}. The end of its output:\n${truncateMiddle(outcome.excerpt, 1_500)}\nThe full output is in ${logPath}`);
        }
      }
      const intent = assignment.intentId === null ? null : this.ledger.getIntent(assignment.intentId);
      if (!intent) throw new Error("the record of what the user said is gone from the ledger");
      // Ask again in the transaction that records the seat: a stop may arrive while the Lead's host session is being created.
      unlessHalted();
      await this.deps.openLead({
        handle: assignment.handle,
        provider: assignment.provider,
        mode: assignment.mode,
        cwd: assignment.cwd,
        project: assignment.project,
        title: `${assignment.handle}: ${assignment.title}`,
        // When the user turned copying off (`intentMaxChars` is 0) the brief carries no user words; the "the user must have spoken" rule
        // was still checked.
        prompt: assignmentBrief({ handle: assignment.handle, intent: this.limits.intentMaxChars > 0 ? this.deps.intents.viewPassed(intent) : null, work: this.view(assignment, worktree) }),
        onCommit: (row) => {
          unlessHalted();
          this.deps.intents.seed(row.id, intent);
          this.store.readyWorktree(worktree.id, row.id);
          if (!this.store.openAssignment(id, row.id)) throw new Error(`the work of ${assignment.handle} is no longer being prepared`);
        },
      });
    } catch (error) {
      if (stopping.aborted) return;
      await this.abandon(assignment, isTroperoError(error) && error.nextAction ? `${error.message} ${error.nextAction}` : messageOf(error)).catch((failure: unknown) => this.deps.onError(failure));
    }
  }

  private async abandon(assignment: AssignmentRow, reason: string): Promise<void> {
    const failed = this.ledger.transaction(() => {
      if (!this.store.moveAssignment(assignment.id, ["preparing"], "failed", reason)) return false;
      this.store.insertReport({ assignmentId: assignment.id, event: NOT_STARTED, detail: { reason } });
      return true;
    });
    if (!failed) return;
    this.deps.wake();
    const worktree = this.store.getWorktree(assignment.worktreeId);
    if (worktree) await this.settle(worktree, null);
  }

  /**
   * An assignment still `preparing` at start belonged to a process that died halfway. Its Lead was never opened in the ledger (the
   * reconciler stops a half-created host session), so the work is recorded as not started.
   */
  async recover(): Promise<void> {
    this.submissions.recover();
    for (const assignment of this.store.standingAssignments()) {
      if (assignment.state === "preparing" && !this.preparing.has(assignment.id)) await this.abandon(assignment, "tropero was stopped while it was setting up the worktree for this work");
    }
  }

  /**
   * A worktree whose assignment is done (`ending` or `failed`) is removed once the proof passes. What cannot be removed yet is
   * retried rarely: an open session or a Git error after a minute, waiting for the user after ten minutes (the user may have cleaned
   * up the files).
   */
  async advance(): Promise<void> {
    const now = this.clock.now();
    // Before any removal: isolated agents' results are measured while their worktrees still exist.
    await this.isolation.measure();
    for (const worktree of this.store.standingWorktrees()) {
      const retry = this.retries.get(worktree.id);
      if ((retry && now < retry.at) || this.sweeping.has(worktree.id)) continue;
      const assignment = this.store.assignmentOfWorktree(worktree.id);
      // Removing a large folder can take minutes: it runs in the background, so the pump does not wait on Git while holding every
      // session's messages.
      if (!assignment) this.inBackground(worktree.id, this.retireAgentWorktree(worktree));
      else if ((assignment.state === "ending" || assignment.state === "failed") && !this.preparing.has(assignment.id)) this.inBackground(worktree.id, this.settle(worktree, null));
    }
    for (const id of this.retries.keys()) if (!["preparing", "ready"].includes(this.store.getWorktree(id)?.state ?? "")) this.retries.delete(id);
    this.submissions.advance();
    this.contests.advance(this.clock.now());
    await this.reports.watch();
  }

  private inBackground(id: number, run: Promise<unknown>): void {
    const tracked = run
      .catch((error: unknown) => {
        this.retries.set(id, { at: this.clock.now() + RETRY_MS, why: messageOf(error) });
        if (!this.closing.signal.aborted) this.deps.onError(error);
      })
      .then(() => undefined)
      .finally(() => this.sweeping.delete(id));
    this.sweeping.set(id, tracked);
  }

  /**
   * Logs of setup and gates live as long as the body of the work they checked (D64): older files are deleted, so the log folder has
   * a cap.
   */
  async pruneLogs(olderThanMs: number): Promise<number> {
    const dir = this.deps.options?.dir;
    if (!dir) return 0;
    const files = await readdir(path.join(dir, "logs"), { recursive: true, withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith(".log")) continue;
      const file = path.join(entry.parentPath, entry.name);
      // A file just deleted by something else: nothing to do.
      const written = await stat(file).then((found) => found.mtimeMs, () => null);
      if (written === null || this.clock.now() - written <= olderThanMs) continue;
      await unlink(file).then(() => (removed += 1), () => undefined);
    }
    return removed;
  }

  /**
   * An isolated agent's worktree (D78, D90) is removed when the agent is done and nobody needs the folder: its branch is in its
   * owner's, or the owner is closed. With the owner open and the branch not merged, the folder stays: the owner may still merge it
   * or let the agent continue. A worktree with no session is the remains of an interrupted creation.
   */
  private async retireAgentWorktree(worktree: WorktreeRow): Promise<void> {
    if (this.isolation.isCreating(worktree.id)) return;
    const agent = worktree.sessionId === null ? null : this.ledger.getSession(worktree.sessionId);
    if (agent) {
      if (agent.closedAt === null) return;
      // Its tree is stopped by the user (D102): nothing is removed until the user lets it run again.
      const root = this.deps.rootOf(agent.id);
      if (root && root.closedAt === null && root.haltedAt !== null) return void this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why: `${root.handle ?? root.id} is halted` });
      const ownerId = this.ledger.latestRequestFor(agent.id)?.ownerId ?? null;
      const owner = ownerId === null ? null : this.ledger.getSession(ownerId);
      if (owner && owner.closedAt === null) {
        try {
          // A candidate not in the table, or the owner merged another candidate of the group: nobody waits for this branch (D91).
          // Not merged yet: look again rarely; only the owner can change that, and each look is several Git commands per standing worktree.
          if (!(await this.contests.released(agent.id, worktree)) && (await this.inspect(worktree)).unmerged) return void this.retries.set(worktree.id, { at: this.clock.now() + RECHECK_MS, why: "its branch is not in its owner's branch yet" });
        } catch (error) {
          return void this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why: messageOf(error) });
        }
      }
    }
    await this.settle(worktree, null);
  }


  submit(lead: SessionRow, claims: Claims): Promise<Submitted> {
    const assignment = this.assignmentOf(lead);
    if (!assignment || assignment.state !== "open") {
      throw new TroperoError({ category: "invalid_request", operation: "tool.submit_work", message: "You carry no open assignment, so there is no branch to submit.", nextAction: "End your turn." });
    }
    return this.submissions.submit(lead, assignment, this.store.getWorktree(assignment.worktreeId) as WorktreeRow, claims);
  }

  async integrate(caller: SessionRow, input: { staff: string; head: string; byUser: boolean }): Promise<Integration> {
    const operation = "tool.integrate_branch";
    const assignment = this.requireWork(caller, input.staff, operation);
    this.requireRunning(this.requireOpen(assignment, operation, "integrate"), operation);
    const landing = await this.submissions.integrate(input.byUser ? "the user" : (caller.handle ?? caller.id), assignment, input);
    return { handle: assignment.handle, title: assignment.title, branch: (this.store.getWorktree(assignment.worktreeId) as WorktreeRow).branch, landing };
  }


  private requireWork(caller: SessionRow, name: string, operation: string): AssignmentRow {
    const assignment = this.store.assignmentNamed(name);
    if (assignment && caller.project !== null && assignment.project === caller.project) return assignment;
    const standing = caller.project === null ? [] : this.store.standingAssignments(caller.project);
    throw new TroperoError({
      category: "target_not_found",
      operation,
      message: `"${name}" is not a Lead that was given work in this project.`,
      nextAction: standing.length > 0 ? `Work open in this project: ${standing.map((entry) => `${entry.handle} ("${entry.title}")`).join(", ")}.` : "No work is open in this project.",
    });
  }

  private requireOpen(assignment: AssignmentRow, operation: string, verb: string): SessionRow {
    const refuse = (category: "invalid_request" | "agent_busy", message: string, nextAction: string) => new TroperoError({ category, operation, message, nextAction });
    if (assignment.state === "preparing") {
      throw refuse("agent_busy", `${assignment.handle} has not opened yet: tropero is still setting up its worktree.`, `There is nothing to ${verb} yet. Call again when list_staff shows ${assignment.handle} as open.`);
    }
    const lead = assignment.state === "open" && assignment.leadId ? this.ledger.getSession(assignment.leadId) : null;
    if (!lead || lead.closedAt !== null) {
      throw refuse("invalid_request", assignment.state === "failed" ? `The work of ${assignment.handle} never started.` : `The work of ${assignment.handle} has already ended.`, "There is nothing more to do about it.");
    }
    return lead;
  }

  /** Work of a Lead the user stopped (D102) is not moved on by another session: only the user lets it run again. */
  private requireRunning(lead: SessionRow, operation: string): void {
    if (lead.haltedAt === null) return;
    const handle = lead.handle ?? lead.id;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `The user halted ${handle}: nothing of its work moves until the user resumes it.`,
      nextAction: `Only the user can resume it. If its work should go on, or should end, tell the user.`,
      details: { code: "halted" },
    });
  }

  /**
   * Every agent in its tree is stopped, its running turn is cancelled, and it is told who stopped it and why. The assignment,
   * worktree and branch stay.
   */
  async stopLead(caller: SessionRow, input: { staff: string; reason: string | null; byUser: boolean }): Promise<{ handle: string; stopped: string[]; failed: string[] }> {
    const operation = "tool.stop_lead";
    const assignment = this.requireWork(caller, input.staff, operation);
    const lead = this.requireOpen(assignment, operation, "stop");
    // A Lead the user stopped has nothing to stop, and the stop message (it cuts the running turn) would cut exactly the turn in which
    // the Lead reads the user's message when it runs again.
    this.requireRunning(lead, operation);
    const manager = caller.handle ?? caller.id;
    const by = input.byUser ? `The user, in place of \`${manager}\`,` : `\`${manager}\`, the Manager of this project,`;
    const reports = await this.deps.stopAgents(lead, `Stopped by ${input.byUser ? `the user, in place of ${manager}` : `${manager}, the Manager of this project`}${input.reason ? `: ${input.reason}` : "."}`, operation);
    const failed = reports.flatMap(({ report }) => [...report.failed.map((failure) => failure.handle), ...report.kept]);
    // `interrupt`: this message cancels the Lead's running turn and then opens one for it to read. It sits in the outbox, so it
    // arrives even after a crash.
    this.ledger.enqueueMessage({
      recipientId: lead.id,
      kind: WORK_STOP_KIND,
      body: workStopMessage({
        by,
        manager,
        reason: input.reason,
        stopped: reports.filter(({ agent, report }) => report.stopped.includes(agent)).map(({ agent, report }) => ({ agent, ref: report.ref })),
        running: failed,
      }),
      behavior: "interrupt",
    });
    this.deps.wake();
    return { handle: assignment.handle, stopped: reports.flatMap(({ report }) => report.stopped), failed };
  }

  endWork(caller: SessionRow, input: { staff: string }): Promise<WorkEnd> {
    const operation = "tool.end_work";
    const assignment = this.requireWork(caller, input.staff, operation);
    if (assignment.state === "ending") return this.resume(assignment, caller.id);
    const lead = this.requireOpen(assignment, operation, "end");
    this.requireRunning(lead, operation);
    const working = this.deps.agentsAtWork(lead.id);
    if (working.length > 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${assignment.handle} still has ${plural(working.length, "agent", "agents")} at work: ${working.join(", ")}.`,
        nextAction: `Stop them with stop_lead first, or wait for ${assignment.handle} to finish. Then call end_work again.`,
      });
    }
    return this.end(assignment, lead, caller.id).then(({ work }) => work);
  }

  assignmentOf(seat: SessionRow): AssignmentRow | null {
    return seat.kind === "managed" ? this.store.assignmentOf(seat.id) : null;
  }

  /**
   * `tropero close` on a Managed Lead and `end_work` both go through here: there is no "seat closed but assignment open" state.
   */
  async end(assignment: AssignmentRow, lead: SessionRow, askedBy: SessionId | null): Promise<{ closed: CloseReport; work: WorkEnd }> {
    const closed = await this.deps.closeLead(lead, askedBy, () => {
      this.store.moveAssignment(assignment.id, ["open"], "ending");
      this.submissions.abandon(assignment);
    });
    return { closed, work: await this.resume(assignment, askedBy) };
  }

  private async resume(assignment: AssignmentRow, askedBy: SessionId | null): Promise<WorkEnd> {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    return { handle: assignment.handle, title: assignment.title, branch: worktree.branch, target: worktree.target === null ? null : shortRef(worktree.target), path: worktree.path, outcome: await this.settle(worktree, askedBy) };
  }


  /**
   * If something would be lost, it becomes an item for the user to approve. Safe to run any number of times: a worktree already out
   * of tropero's hands only reports the outcome.
   */
  private settle(worktree: WorktreeRow, askedBy: SessionId | null): Promise<Retirement> {
    return this.settling.get(worktree.id) ?? this.alone(worktree.id, () => this.settleNow(worktree.id, askedBy));
  }

  isRetiring(worktreeId: number): boolean {
    return this.settling.has(worktreeId);
  }

  private inTurn<T>(project: string, run: () => Promise<T>): Promise<T> {
    const result = (this.removals.get(project) ?? Promise.resolve()).then(run);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.removals.set(project, tail);
    void tail.then(() => {
      if (this.removals.get(project) === tail) this.removals.delete(project);
    });
    return result;
  }

  /** The caller checked `settling` just before, with no `await` in between. */
  private alone(id: number, run: () => Promise<Retirement>): Promise<Retirement> {
    const next = run().finally(() => this.settling.delete(id));
    this.settling.set(id, next);
    return next;
  }

  private async settleNow(id: number, askedBy: SessionId | null): Promise<Retirement> {
    const worktree = this.store.getWorktree(id) as WorktreeRow;
    if (worktree.state === "removed") return { state: "removed", keptRef: worktree.keptRef };
    if (worktree.state === "kept") return { state: "kept" };
    const later = (outcome: Extract<Retirement, { state: "busy" | "failed" }>, why: string): Retirement => {
      this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why });
      return outcome;
    };
    // The proof's first condition: no session is still open in the folder.
    const busy = () => {
      const sessions = this.occupants(worktree);
      return sessions.length === 0 ? null : later({ state: "busy", sessions }, `sessions are still open in it: ${sessions.join(", ")}`);
    };
    const occupied = busy();
    if (occupied) return occupied;
    try {
      return await this.inTurn(worktree.project, async () => {
        const findings = await this.inspect(worktree);
        // An agent was let continue while this waited its turn or Git was checking the folder: the folder is occupied again.
        const reoccupied = busy();
        if (reoccupied) return reoccupied;
        const losing = blockers(findings);
        const waiting = this.store.openApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
        if (losing.length === 0) {
          // The user cleaned up what the item listed themselves: nothing left to ask.
          if (waiting) this.store.decideApproval(waiting.id, "canceled", "tropero", "nothing was left to lose");
          return await this.remove(worktree, findings, false);
        }
        const body = this.describeLoss(worktree, findings, losing);
        // The user approved exactly this list, then tropero died before removing: that decision still holds, do not ask again.
        const last = waiting ?? this.store.latestApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
        if (last?.state === "approved" && last.body === body) return await this.remove(worktree, findings, true);
        const approval = this.ask(worktree, body, askedBy ?? waiting?.askedBy ?? null);
        this.retries.set(worktree.id, { at: this.clock.now() + RECHECK_MS, why: "waiting for the user" });
        return { state: "approval", approval: approval.id, losing };
      });
    } catch (error) {
      return later({ state: "failed", reason: messageOf(error) }, messageOf(error));
    }
  }

  private occupants(worktree: WorktreeRow): string[] {
    return this.ledger
      .listOpenSessions()
      .filter((session) => session.cwd === worktree.path || session.cwd.startsWith(`${worktree.path}${path.sep}`))
      .map((session) => session.handle ?? session.id);
  }

  /** If what would be lost changed, the old item is withdrawn and a new one put (`Approvals.put`). */
  private ask(worktree: WorktreeRow, body: string, askedBy: SessionId | null): ApprovalRow {
    return this.deps.approvals.put({ kind: REMOVE_WORKTREE, project: worktree.project, subject: subjectOf(worktree), askedBy, body, confirm: worktree.branch });
  }

  /** The folder is occupied again, so there is nothing to ask the user. Runs in the transaction that reopens the session. */
  reoccupied(worktree: WorktreeRow): void {
    const waiting = this.store.openApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
    if (waiting) this.store.decideApproval(waiting.id, "canceled", "tropero", "its agent was continued in it");
    this.retries.delete(worktree.id);
  }

  /**
   * The two places removing a worktree rests on (D72, D74). `declaredAt`: the commit to read the user's declaration at, the head of
   * the user's target branch. An agent's worktree grows from its owner's branch, which may itself be another worktree's branch,
   * named by a model: walk back to a branch that is not tropero's. `mergedInto`: the nearest place still there that the branch's
   * work must already be in; if the owner's branch was removed, its saved ref; failing that, where that branch itself flows.
   */
  private async grounds(worktree: WorktreeRow): Promise<{ declaredAt: string | null; mergedInto: string | null }> {
    let mergedInto: string | null = null;
    for (let at = worktree; ; ) {
      // The owner is on no branch: the worktree's own commits are those after the commit it grew from.
      if (at.target === null) return { declaredAt: at.base, mergedInto: mergedInto ?? at.base };
      const tip = await resolveCommit(at.project, at.target);
      const above = this.store.worktreeOnBranch(at.project, shortRef(at.target));
      mergedInto ??= tip ?? (above?.keptRef ? await resolveCommit(at.project, above.keptRef) : null);
      if (!above) return { declaredAt: tip, mergedInto };
      at = above;
    }
  }

  async declaredFor(worktree: WorktreeRow): Promise<Declared | null> {
    const { declaredAt } = await this.grounds(worktree);
    return declaredAt === null ? null : this.declared(worktree.project, declaredAt);
  }

  private async inspect(worktree: WorktreeRow): Promise<RemovalFindings> {
    // The "rebuildable" list is read on the user's target branch now, like everything the user declares (D74).
    const { declaredAt, mergedInto } = await this.grounds(worktree);
    const declared = declaredAt === null ? null : await this.declared(worktree.project, declaredAt);
    return inspectRemoval(worktree.project, { path: worktree.path, branch: worktree.branch, target: mergedInto, rebuildable: declared?.ok ? declared.declaration.worktree.rebuildable : [] });
  }

  /** Commits not in the target branch are kept under a ref first. `force`: the user approved dropping files. */
  private async remove(worktree: WorktreeRow, findings: RemovalFindings, force: boolean): Promise<Retirement> {
    const keep = `refs/tropero/kept/${worktree.name}`;
    // HEAD wandered off the worktree's branch: what is kept is the checked-out commit, and the branch is left alone because its head
    // was not checked.
    const kept = await removeWorktree(worktree.project, { path: worktree.path, branch: worktree.branch, head: findings.head, keepRef: findings.head !== null && findings.unmerged ? keep : null, deleteBranch: findings.strayHead === null, force });
    // The branch is gone: an earlier removal got that far and died before writing the ledger. The saved ref it left, if any, is still
    // where the commits are.
    const keptRef = kept ?? (findings.head === null && (await resolveCommit(worktree.project, keep)) !== null ? keep : null);
    this.ledger.transaction(() => {
      this.store.retireWorktree(worktree.id, "removed", { keptRef });
      const assignment = this.store.assignmentOfWorktree(worktree.id);
      if (assignment) this.store.moveAssignment(assignment.id, ["ending"], "ended", keptRef ? `commits kept at ${keptRef}` : null);
    });
    this.retries.delete(worktree.id);
    return { state: "removed", keptRef };
  }

  /** Built from what Git reports, not from any agent's words. */
  private describeLoss(worktree: WorktreeRow, findings: RemovalFindings, losing: string[]): string {
    const assignment = this.store.assignmentOfWorktree(worktree.id);
    const whose = assignment ? `tropero ended the work of ${assignment.handle} ("${assignment.title}")` : `The agent ${worktree.name} has finished, and tropero`;
    const shown = losing.slice(0, LOSING_LINES).map((line) => `- ${quotePath(line)}`);
    if (losing.length > shown.length) shown.push(`- … and ${losing.length - shown.length} more`);
    const commits =
      findings.head !== null && findings.unmerged
        ? `Commits of branch ${worktree.branch} that are not in ${worktree.target === null ? "any other branch" : shortRef(worktree.target)} are not at stake: on approval tropero first keeps them under refs/tropero/kept/${worktree.name}.`
        : "";
    return [
      `${whose} ${assignment ? "and " : ""}wants to remove its worktree at ${worktree.path}. These things exist only there and would be deleted with it:`,
      ...shown,
      commits,
      "Approve: the worktree and these files are deleted. Deny: the worktree and its branch stay as they are, and tropero does not touch them again.",
    ]
      .filter(Boolean)
      .join("\n");
  }


  private worktreeOf(approval: ApprovalRow): WorktreeRow | null {
    const id = Number(approval.subject.split(":")[1]);
    return approval.kind === REMOVE_WORKTREE && Number.isInteger(id) ? this.store.getWorktree(id) : null;
  }

  private item(approval: ApprovalRow): InboxItem {
    const worktree = this.worktreeOf(approval);
    const assignment = worktree ? this.store.assignmentOfWorktree(worktree.id) : null;
    const who = assignment?.handle ?? worktree?.name ?? approval.subject;
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      subject: approval.kind,
      session: who,
      tree: who,
      owner: null,
      title: assignment?.title ?? "",
      what: `Removing the worktree of ${who} would delete files that exist nowhere else`,
      text: approval.body,
      done: `${assignment ? `Closed ${who} and left its worktree in place` : `${who} has finished, and its worktree was left in place`}. tropero removes nothing there until you decide.`,
      next: [`tropero approve ${approval.id}${approval.confirm ? ` ${approval.confirm}` : ""}`, `tropero deny ${approval.id}`],
      since: approval.createdAt,
      waitingMs: this.clock.now() - approval.createdAt,
      needsYou: true,
      act: { kind: "decide", id: approval.id, confirm: approval.confirm },
    };
  }

  /** Approving something that loses data means typing the branch name back (`confirm`), or `yes` for scripts. */
  private async decide(found: ApprovalRow, input: DecideInput): Promise<Decision> {
    const operation = "orchestrator.decide";
    const refuse = (category: "invalid_request" | "target_not_found", message: string, nextAction: string) => new TroperoError({ category, operation, message, nextAction });
    const subject = this.worktreeOf(found);
    // The sweep is checking this very worktree: wait for it, since it may remove it without anyone's approval.
    while (subject && this.settling.has(subject.id)) await this.settling.get(subject.id)?.catch(() => undefined);
    const approval = this.store.getApproval(found.id) as ApprovalRow;
    const settled = () => refuse("invalid_request", `Item ${input.id} was already ${this.store.getApproval(input.id)?.state ?? "decided"}.`, 'Run "tropero inbox" to see what is still waiting.');
    if (approval.state !== "open") throw settled();
    const worktree = this.worktreeOf(approval);
    if (!worktree) throw new TroperoError({ category: "internal_failure", operation, message: `Item ${input.id} is of a kind this version of tropero cannot decide: ${approval.kind}.` });
    if (input.approve && approval.confirm !== null && input.yes !== true && input.confirm !== approval.confirm) {
      throw refuse("invalid_request", `Approving item ${input.id} deletes files that exist nowhere else. Repeat the branch name to confirm.`, `tropero approve ${input.id} ${approval.confirm}`);
    }
    const what = `the worktree at ${worktree.path}`;
    if (!input.approve) {
      if (!this.store.decideApproval(approval.id, "denied", "user")) throw settled();
      this.ledger.transaction(() => {
        this.store.retireWorktree(worktree.id, "kept", { note: "the user chose to keep it" });
        const assignment = this.store.assignmentOfWorktree(worktree.id);
        if (assignment) this.store.moveAssignment(assignment.id, ["ending"], "ended", "worktree kept");
      });
      this.retries.delete(worktree.id);
      return { kind: "remove_worktree", id: approval.id, approved: false, what, outcome: { state: "kept" } };
    }
    return { kind: "remove_worktree", id: approval.id, approved: true, what, outcome: await this.alone(worktree.id, () => this.inTurn(worktree.project, () => this.removeApproved(approval, worktree, what))) };
  }

  /**
   * Everything is checked again right before removal: if the folder has an open session again the item is withdrawn; if what would
   * be lost differs from what the item listed, the item is replaced by a new one and nothing is deleted.
   */
  private async removeApproved(approval: ApprovalRow, worktree: WorktreeRow, what: string): Promise<Retirement> {
    const operation = "orchestrator.decide";
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const failed = (error: unknown, nextAction: string) => new TroperoError({ category: "internal_failure", operation, message: `Git could not remove ${what}: ${messageOf(error)}`, nextAction, cause: error });
    const withdrawn = () => {
      const sessions = this.occupants(worktree);
      if (sessions.length === 0) return null;
      this.reoccupied(worktree);
      return refuse(
        `Item ${approval.id} is withdrawn: ${sessions.join(", ")} ${sessions.length === 1 ? "is" : "are"} working in that worktree again. Nothing was deleted.`,
        "tropero asks again if the worktree still holds files that exist nowhere else when that work has ended.",
      );
    };
    const occupied = withdrawn();
    if (occupied) throw occupied;
    let findings: RemovalFindings;
    try {
      findings = await this.inspect(worktree);
    } catch (error) {
      throw failed(error, `Nothing was deleted, and item ${approval.id} is still waiting.`);
    }
    const reoccupied = withdrawn();
    if (reoccupied) throw reoccupied;
    const losing = blockers(findings);
    if (losing.length > 0) {
      const body = this.describeLoss(worktree, findings, losing);
      if (body !== approval.body) {
        const now = this.ask(worktree, body, approval.askedBy);
        throw refuse(`What removing ${what} would delete has changed since item ${approval.id} was written, so that item is withdrawn. Nothing was deleted.`, `Item ${now.id} of "tropero inbox" lists what is there now.`);
      }
    }
    if (!this.store.decideApproval(approval.id, "approved", "user")) throw refuse(`Item ${approval.id} was already ${this.store.getApproval(approval.id)?.state ?? "decided"}.`, 'Run "tropero inbox" to see what is still waiting.');
    try {
      return await this.remove(worktree, findings, true);
    } catch (error) {
      // The folder is gone but Git failed at a later step (deleting the branch): the user's decision took effect, and the sweep finishes
      // the rest.
      if (!existsSync(worktree.path)) throw failed(error, "The directory and the files in it were deleted. tropero finishes the rest on its own; nothing more is needed from you.");
      // The decision took no effect: the item goes back to the queue, with the reason.
      this.store.reopenApproval(approval.id, messageOf(error));
      throw failed(error, `Nothing was deleted, and item ${approval.id} is waiting again.`);
    }
  }


  view(assignment: AssignmentRow, worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow): AssignmentView {
    return {
      from: this.ledger.getSession(assignment.delegatedBy)?.handle ?? "the Manager",
      title: assignment.title,
      goal: assignment.body,
      acceptance: assignment.brief.acceptance,
      constraints: assignment.brief.constraints,
      writes: assignment.brief.writes,
      cwd: assignment.cwd,
      branch: worktree.branch,
      target: worktree.target === null ? worktree.base.slice(0, 10) : shortRef(worktree.target),
      base: worktree.base,
    };
  }

  submitted(assignment: AssignmentRow): string {
    return this.submissions.forLead(assignment);
  }

  pendingReports(project: string, limit: number): WorkReportRow[] {
    return this.store.undeliveredReports(project).slice(0, limit);
  }

  /** Bodies are built by tropero from the ledger, Git and the transcript at send time (D76, D88). */
  reportViews(reports: WorkReportRow[], reader: SessionId): Promise<WorkReportView[]> {
    return this.reports.views(reports, reader);
  }

  private reportBody(report: WorkReportRow, assignment: AssignmentRow): string {
    if (report.event !== NOT_STARTED) return this.submissions.reportBody(report, assignment) ?? `(${report.event})`;
    const detail = (report.detail ?? {}) as { reason?: string };
    return `tropero could not set up the worktree for this work, so ${assignment.handle} was never opened and nothing of the project was changed. The cause:\n${quoteAgentText(detail.reason ?? "(not recorded)")}`;
  }

  overview(): ProjectWorkView[] {
    const now = this.clock.now();
    const projects = new Map<string, { view: ProjectWorkView; queued: Array<{ id: number; lead: string }> }>();
    for (const assignment of this.store.standingAssignments()) {
      const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
      const latest = this.store.submissionsOf(assignment.id).at(-1) ?? null;
      const entry = projects.get(assignment.project) ?? { view: { project: assignment.project, work: [], queue: [] }, queued: [] };
      projects.set(assignment.project, entry);
      entry.view.work.push({
        lead: assignment.handle,
        title: assignment.title,
        state: assignment.state as ProjectWorkView["work"][number]["state"],
        branch: worktree.branch,
        target: shortRef(worktree.target ?? worktree.base),
        path: worktree.path,
        ageMs: now - assignment.createdAt,
        submission: latest ? { head: latest.head, state: latest.state, reason: latest.reason } : null,
        standing: `${this.submissions.standing(assignment, false)}${assignment.state === "ending" && this.retries.has(worktree.id) ? `; its worktree is still there: ${quotePath(truncateMiddle(this.retries.get(worktree.id)?.why ?? "", 200))}` : ""}`,
      });
      if (latest && (latest.state === "queued" || latest.state === "checking")) entry.queued.push({ id: latest.id, lead: assignment.handle });
    }
    return [...projects.values()].map(({ view, queued }) => ({ ...view, queue: queued.sort((a, b) => a.id - b.id).map((entry) => entry.lead) }));
  }


  staffLine(seat: SessionRow): string | null {
    const assignment = this.assignmentOf(seat);
    return assignment ? this.reports.line(assignment) : null;
  }

  staffSection(seat: SessionRow): string | null {
    const assignment = this.assignmentOf(seat);
    return assignment ? this.reports.section(assignment) : null;
  }

  unopened(project: string): string[] {
    return this.reports.unopened(project);
  }

  /**
   * Standing work of a project (D89): every assignment not ended, and every item of the project waiting for approval. One line each.
   */
  standing(project: string): string[] {
    const waiting = this.store
      .openApprovals()
      .filter((approval) => approval.project === project)
      .map((approval) => `- Waiting for the user, as item ${approval.id} of "tropero inbox": ${this.item(approval).what}.`);
    return [...this.reports.standing(project), ...waiting];
  }
}

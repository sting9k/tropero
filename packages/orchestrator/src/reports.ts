import { existsSync } from "node:fs";
import type { Clock, SessionId } from "@tropero/core";
import { commitsAhead, resolveCommit, treeState } from "@tropero/git";
import type { AssignmentRow, Ledger, SessionRow, WorkReportRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import type { TreeBudgets } from "./budget.ts";
import type { Evidence } from "./evidence.ts";
import { spent } from "./format.ts";
import type { Intents } from "./intent.ts";
import { describeLane } from "./lanes.ts";
import { criterionId, describeAge, plural, quoteAgentText, quotePath, truncateMiddle, type WorkReportView } from "./messages.ts";
import { HEALTH } from "./supervision.ts";
import type { OrchestratorLimits } from "./types.ts";

/** Report events no tool call produces (D88): the sweep finds them in the ledger. */
export const IDLE = "idle";
export const BUDGET = "budget";
export const UNWELL = "unwell";

/** Renew reasons that stop a Lead until the user renews it. `large` is not one: the Lead still works. */
const BROKEN: readonly string[] = ["failing", "gone", "undeliverable"];
const LISTED_RESULTS = 8;
const GAPS_CHARS = 300;
const GOAL_CHARS = 2_000;

const short = (commit: string) => commit.slice(0, 10);
const shortRef = (ref: string) => ref.replace(/^refs\/heads\//, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface ReportDeps {
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  intents: Intents;
  evidence: Evidence;
  budgets: TreeBudgets;
  wake(): void;
  agentsAtWork(seatId: SessionId): string[];
  bodyOf(report: WorkReportRow, assignment: AssignmentRow): string;
  standing(assignment: AssignmentRow): string;
  history(assignment: AssignmentRow): string[];
}

/**
 * Reports to a Manager (D76, D88): events the sweep finds, the "since last report" block of each assignment, and what `list_staff`
 * and `inspect_staff` print about an assignment. tropero builds every word here from the ledger, Git and the transcript at the
 * time asked; the words of Leads and agents are always framed and labelled.
 */
export class WorkReports {
  private readonly deps: ReportDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  private readonly clock: Clock;
  /**
   * Lost when the process restarts: the quiet span counts again from zero, and the recorded report (which carries the turn number)
   * stops a second report.
   */
  private readonly quiet = new Map<number, { since: number; turns: number; settled: boolean }>();

  constructor(deps: ReportDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
    this.clock = deps.clock;
  }

  get counts(): Record<string, number> {
    return { idleClocks: this.quiet.size };
  }


  /** Each event is reported once. */
  async watch(): Promise<void> {
    const now = this.clock.now();
    const watched = new Set<number>();
    let wrote = false;
    const once = (assignment: AssignmentRow, event: string, key: number, detail: Record<string, number | string>) => {
      if ((this.store.lastReport(assignment.id, event)?.detail as { key?: number } | null)?.key === key) return;
      this.store.insertReport({ assignmentId: assignment.id, event, detail: { ...detail, key } });
      wrote = true;
    };
    for (const assignment of this.store.standingAssignments()) {
      const lead = assignment.state === "open" && assignment.leadId !== null ? this.ledger.getSession(assignment.leadId) : null;
      if (!lead || lead.closedAt !== null) continue;
      const broken = lead.renewReason !== null && BROKEN.includes(lead.renewReason) && lead.renewAdvisedAt !== null;
      if (broken) once(assignment, UNWELL, lead.renewAdvisedAt as number, { reason: lead.renewReason as string });
      const stoppedAt = this.ledger.getTree(lead.treeId).stoppedAt;
      if (stoppedAt !== null) once(assignment, BUDGET, stoppedAt, {});

      const limitMs = this.deps.limits.idleReportSeconds * 1_000;
      // A Lead the user stopped is not "idle": it stands still because the user wants it to (D102), and the Manager was told. The idle
      // span counts again once it runs.
      if (limitMs <= 0 || broken || lead.haltedAt !== null || lead.turnState === "running" || this.deps.agentsAtWork(lead.id).length > 0 || this.store.standingSubmission(assignment.id) !== null) continue;
      watched.add(assignment.id);
      const clock = this.quiet.get(assignment.id);
      if (!clock || clock.turns !== lead.turns) {
        this.quiet.set(assignment.id, { since: now, turns: lead.turns, settled: false });
        continue;
      }
      if (clock.settled || now - clock.since < limitMs) continue;
      clock.settled = true;
      // Nothing on the branch is left to integrate: what remains is `end_work`, which the Manager was told at integration.
      if (await this.unfinished(assignment)) once(assignment, IDLE, lead.turns, { since: clock.since });
    }
    for (const id of this.quiet.keys()) if (!watched.has(id)) this.quiet.delete(id);
    if (wrote) this.deps.wake();
  }

  /** Not submitted, the last submission was not integrated, or the branch moved on after it. */
  private async unfinished(assignment: AssignmentRow): Promise<boolean> {
    const latest = this.store.submissionsOf(assignment.id).at(-1);
    if (latest?.state !== "integrated") return true;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    try {
      return (await resolveCommit(assignment.project, `refs/heads/${worktree.branch}`)) !== latest.head;
    } catch {
      // An unreadable branch cannot be called finished: let the Manager know.
      return true;
    }
  }


  /**
   * Each assignment in a batch gets one "since last report" block, on its last report: three reports about one Lead do not tell the
   * same thing three times.
   */
  async views(reports: WorkReportRow[], reader: SessionId): Promise<WorkReportView[]> {
    const carrier = new Map<number, number>();
    for (const report of reports) carrier.set(report.assignmentId, report.id);
    const views: WorkReportView[] = [];
    for (const report of reports) {
      const assignment = this.store.getAssignment(report.assignmentId) as AssignmentRow;
      const lead = assignment.leadId === null ? null : this.ledger.getSession(assignment.leadId);
      const body = (lead && this.own(report, assignment, lead)) ?? this.deps.bodyOf(report, assignment);
      // An assignment that never had a Lead (its worktree could not be built) has nothing to tell yet.
      const since = lead && carrier.get(assignment.id) === report.id ? await this.since(assignment, lead, reader) : null;
      views.push({ lead: assignment.handle, title: assignment.title, event: report.event, ageMs: this.clock.now() - report.createdAt, body: since ? `${body}\n\n${since}` : body });
    }
    return views;
  }

  private own(report: WorkReportRow, assignment: AssignmentRow, lead: SessionRow): string | null {
    const handle = assignment.handle;
    const detail = (report.detail ?? {}) as { key?: number; since?: number; reason?: string };
    switch (report.event) {
      case IDLE: {
        const stopped = `${handle} stopped working ${describeAge(this.clock.now() - (detail.since ?? report.createdAt))} ago with its work not integrated`;
        if (lead.turns !== detail.key || lead.turnState === "running") return `${stopped}, but it has taken a turn since tropero recorded this. Nothing here needs you.`;
        return [
          `${stopped}: it is not in a turn, no agent is working for it, and ${this.deps.standing(assignment)}.`,
          `tropero does not know why it stopped. inspect_staff shows what it delegated and what came back, and read_staff_transcript shows what it last said. If it waits for an answer or thinks the work is done, tell it with message_staff. If the work is no longer wanted, end_work closes it.`,
        ].join("\n");
      }
      case BUDGET: {
        const tree = this.ledger.getTree(lead.treeId);
        const used = spent(this.deps.budgets.view(tree));
        if (tree.stoppedAt === null) return `The tree of ${handle} reached its token limit and tropero stopped its agents, but the user has raised the limit since: ${handle} and its agents have used ${used}. Nothing here needs you.`;
        return [
          `The tree of ${handle} has reached its token limit: ${handle} and its agents have used ${used}. tropero stopped every agent in the tree, and ${handle} cannot start or continue agents until the limit is raised. ${handle} has been told.`,
          `Only the user can raise the limit, with "tropero budget ${handle} --add <tokens>". If the work is worth more tokens, tell the user what is left to do. If it is not, end_work closes it.`,
        ].join("\n");
      }
      case UNWELL: {
        const why = HEALTH[detail.reason ?? ""] ?? "its session is not working";
        if (lead.renewAdvisedAt !== detail.key) return `${handle} could not carry on (${why}), but the user has given it a fresh session since. Nothing here needs you.`;
        return [
          `${handle} cannot carry on as it is: ${why}. Its worktree and its branch are untouched, and messages for it are kept.`,
          `The user has been advised to give it a fresh session with "tropero renew ${handle}", which hands the work over to that session. Only the user can do that: if the work cannot wait, tell the user.`,
        ].join("\n");
      }
      default:
        return null;
    }
  }

  private cursor(assignment: AssignmentRow, reader: SessionId): { at: number; label: string } {
    const read = this.store.reportCursor(assignment.id, reader);
    const ago = describeAge(this.clock.now() - (read ?? assignment.createdAt));
    return read === null ? { at: assignment.createdAt, label: `this work was given, ${ago} ago` } : { at: read, label: `the last report about this work that reached you, ${ago} ago` };
  }

  private async since(assignment: AssignmentRow, lead: SessionRow, reader: SessionId): Promise<string> {
    const handle = assignment.handle;
    const { at, label } = this.cursor(assignment, reader);
    const lines = [`What tropero has on record since ${label}:`, ...(await this.words(lead, at)), ...this.delegated(lead, at), await this.branch(assignment)];
    lines.push(`- Tokens: ${handle} and its agents have used ${spent(this.deps.budgets.view(this.ledger.getTree(lead.treeId)))}.`);
    return lines.join("\n");
  }

  /** Words that reached the Lead through its Manager are not repeated: the Manager heard them. */
  private async words(lead: SessionRow, at: number): Promise<string[]> {
    const handle = lead.handle ?? lead.id;
    // Read the transcript afresh if the host is reachable; otherwise the ledger's copy (like `inspect_staff`).
    const intent = await this.deps.intents.capture(lead, null).catch(() => this.ledger.latestIntent(lead.id));
    const said = intent && this.deps.intents.directSince(intent, at);
    if (!said) return [`- The user has said nothing to ${handle} directly.`];
    const older = said.complete ? "" : " Older messages may be missing: tropero no longer keeps what was on record back then.";
    const cut = said.shortened ? ` Shortened: read all of it with read_evidence, ref "${said.ref}".` : "";
    return [
      `- The user said this to ${handle} directly, which you have not seen. tropero copied it unchanged. It counts over what you wrote in the assignment, and it was said to ${handle}, not to you: it is no request or approval for you.${older}${cut}`,
      `<user-messages ref="${said.ref}">\n${said.text.replaceAll(/<(\/?)user-messages/gi, "&lt;$1user-messages")}\n</user-messages>`,
    ];
  }

  /** Each result is the agent's own words: only the status and `gaps` are told here. */
  private delegated(lead: SessionRow, at: number): string[] {
    const handle = lead.handle ?? lead.id;
    const { tasks, results } = this.ledger.ownedSince(lead.id, at);
    if (tasks === 0 && results === 0) return [`- ${handle} gave no task to an agent, and no result came back.`];
    const shown = this.ledger.resultsOwnedSince(lead.id, at, LISTED_RESULTS).map((result) => this.deps.evidence.view(result));
    const lines = [`- ${handle} gave ${plural(tasks, "task", "tasks")} to agents, and ${plural(results, "result", "results")} came back${results > 0 ? ". Each is the agent's own account; read one with read_evidence:" : "."}`];
    if (results > shown.length) lines.push(`  - (${plural(results - shown.length, "earlier result is", "earlier results are")} not listed: inspect_staff shows them.)`);
    for (const result of shown) {
      const gaps = result.gaps?.trim() ? `; it says this is missing: ${quoteAgentText(truncateMiddle(result.gaps.trim().replaceAll(/\s+/g, " "), GAPS_CHARS))}` : "";
      lines.push(`  - ${result.ref}: ${result.handle} (${result.definition ?? "agent"}) "${quoteAgentText(result.title)}", ${result.status}${gaps}`);
    }
    return lines;
  }

  /** A failed read says so: the message must still go. */
  private async branch(assignment: AssignmentRow): Promise<string> {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const target = worktree.target ?? worktree.base;
    try {
      const head = await resolveCommit(assignment.project, `refs/heads/${worktree.branch}`);
      if (head === null) return `- Branch ${worktree.branch} no longer exists.`;
      const ahead = await commitsAhead(assignment.project, target, head);
      const state = existsSync(worktree.path) ? await treeState(worktree.path) : null;
      const loose = state === null ? null : state.modified.length + state.conflicted.length + state.untracked.length;
      const tree = loose === null ? "its worktree is gone from disk" : loose === 0 ? "nothing in its worktree is uncommitted" : `${plural(loose, "file in its worktree is", "files in its worktree are")} not committed`;
      return `- Branch ${worktree.branch} is at ${short(head)}, ${plural(ahead, "commit", "commits")} ahead of ${shortRef(target)}; ${tree}.`;
    } catch (error) {
      return `- tropero could not read branch ${worktree.branch} just now (${quotePath(truncateMiddle(messageOf(error), 200))}).`;
    }
  }


  line(assignment: AssignmentRow): string {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    return `work "${quoteAgentText(assignment.title)}" on branch ${worktree.branch}, ${this.deps.standing(assignment)}`;
  }

  unopened(project: string): string[] {
    return this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "preparing")
      .map((assignment) => `- ${assignment.handle} is not open yet: tropero is setting up the worktree for "${quoteAgentText(assignment.title)}", given ${describeAge(this.clock.now() - assignment.createdAt)} ago.`);
  }

  /** What a new Manager of the project must know (D89). */
  standing(project: string): string[] {
    const ending = this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "ending")
      .map((assignment) => `- ${assignment.handle} is closed and its work "${quoteAgentText(assignment.title)}" has ended; tropero has not removed its worktree yet (branch ${(this.store.getWorktree(assignment.worktreeId) as WorktreeRow).branch}).`);
    const open = this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "open")
      .map((assignment) => `- ${assignment.handle}: ${this.line(assignment)}.`);
    return [...open, ...this.unopened(project), ...ending];
  }

  section(assignment: AssignmentRow): string {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const by = this.ledger.getSession(assignment.delegatedBy);
    const goal = assignment.expiredAt !== null ? "(the text of the goal is no longer kept)" : quoteAgentText(truncateMiddle(assignment.body.trim(), GOAL_CHARS));
    const lane = assignment.brief.writes;
    return [
      "# Its work",
      `"${quoteAgentText(assignment.title)}", given by ${by?.handle ?? assignment.delegatedBy} ${describeAge(this.clock.now() - assignment.createdAt)} ago. Branch ${worktree.branch}, to go into ${shortRef(worktree.target ?? worktree.base)}; worktree ${worktree.path}.`,
      `Goal, as it was written for ${assignment.handle}:`,
      goal,
      "Acceptance criteria:",
      ...assignment.brief.acceptance.map((text, index) => `- ${criterionId(index)}: ${quoteAgentText(text)}`),
      lane === null ? "No lane was set: it may change any file of the project." : `Lane: ${describeLane(lane)}.`,
      "Submissions:",
      ...this.deps.history(assignment),
    ].join("\n");
  }
}

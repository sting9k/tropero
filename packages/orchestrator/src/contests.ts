import { randomInt } from "node:crypto";
import { TroperoError, type RequestId, type SessionId } from "@tropero/core";
import { diffStat, isAncestor, repoFacts, resolveCommit, treeOf } from "@tropero/git";
import type { ContestEntryRow, ContestRow, GateRunRow, Ledger, ResultRow, SessionRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import { passed, type Declared } from "@tropero/project";
import type { Evidence } from "./evidence.ts";
import { SETUP_GATE, gateSteps, type GateLine } from "./gates.ts";
import type { Isolation } from "./isolation.ts";
import type { ContestView } from "./messages.ts";

/** When Git fails while judging: retry after this long, and give up after this many failures. */
const RETRY_MS = 60_000;
const JUDGE_ATTEMPTS = 3;
const LABELS = "ABC";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface ContestTerms {
  project: string;
  base: string;
  gatesAt: string;
  gates: string[];
}

export interface ContestDeps {
  ledger: Ledger;
  isolation: Isolation;
  evidence: Evidence;
  gates: GateLine;
  max: number;
  closing: AbortSignal;
  declared(project: string, commit: string): Promise<Declared>;
  targetTip(owner: SessionRow): Promise<string | null>;
  touch(id: SessionId): void;
  alert(requestId: RequestId, body: string): void;
  onError(error: unknown): void;
}

/**
 * Candidate groups for one task (D79, D91). A delegation with `candidates` opens N ordinary agents, each in a worktree from the
 * same commit. Their results are held until the whole group is done; then tropero runs the user's gates on each distinct tree and
 * gives the owner a table built from Git and the gates' exit codes. The owner chooses by merging a branch; this class reads that
 * from Git.
 */
export class Contests {
  private readonly deps: ContestDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  /** Groups whose opening call is still creating candidates: the sweep does not judge them yet. */
  private readonly launching = new Set<number>();
  private readonly judging = new Map<number, { run: Promise<void>; abort: AbortController }>();
  private readonly retries = new Map<number, { failed: number; at: number }>();

  constructor(deps: ContestDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
  }

  /** Below 2 the parameter is not in the schema. */
  get max(): number {
    return this.deps.max;
  }

  get busy(): boolean {
    return this.judging.size > 0;
  }

  get counts(): Record<string, number> {
    return { contestsLaunching: this.launching.size, contestsJudging: this.judging.size, contestRetries: this.retries.size };
  }

  async settled(): Promise<void> {
    while (this.busy) await Promise.all([...this.judging.values()].map((group) => group.run));
  }


  /**
   * Refused when the user has not turned it on, when the folder is not in a Git repo, and when the project has no required gate:
   * without a gate nothing but the agents' own accounts would compare the candidates.
   */
  async terms(owner: SessionRow, count: number, operation: string): Promise<ContestTerms> {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const single = 'Leave out "candidates" to start one agent.';
    // Multiplying the cost is the call of the session that answers to the user (D93): a middle-tier agent does not open candidate
    // groups.
    if (owner.role === "agent") throw refuse("Only a Lead can start several candidates for one task.", single);
    if (this.deps.max < 2) throw refuse("Starting several candidates for one task is turned off.", `${single} The user turns it on with: tropero config set delegate.candidates 3`);
    if (!Number.isInteger(count) || count < 2 || count > this.deps.max) throw refuse(`"candidates" must be a whole number from 2 to ${this.deps.max}.`, single);
    const facts = await repoFacts(owner.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so candidates cannot each get a worktree of their own.", single);
    const base = await resolveCommit(owner.cwd, "HEAD");
    if (base === null) throw refuse("Your directory has no commit yet, so candidates have nothing to start from.", single);
    const project = facts.commonDir;
    const gatesAt = (await this.deps.targetTip(owner)) ?? base;
    const declared = await this.deps.declared(project, gatesAt);
    if (!declared.ok) throw refuse(`The project file .tropero/project.json at commit ${gatesAt.slice(0, 10)} cannot be used (${declared.problems.join("; ")}), so there are no gates to compare candidates by.`, `${single} Tell the user about the file.`);
    if (!declared.declaration.gates.some((gate) => gate.required)) {
      throw refuse(
        "This project has no required gate, so tropero has nothing to compare candidates by except their own accounts.",
        `${single} A gate is a command the user declares in .tropero/project.json of a project they have trusted with "tropero trust"; tell the user if several candidates are worth that.`,
      );
    }
    return { project, base, gatesAt, gates: gateSteps(declared.declaration).map((gate) => gate.name) };
  }

  /** The caller must call `launched` once it has tried to open every candidate. */
  open(owner: SessionRow, terms: ContestTerms, title: string, asked: number): ContestRow {
    const contest = this.store.insertContest({ ownerId: owner.id, project: terms.project, title, base: terms.base, gatesAt: terms.gatesAt, asked });
    this.launching.add(contest.id);
    return contest;
  }

  /** If no candidate opened, the group is dropped. */
  launched(contest: ContestRow): void {
    this.launching.delete(contest.id);
    if (this.store.contestEntries(contest.id).length === 0) this.store.voidContest(contest.id);
  }

  /** A candidate in a group without a verdict: changing its task would leave nothing to compare. */
  openContestOf(agentId: SessionId): ContestRow | null {
    const entry = this.store.contestEntryOfSession(agentId);
    const contest = entry ? this.store.getContest(entry.contestId) : null;
    return contest?.state === "open" ? contest : null;
  }


  advance(now: number): void {
    for (const contest of this.store.openContests()) {
      if (this.launching.has(contest.id) || this.judging.has(contest.id)) continue;
      const entries = this.store.contestEntries(contest.id);
      const owner = this.ledger.getSession(contest.ownerId);
      if (!owner || owner.closedAt !== null || entries.length === 0) {
        this.drop(contest);
        continue;
      }
      // The owner is stopped (D102): no command runs for it, and the group is judged when the user lets it run again.
      if (owner.haltedAt !== null) continue;
      if ((this.retries.get(contest.id)?.at ?? 0) > now || this.deps.closing.aborted) continue;
      if (entries.some((entry) => this.ledger.resultForRequest(entry.requestId) === null)) continue;
      const abort = new AbortController();
      const run = this.judge(contest, entries, AbortSignal.any([this.deps.closing, abort.signal]))
        .then(() => void this.retries.delete(contest.id))
        // An abort halfway is not a failed judging.
        .catch((error: unknown) => (abort.signal.aborted ? undefined : this.failed(contest, entries, error, now)))
        .finally(() => this.judging.delete(contest.id));
      this.judging.set(contest.id, { run, abort });
    }
  }

  release(owners: ReadonlySet<SessionId>): void {
    for (const [id, group] of this.judging) {
      const contest = this.store.getContest(id);
      if (contest && owners.has(contest.ownerId)) group.abort.abort();
    }
  }

  /** From here its candidates' results go as ordinary results. */
  private drop(contest: ContestRow): void {
    this.retries.delete(contest.id);
    if (this.store.voidContest(contest.id)) this.deps.touch(contest.ownerId);
  }

  private failed(contest: ContestRow, entries: ContestEntryRow[], error: unknown, now: number): void {
    if (this.deps.closing.aborted) return;
    this.deps.onError(error);
    const failed = (this.retries.get(contest.id)?.failed ?? 0) + 1;
    if (failed < JUDGE_ATTEMPTS) return void this.retries.set(contest.id, { failed, at: now + RETRY_MS });
    // Git or the disk keeps failing: the owner must not wait forever. It gets each result as usual and is told why there is no table.
    const first = entries[0] as ContestEntryRow;
    this.deps.alert(first.requestId, `tropero could not compare the candidates for "${contest.title}" (${messageOf(error)}), so no gate verdicts are attached. Their results follow as ordinary results: compare the branches yourself.`);
    this.drop(contest);
  }

  private async judge(contest: ContestRow, entries: ContestEntryRow[], signal: AbortSignal): Promise<void> {
    const { project } = contest;
    // After every wait on Git or a command: write to the ledger only if the group is still open and the owner still running.
    const mine = () => {
      const owner = this.ledger.getSession(contest.ownerId);
      return !signal.aborted && this.store.getContest(contest.id)?.state === "open" && owner?.closedAt === null;
    };
    await this.deps.isolation.measure();
    // The project was untrusted after delegation: none of its commands run any more (D80), and the table says no gate ran.
    const declared = await this.deps.declared(project, contest.gatesAt);
    const steps = declared.ok ? gateSteps(declared.declaration) : [];
    // Judged in shuffled order: labels A/B/C do not follow the order the agents were opened in.
    const order = [...entries];
    for (let index = order.length - 1; index > 0; index -= 1) {
      const other = randomInt(index + 1);
      [order[index], order[other]] = [order[other] as ContestEntryRow, order[index] as ContestEntryRow];
    }
    const byTree = new Map<string, { requestId: RequestId; passed: boolean; label: string | null }>();
    const judged: Array<Pick<ContestEntryRow, "requestId" | "label" | "outcome" | "detail">> = [];
    let listed = 0;
    for (const entry of order) {
      const result = this.ledger.resultForRequest(entry.requestId);
      const work = result?.work ?? null;
      const out = (outcome: "no_result" | "unread" | "no_commit") => void judged.push({ requestId: entry.requestId, label: null, outcome, detail: {} });
      if (!result || (result.status !== "completed" && result.status !== "partial")) out("no_result");
      else if (!work || work.error !== null || work.head === null) out("unread");
      else if (work.commits === 0) out("no_commit");
      else {
        const tree = await treeOf(project, work.head);
        const stat = await diffStat(project, work.from ?? work.base, work.head);
        let seen = byTree.get(tree);
        const twin = seen !== undefined;
        if (!seen) {
          // One run per tree: two commits with the same tree give the same working folder.
          const failure = await this.deps.gates.run({ project, commit: work.head, steps, label: `candidate-${entry.requestId}`, of: { submissionId: null, requestId: entry.requestId }, signal });
          if (!mine()) return;
          seen = { requestId: entry.requestId, passed: failure === null, label: failure === null ? (LABELS[listed++] as string) : null };
          byTree.set(tree, seen);
        }
        judged.push({
          requestId: entry.requestId,
          label: seen.label,
          outcome: !seen.passed ? "gate_failed" : twin ? "same_as" : "listed",
          detail: { head: work.head, tree, files: stat.files, insertions: stat.insertions, deletions: stat.deletions, ranAs: seen.requestId },
        });
      }
    }
    if (!mine()) return;
    if (this.store.judgeContest(contest.id, judged)) this.deps.touch(contest.ownerId);
  }


  /** Results of a group without a verdict are in neither part: they are held. */
  sort(results: ResultRow[]): { plain: ResultRow[]; judged: Array<{ contest: ContestRow; results: ResultRow[] }> } {
    const plain: ResultRow[] = [];
    const judged = new Map<number, { contest: ContestRow; results: ResultRow[] }>();
    for (const result of results) {
      const contest = this.store.contestOfRequest(result.requestId);
      if (!contest || contest.state === "void") plain.push(result);
      else if (contest.state === "judged") {
        const group = judged.get(contest.id) ?? { contest, results: [] };
        group.results.push(result);
        judged.set(contest.id, group);
      }
    }
    return { plain, judged: [...judged.values()] };
  }

  /** Built from the ledger: delivered again, it is the same table. */
  view(contest: ContestRow): ContestView {
    const entries = this.store.contestEntries(contest.id).map((entry) => {
      const result = this.ledger.resultForRequest(entry.requestId) as ResultRow;
      return { entry, result: this.deps.evidence.view(result) };
    });
    const handleOf = (requestId: RequestId) => entries.find((other) => other.entry.requestId === requestId)?.result.handle ?? requestId;
    /** Each gate's last row is its verdict, even after a re-judging. */
    const verdicts = (requestId: RequestId) => {
      const last = new Map<string, { name: string; required: boolean; verdict: GateRunRow["verdict"]; exitCode: number | null; logPath: string }>();
      for (const run of this.store.gateRunsOfRequest(requestId)) {
        last.delete(run.gate);
        last.set(run.gate, { name: run.gate === SETUP_GATE ? "setup" : run.gate, required: run.required, verdict: run.verdict, exitCode: run.exitCode, logPath: run.logPath });
      }
      return [...last.values()];
    };
    const view: ContestView = { title: contest.title, asked: contest.asked, started: entries.length, base: contest.base, listed: [], left: [] };
    for (const { entry, result } of entries) {
      const ranAs = entry.detail.ranAs ?? entry.requestId;
      if (entry.outcome === "listed" && result.work) {
        view.listed.push({
          label: entry.label as string,
          handle: result.handle,
          ref: result.ref,
          status: result.status,
          branch: result.work.branch,
          commits: result.work.commits,
          files: entry.detail.files ?? 0,
          insertions: entry.detail.insertions ?? 0,
          deletions: entry.detail.deletions ?? 0,
          changed: result.work.changed,
          changedCount: result.work.changedCount,
          outside: result.work.outside,
          outsideCount: result.work.outsideCount,
          lane: result.work.lane,
          gates: verdicts(entry.requestId).map(({ name, required, verdict }) => ({ name, required, verdict })),
          criteria: (result.criteria ?? []).map((claim) => ({ id: claim.id, status: claim.status })),
        });
      } else if (entry.outcome === "same_as") {
        view.left.push({ handle: result.handle, why: `committed exactly the same content as candidate ${entry.label}, so it is not listed twice` });
      } else if (entry.outcome === "gate_failed") {
        const gate = verdicts(ranAs).find((run) => run.required && !passed(run.verdict));
        const what = !gate ? "failed a required gate" : gate.verdict === "timed_out" ? `ran out of time in the required gate "${gate.name}"` : gate.verdict === "error" ? `could not be run through the required gate "${gate.name}"` : `failed the required gate "${gate.name}"${gate.exitCode === null ? "" : ` (exit code ${gate.exitCode})`}`;
        // The command's output is the only thing that says why; the owner reads it in the file, the table does not copy it.
        const how = gate ? `${what}; the command's output is in ${gate.logPath}` : what;
        view.left.push({ handle: result.handle, why: ranAs === entry.requestId ? how : `committed exactly the same content as ${handleOf(ranAs)}, which ${how}` });
      } else if (entry.outcome === "no_commit") {
        view.left.push({ handle: result.handle, why: "committed nothing on its branch" });
      } else if (entry.outcome === "unread") {
        view.left.push({ handle: result.handle, why: `left a branch tropero could not read${result.work?.error ? ` (${result.work.error})` : ""}` });
      } else {
        view.left.push({ handle: result.handle, why: `ended as ${result.status}${result.reason ? ` (${result.reason})` : ""}, with no finished work to compare` });
      }
    }
    view.listed.sort((a, b) => a.label.localeCompare(b.label));
    return view;
  }


  /**
   * A candidate's worktree nobody needs any more, even though its branch is not in the owner's: it is not in the table, or the owner
   * merged another candidate of the group (D91). Its commit is kept at the ref saved on removal (D72).
   */
  async released(agentId: SessionId, worktree: WorktreeRow): Promise<boolean> {
    const entry = this.store.contestEntryOfSession(agentId);
    if (!entry || entry.outcome === null) return false;
    if (entry.outcome !== "listed") return true;
    const tip = worktree.target === null ? null : await resolveCommit(worktree.project, worktree.target);
    if (tip === null) return false;
    for (const other of this.store.contestEntries(entry.contestId)) {
      if (other.requestId !== entry.requestId && other.outcome === "listed" && other.detail.head && (await isAncestor(worktree.project, other.detail.head, tip))) return true;
    }
    return false;
  }
}

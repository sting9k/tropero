import { existsSync } from "node:fs";
import path from "node:path";
import { TroperoError, isTroperoError, type SessionId } from "@tropero/core";
import { addWorktree, changedPaths, commitsAhead, currentBranch, mergeBase, repoFacts, resolveCommit, treeState, underPrefix, withPrefix } from "@tropero/git";
import type { Ledger, ResultWork, SessionRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import type { Declared } from "@tropero/project";
import { laneOutside } from "./lanes.ts";

const LISTED_PATHS = 20;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface Place {
  worktree: WorktreeRow;
  cwd: string;
  setup: string | null;
  ownerDirty: number;
}

export interface IsolationDeps {
  ledger: Ledger;
  dir: string | null;
  root(project: string): Promise<string>;
  freeName(project: string, root: string, wanted: string): Promise<string>;
  /** Read at the head of the user's target branch, not the agent owner's branch (D74). */
  declaredFor(worktree: WorktreeRow): Promise<Declared | null>;
  discard(worktree: WorktreeRow): void;
}

/**
 * An agent's own worktree (D78, D90): created at delegation, its branch measured when the result arrives. Removal goes the same
 * way as an assignment's worktree, in `Work`. An isolated agent's lane is measured on what it committed to its branch; anything
 * uncommitted is not on the branch and is listed apart. Paths are relative to the agent's working directory, like the lane.
 */
export class Isolation {
  private readonly deps: IsolationDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  /** Worktrees this process is creating: the sweep must not treat them as leftovers of a dead process. */
  private readonly creating = new Set<number>();

  constructor(deps: IsolationDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
  }

  /**
   * Decided with a few `stat` calls, not Git: it only decides whether the `isolation` parameter is in the schema, and that is asked
   * on every tool list. The real call still asks Git.
   */
  offered(cwd: string): boolean {
    if (this.deps.dir === null) return false;
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      if (existsSync(path.join(dir, ".git"))) return true;
      if (path.dirname(dir) === dir) return false;
    }
  }

  isCreating(worktreeId: number): boolean {
    return this.creating.has(worktreeId);
  }

  /**
   * Grows from the owner's current commit, on branch `tropero/<agent name>`. On failure throws `invalid_request`; the half-made
   * folder, branch and ledger row are removed in the background. `at`: a commit already read, so every candidate of a group grows
   * from the same place even if the owner commits meanwhile (D91).
   */
  async create(owner: SessionRow, handle: string, operation: string, at: string | null = null): Promise<Place> {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const without = 'Leave out "isolation" to start the agent in your own directory, or tell the user.';
    if (this.deps.dir === null) throw refuse("Worktrees are turned off on this machine, so an agent cannot get one of its own.", without);
    const facts = await repoFacts(owner.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so an agent cannot get a worktree of its own.", without);
    const base = at ?? (await resolveCommit(owner.cwd, "HEAD"));
    if (base === null) throw refuse("Your directory has no commit yet, so a worktree has nothing to start from.", without);
    const branch = await currentBranch(owner.cwd);
    const project = facts.commonDir;
    const root = await this.deps.root(project);
    const name = await this.deps.freeName(project, root, handle);
    const worktree = this.store.insertWorktree({ project, name, path: path.join(root, name), branch: `tropero/${name}`, base, target: branch === null ? null : `refs/heads/${branch}` });
    this.creating.add(worktree.id);
    try {
      await addWorktree(project, { path: worktree.path, branch: worktree.branch, base, reason: `tropero: worktree of ${handle}` });
      const cwd = withPrefix(worktree.path, facts.prefix);
      if (!existsSync(cwd)) throw new Error(`your directory ${facts.prefix} is not in the commit ${base.slice(0, 10)} your checkout is at: commit it first`);
      const declared = await this.deps.declaredFor(worktree);
      const mine = await treeState(facts.toplevel);
      return { worktree, cwd, setup: declared?.ok ? declared.declaration.worktree.setup : null, ownerDirty: mine.modified.length + mine.conflicted.length + mine.untracked.length };
    } catch (error) {
      this.drop(worktree);
      throw isTroperoError(error) ? error : refuse(`tropero could not create a worktree for the agent: ${messageOf(error)}.`, without);
    }
  }

  /** Runs in the transaction that records the session. */
  bind(place: Place, sessionId: SessionId): void {
    this.store.readyWorktree(place.worktree.id, sessionId);
  }

  /** On failure the new worktree is removed: nobody did anything in it. */
  opened(place: Place, session: SessionRow | null): void {
    if (session === null) this.drop(place.worktree);
    else this.creating.delete(place.worktree.id);
  }

  /**
   * In the background, in its turn in the repo's removal queue. The caller does not wait: a removal ahead of it can take minutes,
   * and the failed `delegate_agent` call, with the stop that waits on it, has nothing to wait for.
   */
  private drop(worktree: WorktreeRow): void {
    this.creating.delete(worktree.id);
    this.deps.discard(worktree);
  }

  placeOf(sessionId: SessionId): WorktreeRow | null {
    const worktree = this.store.worktreeOf(sessionId);
    return worktree && worktree.state === "ready" && this.store.assignmentOfWorktree(worktree.id) === null ? worktree : null;
  }

  everOf(sessionId: SessionId): WorktreeRow | null {
    const worktree = this.store.worktreeOf(sessionId);
    return worktree && this.store.assignmentOfWorktree(worktree.id) === null ? worktree : null;
  }

  async loose(sessionId: SessionId): Promise<string[]> {
    const worktree = this.placeOf(sessionId);
    return worktree ? loose(await treeState(worktree.path)) : [];
  }

  /** Never throws: when measuring fails, the figures say why. */
  async measure(): Promise<void> {
    for (const entry of this.store.unmeasuredResults()) {
      const worktree = this.everOf(entry.sessionId);
      if (worktree) this.store.setResultWork(entry.id, await this.read(entry.id, entry.sessionId, worktree));
    }
  }

  private async read(resultId: string, sessionId: SessionId, worktree: WorktreeRow): Promise<ResultWork> {
    const session = this.ledger.getSession(sessionId);
    const cwd = session?.cwd ?? worktree.path;
    const work: ResultWork = { branch: worktree.branch, path: cwd, base: worktree.base, head: null, commits: 0, changed: [], changedCount: 0, outside: [], outsideCount: 0, uncommitted: [], uncommittedCount: 0, error: null };
    try {
      if (worktree.state !== "ready") throw new Error("its worktree was removed before tropero read its branch");
      const head = await resolveCommit(worktree.project, `refs/heads/${worktree.branch}`);
      if (head === null) throw new Error(`the branch ${worktree.branch} no longer exists`);
      work.head = head;
      // The agent may have merged its owner's branch into its own: its own part counts from the common ancestor, not from where it grew.
      const tip = worktree.target === null ? null : await resolveCommit(worktree.project, worktree.target);
      const from = (tip === null ? null : await mergeBase(worktree.project, tip, head)) ?? worktree.base;
      work.from = from;
      work.commits = await commitsAhead(worktree.project, from, head);
      const inside = path.relative(worktree.path, cwd).split(path.sep).join("/");
      const prefix = inside === "" ? "" : `${inside}/`;
      const result = this.ledger.getResult(resultId);
      const lane = (result ? this.ledger.getRequest(result.requestId)?.brief?.writes : null) ?? null;
      const changed: string[] = [];
      const outside: string[] = [];
      for (const file of new Set((await changedPaths(worktree.project, from, head)).map((entry) => entry.path))) {
        const local = underPrefix(file, prefix);
        const shown = local ?? path.posix.relative(inside, file);
        changed.push(shown);
        if (local === null || lane === null || laneOutside([local], lane) !== null) outside.push(shown);
      }
      [work.changed, work.changedCount] = [changed.slice(0, LISTED_PATHS), changed.length];
      [work.outside, work.outsideCount] = [outside.slice(0, LISTED_PATHS), outside.length];
      if (existsSync(worktree.path)) {
        const left = loose(await treeState(worktree.path));
        [work.uncommitted, work.uncommittedCount] = [left.slice(0, LISTED_PATHS), left.length];
      }
    } catch (error) {
      work.error = messageOf(error);
    }
    return work;
  }
}

function loose(state: { modified: string[]; conflicted: string[]; untracked: string[] }): string[] {
  return [...state.modified.map((file) => `changed, not committed: ${file}`), ...state.conflicted.map((file) => `in conflict: ${file}`), ...state.untracked.map((file) => `not tracked: ${file}`)];
}

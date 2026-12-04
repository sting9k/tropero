import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { currentBranch, hasSubmodules, hiddenFiles, isAncestor, resolveCommit, treeState, worktreeAt } from "./repo.ts";
import { git, runGit } from "./run.ts";

export interface NewWorktree {
  path: string;
  branch: string;
  base: string;
  reason: string;
}

/** D71. Calling again after a crash midway creates nothing more: a worktree at that path on that branch counts as done. */
export async function addWorktree(repo: string, spec: NewWorktree): Promise<void> {
  if ((await worktreeAt(repo, spec.path))?.branch === spec.branch) return;
  await mkdir(path.dirname(spec.path), { recursive: true });
  await git(repo, ["worktree", "add", "--quiet", "--lock", "--reason", spec.reason, "-b", spec.branch, spec.path, spec.base], { timeoutMs: 300_000 });
}

/**
 * Where the person's commands run on a candidate commit (D74); created when missing. Tracked files go back to that commit and untracked
 * ones are removed; ignored files (for example `node_modules/`) stay between runs so the next run need not rebuild. No branch points here: nothing can be lost.
 */
export async function checkoutDetached(repo: string, spec: { path: string; commit: string; reason: string }): Promise<void> {
  let listed = await worktreeAt(repo, spec.path);
  if (listed && !existsSync(spec.path)) {
    // The directory was removed outside tropero: drop the old registration and create it again.
    await runGit(repo, ["worktree", "unlock", spec.path], { allow: [128] });
    await git(repo, ["worktree", "remove", spec.path]);
    listed = null;
  }
  if (!listed) {
    if (existsSync(spec.path)) throw new Error(`${spec.path} exists but is not a worktree of this repository`);
    await mkdir(path.dirname(spec.path), { recursive: true });
    await git(repo, ["worktree", "add", "--quiet", "--lock", "--reason", spec.reason, "--detach", spec.path, spec.commit], { timeoutMs: 300_000 });
    return;
  }
  if (listed.branch !== null) throw new Error(`${spec.path} has the branch ${listed.branch} open: it is not a checkout tropero may reset`);
  await git(spec.path, ["checkout", "--quiet", "--force", "--detach", spec.commit], { timeoutMs: 300_000 });
  await git(spec.path, ["clean", "--quiet", "-f", "-d"], { timeoutMs: 300_000 });
}

export function isRebuildable(file: string, rebuildable: readonly string[]): boolean {
  return rebuildable.some((entry) => {
    // A bare directory name ("node_modules/") matches at any depth; a path with `/` inside counts from the repository root.
    if (!entry.slice(0, -1).includes("/") && entry.endsWith("/")) return `/${file}`.includes(`/${entry}`);
    return file === entry || (entry.endsWith("/") && file.startsWith(entry));
  });
}

/** A concrete path, not a pattern that matches everything. */
export function validRebuildable(entry: string): boolean {
  return entry !== "" && !/[*?[\]\\]/.test(entry) && !entry.startsWith("/") && !entry.split("/").some((part) => part === ".." || part === ".") && entry !== "/";
}

/** All arrays empty and `unmerged` false: removing loses nothing. */
export interface RemovalFindings {
  present: boolean;
  head: string | null;
  modified: string[];
  conflicted: string[];
  untracked: string[];
  ignored: string[];
  hidden: string[];
  submodules: boolean;
  strayHead: string | null;
  unmerged: boolean;
}

export interface RemovalQuestion {
  path: string;
  branch: string;
  target: string | null;
  rebuildable: readonly string[];
}

/** Read only (D72). */
export async function inspectRemoval(repo: string, question: RemovalQuestion): Promise<RemovalFindings> {
  const findings: RemovalFindings = { present: false, head: null, modified: [], conflicted: [], untracked: [], ignored: [], hidden: [], submodules: false, strayHead: null, unmerged: false };
  const listed = await worktreeAt(repo, question.path);
  // The directory is there but the repository does not list it: nothing inside can be checked, so it cannot count as empty.
  if (!listed && existsSync(question.path)) throw new Error(`${question.path} exists but is not a worktree of this repository`);
  if (!listed || !existsSync(question.path)) {
    // The directory is gone (removed outside tropero): only the branch is left to check.
    findings.head = await resolveCommit(repo, `refs/heads/${question.branch}`);
  } else {
    findings.present = true;
    const state = await treeState(question.path);
    findings.modified = state.modified;
    findings.conflicted = state.conflicted;
    findings.untracked = state.untracked;
    findings.ignored = state.ignored.filter((file) => !isRebuildable(file, question.rebuildable));
    findings.hidden = await hiddenFiles(question.path);
    findings.submodules = await hasSubmodules(question.path);
    const branch = await currentBranch(question.path);
    if (branch !== question.branch) findings.strayHead = branch ?? "(detached)";
    // With a stray HEAD the work may be in either place: check the commit checked out, since that is what is lost when the directory goes.
    findings.head = findings.strayHead === null ? await resolveCommit(repo, `refs/heads/${question.branch}`) : await resolveCommit(question.path, "HEAD");
  }
  if (findings.head !== null) findings.unmerged = question.target === null || !(await isAncestor(repo, findings.head, question.target));
  return findings;
}

export function nothingLost(findings: RemovalFindings): boolean {
  return blockers(findings).length === 0 && !findings.unmerged;
}

/** What a keep ref cannot save: only the person can decide to drop it. */
export function blockers(findings: RemovalFindings): string[] {
  return [
    ...findings.modified.map((file) => `changed, not committed: ${file}`),
    ...findings.conflicted.map((file) => `in conflict: ${file}`),
    ...findings.untracked.map((file) => `not tracked: ${file}`),
    ...findings.ignored.map((file) => `ignored by Git, and not listed as rebuildable: ${file}`),
    ...findings.hidden.map((file) => `hidden from git status (skip-worktree or assume-unchanged): ${file}`),
    ...(findings.submodules ? ["the worktree has submodules, which Git removes only by force"] : []),
    ...(findings.strayHead !== null ? [`HEAD is on ${findings.strayHead}, not on the branch of this worktree`] : []),
  ];
}

export interface Removal {
  path: string;
  branch: string;
  head: string | null;
  keepRef: string | null;
  deleteBranch: boolean;
  force: boolean;
}

/**
 * D72. Without `force`, Git itself refuses when a change slipped past the inspection. Afterwards the directory must be gone and no longer
 * listed; otherwise this throws and the branch is not touched.
 */
export async function removeWorktree(repo: string, removal: Removal): Promise<string | null> {
  const kept = removal.keepRef !== null && removal.head !== null ? await keep(repo, removal.keepRef, removal.head) : null;
  if (await worktreeAt(repo, removal.path)) {
    await runGit(repo, ["worktree", "unlock", removal.path], { allow: [128] });
    // When the directory was removed outside tropero this only clears that worktree's registration; the person's other worktrees are untouched.
    await git(repo, ["worktree", "remove", ...(removal.force ? ["--force"] : []), removal.path], { timeoutMs: 300_000 });
  }
  if (existsSync(removal.path) || (await worktreeAt(repo, removal.path))) {
    throw new Error(`the worktree at ${removal.path} is still there after git worktree remove`);
  }
  if (removal.deleteBranch && removal.head !== null && (await resolveCommit(repo, `refs/heads/${removal.branch}`)) !== null) {
    // Compare-and-delete: if the branch got a new commit since the inspection, this fails and the branch stays.
    await git(repo, ["update-ref", "-d", `refs/heads/${removal.branch}`, removal.head]);
  }
  return kept;
}

/**
 * Creates the ref, or moves it forward when it already holds an ancestor (a removal left it and the agent was then continued).
 * A ref that holds something else is not touched: this commit is kept under a ref next to it, named after the commit.
 */
async function keep(repo: string, ref: string, head: string): Promise<string> {
  const held = await resolveCommit(repo, ref);
  if (held === head) return ref;
  const message = ["-m", "tropero: keep work of a removed worktree"];
  // No old value: create only if the ref is missing. An old value: write only if the ref still holds it.
  if (held === null || (await isAncestor(repo, held, head))) {
    await git(repo, ["update-ref", ...message, ref, head, held ?? ""]);
    return ref;
  }
  const beside = `${ref}-${head.slice(0, 12)}`;
  if ((await resolveCommit(repo, beside)) !== head) await git(repo, ["update-ref", ...message, beside, head, ""]);
  return beside;
}

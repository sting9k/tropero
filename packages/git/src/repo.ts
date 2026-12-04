import { realpath } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { GitError, fields, git, runGit } from "./run.ts";

/**
 * Every symlink followed, even when the last part does not exist yet: Git records worktrees by their real path, so two spellings
 * of one directory must compare equal. On macOS: `/var/folders/x/new` → `/private/var/folders/x/new`.
 */
export async function canonicalPath(target: string): Promise<string> {
  const absolute = path.resolve(target);
  const missing: string[] = [];
  for (let at = absolute; ; at = path.dirname(at)) {
    try {
      return path.join(await realpath(at), ...missing);
    } catch {
      if (path.dirname(at) === at) return absolute;
      missing.unshift(path.basename(at));
    }
  }
}

export interface RepoFacts {
  commonDir: string;
  toplevel: string;
  prefix: string;
}

/** `null` outside any Git repository, or inside `.git`. */
export async function repoFacts(directory: string): Promise<RepoFacts | null> {
  const result = await runGit(directory, ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel", "--show-prefix"], { allow: [128] }).catch(() => null);
  if (!result || result.code !== 0) return null;
  const [commonDir, toplevel, prefix] = result.stdout.split("\n");
  if (!commonDir || !toplevel) return null;
  return { commonDir, toplevel, prefix: prefix ?? "" };
}

/**
 * `null` when the ref is missing or not a commit (Git exits 1). Any other failure (not a repository, a broken one) throws:
 * reading it as "no such ref" would leave a branch in place that the ledger records as deleted.
 */
export async function resolveCommit(repo: string, ref: string): Promise<string | null> {
  const result = await runGit(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

export async function currentBranch(directory: string): Promise<string | null> {
  const result = await runGit(directory, ["symbolic-ref", "--quiet", "--short", "HEAD"], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

export async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  return (await runGit(repo, ["merge-base", "--is-ancestor", ancestor, descendant], { allow: [1] })).code === 0;
}

export async function treeOf(repo: string, commit: string): Promise<string> {
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
}

/** Read from the object store, never from a working directory. */
export async function fileAt(repo: string, commit: string, file: string): Promise<string | null> {
  const result = await runGit(repo, ["cat-file", "blob", `${commit}:${file}`], { allow: [128] });
  return result.code === 0 ? result.stdout : null;
}

export interface Worktree {
  path: string;
  head: string | null;
  branch: string | null;
  locked: boolean;
}

/** Also when `directory` is written through a symlink. */
export async function worktreeAt(repo: string, directory: string): Promise<Worktree | null> {
  const wanted = await canonicalPath(directory);
  for (const worktree of await listWorktrees(repo)) if (worktree.path === wanted || (await canonicalPath(worktree.path)) === wanted) return worktree;
  return null;
}

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const list = () => runGit(repo, ["worktree", "list", "--porcelain", "-z"]);
  // While another Git command removes a worktree, listing can read its half-deleted entry and die (measured on Git 2.54:
  // "failed to read '.git/worktrees/<name>/locked'", once in 1 500). The state lasts milliseconds: read once more.
  const out = (
    await list().catch(async (error: unknown) => {
      if (!(error instanceof GitError) || error.code !== 128) throw error;
      await delay(50);
      return list();
    })
  ).stdout;
  const found: Worktree[] = [];
  let current: Worktree | null = null;
  // Each worktree is a group of fields; groups are separated by an empty field.
  for (const field of out.split("\0")) {
    if (field === "") {
      current = null;
      continue;
    }
    const [key, ...rest] = field.split(" ");
    const value = rest.join(" ");
    if (key === "worktree") found.push((current = { path: value, head: null, branch: null, locked: false }));
    else if (!current) continue;
    else if (key === "HEAD") current.head = value;
    else if (key === "branch") current.branch = value.replace(/^refs\/heads\//, "");
    else if (key === "locked") current.locked = true;
  }
  return found;
}

export interface TreeState {
  modified: string[];
  conflicted: string[];
  untracked: string[];
  ignored: string[];
}

export async function treeState(directory: string): Promise<TreeState> {
  const out = (await runGit(directory, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignored=matching"])).stdout;
  const state: TreeState = { modified: [], conflicted: [], untracked: [], ignored: [] };
  const entries = out.split("\0");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] as string;
    const kind = entry[0];
    // "1 XY sub mH mI mW hH hI path": eight fields before the path; "2 …" adds a score and puts the original path in the next field.
    if (kind === "1") state.modified.push(entry.split(" ").slice(8).join(" "));
    else if (kind === "2") {
      state.modified.push(entry.split(" ").slice(9).join(" "));
      index += 1;
    } else if (kind === "u") state.conflicted.push(entry.split(" ").slice(10).join(" "));
    else if (kind === "?") state.untracked.push(entry.slice(2));
    else if (kind === "!") state.ignored.push(entry.slice(2));
  }
  return state;
}

/** Changes to files with skip-worktree or assume-unchanged do not show in `status`. */
export async function hiddenFiles(directory: string): Promise<string[]> {
  const hidden: string[] = [];
  // `-v`: lower case is assume-unchanged, `S` is skip-worktree; with `-z` each entry is "<flag> <path>".
  for (const entry of fields((await runGit(directory, ["ls-files", "-v", "-z"])).stdout)) {
    const tag = entry[0] as string;
    if (tag === "S" || tag !== tag.toUpperCase()) hidden.push(entry.slice(2));
  }
  return hidden;
}

/** A worktree with submodules can only be removed with `--force`. */
export async function hasSubmodules(directory: string): Promise<boolean> {
  // Mode 160000 in the index is a gitlink.
  return fields((await runGit(directory, ["ls-files", "--stage", "-z"])).stdout).some((entry) => entry.startsWith("160000 "));
}

export interface ChangedPath {
  status: string;
  path: string;
}

/** Renames are not paired (D78): a moved file counts at both its old and its new place. */
export async function changedPaths(repo: string, base: string, head: string): Promise<ChangedPath[]> {
  const parts = fields((await runGit(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", "--end-of-options", base, head])).stdout);
  const changed: ChangedPath[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) changed.push({ status: parts[index] as string, path: parts[index + 1] as string });
  return changed;
}

export async function mergeBase(repo: string, a: string, b: string): Promise<string | null> {
  const result = await runGit(repo, ["merge-base", "--end-of-options", a, b], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

export async function commitsAhead(repo: string, base: string, head: string): Promise<number> {
  return Number(await git(repo, ["rev-list", "--count", "--end-of-options", `${base}..${head}`]));
}

export interface DiffStat {
  files: number;
  insertions: number;
  deletions: number;
}

export async function diffStat(repo: string, base: string, head: string): Promise<DiffStat> {
  const stat: DiffStat = { files: 0, insertions: 0, deletions: 0 };
  // Each entry is "<added>\t<removed>\t<path>"; binary files show "-".
  for (const entry of fields((await runGit(repo, ["diff-tree", "-r", "-z", "--no-renames", "--numstat", "--end-of-options", base, head])).stdout)) {
    const [added, removed] = entry.split("\t");
    stat.files += 1;
    stat.insertions += Number(added) || 0;
    stat.deletions += Number(removed) || 0;
  }
  return stat;
}

export function underPrefix(file: string, prefix: string): string | null {
  if (prefix === "") return file;
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
}

export function withPrefix(toplevel: string, prefix: string): string {
  return prefix === "" ? toplevel : path.join(toplevel, prefix);
}

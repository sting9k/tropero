import { fields, git, runGit } from "./run.ts";
import { isAncestor, listWorktrees, resolveCommit, treeOf, treeState } from "./repo.ts";

export type Candidate =
  | { kind: "ready"; commit: string; tree: string; merged: boolean }
  | { kind: "base_moved"; conflicts: string[] }
  | { kind: "conflict"; files: string[] };

export interface CandidateSpec {
  target: string;
  head: string;
  mode: "ff" | "merge";
  message: string;
}

/**
 * Builds the candidate commit of a submission (D75). No ref, index or file changes: `merge-tree` and `commit-tree` only write objects.
 * Both SHAs must be real commits: exit code 1 of `merge-tree` does not only mean a conflict.
 */
export async function buildCandidate(repo: string, spec: CandidateSpec): Promise<Candidate> {
  for (const commit of [spec.target, spec.head]) {
    if ((await resolveCommit(repo, commit)) !== commit) throw new Error(`${commit} is not a commit of this repository`);
  }
  if (await isAncestor(repo, spec.target, spec.head)) return { kind: "ready", commit: spec.head, tree: await treeOf(repo, spec.head), merged: false };

  const merge = await runGit(repo, ["merge-tree", "--write-tree", "--name-only", "-z", "--end-of-options", spec.target, spec.head], { allow: [1] });
  // First part: the tree's SHA, then (on conflict) the conflicting file names; an empty field separates it from the messages.
  const [tree, ...rest] = merge.stdout.split("\0");
  if (!tree) throw new Error(`git merge-tree gave no tree for ${spec.target} and ${spec.head}`);
  const conflicted = [...new Set(rest.slice(0, rest.indexOf("") === -1 ? rest.length : rest.indexOf("")))];
  if (spec.mode === "ff") return { kind: "base_moved", conflicts: merge.code === 0 ? [] : conflicted };
  if (merge.code !== 0) return { kind: "conflict", files: conflicted };
  const commit = await git(repo, ["commit-tree", tree, "-p", spec.target, "-p", spec.head, "-m", spec.message]);
  return { kind: "ready", commit, tree, merged: true };
}

export type Advance =
  | { kind: "advanced"; checkout: string | null }
  | { kind: "moved"; now: string | null }
  | { kind: "dirty_checkout"; path: string; changes: string[] };

export interface AdvanceSpec {
  branch: string;
  from: string;
  to: string;
  reason: string;
}

/**
 * Moves the target branch to the candidate (D75). Not checked out anywhere: compare-and-set on the ref. Checked out in a clean
 * directory: `merge --ff-only` there, so the person's files move with the ref. Never `update-ref` a checked-out branch: Git accepts it,
 * and that directory then shows the integrated work as a staged deletion.
 */
export async function advanceBranch(repo: string, spec: AdvanceSpec): Promise<Advance> {
  const ref = `refs/heads/${spec.branch}`;
  const now = await resolveCommit(repo, ref);
  if (now !== spec.from) return { kind: "moved", now };
  const open = (await listWorktrees(repo)).filter((worktree) => worktree.branch === spec.branch);
  if (open.length === 0) {
    const updated = await runGit(repo, ["update-ref", "-m", spec.reason, ref, spec.to, spec.from], { allow: [1, 128] });
    return updated.code === 0 ? { kind: "advanced", checkout: null } : { kind: "moved", now: await resolveCommit(repo, ref) };
  }
  const checkout = open[0] as { path: string };
  const state = await treeState(checkout.path);
  const changes = [...state.modified, ...state.conflicted];
  if (changes.length > 0 || open.length > 1) return { kind: "dirty_checkout", path: checkout.path, changes };
  // Untracked files the new commit would overwrite make this command refuse, and nothing changes.
  const merged = await runGit(checkout.path, ["merge", "--ff-only", "--quiet", spec.to], { allow: [1, 128] });
  if (merged.code === 0) return { kind: "advanced", checkout: checkout.path };
  const after = await resolveCommit(repo, ref);
  return after === spec.from ? { kind: "dirty_checkout", path: checkout.path, changes: fields(merged.stderr.replaceAll("\n", "\0")) } : { kind: "moved", now: after };
}

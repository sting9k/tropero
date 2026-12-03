import { fields, git, runGit } from "./run.ts";
import { isAncestor, listWorktrees, resolveCommit, treeOf, treeState } from "./repo.ts";

export type Candidate =
  /** Commit sẽ thành đầu nhánh đích nếu được tích hợp. `merged`: là commit merge do tropero dựng, không phải đầu nhánh của người nộp. */
  | { kind: "ready"; commit: string; tree: string; merged: boolean }
  /** Nhánh đích đã đi tiếp và chế độ là `ff`: người nộp phải tự rebase. `conflicts`: file sẽ xung đột khi làm thế. */
  | { kind: "base_moved"; conflicts: string[] }
  /** Chế độ `merge` và hai bên sửa chồng nhau. */
  | { kind: "conflict"; files: string[] };

export interface CandidateSpec {
  /** Đầu nhánh đích lúc dựng. */
  target: string;
  /** Đầu nhánh được nộp. */
  head: string;
  mode: "ff" | "merge";
  /** Lời của commit merge, khi phải dựng. */
  message: string;
}

/**
 * Dựng commit ứng viên của một lần nộp (D75). Không ref, index hay file nào đổi: `merge-tree` và `commit-tree` chỉ ghi object.
 * Hai SHA phải là commit có thật: mã 1 của `merge-tree` không chỉ có nghĩa là xung đột.
 */
export async function buildCandidate(repo: string, spec: CandidateSpec): Promise<Candidate> {
  for (const commit of [spec.target, spec.head]) {
    if ((await resolveCommit(repo, commit)) !== commit) throw new Error(`${commit} is not a commit of this repository`);
  }
  if (await isAncestor(repo, spec.target, spec.head)) return { kind: "ready", commit: spec.head, tree: await treeOf(repo, spec.head), merged: false };

  const merge = await runGit(repo, ["merge-tree", "--write-tree", "--name-only", "-z", "--end-of-options", spec.target, spec.head], { allow: [1] });
  // Phần đầu: SHA của cây, rồi (khi xung đột) tên các file xung đột; một trường rỗng ngăn với phần thông báo.
  const [tree, ...rest] = merge.stdout.split("\0");
  if (!tree) throw new Error(`git merge-tree gave no tree for ${spec.target} and ${spec.head}`);
  const conflicted = [...new Set(rest.slice(0, rest.indexOf("") === -1 ? rest.length : rest.indexOf("")))];
  if (spec.mode === "ff") return { kind: "base_moved", conflicts: merge.code === 0 ? [] : conflicted };
  if (merge.code !== 0) return { kind: "conflict", files: conflicted };
  const commit = await git(repo, ["commit-tree", tree, "-p", spec.target, "-p", spec.head, "-m", spec.message]);
  return { kind: "ready", commit, tree, merged: true };
}

export type Advance =
  /** Nhánh đích nay trỏ tới ứng viên. `checkout`: thư mục đang mở nhánh đó đã được tiến cùng. */
  | { kind: "advanced"; checkout: string | null }
  /** Nhánh đích không còn ở commit mà ứng viên được dựng trên đó. */
  | { kind: "moved"; now: string | null }
  /** Nhánh đích đang mở ở một thư mục có thay đổi: tiến nó là đụng vào việc dở của người. */
  | { kind: "dirty_checkout"; path: string; changes: string[] };

export interface AdvanceSpec {
  /** Tên ngắn của nhánh đích. */
  branch: string;
  /** Đầu nhánh đích mà ứng viên được dựng trên đó. */
  from: string;
  /** Commit ứng viên. */
  to: string;
  /** Ghi vào reflog. */
  reason: string;
}

/**
 * Tiến nhánh đích tới ứng viên (D75). Nhánh không mở ở đâu: ghi ref, so rồi đổi. Nhánh đang mở ở một thư mục sạch: tiến ngay
 * trong thư mục đó bằng `merge --ff-only`, để file của người đi cùng ref. `update-ref` vào một nhánh đang mở thì Git vẫn nhận,
 * và thư mục đó sẽ thấy việc vừa tích hợp như một lần xoá đã stage: đường đó không bao giờ được đi.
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
  // File chưa theo dõi mà commit mới sẽ ghi đè thì chính lệnh này từ chối, và không gì đổi.
  const merged = await runGit(checkout.path, ["merge", "--ff-only", "--quiet", spec.to], { allow: [1, 128] });
  if (merged.code === 0) return { kind: "advanced", checkout: checkout.path };
  const after = await resolveCommit(repo, ref);
  return after === spec.from ? { kind: "dirty_checkout", path: checkout.path, changes: fields(merged.stderr.replaceAll("\n", "\0")) } : { kind: "moved", now: after };
}

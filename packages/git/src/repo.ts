import { realpath } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { GitError, fields, git, runGit } from "./run.ts";

/**
 * Đường dẫn với mọi symlink đã được đi theo, kể cả khi phần cuối chưa tồn tại: Git ghi worktree theo đường dẫn thật, nên hai
 * cách viết của cùng một thư mục phải so ra bằng nhau. Ví dụ trên macOS: `/var/folders/x/new` → `/private/var/folders/x/new`.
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
  /** Thư mục Git chung của repo, đường dẫn tuyệt đối: giống nhau ở mọi worktree. */
  commonDir: string;
  /** Gốc của checkout chứa thư mục được hỏi. */
  toplevel: string;
  /** Đường từ gốc đó tới thư mục được hỏi, có `/` ở cuối; rỗng khi chính là gốc. */
  prefix: string;
}

/** Thư mục thuộc repo nào; `null` khi không nằm trong repo Git nào (hoặc nằm trong `.git`). */
export async function repoFacts(directory: string): Promise<RepoFacts | null> {
  const result = await runGit(directory, ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel", "--show-prefix"], { allow: [128] }).catch(() => null);
  if (!result || result.code !== 0) return null;
  const [commonDir, toplevel, prefix] = result.stdout.split("\n");
  if (!commonDir || !toplevel) return null;
  return { commonDir, toplevel, prefix: prefix ?? "" };
}

/**
 * SHA của commit mà một ref trỏ tới; `null` khi ref không có hoặc không phải commit (Git thoát với mã 1). Git chết vì lý do khác
 * (thư mục không phải repo, repo hỏng) là lỗi: đọc nó thành "không có ref" là để một nhánh ở lại mà sổ cái ghi là đã xoá.
 */
export async function resolveCommit(repo: string, ref: string): Promise<string | null> {
  const result = await runGit(repo, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

/** Nhánh đang mở ở một checkout; `null` khi HEAD rời. */
export async function currentBranch(directory: string): Promise<string | null> {
  const result = await runGit(directory, ["symbolic-ref", "--quiet", "--short", "HEAD"], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

/** `ancestor` có nằm trong lịch sử của `descendant` không. */
export async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  return (await runGit(repo, ["merge-base", "--is-ancestor", ancestor, descendant], { allow: [1] })).code === 0;
}

export async function treeOf(repo: string, commit: string): Promise<string> {
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
}

/** Nội dung một file ở một commit; `null` khi commit đó không có file. Đọc từ kho object, không từ thư mục làm việc nào. */
export async function fileAt(repo: string, commit: string, file: string): Promise<string | null> {
  const result = await runGit(repo, ["cat-file", "blob", `${commit}:${file}`], { allow: [128] });
  return result.code === 0 ? result.stdout : null;
}

export interface Worktree {
  path: string;
  head: string | null;
  /** Tên ngắn của nhánh đang mở; `null` khi HEAD rời hoặc repo bare. */
  branch: string | null;
  locked: boolean;
}

/** Worktree của repo nằm ở thư mục này, dù thư mục được viết qua một symlink; `null` khi repo không liệt kê nó. */
export async function worktreeAt(repo: string, directory: string): Promise<Worktree | null> {
  const wanted = await canonicalPath(directory);
  for (const worktree of await listWorktrees(repo)) if (worktree.path === wanted || (await canonicalPath(worktree.path)) === wanted) return worktree;
  return null;
}

/** Mọi worktree của repo, kể cả checkout chính. */
export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const list = () => runGit(repo, ["worktree", "list", "--porcelain", "-z"]);
  // Một lệnh Git khác đang gỡ một worktree của repo thì lệnh liệt kê có thể đọc phải mục đăng ký xoá dở và chết (đo trên Git
  // 2.54: "failed to read '.git/worktrees/<tên>/locked'", một lần trong 1 500). Trạng thái đó qua trong vài mili giây: đọc lại một lần.
  const out = (
    await list().catch(async (error: unknown) => {
      if (!(error instanceof GitError) || error.code !== 128) throw error;
      await delay(50);
      return list();
    })
  ).stdout;
  const found: Worktree[] = [];
  let current: Worktree | null = null;
  // Mỗi worktree là một nhóm trường, các nhóm cách nhau bằng một trường rỗng.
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
  /** File đã theo dõi có thay đổi, đã stage hay chưa. */
  modified: string[];
  /** File đang xung đột. */
  conflicted: string[];
  untracked: string[];
  /** File và thư mục bị ignore. Thư mục kết thúc bằng `/`. */
  ignored: string[];
}

/** Trạng thái của một thư mục làm việc. Đường dẫn tính từ gốc checkout. */
export async function treeState(directory: string): Promise<TreeState> {
  const out = (await runGit(directory, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignored=matching"])).stdout;
  const state: TreeState = { modified: [], conflicted: [], untracked: [], ignored: [] };
  const entries = out.split("\0");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] as string;
    const kind = entry[0];
    // "1 XY sub mH mI mW hH hI path": tám trường trước đường dẫn; "2 …" có thêm điểm số và kéo theo đường dẫn gốc ở trường kế.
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

/** File mang cờ skip-worktree hoặc assume-unchanged: thay đổi trên chúng không hiện trong `status`. */
export async function hiddenFiles(directory: string): Promise<string[]> {
  const hidden: string[] = [];
  // `-v`: chữ thường là assume-unchanged, `S` là skip-worktree; `-z` thì mỗi mục là "<cờ> <đường dẫn>".
  for (const entry of fields((await runGit(directory, ["ls-files", "-v", "-z"])).stdout)) {
    const tag = entry[0] as string;
    if (tag === "S" || tag !== tag.toUpperCase()) hidden.push(entry.slice(2));
  }
  return hidden;
}

/** Repo có submodule không: worktree có submodule chỉ gỡ được bằng `--force`. */
export async function hasSubmodules(directory: string): Promise<boolean> {
  // Mode 160000 trong index là một gitlink.
  return fields((await runGit(directory, ["ls-files", "--stage", "-z"])).stdout).some((entry) => entry.startsWith("160000 "));
}

export interface ChangedPath {
  /** `A` thêm, `M` sửa (kể cả đổi mode), `D` xoá, `T` đổi loại. Một lần đổi tên là một `D` và một `A`. */
  status: string;
  /** Tính từ gốc repo. */
  path: string;
}

/** Các đường dẫn khác nhau giữa hai commit, không ghép cặp đổi tên (D78): file bị dời đi được tính ở cả nơi cũ lẫn nơi mới. */
export async function changedPaths(repo: string, base: string, head: string): Promise<ChangedPath[]> {
  const parts = fields((await runGit(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", "--end-of-options", base, head])).stdout);
  const changed: ChangedPath[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) changed.push({ status: parts[index] as string, path: parts[index + 1] as string });
  return changed;
}

/** Tổ tiên chung gần nhất của hai commit; `null` khi không có. */
export async function mergeBase(repo: string, a: string, b: string): Promise<string | null> {
  const result = await runGit(repo, ["merge-base", "--end-of-options", a, b], { allow: [1] });
  return result.code === 0 ? result.stdout.trim() : null;
}

/** Số commit có trong lịch sử của `head` mà không có trong lịch sử của `base`. */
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
  // Mỗi mục "<thêm>\t<bớt>\t<đường dẫn>"; file nhị phân ghi "-".
  for (const entry of fields((await runGit(repo, ["diff-tree", "-r", "-z", "--no-renames", "--numstat", "--end-of-options", base, head])).stdout)) {
    const [added, removed] = entry.split("\t");
    stat.files += 1;
    stat.insertions += Number(added) || 0;
    stat.deletions += Number(removed) || 0;
  }
  return stat;
}

/** Đường dẫn của Git (tính từ gốc repo) có nằm dưới một thư mục con của repo không; trả phần còn lại, hoặc `null`. */
export function underPrefix(file: string, prefix: string): string | null {
  if (prefix === "") return file;
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
}

/** Ghép gốc checkout với prefix thành thư mục làm việc tương ứng trong một worktree khác. */
export function withPrefix(toplevel: string, prefix: string): string {
  return prefix === "" ? toplevel : path.join(toplevel, prefix);
}

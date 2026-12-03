import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { currentBranch, hasSubmodules, hiddenFiles, isAncestor, resolveCommit, treeState, worktreeAt } from "./repo.ts";
import { git, runGit } from "./run.ts";

export interface NewWorktree {
  /** Thư mục của worktree mới, đường dẫn tuyệt đối. */
  path: string;
  /** Nhánh mới, tên ngắn. Phải chưa tồn tại. */
  branch: string;
  /** Commit mà nhánh mọc từ đó. */
  base: string;
  /** Ghi vào khoá của worktree, để `git worktree prune` và người đọc biết nó của ai. */
  reason: string;
}

/**
 * Tạo một worktree trên một nhánh mới (D71). Gọi lại với cùng tham số sau một lần chết giữa chừng thì không tạo gì thêm:
 * worktree đã có ở đúng đường dẫn và đúng nhánh được coi là đã xong.
 */
export async function addWorktree(repo: string, spec: NewWorktree): Promise<void> {
  if ((await worktreeAt(repo, spec.path))?.branch === spec.branch) return;
  await mkdir(path.dirname(spec.path), { recursive: true });
  await git(repo, ["worktree", "add", "--quiet", "--lock", "--reason", spec.reason, "-b", spec.branch, spec.path, spec.base], { timeoutMs: 300_000 });
}

/**
 * Đặt một worktree ở HEAD rời vào đúng một commit: nơi lệnh của người chạy trên commit ứng viên (D74). Chưa có thì tạo.
 * File đã theo dõi về đúng commit đó và file chưa theo dõi bị xoá; file bị ignore (ví dụ `node_modules/`) ở lại giữa các lần,
 * nên lần chạy sau không phải dựng lại từ đầu. Không nhánh nào trỏ vào thư mục này: không gì ở đây có thể mất.
 */
export async function checkoutDetached(repo: string, spec: { path: string; commit: string; reason: string }): Promise<void> {
  let listed = await worktreeAt(repo, spec.path);
  if (listed && !existsSync(spec.path)) {
    // Thư mục đã bị xoá ngoài tropero: bỏ mục đăng ký cũ rồi tạo lại.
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

/** Một đường dẫn bị ignore có thuộc danh sách "dựng lại được" của người không (D74). */
export function isRebuildable(file: string, rebuildable: readonly string[]): boolean {
  return rebuildable.some((entry) => {
    // Tên thư mục trần ("node_modules/") khớp ở mọi độ sâu; đường dẫn có `/` ở giữa thì tính từ gốc repo.
    if (!entry.slice(0, -1).includes("/") && entry.endsWith("/")) return `/${file}`.includes(`/${entry}`);
    return file === entry || (entry.endsWith("/") && file.startsWith(entry));
  });
}

/** Một mục của danh sách "dựng lại được" có nhận được không: đường dẫn cụ thể, không phải mẫu bao hết. */
export function validRebuildable(entry: string): boolean {
  return entry !== "" && !/[*?[\]\\]/.test(entry) && !entry.startsWith("/") && !entry.split("/").some((part) => part === ".." || part === ".") && entry !== "/";
}

/** Thứ sẽ mất nếu worktree bị gỡ ngay lúc này. Mọi mảng rỗng và `unmerged` là `false` thì gỡ không mất gì. */
export interface RemovalFindings {
  /** Thư mục còn là một worktree của repo. */
  present: boolean;
  /** Đầu nhánh của worktree. */
  head: string | null;
  modified: string[];
  conflicted: string[];
  untracked: string[];
  /** Bị ignore và không nằm trong danh sách dựng lại được. */
  ignored: string[];
  /** Mang cờ skip-worktree hoặc assume-unchanged. */
  hidden: string[];
  submodules: boolean;
  /** HEAD không ở nhánh của worktree: nhánh đang mở, hoặc `"(detached)"`. `null` khi đúng nhánh. */
  strayHead: string | null;
  /** Đầu nhánh chưa nằm trong nhánh đích. */
  unmerged: boolean;
}

export interface RemovalQuestion {
  path: string;
  branch: string;
  /** Commit hay ref mà việc trên nhánh phải đã nằm trong đó; `null`: không có nơi nào như thế, mọi commit riêng đều là chưa tích hợp. */
  target: string | null;
  rebuildable: readonly string[];
}

/** Xét một worktree trước khi gỡ (D72). Chỉ đọc. */
export async function inspectRemoval(repo: string, question: RemovalQuestion): Promise<RemovalFindings> {
  const findings: RemovalFindings = { present: false, head: null, modified: [], conflicted: [], untracked: [], ignored: [], hidden: [], submodules: false, strayHead: null, unmerged: false };
  const listed = await worktreeAt(repo, question.path);
  // Thư mục còn đó mà repo không nhận nó: không có cách nào xét thứ bên trong, nên không được coi là trống.
  if (!listed && existsSync(question.path)) throw new Error(`${question.path} exists but is not a worktree of this repository`);
  if (!listed || !existsSync(question.path)) {
    // Thư mục đã mất (người hay agent gỡ ngoài tropero): chỉ còn nhánh để xét.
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
    // HEAD lạc thì việc có thể nằm ở cả hai nơi: xét commit đang mở, vì đó là thứ mất dấu khi thư mục bị gỡ.
    findings.head = findings.strayHead === null ? await resolveCommit(repo, `refs/heads/${question.branch}`) : await resolveCommit(question.path, "HEAD");
  }
  if (findings.head !== null) findings.unmerged = question.target === null || !(await isAncestor(repo, findings.head, question.target));
  return findings;
}

/** Gỡ không mất gì: không cần giữ ref, không cần người. */
export function nothingLost(findings: RemovalFindings): boolean {
  return blockers(findings).length === 0 && !findings.unmerged;
}

/** Những thứ mà một ref lưu không cứu được: chỉ người mới quyết được việc bỏ chúng. */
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
  /** Đầu nhánh lúc xét: nhánh đã đổi từ đó thì không xoá nhánh và không ghi ref lưu sai chỗ. */
  head: string | null;
  /** Ref giữ commit chưa tích hợp; `null` khi không cần giữ. Không bao giờ bị ghi đè bằng một commit không chứa commit nó đang giữ. */
  keepRef: string | null;
  /** Xoá nhánh sau khi gỡ: dùng khi việc đã nằm trong nhánh đích hoặc đã có ref lưu. */
  deleteBranch: boolean;
  /** Người đã duyệt việc bỏ những thứ `blockers` liệt kê. */
  force: boolean;
}

/**
 * Gỡ một worktree (D72). Không `force` thì chính Git từ chối khi còn thay đổi lọt qua bước xét. Sau lệnh, thư mục phải mất
 * và repo không còn liệt kê nó: chưa đúng thế thì ném lỗi, và nhánh không bị đụng tới. Trả về ref đang giữ các commit, hoặc `null`.
 */
export async function removeWorktree(repo: string, removal: Removal): Promise<string | null> {
  const kept = removal.keepRef !== null && removal.head !== null ? await keep(repo, removal.keepRef, removal.head) : null;
  if (await worktreeAt(repo, removal.path)) {
    await runGit(repo, ["worktree", "unlock", removal.path], { allow: [128] });
    // Thư mục đã bị xoá ngoài tropero thì lệnh này chỉ dọn mục đăng ký của đúng worktree đó; worktree khác của người không bị đụng.
    await git(repo, ["worktree", "remove", ...(removal.force ? ["--force"] : []), removal.path], { timeoutMs: 300_000 });
  }
  if (existsSync(removal.path) || (await worktreeAt(repo, removal.path))) {
    throw new Error(`the worktree at ${removal.path} is still there after git worktree remove`);
  }
  if (removal.deleteBranch && removal.head !== null && (await resolveCommit(repo, `refs/heads/${removal.branch}`)) !== null) {
    // So rồi xoá: nhánh đã nhận commit mới từ lúc xét thì lệnh hỏng và nhánh ở lại.
    await git(repo, ["update-ref", "-d", `refs/heads/${removal.branch}`, removal.head]);
  }
  return kept;
}

/**
 * Giữ một commit dưới một ref, và trả về ref đang giữ nó. Ref chưa có thì được tạo. Ref đã có từ một lần gỡ dở mà nhánh đi
 * tiếp từ đó (agent được cho làm tiếp) thì tiến theo. Ref đã có giữ thứ khác thì không bị đụng tới: commit này được giữ dưới
 * một ref cạnh nó, mang tên commit.
 */
async function keep(repo: string, ref: string, head: string): Promise<string> {
  const held = await resolveCommit(repo, ref);
  if (held === head) return ref;
  const message = ["-m", "tropero: keep work of a removed worktree"];
  // Giá trị cũ rỗng: chỉ tạo khi ref chưa có. Có giá trị cũ: chỉ ghi khi ref còn đúng ở đó.
  if (held === null || (await isAncestor(repo, held, head))) {
    await git(repo, ["update-ref", ...message, ref, head, held ?? ""]);
    return ref;
  }
  const beside = `${ref}-${head.slice(0, 12)}`;
  if ((await resolveCommit(repo, beside)) !== head) await git(repo, ["update-ref", ...message, beside, head, ""]);
  return beside;
}

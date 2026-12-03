import { chmod, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { currentBranch, fileAt, resolveCommit } from "./repo.ts";
import { GitError, fields, git, runGit, runRemoteGit } from "./run.ts";

/** Hạn của một lần hỏi máy chủ, và của một lần clone (D101). */
const ASK_REMOTE_MS = 30_000;
const CLONE_MS = 10 * 60_000;
const NEUTRAL = ["-c", "user.name=tropero", "-c", "user.email=tropero@localhost"] as const;

/** Lý do một địa chỉ không được nhận; `null`: địa chỉ có dạng được phép. Ví dụ được phép: `https://host/a.git`, `ssh://git@host/a.git`, `git@host:a/b.git`. */
export function remoteProblem(url: string): string | null {
  if (url !== url.trim() || /[\s\p{Cc}]/u.test(url) || url === "") return "it is empty or has a space or a control character in it";
  if (url.startsWith("-")) return "it starts with a dash, which Git would read as an option";
  // `helper::địa chỉ` chạy một chương trình tên `git-remote-<helper>`.
  if (url.includes("::")) return 'it names a transport helper ("::")';
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) {
    return /^(?:[\w.-]+@)?[\w.-]+:(?!\/)\S+$/.test(url) ? null : 'it is not an "https://" or "ssh://" address, nor of the form "host:path"';
  }
  if (scheme !== "https" && scheme !== "ssh") return `it uses "${scheme}://", and only "https://", "ssh://" and the form "host:path" are taken`;
  // Mật khẩu trong địa chỉ sẽ nằm trong mục duyệt, trong sổ cái và trong cấu hình của repo.
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/i.test(url)) return "it carries a password; Git's credential helper is the place for one";
  return null;
}

export interface RemoteFacts {
  /** Địa chỉ Git thật sự gọi, sau các luật `insteadOf` trong cấu hình của người. */
  url: string;
  /** Commit mà HEAD của máy chủ trỏ tới; `null`: repo ở đó chưa có commit nào. */
  head: string | null;
  /** Nhánh mặc định, tên ngắn; `null` khi máy chủ không nói. */
  branch: string | null;
}

/** Địa chỉ Git thật sự gọi cho `url`, sau các luật `insteadOf` trong cấu hình của người. Không ra mạng. */
export function effectiveUrl(url: string): Promise<string> {
  return git(process.cwd(), ["ls-remote", "--get-url", "--", url]);
}

/** Hỏi máy chủ một repo đang ở đâu, không lấy gì về. Ném `GitError` khi không hỏi được. */
export async function inspectRemote(url: string, options: { signal?: AbortSignal } = {}): Promise<RemoteFacts> {
  const cwd = process.cwd();
  const effective = await effectiveUrl(url);
  const out = (await runRemoteGit(cwd, ["ls-remote", "--symref", "--", url, "HEAD"], { timeoutMs: ASK_REMOTE_MS, ...options })).stdout;
  const head = /^([0-9a-f]{40,64})\tHEAD$/m.exec(out)?.[1] ?? null;
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(out)?.[1] ?? null;
  return { url: effective, head, branch };
}

/** Một repo đã dựng xong trong thư mục tạm cạnh đích, chưa nằm ở đích. */
export interface Built {
  temp: string;
  head: string;
  /** Nhánh đang mở; `null` khi HEAD rời. */
  branch: string | null;
}

export interface BuiltClone extends Built {
  /** File trong repo mà một phiên agent mở ở đó sẽ nạp hoặc chạy theo, mỗi mục một dòng. */
  loaded: string[];
}

/** Thư mục tạm cạnh đích: cùng ổ đĩa, nên đổi tên sang đích là một bước. Quyền của nó là quyền một thư mục mới của người. */
async function beside(target: string): Promise<string> {
  const temp = await mkdtemp(path.join(path.dirname(target), `.${path.basename(target)}.tropero-`));
  await chmod(temp, 0o777 & ~process.umask());
  return temp;
}

/** Điều người gọi muốn biết trong lúc dựng. `started`: thư mục tạm vừa được tạo, trước khi có gì trong đó, để người gọi ghi lại mà dọn nếu tiến trình chết. */
export interface BuildOptions {
  signal?: AbortSignal;
  started?: (temp: string) => void;
}

async function building<T extends Built>(target: string, options: BuildOptions, build: (temp: string) => Promise<Omit<T, "temp">>): Promise<T> {
  const temp = await beside(target);
  try {
    options.started?.(temp);
    return { ...(await build(temp)), temp } as T;
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Dựng một repo mới với một commit rỗng trên `main` (D101): không có commit thì không nhánh nào mọc ra được từ nó. Commit mang
 * danh tính Git của người; máy chưa đặt danh tính thì mang một danh tính trung tính, chỉ cho commit này. Commit không được ký:
 * tiến trình này không có ai để nhập mật khẩu của khoá.
 */
export async function buildNewRepository(target: string, options: BuildOptions = {}): Promise<Built & { identity: "user" | "neutral" }> {
  return building(target, options, async (temp) => {
    await runGit(temp, ["init", "-q", "-b", "main"]);
    const known = async (key: string) => (await runGit(temp, ["config", "--get", key], { allow: [1] })).stdout.trim() !== "";
    const identity = (await known("user.name")) && (await known("user.email")) ? ("user" as const) : ("neutral" as const);
    await runGit(temp, [...(identity === "neutral" ? NEUTRAL : []), "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "Start of the repository"]);
    return { head: await git(temp, ["rev-parse", "HEAD"]), branch: "main", identity };
  });
}

/**
 * Lấy một repo từ xa về thư mục tạm cạnh đích (D101): clone không checkout, đọc cây để biết repo mang những file cấu hình nào,
 * rồi mới checkout. Hook, fsmonitor, bundle URI và submodule đều tắt; LFS không tải gì. Hỏng ở bước nào thì thư mục tạm bị xoá.
 */
export async function buildClone(url: string, target: string, options: BuildOptions = {}): Promise<BuiltClone> {
  const remote = { timeoutMs: CLONE_MS, ...(options.signal ? { signal: options.signal } : {}) };
  return building(target, options, async (temp) => {
    await runRemoteGit(path.dirname(temp), ["clone", "-q", "--no-checkout", "--no-recurse-submodules", "--", url, temp], remote);
    const head = await resolveCommit(temp, "HEAD");
    if (head === null) throw new GitError(["clone", url], null, "", "brought no commit: the repository there is empty");
    const loaded = await loadedFiles(temp, head);
    await runRemoteGit(temp, ["reset", "-q", "--hard", head], remote);
    return { head, branch: await currentBranch(temp), loaded };
  });
}

/**
 * File mà một phiên agent mở trong repo sẽ nạp hoặc chạy theo: cấu hình và lệnh của Claude Code, máy chủ MCP, chỉ dẫn cho agent,
 * submodule, bộ lọc của Git, và khai báo cho tropero. Đọc từ cây của commit, không từ thư mục làm việc.
 */
export async function loadedFiles(repo: string, commit: string): Promise<string[]> {
  const files = fields(await git(repo, ["ls-tree", "-r", "-z", "--name-only", commit]));
  const under = (dir: string) => files.filter((file) => file.startsWith(`${dir}/`)).length;
  const counted = (dir: string, what: string) => (under(dir) > 0 ? [`${dir}/ (${under(dir) === 1 ? "1 file" : `${under(dir)} files`}): ${what}`] : []);
  const one = (file: string, what: string) => (files.includes(file) ? [`${file}: ${what}`] : []);
  const filters: string[] = [];
  for (const file of files.filter((entry) => path.posix.basename(entry) === ".gitattributes")) {
    if (/(^|\s)filter=/m.test((await fileAt(repo, commit, file)) ?? "")) filters.push(`${file}: names a Git filter, which runs a program on checkout if the Git configuration of this machine defines one by that name`);
  }
  return [
    ...counted(".claude", "settings, hooks and commands that Claude Code loads"),
    ...one(".mcp.json", "MCP servers that Claude Code starts"),
    ...one("CLAUDE.md", "instructions an agent reads"),
    ...one("AGENTS.md", "instructions an agent reads"),
    ...one(".gitmodules", "submodules; none was fetched"),
    ...filters,
    ...counted(".tropero", "what the project declares to tropero; nothing in it runs until the project is trusted"),
  ];
}

export type Placement = { placed: true } | { placed: false; why: "taken" };

/**
 * Đưa repo đã dựng sang đích bằng một lần đổi tên: đích hoặc là repo hoàn chỉnh, hoặc không bị chạm. Đích phải chưa có, hoặc là
 * một thư mục rỗng. `taken`: ở đích đã có thứ khác; thư mục tạm còn nguyên cho người gọi xoá.
 */
export async function placeRepository(temp: string, target: string): Promise<Placement> {
  try {
    await rename(temp, target);
    return { placed: true };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTEMPTY" || code === "EEXIST" || code === "ENOTDIR" || code === "EISDIR") return { placed: false, why: "taken" };
    throw error;
  }
}

/** Đích đang là một repo ở đúng commit đó: việc đưa sang đích đã xong ở một lần chạy trước. */
export async function isPlaced(target: string, head: string): Promise<boolean> {
  const there = await stat(path.join(target, ".git")).catch(() => null);
  return there !== null && (await resolveCommit(target, "HEAD").catch(() => null)) === head;
}

/** Đích nhận được một repo mới: chưa có gì ở đó, hoặc là một thư mục rỗng; và thư mục chứa nó đã có. */
export async function targetProblem(target: string): Promise<string | null> {
  const parent = await stat(path.dirname(target)).catch(() => null);
  if (!parent?.isDirectory()) return `the folder that would hold it, ${path.dirname(target)}, does not exist`;
  const there = await stat(target).catch(() => null);
  if (there === null) return null;
  if (!there.isDirectory()) return "a file is there";
  return (await readdir(target)).length === 0 ? null : "the folder there is not empty";
}

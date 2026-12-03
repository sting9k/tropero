import { access, chmod, constants, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { currentBranch, resolveCommit } from "./repo.ts";
import { GitError, fields, git, runGit, runRemoteGit } from "./run.ts";

/** Hạn của một lần hỏi máy chủ, và của một lần clone (D101). */
const ASK_REMOTE_MS = 30_000;
const CLONE_MS = 10 * 60_000;
const NEUTRAL = ["-c", "user.name=tropero", "-c", "user.email=tropero@localhost"] as const;
/** Số file `.gitattributes` có bộ lọc được kể tên; phần còn lại chỉ được đếm. */
const FILTERS_NAMED = 20;

/** Lý do một địa chỉ không được nhận; `null`: địa chỉ có dạng được phép. Ví dụ được phép: `https://host/a.git`, `ssh://git@host/a.git`, `git@host:a/b.git`. */
export function remoteProblem(url: string): string | null {
  // Chỉ ASCII in được: địa chỉ nằm trong mục người duyệt, nên không ký tự nào trong nó được vô hình hay đổi chiều chữ.
  if (url === "" || /[^\x21-\x7e]/.test(url)) return "it is empty, or has a space or a character outside plain ASCII in it";
  if (url.startsWith("-")) return "it starts with a dash, which Git would read as an option";
  // `helper::địa chỉ` chạy một chương trình tên `git-remote-<helper>`.
  if (url.includes("::")) return 'it names a transport helper ("::")';
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) {
    return /^(?:[\w.-]+@)?[\w.-]+:(?!\/)\S+$/.test(url) ? null : 'it is not an "https://" or "ssh://" address, nor of the form "host:path"';
  }
  if (scheme !== "https" && scheme !== "ssh") return `it uses "${scheme}://", and only "https://", "ssh://" and the form "host:path" are taken`;
  // Thứ đứng trước `@` sẽ nằm trong mục duyệt, trong sổ cái và trong cấu hình của repo. Với https nó là tên đăng nhập hoặc một
  // token; ssh cần tên người dùng, và chỉ mật khẩu là không được nhận.
  if (scheme === "https" && /^https:\/\/[^/]*@/i.test(url)) return "it carries a user name, a token or a password; Git's credential helper is the place for those";
  if (/^ssh:\/\/[^/@]*:[^/@]*@/i.test(url)) return "it carries a password; an SSH key is the way to log in";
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

/**
 * Chạy `ask` trong một repo rỗng, tạm, cạnh `target`: Git đọc cấu hình ở đó đúng như `git clone` sẽ đọc khi lấy repo về cạnh đó.
 * Các luật `includeIf "gitdir:…"` của người có hiệu lực như lúc clone; cấu hình riêng của repo nơi tropero đang chạy, hay của repo
 * bao quanh đích, thì không, vì `git clone` cũng không đọc chúng.
 */
async function asIfClonedTo<T>(target: string, ask: (cwd: string) => Promise<T>): Promise<T> {
  const scratch = await beside(target);
  try {
    await runGit(scratch, ["init", "-q"]);
    return await ask(scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const calledFrom = (cwd: string, url: string) => git(cwd, ["ls-remote", "--get-url", "--", url]);

/** Địa chỉ Git thật sự gọi khi lấy `url` về `target`, sau các luật `insteadOf` trong cấu hình của người. Không ra mạng. */
export function effectiveUrl(url: string, target: string): Promise<string> {
  return asIfClonedTo(target, (cwd) => calledFrom(cwd, url));
}

/** Hỏi máy chủ repo sắp được lấy về `target` đang ở đâu, không lấy gì về. Ném `GitError` khi không hỏi được. */
export function inspectRemote(url: string, target: string, options: { signal?: AbortSignal } = {}): Promise<RemoteFacts> {
  return asIfClonedTo(target, async (cwd) => {
    const effective = await calledFrom(cwd, url);
    const out = (await runRemoteGit(cwd, ["ls-remote", "--symref", "--", url, "HEAD"], { timeoutMs: ASK_REMOTE_MS, ...options })).stdout;
    const head = /^([0-9a-f]{40,64})\tHEAD$/m.exec(out)?.[1] ?? null;
    const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(out)?.[1] ?? null;
    return { url: effective, head, branch };
  });
}

/** Một repo đã dựng xong trong thư mục tạm cạnh đích, chưa nằm ở đích. */
export interface Built {
  temp: string;
  head: string;
  /** Nhánh đang mở; `null` khi HEAD rời. */
  branch: string | null;
}

/**
 * Một thứ trong repo mà một phiên agent mở ở đó sẽ nạp hoặc chạy theo. `name` có thể là một đường dẫn do repo đặt: nơi in nó ra
 * phải trích nó. Ví dụ `{ name: "CLAUDE.md", what: "instructions an agent reads" }`.
 */
export interface Loaded {
  name: string;
  what: string;
}

export interface BuiltClone extends Built {
  loaded: Loaded[];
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
 * Thứ mà một phiên agent mở trong repo sẽ nạp hoặc chạy theo: cấu hình và lệnh của Claude Code, máy chủ MCP, chỉ dẫn cho agent,
 * submodule, bộ lọc của Git, và khai báo cho tropero. Đọc từ cây của commit, không từ thư mục làm việc, bằng hai lệnh Git bất kể
 * repo lớn cỡ nào: một lệnh chỉ liệt kê các đường dẫn cần biết, một lệnh tìm bộ lọc trong mọi `.gitattributes`.
 */
export async function loadedFiles(repo: string, commit: string): Promise<Loaded[]> {
  const files = fields(await git(repo, ["ls-tree", "-r", "-z", "--name-only", commit, "--", ".claude", ".tropero", ".mcp.json", "CLAUDE.md", "AGENTS.md", ".gitmodules"]));
  const under = (dir: string) => files.filter((file) => file.startsWith(`${dir}/`)).length;
  const counted = (dir: string, what: string) => (under(dir) > 0 ? [{ name: `${dir}/ (${under(dir) === 1 ? "1 file" : `${under(dir)} files`})`, what }] : []);
  const one = (file: string, what: string) => (files.includes(file) ? [{ name: file, what }] : []);
  // Mỗi mục là `<commit>:<đường dẫn>`. Đầu ra không bị cắt khoảng trắng: tên thư mục do repo đặt, và được giữ đúng từng ký tự.
  const found = await runGit(repo, ["grep", "-lza", "--no-recurse-submodules", "-E", "(^|[[:space:]])filter=", commit, "--", ":(glob)**/.gitattributes"], { allow: [1] });
  const filters = fields(found.stdout).map((entry) => entry.slice(commit.length + 1));
  const unnamed = filters.length - FILTERS_NAMED;
  return [
    ...counted(".claude", "settings, hooks and commands that Claude Code loads"),
    ...one(".mcp.json", "MCP servers that Claude Code starts"),
    ...one("CLAUDE.md", "instructions an agent reads"),
    ...one("AGENTS.md", "instructions an agent reads"),
    ...one(".gitmodules", "submodules; none was fetched"),
    ...filters.slice(0, FILTERS_NAMED).map((name) => ({ name, what: "names a Git filter, which runs a program on checkout if the Git configuration of this machine defines one by that name" })),
    ...(unnamed > 0 ? [{ name: `${unnamed} more ".gitattributes" ${unnamed === 1 ? "file" : "files"}`, what: "the same" }] : []),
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

/**
 * Đích đang là một repo có commit đó: việc đưa sang đích đã xong ở một lần chạy trước. Không so với HEAD: từ lúc ấy người có thể
 * đã commit thêm ở đó.
 */
export async function isPlaced(target: string, head: string): Promise<boolean> {
  const there = await stat(path.join(target, ".git")).catch(() => null);
  return there !== null && (await resolveCommit(target, head).catch(() => null)) === head;
}

/** Đích nhận được một repo mới: chưa có gì ở đó, hoặc là một thư mục rỗng; và thư mục chứa nó đã có, ghi vào được. */
export async function targetProblem(target: string): Promise<string | null> {
  const parent = await stat(path.dirname(target)).catch(() => null);
  if (!parent?.isDirectory()) return `the folder that would hold it, ${path.dirname(target)}, does not exist`;
  const writable = await access(path.dirname(target), constants.W_OK | constants.X_OK).then(() => true, () => false);
  if (!writable) return `the folder that would hold it, ${path.dirname(target)}, cannot be written to`;
  const there = await stat(target).catch(() => null);
  if (there === null) return null;
  if (!there.isDirectory()) return "a file is there";
  return (await readdir(target)).length === 0 ? null : "the folder there is not empty";
}

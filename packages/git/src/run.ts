import { execFile, spawn } from "node:child_process";

/** Sàn phiên bản: `merge-tree --write-tree` có từ 2.38 (D81). */
export const MIN_GIT: readonly [number, number] = [2, 38];

export interface GitOptions {
  /** Hạn giờ của một lệnh. Mặc định 60 giây. */
  timeoutMs?: number;
  /** Trần đầu ra, tính bằng byte. Mặc định 32 MiB. */
  maxBytes?: number;
  /** Mã thoát khác 0 mà người gọi coi là một câu trả lời, không phải lỗi (ví dụ 1 của `merge-base --is-ancestor`). */
  allow?: readonly number[];
  /** Đưa vào stdin. */
  input?: string;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Git thoát với mã không được chờ, hết giờ, hoặc không chạy được. */
export class GitError extends Error {
  readonly args: readonly string[];
  readonly code: number | null;
  readonly stderr: string;

  constructor(args: readonly string[], code: number | null, stderr: string, reason: string) {
    super(`git ${args.join(" ")} ${reason}${stderr ? `: ${stderr}` : ""}`);
    this.name = "GitError";
    this.args = args;
    this.code = code;
    this.stderr = stderr;
  }
}

/**
 * Hai đường mà cấu hình của repo chạy được lệnh trong tiến trình gọi Git: hook và fsmonitor (D81). Một agent ghi được cấu hình
 * dùng chung từ worktree của nó, nên mọi lệnh của tropero tắt cả hai, bất kể repo nói gì.
 */
const HARDENED = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"] as const;

/** Môi trường của tiến trình trừ mọi biến `GIT_*`: chúng đổi repo, index hay danh tính mà lệnh nhìn thấy. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith("GIT_")) env[key] = value;
  // Không hỏi mật khẩu, không ghi index khi chỉ đọc, và thông báo không theo ngôn ngữ của máy.
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
}

/** Chạy một lệnh Git trong `cwd`. Ném `GitError` khi mã thoát không nằm trong `allow`. Đầu ra không bị cắt khoảng trắng. */
export function runGit(cwd: string, args: readonly string[], options: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      [...HARDENED, ...args],
      { cwd, env: cleanEnv(), encoding: "utf8", timeout: options.timeoutMs ?? 60_000, maxBuffer: options.maxBytes ?? 32 * 1024 * 1024, killSignal: "SIGKILL" },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr });
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        const code = typeof failure.code === "number" ? failure.code : null;
        if (code !== null && (options.allow ?? []).includes(code)) return resolve({ code, stdout, stderr });
        const reason = failure.killed ? "did not finish in time" : code === null ? `could not run (${String(failure.code ?? failure.message)})` : `exited with ${code}`;
        reject(new GitError(args, code, stderr.trim(), reason));
      },
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

/**
 * Lệnh nói chuyện với một máy khác (D101): chỉ qua `https` và `ssh`, không lấy bundle từ địa chỉ máy chủ gợi ý, không đi vào
 * submodule. Git sinh tiến trình con cho việc này (`ssh`, `git-remote-https`), nên lệnh chạy trong một nhóm tiến trình riêng và
 * hết giờ hay bị huỷ thì cả nhóm bị dừng.
 */
const REMOTE = ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always", "-c", "transfer.bundleURI=false", "-c", "submodule.recurse=false"] as const;
const REMOTE_OUTPUT_MAX = 1024 * 1024;

export function runRemoteGit(cwd: string, args: readonly string[], options: { timeoutMs: number; signal?: AbortSignal }): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new GitError(args, null, "", "was canceled"));
    // LFS không tải gì về lúc checkout: thứ được lấy là đúng những gì nằm trong repo.
    const child = spawn("git", [...HARDENED, ...REMOTE, ...args], { cwd, env: { ...cleanEnv(), GIT_LFS_SKIP_SMUDGE: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let stopped: string | null = null;
    const stop = (reason: string) => {
      stopped ??= reason;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Nhóm đã thoát.
      }
    };
    const timer = setTimeout(() => stop("did not finish in time"), options.timeoutMs);
    const onAbort = () => stop("was canceled");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout.length < REMOTE_OUTPUT_MAX ? (stdout += chunk) : stop("wrote more than tropero reads")));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-REMOTE_OUTPUT_MAX)));
    const settle = (code: number | null, failure: string | null) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (stopped === null && failure === null && code === 0) return resolve({ code: 0, stdout, stderr });
      reject(new GitError(args, code, stderr.trim(), stopped ?? failure ?? `exited with ${code}`));
    };
    child.on("error", (error) => settle(null, `could not run (${error.message})`));
    child.on("close", (code) => settle(code, null));
  });
}

/** stdout của một lệnh, bỏ khoảng trắng hai đầu. */
export async function git(cwd: string, args: readonly string[], options: GitOptions = {}): Promise<string> {
  return (await runGit(cwd, args, options)).stdout.trim();
}

/** Tách một đầu ra dạng `-z`. */
export function fields(out: string): string[] {
  return out.split("\0").filter((field) => field !== "");
}

export interface GitVersion {
  major: number;
  minor: number;
  raw: string;
  /** Đủ cho mọi lệnh tropero dùng. */
  supported: boolean;
}

/** Bản Git trên máy; `null` khi không chạy được `git`. */
export async function gitVersion(): Promise<GitVersion | null> {
  try {
    const raw = await git(process.cwd(), ["--version"]);
    const match = /(\d+)\.(\d+)/.exec(raw);
    if (!match) return null;
    const [major, minor] = [Number(match[1]), Number(match[2])];
    return { major, minor, raw, supported: major > MIN_GIT[0] || (major === MIN_GIT[0] && minor >= MIN_GIT[1]) };
  } catch {
    return null;
  }
}

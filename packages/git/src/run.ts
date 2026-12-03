import { execFile } from "node:child_process";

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

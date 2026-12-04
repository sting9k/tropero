import { execFile, spawn } from "node:child_process";

/** `merge-tree --write-tree` exists since 2.38 (D81). */
export const MIN_GIT: readonly [number, number] = [2, 38];

export interface GitOptions {
  timeoutMs?: number;
  maxBytes?: number;
  allow?: readonly number[];
  input?: string;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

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
 * The two ways a repository's configuration runs commands inside the calling process: hooks and fsmonitor (D81). An agent can write
 * the shared configuration from its worktree, so every tropero command turns both off, whatever the repository says.
 */
const HARDENED = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"] as const;

/** Every `GIT_*` variable is removed: they change the repository, index or identity a command sees. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith("GIT_")) env[key] = value;
  // No password prompt, no index write on a read, and messages not in the machine's language.
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
}

/** Output is not trimmed. */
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
 * Commands that talk to another machine (D101): `https` and `ssh` only, no bundle from a server's hint, no submodules.
 * Git spawns children for this (`ssh`, `git-remote-https`), so the command runs in its own process group and the whole group is stopped on timeout or cancel.
 */
const REMOTE = ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always", "-c", "transfer.bundleURI=false", "-c", "submodule.recurse=false"] as const;
const REMOTE_OUTPUT_MAX = 1024 * 1024;

export function runRemoteGit(cwd: string, args: readonly string[], options: { timeoutMs: number; signal?: AbortSignal }): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new GitError(args, null, "", "was canceled"));
    // LFS downloads nothing at checkout: what is fetched is exactly what is in the repository.
    const child = spawn("git", [...HARDENED, ...REMOTE, ...args], { cwd, env: { ...cleanEnv(), GIT_LFS_SKIP_SMUDGE: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let stopped: string | null = null;
    const stop = (reason: string) => {
      stopped ??= reason;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already exited.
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

export async function git(cwd: string, args: readonly string[], options: GitOptions = {}): Promise<string> {
  return (await runGit(cwd, args, options)).stdout.trim();
}

export function fields(out: string): string[] {
  return out.split("\0").filter((field) => field !== "");
}

export interface GitVersion {
  major: number;
  minor: number;
  raw: string;
  supported: boolean;
}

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

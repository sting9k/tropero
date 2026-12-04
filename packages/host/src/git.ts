import { execFileSync } from "node:child_process";

/**
 * Runs git synchronously and returns stdout; throws with stderr when git fails. Only for locating a project (D81): every other
 * Git command of tropero goes through `@tropero/git` and does not block the event loop. The directory asked about may have been
 * chosen by a session before the project is trusted: the command runs no hook and no fsmonitor of that repository, and a Git that
 * does not answer is stopped after 10 seconds instead of freezing the whole process.
 */
export function git(cwd: string, args: string[]): string {
  try {
    const hardened = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args];
    return execFileSync("git", hardened, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000, killSignal: "SIGKILL" }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer }).stderr;
    const detail = stderr ? String(stderr).trim() : String((error as Error).message);
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

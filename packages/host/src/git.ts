import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Chạy git, trả stdout. Ném lỗi kèm stderr khi git thất bại. */
export function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer }).stderr;
    const detail = stderr ? String(stderr).trim() : String((error as Error).message);
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

/** Thay đổi chưa commit, kể cả file chưa theo dõi. Rỗng nghĩa là sạch. */
export function uncommittedChanges(directory: string): string[] {
  if (!existsSync(directory)) return [];
  const out = git(directory, ["status", "--porcelain", "--untracked-files=all"]);
  return out === "" ? [] : out.split("\n");
}

export function branchExists(repoPath: string, branch: string): boolean {
  try {
    git(repoPath, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

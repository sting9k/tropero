import { execFileSync } from "node:child_process";

/**
 * Chạy git đồng bộ, trả stdout; ném lỗi kèm stderr khi git thất bại. Chỉ để định vị dự án lúc khởi động (D81):
 * mọi lệnh Git khác của tropero đi qua `@tropero/git`, có hạn giờ và không chặn vòng sự kiện.
 */
export function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer }).stderr;
    const detail = stderr ? String(stderr).trim() : String((error as Error).message);
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
}

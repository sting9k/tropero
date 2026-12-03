import { execFileSync } from "node:child_process";

/**
 * Chạy git đồng bộ, trả stdout; ném lỗi kèm stderr khi git thất bại. Chỉ để định vị dự án (D81): mọi lệnh Git khác của tropero
 * đi qua `@tropero/git` và không chặn vòng sự kiện. Thư mục được hỏi có thể do một phiên chọn, trước khi dự án được tin: lệnh
 * không chạy hook hay fsmonitor của repo đó, và một Git không trả lời thì bị dừng sau 10 giây thay vì giữ cả tiến trình đứng yên.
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

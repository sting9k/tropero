import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Đặt một `git` giả lên đầu PATH của tiến trình này cho tới khi `restore()` được gọi. `script` là một đoạn sh chạy trước Git thật
 * với đúng các tham số của lời gọi (`"$@"`); nó có `$SHIM`, một thư mục riêng để ghi trạng thái, và `$REAL`, Git thật. Đoạn đó
 * không `exit` thì Git thật chạy tiếp như thường.
 */
export function gitShim(script: string): { dir: string; restore(): void } {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-git-shim-")));
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(dir, "git"), `#!/bin/sh\nSHIM='${dir}'\nREAL='${real}'\n${script}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${before}`;
  return {
    dir,
    restore: () => {
      process.env.PATH = before;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Puts a fake `git` first on this process's PATH until `restore()`. `script` is sh run before the real Git with the same arguments
 * (`"$@"`); it has `$SHIM`, a directory of its own for state, and `$REAL`, the real Git. If it does not `exit`, the real Git runs.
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

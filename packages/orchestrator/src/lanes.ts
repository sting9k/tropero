import path from "node:path";
import { TroperoError } from "@tropero/core";

/** Cả thư mục làm việc. */
export const WHOLE_DIRECTORY = ".";

/**
 * Chuẩn hoá một làn ghi: đường dẫn tương đối với thư mục làm việc, không có `..`, không có glob.
 * Ví dụ `["./src/auth/", "test//auth"]` → `["src/auth", "test/auth"]`. Ngoặc là tên thật (`app/[id]`), không phải mẫu.
 */
export function normalizeLane(entries: string[], operation: string): string[] {
  const lane = new Set<string>();
  for (const entry of entries) {
    const refuse = (why: string) =>
      new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${entry}" cannot be used in "writes": ${why}.`,
        nextAction: 'Give files or directories relative to the working directory, for example ["src/auth", "test/auth"].',
      });
    if (/[*?]/.test(entry)) throw refuse("patterns are not supported, only files and directories");
    // Làn được chép vào lời giao của cả cây và vào mục chờ người: nó không được mang thứ đọc như một dòng hay một thẻ của tropero.
    if (/[\u0000-\u001f\u007f`<>]/.test(entry) || /\[tropero\]/i.test(entry)) throw refuse("it holds a line break, a control character, a backtick, < or >, or the mark of a tropero message, and no such path can be a lane");
    if (path.isAbsolute(entry)) throw refuse("it is an absolute path");
    const clean = path.posix.normalize(entry.replaceAll("\\", "/")).replace(/\/+$/, "");
    if (clean === ".." || clean.startsWith("../")) throw refuse("it points outside the working directory");
    lane.add(clean === "" ? WHOLE_DIRECTORY : clean);
  }
  return lane.has(WHOLE_DIRECTORY) ? [WHOLE_DIRECTORY] : [...lane];
}

/**
 * `outer` chứa `inner`: trùng nhau, hoặc `inner` nằm dưới thư mục `outer`. So không phân biệt hoa thường:
 * trên hệ file mặc định của macOS và Windows, `src/Auth` và `src/auth` là một chỗ.
 */
function covers(outer: string, inner: string): boolean {
  const [a, b] = [outer.toLowerCase(), inner.toLowerCase()];
  return a === WHOLE_DIRECTORY || a === b || b.startsWith(`${a}/`);
}

/** Cặp đường dẫn đầu tiên chồng nhau giữa hai làn, ví dụ `["src/auth/login.ts", "src/auth"]`; `null`: hai làn rời nhau. */
export function lanesOverlap(mine: string[], theirs: string[]): [string, string] | null {
  for (const a of mine) for (const b of theirs) if (covers(a, b) || covers(b, a)) return [a, b];
  return null;
}

/** Đường dẫn đầu tiên của `inner` không nằm trong `outer`; `null`: `inner` nằm trọn trong `outer`. */
export function laneOutside(inner: string[], outer: string[]): string | null {
  return inner.find((entry) => !outer.some((allowed) => covers(allowed, entry))) ?? null;
}

/** Ví dụ `["."]` → `the whole working directory`; `["src/auth", "test"]` → `src/auth, test`. */
export function describeLane(lane: string[]): string {
  return lane.length === 1 && lane[0] === WHOLE_DIRECTORY ? "the whole working directory" : lane.join(", ");
}

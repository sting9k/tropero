import path from "node:path";
import { TroperoError } from "@tropero/core";

export const WHOLE_DIRECTORY = ".";

/**
 * Paths relative to the working directory, without `..` or globs. Example: `["./src/auth/", "test//auth"]` → `["src/auth",
 * "test/auth"]`. Brackets are real names (`app/[id]`), not patterns.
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
    // The lane is copied into briefs across the tree and into the user's queue: it must not carry anything that reads as a tropero
    // line or tag.
    if (/[\u0000-\u001f\u007f`<>]/.test(entry) || /\[tropero\]/i.test(entry)) throw refuse("it holds a line break, a control character, a backtick, < or >, or the mark of a tropero message, and no such path can be a lane");
    if (path.isAbsolute(entry)) throw refuse("it is an absolute path");
    const clean = path.posix.normalize(entry.replaceAll("\\", "/")).replace(/\/+$/, "");
    if (clean === ".." || clean.startsWith("../")) throw refuse("it points outside the working directory");
    lane.add(clean === "" ? WHOLE_DIRECTORY : clean);
  }
  return lane.has(WHOLE_DIRECTORY) ? [WHOLE_DIRECTORY] : [...lane];
}

/** Case-insensitive: on the default file systems of macOS and Windows, `src/Auth` and `src/auth` are the same place. */
function covers(outer: string, inner: string): boolean {
  const [a, b] = [outer.toLowerCase(), inner.toLowerCase()];
  return a === WHOLE_DIRECTORY || a === b || b.startsWith(`${a}/`);
}

export function lanesOverlap(mine: string[], theirs: string[]): [string, string] | null {
  for (const a of mine) for (const b of theirs) if (covers(a, b) || covers(b, a)) return [a, b];
  return null;
}

export function laneOutside(inner: string[], outer: string[]): string | null {
  return inner.find((entry) => !outer.some((allowed) => covers(allowed, entry))) ?? null;
}

export function describeLane(lane: string[]): string {
  return lane.length === 1 && lane[0] === WHOLE_DIRECTORY ? "the whole working directory" : lane.join(", ");
}

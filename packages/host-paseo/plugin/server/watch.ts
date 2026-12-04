import { tree, inboxItem, type TreeEvent } from "../shared/contracts.ts";
import { z } from "zod";
import type { Reply } from "./tropero.ts";

const status = z.object({ trees: z.array(tree), inbox: z.array(inboxItem) });

/** What the tree screen draws, from the answer of `GET /control/status`. An answer in the wrong shape becomes a reason a person can read. */
export function treeEvent(reply: Reply): TreeEvent {
  if (!reply.ok) return { ok: false, why: reply.why };
  const read = status.safeParse(reply.body);
  if (!read.success) {
    const issue = read.error.issues[0];
    return { ok: false, why: `This plugin and tropero are of different versions: tropero's answer has no usable "${issue?.path.join(".") ?? ""}". If "tropero serve" was left running through an upgrade, restart it; then run "paseo plugin reload tropero".` };
  }
  return { ok: true, trees: read.data.trees, waiting: read.data.inbox.filter((item) => item.needsYou).length };
}

type Push = (event: TreeEvent) => unknown;

/** Gives one picture to one viewer. If their app is gone the error stops here: it must not block the other viewers. */
function send(push: Push, event: TreeEvent): void {
  try {
    void Promise.resolve(push(event)).catch(() => {});
  } catch {
    // This viewer leaves by itself when its `signal` fires.
  }
}

/**
 * One reading loop for everyone watching: tropero is asked once per tick however many apps are open, and not at all when nobody watches.
 * It pushes only when what is drawn changed. A newcomer gets the current picture at once.
 */
export function watcher(read: () => Promise<TreeEvent>, everyMs = 3_000) {
  const watching = new Set<Push>();
  let shown: { text: string; event: TreeEvent } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reading = false;

  const tick = async (): Promise<void> => {
    timer = null;
    reading = true;
    try {
      const event = await read();
      // The last viewer left during the read: this picture would be stale before anyone sees it, so it is not kept.
      if (watching.size === 0) return;
      const text = JSON.stringify(event);
      if (text !== shown?.text) {
        shown = { text, event };
        for (const push of watching) send(push, event);
      }
    } catch {
      // One failed read does not stop the loop: the next tick reads again.
    } finally {
      reading = false;
      if (watching.size > 0) timer = setTimeout(() => void tick(), everyMs);
    }
  };

  return {
    watch(push: Push, signal: AbortSignal): void {
      if (signal.aborted) return;
      watching.add(push);
      if (shown) send(push, shown.event);
      if (timer === null && !reading) void tick();
      signal.addEventListener(
        "abort",
        () => {
          watching.delete(push);
          if (watching.size > 0) return;
          if (timer !== null) clearTimeout(timer);
          timer = null;
          // Nobody watches: the current picture will go stale, so the next viewer waits for a fresh read.
          shown = null;
        },
        { once: true },
      );
    },
    get watchers(): number {
      return watching.size;
    },
  };
}

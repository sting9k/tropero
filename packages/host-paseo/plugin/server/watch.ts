import { tree, inboxItem, type TreeEvent } from "../shared/contracts.ts";
import { z } from "zod";
import type { Reply } from "./tropero.ts";

const status = z.object({ trees: z.array(tree), inbox: z.array(inboxItem) });

/** Thứ màn hình cây vẽ, từ câu trả lời của `GET /control/status`. Câu trả lời không đúng dạng là một lý do người đọc được. */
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

/** Đưa một bức tranh cho một người xem. App của họ đã đi mất thì lỗi dừng ở đây: nó không được chặn những người xem khác. */
function send(push: Push, event: TreeEvent): void {
  try {
    void Promise.resolve(push(event)).catch(() => {});
  } catch {
    // Người xem này tự rời khi `signal` của nó tắt.
  }
}

/**
 * Một vòng đọc cho mọi người đang xem: tropero được hỏi một lần mỗi nhịp dù có mấy app đang mở, và không được hỏi khi không ai xem.
 * Chỉ đẩy khi điều được vẽ đổi. Người mới vào nhận ngay bản đang có.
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
      // Người xem cuối đã rời trong lúc đọc: bản này sẽ cũ đi trước khi có ai nhìn, nên không giữ.
      if (watching.size === 0) return;
      const text = JSON.stringify(event);
      if (text !== shown?.text) {
        shown = { text, event };
        for (const push of watching) send(push, event);
      }
    } catch {
      // Một lần đọc hỏng không dừng vòng: nhịp sau đọc lại.
    } finally {
      reading = false;
      if (watching.size > 0) timer = setTimeout(() => void tick(), everyMs);
    }
  };

  return {
    /** Thêm một người xem cho tới khi `signal` tắt. */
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
          // Không ai xem: bản đang có sẽ cũ đi, nên người kế tiếp chờ một lần đọc mới.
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

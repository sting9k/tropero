import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { inboxAnswer, inboxDecide, inboxItem, inboxList, treeWatch } from "./shared/contracts.ts";
import { ATTACH_TIMEOUT_MS, attach } from "./server/attach.ts";
import { ask, troperoHome, type Reply } from "./server/tropero.ts";
import { treeEvent, watcher } from "./server/watch.ts";

const inbox = z.object({ inbox: z.array(inboxItem) });
const said = z.object({ said: z.string() });

/**
 * Một quyết định hay một câu trả lời được chờ lâu hơn hẳn quãng tropero tự chờ việc của một lần duyệt (20 giây): hết giờ ở đây
 * trước tropero thì người đọc "không trả lời" đúng lúc việc đã được duyệt.
 */
const ACT_TIMEOUT_MS = 120_000;

/** Kết cục một việc người vừa làm: câu của tropero, dù được hay bị từ chối. */
function outcome(reply: Reply): { ok: boolean; said: string } {
  // Hết giờ không có nghĩa là không có gì xảy ra: tropero có thể đã nhận và đang làm.
  if (!reply.ok && reply.late) return { ok: false, said: `tropero did not answer within ${ACT_TIMEOUT_MS / 1000} s. What you decided may have taken effect all the same: read the list again before you decide a second time.` };
  if (!reply.ok) return { ok: false, said: reply.why };
  const read = said.safeParse(reply.body);
  return { ok: true, said: read.success ? read.data.said : "Done." };
}

/**
 * Nửa chạy trong daemon Paseo (D120): một trạm chuyển. Nó không giữ trạng thái điều phối nào và không quyết gì: mỗi lời gọi từ app
 * thành đúng một lời hỏi tới tropero, và câu trả lời đi nguyên về app.
 */
export default function contribute(server: PluginServerContext) {
  const home = troperoHome();
  const trees = watcher(async () => treeEvent(await ask(home, "GET", "status")));

  server.handle(treeWatch, (_input, context) => {
    trees.watch((event) => context.push(event), context.signal);
  });

  server.handle(inboxList, async () => {
    const reply = await ask(home, "GET", "inbox");
    if (!reply.ok) return { ok: false as const, why: reply.why };
    const read = inbox.safeParse(reply.body);
    if (!read.success) return { ok: false as const, why: 'This plugin and the running tropero are of different versions. If "tropero serve" was left running through an upgrade, restart it; then run "paseo plugin reload tropero".' };
    return { ok: true as const, items: read.data.inbox };
  });

  server.handle(inboxDecide, async (input) => outcome(await ask(home, "POST", "decide", { body: input, timeoutMs: ACT_TIMEOUT_MS })));
  server.handle(inboxAnswer, async (input) => outcome(await ask(home, "POST", "answer", { body: input, timeoutMs: ACT_TIMEOUT_MS })));

  server.addHook("agent.open.before", async ({ request }) => attach(request, (body) => ask(home, "POST", "attach", { body, timeoutMs: ATTACH_TIMEOUT_MS })));

  return () => {};
}

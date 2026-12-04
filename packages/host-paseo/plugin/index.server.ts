import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { inboxAnswer, inboxDecide, inboxItem, inboxList, treeWatch } from "./shared/contracts.ts";
import { ATTACH_TIMEOUT_MS, attach } from "./server/attach.ts";
import { ask, troperoHome, type Reply } from "./server/tropero.ts";
import { treeEvent, watcher } from "./server/watch.ts";

const inbox = z.object({ inbox: z.array(inboxItem) });
const said = z.object({ said: z.string() });

/**
 * A decision or an answer is waited for much longer than tropero itself waits for the work of an approval (20 seconds): timing
 * out here before tropero does would show "no answer" at the very moment the thing was approved.
 */
const ACT_TIMEOUT_MS = 120_000;

function outcome(reply: Reply): { ok: boolean; said: string } {
  // A timeout does not mean nothing happened: tropero may have taken the request and be working on it.
  if (!reply.ok && reply.late) return { ok: false, said: `tropero did not answer within ${ACT_TIMEOUT_MS / 1000} s. What you decided may have taken effect all the same: read the list again before you decide a second time.` };
  if (!reply.ok) return { ok: false, said: reply.why };
  const read = said.safeParse(reply.body);
  return { ok: true, said: read.success ? read.data.said : "Done." };
}

/**
 * The half that runs in the Paseo daemon (D120): a relay. It keeps no orchestration state and decides nothing: each call from the
 * app becomes exactly one request to tropero, and the answer goes back to the app unchanged.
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

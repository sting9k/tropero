import type { PluginServerContext } from "@getpaseo/plugin/server";
import { treeWatch } from "./shared/contracts.ts";
import { ATTACH_TIMEOUT_MS, attach } from "./server/attach.ts";
import { RELAYS } from "./server/relays.ts";
import { ask, troperoHome } from "./server/tropero.ts";
import { treeEvent, watcher } from "./server/watch.ts";

/**
 * The half that runs in the Paseo daemon (D120, D128): a relay. It keeps no orchestration state and decides nothing: each call from the
 * app becomes exactly one request to tropero, and the answer goes back to the app.
 */
export default function contribute(server: PluginServerContext) {
  const home = troperoHome();
  const trees = watcher(async () => treeEvent(await ask(home, "GET", "status")));

  server.handle(treeWatch, (_input, context) => {
    trees.watch((event) => context.push(event), context.signal);
  });
  for (const relay of RELAYS) relay.register(server, home);

  server.addHook("agent.open.before", async ({ request }) => attach(request, (body) => ask(home, "POST", "attach", { body, timeoutMs: ATTACH_TIMEOUT_MS })));

  return () => {};
}

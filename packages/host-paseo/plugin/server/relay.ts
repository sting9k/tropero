import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { ask, type Reply } from "./tropero.ts";

/**
 * An action is waited for much longer than tropero itself waits for the work of an approval (20 seconds): timing out here before
 * tropero does would show "no answer" at the very moment the thing was done.
 */
export const ACT_TIMEOUT_MS = 120_000;

/** tropero answered in a shape this plugin cannot read. For example `otherVersion("trees.0.handle")`. */
export const otherVersion = (field: string) =>
  `This plugin and tropero are of different versions: tropero's answer has no usable "${field}". If "tropero serve" was left running through an upgrade, restart it; then run "paseo plugin reload tropero".`;

/** One row of the plugin's table (D128): one call from the app is exactly one request to `/control/<route>`. */
export interface Relay {
  name: string;
  method: "GET" | "POST";
  route: string;
  register(server: PluginServerContext, home: string): void;
}

/** For example `withQuery("budget", { session: "lead-1" })` → `"budget?session=lead-1"`. */
function withQuery(route: string, input: unknown): string {
  const query = new URLSearchParams(Object.entries((input ?? {}) as Record<string, unknown>).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)] as [string, string]])));
  return query.size === 0 ? route : `${route}?${query}`;
}

/**
 * What a screen reads: tropero's answer goes to the app under `data`, cut down to the fields the contract declares.
 * The input is the query. For example `read(inboxList, "inbox")`.
 */
export function read<Input extends z.ZodType, Output extends z.ZodType>(rpc: PluginRpcContract<Input, Output>, route: string): Relay {
  return {
    name: rpc.name,
    method: "GET",
    route,
    register: (server, home) =>
      server.handle(rpc, async (input) => {
        const reply = await ask(home, "GET", withQuery(route, input));
        if (!reply.ok) return { ok: false, why: reply.why } as never;
        const answer = rpc.output.safeParse({ ok: true, data: reply.body });
        return (answer.success ? answer.data : { ok: false, why: otherVersion(answer.error.issues[0]?.path.slice(1).join(".") ?? "") }) as never;
      }),
  };
}

function outcome(reply: Reply): { ok: boolean; said: string } {
  // A timeout does not mean nothing happened: tropero may have taken the request and be working on it.
  if (!reply.ok && reply.late) return { ok: false, said: `tropero did not answer within ${ACT_TIMEOUT_MS / 1000} s. What you asked for may have taken effect all the same: read the screen again before you do it a second time.` };
  if (!reply.ok) return { ok: false, said: reply.why };
  const body = reply.body as { said?: unknown; isError?: unknown } | null;
  // `isError`: a tool called in a session's place refused, which `/control/call` answers with 200.
  return { ok: body?.isError !== true, said: typeof body?.said === "string" ? body.said : "Done." };
}

/** What a button does: the input is the body, and the app gets tropero's own sentence. For example `act(inboxDecide, "decide")`. */
export function act<Input extends z.ZodType, Output extends z.ZodType>(rpc: PluginRpcContract<Input, Output>, route: string): Relay {
  return {
    name: rpc.name,
    method: "POST",
    route,
    register: (server, home) => server.handle(rpc, async (input) => outcome(await ask(home, "POST", route, { body: input, timeoutMs: ACT_TIMEOUT_MS })) as never),
  };
}

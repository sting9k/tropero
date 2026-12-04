import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { VERSION } from "../shared/version.ts";

export type Reply = { ok: true; body: unknown } | { ok: false; why: string; late?: true };

const notRunning = (home: string) => `No tropero daemon is running with its data in ${home}. Start it with "tropero serve"; if one runs with another data directory, give the Paseo daemon the same TROPERO_HOME.`;

/** tropero's data directory, by the command line's own rule: `$TROPERO_HOME`, by default `~/.tropero`. */
export function troperoHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TROPERO_HOME ? path.resolve(env.TROPERO_HOME) : path.join(homedir(), ".tropero");
}

/**
 * Asks tropero's control API. The port and the token are read again from `daemon.json` on every request: tropero makes a new
 * token at each start, and the plugin remembers nothing between two requests. Never throws.
 * For example `ask(home, "GET", "inbox")` → `{ ok: true, body: { inbox: [...] } }`.
 */
export async function ask(home: string, method: "GET" | "POST", route: string, options: { body?: unknown; timeoutMs?: number } = {}): Promise<Reply> {
  let door: { port?: unknown; adminToken?: unknown; version?: unknown };
  try {
    door = JSON.parse(readFileSync(path.join(home, "daemon.json"), "utf8")) as typeof door;
  } catch {
    return { ok: false, why: notRunning(home) };
  }
  if (typeof door.port !== "number" || typeof door.adminToken !== "string") return { ok: false, why: notRunning(home) };
  // As the command line does (D125): no half-understood conversation with a daemon of another version.
  if (door.version !== VERSION) {
    const theirs = typeof door.version === "string" && door.version !== "" ? `tropero ${door.version}` : "an earlier tropero";
    return { ok: false, why: `This plugin belongs to tropero ${VERSION}, and the running daemon is ${theirs}. If "tropero serve" was left running through an upgrade, restart it; then run "paseo plugin reload tropero".` };
  }
  const timeoutMs = options.timeoutMs ?? 20_000;
  // Its own timer: a request never hangs longer than `timeoutMs`, even when tropero accepts the connection and then stays silent.
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), timeoutMs);
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`http://127.0.0.1:${door.port}/control/${route}`, {
      method,
      headers: { authorization: `Bearer ${door.adminToken}`, "content-type": "application/json" },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: limit.signal,
    });
    payload = await response.json();
  } catch {
    if (limit.signal.aborted) return { ok: false, late: true, why: `tropero did not answer within ${Math.round(timeoutMs / 1000)} s. Run "tropero status" to see whether it is busy.` };
    // The file of a dead tropero is still there: nobody listens on the port.
    return { ok: false, why: notRunning(home) };
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return { ok: true, body: payload };
  const error = (payload as { error?: { message?: unknown; nextAction?: unknown } } | null)?.error;
  const said = [error?.message, error?.nextAction].filter((part): part is string => typeof part === "string" && part !== "").join(" ");
  return { ok: false, why: said || `tropero answered ${response.status}.` };
}

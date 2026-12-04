import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach } from "node:test";
import { newRequestId, requestMarker, sleep } from "@tropero/core";
import type { AgentDefinition, Roster } from "@tropero/definitions";
import { FakeHost } from "@tropero/host";
import { Ledger, type SessionRow } from "@tropero/ledger";
import { Orchestrator, type OrchestratorOptions } from "@tropero/orchestrator";
import { Runtime, createTrackedSession } from "@tropero/runtime";

// Stop every timer after each case, so the test process exits as soon as it is done.
const worlds: Array<() => void> = [];
afterEach(() => {
  for (const stop of worlds.splice(0)) stop();
});

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
export function project(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "tropero-project-")));
  made.push(dir);
  return dir;
}

export const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * A real Git repo with one commit on `main`: `README.md`, and a `.gitignore` for `node_modules/` and `.env`. `declare`: the
 * content of `.tropero/project.json`, committed with it.
 */
export function repo(declare?: unknown): string {
  const dir = path.join(project(), "repo");
  mkdirSync(path.join(dir, ".tropero"), { recursive: true });
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.name", "Test");
  sh(dir, "config", "user.email", "test@example.invalid");
  writeFileSync(path.join(dir, "README.md"), "# A project\n");
  writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n.env\n");
  if (declare !== undefined) writeFileSync(path.join(dir, ".tropero", "project.json"), JSON.stringify(declare));
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "first commit");
  return dir;
}

export const reply = (word: string) => `Reply with exactly ${word} and nothing else.`;
export const busy = (word: string, ms: number) => `[[sleep:${ms}]] ${reply(word)}`;

export function definition(name: string, extra: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    name,
    description: `The ${name} agent`,
    enabled: true,
    provider: null,
    model: null,
    thinking: null,
    systemPromptMode: "append",
    capabilities: null,
    agents: [],
    body: `You are ${name}.`,
    sources: [],
    ...extra,
  };
}

export function rosterOf(...definitions: AgentDefinition[]): Roster {
  return { definitions: new Map(definitions.map((d) => [d.name, d])), layers: [] };
}

export const ROSTER = rosterOf(
  definition("scout", { capabilities: ["read", "search"] }),
  definition("implementer"),
  definition("retired", { enabled: false }),
);

export type Tuning = Partial<
  Pick<OrchestratorOptions, "limits" | "coalesceMs" | "onUnsupported" | "mcpUrl" | "neverStartedGraceMs" | "debounceMs" | "sessionDefaults" | "onNeedsHuman" | "retentionMs" | "expireAfterMs" | "transcriptLimit" | "healthEveryMs" | "modelChoices" | "candidates" | "rosterFor" | "peers" | "work" | "trusted" | "trust" | "distrust" | "home" | "approveWaitMs" | "lead" | "remote" | "triggers" | "attach">
>;

/** With an MCP URL the agent has tropero's tools and must end with `report_result`. */
export const TOOLS: Tuning = { mcpUrl: "http://127.0.0.1:1/mcp" };
export const MINUTE = 60_000;
export const DONE = "The task is done.";
/**
 * Cases that steer the Lead with fake-host directives turn copying the user's words off, so those directives do not leak into
 * child briefs.
 */
export const NO_INTENT: Tuning = { limits: { intentMaxChars: 0 } };

/**
 * A test "world". `crash()` drops all in-memory state; `boot()` rebuilds from the ledger, like a process restart. `resendGraceMs`:
 * the outbox's resend grace, 0 by default; a case that needs "sent, still in grace" sets a positive value.
 */
export async function world(hostOptions: ConstructorParameters<typeof FakeHost>[0] | FakeHost = {}, tuning: Tuning = {}, resendGraceMs = 0) {
  const host = hostOptions instanceof FakeHost ? hostOptions : new FakeHost(hostOptions);
  await host.connect();
  let skew = 0;
  const clock = { now: () => Date.now() + skew };
  const ledger = Ledger.open(":memory:", { clock });
  const errors: unknown[] = [];
  let runtime!: Runtime;
  let orchestrator!: Orchestrator;

  /** `over`: configuration changed at this start and later ones, as when the user edits the config and runs again. */
  const boot = async (over: Tuning = {}) => {
    // Edited in place: a case that holds this very object and changes it between two starts still sees the same object.
    Object.assign(tuning, over);
    runtime = new Runtime({ host, ledger, outbox: { clock, deliverTimeoutMs: 500, resendGraceMs, confirmGraceMs: 300 } });
    orchestrator = new Orchestrator({
      host,
      ledger,
      clock,
      outbox: runtime.outbox,
      rosterFor: () => ROSTER,
      coalesceMs: 0,
      debounceMs: 5,
      sweepMs: 60_000,
      onError: (error) => errors.push(error),
      ...tuning,
      // A jump of the fake clock is the agent working through that span, not the machine sleeping.
      limits: { activeStepMaxMs: 24 * 60 * MINUTE, ...tuning.limits },
    });
    await runtime.start();
    orchestrator.start();
  };
  const crash = () => {
    orchestrator.stop();
    runtime.stop();
  };
  await boot();
  worlds.push(() => crash());

  const lead = await orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" });
  const delegate = async (agentType: string, title: string, task: string, extra: string[] | Record<string, unknown> = {}, from: SessionRow = lead) => {
    const more = Array.isArray(extra) ? { files: extra } : extra;
    const result = await orchestrator.call(from.id, "delegate_agent", { agent_type: agentType, title, task, acceptance: [DONE], ...more });
    assert.equal(result.isError, undefined, result.text);
    const handle = /^Accepted: (\S+)/.exec(result.text)?.[1] as string;
    return ledger.findSessionByHandle(handle) as SessionRow;
  };
  const deliveries = async (handle: string) =>
    (await host.readTranscript(lead.hostSessionId, { limit: 500 })).filter(
      (entry) => entry.role === "user" && entry.turnId !== null && entry.text.includes(`<agent-result agent="${handle}"`),
    ).length;
  const leadInbox = async () =>
    (await host.readTranscript(lead.hostSessionId, { limit: 500 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]"));

  /** Returns once that seat's turn has ended. */
  let spoken = 0;
  const say = async (text: string, to: SessionRow = lead) => {
    await host.deliver(to.hostSessionId, { messageId: `user-${++spoken}`, text, behavior: "queue" });
    await host.waitForTurn(to.hostSessionId, 2_000);
  };

  const tool = async (caller: SessionRow, name: string, args: Record<string, unknown> = {}) => orchestrator.call(caller.id, name, args);
  const ok = async (caller: SessionRow, name: string, args: Record<string, unknown> = {}) => {
    const result = await tool(caller, name, args);
    assert.equal(result.isError, undefined, result.text);
    return result.text;
  };

  /** Read from the latest tropero message in the agent's transcript, not from the ledger. */
  const ticketOf = async (agent: SessionRow): Promise<string> => {
    const entries = await host.readTranscript(agent.hostSessionId, { limit: 500 });
    const found = entries.findLast((entry) => entry.role === "user" && /ticket `tk-[0-9a-f]{6}`/.test(entry.text));
    const ticket = /ticket `(tk-[0-9a-f]{6})`/.exec(found?.text ?? "")?.[1];
    assert.ok(ticket, `${agent.handle} was never told a ticket`);
    return ticket;
  };
  const claimsOf = (agent: SessionRow, status: string) =>
    (ledger.openRequestOf(agent.id)?.brief?.acceptance ?? []).map((_, index) =>
      status === "completed" ? { id: `A${index + 1}`, status: "met", evidence: "Observed in this session." } : { id: `A${index + 1}`, status: "not_met", evidence: "" },
    );
  const report = async (agent: SessionRow, text: string, status: "completed" | "partial" | "not_done" = "completed") =>
    ok(agent, "report_result", { ticket: await ticketOf(agent), status, criteria: claimsOf(agent, status), gaps: status === "completed" ? "none" : "Not finished.", report: text });
  const inboxOf = async (agent: SessionRow) =>
    (await host.readTranscript(agent.hostSessionId, { limit: 500 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]")).map((entry) => entry.text);

  /**
   * Records exactly what the MCP gate records for that request (D66), with the token its host session was given. Needs `TOOLS`.
   */
  const listTools = (session: SessionRow) => {
    const now = ledger.getSession(session.id) as SessionRow;
    const server = host.specOf(now.hostSessionId)?.mcpServers?.tropero;
    const token = /^Bearer (\S+)$/.exec((server?.type === "http" && server.headers?.Authorization) || "")?.[1];
    assert.ok(token, `${now.handle} was given no token`);
    ledger.noteListed(token, orchestrator.toolsFor(now.id).map((entry) => entry.name));
  };

  return {
    host,
    ledger,
    lead,
    errors,
    listTools,
    boot,
    crash,
    delegate,
    say,
    deliveries,
    leadInbox,
    tool,
    ok,
    ticketOf,
    claimsOf,
    report,
    inboxOf,
    advance: (ms: number) => void (skew += ms),
    get orchestrator() {
      return orchestrator;
    },
    get runtime() {
      return runtime;
    },
  };
}

export async function until(probe: () => boolean | Promise<boolean>, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(10);
  }
}

export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type World = Awaited<ReturnType<typeof world>>;

/**
 * The day cap counts by the machine's day. A case that prints or checks "until midnight" first moves the fake clock to the next
 * noon, so it never crosses a real midnight. Returns the next midnight and the hours left until it (12, except on clock-change
 * days).
 */
export function toNoon(w: Pick<World, "advance">): { midnight: number; hours: number; day: string; next: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const noon = now.getTime() <= today.getTime() ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  w.advance(noon.getTime() - now.getTime());
  const midnight = new Date(noon.getFullYear(), noon.getMonth(), noon.getDate() + 1);
  const name = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  return { midnight: midnight.getTime(), hours: Math.round((midnight.getTime() - noon.getTime()) / (60 * MINUTE)), day: name(noon), next: name(midnight) };
}

/** Nested delegation is not open to agents yet, so this attaches a child agent to `owner` directly. */
export async function nest(w: World, owner: SessionRow, handle: string, prompt: string): Promise<SessionRow> {
  const id = newRequestId();
  return createTrackedSession(
    { host: w.host, ledger: w.ledger },
    { provider: "fake/model", cwd: "/tmp", parentId: owner.hostSessionId, prompt: `${prompt}\n\n${requestMarker(id)}` },
    {
      role: "agent",
      ownerId: owner.id,
      handle,
      onCommit: (row) => void w.ledger.insertRequest({ id, kind: "task", ownerId: owner.id, targetId: row.id, title: handle, body: prompt }),
    },
  );
}

/**
 * Holds the next call to a host operation until `release()`; `reached()`: that call reached the host. Later calls go straight
 * through. Used to build the order "one thing is waiting on the host while another happens".
 */
export function hold<K extends "createSession" | "listModels" | "readTranscript" | "getSession" | "cancelTurn">(w: World, method: K) {
  const real = w.host[method] as (...args: unknown[]) => Promise<unknown>;
  let reached = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  (w.host as unknown as Record<K, typeof real>)[method] = async (...args) => {
    (w.host as unknown as Record<K, typeof real>)[method] = real;
    reached = true;
    await held;
    return real.apply(w.host, args);
  };
  return { reached: () => reached, release };
}

export async function quiesce(w: World): Promise<void> {
  await sleep(60);
  await w.orchestrator.pump();
  await w.orchestrator.settled();
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.ledger.check(), []);
}

export const ASKED = "Make the login retry three times. Do not change the public API.";
export const WORK = { title: "Retry the login", goal: "The retry lives in src/auth.", acceptance: ["The login retries three times."] };
/** The Lead of `world()` is lead-1, so the first Lead given work is lead-2. */
export const NAME = "lead-2-retry-the-login";
export const BRANCH = `tropero/${NAME}`;
export const KEPT = `refs/tropero/kept/${NAME}`;

export async function shop(options: { declare?: unknown; tuning?: Tuning; said?: string | null; trusted?: boolean | ((project: string) => boolean) } = {}) {
  const dir = repo(options.declare);
  const home = project();
  const w = await world({}, { ...TOOLS, ...options.tuning, trusted: typeof options.trusted === "function" ? options.trusted : () => options.trusted !== false, work: { dir: home } });
  const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: dir });
  if (options.said !== null) await w.say(options.said ?? ASKED, manager);
  const promptOf = (session: SessionRow) => w.host.specOf(session.hostSessionId)?.prompt ?? "";
  const refused = async (caller: SessionRow, tool: string, args: Record<string, unknown>) => {
    const result = await w.tool(caller, tool, args);
    assert.equal(result.isError, true, result.text);
    return result.text;
  };
  const give = async (work: Record<string, unknown> = WORK, handle = "lead-2") => {
    await w.ok(manager, "delegate_work", work);
    await w.orchestrator.settled();
    const lead = w.ledger.findSessionByHandle(handle) as SessionRow;
    assert.ok(lead, `${handle} was opened`);
    await w.host.waitForTurn(lead.hostSessionId, 2_000);
    return lead;
  };
  const branches = () => sh(dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero", "refs/tropero").split("\n").filter(Boolean);
  const managerInbox = async () => (await w.inboxOf(w.ledger.getSession(manager.id) as SessionRow)).join("\n\n");
  const stateOf = (handle: string) => w.ledger.work.assignmentNamed(handle)?.state;
  return { w, manager, dir, home, promptOf, refused, give, branches, managerInbox, stateOf };
}

export type Shop = Awaited<ReturnType<typeof shop>>;

export function commit(cwd: string, file: string, text: string): string {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), text);
  sh(cwd, "add", "-A");
  // A repository tropero created has no identity of its own, and a CI runner has none either: Git would refuse the commit.
  const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
  execFileSync("git", ["commit", "-q", "-m", `write ${file}`], { cwd, env: { ...process.env, ...identity }, stdio: ["ignore", "pipe", "pipe"] });
  return sh(cwd, "rev-parse", "HEAD");
}

export async function workReport(s: Shop, event: string, lead = "lead-2"): Promise<string> {
  const opening = `<work-report lead="${lead}" `;
  const find = async () => (await s.managerInbox()).split(opening).filter((part) => new RegExp(`^work="[^"]*" event="${event}" `).test(part)).at(-1);
  await until(async () => (await find()) !== undefined, `the Manager to be told "${event}" about ${lead}`);
  return ((await find()) as string).split("</work-report>")[0] as string;
}

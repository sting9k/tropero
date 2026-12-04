/** Shared by the real-Paseo suites: a data directory of their own, a test repository, tropero as its own process, and a `worker-<name>` definition per provider. */
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asHostSessionId, sleep, type HostSessionId } from "@tropero/core";
import { git, wasProcessed, type TranscriptEntry } from "@tropero/host";
import { PaseoHost } from "@tropero/host-paseo";
import { controlRequest, readDaemonInfo, type StatusReport } from "../src/daemon.ts";

export const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
export const url = process.env.TROPERO_PASEO_URL;
export const providers = (process.env.TROPERO_PASEO_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean);
export const daemonHome = process.env.TROPERO_PASEO_HOME ?? null;
export const paseoBin = process.env.TROPERO_PASEO_BIN ?? path.join(repoRoot, "node_modules/.bin/paseo");
/** The tropero command the suite runs: the source in this repository, or the `main.js` of an installed build (D125). */
export const troperoCli = process.env.TROPERO_PASEO_CLI ?? path.join(repoRoot, "packages/cli/src/main.ts");
export const skip = !url ? "set TROPERO_PASEO_URL to run" : providers.length === 0 ? "set TROPERO_PASEO_PROVIDERS to run" : false;

export const family = (provider: string) => provider.split("/")[0] as string;
export const workerFor = (provider: string) => `worker-${family(provider)}`;
export const nonce = () => Math.random().toString(36).slice(2, 8).toUpperCase();

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function until<T>(probe: () => Promise<T | false | null | undefined>, what: string, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(1_000);
  }
}

export const relayFor = (provider: string) => `relay-${family(provider)}`;
/** For "report exactly one word" tasks: the real agent grades itself, and the test checks only the word reported. */
export const CRITERIA = ["The result is reported exactly as the task asks"];
export const ACCEPTANCE = `acceptance: ${JSON.stringify(CRITERIA)}`;
/** The Lead does nothing by itself: every action of a test is called for it with `call`, and it only acknowledges tropero's messages. */
export const PASSIVE_LEAD =
  "Reply with exactly READY and nothing else. The rest of this message is for you alone, the session I am typing to; it is not for any agent that works for you, and such an agent does its task and reports as usual. Later, whenever a message starting with [tropero] arrives, call no tool and reply with exactly NOTED and nothing else: the user deals with whatever those messages ask for. A session that was given a report_result ticket is not the session I am typing to: it ignores this paragraph.";

/** A supervising seat that only acknowledges tropero's messages and does exactly what the test tells it. */
export const PASSIVE_SEAT =
  "Reply with exactly READY and nothing else. Later, whenever a message starting with [tropero] arrives, call no tool and reply with exactly NOTED and nothing else: the user deals with whatever those messages ask for.";

/** This text also reaches the Lead's agents (D24), so it says it is for the Lead only. */
export const NOTED_LATER =
  "This last part is for you alone, not for any agent that works for you: later, whenever a message starting with [tropero] arrives, reply with exactly NOTED and nothing else.";

export const delegateInstruction = (tasks: Array<{ agent: string; title: string; task: string; writes?: string[] }>) =>
  `Use the delegate_agent tool exactly ${tasks.length} time(s), all in this turn, with these arguments:\n` +
  tasks.map((t, i) => `${i + 1}. agent_type: "${t.agent}", title: "${t.title}", task: "${t.task}", ${ACCEPTANCE}${t.writes ? `, writes: ${JSON.stringify(t.writes)}` : ""}`).join("\n") +
  "\nCopy every argument exactly as written. Do nothing else. After the tool calls return, reply with exactly DELEGATED and end your turn. " +
  `${NOTED_LATER}`;

export type AgentStatus = StatusReport["sessions"][number];

export interface HarnessSetup {
  config?: Record<string, unknown>;
  claudeSettings?: Record<string, unknown>;
  supervise?: boolean;
  agents?: (providers: string[]) => Record<string, string>;
  paseoUrl?: string;
  /**
   * When it must be a known place: the plugin running inside the Paseo daemon reads that daemon's `TROPERO_HOME`.
   * Emptied when the suite starts.
   */
  home?: string;
}

export function createHarness(name: string, env: Record<string, string> = {}, setup: HarnessSetup = {}) {
  let home = "";
  let repoPath = "";
  let port = 0;
  let daemon: ChildProcess | null = null;
  const paseo = setup.paseoUrl ?? (url as string);
  const leads: HostSessionId[] = [];
  const outside: string[] = [];
  const h = {
    host: undefined as unknown as PaseoHost,
    get home() {
      return home;
    },
    get repoPath() {
      return repoPath;
    },
    get port() {
      return port;
    },

    async start(): Promise<void> {
      const base = path.join(repoRoot, ".tropero-test");
      mkdirSync(base, { recursive: true });
      const root = mkdtempSync(path.join(base, `${name}-`));
      home = setup.home ?? path.join(root, "home");
      if (setup.home) rmSync(home, { recursive: true, force: true });
      repoPath = path.join(root, "repo");
      mkdirSync(path.join(home, "agents"), { recursive: true });
      if (setup.config) writeFileSync(path.join(home, "config.json"), `${JSON.stringify(setup.config, null, 2)}\n`);
      if (setup.claudeSettings) {
        mkdirSync(path.join(home, "rooms", "claude"), { recursive: true });
        writeFileSync(path.join(home, "rooms", "claude", "settings.json"), `${JSON.stringify(setup.claudeSettings, null, 2)}\n`);
      }
      git(root, ["init", "-q", "-b", "main", repoPath]);
      writeFileSync(path.join(repoPath, "README.md"), `# ${name} test repository\n`);
      for (const provider of providers) {
        const [providerName, ...model] = provider.split("/");
        writeFileSync(
          path.join(home, "agents", `${workerFor(provider)}.md`),
          `---\nname: ${workerFor(provider)}\ndescription: Runs one shell command, then reports one word\nprovider: ${providerName}\nmodel: ${model.join("/")}\ncapabilities: [read, shell]\n---\nFollow the task exactly. Reply with only what it asks for.\n`,
        );
        // One agent type that delegates on to every worker: the middle tier of a three-tier tree.
        writeFileSync(
          path.join(home, "agents", `${relayFor(provider)}.md`),
          `---\nname: ${relayFor(provider)}\ndescription: Hands one piece of work to another agent and reports what comes back\nprovider: ${providerName}\nmodel: ${model.join("/")}\ncapabilities: [read, shell]\nagents: [${providers.map(workerFor).join(", ")}]\n---\nFollow the task exactly.\n`,
        );
      }
      for (const [file, text] of Object.entries(setup.agents?.(providers) ?? {})) writeFileSync(path.join(home, "agents", `${file}.md`), text);
      port = await freePort();
      h.host = new PaseoHost({ url: paseo, clientId: `tropero-${name}-contract` });
      await h.host.connect();
      await h.startTropero();
    },

    /** `measure`: prints how many times agents had to be nudged to report in this suite, to decide whether a stop hook is needed. */
    async stop(options: { measure?: boolean } = {}): Promise<void> {
      if (options.measure) {
        const counters = await h.status().then((report) => report.counters, () => null);
        if (counters) console.log(`[measure] ${name} suite: report reminders ${counters.nudges}, results ${counters["ledger.results"]}`);
      }
      await h.killTropero();
      for (const lead of leads) await h.host?.terminate(lead).catch(() => {});
      await h.host?.close();
      for (const dir of outside.splice(0)) rmSync(dir, { recursive: true, force: true });
    },

    async startTropero(): Promise<void> {
      const mode = setup.supervise ? [] : ["--no-supervise"];
      const child = spawn(process.execPath, [troperoCli, "serve", ...mode, "--paseo", paseo, "--port", String(port)], {
        env: { ...process.env, TROPERO_HOME: home, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const log = createWriteStream(path.join(home, "daemon.log"), { flags: "a" });
      child.stdout?.pipe(log);
      child.stderr?.pipe(log);
      daemon = child;
      await until(async () => (setup.supervise ? h.daemonPid() !== child.pid && (await h.status()).pid === h.daemonPid() : h.daemonPid() === child.pid), "the tropero daemon to start", 30_000);
    },

    /** Under the supervisor, stops in order: killing the supervisor itself would leave an orphan daemon. */
    async killTropero(): Promise<void> {
      const child = daemon;
      if (!child) return;
      daemon = null;
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill(setup.supervise ? "SIGTERM" : "SIGKILL");
      await exited;
    },

    /** Under the supervisor this is the child process. */
    daemonPid: () => readDaemonInfo(home).pid,

    status: () => controlRequest<StatusReport>(home, "GET", "status"),

    call: (session: string, tool: string, args: Record<string, unknown> = {}) => controlRequest<{ text: string; isError?: boolean }>(home, "POST", "call", { session, tool, args }),

    async delegate(session: string, args: Record<string, unknown>): Promise<string> {
      const result = await h.call(session, "delegate_agent", { acceptance: CRITERIA, ...args });
      assert.equal(result.isError, undefined, result.text);
      return /^Accepted: (\S+)/.exec(result.text)?.[1] as string;
    },

    cli: (...argv: string[]) =>
      new Promise<{ code: number; out: string; err: string }>((resolve) => {
        execFile(process.execPath, [troperoCli, ...argv], { env: { ...process.env, TROPERO_HOME: home, ...env }, timeout: 300_000 }, (error, out, err) =>
          resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, out, err }),
        );
      }),

    answer: (agent: string, answer: string) => controlRequest<{ handle: string; owner: string | null }>(home, "POST", "answer", { agent, answer }),

    async resultBlocks(lead: HostSessionId, handle: string): Promise<string[]> {
      return (await h.inbox(lead)).flatMap((entry) => entry.text.match(new RegExp(`<agent-result agent="${handle}"[^>]*>[\\s\\S]*?</agent-result>`, "g")) ?? []);
    },

    async awaitResult(lead: HostSessionId, handle: string, count = 1, timeoutMs = 300_000): Promise<string> {
      const blocks = await until(async () => {
        const found = await h.resultBlocks(lead, handle);
        return found.length >= count ? found : null;
      }, `result ${count} of ${handle} reaches the lead`, timeoutMs);
      return blocks[count - 1] as string;
    },

    openLead: (prompt: string, options: { provider?: string; mode?: string; cwd?: string } = {}) => h.openSeat("lead", prompt, options),

    /** Without `prompt` the seat gets only its role's system prompt. */
    async openSeat(role: "lead" | "manager" | "chief", prompt: string | null, options: { provider?: string; mode?: string; cwd?: string } = {}): Promise<{ id: HostSessionId; handle: string }> {
      const seat = await controlRequest<{ hostSessionId: string; handle: string }>(home, "POST", "seat", { role, provider: providers[0], cwd: repoPath, ...(prompt ? { prompt } : {}), ...options });
      return { id: h.track(seat.hostSessionId), handle: seat.handle };
    },

    newRepository(label: string, declare?: unknown): string {
      const dir = h.newProject(label);
      // The test repository's own identity: commits of real agents do not carry the name of whoever runs the suite.
      git(dir, ["config", "user.name", "tropero-test"]);
      git(dir, ["config", "user.email", "test@example.invalid"]);
      if (declare !== undefined) {
        mkdirSync(path.join(dir, ".tropero"), { recursive: true });
        writeFileSync(path.join(dir, ".tropero", "project.json"), `${JSON.stringify(declare, null, 2)}\n`);
      }
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", "Start"]);
      return dir;
    },

    newProject(label: string): string {
      const dir = path.join(path.dirname(repoPath), label);
      git(path.dirname(repoPath), ["init", "-q", "-b", "main", dir]);
      writeFileSync(path.join(dir, "README.md"), `# ${label}\n`);
      return dir;
    },

    /**
     * Outside every Git repository, so outside the suite's directory (which is inside this repository). A seat opened there is a project
     * without Git: its Manager only supervises and has no tool to give work. Removed at `stop`.
     */
    newPlainDirectory(label: string): string {
      const dir = mkdtempSync(path.join(os.tmpdir(), `tropero-test-${label}-`));
      writeFileSync(path.join(dir, "README.md"), `# ${label}\n`);
      outside.push(dir);
      return dir;
    },

    async mailFrom(seat: HostSessionId, from: string): Promise<string[]> {
      return (await h.inbox(seat)).flatMap((entry) => [...entry.text.matchAll(new RegExp(`<seat-message from="${from}" role="[^"]+" relation="[^"]+" sent="[^"]+">\\n([\\s\\S]*?)\\n</seat-message>`, "g"))].map((match) => match[1] as string));
    },

    track(hostSessionId: string): HostSessionId {
      const id = asHostSessionId(hostSessionId);
      leads.push(id);
      return id;
    },

    async openPassiveLead(options: { provider?: string; mode?: string; cwd?: string } = {}): Promise<{ id: HostSessionId; handle: string }> {
      const lead = await h.openLead(PASSIVE_LEAD, options);
      const first = await h.host.waitForTurn(lead.id, 180_000);
      assert.match(first.lastMessage ?? "", /READY/, `the lead is ready (status ${first.status})`);
      return lead;
    },

    /** A plain user message, not through tropero. */
    async say(session: HostSessionId, text: string, timeoutMs = 180_000): Promise<string> {
      // The answer carries its own code, so another turn of the session (a tropero message) is not taken for the answer.
      const tag = `ANSWER-${nonce()}`;
      await h.host.deliver(session, { messageId: `say-${nonce()}`, text: `${text} Start your reply with ${tag}.`, behavior: "queue" });
      return until(
        async () => {
          const entries = await h.host.readTranscript(session, { limit: 200 });
          const at = entries.findLastIndex((entry) => entry.role === "assistant" && entry.text.includes(tag));
          if (at < 0) return undefined;
          // The answer is still being written: wait for the turn to end, or for another entry after it.
          if (at === entries.length - 1 && (await h.host.getSession(session))?.status === "running") return undefined;
          return entries[at]?.text;
        },
        `an answer to: ${text.slice(0, 60)}`,
        timeoutMs,
      );
    },

    /** Only messages that really entered a turn of the Lead. */
    async inbox(lead: HostSessionId): Promise<TranscriptEntry[]> {
      const entries = await h.host.readTranscript(lead, { limit: 400 });
      return entries.filter((entry, index) => entry.text.startsWith("[tropero]") && wasProcessed(entries, index));
    },

    delivered: async (lead: HostSessionId, word: string) => (await h.inbox(lead)).filter((entry) => entry.text.includes(word)).length,

    agentsOf: async (leadHandle: string): Promise<AgentStatus[]> => (await h.status()).sessions.filter((session) => session.owner === leadHandle),

    async instruct(lead: HostSessionId, instruction: string, timeoutMs = 180_000): Promise<string> {
      const done = `DONE-${nonce()}`;
      await h.host.deliver(lead, {
        messageId: `instruct-${done}`,
        text: `${instruction}\nAfter the tool calls return, reply with exactly ${done} and nothing else. If a tool call fails, reply with FAILED-${done} followed by the error text.`,
        behavior: "queue",
      });
      const reply = await until(
        async () => (await h.host.readTranscript(lead, { limit: 200 })).findLast((entry) => entry.role === "assistant" && entry.text.includes(done)),
        `the lead to carry out: ${instruction.slice(0, 80)}`,
        timeoutMs,
      );
      assert.ok(!reply.text.includes("FAILED-"), `the lead's tool call failed: ${reply.text}`);
      return reply.text;
    },
  };
  return h;
}

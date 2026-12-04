import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { asHostSessionId } from "@tropero/core";
import type { StatusReport } from "../src/daemon.ts";
import { TUNING, sandbox, textOf, until } from "./sandbox.ts";

type Sandbox = Awaited<ReturnType<typeof sandbox>>;
interface Schema {
  parse(value: unknown): unknown;
}
type Contract = { name: string; input: Schema; output?: Schema; event?: Schema };
type Handler = (input: unknown, context: { push?: (event: unknown) => void; signal?: AbortSignal }) => unknown;
type Opening = Record<string, unknown> & { mcpServers: Record<string, { type: string; url: string; headers?: Record<string, string> }>; appendSystemPrompt?: string[] };

/**
 * The plugin's server half, loaded from exactly the directory `tropero plugin path` prints, in a fake Paseo daemon that only records what the
 * plugin registers. Every answer goes through the plugin's own schema, as the Paseo app does before handing it to a screen.
 */
async function plugin(s: Sandbox) {
  const dir = (await s.cli("plugin", "path")).out;
  const { default: contribute } = (await import(pathToFileURL(path.join(dir, "index.server.ts")).href)) as { default: (server: unknown) => unknown };
  const handlers = new Map<string, { contract: Contract; handler: Handler }>();
  const hooks = new Map<string, (event: { request: Opening }, context: unknown) => Promise<Opening | undefined>>();
  const previous = process.env.TROPERO_HOME;
  process.env.TROPERO_HOME = s.home;
  try {
    contribute({
      handle: (contract: Contract, handler: Handler) => void handlers.set(contract.name, { contract, handler }),
      addHook: (name: string, hook: (event: { request: Opening }, context: unknown) => Promise<Opening | undefined>) => void hooks.set(name, hook),
    });
  } finally {
    if (previous === undefined) delete process.env.TROPERO_HOME;
    else process.env.TROPERO_HOME = previous;
  }
  const entry = (name: string) => handlers.get(name) ?? assert.fail(`the plugin registered no "${name}"`);
  return {
    dir,
    rpc: async <T>(name: string, input: unknown = {}): Promise<T> => {
      const { contract, handler } = entry(name);
      called.add(name);
      return (contract.output as Schema).parse(await handler(contract.input.parse(input), {})) as T;
    },
    /** `stop()`: the person leaves the screen. */
    watch: <T>(name: string) => {
      const { contract, handler } = entry(name);
      const events: T[] = [];
      const leave = new AbortController();
      void handler(contract.input.parse({}), { push: (event) => void events.push((contract.event as Schema).parse(event) as T), signal: leave.signal });
      return { events, stop: () => leave.abort() };
    },
    /** Returns the changed open, or `undefined` when the hook changes nothing. */
    opening: (request: Partial<Opening> & { agentId: string; provider: string; cwd: string }) =>
      (hooks.get("agent.open.before") ?? assert.fail("the plugin registered no hook"))(
        { request: { workspaceId: null, reason: "create", purpose: "interactive", title: null, background: false, labels: {}, metadata: {}, tools: [], env: {}, mcpServers: {}, ...request } },
        {},
      ),
  };
}

type Item = { key: string; what: string; text: string; needsYou: boolean; next: string[]; act: { kind: string } | null };
/** Every call of the plugin this file made against a running tropero; the last case compares it with the plugin's table. */
const called = new Set<string>();

type Listed = { ok: true; data: { inbox: Item[] } } | { ok: false; why: string };
type Trees = { ok: true; trees: Array<{ root: string; nodes: Array<{ handle: string; hostSessionId: string }> }>; waiting: number } | { ok: false; why: string };
const notRunning = (home: string) => `No tropero daemon is running with its data in ${home}. Start it with "tropero serve"; if one runs with another data directory, give the Paseo daemon the same TROPERO_HOME.`;

describe("tropero's Paseo plugin, against a running tropero", () => {
  it("is the folder that \"tropero plugin path\" prints, with the manifest and the two halves Paseo compiles", async () => {
    const s = await sandbox();
    try {
      const printed = await s.cli("plugin", "path");
      assert.equal(printed.code, 0, printed.err);
      assert.equal(path.isAbsolute(printed.out), true, printed.out);
      const manifest = JSON.parse(readFileSync(path.join(printed.out, "paseo-plugin.json"), "utf8")) as { id: string; requirements: { paseo: string } };
      assert.deepEqual([manifest.id, manifest.requirements.paseo], ["tropero", ">=0.18.2"]);
      assert.deepEqual([existsSync(path.join(printed.out, "index.server.ts")), existsSync(path.join(printed.out, "index.client.tsx"))], [true, true]);

      const other = await s.cli("plugin", "install");
      assert.equal(other.code, 1);
      assert.equal(other.err, 'error: plugin has one command, "tropero plugin path": it prints the folder to install with: paseo plugin install "$(tropero plugin path)"');
    } finally {
      await s.cleanup();
    }
  });

  it("shows the trees and the inbox the command line shows, and approves, denies and answers in the words the command line prints", async () => {
    const s = await sandbox();
    try {
      const repo = path.join(s.home, "repo");
      mkdirSync(repo);
      const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      git(repo, "init", "-q", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# A project\n");
      git(repo, "add", "-A");
      git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "first commit");
      await s.start();
      await s.cli("manager", "--provider", "fake/model", "--cwd", repo);
      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "Make the login retry three times.", behavior: "queue" });
      await s.host.waitForTurn(asHostSessionId("fake_1"), 2_000);
      await s.cli("call", "manager-1", "delegate_work", JSON.stringify({ title: "Retry the login", goal: "Start in src/auth.", acceptance: ["The login retries three times."] }));
      const branch = "tropero/lead-1-retry-the-login";
      const status = async () => JSON.parse((await s.cli("status", "--json")).out) as StatusReport;
      let [worktree, session] = ["", ""];
      await until(async () => {
        const now = await status();
        worktree = now.trees.find((tree) => tree.root === "lead-1")?.cwd ?? "";
        session = now.sessions.find((entry) => entry.handle === "lead-1")?.hostSessionId ?? "";
        return worktree !== "";
      }, "lead-1 to open in its worktree");
      const p = await plugin(s);

      // The tree screen: exactly the trees of `tropero status`, each node with its host session so the app can open it.
      const first = p.watch<Trees>("tree.watch");
      await until(() => first.events.length > 0, "the tree screen gets its first picture");
      const shown = first.events[0] as Extract<Trees, { ok: true }>;
      assert.equal(shown.ok, true);
      assert.deepEqual(shown.trees.map((tree) => tree.root), (await status()).trees.map((tree) => tree.root));
      assert.deepEqual(
        shown.trees.map((tree) => [tree.nodes[0]?.handle, tree.nodes[0]?.hostSessionId]),
        [
          ["manager-1", "fake_1"],
          ["lead-1", session],
        ],
      );
      assert.equal(shown.waiting, 0);

      // Two items waiting for the person: an approval that needs the branch name retyped, and a question.
      writeFileSync(path.join(worktree, "notes.txt"), "what I found\n");
      await s.host.waitForTurn(asHostSessionId(session), 2_000);
      await s.cli("close", "lead-1");
      const manager = await s.mcpFor("fake_1");
      await manager.callTool({ name: "ask_user", arguments: { question: "Staging or production first?" } });
      const listed = await p.rpc<Listed>("inbox.list");
      assert.equal(listed.ok, true);
      const items = (listed as Extract<Listed, { ok: true }>).data.inbox;
      const told = (await s.cli("inbox")).out;
      for (const item of items) assert.ok(told.includes(item.what), `the command line shows "${item.what}" too`);
      assert.deepEqual(
        items.map((item) => [item.needsYou, item.act]),
        [
          [true, { kind: "decide", id: 1, confirm: branch }],
          [true, { kind: "answer", agent: "manager-1" }],
        ],
      );
      assert.match(items[0]?.what ?? "", /^Removing the worktree of lead-1 would delete files that exist nowhere else/);
      assert.match(items[1]?.text ?? "", /Staging or production first\?/);

      // Approving without retyping the branch name: tropero refuses, and the plugin passes on exactly that sentence.
      assert.deepEqual(await p.rpc("inbox.decide", { id: 1, approve: true }), {
        ok: false,
        said: `Approving item 1 deletes files that exist nowhere else. Repeat the branch name to confirm. tropero approve 1 ${branch}`,
      });
      assert.equal(existsSync(path.join(worktree, "notes.txt")), true);
      assert.deepEqual(await p.rpc("inbox.decide", { id: 1, approve: true, confirm: branch }), { ok: true, said: `Approved item 1: the worktree at ${worktree} is removed, with the files that existed only there.` });
      assert.equal(existsSync(worktree), false);
      assert.deepEqual(await p.rpc("inbox.decide", { id: 1, approve: false, note: "Too late." }), { ok: false, said: 'Item 1 was already approved. Run "tropero inbox" to see what is still waiting.' });

      const asking = (await p.rpc<Extract<Listed, { ok: true }>>("inbox.list")).data.inbox.find((item) => item.act?.kind === "answer");
      assert.ok(asking, "the Manager's question is in the list");
      // The question the person is reading was closed elsewhere: this answer does not land on a question they have not read.
      assert.deepEqual(await p.rpc("inbox.answer", { agent: "manager-1", answer: "Staging first.", item: "ask:0" }), {
        ok: false,
        said: 'The question of manager-1 that you were reading is closed, so your answer was not sent. manager-1 has another question open: read it in "tropero inbox" before you answer.',
      });
      assert.deepEqual(await p.rpc("inbox.answer", { agent: "manager-1", answer: "Staging first.", item: asking.key }), { ok: true, said: "Answer sent to manager-1: it reads it at the start of its next turn. Its question is closed." });
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("<user-answer>\nStaging first.\n</user-answer>")), "the answer reaches the Manager in the user's words");
      assert.deepEqual(await p.rpc("inbox.list"), { ok: true, data: { inbox: [] } });

      // The person leaves the tree screen and comes back: the picture is read again from tropero, not the old copy.
      first.stop();
      const second = p.watch<Trees>("tree.watch");
      await until(() => second.events.length > 0, "the tree screen gets a fresh picture");
      assert.deepEqual((second.events[0] as Extract<Trees, { ok: true }>).trees.map((tree) => tree.root), ["manager-1"]);
      second.stop();
      await manager.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows on its first screen what the command line says about the daemon and today's tokens, draws only the actions tropero lists, and halts, resumes and raises today's limit in the command line's words", async () => {
    const s = await sandbox();
    try {
      const daemon = await s.start(0, { orchestrator: { ...TUNING.orchestrator, limits: { environmentTokensPerDay: 20_000 } } });
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      const p = await plugin(s);
      type Overview = { ok: true; data: { version: string; host: { connected: boolean }; trees: unknown[]; day: { limit: number | null; used: number; state: string }; daySaid: string; acts: string[] } };
      const read = async () => (await p.rpc<Overview>("overview.read")).data;
      const first = await read();
      assert.deepEqual([first.version, first.host.connected, first.trees.length, first.day, first.acts], [(await s.cli("version")).out, true, 1, { limit: 20_000, used: 0, state: "open" }, ["halt_all", "raise_day"]]);
      assert.equal(first.daySaid, (await s.cli("budget", "--environment")).out.replaceAll("\n", " "));
      assert.equal(JSON.stringify(first).includes(daemon.info.adminToken), false, "the admin token never reaches the app");

      await s.cli("chief", "--provider", "fake/model", "--cwd", s.home);
      assert.deepEqual((await read()).acts, ["halt_all", "halt_staff", "raise_day"]);
      assert.deepEqual(await p.rpc("halt", { staff: true }), { ok: true, said: 'Halted 1 session: nothing in it runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.\n- lead-1 (Lead): halted' });
      assert.deepEqual((await read()).acts, ["halt_all", "halt_staff", "resume_all", "raise_day"]);
      const all = await p.rpc<{ ok: boolean; said: string }>("halt", { all: true });
      assert.ok(all.ok && all.said.endsWith('\nUntil "tropero resume --all", no trigger with --auto opens a session or writes to one: its events are held, and "tropero inbox" says so.'), all.said);
      assert.deepEqual((await read()).acts, ["halt_staff", "resume_all", "raise_day"], "everything is halted: there is nothing left to halt");
      // The same order from the command line, at the same moment, gets the same words.
      assert.equal((await p.rpc<{ said: string }>("halt", { all: true })).said, (await s.cli("halt", "--all")).out);
      assert.deepEqual(await p.rpc("resume", { all: true }), { ok: true, said: "Resumed chief-1, lead-1. Each reads first that it was halted, then what was kept for it." });
      assert.deepEqual(await p.rpc("halt", {}), { ok: false, said: 'One of "session", "staff": true or "all": true is required.' });

      assert.deepEqual(await p.rpc("day.raise", { add: "lots" }), { ok: false, said: '"lots" is not a number of tokens; write for example 5000000, 500k or 5M' });
      const raised = await p.rpc<{ ok: boolean; said: string }>("day.raise", { add: "5k" });
      assert.match(raised.said, /^Limit raised for today\.\nAll sessions together have used 0 of 25k tokens allowed for today \(.+\), 5\.0k of that limit added by you\.$/);
      assert.equal((await read()).day.limit, 25_000);
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lists on the tree screen the actions tropero allows for each session, and each button does what its command does, in the command's words", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      await s.cli("call", "lead-1", "delegate_agent", JSON.stringify({ agent_type: "generalist", title: "Rename the module", task: "[[sleep:5000]] Rename it.", acceptance: ["The task is done."] }));
      const p = await plugin(s);
      type Acts = { ok: true; trees: Array<{ budget: { limit: number | null }; nodes: Array<{ handle: string; owner: string | null; acts: string[] }> }> };
      /** What the screen draws right now: a fresh watch reads tropero at once. */
      const acts = async () => {
        const watch = p.watch<Acts>("tree.watch");
        await until(() => watch.events.length > 0, "the tree screen gets a picture");
        watch.stop();
        return (watch.events[0] as Acts).trees.flatMap((tree) => tree.nodes.map((node) => [node.handle, node.owner, node.acts]));
      };
      const said = (name: string, input: unknown) => p.rpc<{ ok: boolean; said: string }>(name, input);
      await until(async () => JSON.stringify((await acts())[1]) === JSON.stringify(["generalist-1", "lead-1", ["steer", "stop"]]), "the agent is at work");
      assert.deepEqual((await acts())[0], ["lead-1", null, ["renew", "halt", "stop_agents", "raise", "close"]]);

      // A message to an agent is the Lead's own tool, called in its place, as "tropero call" does.
      const steer = { session: "lead-1", tool: "steer_agent", args: { agent: "generalist-1", message: "Skip the tests." } };
      const steered = await said("session.call", steer);
      assert.equal(steered.ok, true, steered.said);
      assert.match(steered.said, /generalist-1/);
      const refused = await said("session.call", { ...steer, args: { agent: "nobody-9", message: "Hello." } });
      assert.equal(refused.ok, false, "a tool that refuses is not shown as done");
      assert.equal(refused.said, (await s.cli("call", "lead-1", "steer_agent", JSON.stringify({ agent: "nobody-9", message: "Hello." }))).err);

      assert.deepEqual(await said("agent.stop", { session: "generalist-1", reason: "Wrong module." }), { ok: true, said: "stopped generalist-1 (what it had done is kept as result:generalist-1#1)\nlead-1 is told what you stopped." });
      assert.deepEqual(await said("agent.stop", { session: "lead-1" }), { ok: false, said: 'lead-1 has no agents at work. Run "tropero status" to see what is running.' });
      assert.match((await said("tree.raise", { session: "lead-1", add: "1M" })).said, /^Limit raised\. lead-1 and its agents have used \S+ of 21\.0M tokens\.\nlead-1 can start and continue agents\. /);
      assert.deepEqual(await said("tree.raise", { session: "lead-1", add: "a lot" }), { ok: false, said: '"a lot" is not a number of tokens; write for example 5000000, 500k or 5M' });

      assert.match((await said("halt", { session: "lead-1" })).said, /^Halted 1 session: .*\n- lead-1 \(Lead\): halted/);
      assert.deepEqual((await acts())[0], ["lead-1", null, ["resume", "close"]], "a halted Lead can only be resumed or closed");
      assert.deepEqual(await said("seat.renew", { session: "lead-1" }), { ok: false, said: 'lead-1 is halted. Resume it first with "tropero resume lead-1", then renew it.' });
      assert.deepEqual(await said("resume", { session: "lead-1" }), { ok: true, said: "Resumed lead-1. It reads first that it was halted, then what was kept for it." });

      const renewed = await said("seat.renew", { session: "lead-1", mode: "orchestrate", note: false });
      assert.match(renewed.said, /^lead-1 continues in a fresh session on fake\/model \(orchestrate\); this is its session 2\.\n/);
      assert.deepEqual(await said("seat.renew", { session: "lead-1", mode: "fast" }), { ok: false, said: (await s.cli("renew", "lead-1", "--mode", "fast")).err.replace(/^error: /, "").replace("\n", " ") });
      assert.match((await said("seat.close", { session: "lead-1" })).said, /^lead-1 is closed, and its session \S+ is stopped\.$/);
      assert.deepEqual(await acts(), []);
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lists on the projects screen what tropero allows in each project, opens a Lead from the form with tropero's own provider when that field is left empty, and trusts a project, in the command line's words", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("config", "set", "lead.provider", "fake/model");
      await s.cli("lead", "--cwd", s.home);
      const p = await plugin(s);
      const root = realpathSync(s.home);
      type Read = { ok: true; data: { projects: Array<{ name: string; root: string; kind: string; trusted: boolean; seats: Array<{ handle: string }>; acts: string[] }>; seat: unknown; acts: string[] } };
      const read = async () => (await p.rpc<Read>("projects.read")).data;
      const said = (name: string, input: unknown) => p.rpc<{ ok: boolean; said: string }>(name, input);
      const first = await read();
      assert.deepEqual(first.seat, { provider: "fake/model", mode: "flexible", modes: ["flexible", "orchestrate"] });
      assert.deepEqual(first.acts, ["lead", "manager", "chief", "trust"]);
      assert.deepEqual(first.projects.map((project) => [project.name, project.root, project.kind, project.trusted, project.seats.map((seat) => seat.handle), project.acts]), [[path.basename(root), root, "folder", false, ["lead-1"], ["trust", "lead", "manager", "chief", "types"]]]);

      const opened = await said("seat.open", { role: "lead", cwd: root, mode: "orchestrate", title: "Shop", prompt: "Say hello." });
      assert.match(opened.said, /^lead-2 is ready on fake\/model in \S+ \(orchestrate: it reads and delegates, and cannot change files or run commands\)\nPaseo agent: fake_2\n/);
      assert.equal(opened.ok, true);
      assert.ok((await s.received("fake_2")).some((text) => text.includes("Say hello.")), "the first message reaches the new session");
      assert.deepEqual(await said("seat.open", { role: "lead", cwd: root, mode: "fast" }), { ok: false, said: 'Unknown Lead mode "fast". Use one of: flexible, orchestrate.' });
      assert.match((await said("seat.open", { role: "chief", cwd: root })).said, /^chief-1 is ready on fake\/model .*\nIt supervises: lead-1, lead-2$/s);
      assert.deepEqual((await read()).projects[0]?.acts, ["trust", "lead", "manager", "types"], "there is one Chief, so no second one is offered");

      assert.deepEqual(await said("project.trust", { dir: root, trusted: true }), { ok: true, said: (await s.cli("trust", root)).out });
      assert.deepEqual([(await read()).projects[0]?.trusted, (await read()).projects[0]?.acts[0]], [true, "untrust"]);
      assert.deepEqual(await said("project.trust", { dir: root, trusted: false }), { ok: true, said: `no longer trusted: ${root}` });
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows the settings with what waits for a restart, changes one in the words of \"tropero config set\", and passes on tropero's refusal of a wrong value, of a setting kept for the command line, and of a restart nothing would follow", async () => {
    const s = await sandbox();
    try {
      const first = await s.start();
      const p = await plugin(s);
      type Read = { ok: true; data: { file: string; settings: Array<{ key: string; value: string; running: string; waits: boolean; choices: string[]; acts: string[] }>; waiting: number; said: string; acts: string[] } };
      const read = async () => (await p.rpc<Read>("config.read")).data;
      const one = async (key: string) => (await read()).settings.find((setting) => setting.key === key);
      const said = (name: string, input: unknown) => p.rpc<{ ok: boolean; said: string }>(name, input);
      assert.deepEqual([(await read()).file, (await read()).waiting, (await read()).acts], [path.join(s.home, "config.json"), 0, []]);
      const { describe: _describe, ...mode } = (await one("lead.mode")) as Record<string, unknown>;
      assert.deepEqual(mode, { key: "lead.mode", value: "flexible", text: "flexible", fallback: "flexible", running: "flexible", waits: false, note: "This is the default.", hint: "Text; empty for none", choices: ["flexible", "orchestrate"], acts: ["set"] });
      assert.deepEqual((await one("port"))?.acts, []);

      const changed = await said("config.write", { key: "lead.mode", value: "orchestrate" });
      assert.deepEqual(changed, { ok: true, said: (await s.cli("config", "set", "lead.mode", "orchestrate")).out });
      assert.deepEqual([(await one("lead.mode"))?.value, (await one("lead.mode"))?.running, (await one("lead.mode"))?.waits, (await one("lead.mode"))?.acts], ["orchestrate", "flexible", true, ["set", "unset"]]);
      assert.equal((await read()).said, '1 change waits for a restart of tropero: lead.mode. This tropero was started with --no-supervise, so it cannot restart itself: stop it, and run "tropero serve" again.');
      assert.deepEqual(await said("config.write", { key: "lead.mode", value: "solo" }), { ok: false, said: 'Setting "lead.mode" must be one of flexible, orchestrate; got "solo".' });
      assert.deepEqual(await said("config.write", { key: "paseoUrl", value: "ws://elsewhere/ws" }), { ok: false, said: "paseoUrl is changed at the command line only: a wrong value would leave tropero unable to start, with no screen to put it right. Run: tropero config set paseoUrl <value>" });
      assert.deepEqual(await said("config.write", { key: "lead.mode", value: null }), { ok: true, said: (await s.cli("config", "unset", "lead.mode")).out });
      assert.equal((await read()).waiting, 0);

      assert.deepEqual(await said("restart", {}), { ok: false, said: 'This tropero was started with --no-supervise, so nothing would start it again. Stop it, and run "tropero serve" again.' });
      let restarts = 0;
      await first.close();
      await s.start(0, { onRestart: () => void restarts++ });
      assert.deepEqual((await read()).acts, ["restart"]);
      assert.deepEqual(await said("restart", {}), { ok: true, said: "tropero is restarting. It reads its settings again, and every session goes on where it was. The screens read again in a few seconds." });
      await until(() => restarts === 1, "tropero asks its supervisor for the restart");
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows the triggers, the rooms and a project's agent types as their commands print them, and changes and removes a trigger without a secret ever reaching the app", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-plugin-trigger-")));
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      await s.start();
      const added = await s.cli("trigger", "add", "issues", "--repo", "acme/shop", "--project", repo, "--on", "issues.opened", "--say", "Reproduce it.", "--provider", "fake/model");
      const secret = /shown this once: ([0-9a-f]{64})/.exec(added.out)?.[1] as string;
      const p = await plugin(s);
      type Read = { ok: true; data: { shown: Array<{ name: string; lines: string[]; form: { say: string }; acts: string[] }>; notes: string[]; problem: string | null; add: string } };
      const read = async () => (await p.rpc<Read>("triggers.read")).data;
      const said = (name: string, input: unknown) => p.rpc<{ ok: boolean; said: string }>(name, input);
      const first = await read();
      assert.deepEqual([first.shown.map((trigger) => [trigger.name, trigger.form.say, trigger.acts]), first.problem], [[["issues", "Reproduce it.", ["auto", "change", "remove"]]], null]);
      assert.ok(first.shown[0]?.lines.includes('  Each event:  waits for your approval in "tropero inbox"'));
      assert.equal(JSON.stringify(first).includes(secret), false, "the secret is not in what the screen reads");

      const changed = await said("trigger.change", { name: "issues", say: "Reproduce it, then propose a fix.", perDay: "5", tokensPerDay: "1M", from: "alice" });
      assert.ok(changed.ok && changed.said.startsWith('Changed the trigger "issues".\n') && changed.said.includes('\n  You said:    "Reproduce it, then propose a fix."\n') && !changed.said.includes(secret), changed.said);
      assert.deepEqual(await said("trigger.change", { name: "issues", auto: true, tokensPerDay: "lots" }), { ok: false, said: '"lots" is not a number of tokens; write for example 5000000, 500k or 5M' });
      assert.equal((await said("trigger.change", { name: "issues", auto: true })).ok, true);
      assert.deepEqual((await read()).shown[0]?.acts, ["ask", "change", "remove"]);
      assert.deepEqual(await said("trigger.remove", { name: "issues" }), { ok: true, said: 'Removed the trigger "issues" and its secret. Deliveries to its address are refused from now on, and an event from it that still waits in "tropero inbox" is not passed on if you approve it.\nRemove the webhook in the repository\'s settings as well, or stop the forwarder: GitHub keeps sending until then.' });
      assert.deepEqual([(await read()).shown, (await read()).notes.length], [[], 1]);

      type Rooms = { ok: true; data: { rooms: Array<{ provider: string; login: string; command: string }>; notes: string[] } };
      const rooms = (await p.rpc<Rooms>("rooms.read")).data;
      assert.deepEqual(rooms.rooms.map((room) => [room.provider, room.command]), [["claude", "tropero room login claude"], ["pi", "tropero room login pi"]]);
      assert.equal(rooms.notes.length, 3);
      type Types = { ok: true; data: { rows: string[][]; notes: string[] } } | { ok: false; why: string };
      const types = await p.rpc<Types>("definitions.read", { cwd: repo });
      assert.ok(types.ok && types.data.rows.some((row) => row[0] === "generalist") && types.data.notes.at(-1)?.startsWith("project and private layers skipped: "));
      const missing = await p.rpc<Types>("definitions.read", { cwd: path.join(repo, "no-such-folder") });
      assert.ok(!missing.ok && missing.why !== "", "a folder that is gone is answered with tropero's reason, not with a broken screen");
      rmSync(repo, { recursive: true, force: true });
    } finally {
      await s.cleanup();
    }
  });

  it("gives a session the user opened tropero's tools through its hook, so that the session becomes a Lead at its first call; a session tropero opened, and any session when tropero is off or stopped, opens unchanged", async () => {
    const s = await sandbox();
    try {
      const daemon = await s.start(0, { attach: ["fake"] });
      const p = await plugin(s);
      const hand = await s.host.createSession({ provider: "fake/model", cwd: s.home });
      const opened = await p.opening({ agentId: hand.id, provider: "fake", cwd: s.home, mcpServers: { notes: { type: "http", url: "http://127.0.0.1:1/notes" } }, appendSystemPrompt: ["Be brief."] });
      assert.ok(opened, "the opening is changed");
      assert.deepEqual(Object.keys(opened.mcpServers), ["notes", "tropero"], "the servers the session had stay");
      assert.equal(opened.appendSystemPrompt?.[0], "Be brief.");
      assert.match(opened.appendSystemPrompt?.[1] ?? "", /^The user opened this session directly, and tropero's tools are available in it\./);
      assert.equal(JSON.stringify(opened).includes(daemon.info.adminToken), false, "the admin token never leaves the plugin's server half");

      const server = opened.mcpServers.tropero as Opening["mcpServers"][string];
      const client = new Client({ name: "hand-opened", version: "0.0.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers ?? {} } }));
      assert.ok((await client.listTools()).tools.some((tool) => tool.name === "delegate_agent"));
      assert.deepEqual((JSON.parse((await s.cli("status", "--json")).out) as StatusReport).trees, [], "listing the tools makes no Lead");
      assert.match(textOf(await client.callTool({ name: "list_agents", arguments: {} })), /^This session is now lead-1, a Lead in tropero\. /);
      assert.deepEqual((JSON.parse((await s.cli("status", "--json")).out) as StatusReport).trees.map((tree) => [tree.root, tree.cwd]), [["lead-1", s.home]]);
      assert.ok(s.log.some((line) => line.startsWith("lead-1 is a session the user opened themself in ")), s.log.join("\n"));
      await client.close();

      // The same session opened again: the same configuration, so Paseo does not treat the session as changed.
      assert.deepEqual((await p.opening({ agentId: hand.id, provider: "fake", cwd: s.home, reason: "resume" }))?.mcpServers.tropero, server);

      // A session tropero opened itself already carries a server named `tropero`: the hook leaves it alone.
      await s.cli("lead", "--provider", "fake/model", "--cwd", path.dirname(s.home));
      const own = s.host.specOf(asHostSessionId("fake_2"));
      assert.ok(own?.mcpServers?.tropero, "tropero gave its own Lead its tools");
      assert.equal(await p.opening({ agentId: "fake_2", provider: "fake", cwd: own.cwd, labels: own.labels ?? {}, mcpServers: own.mcpServers as Opening["mcpServers"] }), undefined);

      // tropero stops: every session opens as without the plugin, and the screen says why it is empty.
      await daemon.close();
      const later = await s.host.createSession({ provider: "fake/model", cwd: s.home });
      assert.equal(await p.opening({ agentId: later.id, provider: "fake", cwd: s.home }), undefined);
      assert.deepEqual(await p.rpc("inbox.list"), { ok: false, why: notRunning(s.home) });
      assert.deepEqual(await p.rpc("inbox.answer", { agent: "lead-1", answer: "Yes.", item: "notice:1" }), { ok: false, said: notRunning(s.home) });

      // tropero runs without attaching turned on (the daemon's default in tests): no session is attached.
      const off = await sandbox();
      try {
        await off.start();
        const q = await plugin(off);
        const plain = await off.host.createSession({ provider: "fake/model", cwd: off.home });
        assert.equal(await q.opening({ agentId: plain.id, provider: "fake", cwd: off.home }), undefined);
      } finally {
        await off.cleanup();
      }
    } finally {
      await s.cleanup();
    }
  });

  it("gives a session it attached the same token after a restart of tropero, from a key that only the user can read and that is not in the ledger", async () => {
    const s = await sandbox();
    try {
      // An existing data directory, open for others to read: tropero closes it.
      chmodSync(s.home, 0o755);
      const first = await s.start(0, { attach: ["fake"] });
      const p = await plugin(s);
      const hand = await s.host.createSession({ provider: "fake/model", cwd: s.home });
      const tokenOf = async () => (await p.opening({ agentId: hand.id, provider: "fake", cwd: s.home }))?.mcpServers.tropero?.headers?.Authorization;
      const token = await tokenOf();
      assert.match(token ?? "", /^Bearer trp_/);
      assert.deepEqual([statSync(s.home).mode & 0o777, statSync(path.join(s.home, "attach-secret")).mode & 0o777, statSync(path.join(s.home, "daemon.json")).mode & 0o777], [0o700, 0o600, 0o600]);
      const key = readFileSync(path.join(s.home, "attach-secret"), "utf8").trim();
      await first.close();
      for (const file of ["ledger.db", "ledger.db-wal"]) {
        if (existsSync(path.join(s.home, file))) assert.equal(readFileSync(path.join(s.home, file)).includes(key), false, `${file} holds the key`);
      }
      await s.start(0, { attach: ["fake"] });
      assert.equal(await tokenOf(), token);
    } finally {
      await s.cleanup();
    }
  });

  it("has run every call of the plugin's table against a running tropero in the cases above", async () => {
    const { RELAYS } = (await import("../../host-paseo/plugin/server/relays.ts")) as { RELAYS: ReadonlyArray<{ name: string }> };
    assert.deepEqual(RELAYS.map((relay) => relay.name).filter((name) => !called.has(name)), []);
  });
});

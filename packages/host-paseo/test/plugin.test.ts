import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { PLUGIN_DIR } from "../src/plugin.ts";
import { attach, type Opening } from "../plugin/server/attach.ts";
import { RELAYS } from "../plugin/server/relays.ts";
import { ask, type Reply } from "../plugin/server/tropero.ts";
import { watcher } from "../plugin/server/watch.ts";
import type { TreeEvent } from "../plugin/shared/contracts.ts";
import { VERSION } from "../plugin/shared/version.ts";

const notRunning = (home: string) => `No tropero daemon is running with its data in ${home}. Start it with "tropero serve"; if one runs with another data directory, give the Paseo daemon the same TROPERO_HOME.`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cleanups: Array<() => unknown> = [];
after(async () => {
  for (const cleanup of cleanups) await cleanup();
});

const opening = (over: Partial<Opening> = {}): Opening => ({ agentId: "agent-1", provider: "claude", cwd: "/work/shop", purpose: "interactive", background: false, labels: {}, mcpServers: {}, ...over });
const YES: Reply = { ok: true, body: { attach: true, url: "http://127.0.0.1:7/mcp", token: "trp_abc", prompt: "Rules." } };

async function door(answer: (req: http.IncomingMessage, res: http.ServerResponse) => void, token = "admin-1", version: string | null = VERSION) {
  const home = mkdtempSync(path.join(os.tmpdir(), "tropero-plugin-"));
  const server = http.createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const write = (adminToken: string) => writeFileSync(path.join(home, "daemon.json"), JSON.stringify({ port, adminToken, ...(version === null ? {} : { version }) }));
  write(token);
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { home, write, close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))) };
}

describe("the plugin's hook on a session that is about to open", () => {
  it("asks tropero about a session the user opened, and adds what tropero answers to what the session already had", async () => {
    const asked: unknown[] = [];
    const changed = await attach(opening({ mcpServers: { notes: { type: "http", url: "http://notes" } }, appendSystemPrompt: ["Be brief."] }), async (body) => (asked.push(body), YES));
    assert.deepEqual(asked, [{ session: "agent-1", provider: "claude", cwd: "/work/shop" }]);
    assert.deepEqual(changed?.mcpServers, { notes: { type: "http", url: "http://notes" }, tropero: { type: "http", url: "http://127.0.0.1:7/mcp", headers: { Authorization: "Bearer trp_abc" } } });
    assert.deepEqual(changed?.appendSystemPrompt, ["Be brief.", "Rules."]);
  });

  it("leaves alone, without asking anyone, a session read for its history, a hidden one, one that carries tropero's tools already, one tropero labelled, a child of another agent and a scheduled run", async () => {
    const asked: unknown[] = [];
    const never = async (body: unknown) => (asked.push(body), YES);
    const untouched: Array<[string, Partial<Opening>]> = [
      ["history", { purpose: "history" }],
      ["hidden", { background: true }],
      ["has the server", { mcpServers: { tropero: { type: "http", url: "http://127.0.0.1:7/mcp" } } }],
      ["labelled by tropero", { labels: { "tropero.op": "op_1" } }],
      ["child", { labels: { "paseo.parent-agent-id": "agent-0" } }],
      ["scheduled", { labels: { "paseo.schedule-id": "s-1" } }],
    ];
    for (const [what, over] of untouched) assert.equal(await attach(opening(over), never), undefined, what);
    assert.deepEqual(asked, []);
  });

  it("opens the session unchanged when the opening has a shape it does not know, or asking tropero throws", async () => {
    const strange = { agentId: "agent-1", provider: "claude", cwd: "/work/shop", purpose: "interactive", background: false } as unknown as Opening;
    assert.equal(await attach(strange, async () => YES), undefined);
    assert.equal(await attach(opening(), async () => Promise.reject(new Error("the relay broke"))), undefined);
  });

  it("opens the session unchanged whenever tropero does not say yes in the form it knows", async () => {
    const answers: Reply[] = [
      { ok: false, why: notRunning("/nowhere") },
      { ok: true, body: { attach: false, why: "attach.providers does not list pi" } },
      { ok: true, body: { attach: true, url: "http://127.0.0.1:7/mcp" } },
      { ok: true, body: null },
    ];
    for (const answer of answers) assert.equal(await attach(opening(), async () => answer), undefined, JSON.stringify(answer));
  });
});

describe("the plugin asking tropero", () => {
  it("reads the port and the token again at every call, and passes tropero's own refusal on as a sentence", async () => {
    const seen: string[] = [];
    const d = await door((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      if (req.headers.authorization !== "Bearer admin-2") return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Missing or invalid admin token." } }));
      if (req.url === "/control/decide") return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Item 9 does not exist.", nextAction: 'Run "tropero inbox".' } }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ inbox: [] }));
    });
    assert.deepEqual(await ask(d.home, "GET", "inbox"), { ok: false, why: "Missing or invalid admin token." });
    // tropero restarts: a new token in the file, and the next request uses it.
    d.write("admin-2");
    assert.deepEqual(await ask(d.home, "GET", "inbox"), { ok: true, body: { inbox: [] } });
    assert.deepEqual(await ask(d.home, "POST", "decide", { body: { id: 9, approve: true } }), { ok: false, why: 'Item 9 does not exist. Run "tropero inbox".' });
    assert.deepEqual(seen, ["GET /control/inbox Bearer admin-1", "GET /control/inbox Bearer admin-2", "POST /control/decide Bearer admin-2"]);
  });

  it("says tropero is not running when it left no file, left a file nobody listens behind, or left one that is not its own", async () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), "tropero-plugin-"));
    cleanups.push(() => rmSync(empty, { recursive: true, force: true }));
    assert.deepEqual(await ask(empty, "GET", "status"), { ok: false, why: notRunning(empty) });
    writeFileSync(path.join(empty, "daemon.json"), JSON.stringify({ port: "80" }));
    assert.deepEqual(await ask(empty, "GET", "status"), { ok: false, why: notRunning(empty) });

    const d = await door((_req, res) => void res.end("{}"));
    await d.close();
    assert.deepEqual(await ask(d.home, "GET", "status"), { ok: false, why: notRunning(d.home) });
  });

  it("asks nothing of a daemon of another version, and says which two versions met and what to run", async () => {
    let asked = 0;
    const answer = (_req: http.IncomingMessage, res: http.ServerResponse) => void (asked++, res.end("{}"));
    const other = await door(answer, "admin-1", "0.9.0");
    const told = `This plugin belongs to tropero ${VERSION}, and the running daemon is tropero 0.9.0. If "tropero serve" was left running through an upgrade, restart it; then run "paseo plugin reload tropero".`;
    assert.deepEqual(await ask(other.home, "POST", "decide", { body: { id: 1, approve: true } }), { ok: false, why: told });
    const unnamed = await door(answer, "admin-1", null);
    assert.deepEqual(await ask(unnamed.home, "GET", "inbox"), { ok: false, why: told.replace("tropero 0.9.0", "an earlier tropero") });
    assert.equal(asked, 0);
    assert.equal(VERSION, (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version, "the plugin carries the version of the tropero it ships with");
  });

  it("gives up after the time it was given when tropero takes the connection and stays silent", async () => {
    const d = await door(() => {});
    const started = Date.now();
    const reply = await ask(d.home, "POST", "attach", { body: {}, timeoutMs: 150 });
    assert.equal(reply.ok, false);
    assert.match(reply.ok ? "" : reply.why, /^tropero did not answer within \d+ s\. /);
    assert.equal(reply.ok ? undefined : reply.late, true, "the caller can tell silence from a refusal");
    assert.ok(Date.now() - started < 2_000, "it did not wait for the answer");
  });
});

describe("the plugin's watch on the trees", () => {
  const picture = (roots: string[]): TreeEvent => ({ ok: true, trees: roots.map((root) => ({ root, role: "lead", mode: "flexible", cwd: "/work", supervisor: null, nodes: [], total: { tokens: 0 }, budget: { limit: null, used: 0, state: "open" } })), waiting: 0 });

  it("reads tropero once per beat for everyone watching, pushes only a picture that changed, shows a newcomer the current one at once, and stops reading when the last one leaves", async () => {
    let reads = 0;
    let roots = ["lead-1"];
    const w = watcher(async () => (reads++, picture(roots)), 10);
    const a: TreeEvent[] = [];
    const b: TreeEvent[] = [];
    const [leaveA, leaveB] = [new AbortController(), new AbortController()];
    w.watch((event) => void a.push(event), leaveA.signal);
    await sleep(60);
    assert.deepEqual(a, [picture(["lead-1"])], "the same picture is pushed once however often it is read");
    assert.ok(reads >= 3, "it keeps reading");

    w.watch((event) => void b.push(event), leaveB.signal);
    assert.deepEqual(b, [picture(["lead-1"])], "the newcomer does not wait for a beat");
    const before = reads;
    await sleep(60);
    assert.ok(reads - before <= 8, `two watchers share one loop (${reads - before} reads in 60 ms at one per 10 ms)`);

    roots = ["lead-1", "lead-2"];
    await sleep(40);
    assert.deepEqual([a.length, b.length, a.at(-1), b.at(-1)], [2, 2, picture(["lead-1", "lead-2"]), picture(["lead-1", "lead-2"])]);

    leaveA.abort();
    leaveB.abort();
    assert.equal(w.watchers, 0);
    await sleep(30);
    const stopped = reads;
    await sleep(60);
    assert.equal(reads, stopped, "nobody watches, so tropero is not asked");
  });

  it("does not show a newcomer a picture that was read while nobody watched, and keeps reading after a read that threw", async () => {
    let reads = 0;
    let finish!: (event: TreeEvent) => void;
    const w = watcher(() => {
      reads++;
      if (reads === 1) return new Promise<TreeEvent>((resolve) => (finish = resolve));
      if (reads === 2) return Promise.reject(new Error("the relay broke"));
      return Promise.resolve(picture(["lead-2"]));
    }, 10);
    const leave = new AbortController();
    w.watch(() => {}, leave.signal);
    leave.abort();
    finish(picture(["lead-1"]));
    await sleep(20);

    const seen: TreeEvent[] = [];
    const stay = new AbortController();
    w.watch((event) => void seen.push(event), stay.signal);
    assert.deepEqual(seen, [], "the picture read for the watcher that left is not kept");
    await sleep(60);
    stay.abort();
    assert.deepEqual(seen, [picture(["lead-2"])]);
  });

  it("keeps watching after a watcher's push throws and after a read that tropero could not answer", async () => {
    const pictures: TreeEvent[] = [{ ok: false, why: notRunning("/nowhere") }, picture(["lead-1"])];
    let reads = 0;
    const w = watcher(async () => pictures[Math.min(reads++, 1)] as TreeEvent, 10);
    const seen: TreeEvent[] = [];
    const leave = new AbortController();
    w.watch(() => {
      throw new Error("the app went away");
    }, leave.signal);
    w.watch((event) => void seen.push(event), leave.signal);
    await sleep(60);
    leave.abort();
    assert.deepEqual(seen, pictures);
  });
});

describe("the plugin is thin (D120, D128)", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : []));
  const sources = files(PLUGIN_DIR).map((file) => ({ file: path.relative(PLUGIN_DIR, file), text: readFileSync(file, "utf8") }));
  const imports = (text: string) => [...text.matchAll(/^\s*(?:import|export)\b[^;"']*?\bfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']/gm)].map((match) => (match[1] ?? match[2] ?? match[3]) as string);
  const serverHalf = (file: string) => file === "index.server.ts" || file.startsWith(`server${path.sep}`);

  it("has both halves and the data shapes they share", () => {
    for (const expected of ["index.server.ts", "index.client.tsx", path.join("shared", "contracts.ts")]) assert.ok(sources.some((source) => source.file === expected), expected);
  });

  it("imports only the plugin SDK, React, zod, Node's own modules in the server half, and its own files: nothing of tropero", () => {
    const allowed = /^(@getpaseo\/plugin(\/.*)?|react|react\/jsx-runtime|react-native|@tanstack\/react-query|zod)$/;
    for (const { file, text } of sources) {
      for (const name of imports(text)) {
        if (name.startsWith(".")) {
          const target = path.resolve(PLUGIN_DIR, path.dirname(file), name);
          assert.ok(target.startsWith(PLUGIN_DIR + path.sep), `${file} imports ${name}, a file outside the plugin`);
          // Only the server half reads the admin token: the half that runs in the app imports nothing of the other half.
          if (!serverHalf(file)) assert.ok(!serverHalf(path.relative(PLUGIN_DIR, target)), `${file} runs in the app and imports ${name} from the server half`);
        } else if (name.startsWith("node:")) assert.ok(serverHalf(file), `${file} runs in the app and imports ${name}`);
        else assert.match(name, allowed, `${file} imports ${name}`);
      }
    }
  });

  it("asks tropero in three places only: the table of calls, the watch on the trees and the hook; and every call a screen can make is one row of the table", () => {
    const asks = sources.filter(({ file }) => file !== path.join("server", "tropero.ts")).flatMap(({ file, text }) => [...text.matchAll(/\bask\(/g)].map(() => file));
    assert.deepEqual(asks.sort(), ["index.server.ts", "index.server.ts", path.join("server", "attach.ts"), path.join("server", "relay.ts"), path.join("server", "relay.ts")]);
    assert.equal(sources.filter(({ text }) => /\bfetch\(/.test(text)).map(({ file }) => file).join(), path.join("server", "tropero.ts"));
    const declared = [...(sources.find(({ file }) => file === path.join("shared", "contracts.ts"))?.text ?? "").matchAll(/defineRpc\(\{\s*name: "([^"]+)"/g)].map((match) => match[1] as string);
    assert.ok(declared.length > 0);
    assert.deepEqual(RELAYS.map((relay) => relay.name).sort(), declared.sort());
    for (const relay of RELAYS) assert.match(relay.route, /^[a-z]+(\/[a-z]+)?$/, `${relay.name} goes to one fixed route`);
  });

  it("never names the admin token outside the one file that reads it", () => {
    for (const { file, text } of sources) if (file !== path.join("server", "tropero.ts")) assert.doesNotMatch(text, /adminToken|daemon\.json/, file);
  });

  it("keeps no data of its own and adds no second way to tools: it writes no file, registers no settings, no metadata, no timeline entry and no agent tool", () => {
    // `require(` and `import(` with a name that is not a string: two ways of loading that the check above cannot read.
    const forbidden = /\b(writeFile(Sync)?|appendFile(Sync)?|mkdir(Sync)?|rm(Sync)?|rename(Sync)?|createWriteStream|registerSettings|setMetadata|defineAgentTool|localStorage|AsyncStorage)\b|timeline\s*\.\s*append|\brequire\s*\(|\bimport\s*\(\s*[^"\s]/;
    for (const { file, text } of sources) assert.doesNotMatch(text, forbidden, file);
  });
});

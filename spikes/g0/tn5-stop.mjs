// TN5: kênh nào dừng được agent một cách chắc chắn.
import crypto from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { connect, log, short, sleep, SANDBOX, ROOT } from "./lib.mjs";
import { watch, waitMcp } from "./observe.mjs";
const PROVIDERS = { claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5", pi: process.env.G0_PI ?? "pi/nvidia/minimaxai/minimax-m3.1-flash" };
const name = process.argv[2] ?? "claude"; const provider = PROVIDERS[name];
const HOME = ROOT + "/.g0/home"; const PASEO = new URL("./node_modules/.bin/paseo", import.meta.url).pathname;
const cli = (...args) => { try { return execFileSync(PASEO, [...args, "--home", HOME], { encoding: "utf8", timeout: 60_000 }).trim(); } catch (e) { return "CLI LỖI: " + short(String(e.stderr || e.message), 300); } };
const workerPid = /workerPid: (\d+)/.exec(cli("daemon", "status"))?.[1];
const descendants = () => { try { const all = execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/)); const kids = new Set([workerPid]); let grew = true; while (grew) { grew = false; for (const [pid, ppid] of all) if (kids.has(ppid) && !kids.has(pid)) { kids.add(pid); grew = true; } } return kids.size - 1; } catch { return -1; } };
const c = await connect(); const res = { provider, workerPid };
async function spawnBusy(tag) {
  const token = "tok_" + crypto.randomBytes(9).toString("base64url");
  const agent = await c.agents.create({
    config: { provider, mcpServers: { tropero: { type: "http", url: `http://127.0.0.1:6801/mcp/${token}` } },
      ...(name === "pi" ? {} : { toolPolicy: { preapproved: [{ kind: "mcp", server: "tropero", tool: "slow_wait" }] } }) },
    cwd: SANDBOX, title: `g0-tn5-${name}-${tag}`, labels: { "tropero.g0": "tn5" },
    prompt: "Call the tool `slow_wait` from the MCP server `tropero` with seconds=90. After it returns, reply with exactly NEVER-REACHED.",
  });
  const w = await watch(agent);
  const started = await waitMcp(token, (x) => x.tool === "slow_wait" && x.phase === "start");
  return { agent, w, started: !!started };
}
const snapshot = async (agent) => { const r = await agent.refresh().catch((e) => ({ error: String(e.message) })); const a = r?.agent; return a ? { status: a.status, archivedAt: a.archivedAt ?? null } : (r?.error ?? "không còn"); };
const inList = async (id) => { const l = await c.agents.list({}).catch(() => null); const e = l?.entries ?? []; return e.some((x) => (x.agent?.id ?? x.id) === id); };
try {
  res.procsBaseline = descendants();
  // 1) CLI stop
  { const { agent, w, started } = await spawnBusy("clistop"); const t = Date.now(); const out = cli("stop", agent.id);
    const canceled = await w.waitFor((e) => e.type === "turn_canceled", 20_000); await sleep(1500);
    res.cliStop = { started, cliOut: short(out, 120), canceledMs: canceled ? Date.now() - t : null, after: await snapshot(agent), neverReached: w.events.some((e) => /NEVER-REACHED/.test(e.text ?? "")) };
    const r = await agent.run("Reply with exactly STILL-ALIVE and nothing else.", { timeoutMs: 90_000 }).catch((e) => ({ status: "lỗi", lastMessage: e.message }));
    res.cliStop.usableAfter = /STILL-ALIVE/.test(r.lastMessage ?? ""); w.stop(); res.cliStop.id = agent.id; log("cliStop", short(res.cliStop, 500)); }
  // 2) MCP của daemon: cancel_agent
  { const { agent, w, started } = await spawnBusy("mcpcancel");
    const mcp = new Client({ name: "tropero-g0", version: "0" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:6790/mcp/agents")));
    const tools = (await mcp.listTools()).tools.map((t) => t.name);
    res.daemonMcpTools = tools;
    const t = Date.now(); let callOut;
    try { callOut = await mcp.callTool({ name: "cancel_agent", arguments: { agentId: agent.id } }); } catch (e) { callOut = { error: String(e.message) }; }
    const canceled = await w.waitFor((e) => e.type === "turn_canceled", 20_000); await sleep(1500);
    res.mcpCancel = { started, callOut: short(callOut, 200), canceledMs: canceled ? Date.now() - t : null, after: await snapshot(agent) };
    // kill_agent
    let killOut; try { killOut = await mcp.callTool({ name: "kill_agent", arguments: { agentId: agent.id } }); } catch (e) { killOut = { error: String(e.message) }; }
    await sleep(2000);
    res.mcpKill = { callOut: short(killOut, 200), after: await snapshot(agent), stillListed: await inList(agent.id) };
    await mcp.close().catch(() => {}); w.stop(); log("mcpCancel", short(res.mcpCancel, 400)); log("mcpKill", short(res.mcpKill, 400)); }
  // 3) SDK archive() khi đang chạy
  { const { agent, w, started } = await spawnBusy("archive"); const before = descendants(); const t = Date.now();
    let err = null; await agent.archive().catch((e) => { err = String(e.message); });
    const canceled = await w.waitFor((e) => e.type === "turn_canceled" || e.type === "turn_failed", 15_000); await sleep(3000);
    res.sdkArchive = { started, err, turnEndedMs: canceled ? Date.now() - t : null, endType: canceled?.type ?? null, after: await snapshot(agent), stillListedDefault: await inList(agent.id), procsBefore: before, procsAfter: descendants() };
    w.stop(); log("sdkArchive", short(res.sdkArchive, 500)); }
  // 4) CLI delete khi đang chạy
  { const { agent, w, started } = await spawnBusy("clidelete"); const before = descendants(); const out = cli("delete", agent.id); await sleep(3000);
    res.cliDelete = { started, cliOut: short(out, 160), after: await snapshot(agent), stillListed: await inList(agent.id), procsBefore: before, procsAfter: descendants(), sawCancel: w.count("turn_canceled") };
    w.stop(); log("cliDelete", short(res.cliDelete, 500)); }
  res.procsEnd = descendants();
} catch (e) { res.error = String(e?.stack ?? e); log("LỖI", res.error); }
finally { await c.close(); }
fs.writeFileSync(new URL(`./out-tn5-${name}.json`, import.meta.url), JSON.stringify(res, null, 2));

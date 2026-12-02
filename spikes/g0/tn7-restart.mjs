// TN7: restart daemon giữa lượt. Agent ở trạng thái gì, phiên có tiếp tục được không, tin xếp hàng còn không.
import crypto from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { connect, log, short, sleep, SANDBOX, ROOT } from "./lib.mjs";
import { watch, waitMcp } from "./observe.mjs";
const PROVIDERS = { claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5", pi: process.env.G0_PI ?? "pi/nvidia/minimaxai/minimax-m3.1-flash" };
const name = process.argv[2] ?? "claude"; const provider = PROVIDERS[name];
const HOME = ROOT + "/.g0/home"; const PASEO = new URL("./node_modules/.bin/paseo", import.meta.url).pathname;
const cli = (...args) => { try { return execFileSync(PASEO, [...args, "--home", HOME], { encoding: "utf8", timeout: 120_000 }).trim(); } catch (e) { return "CLI LỖI: " + short(String(e.stderr || e.message), 300); } };
const res = { provider };
let c = await connect();
const snap = async (cl, id) => { const r = await cl.agents.ref(id).refresh().catch((e) => ({ error: String(e.message) })); const a = r?.agent; return a ? { status: a.status, attention: a.attentionReason ?? null, lastError: short(a.lastError ?? null, 120) } : (r?.error ?? "không còn"); };
try {
  const idle = await c.agents.create({ config: { provider }, cwd: SANDBOX, title: `g0-tn7-${name}-idle`, labels: { "tropero.g0": "tn7" },
    prompt: "Remember this codeword for later: BANANA-7. Reply with exactly OK." });
  await idle.waitForFinish(120_000);
  const token = "tok_" + crypto.randomBytes(9).toString("base64url");
  const busy = await c.agents.create({
    config: { provider, mcpServers: { tropero: { type: "http", url: `http://127.0.0.1:6801/mcp/${token}` } },
      ...(name === "pi" ? {} : { toolPolicy: { preapproved: [{ kind: "mcp", server: "tropero", tool: "slow_wait" }] } }) },
    cwd: SANDBOX, title: `g0-tn7-${name}-busy`, labels: { "tropero.g0": "tn7" },
    prompt: "Call the tool `slow_wait` from the MCP server `tropero` with seconds=120. After it returns, reply with exactly SURVIVED." });
  res.busyStarted = !!(await waitMcp(token, (x) => x.tool === "slow_wait" && x.phase === "start"));
  const mid = "g0-" + crypto.randomUUID();
  busy.send("Reply with exactly the word AFTER-RESTART and nothing else.", { activeTurnBehavior: "queue", messageId: mid }).catch((e) => { res.queuedSendError = String(e.message); });
  await sleep(1500);
  res.before = { idle: await snap(c, idle.id), busy: await snap(c, busy.id) };
  const states = []; const poll = setInterval(() => { const s = c.getConnectionState(); if (states.at(-1) !== s) states.push(s); }, 100);
  const t0 = Date.now();
  res.restartOut = short(cli("daemon", "restart"), 200);
  res.restartMs = Date.now() - t0;
  await sleep(4000); clearInterval(poll); res.clientStatesDuringRestart = states;
  // Thử dùng lại client cũ; nếu hỏng thì mở client mới.
  let reused = true;
  try { await c.agents.list({}); } catch (e) { reused = false; res.oldClientError = short(String(e.message), 160); await c.close().catch(() => {}); c = await connect(); }
  res.oldClientUsableAfterRestart = reused;
  res.after = { idle: await snap(c, idle.id), busy: await snap(c, busy.id) };
  const listed = (await c.agents.list({})).entries.map((e) => (e.agent?.id ?? e.id));
  res.stillListed = { idle: listed.includes(idle.id), busy: listed.includes(busy.id) };
  // Theo dõi agent bận 40 giây: lượt cũ có tiếp tục không, tin xếp hàng có được giao không.
  const wb = await watch(c.agents.ref(busy.id));
  await sleep(40_000);
  res.busyEventsAfterRestart = wb.events.filter((e) => e.type !== "timeline").map((e) => e.type);
  res.busyAssistantAfterRestart = short(wb.events.filter((e) => e.item === "assistant_message").map((e) => e.text ?? "").join(""), 120);
  res.busyAfter40s = await snap(c, busy.id); wb.stop();
  // Phiên rảnh: còn nhớ codeword không (chứng minh resume đúng phiên).
  const r = await c.agents.ref(idle.id).run("What was the codeword I asked you to remember? Reply with the codeword only.", { timeoutMs: 120_000 }).catch((e) => ({ status: "lỗi", lastMessage: e.message }));
  res.idleResume = { status: r.status, lastMessage: short(r.lastMessage, 60), remembered: /BANANA-7/.test(r.lastMessage ?? "") };
  // Gửi tin mới cho agent bận trước đó: có dùng lại được không.
  const r2 = await c.agents.ref(busy.id).run("Reply with exactly BUSY-AGENT-USABLE and nothing else.", { timeoutMs: 120_000 }).catch((e) => ({ status: "lỗi", lastMessage: e.message }));
  res.busyUsable = { status: r2.status, lastMessage: short(r2.lastMessage, 80) };
  res.ids = { idle: idle.id, busy: busy.id };
} catch (e) { res.error = String(e?.stack ?? e); }
finally { await c.close().catch(() => {}); }
log(short(res, 2500));
fs.writeFileSync(new URL(`./out-tn7-${name}.json`, import.meta.url), JSON.stringify(res, null, 2));

// TN4: sự kiện lượt có đáng tin không; lấy lại văn bản cuối; đánh thức phiên rảnh; quan hệ cha–con.
import fs from "node:fs";
import { connect, log, short, sleep, SANDBOX } from "./lib.mjs";
import { watch } from "./observe.mjs";
const PROVIDERS = { claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5", pi: process.env.G0_PI ?? "pi/nvidia/minimaxai/minimax-m3.1-flash" };
const name = process.argv[2] ?? "claude"; const provider = PROVIDERS[name];
const c = await connect(); const res = { provider };
const tailText = async (agent) => {
  const page = await agent.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  const entries = page.entries ?? page.items ?? [];
  res.refetchKeys ??= Object.keys(page);
  res.entryKeys ??= entries[0] ? Object.keys(entries[0]) : [];
  const items = entries.map((e) => e.item ?? e.event?.item ?? e);
  return { n: entries.length, assistant: items.filter((i) => i?.type === "assistant_message").map((i) => i.text ?? "").join(""), types: items.map((i) => i?.type) };
};
try {
  // (a) Theo dõi toàn cục bằng agents.list({subscribe}) trước khi tạo agent.
  const updates = [];
  const listed = await c.agents.list({ subscribe: {} });
  res.listKeys = Object.keys(listed);
  const unsubGlobal = c.agents.subscribe((u) => { const a = u.agent ?? u; updates.push({ t: Date.now(), kind: u.kind ?? u.type, id: (a.id ?? u.agentId ?? "").slice(0, 8), status: a.status, attention: a.attentionReason ?? null }); });

  // (b) Lượt rất ngắn: tạo kèm prompt, đăng ký timeline ngay sau khi create trả về.
  const t0 = Date.now();
  const a = await c.agents.create({ config: { provider }, cwd: SANDBOX, title: `g0-tn4-${name}`, labels: { "tropero.g0": "tn4" },
    prompt: "Reply with exactly SHORT-ONE and nothing else. Do not use tools." });
  res.id = a.id; res.createMs = Date.now() - t0; res.statusAtCreate = a.status;
  const w = await watch(a);
  const r1 = await a.waitForFinish(120_000);
  await sleep(1500);
  res.b_runStatus = r1.status; res.b_lastMessage = short(r1.lastMessage, 60); res.b_final = r1.final ?? null;
  res.b_sawTurnStarted = w.count("turn_started"); res.b_sawTurnCompleted = w.count("turn_completed");
  const tail1 = await tailText(a);
  res.b_refetchAssistant = short(tail1.assistant, 60); res.b_refetchTypes = tail1.types;

  // (c) Đánh thức phiên rảnh bằng send; chờ sự kiện kết thúc lượt chứ không dựa vào status.
  const n0 = w.count("turn_completed");
  await a.send("Reply with exactly WOKE-UP and nothing else.");
  res.c_gotTurnCompleted = await w.waitCount("turn_completed", n0 + 1, 120_000);
  await sleep(800);
  res.c_refetchAssistant = short((await tailText(a)).assistant, 60);
  res.c_lastUsage = a.lastUsage;

  // (d) Cha–con: con tạo bằng SDK có parent. Cha có tự nhận thông báo khi con xong không?
  const parentEventsBefore = w.events.length, parentTurnsBefore = w.count("turn_started");
  const child = await c.agents.create({ config: { provider }, cwd: SANDBOX, parent: a.id, title: `g0-tn4-${name}-child`, labels: { "tropero.g0": "tn4" },
    prompt: "Reply with exactly CHILD-DONE and nothing else. Do not use tools." });
  const rc = await child.waitForFinish(120_000);
  res.d_childStatus = rc.status; res.d_childMsg = short(rc.lastMessage, 40);
  res.d_sameWorkspace = child.workspaceId === a.workspaceId; res.d_childWs = child.workspaceId; res.d_parentWs = a.workspaceId;
  const cur = child.current() ?? {};
  res.d_childLabels = cur.labels ?? null; res.d_childParentField = cur.parentAgentId ?? cur.parent ?? null;
  await sleep(15_000); // chờ xem daemon có tự báo cho cha không (gộp tin 2–10 giây)
  const after = w.events.slice(parentEventsBefore);
  res.d_parentNewTurns = w.count("turn_started") - parentTurnsBefore;
  res.d_parentNewUserMsgs = after.filter((e) => e.item === "user_message").map((e) => short(e.text ?? "", 160));
  res.globalUpdates = updates.length; res.globalStatusSeq = updates.filter((u) => u.id === a.id.slice(0, 8)).map((u) => u.status).filter((s, i, arr) => s !== arr[i - 1]);
  res.globalSample = updates.slice(0, 3);
  unsubGlobal(); listed.subscription?.release?.(); w.stop();
  await child.archive().catch(() => {});
} catch (e) { res.error = String(e?.stack ?? e); }
finally { await c.close(); }
log(short(res, 3000));
fs.writeFileSync(new URL(`./out-tn4-${name}.json`, import.meta.url), JSON.stringify(res, null, 2));

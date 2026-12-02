// TN3: xếp hàng từ tiến trình ngoài, khử trùng theo messageId, steer, ngắt.
import crypto from "node:crypto";
import fs from "node:fs";
import { connect, log, short, sleep, SANDBOX } from "./lib.mjs";
import { watch, waitMcp, mcpCalls } from "./observe.mjs";
const PROVIDERS = {
  claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5",
  pi: process.env.G0_PI ?? "pi/nvidia/minimaxai/minimax-m3.1-flash",
  codex: process.env.G0_CODEX ?? "codex/gpt-5.6-luna",
};
const name = process.argv[2] ?? "claude";
const provider = PROVIDERS[name];
const token = "tok_" + crypto.randomBytes(9).toString("base64url");
const evFile = new URL(`./ev-tn3-${name}.jsonl`, import.meta.url); fs.writeFileSync(evFile, "");
const c = await connect();
const res = { provider, token };
const slowPrompt = (sec, word) => `Call the tool \`slow_wait\` from the MCP server \`tropero\` with seconds=${sec}. After it returns, reply with exactly ${word} and nothing else.`;
try {
  const agent = await c.agents.create({
    config: {
      provider,
      mcpServers: { tropero: { type: "http", url: `http://127.0.0.1:6801/mcp/${token}` } },
      ...(name === "pi" ? {} : { toolPolicy: { preapproved: [{ kind: "mcp", server: "tropero", tool: "slow_wait" }] } }),
    },
    cwd: SANDBOX, title: `g0-tn3-${name}`, labels: { "tropero.g0": "tn3" },
  });
  res.id = agent.id;
  const w = await watch(agent, evFile);
  const texts = (type) => w.events.filter((e) => e.type === "timeline" && e.item === type).map((e) => e.text ?? "");
  const startsOf = (sec) => (x) => x.tool === "slow_wait" && x.seconds === sec && x.phase === "start";
  const endsOf = (sec) => (x) => x.tool === "slow_wait" && x.seconds === sec && x.phase === "end";

  // --- Pha A: queue + khử trùng
  await agent.send(slowPrompt(20, "FIRST-DONE"));
  res.A_started = !!(await waitMcp(token, startsOf(20)));
  const mid1 = "g0-" + crypto.randomUUID(), mid2 = "g0-" + crypto.randomUUID();
  const cancelsBefore = w.count("turn_canceled"), completedBefore = w.count("turn_completed");
  const tA = Date.now();
  const timed = async (label, p) => { const t = Date.now(); await p; (res.A_sendTimings ??= {})[label] = Date.now() - t; };
  await Promise.all([
    timed("alpha_1", agent.send("Reply with exactly the word QUEUED-ALPHA and nothing else.", { activeTurnBehavior: "queue", messageId: mid1 })),
    sleep(300).then(() => timed("alpha_dup", agent.send("Reply with exactly the word QUEUED-ALPHA and nothing else.", { activeTurnBehavior: "queue", messageId: mid1 }))),
    sleep(600).then(() => timed("beta", agent.send("Then also reply with the word QUEUED-BETA.", { activeTurnBehavior: "queue", messageId: mid2 }))),
  ]);
  res.A_sendMs = Date.now() - tA;
  await w.waitCount("turn_completed", completedBefore + 2, 150_000);
  await sleep(8000);
  res.A_slowWaitEndedNaturally = !!mcpCalls(token).find(endsOf(20));
  res.A_turnCanceled = w.count("turn_canceled") - cancelsBefore;
  res.A_turnsCompleted = w.count("turn_completed") - completedBefore;
  res.A_assistant = texts("assistant_message").map((t) => short(t, 60));
  res.A_userMsgs = texts("user_message").map((t) => short(t, 60));
  res.A_firstDoneSeen = res.A_assistant.some((t) => /FIRST-DONE/.test(t));
  res.A_alphaUserCount = texts("user_message").filter((t) => /QUEUED-ALPHA/.test(t)).length;
  const joinedA = texts("assistant_message").join("");
  res.A_firstDoneSeen = /FIRST-DONE/.test(joinedA);
  res.A_alphaInAssistant = (joinedA.match(/QUEUED-ALPHA/g) ?? []).length;
  res.A_betaInAssistant = /QUEUED-BETA/.test(joinedA);
  log("A:", short(res, 1500));

  // --- Pha B: steer
  const b0 = w.events.length, cB = w.count("turn_canceled");
  await agent.send(slowPrompt(21, "SECOND-DONE"));
  res.B_started = !!(await waitMcp(token, startsOf(21)));
  await agent.send("Additional instruction for your current task: after SECOND-DONE, also append the word STEERED.", { activeTurnBehavior: "steer" });
  await w.waitFor((e) => w.events.indexOf(e) >= b0 && e.type === "turn_completed", 150_000);
  await sleep(5000);
  const bEv = w.events.slice(b0);
  res.B_slowWaitEndedNaturally = !!mcpCalls(token).find(endsOf(21));
  res.B_turnCanceled = w.count("turn_canceled") - cB;
  res.B_turnsCompleted = bEv.filter((e) => e.type === "turn_completed").length;
  res.B_assistant = bEv.filter((e) => e.type === "timeline" && e.item === "assistant_message").map((e) => short(e.text ?? "", 80));
  res.B_steeredSeen = /STEERED/.test(res.B_assistant.join(""));
  log("B:", short({ B_started: res.B_started, B_slowWaitEndedNaturally: res.B_slowWaitEndedNaturally, B_turnCanceled: res.B_turnCanceled, B_turnsCompleted: res.B_turnsCompleted, B_assistant: res.B_assistant }, 900));

  // --- Pha C: interrupt
  const c0 = w.events.length, cC = w.count("turn_canceled");
  await agent.send(slowPrompt(45, "THIRD-DONE"));
  res.C_started = !!(await waitMcp(token, startsOf(45)));
  const tC = Date.now();
  await agent.send("Stop what you are doing. Reply with exactly the word INTERRUPTED and nothing else.", { activeTurnBehavior: "interrupt" });
  let hit = null;
  for (const end = Date.now() + 120_000; Date.now() < end && !hit; await sleep(200)) {
    hit = /INTERRUPTED/.test(w.events.slice(c0).filter((e) => e.item === "assistant_message").map((e) => e.text ?? "").join("")) ? true : null;
  }
  res.C_msToInterruptedReply = hit ? Date.now() - tC : null;
  await sleep(3000);
  const cEv = w.events.slice(c0);
  res.C_turnCanceled = w.count("turn_canceled") - cC;
  res.C_thirdDoneSeen = cEv.some((e) => e.item === "assistant_message" && /THIRD-DONE/.test(e.text ?? ""));
  res.C_eventTypes = cEv.filter((e) => e.type !== "timeline").map((e) => e.type);
  log("C:", short({ C_started: res.C_started, C_ms: res.C_msToInterruptedReply, C_turnCanceled: res.C_turnCanceled, C_thirdDoneSeen: res.C_thirdDoneSeen, C_eventTypes: res.C_eventTypes }, 900));
  w.stop();
} catch (e) { res.error = String(e?.stack ?? e); log("LỖI", res.error); }
finally { await c.close(); }
fs.writeFileSync(new URL(`./out-tn3-${name}.json`, import.meta.url), JSON.stringify(res, null, 2));

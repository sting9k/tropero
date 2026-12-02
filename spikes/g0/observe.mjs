// Ghi lại sự kiện timeline của một agent ở dạng gọn để phân tích sau.
import fs from "node:fs";
import { sleep, short } from "./lib.mjs";
export async function watch(agent, file) {
  const events = [];
  const t0 = Date.now();
  const sub = agent.timeline.subscribe((p) => {
    const e = p.event ?? {};
    const rec = { t: Date.now() - t0, type: e.type };
    if (e.turnId) rec.turnId = String(e.turnId).slice(0, 8);
    if (e.type === "timeline") {
      const it = e.item ?? {};
      rec.item = it.type;
      const text = it.text ?? it.message ?? it.name ?? it.title ?? it.detail?.type ?? "";
      if (text) rec.text = short(typeof text === "string" ? text : JSON.stringify(text), 140);
      if (it.status) rec.status = it.status;
    }
    if (e.type === "turn_completed" && e.usage) rec.usage = e.usage;
    if (e.error) rec.error = short(e.error, 160);
    if (e.reason) rec.reason = short(e.reason, 80);
    events.push(rec);
    if (file) fs.appendFileSync(file, JSON.stringify(rec) + "\n");
  });
  await sub.ready?.catch?.(() => {});
  return {
    events,
    stop: () => { try { sub(); } catch {} },
    count: (type) => events.filter((e) => e.type === type).length,
    async waitFor(pred, timeoutMs = 120_000) {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) { const hit = events.find(pred); if (hit) return hit; await sleep(200); }
      return null;
    },
    async waitCount(type, n, timeoutMs = 120_000) {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) { if (events.filter((e) => e.type === type).length >= n) return true; await sleep(200); }
      return false;
    },
  };
}
export function mcpCalls(token) {
  return fs.readFileSync(new URL("./mcp-calls.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.token === token);
}
export async function waitMcp(token, pred, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { const hit = mcpCalls(token).find(pred); if (hit) return hit; await sleep(300); }
  return null;
}

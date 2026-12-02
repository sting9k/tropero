// TN1: SDK 0.18.2 kết nối daemon 0.18.2, tạo agent trên Claude, Codex, Pi và nhận câu trả lời.
import { connect, log, short, SANDBOX } from "./lib.mjs";
export const PROVIDERS = {
  claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5",
  codex: process.env.G0_CODEX ?? "codex/gpt-5.6-luna",
  pi: process.env.G0_PI ?? "pi/zai/glm-5.3-flash",
};
const only = process.argv.slice(2);
const c = await connect();
const out = {};
try {
  await Promise.all(Object.entries(PROVIDERS).filter(([k]) => !only.length || only.includes(k)).map(async ([name, provider]) => {
    const t0 = Date.now();
    try {
      const agent = await c.agents.create({
        config: { provider },
        cwd: SANDBOX,
        title: `g0-tn1-${name}`,
        labels: { "tropero.g0": "tn1" },
        prompt: "Reply with exactly the single word PONG and nothing else. Do not use any tools.",
      });
      log(name, "đã tạo", agent.id, "status=", agent.status, "ws=", agent.workspaceId);
      const r = await agent.waitForFinish(120_000);
      out[name] = { ok: r.status === "idle" && /PONG/i.test(r.lastMessage ?? ""), id: agent.id, status: r.status,
        lastMessage: short(r.lastMessage, 120), ms: Date.now() - t0, usage: agent.lastUsage, error: r.error ?? null,
        workspaceId: agent.workspaceId };
    } catch (e) { out[name] = { ok: false, error: String(e?.message ?? e), ms: Date.now() - t0 }; }
    log(name, "→", short(out[name], 600));
  }));
} finally { await c.close(); }
console.log("\nKẾT QUẢ TN1:", JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.ok])), null, 0));
import("node:fs").then((fs) => fs.writeFileSync(new URL("./out-tn1.json", import.meta.url), JSON.stringify(out, null, 2)));

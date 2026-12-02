// TN2: mcpServers riêng từng agent kèm token; server nhận diện đúng agent gọi.
import crypto from "node:crypto";
import fs from "node:fs";
import { connect, log, short, SANDBOX } from "./lib.mjs";
const identOf = (token) => "IDENT-" + crypto.createHash("sha256").update("g0:" + token).digest("hex").slice(0, 12);
const PROVIDERS = {
  claude: process.env.G0_CLAUDE ?? "claude/claude-haiku-5-5",
  pi: process.env.G0_PI ?? "pi/nvidia/minimaxai/minimax-m3.1-flash",
  codex: process.env.G0_CODEX ?? "codex/gpt-5.6-luna",
};
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const preapprove = !process.argv.includes("--no-preapprove");
const c = await connect();
const out = {};
try {
  await Promise.all(Object.entries(PROVIDERS).filter(([k]) => (only.length ? only.includes(k) : k !== "codex")).map(async ([name, provider]) => {
    const token = "tok_" + crypto.randomBytes(9).toString("base64url");
    const want = identOf(token);
    const res = { token, want, permissionAsked: 0 };
    try {
      const agent = await c.agents.create({
        config: {
          provider,
          mcpServers: { tropero: { type: "http", url: `http://127.0.0.1:6801/mcp/${token}` } },
          ...(preapprove ? { toolPolicy: { preapproved: [{ kind: "mcp", server: "tropero", tool: "whoami" }] } } : {}),
        },
        cwd: SANDBOX, title: `g0-tn2-${name}`, labels: { "tropero.g0": "tn2" },
        prompt: "Call the tool named `whoami` provided by the MCP server `tropero` exactly once. Then reply with exactly the text that tool returned and nothing else.",
      });
      res.id = agent.id;
      let r;
      for (let i = 0; i < 4; i++) {
        r = await agent.waitForFinish(150_000);
        if (r.status !== "permission") break;
        const pend = agent.pendingPermissions ?? [];
        res.permissionAsked += pend.length || 1;
        log(name, "xin quyền:", short(pend.map((p) => ({ id: p.id, name: p.name, kind: p.kind, title: p.title })), 400));
        for (const p of pend) await agent.respondToPermission({ requestId: p.id, response: { behavior: "allow" } });
      }
      res.status = r.status; res.lastMessage = short(r.lastMessage, 160); res.error = r.error ?? null;
      const calls = fs.readFileSync(new URL("./mcp-calls.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      res.serverSawToken = calls.some((x) => x.token === token && x.tool === "whoami");
      res.agentEchoedIdent = (r.lastMessage ?? "").includes(want);
      res.ok = res.serverSawToken && res.agentEchoedIdent;
    } catch (e) { res.ok = false; res.error = String(e?.message ?? e); }
    out[name] = res; log(name, "→", short(res, 700));
  }));
} finally { await c.close(); }
console.log("\nKẾT QUẢ TN2:", JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.ok]))));
fs.writeFileSync(new URL("./out-tn2.json", import.meta.url), JSON.stringify(out, null, 2));

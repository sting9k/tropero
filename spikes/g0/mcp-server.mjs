// MCP server thử nghiệm: nhận diện agent gọi bằng token nằm trong đường dẫn URL.
// Mỗi request tạo một server không trạng thái. Mọi lời gọi tool được ghi vào mcp-calls.jsonl.
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.G0_MCP_PORT ?? 6801);
const LOG = new URL("./mcp-calls.jsonl", import.meta.url);
export const identOf = (token) => "IDENT-" + crypto.createHash("sha256").update("g0:" + token).digest("hex").slice(0, 12);
const record = (o) => fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n");

function build(token) {
  const s = new McpServer({ name: "tropero-g0", version: "0.0.0" });
  s.registerTool("whoami", { description: "Returns the caller identity string. Takes no arguments." }, async () => {
    record({ token, tool: "whoami" });
    return { content: [{ type: "text", text: identOf(token) }] };
  });
  s.registerTool("slow_wait", {
    description: "Waits the given number of seconds, then returns DONE-<seconds>. Used to test long tool calls.",
    inputSchema: { seconds: z.number().int().min(1).max(900) },
  }, async ({ seconds }) => {
    record({ token, tool: "slow_wait", seconds, phase: "start" });
    await new Promise((r) => setTimeout(r, seconds * 1000));
    record({ token, tool: "slow_wait", seconds, phase: "end" });
    return { content: [{ type: "text", text: `DONE-${seconds}` }] };
  });
  return s;
}

http.createServer(async (req, res) => {
  const m = /^\/mcp\/([A-Za-z0-9_-]{8,})$/.exec(new URL(req.url, "http://x").pathname);
  if (!m) { res.writeHead(404).end("not found"); return; }
  const token = m[1];
  if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  let body; try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"); } catch { res.writeHead(400).end(); return; }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = build(token);
  res.on("close", () => { transport.close(); server.close(); });
  try { await server.connect(transport); await transport.handleRequest(req, res, body); }
  catch (e) { record({ token, error: String(e?.message ?? e) }); if (!res.headersSent) res.writeHead(500).end(); }
}).listen(PORT, "127.0.0.1", () => console.log(`mcp g0 lắng nghe 127.0.0.1:${PORT}`));

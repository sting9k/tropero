import type { IncomingMessage, ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { SessionId, ToolSurface } from "@tropero/core";

export interface McpHandlerOptions {
  resolveToken: (token: string) => SessionId | null;
  surface: ToolSurface;
  onList?: (token: string, names: string[]) => void;
  version?: string;
  maxBodyBytes?: number;
}

function reject(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

async function readJson(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new Error("request body is too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * The caller is identified by `Authorization: Bearer <token>` and sees only its own tools.
 * No MCP session is kept: each request stands alone, so a restart of tropero does not break an agent's connection.
 */
export function createMcpHandler(options: McpHandlerOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const maxBodyBytes = options.maxBodyBytes ?? 4 * 1024 * 1024;
  return async (req, res) => {
    if (req.method !== "POST") return reject(res, 405, "Only POST is supported.", { allow: "POST" });
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const caller = token ? options.resolveToken(token) : null;
    if (!caller) return reject(res, 401, "Missing or unknown token.", { "www-authenticate": "Bearer" });

    let body: unknown;
    try {
      body = await readJson(req, maxBodyBytes);
    } catch (error) {
      return reject(res, 400, `Invalid request body: ${error instanceof Error ? error.message : String(error)}`);
    }

    const server = new Server({ name: "tropero", version: options.version ?? "0.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = options.surface.toolsFor(caller);
      options.onList?.(token as string, tools.map((tool) => tool.name));
      return { tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema as { type: "object" } })) };
    });
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const result = await options.surface.call(caller, request.params.name, request.params.arguments ?? {});
      return { content: [{ type: "text" as const, text: result.text }], ...(result.isError ? { isError: true } : {}) };
    });

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent) reject(res, 500, error instanceof Error ? error.message : String(error));
    }
  };
}

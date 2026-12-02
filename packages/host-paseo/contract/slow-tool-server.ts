import http from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

/** MCP server cho kiểm thử: tool `slow_wait` giữ lượt chạy lâu. Agent gọi được nhận diện bằng token trong URL (`/mcp/<token>`). */
export interface SlowToolServer {
  urlFor(token: string): string;
  /** Số lần `slow_wait` đã bắt đầu với token này. */
  starts(token: string): number;
  close(): Promise<void>;
}

export async function startSlowToolServer(): Promise<SlowToolServer> {
  const started = new Map<string, number>();

  const build = (token: string) => {
    const server = new McpServer({ name: "tropero-contract", version: "0.0.0" });
    server.registerTool(
      "slow_wait",
      {
        description: "Waits the given number of seconds, then returns DONE. Used by tests to keep a turn running.",
        inputSchema: { seconds: z.number().int().min(1).max(600) },
      },
      async ({ seconds }) => {
        started.set(token, (started.get(token) ?? 0) + 1);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
        return { content: [{ type: "text", text: "DONE" }] };
      },
    );
    return server;
  };

  const httpServer = http.createServer(async (req, res) => {
    const match = /^\/mcp\/([A-Za-z0-9_-]{8,})$/.exec(new URL(req.url ?? "/", "http://localhost").pathname);
    if (!match || req.method !== "POST") {
      res.writeHead(match ? 405 : 404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
    } catch {
      res.writeHead(400).end();
      return;
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const server = build(match[1] as string);
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
    }
  });

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  return {
    urlFor: (token) => `http://127.0.0.1:${port}/mcp/${token}`,
    starts: (token) => started.get(token) ?? 0,
    close: () =>
      new Promise((resolve) => {
        httpServer.closeAllConnections();
        httpServer.close(() => resolve());
      }),
  };
}

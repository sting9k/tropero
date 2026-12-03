import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { asHostSessionId, sleep } from "@tropero/core";
import { FakeHost } from "@tropero/host";
import { Rooms } from "@tropero/rooms";
import { startDaemon, type Daemon, type DaemonOptions } from "../src/daemon.ts";
import { run } from "../src/main.ts";

export const TUNING = { orchestrator: { coalesceMs: 0, debounceMs: 5, sweepMs: 60_000 }, outbox: { deliverTimeoutMs: 500, resendGraceMs: 0 } };

export async function until(probe: () => boolean | Promise<boolean>, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(10);
  }
}

export const textOf = (result: unknown) => ((result as { content: Array<{ text: string }> }).content[0]?.text ?? "") as string;

export async function sandbox(hostOptions: ConstructorParameters<typeof FakeHost>[0] = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "tropero-daemon-"));
  const host = new FakeHost(hostOptions);
  await host.connect();
  const log: string[] = [];
  const daemons: Daemon[] = [];
  const start = async (port = 0, extra: Partial<DaemonOptions> = {}) => {
    // Room giả: không gọi chương trình agent thật và không đọc thư mục nhà của người chạy kiểm thử.
    const rooms = new Rooms({ home, userHome: home, env: {}, claudeLoggedIn: (env) => !("CLAUDE_SECURESTORAGE_CONFIG_DIR" in env) });
    const daemon = await startDaemon({ home, host, port, log: (line) => log.push(line), rooms, ...TUNING, ...extra });
    daemons.push(daemon);
    return daemon;
  };
  /** Chạy CLI ngay trong tiến trình này, trỏ vào thư mục dữ liệu của bài kiểm thử. */
  const cli = async (...argv: string[]) => {
    const previous = process.env.TROPERO_HOME;
    process.env.TROPERO_HOME = home;
    const out: string[] = [];
    const err: string[] = [];
    try {
      const code = await run(argv, { out: (text) => out.push(text), err: (text) => err.push(text) });
      return { code, out: out.join("\n"), err: err.join("\n") };
    } finally {
      if (previous === undefined) delete process.env.TROPERO_HOME;
      else process.env.TROPERO_HOME = previous;
    }
  };
  /** Nối tới MCP của daemon bằng đúng cấu hình mà một phiên trên host đã nhận. */
  const mcpFor = async (hostSessionId: string) => {
    const server = host.specOf(asHostSessionId(hostSessionId))?.mcpServers?.tropero;
    assert.ok(server && server.type === "http", "the session has a tropero MCP server");
    const client = new Client({ name: "fake-agent", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers ?? {} } }));
    return client;
  };
  /** Các tin một phiên trên host đã nhận, cũ trước. */
  const received = async (hostSessionId: string) =>
    (await host.readTranscript(asHostSessionId(hostSessionId), { limit: 500 })).filter((entry) => entry.role === "user").map((entry) => entry.text);
  /** Đóng vai agent: gọi `report_result` với ticket nằm trong tin gần nhất tropero gửi cho nó. */
  const report = async (agent: Client, hostSessionId: string, text: string) => {
    const ticket = /ticket `(tk-[0-9a-f]{6})`/.exec((await received(hostSessionId)).findLast((entry) => entry.includes("ticket `tk-")) ?? "")?.[1];
    assert.ok(ticket, "the agent was told a ticket");
    const result = await agent.callTool({ name: "report_result", arguments: { ticket, status: "completed", criteria: [{ id: "A1", status: "met", evidence: "Observed in this session." }], gaps: "none", report: text } });
    assert.notEqual(result.isError, true, textOf(result));
  };
  const cleanup = async () => {
    for (const daemon of daemons) await daemon.close();
    await host.close();
    rmSync(home, { recursive: true, force: true });
  };
  return { home, host, log, start, cli, mcpFor, received, report, cleanup };
}

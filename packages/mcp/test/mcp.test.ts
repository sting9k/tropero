import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { asSessionId, type SessionId, type ToolDefinition, type ToolSurface } from "@tropero/core";
import { createMcpHandler } from "@tropero/mcp";

const LEAD = asSessionId("ses_lead");
const AGENT = asSessionId("ses_agent");
const TOKENS: Record<string, SessionId> = { "trp_lead-token": LEAD, "trp_agent-token": AGENT };

const DELEGATE: ToolDefinition = {
  name: "delegate_agent",
  description: "Start an agent.",
  inputSchema: { type: "object", required: ["task"], properties: { task: { type: "string" } } },
};

const calls: Array<{ caller: SessionId; name: string; args: unknown }> = [];
const surface: ToolSurface = {
  toolsFor: (caller) => (caller === LEAD ? [DELEGATE] : []),
  call: async (caller, name, args) => {
    calls.push({ caller, name, args });
    if (caller !== LEAD) return { isError: true, text: `Tool "${name}" is not available to this session.` };
    return { text: "Accepted: scout-1" };
  },
};

describe("MCP endpoint", () => {
  let server: http.Server;
  let url: URL;

  before(async () => {
    const handler = createMcpHandler({ resolveToken: (token) => TOKENS[token] ?? null, surface });
    server = http.createServer((req, res) => void handler(req, res));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  const connect = async (token: string) => {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return client;
  };

  it("lists a different set of tools for each token", async () => {
    const lead = await connect("trp_lead-token");
    const agent = await connect("trp_agent-token");
    assert.deepEqual((await lead.listTools()).tools.map((tool) => tool.name), ["delegate_agent"]);
    assert.deepEqual((await agent.listTools()).tools, []);
    await lead.close();
    await agent.close();
  });

  it("passes the caller identified by the token to the tool", async () => {
    const lead = await connect("trp_lead-token");
    const result = await lead.callTool({ name: "delegate_agent", arguments: { task: "look" } });
    assert.deepEqual(result.content, [{ type: "text", text: "Accepted: scout-1" }]);
    assert.notEqual(result.isError, true);
    assert.deepEqual(calls.at(-1), { caller: LEAD, name: "delegate_agent", args: { task: "look" } });
    await lead.close();
  });

  it("returns a refusal as a tool error the agent can read", async () => {
    const agent = await connect("trp_agent-token");
    const result = await agent.callTool({ name: "delegate_agent", arguments: { task: "nested" } });
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [{ type: "text", text: 'Tool "delegate_agent" is not available to this session.' }]);
    assert.equal(calls.at(-1)?.caller, AGENT);
    await agent.close();
  });

  it("rejects a request without a known token", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    assert.equal((await fetch(url, { method: "POST", headers, body })).status, 401);
    const wrong = await fetch(url, { method: "POST", headers: { ...headers, authorization: "Bearer trp_nope" }, body });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get("www-authenticate"), "Bearer");
    assert.equal((await fetch(url, { headers: { authorization: "Bearer trp_lead-token" } })).status, 405);
    const garbage = await fetch(url, { method: "POST", headers: { ...headers, authorization: "Bearer trp_lead-token" }, body: "{" });
    assert.equal(garbage.status, 400);
  });
});

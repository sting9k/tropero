import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import { Rooms, loginCommand, roomDir } from "@tropero/rooms";

const MCP = { name: "tropero", url: "http://127.0.0.1:6810/mcp" };

function setup(options: { piAuth?: boolean; claude?: (env: Record<string, string>) => boolean | null; mcp?: typeof MCP } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "tropero-rooms-"));
  const home = path.join(root, "tropero");
  const userHome = path.join(root, "user");
  const piDir = path.join(userHome, ".pi", "agent");
  mkdirSync(piDir, { recursive: true });
  if (options.piAuth ?? true) {
    writeFileSync(path.join(piDir, "auth.json"), '{"zai":{"type":"api_key","key":"user-key"}}');
    writeFileSync(path.join(piDir, "models.json"), '{"providers":{}}');
    writeFileSync(path.join(piDir, "settings.json"), '{"packages":["npm:some-extension"]}');
  }
  const rooms = new Rooms({ home, userHome, env: {}, claudeLoggedIn: options.claude ?? (() => true), ...(options.mcp ? { mcp: options.mcp } : {}) });
  return { home, userHome, piDir, rooms };
}

describe("rooms", () => {
  it("gives each provider its own configuration directory under the tropero home", async () => {
    const { home, rooms } = setup();
    const claude = await rooms.prepare("claude/claude-haiku-5-5");
    const pi = await rooms.prepare("pi/zai/glm-5.3-flash");
    assert.equal(claude?.dir, path.join(home, "rooms", "claude"));
    assert.equal(claude?.env.CLAUDE_CONFIG_DIR, claude?.dir);
    assert.equal(pi?.env.PI_CODING_AGENT_DIR, path.join(home, "rooms", "pi"));
    assert.ok(existsSync(claude?.dir ?? ""));
    assert.equal((await rooms.prepare("opencode/some-model")), null);
    assert.equal((await rooms.launchFor("opencode/some-model")), null);
  });

  it("Claude: keeps the user's own instruction files out, even when the project sits under the home directory", async () => {
    const { rooms, userHome } = setup();
    const launch = await rooms.launchFor("claude/claude-haiku-5-5");
    assert.deepEqual(launch?.providerSettings, { claudeMdExcludes: [`${path.join(userHome, ".claude")}/**`] });
    assert.equal(launch?.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
    assert.equal((await rooms.launchFor("pi/zai/glm-5.3-flash"))?.providerSettings, undefined);
  });

  it("never puts a secret in the environment it hands to the host", async () => {
    const { rooms } = setup();
    for (const room of await rooms.all()) {
      for (const [name, value] of Object.entries(room.env)) {
        assert.ok(!/key|token|secret|password/i.test(name), `${name} looks like a secret`);
        assert.ok(!value.includes("user-key"));
      }
    }
  });

  it("Claude: a room with its own login does not borrow the machine's login", async () => {
    const { rooms } = setup({ claude: () => true });
    const room = await rooms.prepare("claude");
    assert.equal(room?.login, "room");
    assert.ok(!("CLAUDE_SECURESTORAGE_CONFIG_DIR" in (room?.env ?? {})));
  });

  it("Claude: a room without a login borrows the machine's login and says so", async () => {
    const asked: Array<Record<string, string>> = [];
    const { rooms } = setup({
      claude: (env) => {
        asked.push(env);
        return "CLAUDE_SECURESTORAGE_CONFIG_DIR" in env;
      },
    });
    const room = await rooms.prepare("claude");
    assert.equal(room?.login, "shared");
    assert.equal(room?.env.CLAUDE_SECURESTORAGE_CONFIG_DIR, "");
    assert.equal(room?.env.CLAUDE_CONFIG_DIR, room?.dir);
    assert.match(room?.notes.join(" ") ?? "", /tropero room login claude/);
    // The result of the check is reused: the second prepare does not ask again.
    await rooms.prepare("claude");
    assert.equal(asked.length, 2);
  });

  it("Claude: reports a missing login when neither the room nor the machine is logged in", async () => {
    const { rooms } = setup({ claude: () => false });
    assert.equal((await rooms.prepare("claude"))?.login, "missing");
  });

  it("Pi: links the user's credentials and endpoints, and nothing else", async () => {
    const { rooms, piDir } = setup();
    const room = await rooms.prepare("pi");
    const dir = room?.dir ?? "";
    assert.equal(room?.login, "shared");
    assert.equal(readlinkSync(path.join(dir, "auth.json")), path.join(piDir, "auth.json"));
    assert.equal(readlinkSync(path.join(dir, "models.json")), path.join(piDir, "models.json"));
    assert.ok(!existsSync(path.join(dir, "settings.json")), "the user's settings and extensions must stay out of the room");
    assert.ok(!existsSync(path.join(dir, "mcp.json")), "with no tropero server to declare, the room has no MCP configuration");
    assert.equal(room?.mcpTokenEnv, undefined);
  });

  it("Pi: declares tropero's server in the room's mcp.json so that the model sees its tools, with the session's token read from the environment, and keeps what the user put in that file", async () => {
    const { rooms, home } = setup({ mcp: MCP });
    const dir = roomDir(home, "pi");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "mcp.json");
    writeFileSync(file, JSON.stringify({ autoEnableCodemode: false, mcpServers: { docs: { url: "https://docs.example/mcp" }, tropero: { url: "http://127.0.0.1:1/mcp" } } }));

    const room = await rooms.prepare("pi");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
      autoEnableCodemode: false,
      mcpServers: {
        docs: { url: "https://docs.example/mcp" },
        tropero: { url: "http://127.0.0.1:6810/mcp", headers: { Authorization: "Bearer ${TROPERO_MCP_TOKEN}" }, exposure: "direct" },
      },
    });
    assert.equal(room?.mcpTokenEnv, "TROPERO_MCP_TOKEN");
    assert.deepEqual(await rooms.launchFor("pi/zai/some-model"), { env: { PI_CODING_AGENT_DIR: dir }, mcpTokenEnv: "TROPERO_MCP_TOKEN" });
    assert.deepEqual(room?.notes.filter((note) => note.includes("mcp.json")), []);
    // Claude Code gets its tools through the host's session configuration: its room reads no variable.
    assert.equal((await rooms.prepare("claude"))?.mcpTokenEnv, undefined);
    assert.equal((await rooms.launchFor("claude/some-model"))?.mcpTokenEnv, undefined);
  });

  it("Pi: leaves an mcp.json it cannot read as it is, says what that costs, and hands no token through the environment", async () => {
    for (const broken of ["{ not json", "[]"]) {
      const { rooms, home } = setup({ mcp: MCP });
      const dir = roomDir(home, "pi");
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "mcp.json");
      writeFileSync(file, broken);
      const room = await rooms.prepare("pi");
      assert.equal(readFileSync(file, "utf8"), broken);
      assert.equal(room?.mcpTokenEnv, undefined);
      assert.deepEqual(Object.keys((await rooms.launchFor("pi")) ?? {}), ["env"]);
      const note = room?.notes.find((line) => line.includes("mcp.json")) ?? "";
      assert.match(note, new RegExp(`^Could not read ${file.replace(/[.]/g, "\\.")} \\(.+\\), so it was left as it is: Pi agents reach tropero's tools through code mode only\\. Fix or remove the file\\.$`));
    }
  });

  it("Pi: keeps credentials the room already has", async () => {
    const { rooms, home } = setup();
    const dir = roomDir(home, "pi");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "auth.json"), '{"zai":{"type":"api_key","key":"room-key"}}');
    const room = await rooms.prepare("pi");
    assert.equal(room?.login, "room");
    assert.ok(!lstatSync(path.join(dir, "auth.json")).isSymbolicLink());
    assert.match(readFileSync(path.join(dir, "auth.json"), "utf8"), /room-key/);
  });

  it("Pi: reports a missing login when the user has no saved credentials", async () => {
    const { rooms } = setup({ piAuth: false });
    assert.equal((await rooms.prepare("pi"))?.login, "missing");
  });

  it("login runs the agent's own login inside the room, and a Pi login no longer writes to the user's file", async () => {
    const { rooms, home, piDir } = setup();
    await rooms.prepare("pi");
    const pi = loginCommand(home, "pi", ["zai"]);
    assert.deepEqual([pi.command, ...pi.args], ["pi", "auth", "login", "zai"]);
    assert.equal(pi.env.PI_CODING_AGENT_DIR, roomDir(home, "pi"));
    assert.ok(!existsSync(path.join(roomDir(home, "pi"), "auth.json")), "the link to the user's file must be removed before logging in");
    assert.match(readFileSync(path.join(piDir, "auth.json"), "utf8"), /user-key/, "the user's own file must be untouched");

    const claude = loginCommand(home, "claude");
    assert.deepEqual([claude.command, ...claude.args], ["claude", "auth", "login"]);
    assert.equal(claude.env.CLAUDE_CONFIG_DIR, roomDir(home, "claude"));

    assert.throws(() => loginCommand(home, "pi"), (error) => isTroperoError(error) && /model provider/.test(error.message));
    assert.throws(() => loginCommand(home, "opencode"), (error) => isTroperoError(error) && error.category === "invalid_request");
  });
});

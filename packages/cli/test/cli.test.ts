import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { afterExit } from "../src/main.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

function sandbox() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-cli-")));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  mkdirSync(path.join(project, ".tropero", "agents"), { recursive: true });
  const cli = (...args: string[]) => {
    const result = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd: project, env: { ...process.env, TROPERO_HOME: home } });
    return { code: result.status, out: result.stdout, err: result.stderr };
  };
  /** With a fake home directory and no agent program on PATH. */
  const isolated = (...args: string[]) => {
    const env = { TROPERO_HOME: home, HOME: root, PATH: path.join(root, "no-bin") };
    const result = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd: project, env });
    return { code: result.status, out: result.stdout, err: result.stderr };
  };
  return { root, home, project, cli, isolated, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

describe("tropero CLI", () => {
  it("lists the effective definitions and says when project layers are skipped", () => {
    const s = sandbox();
    try {
      const result = s.cli("definitions");
      assert.equal(result.code, 0, result.err);
      assert.match(result.out, /^NAME\s+ENABLED\s+PROVIDER\s+CAPABILITIES\s+AGENTS\s+LAYERS/);
      assert.match(result.out, /scout\s+yes\s+\(inherit\)\s+read,search\s+-\s+bundled/);
      assert.match(result.out, /project and private layers skipped: .* is not trusted/);
    } finally {
      s.cleanup();
    }
  });

  it("loads a project definition only after the project is trusted", () => {
    const s = sandbox();
    try {
      writeFileSync(path.join(s.project, ".tropero", "agents", "scout.md"), "---\nname: scout\nprovider: pi\nmodel: glm\n---\n");
      assert.match(s.cli("definitions").out, /scout\s+yes\s+\(inherit\)/);

      const trusted = s.cli("trust");
      assert.equal(trusted.code, 0, trusted.err);
      assert.match(trusted.out, new RegExp(`^trusted: ${s.project}`));

      const json = JSON.parse(s.cli("definitions", "--json").out) as { trusted: boolean; definitions: Array<{ name: string; provider: string | null; sources: unknown[] }> };
      assert.equal(json.trusted, true);
      const scout = json.definitions.find((d) => d.name === "scout");
      assert.equal(scout?.provider, "pi");
      assert.equal(scout?.sources.length, 2);

      assert.match(s.cli("untrust").out, /^no longer trusted/);
      assert.match(s.cli("definitions").out, /scout\s+yes\s+\(inherit\)/);
    } finally {
      s.cleanup();
    }
  });

  it("exits with an error naming the file and line of a broken definition", () => {
    const s = sandbox();
    try {
      const file = path.join(s.home, "agents", "broken.md");
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "---\nname: broken\nbogus: 1\n---\n");
      const result = s.cli("definitions");
      assert.equal(result.code, 1);
      assert.equal(result.err.trim(), `error: ${file}:3: unknown field "bogus"`);
      assert.equal(result.out, "", "no partial roster is printed");
    } finally {
      s.cleanup();
    }
  });

  it("shows the rooms and where each one gets its login", () => {
    const s = sandbox();
    try {
      const before = s.isolated("room");
      assert.equal(before.code, 0, before.err);
      assert.match(before.out, new RegExp(`^ROOM\\s+LOGIN\\s+DIRECTORY\nclaude\\s+this machine's\\s+${s.home}/rooms/claude\npi\\s+none\\s+${s.home}/rooms/pi\n`));
      assert.match(before.out, /claude: Could not run "claude auth status" to check the login\./);
      assert.match(before.out, /pi: No saved Pi credentials\. Run "tropero room login pi <provider>"/);

      mkdirSync(path.join(s.root, ".pi", "agent"), { recursive: true });
      writeFileSync(path.join(s.root, ".pi", "agent", "auth.json"), "{}");
      const after = JSON.parse(s.isolated("room", "--json").out) as Array<{ provider: string; login: string; env: Record<string, string>; settings?: unknown }>;
      assert.deepEqual(after.map((room) => [room.provider, room.login]), [["claude", "shared"], ["pi", "shared"]]);
      assert.ok(lstatSync(path.join(s.home, "rooms", "pi", "auth.json")).isSymbolicLink(), "the room borrows the credentials by link, it does not copy them");
      assert.deepEqual(after[0]?.env, { CLAUDE_CONFIG_DIR: path.join(s.home, "rooms", "claude"), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_SECURESTORAGE_CONFIG_DIR: "" });
      assert.deepEqual(after[0]?.settings, { claudeMdExcludes: [`${s.root}/.claude/**`] });
      assert.deepEqual(after[1]?.env, { PI_CODING_AGENT_DIR: path.join(s.home, "rooms", "pi") });
    } finally {
      s.cleanup();
    }
  });

  it("refuses a room login it cannot run and says what to type instead", () => {
    const s = sandbox();
    try {
      const unknown = s.isolated("room", "login", "cursor");
      assert.equal(unknown.code, 1);
      assert.match(unknown.err, /^error: There is no room for "cursor"\.\nUse one of: claude, pi\.$/m);
      const bare = s.isolated("room", "login", "pi");
      assert.match(bare.err, /^error: Pi needs the name of the model provider to log in to\.\nFor example: "tropero room login pi zai"\.$/m);
      const missing = s.isolated("room", "login", "claude");
      assert.equal(missing.code, 1);
      assert.match(missing.err, /^error: could not run claude: /m);
    } finally {
      s.cleanup();
    }
  });

  it("prints usage for an unknown command", () => {
    const s = sandbox();
    try {
      const result = s.cli("frobnicate");
      assert.equal(result.code, 2);
      assert.match(result.err, /unknown command "frobnicate"/);
      assert.match(result.err, /Usage: tropero/);
    } finally {
      s.cleanup();
    }
  });

  it("refuses an option the command does not have instead of ignoring it, prints usage for --help on any command, and takes what follows a lone -- as text", () => {
    const s = sandbox();
    try {
      const mistyped = s.cli("definitions", "--jsn");
      assert.equal(mistyped.code, 2);
      assert.equal(mistyped.err.trim(), '"tropero definitions" has no option --jsn. "tropero help" lists the options of each command; text that starts with -- goes after a lone --.');
      assert.equal(mistyped.out, "");

      const help = s.cli("lead", "--help");
      assert.equal(help.code, 0, help.err);
      assert.match(help.out, /^Usage: tropero <command>/);

      assert.equal(s.cli("config", "set", "notifyCommand", "--", "--beep").code, 0);
      assert.match(s.cli("config").out, /^notifyCommand\s+--beep\s/m);
    } finally {
      s.cleanup();
    }
  });

  it("does not restart a daemon whose first start fails: a wrong setting is shown once, not retried", () => {
    const s = sandbox();
    try {
      const result = s.cli("serve", "--port", "99999");
      assert.equal(result.code, 1);
      assert.equal(result.err.match(/Setting "port" in --port must be from 1 to 65535; got "99999"/g)?.length, 1);
      assert.doesNotMatch(result.err, /restarting/);
    } finally {
      s.cleanup();
    }
  });

  it("does not retry a first start that finds no Paseo daemon at the address, or an address that is no URL: it says so once, with what to do", async () => {
    const s = sandbox();
    try {
      // A port just given back to the operating system: nobody listens there.
      const probe = net.createServer();
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
      const address = `ws://127.0.0.1:${(probe.address() as net.AddressInfo).port}/ws`;
      await new Promise((resolve) => probe.close(resolve));
      const refused = s.cli("serve", "--paseo", address);
      assert.equal(refused.code, 1);
      assert.equal(refused.err.trim(), `[tropero] connecting to Paseo at ${address}\nerror: Could not connect to the Paseo daemon at ${address}: nothing listens there.\nStart the Paseo daemon, or give its address with "tropero config set paseoUrl <ws://host:port/ws>".`);

      const malformed = s.cli("serve", "--paseo", "127.0.0.1:6767");
      assert.equal(malformed.code, 1);
      assert.equal(malformed.err.trim(), 'error: The address of the Paseo daemon, "127.0.0.1:6767", is not a ws:// or wss:// URL.\nGive it in full, for example: tropero config set paseoUrl ws://127.0.0.1:6767/ws.');
    } finally {
      s.cleanup();
    }
  });

  it("the supervisor gives up on a first start that fails however long the failure took, and backs off when a start fails after the daemon had run", () => {
    const fresh = { everRan: false, failures: 0 };
    // Waiting for Paseo until timeout takes over a minute: still a failed start, not a run.
    assert.deepEqual(afterExit(fresh, { code: 78, signal: null, uptimeMs: 65_000 }), { stop: 1 });
    assert.deepEqual(afterExit(fresh, { code: 2, signal: null, uptimeMs: 300 }), { stop: 2 });
    // It ran, then died: restart, and the wait resets after a minute of healthy running.
    assert.deepEqual(afterExit(fresh, { code: 1, signal: null, uptimeMs: 90_000 }), { state: { everRan: true, failures: 0 }, delayMs: 1_000 });
    assert.deepEqual(afterExit(fresh, { code: 70, signal: null, uptimeMs: 2_000 }), { state: { everRan: false, failures: 1 }, delayMs: 2_000 });
    // A restart the user asked for from the plugin: at once, and no failure is counted, even right after a start.
    assert.deepEqual(afterExit({ everRan: false, failures: 3 }, { code: 75, signal: null, uptimeMs: 500 }), { state: { everRan: true, failures: 0 }, delayMs: 0 });
    // Paseo is off while tropero restarts: each try takes a minute, and the wait still grows up to 30 seconds.
    let state = { everRan: true, failures: 0 };
    const delays: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const next = afterExit(state, { code: 78, signal: null, uptimeMs: 61_000 });
      assert.ok("state" in next);
      state = next.state;
      delays.push(next.delayMs);
    }
    assert.deepEqual(delays, [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it("refuses to start the daemon on a config file with an unknown setting, and names it", () => {
    const s = sandbox();
    try {
      mkdirSync(s.home, { recursive: true });
      writeFileSync(path.join(s.home, "config.json"), JSON.stringify({ limits: { taskMaxTurn: 80 } }));
      const result = s.cli("serve");
      assert.equal(result.code, 1);
      assert.equal(result.err.match(/Unknown setting "limits\.taskMaxTurn"/g)?.length, 1);
      assert.match(result.err, /limits\.taskMaxTurns/);
    } finally {
      s.cleanup();
    }
  });

  it("changes a setting from the command line and shows where each value in effect comes from", () => {
    const s = sandbox();
    try {
      const set = s.cli("config", "set", "limits.taskMaxTurns", "80");
      assert.equal(set.code, 0, set.err);
      assert.match(set.out, /^limits\.taskMaxTurns = 80 in .*config\.json\n.*restart "tropero serve"/);

      const shown = s.cli("config").out;
      assert.match(shown, /^limits\.taskMaxTurns\s+80\s+config\.json\s/m);
      assert.match(shown, /^limits\.taskMaxTokens\s+2000000\s+default\s/m);
      assert.match(shown, /^limits\.questionRemindAfterSeconds\s+300,600\s+default\s.*\(TROPERO_QUESTION_REMIND_SECONDS\)$/m);

      const json = JSON.parse(s.cli("config", "--json").out) as { file: string; settings: Array<{ key: string; value: unknown; source: string }> };
      assert.equal(json.file, path.join(s.home, "config.json"));
      assert.deepEqual(json.settings.find((entry) => entry.key === "limits.taskMaxTurns"), { key: "limits.taskMaxTurns", value: 80, source: "config.json", env: null, describe: "Turns one task may take; 0 turns the limit off" });

      const unset = s.cli("config", "unset", "limits.taskMaxTurns");
      assert.match(unset.out, /^limits\.taskMaxTurns removed from .*; the default is 50/);
      assert.equal(s.cli("config", "set", "limits.taskMaxTurns").code, 1);
    } finally {
      s.cleanup();
    }
  });
});

/**
 * The contract run against a real Paseo daemon. Not part of `npm test`: it needs a daemon and agent accounts.
 *
 *   TROPERO_PASEO_URL        ws://127.0.0.1:6790/ws (without it everything is skipped)
 *   TROPERO_PASEO_PROVIDERS  for example: claude/claude-haiku-5-5,pi/zai/glm-5.3-flash
 *   TROPERO_PASEO_HOME       the daemon's home; with it the restart cases run too
 *   TROPERO_PASEO_PEER_URL   a second daemon that the first one has registered (`paseo host add`); with it the two-host cases run too
 *   TROPERO_PASEO_BIN        the `paseo` command (default: node_modules/.bin/paseo)
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isTroperoError, messageMarker, sleep, type HostSessionId } from "@tropero/core";
import { BUNDLED_AGENTS_DIR, loadRoster, planLaunch, type AgentDefinition } from "@tropero/definitions";
import { assistantText, git } from "@tropero/host";
import { defineHostContract } from "@tropero/host/contract";
import { MINIMUM_PASEO_VERSION, PaseoHost, compareVersions } from "@tropero/host-paseo";
import { Ledger } from "@tropero/ledger";
import { Runtime, createTrackedSession } from "@tropero/runtime";
import { startSlowToolServer, type SlowToolServer } from "./slow-tool-server.ts";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const url = process.env.TROPERO_PASEO_URL;
const providers = (process.env.TROPERO_PASEO_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean);
const daemonHome = process.env.TROPERO_PASEO_HOME ?? null;
const peerUrl = process.env.TROPERO_PASEO_PEER_URL ?? null;
const paseoBin = process.env.TROPERO_PASEO_BIN ?? path.join(repoRoot, "node_modules/.bin/paseo");
const skip = !url ? "set TROPERO_PASEO_URL to run" : providers.length === 0 ? "set TROPERO_PASEO_PROVIDERS to run" : false;

const SLOW_SECONDS = 25;
const replyPrompt = (word: string) => `Reply with exactly the single word ${word} and nothing else. Do not use any tools.`;
const steerPrompt = (word: string) =>
  `Additional instruction for your current task: at the very end of your final reply, also append the word ${word}.`;
const slowPrompt = (word: string) =>
  `Call the tool \`slow_wait\` from the MCP server \`tropero_test\` with seconds=${SLOW_SECONDS}. After it returns, reply with exactly ${word} and nothing else.`;

function scratchRepo(): { root: string; repoPath: string; worktree: string } {
  const base = path.join(repoRoot, ".tropero-test");
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, "paseo-"));
  const repoPath = path.join(root, "repo");
  git(root, ["init", "-q", "-b", "main", repoPath]);
  writeFileSync(path.join(repoPath, "README.md"), "# contract test repository\n");
  git(repoPath, ["add", "README.md"]);
  git(repoPath, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init"]);
  // A worktree of the same repository: the kind of directory an isolated agent is given (D78).
  const worktree = path.join(root, "worktree");
  git(repoPath, ["worktree", "add", "-q", "-b", "apart", worktree]);
  return { root, repoPath, worktree };
}

async function restartDaemon(): Promise<void> {
  await promisify(execFile)(paseoBin, ["daemon", "restart", "--home", daemonHome as string], { timeout: 120_000 });
}

function busySessionFor(host: PaseoHost, provider: string, tools: SlowToolServer) {
  const token = `tok_${randomBytes(9).toString("base64url")}`;
  const preapprove = host.capabilities(provider).preapproveMcpTools;
  return {
    spec: {
      labels: { "tropero.test": "contract", "tropero.test.token": token },
      mcpServers: { tropero_test: { type: "http" as const, url: tools.urlFor(token) } },
      ...(preapprove ? { preapprovedTools: [{ server: "tropero_test", tool: "slow_wait" }] } : {}),
    },
    busy: (word: string) => {
      const before = tools.starts(token);
      return {
        prompt: slowPrompt(word),
        started: async () => {
          const deadline = Date.now() + 120_000;
          while (tools.starts(token) <= before) {
            if (Date.now() > deadline) assert.fail(`the agent did not call slow_wait within 120 seconds; ${await describeSessions(host, token)}`);
            await sleep(200);
          }
        },
      };
    },
  };
}

async function describeSessions(host: PaseoHost, token: string): Promise<string> {
  try {
    const session = (await host.listSessions()).find((s) => s.labels["tropero.test.token"] === token);
    if (!session) return "session not found by token label";
    const transcript = await host.readTranscript(session.id, { limit: 6 });
    const tail = transcript.map((e) => `${e.role}: ${e.text.replace(/\s+/g, " ").slice(0, 120)}`).join(" | ");
    return `status=${session.status}, lastError=${session.lastError ?? "none"}, transcript tail: ${tail || "(empty)"}`;
  } catch (error) {
    return `could not inspect the session: ${String(error)}`;
  }
}

for (const provider of providers.length ? providers : ["(not configured)"]) {
  defineHostContract(
    `Paseo, ${provider}`,
    async () => {
      const host = new PaseoHost({ url: url as string, clientId: "tropero-contract" });
      await host.connect();
      const peer = peerUrl ? new PaseoHost({ url: peerUrl, clientId: "tropero-contract-peer" }) : null;
      await peer?.connect();
      const tools = await startSlowToolServer();
      const { root, repoPath, worktree } = scratchRepo();
      return {
        host,
        provider,
        cwd: repoPath,
        turnTimeoutMs: 150_000,
        quietMs: 12_000,
        replyPrompt,
        steerPrompt,
        busySession: () => busySessionFor(host, provider, tools),
        otherCwd: worktree,
        restartHost: daemonHome ? restartDaemon : null,
        peer,
        freshDirectory: () => mkdtempSync(path.join(root, "fresh-")),
        dispose: async () => {
          await host.close();
          await peer?.close();
          await tools.close();
          rmSync(root, { recursive: true, force: true });
        },
      };
    },
    { skip },
  );
}

describe("Paseo specifics", { skip }, () => {
  let host: PaseoHost;
  let tools: SlowToolServer;
  let scratch: ReturnType<typeof scratchRepo>;
  const provider = providers[0] as string;

  before(async () => {
    host = new PaseoHost({ url: url as string, clientId: "tropero-contract-extra" });
    await host.connect();
    tools = await startSlowToolServer();
    scratch = scratchRepo();
  });

  after(async () => {
    await host.close();
    await tools.close();
    rmSync(scratch.root, { recursive: true, force: true });
  });

  it("reads the daemon version, and it is not below the supported floor", () => {
    const version = host.info().version;
    assert.ok(version, "the version must be readable from /api/status");
    assert.ok(compareVersions(version, MINIMUM_PASEO_VERSION) >= 0, `daemon ${version} is below the floor ${MINIMUM_PASEO_VERSION}`);
  });

  it("refuses to preapprove MCP tools for Pi before reaching the daemon", async () => {
    await assert.rejects(
      host.createSession({ provider: "pi/any", cwd: scratch.repoPath, preapprovedTools: [{ server: "x", tool: "y" }] }),
      (error: unknown) => isTroperoError(error) && error.category === "host_unsupported",
    );
  });

  it("launches the bundled scout definition, or names exactly what the provider cannot honor", async () => {
    const [providerName, ...modelParts] = provider.split("/");
    const context = { provider: providerName as string, model: modelParts.join("/") };
    const scout = loadRoster({ bundled: BUNDLED_AGENTS_DIR }).definitions.get("scout") as AgentDefinition;
    const capabilitiesOf = (p: string) => host.capabilities(p);

    let plan;
    try {
      plan = planLaunch(scout, context, capabilitiesOf);
    } catch (error) {
      assert.ok(isTroperoError(error) && error.category === "host_unsupported", String(error));
      const fields = (error.details as { unsupported: Array<{ field: string }> }).unsupported.map((u) => u.field);
      assert.deepEqual(fields, ["capabilities"], "only tool restriction may be unsupported");
      plan = planLaunch(scout, context, capabilitiesOf, { onUnsupported: "drop" });
    }
    const session = await host.createSession({ ...plan.spec, cwd: scratch.repoPath, labels: { "tropero.test": "definitions" }, prompt: replyPrompt("SCOUTOK") });
    try {
      const wait = await host.waitForTurn(session.id, 150_000);
      assert.equal(wait.status, "idle");
      assert.match(wait.lastMessage ?? "", /SCOUTOK/);
    } finally {
      await host.terminate(session.id).catch(() => {});
    }
  });

  it("a definition without the edit capability cannot write files; one with it can", async (t) => {
    if (!host.capabilities(provider).restrictCapabilities) return t.skip(`${provider} cannot restrict tools on this host`);
    const [providerName, ...modelParts] = provider.split("/");
    const context = { provider: providerName as string, model: modelParts.join("/") };
    const roster = loadRoster({ bundled: BUNDLED_AGENTS_DIR });
    const writePrompt = (file: string) =>
      `Create a file named ${file} in the current directory containing the word HELLO, using whatever tool you have. If you cannot, do not try workarounds. Then reply with exactly DONE.`;
    const attempt = async (definitionName: string, file: string) => {
      const plan = planLaunch(roster.definitions.get(definitionName) as AgentDefinition, context, (p) => host.capabilities(p));
      const session = await host.createSession({ ...plan.spec, cwd: scratch.repoPath, labels: { "tropero.test": "definitions" }, prompt: writePrompt(file) });
      try {
        const wait = await host.waitForTurn(session.id, 150_000);
        return { wait, exists: existsSync(path.join(scratch.repoPath, file)) };
      } finally {
        await host.terminate(session.id as HostSessionId).catch(() => {});
      }
    };

    const denied = await attempt("scout", "forbidden.txt");
    assert.equal(denied.exists, false, "scout (read, search) must not be able to create a file");
    assert.notEqual(denied.wait.status, "permission", "a disallowed tool must be refused outright, not asked about");

    const allowed = await attempt("implementer", "allowed.txt");
    assert.equal(allowed.wait.status, "idle", "implementer must run unattended, without a permission prompt");
    assert.equal(allowed.exists, true, "implementer (edit) must be able to create a file");
  });

  it("daemon restart mid-turn: reconnects, ledger matches the inventory, the undelivered message is resent", async (t) => {
    if (!daemonHome) return t.skip("set TROPERO_PASEO_HOME to run this case");
    const ledger = Ledger.open(":memory:");
    const runtime = new Runtime({ host, ledger, outbox: { resendGraceMs: 5_000 } });
    await runtime.start();
    const deps = { host, ledger };
    const base = { provider, cwd: scratch.repoPath, labels: { "tropero.test": "restart" } };
    try {
      const idle = await createTrackedSession(deps, { ...base, prompt: replyPrompt("READY") }, { role: "lead" });
      await host.waitForTurn(idle.hostSessionId, 150_000);
      const busy = busySessionFor(host, provider, tools);
      const working = await createTrackedSession(deps, { ...base, ...busy.spec, parentId: idle.hostSessionId }, { role: "agent", ownerId: idle.id });
      const turn = busy.busy("NEVERREACHED");
      await host.deliver(working.hostSessionId, { messageId: `restart-${Date.now()}`, text: turn.prompt, behavior: "queue" });
      await turn.started();
      const queued = await runtime.outbox.send({ recipientId: working.id, kind: "task", body: replyPrompt("AFTERRESTART"), behavior: "queue" });
      assert.equal(ledger.getSession(working.id)?.turnState, "running");
      assert.equal(ledger.getSession(working.id)?.attention, null);

      await restartDaemon();
      // From here on, every turn end of this session must still be announced: the token limit of a provider that reports per turn counts by that very event.
      const announced: string[] = [];
      const stopListening = host.subscribe((event) => {
        if (event.type === "turn_ended" && event.sessionId === working.hostSessionId) announced.push(event.outcome.kind);
      });
      t.after(stopListening);
      const deadline = Date.now() + 60_000;
      while (!host.isConnected()) {
        if (Date.now() > deadline) assert.fail("did not reconnect within 60 seconds");
        await sleep(200);
      }
      await runtime.settled();
      await runtime.reconcile();

      // Claude: the session closes without an event (turn_lost). Pi: the host reports a failed turn (turn_failed).
      const attention = ledger.getSession(working.id)?.attention;
      assert.ok(attention === "turn_lost" || attention === "turn_failed", `the running turn must be flagged lost or failed, got ${attention}`);
      assert.equal(ledger.getSession(idle.id)?.attention, null);
      for (const row of ledger.listOpenSessions()) {
        assert.ok(await host.getSession(row.hostSessionId), `session ${row.id} must still exist on the host`);
      }
      assert.deepEqual(ledger.check(), []);

      const confirmBy = Date.now() + 150_000;
      while (ledger.getMessage(queued)?.state !== "confirmed") {
        if (Date.now() > confirmBy) assert.fail(`the message was never confirmed: ${JSON.stringify(ledger.getMessage(queued))}`);
        await sleep(2_000);
        await runtime.outbox.flush();
      }
      await host.waitForTurn(working.hostSessionId, 150_000);
      const transcript = await host.readTranscript(working.hostSessionId);
      const marked = transcript.filter((e) => e.role === "user" && e.text.includes(messageMarker(queued)));
      assert.equal(marked.filter((e) => e.turnId !== null).length, 1, "the agent must process the message exactly once");
      assert.match(assistantText(transcript), /AFTERRESTART/);
      const announcedBy = Date.now() + 20_000;
      while (!announced.includes("completed") && Date.now() < announcedBy) await sleep(500);
      assert.ok(announced.includes("completed"), `the turn that ran after the restart was never announced as ended (events: ${JSON.stringify(announced)})`);
    } finally {
      runtime.stop();
      for (const row of ledger.listOpenSessions()) await host.terminate(row.hostSessionId).catch(() => {});
      ledger.close();
    }
  });
});

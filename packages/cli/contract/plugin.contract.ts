/**
 * Điều kiện hoàn thành của G12 trên Paseo thật (D120–D122): daemon biên dịch và chạy plugin của tropero; hai màn hình đọc được cây và
 * hàng chờ của tropero; một phiên Claude mở không qua tropero thấy tool của tropero, thành Lead ở lời gọi đầu rồi điều phối như mọi
 * Lead; ghế tropero tự mở không va tên MCP server; gỡ plugin thì điều phối vẫn chạy.
 *
 * Cần một daemon Paseo riêng có `"pluginsEnabled": true`, khởi động với `TROPERO_HOME` trỏ vào thư mục mà
 * `TROPERO_PASEO_PLUGIN_TROPERO_HOME` nêu: nửa server của plugin chạy trong daemon đó và tìm tropero ở thư mục ấy.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { connectApp } from "../../host-paseo/contract/plugin-app.ts";
import { createHarness, delegateInstruction, family, nonce, paseoBin, providers, until, workerFor } from "./harness.ts";

const pluginUrl = process.env.TROPERO_PASEO_PLUGIN_URL;
const pluginTroperoHome = process.env.TROPERO_PASEO_PLUGIN_TROPERO_HOME;
const claude = providers.find((provider) => family(provider) === "claude");
const skip = !pluginUrl || !pluginTroperoHome ? "set TROPERO_PASEO_PLUGIN_URL and TROPERO_PASEO_PLUGIN_TROPERO_HOME to run" : claude ? false : "needs a Claude provider in TROPERO_PASEO_PROVIDERS";
const MINUTE = 60_000;

type Act = { kind: "decide"; id: number; confirm: string | null } | { kind: "answer"; agent: string } | null;
type Listed = { ok: true; items: Array<{ key: string; what: string; text: string; needsYou: boolean; act: Act }> } | { ok: false; why: string };
type Trees = { ok: true; trees: Array<{ root: string; nodes: Array<{ handle: string; hostSessionId: string }> }>; waiting: number } | { ok: false; why: string };

describe("tropero's plugin, on a real Paseo daemon", { skip, timeout: 1_800_000 }, () => {
  const h = createHarness("plugin", {}, { paseoUrl: pluginUrl as string, home: pluginTroperoHome as string });
  let app: Awaited<ReturnType<typeof connectApp>>;
  let own: { id: ReturnType<typeof h.track>; handle: string };
  /** Dòng lệnh của Paseo, nhắm đúng daemon của bộ này. */
  const paseo = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) =>
      execFile(paseoBin, [...args, "--host", new URL(pluginUrl as string).host], { timeout: 120_000 }, (error, out, err) => resolve({ code: error ? 1 : 0, out: `${out}${err}` })),
    );

  before(async () => {
    await h.start();
    app = await connectApp(pluginUrl as string, "tropero");
  });
  after(async () => {
    await app?.close();
    await h.stop({ measure: true });
  });

  it("is installed with one command from the folder tropero prints, compiled by the daemon, and serves the trees and the inbox of tropero", async () => {
    const folder = (await h.cli("plugin", "path")).out.trim();
    await paseo("plugin", "remove", "tropero");
    const installed = await paseo("plugin", "install", folder);
    assert.equal(installed.code, 0, installed.out);
    await until(async () => (await app.status()) === "running", "the plugin to run in the daemon", MINUTE);
    const listed = await app.listed();
    assert.ok(listed && listed.clientBundleChars > 1_000, "the daemon compiled the half that runs in the app");
    console.log(`[measure] plugin: the daemon compiled the client half to ${listed.clientBundleChars} characters`);

    assert.deepEqual(await app.rpc<Listed>("inbox.list"), { ok: true, items: [] });
    const screen = app.watch<Trees>("tree.watch");
    await until(async () => screen.events.length > 0, "the tree screen to get its first picture", MINUTE);
    assert.deepEqual(screen.events[0], { ok: true, trees: [], waiting: 0 });
    await screen.stop();
  });

  it("gives a Claude session opened without tropero its tools: the session becomes a Lead at its first call, its agent's question is answered from the plugin's inbox, and the result comes back to it", async () => {
    const worker = workerFor(claude as string);
    const word = `WORD-${nonce()}`;
    const began = Date.now();
    // Người mở một phiên trong app: không qua tropero, không nhãn, không MCP server nào của tropero.
    const session = await h.host.createSession({
      provider: claude as string,
      cwd: h.repoPath,
      unattended: true,
      prompt:
        delegateInstruction([
          {
            agent: worker,
            title: "Ask first",
            task: "First call the await_owner tool with the question 'Which word should I report?' and then end your turn at once, without doing anything else. When the answer arrives, report exactly the word given in the answer as your result.",
          },
        ]) + " Never call reply_agent: the user will answer that question.",
    });
    h.track(session.id);
    const lead = await until(async () => (await h.status()).sessions.find((entry) => entry.hostSessionId === session.id && entry.role === "lead"), "the session the user opened to become a Lead", 4 * MINUTE);
    console.log(`[measure] plugin: a Claude session opened outside tropero was ${lead.handle} ${Math.round((Date.now() - began) / 1000)} s after it was created`);

    const screen = app.watch<Trees>("tree.watch");
    const tree = await until(
      async () => {
        const latest = screen.events.at(-1);
        return latest?.ok ? latest.trees.find((candidate) => candidate.root === lead.handle) : null;
      },
      "the tree of that Lead on the plugin's screen",
      MINUTE,
    );
    assert.equal(tree.nodes[0]?.hostSessionId, session.id, "the screen can open the session the user knows");

    const asked = await until(
      async () => {
        const listed = await app.rpc<Listed>("inbox.list");
        return listed.ok ? listed.items.find((item) => item.act?.kind === "answer") : null;
      },
      "the agent's question in the plugin's inbox",
      5 * MINUTE,
    );
    const agent = (asked.act as Extract<Act, { kind: "answer" }>).agent;
    assert.match(asked.text, /Which word should I report\?/);
    assert.deepEqual(await app.rpc("inbox.answer", { agent, answer: `Report the word ${word}.`, item: asked.key }), { ok: true, said: `Answer sent. ${agent} continues its task; ${lead.handle} is told that you answered.` });
    const result = await h.awaitResult(session.id, agent);
    assert.ok(result.includes(word), result);
    console.log(`[measure] plugin: opened by hand, became a Lead, delegated, question answered from the plugin, result read by the session: ${Math.round((Date.now() - began) / 1000)} s`);
    await screen.stop();
  });

  it("leaves the seats tropero opens as they were: a Lead opened by tropero starts and uses its own tools while the plugin is installed", async () => {
    own = await h.openLead(
      "Call the list_agents tool once. Then reply with exactly READY and nothing else. Later, whenever a message starting with [tropero] arrives, call no tool and reply with exactly NOTED and nothing else: the user deals with whatever those messages ask for.",
      { provider: claude as string, cwd: h.newProject("own") },
    );
    const first = await h.host.waitForTurn(own.id, 3 * MINUTE);
    assert.match(first.lastMessage ?? "", /READY/, `the Lead is ready (status ${first.status})`);
    const used = (await h.host.readTranscript(own.id, { limit: 50 })).filter((entry) => entry.role === "tool").map((entry) => entry.text);
    assert.ok(used.some((text) => text.includes("list_agents")), `the Lead called its tool: ${JSON.stringify(used)}`);
  });

  it("is not needed: with the plugin removed, the Lead still gives work and reads the result", async () => {
    assert.equal((await paseo("plugin", "remove", "tropero")).code, 0);
    await until(async () => (await app.status()) === null, "the plugin to be gone from the daemon", MINUTE);
    assert.equal(await app.listed(), null);

    const mark = `MARK-${nonce()}`;
    const agent = await h.delegate(own.handle, { agent_type: workerFor(claude as string), title: "Report a word", task: `Report exactly the word ${mark} as your result.` });
    assert.ok((await h.awaitResult(own.id, agent)).includes(mark));
  });
});

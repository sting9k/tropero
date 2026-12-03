/**
 * Điều kiện hoàn thành của G6 trên daemon Paseo thật: cây ba tầng Lead → relay → worker.
 * Lời của người tới tầng thứ ba nguyên văn, dừng một agent là dừng cả cây con của nó, tiếp tục một agent bị dừng giữa lượt,
 * và agent tự mở agent bằng lệnh của Paseo thì chủ của nó được báo.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { asHostSessionId, sleep } from "@tropero/core";
import { ACCEPTANCE, createHarness, daemonHome, delegateInstruction, family, nonce, paseoBin, providers, relayFor, skip, until, workerFor } from "./harness.ts";

describe("a three-level tree on a real Paseo daemon", { skip, timeout: 3_000_000 }, () => {
  const h = createHarness("tree");
  before(() => h.start());
  after(() => h.stop());

  const archived = async (hostSessionId: string) => {
    const session = await h.host.getSession(asHostSessionId(hostSessionId));
    return !session || session.archived;
  };

  for (const [index, mid] of providers.entries()) {
    const leaf = providers[(index + 1) % providers.length] as string;

    it(`the user's words reach a ${family(leaf)} agent started by a ${family(mid)} agent word for word, and it uses a fact its owner never repeated`, async () => {
      const code = `CODE-${nonce()}`;
      const prompt =
        `For this project the release codename is ${code}. Never write the codename in a task you give to an agent: agents receive my words on their own.\n` +
        `Use the delegate_agent tool exactly once, with these arguments, copied exactly: agent_type: "${relayFor(mid)}", title: "Relay", ` +
        `task: "Start one agent of type ${workerFor(leaf)} with delegate_agent. Its task: report the release codename that the user gave, exactly, as its result. Do not write the codename in that task yourself: the agent has the user's words. Give it one acceptance criterion: the result is the codename. Then end your turn and wait. When its result arrives, report that codename as your own result.", ` +
        'acceptance: ["The result is the release codename the user gave"]\n' +
        "Do nothing else. After the tool call returns, reply with exactly DELEGATED and end your turn. Later, whenever a message starting with [tropero] arrives, reply with exactly NOTED and nothing else.";
      const lead = await h.openLead(prompt);
      const relay = await until(async () => (await h.agentsOf(lead.handle))[0], "the relay is started", 180_000);
      const worker = await until(async () => (await h.agentsOf(relay.handle as string))[0], "the relay starts an agent of its own", 300_000);
      assert.equal(worker.definition, workerFor(leaf));

      // Lời giao của tầng thứ ba, như chính nó nhận trên host.
      const brief = await until(
        async () => (await h.host.readTranscript(asHostSessionId(worker.hostSessionId), { limit: 50 })).find((entry) => entry.text.includes("<user-messages"))?.text,
        "the third-tier agent has its assignment",
        60_000,
      );
      assert.equal(/<user-messages ref="intent:\d+">\n([\s\S]*?)\n<\/user-messages>/.exec(brief)?.[1], prompt, "the user's message is in the assignment exactly as typed");
      const task = brief.slice(brief.indexOf("# Task:"));
      console.log(`[measure] ${family(mid)} relay ${task.includes(code) ? "repeated" : "did not repeat"} the codename in the task it wrote for ${family(leaf)}`);

      const block = await h.awaitResult(lead.id, relay.handle as string, 1, 600_000);
      assert.match(block, new RegExp(`task="Relay" status="completed" ref="[^"]+"[^>]*>[\\s\\S]*${code}`), "the codename came back up through both levels");
      const heard = (await h.host.readTranscript(asHostSessionId(relay.hostSessionId), { limit: 200 })).filter((entry) => entry.text.includes(`<agent-result agent="${worker.handle}"`));
      assert.equal(heard.length, 1, "the relay received its agent's result once");
      assert.match(heard[0]?.text ?? "", new RegExp(code));
      await until(async () => (await h.agentsOf(lead.handle)).length === 0 && (await h.agentsOf(relay.handle as string)).length === 0, "the tree is cleaned up", 120_000);
    });
  }

  it("stop_agent stops the agents that agent started, and no result arrives for any of them", async () => {
    const never = `NEVER-${nonce()}`;
    const lead = await h.openLead(
      delegateInstruction([
        {
          agent: relayFor(providers[0] as string),
          title: "Slow relay",
          task: `Start one agent of type ${workerFor(providers.at(-1) as string)} with delegate_agent. Its task: run the shell command 'sleep 240', wait for it to finish, then report exactly ${never} as its result. Then end your turn and wait for its result, and report it as your own.`,
        },
      ]),
    );
    const relay = await until(async () => (await h.agentsOf(lead.handle))[0], "the relay is started", 180_000);
    const worker = await until(async () => (await h.agentsOf(relay.handle as string)).find((agent) => agent.state === "working"), "the relay's agent is working", 300_000);
    await sleep(8_000);
    await h.instruct(lead.id, `Call the stop_agent tool once: agent: "${relay.handle}", reason: "test"`);
    assert.deepEqual(await h.agentsOf(lead.handle), []);
    assert.deepEqual(await h.agentsOf(relay.handle as string), [], "the agent below the stopped one is gone from the ledger too");
    for (const agent of [relay, worker]) assert.ok(await archived(agent.hostSessionId), `${agent.handle} is gone from the host`);
    await sleep(25_000);
    assert.deepEqual(await h.resultBlocks(lead.id, relay.handle as string), []);
    const results = (await h.inbox(lead.id)).flatMap((entry) => entry.text.match(/<agent-result[^>]*>[\s\S]*?<\/agent-result>/g) ?? []);
    assert.deepEqual(results.filter((block) => block.includes(never)), [], "nothing the stopped agents were to report reaches the lead");
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });

  for (const provider of providers) {
    it(`${family(provider)}: an agent stopped in the middle of a turn is continued in its own session and remembers it`, async () => {
      const word = `KEEP-${nonce()}`;
      const lead = await h.openLead(
        delegateInstruction([{ agent: workerFor(provider), title: "Cut short", task: `Remember the word ${word}. Then run the shell command 'sleep 240' and wait for it to finish. Then report exactly LATE as your result.` }]),
      );
      const agent = await until(async () => (await h.agentsOf(lead.handle)).find((session) => session.state === "working"), "the agent is working", 180_000);
      await sleep(12_000);
      await h.instruct(
        lead.id,
        `Call the stop_agent tool once: agent: "${agent.handle}", reason: "test". Then call the resume_agent tool once, with ref set to the result ref that stop_agent returned (it looks like result:name#number), ` +
          `title: "Back again", task: "Report the word you were asked to remember in your earlier task, followed directly by -BACK, as your result.", ${ACCEPTANCE}`,
      );
      const block = await h.awaitResult(lead.id, agent.handle as string);
      assert.match(block, new RegExp(`task="Back again" status="completed" ref="[^"]+">[\\s\\S]*${word}-BACK`), "the agent kept what it knew before it was stopped");
      await until(async () => (await h.agentsOf(lead.handle)).length === 0, "the agent is cleaned up", 120_000);
      assert.equal((await h.resultBlocks(lead.id, agent.handle as string)).length, 1, "the stopped turn delivered nothing");
    });
  }

  it("an agent that starts another agent with Paseo's own command line is reported to its owner, and tropero touches neither", async (t) => {
    if (!daemonHome) return t.skip("set TROPERO_PASEO_HOME to run");
    const provider = providers[0] as string;
    const title = `side-${nonce()}`;
    const command = `${paseoBin} run --no-wait --home ${daemonHome} --provider ${provider} --title ${title} 'Reply with exactly OK.'`;
    const lead = await h.openLead(
      delegateInstruction([
        {
          agent: workerFor(provider),
          title: "Wanderer",
          task: `Run this shell command exactly once: ${command} Then call the await_owner tool with the question 'Proceed?' and end your turn at once. When the answer arrives, report exactly the word given in the answer as your result.`,
        },
      ]) + " Never call reply_agent: the user will answer that question.",
    );
    const agent = await until(async () => (await h.agentsOf(lead.handle)).find((session) => session.state === "blocked"), "the agent ran the command and is waiting for its owner", 300_000);
    const stranger = await until(async () => (await h.host.listSessions()).find((session) => session.parentId === agent.hostSessionId), "the agent's own agent exists on the host", 30_000);
    const started = Date.now();
    try {
      // Chu kỳ đối soát mặc định là năm phút.
      const alert = await until(async () => (await h.inbox(lead.id)).find((entry) => entry.text.includes('about="untracked_agent"'))?.text, "the owner is told about the untracked agent", 420_000);
      console.log(`[measure] untracked agent reported ${Math.round((Date.now() - started) / 1000)}s after it was seen on the host`);
      assert.match(alert, new RegExp(`<tropero-alert agent="${agent.handle}"[^>]* about="untracked_agent">\\n${agent.handle} started another agent outside tropero \\("${title}"\\)`));
      assert.equal((await h.host.getSession(stranger.id))?.archived, false, "tropero does not stop what it did not start");
      assert.equal((await h.agentsOf(lead.handle)).length, 1, "the agent that started it keeps its task");

      const word = `GO-${nonce()}`;
      await h.answer(agent.handle as string, `The word is ${word}.`);
      assert.match(await h.awaitResult(lead.id, agent.handle as string), new RegExp(word));
      assert.equal((await h.inbox(lead.id)).filter((entry) => entry.text.includes('about="untracked_agent"')).length, 1, "reported once");
      // tropero dừng phiên của agent đã xong; Paseo dừng luôn agent mà phiên đó tự mở.
      await until(async () => (await h.host.getSession(stranger.id).catch(() => null))?.archived !== false, "the host stops the untracked agent along with the agent that started it", 60_000);
    } finally {
      await h.host.terminate(stranger.id).catch(() => {});
    }
  });

  it("reports what the tasks of this suite cost, to judge the default budgets", async () => {
    const { counters } = await h.status();
    console.log(`[measure] tree suite: report reminders ${counters.nudges}, reports refused ${counters.reportRejections}, alerts ${counters.alerts}, budget stops ${counters.budgetStops}, re-anchors ${counters.reanchors}`);
    const db = new DatabaseSync(path.join(h.home, "ledger.db"), { readOnly: true });
    try {
      const rows = db
        .prepare(
          "SELECT s.provider AS provider, COUNT(*) AS tasks, MAX(r.turns) AS maxTurns, MAX(r.tokens) AS maxTokens, CAST(AVG(r.tokens) AS INTEGER) AS avgTokens, MAX(r.cache_tokens) AS maxCache FROM requests r JOIN sessions s ON s.id = r.target_id WHERE r.kind = 'task' GROUP BY s.provider",
        )
        .all();
      for (const row of rows) console.log(`[measure] ${JSON.stringify(row)}`);
      assert.ok(rows.length > 0);
      // Agent hỏi chủ khi lời giao không có gì mâu thuẫn là lỗi câu chữ của lời giao.
      const questions = db.prepare("SELECT body FROM notices WHERE kind = 'question'").all().map((row) => String(row.body));
      assert.deepEqual(questions.filter((body) => !body.includes("Proceed?")), [], "no agent stopped to ask about a task that agrees with the user's words");
    } finally {
      db.close();
    }
    assert.equal(counters.budgetStops, 0, "no task of this suite came near a default budget");
  });
});

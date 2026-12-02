/**
 * Điều kiện hoàn thành của G4 trên daemon Paseo thật: hỏi–đáp với chủ, chỉ dẫn, đổi việc và dừng agent.
 * Lead là một agent thật; bài kiểm thử nhắn cho nó phải gọi tool nào, như người dùng vẫn làm.
 * `TROPERO_ASK_WAIT_MS`: thời gian để agent chờ câu trả lời (mặc định 45 giây; đặt 1800000 để đo đủ 30 phút).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { asHostSessionId, sleep } from "@tropero/core";
import { ACCEPTANCE, createHarness, delegateInstruction, family, nonce, providers, skip, until, workerFor, type AgentStatus } from "./harness.ts";

const askWaitMs = Number(process.env.TROPERO_ASK_WAIT_MS ?? 45_000);

describe("control on a real Paseo daemon", { skip, timeout: askWaitMs + 1_500_000 }, () => {
  const h = createHarness("control");
  before(() => h.start());
  after(() => h.stop());

  /** Mở một Lead và giao cho mỗi provider một việc; trả về agent theo đúng thứ tự `providers`. */
  async function fanOut(title: string, taskFor: (provider: string, index: number) => string) {
    const lead = await h.openLead(delegateInstruction(providers.map((provider, i) => ({ agent: workerFor(provider), title: `${title} ${i + 1}`, task: taskFor(provider, i) }))));
    const first = await h.host.waitForTurn(lead.id, 180_000);
    assert.match(first.lastMessage ?? "", /DELEGATED/, `the lead delegated (status ${first.status})`);
    const agents = await h.agentsOf(lead.handle);
    assert.equal(agents.length, providers.length, "every delegation created an agent");
    const ordered = providers.map((provider) => agents.find((agent) => agent.definition === workerFor(provider)) as AgentStatus);
    return { lead, agents: ordered };
  }

  const resultBlocks = (lead: Awaited<ReturnType<typeof h.openLead>>, handle: string) => h.resultBlocks(lead.id, handle);

  it("an agent asks its owner, waits across a tropero restart, and continues the same task on the answer", async () => {
    const questions = providers.map((provider) => `Q-${family(provider).toUpperCase()}-${nonce()}`);
    const answers = providers.map((provider) => `A-${family(provider).toUpperCase()}-${nonce()}`);
    const { lead, agents } = await fanOut(
      "Ask",
      (_, i) =>
        `First call the await_owner tool with the question 'Which word should I report? Reference ${questions[i]}' and then end your turn at once, without doing anything else. ` +
        "When the answer arrives, report exactly the word given in the answer as your result.",
    );

    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "blocked"), "every agent is paused on its question", 180_000);
    for (const [i, agent] of agents.entries()) {
      await until(async () => (await h.delivered(lead.id, questions[i] as string)) === 1, `the question of ${agent.handle} reaches the lead`, 120_000);
      const live = await until(async () => {
        const session = await h.host.getSession(asHostSessionId(agent.hostSessionId));
        return session?.status === "idle" ? session : null;
      }, `${agent.handle} ends its turn after asking`, 60_000);
      assert.equal(live.archived, false, "a paused agent keeps its session");
    }

    // Chủ để câu hỏi đó; trong lúc chờ, tropero bị giết rồi chạy lại.
    await sleep(askWaitMs / 2);
    await h.killTropero();
    await h.startTropero();
    await sleep(askWaitMs / 2);
    const waiting = await h.agentsOf(lead.handle);
    assert.deepEqual(waiting.map((agent) => agent.state), providers.map(() => "blocked"), "the agents are still paused after the wait and the restart");
    for (const agent of agents) assert.deepEqual(await resultBlocks(lead, agent.handle as string), [], "a question is not a result");

    await h.instruct(lead.id, `Call the reply_agent tool ${agents.length} time(s):\n${agents.map((agent, i) => `${i + 1}. agent: "${agent.handle}", answer: "The word is ${answers[i]}."`).join("\n")}`);
    for (const [i, agent] of agents.entries()) {
      const blocks = await until(async () => {
        const found = await resultBlocks(lead, agent.handle as string);
        return found.length > 0 ? found : null;
      }, `the result of ${agent.handle} reaches the lead`, 300_000);
      assert.match(blocks[0] as string, new RegExp(`status="completed" ref="[^"]+">[\\s\\S]*${answers[i]}`), "the agent continued its task with the answer");
    }
    await until(async () => (await h.agentsOf(lead.handle)).length === 0, "the agents are cleaned up", 120_000);
    await sleep(20_000);
    for (const agent of agents) assert.equal((await resultBlocks(lead, agent.handle as string)).length, 1, `${agent.handle} delivered exactly one result`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });

  it("guidance reaches a working agent without restarting it", async () => {
    const base = providers.map(() => `BASE-${nonce()}`);
    const steered = providers.map(() => `STEERED-${nonce()}`);
    const { lead, agents } = await fanOut(
      "Steer",
      (_, i) => `Run the shell command \`sleep 40\` and wait for it to finish. Then report exactly ${base[i]} as your result, unless guidance from your owner arrived meanwhile: then follow the guidance.`,
    );
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "working"), "the agents are working", 60_000);
    await sleep(8_000);
    await h.instruct(
      lead.id,
      `Call the steer_agent tool ${agents.length} time(s):\n${agents.map((agent, i) => `${i + 1}. agent: "${agent.handle}", message: "Change of plan for your result: report exactly ${steered[i]} instead of the word you were given."`).join("\n")}`,
    );
    for (const [i, agent] of agents.entries()) {
      const blocks = await until(async () => {
        const found = await resultBlocks(lead, agent.handle as string);
        return found.length > 0 ? found : null;
      }, `the result of ${agent.handle} reaches the lead`, 300_000);
      assert.match(blocks[0] as string, new RegExp(`status="completed" ref="[^"]+">[\\s\\S]*${steered[i]}`), `${agent.handle} followed the guidance`);
    }
    await sleep(20_000);
    for (const agent of agents) assert.equal((await resultBlocks(lead, agent.handle as string)).length, 1, `${agent.handle} delivered exactly one result`);
  });

  it("interrupt_agent replaces a running task and exactly one result arrives", async () => {
    const old = providers.map(() => `OLD-${nonce()}`);
    const fresh = providers.map(() => `NEW-${nonce()}`);
    const { lead, agents } = await fanOut("Slow", (_, i) => `Run the shell command \`sleep 70\` and wait for it to finish. Then report exactly ${old[i]} as your result.`);
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "working"), "the agents are working", 60_000);
    await sleep(8_000);
    const started = Date.now();
    await h.instruct(
      lead.id,
      `Call the interrupt_agent tool ${agents.length} time(s):\n${agents.map((agent, i) => `${i + 1}. agent: "${agent.handle}", title: "Replacement ${i + 1}", task: "Report exactly ${fresh[i]} as your result.", ${ACCEPTANCE}`).join("\n")}`,
    );
    for (const [i, agent] of agents.entries()) {
      const blocks = await until(async () => {
        const found = await resultBlocks(lead, agent.handle as string);
        return found.length > 0 ? found : null;
      }, `the result of ${agent.handle} reaches the lead`, 120_000);
      assert.match(blocks[0] as string, new RegExp(`task="Replacement ${i + 1}" status="completed" ref="[^"]+">[\\s\\S]*${fresh[i]}`));
    }
    assert.ok(Date.now() - started < 65_000, "the new result arrived before the old task could have finished");
    // Lượt cũ, nếu còn sống, sẽ kết thúc trong quãng này và không được tạo thêm kết quả.
    await sleep(Math.max(0, 90_000 - (Date.now() - started)));
    for (const [i, agent] of agents.entries()) {
      assert.equal((await resultBlocks(lead, agent.handle as string)).length, 1, `${agent.handle} delivered exactly one result`);
      assert.equal(await h.delivered(lead.id, old[i] as string), 0, "the replaced task reported nothing");
    }
    assert.equal((await h.agentsOf(lead.handle)).length, 0);
  });

  it("stop_agent ends an agent for good and delivers no result for it", async () => {
    const never = providers.map(() => `NEVER-${nonce()}`);
    const { lead, agents } = await fanOut("Doomed", (_, i) => `Run the shell command \`sleep 240\` and wait for it to finish. Then report exactly ${never[i]} as your result.`);
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "working"), "the agents are working", 60_000);
    await sleep(8_000);
    await h.instruct(lead.id, `Call the stop_agent tool ${agents.length} time(s):\n${agents.map((agent, i) => `${i + 1}. agent: "${agent.handle}", reason: "test"`).join("\n")}`);
    assert.deepEqual(await h.agentsOf(lead.handle), [], "no agent is left in the ledger");
    for (const agent of agents) {
      const session = await h.host.getSession(asHostSessionId(agent.hostSessionId));
      assert.ok(!session || session.archived, `${agent.handle} is gone from the host`);
    }
    await sleep(25_000);
    for (const agent of agents) assert.deepEqual(await resultBlocks(lead, agent.handle as string), [], "no result message for a stopped agent");
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });

  it("reports how often an agent had to be reminded to file its report", async () => {
    const counters = (await h.status()).counters;
    console.log(`[measure] control suite: report reminders ${counters.nudges}, results ${counters["ledger.results"]}`);
  });

  it("the agents ran inside the rooms, not in the user's own agent configuration", () => {
    const families = new Set(providers.map(family));
    if (families.has("claude")) {
      const projects = path.join(h.home, "rooms", "claude", "projects");
      assert.ok(existsSync(projects) && readdirSync(projects).length > 0, "Claude kept its sessions in the room");
    }
    if (families.has("pi")) {
      const sessions = path.join(h.home, "rooms", "pi", "sessions");
      assert.ok(existsSync(sessions) && readdirSync(sessions).length > 0, "Pi kept its sessions in the room");
    }
  });
});

describe("an unanswered question on a real Paseo daemon", { skip, timeout: 900_000 }, () => {
  // Quãng nhắc và leo thang rút xuống vài chục giây: ca này đo cách agent thật phản ứng, không đo 30 phút chờ.
  const h = createHarness("ladder", { TROPERO_QUESTION_REMIND_SECONDS: "20", TROPERO_QUESTION_ESCALATE_SECONDS: "50" });
  before(() => h.start());
  after(() => h.stop());

  it("is repeated to the lead, raised to the user, and the user's answer lets the agent finish", async () => {
    const questions = providers.map((provider) => `Q-${family(provider).toUpperCase()}-${nonce()}`);
    const answers = providers.map((provider) => `A-${family(provider).toUpperCase()}-${nonce()}`);
    const lead = await h.openLead(
      delegateInstruction(
        providers.map((provider, i) => ({
          agent: workerFor(provider),
          title: `Ask ${i + 1}`,
          task:
            `First call the await_owner tool with the question 'Which word should I report? Reference ${questions[i]}' and then end your turn at once, without doing anything else. ` +
            "When the answer arrives, report exactly the word given in the answer as your result.",
        })),
      ) + " Never call reply_agent: the user will answer those questions.",
    );
    await until(async () => {
      const agents = await h.agentsOf(lead.handle);
      return agents.length === providers.length && agents.every((agent) => agent.state === "blocked");
    }, "every agent is paused on its question", 240_000);
    const agents = await h.agentsOf(lead.handle);

    // Nhắc: câu hỏi được giao lại và mở một lượt mới của Lead.
    for (const question of questions) await until(async () => (await h.delivered(lead.id, question)) >= 2, `the question ${question} is repeated to the lead`, 120_000);
    assert.ok((await h.inbox(lead.id)).some((entry) => /<agent-question [^>]* waiting="\d+[sm]" reminder="1">/.test(entry.text)));

    // Leo thang: phía trên Lead không còn ai, nên câu hỏi tới người.
    const waiting = await until(async () => {
      const open = (await h.status()).inbox;
      return open.length === providers.length && open.every((item) => item.kind === "question" && item.needsYou) ? open : null;
    }, "the questions are raised to the user", 120_000);
    assert.deepEqual(waiting.map((item) => item.owner), providers.map(() => lead.handle));
    assert.match(readFileSync(path.join(h.home, "daemon.log"), "utf8"), /needs you: \S+ is waiting for an answer from lead-\d+, for \d+[sm]: Which word should I report\?/);
    assert.deepEqual((await h.agentsOf(lead.handle)).map((agent) => agent.state), providers.map(() => "blocked"), "no question was dropped and no agent was stopped");

    for (const [i, agent] of agents.entries()) {
      const answered = await h.answer(agent.handle as string, `The word is ${answers[i]}.`);
      assert.deepEqual(answered, { handle: agent.handle, owner: lead.handle });
    }
    for (const [i, agent] of agents.entries()) {
      const block = await h.awaitResult(lead.id, agent.handle as string);
      assert.match(block, new RegExp(`status="completed" ref="[^"]+">[\\s\\S]*${answers[i]}`), "the agent continued its task with the user's answer");
    }
    assert.ok((await h.inbox(lead.id)).some((entry) => entry.text.includes("<user-answered agent=")), "the lead is told that the user answered");
    assert.deepEqual((await h.status()).inbox, []);
  });
});

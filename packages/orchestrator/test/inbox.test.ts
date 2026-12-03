import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import type { InboxItem } from "@tropero/orchestrator";
import { DONE, MINUTE, TOOLS, busy, definition, quiesce, reply, rosterOf, until, world, type Tuning, type World } from "./world.ts";

const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));
/** Trần 20k token cho một cây, cảnh báo ở 16k. Lời của người không được chép xuống, để chỉ thị `[[tokens:…]]` không lọt vào lời giao. */
const capped = (extra: Tuning = {}): Tuning => ({ ...TOOLS, rosterFor: () => TREE, ...extra, limits: { intentMaxChars: 0, treeMaxTokens: 20_000, ...extra.limits } });

// Bỏ dấu biên nhận ở cuối tin: nó đổi theo từng lần gửi.
const leadTexts = async (w: World) => (await w.leadInbox()).map((entry) => entry.text.replace(/\n\n<tropero-message id="[^"]+"\/>$/, ""));
const budgetNotices = async (w: World) => (await leadTexts(w)).filter((text) => text.startsWith("[tropero] Automated system notice."));
const spend = (w: World, tokens: number) => w.say(`[[tokens:${tokens}]] ${reply("NOTED")}`);
const endings = (w: World, ...agents: Array<{ id: Parameters<World["ledger"]["resultsOf"]>[0] }>) =>
  agents.map((agent) => w.ledger.resultsOf(agent.id).map((result) => [result.status, result.reason, result.detail]));

describe("the token limit of a tree", () => {
  for (const usage of ["turn", "session"] as const) {
    it(`warns once near the limit, then stops every agent in the tree and refuses new ones until the user raises it, on a provider that reports usage per ${usage}`, async () => {
      const humans: InboxItem[] = [];
      const w = await world({ capabilities: { usage } }, capped({ onNeedsHuman: (item) => humans.push(item) }));
      const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
      const scout = await w.delegate("scout", "Look", busy("Y", 5_000), {}, builder);

      await spend(w, 17_000);
      await until(async () => (await budgetNotices(w)).length === 1, "the lead is warned");
      assert.equal(
        (await budgetNotices(w))[0],
        "[tropero] Automated system notice. You and the agents working for you have used 17k of the 20k tokens allowed for this tree. At the limit tropero stops every agent in the tree and starts no new ones until the user raises the limit; you yourself keep running. Put what is left into what matters most. If the work needs more, tell the user now: they raise the limit with `tropero budget lead-1 --add <tokens>`.",
      );
      await spend(w, 1_000);
      await quiesce(w);
      assert.equal((await budgetNotices(w)).length, 1, "one warning per limit, not one per turn");
      assert.deepEqual(
        w.orchestrator.inbox().map((item) => [item.kind, item.subject, item.session, item.tree, item.needsYou, item.what, item.text, item.next]),
        [["budget", "warned", "lead-1", "lead-1", true, "The tree of lead-1 is close to its token limit", "lead-1 and its agents have used 18k of the 20k tokens allowed for this tree.", ["tropero budget lead-1 --add <tokens>", "tropero stats lead-1"]]],
      );
      assert.equal(w.ledger.openRequests().length, 2, "a warning stops nothing");

      await spend(w, 3_000);
      await until(() => w.ledger.listOpenSessions().length === 1, "every agent in the tree is stopped");
      const detail = "Stopped by tropero: lead-1 and its agents have used 21k of the 20k tokens allowed for this tree.";
      assert.deepEqual(endings(w, builder, scout), [[["canceled", "tree_budget_exceeded", detail]], [["canceled", "tree_budget_exceeded", detail]]]);
      for (const agent of [builder, scout]) assert.equal((await w.host.getSession(agent.hostSessionId))?.archived ?? true, true, `${agent.handle} is gone from the host`);
      assert.equal(w.ledger.getSession(w.lead.id)?.closedAt, null, "the session the user talks to keeps running");
      assert.deepEqual(humans.map((item) => [item.kind, item.subject, item.session]), [["budget", "warned", "lead-1"], ["budget", "stopped", "lead-1"]]);
      assert.deepEqual(w.orchestrator.inbox().map((item) => [item.subject, item.what]), [["stopped", "The tree of lead-1 has reached its token limit"]]);

      // Lead nhận đúng một kết quả: của agent nó giao, kèm kết quả của agent con, và lời giải thích mã lý do.
      await until(async () => (await w.deliveries("builder-1")) === 1, "the stopped agent's result reaches the lead");
      const told = (await leadTexts(w)).find((text) => text.includes('<agent-result agent="builder-1"')) ?? "";
      assert.match(told, new RegExp(`<agent-result agent="builder-1" type="builder" task="Build" status="canceled" ref="result:builder-1#\\d+" attached="result:scout-1#\\d+" cause="tree_budget_exceeded" detail="${detail}">`));
      assert.match(told, /A result with cause "tree_budget_exceeded" means the whole tree reached the token limit the user set, not that the agent did anything wrong\. No agent can be started or continued until the user raises the limit: tell the user, and name what is left to do\./);
      assert.equal(await w.deliveries("scout-1"), 0, "an agent below is not reported apart from the agent that started it");

      const refused = await w.tool(w.lead, "delegate_agent", { agent_type: "scout", title: "More", task: busy("Z", 5_000), acceptance: [DONE] });
      assert.equal(refused.isError, true);
      assert.equal(
        refused.text,
        'lead-1 and its agents have used 21k of the 20k tokens allowed for this tree, so no agent can be started or continued.\nOnly the user can raise the limit, with "tropero budget lead-1 --add <tokens>". Tell the user what is left to do.',
      );
      const ref = /ref="(result:builder-1#\d+)"/.exec(told)?.[1] as string;
      assert.match((await w.tool(w.lead, "resume_agent", { ref, task: busy("X2", 5_000), acceptance: [DONE] })).text, /^lead-1 and its agents have used 21k of the 20k tokens/);

      // Người cho thêm quá ít: cây vẫn dừng, và Lead được nói đúng như vậy.
      assert.deepEqual(w.orchestrator.addBudget({ session: "scout-1", tokens: 500 }), { root: "lead-1", budget: { limit: 20_500, added: 500, used: 21_000, state: "stopped" } });
      await until(async () => (await budgetNotices(w)).length === 2, "the lead is told about the small raise");
      assert.match((await budgetNotices(w))[1] ?? "", /The user added 500 tokens to the limit of this tree: you and the agents working for you have now used 21k of the 21k tokens allowed for this tree\. That is still at the limit, so no agent can be started or continued yet\./);
      assert.equal((await w.tool(w.lead, "delegate_agent", { agent_type: "scout", title: "More", task: busy("Z", 5_000), acceptance: [DONE] })).isError, true);

      assert.deepEqual(w.orchestrator.addBudget({ session: "lead-1", tokens: 10_000 }).budget, { limit: 30_500, added: 10_500, used: 21_000, state: "open" });
      await until(async () => (await budgetNotices(w)).length === 3, "the lead is told it can go on");
      assert.equal(
        (await budgetNotices(w))[2],
        "[tropero] Automated system notice. The user added 10k tokens to the limit of this tree: you and the agents working for you have now used 21k of the 31k tokens allowed for this tree. You can start and continue agents again. The agents tropero stopped at the limit stay stopped: each one's result says what it had done, and `resume_agent` with that result's ref continues it.",
      );
      assert.deepEqual(w.orchestrator.inbox(), []);
      assert.match(await w.ok(w.lead, "resume_agent", { ref, task: busy("X2", 5_000), acceptance: [DONE] }), /^builder-1 is back in its earlier session and is now working on "Build"\./);
      await w.delegate("scout", "More", busy("Z", 5_000));
      assert.equal(w.orchestrator.trees()[0]?.counters.budgetStops, 2, "each agent stopped at the limit is counted once");
      await quiesce(w);
    });
  }

  it("keeps stopping a tree at its limit until every agent is down, when the host would not stop one of them at first", async () => {
    const w = await world({}, capped());
    const builder = await w.delegate("builder", "Build", busy("X", 5_000));
    const scout = await w.delegate("scout", "Look", busy("Y", 5_000), {}, builder);
    w.host.failTerminate(scout.hostSessionId, "the agent process does not answer");

    await spend(w, 20_000);
    await w.orchestrator.pump();
    assert.deepEqual(w.ledger.openRequests().map((request) => request.title), ["Build", "Look"], "an agent that cannot be stopped keeps its owner too, so no result is recorded for work still running");
    assert.equal(w.orchestrator.inbox()[0]?.subject, "stopped");

    w.host.failTerminate(scout.hostSessionId, null);
    await w.orchestrator.pump();
    await until(() => w.ledger.openRequests().length === 0, "both agents are stopped on a later pass");
    assert.deepEqual(endings(w, builder, scout).map((results) => results.map(([status, reason]) => [status, reason])), [[["canceled", "tree_budget_exceeded"]], [["canceled", "tree_budget_exceeded"]]]);
    assert.equal(w.orchestrator.trees()[0]?.counters.budgetStops, 2);
    await quiesce(w);
  });

  it("opens a stopped tree again when the limit in the configuration is lifted across a restart, and tells its lead", async () => {
    const tuning = capped();
    const w = await world({}, tuning);
    await w.delegate("scout", "Look", busy("Y", 5_000));
    await spend(w, 20_000);
    await until(() => w.ledger.openRequests().length === 0, "the agent is stopped");
    assert.equal(w.orchestrator.budgetOfTree("lead-1").budget.state, "stopped");

    w.crash();
    tuning.limits = { ...tuning.limits, treeMaxTokens: 0 };
    await w.boot();
    await w.orchestrator.pump();
    assert.deepEqual(w.orchestrator.budgetOfTree("lead-1").budget, { limit: null, added: 0, used: 20_000, state: "open" });
    assert.deepEqual(w.orchestrator.inbox(), []);
    await until(async () => (await budgetNotices(w)).length === 1, "the lead is told");
    assert.match((await budgetNotices(w))[0] ?? "", /^\[tropero\] Automated system notice\. The token limit of this tree was raised: you and the agents working for you have now used 20k tokens\. You can start and continue agents again\./);
    await w.delegate("scout", "Again", busy("Z", 5_000));
    await assert.rejects(
      async () => w.orchestrator.addBudget({ session: "lead-1", tokens: 1_000 }),
      (error) => isTroperoError(error) && error.message === "Trees have no token limit (limits.treeMaxTokens is 0), so there is nothing to add to.",
    );
    await quiesce(w);
  });

  it("warns again at the new level after the user raises the limit of a warned tree, and says nothing of a raise to a lead that was never warned", async () => {
    const w = await world({}, capped());
    w.orchestrator.addBudget({ session: "lead-1", tokens: 5_000 });
    await spend(w, 19_000);
    await quiesce(w);
    assert.deepEqual(await budgetNotices(w), [], "a lead that never heard of the limit is not told it moved, and 19k is below the warning level of a 25k limit");

    await spend(w, 2_000);
    await until(async () => (await budgetNotices(w)).length === 1, "the lead is warned at 80% of the raised limit");
    w.orchestrator.addBudget({ session: "lead-1", tokens: 25_000 });
    await until(async () => (await budgetNotices(w)).length === 2, "the lead is told about the raise");
    assert.equal((await budgetNotices(w))[1], "[tropero] Automated system notice. The user added 25k tokens to the limit of this tree: you and the agents working for you have now used 21k of the 50k tokens allowed for this tree.");
    assert.deepEqual(w.orchestrator.inbox(), []);

    await spend(w, 20_000);
    await until(async () => (await budgetNotices(w)).length === 3, "the lead is warned again at the new level");
    assert.match((await budgetNotices(w))[2] ?? "", /have used 41k of the 50k tokens allowed for this tree\. At the limit/);

    for (const tokens of [0, -5, 1.5]) {
      assert.throws(() => w.orchestrator.addBudget({ session: "lead-1", tokens }), (error) => isTroperoError(error) && error.message === "The number of tokens to add must be a whole number above 0.");
    }
    assert.throws(() => w.orchestrator.addBudget({ session: "nobody-9", tokens: 5 }), (error) => isTroperoError(error) && error.message === 'No session is called "nobody-9".');
    await quiesce(w);
  });
});

describe("what waits for the user", () => {
  it("lists every open question and alert with what was done about it and the command to type, the ones that reached the user first", async () => {
    const w = await world({}, { ...TOOLS, rosterFor: () => TREE, limits: { stalledAfterMs: 0, questionRemindAfterMs: [5 * MINUTE] } });
    const first = await w.delegate("scout", "Pick a branch", busy("A", 30));
    await w.ok(first, "await_owner", { question: "Main or release?" });
    await until(async () => (await w.leadInbox()).length === 1, "the first question reaches the lead");
    w.advance(31 * MINUTE);
    await quiesce(w);
    const second = await w.delegate("scout", "Pick a style", busy("B", 30));
    await w.ok(second, "await_owner", { question: "Tabs or spaces?" });
    await until(async () => (await w.leadInbox()).some((entry) => entry.text.includes("Tabs or spaces?")), "the second question reaches the lead");

    const items = w.orchestrator.inbox();
    assert.deepEqual(
      items.map(({ since: _since, waitingMs: _waitingMs, key: _key, ...item }) => item),
      [
        {
          kind: "question",
          subject: null,
          session: "scout-1",
          tree: "lead-1",
          owner: "lead-1",
          title: "Pick a branch",
          what: "scout-1 is waiting for an answer from lead-1",
          text: "Main or release?",
          done: "Delivered to lead-1 and repeated 1 time; nobody answered, and no level is left below you.",
          next: ['tropero answer scout-1 "<your answer>"', "tropero stop scout-1"],
          needsYou: true,
          act: { kind: "answer", agent: "scout-1" },
        },
        {
          kind: "question",
          subject: null,
          session: "scout-2",
          tree: "lead-1",
          owner: "lead-1",
          title: "Pick a style",
          what: "scout-2 is waiting for an answer from lead-1",
          text: "Tabs or spaces?",
          done: "Delivered to lead-1. It reaches you only if nobody below deals with it.",
          next: ['tropero answer scout-2 "<your answer>"', "tropero stop scout-2"],
          needsYou: false,
          act: { kind: "answer", agent: "scout-2" },
        },
      ],
    );
    assert.ok((items[0]?.waitingMs ?? 0) >= 31 * MINUTE && (items[1]?.waitingMs ?? MINUTE) < MINUTE);

    await w.orchestrator.answerAsUser({ agent: "scout-1", answer: "Main." });
    assert.deepEqual(w.orchestrator.inbox().map((item) => item.session), ["scout-2"], "an answered question leaves the inbox");
    await w.ok(w.lead, "stop_agent", { agent: "scout-1" });
    await w.ok(w.lead, "stop_agent", { agent: "scout-2" });
    assert.deepEqual(w.orchestrator.inbox(), []);
    await quiesce(w);
  });
});

describe("calling the user about what waits for them", () => {
  it("calls at once, then again after gaps that double up to once a day, each item on its own count, across a restart, until the item leaves the queue", async () => {
    const calls: string[] = [];
    const w = await world({}, { ...TOOLS, onNeedsHuman: (item) => calls.push(item.kind), limits: { questionRemindAfterMs: [], stalledAfterMs: 0 } });
    const count = (kind: string) => calls.filter((called) => called === kind).length;
    /** Cho đồng hồ trôi thêm, chạy một vòng xử lý, và trả về số lần người đã được gọi về câu hỏi. */
    const after = async (minutes: number) => {
      w.advance(minutes * MINUTE);
      await quiesce(w);
      return count("question");
    };
    const scout = await w.delegate("scout", "Pick a branch", busy("WAITING", 30));
    await w.ok(scout, "await_owner", { question: "Main or release?" });
    await until(async () => (await w.leadInbox()).length === 1, "the question reaches the lead");
    await quiesce(w);
    assert.equal(await after(30), 1, "the question reached the user, who is called at once");

    assert.deepEqual([await after(29), await after(1)], [1, 2], "again 30 minutes after the first call");
    assert.deepEqual([await after(59), await after(1)], [2, 3], "then after 1 hour");
    assert.deepEqual([await after(119), await after(1)], [3, 4], "then after 2 hours");

    // Một thứ khác bắt đầu chờ người giữa chừng: được gọi ngay, và đếm riêng.
    w.host.simulateContext(w.lead.hostSessionId, 170_000);
    assert.deepEqual([count("renew"), count("question")], [1, 4]);
    assert.deepEqual([await after(30), count("renew")], [4, 2]);

    // Khởi động lại không gọi dồn: số lần đã gọi nằm trong sổ cái.
    w.crash();
    await w.boot();
    await quiesce(w);
    assert.deepEqual([count("question"), count("renew")], [4, 2]);
    assert.deepEqual([await after(209), await after(1)], [4, 5], "4 hours after the fourth call");
    assert.deepEqual([await after(8 * 60), await after(16 * 60)], [6, 7]);
    assert.deepEqual([await after(24 * 60 - 1), await after(1), await after(24 * 60)], [7, 8, 9], "never further apart than a day");

    // Người trả lời: mục rời hàng chờ, và không còn lời gọi nào về nó.
    await w.orchestrator.answerAsUser({ agent: "scout-1", answer: reply("ON-MAIN") });
    await until(async () => (await w.deliveries("scout-1")) === 1, "the result reaches the lead");
    assert.equal(await after(3 * 24 * 60), 9);
    assert.deepEqual(w.errors.filter((error) => !isTroperoError(error)), []);
  });
});

describe("raising the token limit of a tree while it is being stopped", () => {
  it("leaves the agents not yet stopped running", async () => {
    const w = await world({}, capped());
    const first = await w.delegate("scout", "Map A", busy("A", 5_000));
    const second = await w.delegate("scout", "Map B", busy("B", 5_000));
    // Người dùng nới trần đúng lúc agent thứ nhất đang được dừng trên host.
    const terminate = w.host.terminate.bind(w.host);
    let raised = false;
    w.host.terminate = async (id) => {
      if (!raised) {
        raised = true;
        w.orchestrator.addBudget({ session: "lead-1", tokens: 100_000 });
      }
      return terminate(id);
    };
    await spend(w, 21_000);
    await until(() => w.ledger.getSession(first.id)?.closedAt !== null, "the first agent to be stopped at the limit");
    await quiesce(w);

    assert.notEqual(w.ledger.openRequestOf(second.id), null, "the second agent keeps its task");
    assert.equal((await w.host.getSession(second.hostSessionId))?.status, "running");
    assert.equal(w.orchestrator.budgetOfTree("lead-1").budget.state, "open");
  });
});

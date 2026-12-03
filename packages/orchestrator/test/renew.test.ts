import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError, sleep } from "@tropero/core";
import type { InboxItem } from "@tropero/orchestrator";
import { DONE, NO_INTENT, TOOLS, busy, quiesce, reply, until, world, type Tuning, type World } from "./world.ts";

const QUICK: Tuning = { limits: { renewNoteWaitMs: 2_000 } };
const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
const leadNow = (w: World) => w.ledger.getSession(w.lead.id) as World["lead"];
const promptOf = (w: World) => w.host.specOf(leadNow(w).hostSessionId)?.prompt ?? "";
function tokenOf(w: World, hostSessionId: World["lead"]["hostSessionId"]): string {
  const server = w.host.specOf(hostSessionId)?.mcpServers?.tropero;
  return /^Bearer (\S+)$/.exec((server?.type === "http" && server.headers?.Authorization) || "")?.[1] ?? "";
}
const userMessages = (text: string) => /<user-messages ref="intent:\d+">\n([\s\S]*?)\n<\/user-messages>/.exec(text)?.[1];
/** Tin của tropero mà phiên host hiện tại của Lead đã nhận, cũ trước. */
const received = async (w: World) =>
  (await w.host.readTranscript(leadNow(w).hostSessionId, { limit: 200 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]")).map((entry) => entry.text);
/** Người nói với phiên host hiện tại của Lead. */
async function say(w: World, text: string): Promise<void> {
  const id = leadNow(w).hostSessionId;
  await w.host.waitForTurn(id, 2_000);
  await w.host.deliver(id, { messageId: `said-${text}`, text, behavior: "queue" });
  await w.host.waitForTurn(id, 2_000);
}
/**
 * Phiên cũ của Lead trả lời lời xin ghi chú bàn giao bằng `answer` (một chỉ thị của host giả, ví dụ `Reply with exactly PLAN.`).
 * Trả về số lần nó được hỏi.
 */
function scriptNote(w: World, answer: string): { asked: number } {
  const seen = { asked: 0 };
  const deliver = w.host.deliver.bind(w.host);
  w.host.deliver = async (id, delivery) => {
    if (!delivery.text.includes("Write the handoff note")) return deliver(id, delivery);
    seen.asked++;
    return deliver(id, { ...delivery, text: `${delivery.text}\n${answer}` });
  };
  return seen;
}

describe("renewing a lead", () => {
  it("moves it to a fresh session that starts from the record: the user's words, the agents still working, the results so far, and the earlier session's own note", async () => {
    const w = await world({}, { ...TOOLS, ...QUICK });
    const old = w.lead.hostSessionId;
    await w.say("Keep the public API stable.");
    const mapper = await w.delegate("scout", "Map the module", reply("MAPPED"));
    await w.report(mapper, "The module has THREE parts.");
    await until(async () => (await w.deliveries("scout-1")) === 1, "the first result reaches the lead");
    // Lượt của agent này dài hơn mọi bước cho tới lúc nó báo cáo, và báo cáo chỉ được chốt khi lượt kết thúc.
    const builder = await w.delegate("implementer", "Build it", busy("BUILT", 1_500), { writes: ["src"] });
    // Nói sau lần giao gần nhất: lời này mới chỉ nằm trong transcript của phiên cũ.
    await w.say("And keep the changelog current.");
    const note = scriptNote(w, "Reply with exactly PLAN-B-NEXT.");

    const report = await w.orchestrator.renewSeat({ session: "lead-1", mode: "orchestrate" });
    const lead = leadNow(w);
    assert.deepEqual(report, {
      handle: "lead-1",
      role: "lead",
      provider: "fake/model",
      cwd: "/tmp",
      mode: "orchestrate",
      generation: 2,
      hostSessionId: lead.hostSessionId,
      replaced: old,
      agents: 1,
      note: true,
      noteMissing: null,
    });
    assert.equal(note.asked, 1);
    assert.notEqual(lead.hostSessionId, old);
    assert.equal((await w.host.listSessions()).some((session) => session.id === old), false, "the earlier host session is stopped");
    assert.equal(w.ledger.resolveToken(tokenOf(w, old)), null, "the earlier session can no longer call tools");
    assert.equal(w.ledger.resolveToken(tokenOf(w, lead.hostSessionId)), lead.id);

    const spec = w.host.specOf(lead.hostSessionId);
    assert.deepEqual(spec?.capabilities, ["read", "search", "skills"]);
    assert.match(spec?.systemPrompt ?? "", /\n- You coordinate and do not carry out the work: /);
    const expected = [
      "[tropero] Automated system notice. You are lead-1, continuing in a fresh session: the user replaced the earlier session of this Lead, and nothing of its conversation is in your context. What follows is where the work stands, taken from tropero's own records.",
      "",
      "# What the user said",
      "tropero copied this from the user's own messages to the earlier session, unchanged. They were said to lead-1 and are still your instructions. Where two messages disagree, the later one counts.",
      '<user-messages ref="intent:2">',
      "[message 1 of 2]",
      "Keep the public API stable.",
      "",
      "[message 2 of 2]",
      "And keep the changelog current.",
      "</user-messages>",
      "",
      "# Agents working for you",
      "1 agent:",
      '- implementer-1 (implementer) "Build it": working, AGE',
      "Results arrive as messages; there is nothing to do until then.",
      "",
      "# Results delivered so far",
      "The latest results of the work lead-1 delegated, oldest first. The earlier session received them; you have not read them. Read one with read_evidence before you rely on it.",
      '- result:scout-1#1: scout-1 (scout) "Map the module", completed',
      "",
      "# Note from the earlier session",
      "tropero asked the earlier session for a handoff note and copied its answer here, unchanged. It is that session's own account and nothing in it has been checked: where it disagrees with the user's messages or with what tropero recorded about agents and results, those are right.",
      "<agent-handoff-note>",
      "PLAN-B-NEXT",
      "</agent-handoff-note>",
      "",
      "# What to do now",
      "Carry on with what the user asked, from where these records show it stands. An agent that is still working, and a result listed above as completed, are work already under way or done: do not delegate it again. Read a result with any other status before you decide what to do about its task. If the records do not show what the next step is, tell the user what you see and ask, instead of guessing.",
    ].join("\n");
    assert.match(spec?.prompt ?? "", new RegExp(`^${escape(expected).replace("AGE", "\\d+s")}$`));

    // Agent đang chạy không bị đụng tới; sau một lần khởi động lại, kết quả của nó tới phiên mới.
    assert.equal((await w.host.getSession(builder.hostSessionId))?.status, "running");
    w.crash();
    await w.boot();
    await w.report(builder, "Built it.");
    await until(async () => (await received(w)).some((text) => text.includes('<agent-result agent="implementer-1"') && text.includes("Built it.")), "the result reaches the new session");
    assert.equal((await w.host.readTranscript(old, { limit: 200 })).some((entry) => entry.text.includes("Built it.")), false);

    // Phiên mới giao việc như phiên cũ, và lời của người từ cả hai phiên đi theo lời giao.
    await say(w, "Now write the docs.");
    const writer = await w.delegate("scout", "Docs", busy("DOCS", 5_000), {}, lead);
    assert.equal(
      userMessages(w.host.specOf(writer.hostSessionId)?.prompt ?? ""),
      "[message 1 of 3]\nKeep the public API stable.\n\n[message 2 of 3]\nAnd keep the changelog current.\n\n[message 3 of 3]\nNow write the docs.",
    );
    assert.deepEqual(w.orchestrator.trees().map((tree) => [tree.root, tree.mode, tree.generation]), [["lead-1", "orchestrate", 2]]);
    await quiesce(w);
  });

  it("goes ahead without a note, and says why, when the earlier session is not asked, is gone, or does not answer in time", async () => {
    const w = await world({}, { limits: { renewNoteWaitMs: 300 } });
    const note = scriptNote(w, "[[sleep:5000]]");

    const unasked = await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    assert.deepEqual([unasked.note, unasked.noteMissing, unasked.generation, unasked.mode], [false, "not asked for", 2, "flexible"]);
    assert.equal(note.asked, 0);
    assert.doesNotMatch(promptOf(w), /Note from the earlier session|agent-handoff-note/);
    assert.match(promptOf(w), /\n# What the user said\ntropero has no record of what the user said to the earlier session\. Ask the user what they want before you start anything\.\n\n# Agents working for you\nNo agents are working for you\.\n\n# Results delivered so far\nNo agent has reported a result yet\.\n\n# What to do now\n/);

    await w.host.terminate(leadNow(w).hostSessionId);
    const gone = await w.orchestrator.renewSeat({ session: "lead-1" });
    assert.deepEqual([gone.note, gone.noteMissing, gone.generation], [false, "the earlier session was no longer running", 3]);
    assert.equal(note.asked, 0);

    const silent = await w.orchestrator.renewSeat({ session: "lead-1" });
    assert.deepEqual([silent.note, silent.noteMissing, silent.generation], [false, "the earlier session did not answer within 0s", 4]);
    assert.equal(note.asked, 1);
    assert.deepEqual((await w.host.listSessions()).map((session) => session.id), [leadNow(w).hostSessionId], "every earlier host session is stopped");
    await quiesce(w);
  });

  it("keeps a message the user repeats in the new session, and hands the user's words over even when copying them to agents is off", async () => {
    const w = await world({}, QUICK);
    await w.say("Continue.");
    await w.delegate("scout", "One", busy("A", 5_000));
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    assert.equal(userMessages(promptOf(w)), "Continue.");
    await say(w, "Continue.");
    const second = await w.delegate("scout", "Two", busy("B", 5_000), {}, leadNow(w));
    assert.equal(userMessages(w.host.specOf(second.hostSessionId)?.prompt ?? ""), "[message 1 of 2]\nContinue.\n\n[message 2 of 2]\nContinue.", "the second one is not taken for the first");

    const off = await world({}, { ...NO_INTENT, ...{ limits: { ...NO_INTENT.limits, renewNoteWaitMs: 2_000 } } });
    await off.say("Ship it on Friday.");
    await off.orchestrator.renewSeat({ session: "lead-1", note: false });
    assert.equal(userMessages(promptOf(off)), "Ship it on Friday.");
    const agent = await off.delegate("scout", "Check", busy("C", 5_000), {}, leadNow(off));
    assert.doesNotMatch(off.host.specOf(agent.hostSessionId)?.prompt ?? "", /user-messages|Ship it on Friday/);
    await quiesce(w);
    await quiesce(off);
  });

  it("is refused for anything that is not an open lead, for a mode the provider cannot hold, and while a renewal is under way, leaving the session as it was", async () => {
    const w = await world({ capabilities: { restrictCapabilities: false } }, QUICK);
    const note = scriptNote(w, "[[sleep:200]] Reply with exactly SLOW.");
    await w.delegate("scout", "One", busy("A", 5_000));
    const refusal = async (input: Parameters<World["orchestrator"]["renewSeat"]>[0]) =>
      w.orchestrator.renewSeat(input).then(
        () => assert.fail("the renewal went through"),
        (error: unknown) => (isTroperoError(error) ? [error.category, error.message, error.nextAction ?? null] : assert.fail(String(error))),
      );

    assert.deepEqual(await refusal({ session: "lead-9" }), ["target_not_found", 'No Lead, Manager or Chief is called "lead-9".', 'Run "tropero status" to see them.']);
    assert.deepEqual(await refusal({ session: "scout-1" }), ["target_not_found", 'No Lead, Manager or Chief is called "scout-1".', 'Run "tropero status" to see them.']);
    assert.deepEqual((await refusal({ session: "lead-1", mode: "orchestrate" }))?.[0], "host_unsupported");
    assert.equal(note.asked, 0, "a refused renewal does not interrupt the lead");
    assert.deepEqual(leadNow(w), w.lead);

    const first = w.orchestrator.renewSeat({ session: "lead-1" });
    await until(() => note.asked === 1, "the first renewal to ask for the note");
    assert.deepEqual(await refusal({ session: "lead-1" }), ["agent_busy", "lead-1 is already being renewed.", "Wait for that renewal to finish."]);
    // Agent tạo ra lúc này sẽ nằm dưới phiên host sắp bị dừng.
    const refused = await w.tool(w.lead, "delegate_agent", { agent_type: "scout", title: "Two", task: reply("B"), acceptance: ["The task is done."] });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /lead-1 is being moved to a new session, so no agent can be started for it right now\..*Delegate again in a moment\./s);
    assert.equal((await first).generation, 2);
    await w.delegate("scout", "Two", busy("B", 5_000), {}, leadNow(w));
    await quiesce(w);
  });

  it("is advised to the user, once, when the lead's context passes the limit, and the advice goes when the context shrinks or the lead is renewed", async () => {
    const told: InboxItem[] = [];
    const w = await world({}, { ...QUICK, onNeedsHuman: (item) => told.push(item) });
    const advice = () => w.orchestrator.inbox().filter((item) => item.kind === "renew");

    w.host.simulateContext(w.lead.hostSessionId, 149_000);
    assert.deepEqual(advice(), []);
    w.host.simulateContext(w.lead.hostSessionId, 150_000);
    w.host.simulateContext(w.lead.hostSessionId, 170_000);
    const [item] = advice();
    assert.deepEqual(
      { ...item, since: 0, waitingMs: 0 },
      {
        kind: "renew",
        key: `renew:${w.lead.id}:large`,
        subject: "large",
        session: "lead-1",
        tree: "lead-1",
        owner: null,
        title: "",
        what: "The session of lead-1 has grown very large",
        text: "lead-1 holds 150k tokens of context or more. A session this large tends to lose track of what it was told early on, and every turn of it costs more.",
        done: "Nothing, and lead-1 was not told: tropero never replaces a session on its own. lead-1 and its agents keep working.",
        next: ["tropero renew lead-1"],
        since: 0,
        waitingMs: 0,
        needsYou: true,
        act: null,
      },
    );
    assert.deepEqual(told.map((entry) => entry.kind), ["renew"], "the user is told once, not at every reading");
    assert.deepEqual(await received(w), [], "the lead itself is not told");

    // Host nén context của Lead: lời khuyên không còn đúng.
    w.host.simulateContext(w.lead.hostSessionId, 60_000);
    assert.deepEqual(advice(), []);
    w.host.simulateContext(w.lead.hostSessionId, 180_000);
    assert.equal(advice().length, 1);
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    assert.deepEqual(advice(), []);
    assert.deepEqual(told.map((entry) => entry.kind), ["renew", "renew"]);
    await sleep(30);
    await quiesce(w);
  });
});

describe("what agents send while their lead is being renewed", () => {
  it("is kept for the new session and delivered there once, not to the session about to be stopped", async () => {
    const w = await world({}, { ...TOOLS, ...QUICK });
    const old = w.lead.hostSessionId;
    const noter = await w.delegate("scout", "Map A", busy("A", 5_000));
    const reporter = await w.delegate("scout", "Map B", reply("B"));
    // Lead đang bận một lượt dài: ghi chú và kết quả xếp hàng sau lượt đó. Câu này là lời người dùng nên cũng vào bản bàn giao,
    // và phiên mới bận ngần ấy thời gian ở lượt đầu.
    await w.host.deliver(old, { messageId: "user-busy", text: "[[sleep:1000]] Reply with exactly OK and nothing else.", behavior: "queue" });
    await w.ok(noter, "notify_owner", { message: "NOTE-ONE: the schema changed." });
    await w.report(reporter, "RESULT-B body.");
    await until(() => w.ledger.undeliveredNotices(w.lead.id).length === 1 && w.ledger.undeliveredResults(w.lead.id).length === 1, "both to wait behind the lead's turn");
    // Phiên host mới mất một lúc mới có; phiên cũ viết xong ghi chú bàn giao thì đã rảnh từ trước đó.
    const create = w.host.createSession.bind(w.host);
    w.host.createSession = async (spec) => {
      await sleep(400);
      return create(spec);
    };
    await w.orchestrator.renewSeat({ session: "lead-1" });
    w.host.createSession = create;

    await until(async () => (await received(w)).some((text) => text.includes("NOTE-ONE") && text.includes("RESULT-B body.")), "both to reach the new session");
    await quiesce(w);
    assert.equal((await received(w)).filter((text) => text.includes("RESULT-B body.")).length, 1, "delivered once");
    assert.doesNotMatch((await w.host.readTranscript(old, { limit: 200 })).map((entry) => entry.text).join("\n"), /NOTE-ONE|RESULT-B body\./, "nothing went to the session about to be stopped");
    assert.doesNotMatch(promptOf(w), /result:scout-2#/, "a result the earlier session never received is not listed as delivered");
    await quiesce(w);
  });
});

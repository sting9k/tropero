import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import type { InboxItem } from "@tropero/orchestrator";
import type { SessionRow } from "@tropero/ledger";
import { ASKED, hold, quiesce, reply, shop, until, type Shop } from "./world.ts";

const WHICH = "Which database should the retry run against: staging or production?";
const WHEN = "May the work wait until Monday?";

/** Mục `ask` của hàng chờ, rút gọn về những gì người đọc: ai hỏi, hỏi gì, lệnh nào trả lời. */
const asked = (s: Shop) =>
  s.w.orchestrator
    .inbox()
    .filter((item) => item.kind === "ask")
    .map((item) => [item.session, item.text, item.needsYou, item.next[0]]);
const answerTo = (s: Shop, seat: SessionRow) => until(async () => (await s.w.inboxOf(s.w.ledger.getSession(seat.id) as SessionRow)).some((text) => text.includes("<user-answer>")), `the answer reaches ${seat.handle}`);
const noSurprises = (s: Shop) => assert.deepEqual(s.w.errors.filter((error) => !isTroperoError(error)), []);

describe("a question from a Manager or the Chief to the user", () => {
  it("waits in the user's inbox, and the user is called about it once when it is asked", async () => {
    const calls: InboxItem[] = [];
    const s = await shop({ tuning: { onNeedsHuman: (item) => calls.push(item) } });
    const told = await s.w.ok(s.manager, "ask_user", { question: WHICH });

    assert.equal(told, "Asked. The user is told now, and again until they answer. Their answer reaches you as a message, in their own words. Anything the user says to you in this session also closes the question: if it leaves the question undecided, ask again. Until then, leave undone what depends on it: carry on with the rest, or end your turn.");
    assert.deepEqual(asked(s), [["manager-1", WHICH, true, 'tropero answer manager-1 "<your answer>"']]);
    assert.equal(calls.length, 1, "the user is called when the question is asked, not at the next sweep");
    await quiesce(s.w);
    assert.deepEqual(
      calls.map((item) => [item.kind, item.session, item.text]),
      [["ask", "manager-1", WHICH]],
    );
    noSurprises(s);
  });

  it("is answered at the command line: the words reach the seat as the user's, close every question it had open, and go with the work it gives next", async () => {
    const s = await shop();
    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    await s.w.ok(s.manager, "ask_user", { question: WHEN });

    assert.deepEqual(await s.w.orchestrator.answerAsUser({ agent: "manager-1", answer: "Staging. And yes, Monday is fine." }), { handle: "manager-1", owner: null, closed: 2 });
    assert.deepEqual(asked(s), []);
    await answerTo(s, s.manager);
    const message = (await s.w.inboxOf(s.manager)).find((text) => text.includes("<user-answer>")) as string;
    assert.match(message, /^\[tropero\] The user answered, at the command line, what you asked with ask_user\./);
    assert.match(message, /<user-answer>\nStaging\. And yes, Monday is fine\.\n<\/user-answer>/);
    assert.ok(message.includes(`<your-question>\n${WHICH}\n</your-question>\n<your-question>\n${WHEN}\n</your-question>`), message);

    // Lời đó là lời của người: việc Manager giao sau đó mang nó nguyên văn, kèm nhãn nói nó tới bằng đường nào.
    const lead = await s.give();
    assert.match(
      s.promptOf(lead),
      new RegExp(`\\[message 1 of 2\\]\\n${ASKED}\\n\\n\\[message 2 of 2, typed at the command line as an answer to a question from manager-1\\]\\nStaging\\. And yes, Monday is fine\\.\\n</user-messages>`),
    );
    noSurprises(s);
  });

  it("is closed by what the user says to the seat in its own session, but not by what they said before it was asked, and not by what they say to another seat", async () => {
    const s = await shop();
    const chief = await s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir });
    await s.w.say("Keep me posted.", chief);
    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    await s.w.ok(chief, "ask_user", { question: WHEN });

    // Khởi động lại xét mọi ghế đang hỏi: lời người nói trước câu hỏi không phải câu trả lời.
    s.w.crash();
    await s.w.boot();
    await quiesce(s.w);
    assert.deepEqual(asked(s).map(([seat]) => seat), ["manager-1", "chief-1"]);

    await s.w.say("Use staging.", s.manager);
    await until(() => asked(s).length === 1, "the Manager's question leaves the inbox");
    assert.deepEqual(asked(s), [["chief-1", WHEN, true, 'tropero answer chief-1 "<your answer>"']]);
    noSurprises(s);
  });

  it("is not closed by words the user typed at the command line for something else, such as the reason for refusing a request", async () => {
    const s = await shop();
    const chief = await s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir });
    await s.w.say("Keep me posted.", chief);
    await s.w.ok(chief, "ask_user", { question: WHEN });
    await s.w.ok(chief, "stop_hierarchy", { scope: "target", staff: "manager-1", reason: "It keeps retrying a failing migration." });
    const item = s.w.orchestrator.inbox().find((entry) => entry.kind === "approval") as InboxItem;
    await s.w.orchestrator.decide({ id: Number(item.key.split(":")[1]), approve: false, note: "Not now: the release is tomorrow." });
    await quiesce(s.w);
    // Lý do từ chối là lời của người với Chief, nhưng về một việc khác: câu hỏi vẫn chờ.
    assert.deepEqual(asked(s), [["chief-1", WHEN, true, 'tropero answer chief-1 "<your answer>"']]);

    await s.w.say("Yes, Monday is fine.", s.w.ledger.getSession(chief.id) as SessionRow);
    await until(() => asked(s).length === 0, "the question leaves the inbox once the user answers in the session");
    noSurprises(s);
  });

  it("is not recorded while tropero cannot read the conversation: what the user said just before it would later count as the answer", async () => {
    const s = await shop();
    // Người vừa nói thêm một câu mà tropero chưa chép; host mất kết nối đúng lúc Manager hỏi.
    await s.w.say("Keep the public API as it is.", s.manager);
    s.w.host.simulateDisconnect();
    const result = await s.w.tool(s.manager, "ask_user", { question: WHICH });
    s.w.host.simulateReconnect();
    assert.equal(result.isError, true, result.text);
    assert.match(result.text, /^The question was not recorded: tropero could not read this conversation just now \([^\n]+\), so it cannot tell which of the user's messages came before the question\.\nAsk again in a moment\. If the user is reading this session, ask them here instead\.$/);
    assert.deepEqual(asked(s), []);

    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    await quiesce(s.w);
    assert.deepEqual(asked(s).map(([seat]) => seat), ["manager-1"], "what the user said before the question does not close it");
  });

  it("is not recorded for a seat that was closed while tropero was reading its conversation: nobody would be there for the answer", async () => {
    const s = await shop();
    const reading = hold(s.w, "readTranscript");
    const asking = s.w.tool(s.manager, "ask_user", { question: WHICH });
    await until(reading.reached, "tropero to be reading the conversation");
    await s.w.orchestrator.closeSeat({ session: "manager-1" });
    reading.release();
    const result = await asking;
    assert.deepEqual([result.isError, result.text.split("\n")[0]], [true, "This session is not registered with tropero, or has been closed."]);
    assert.deepEqual(asked(s), []);
  });

  it("is closed at the next start by what the user said to the seat while tropero was not running", async () => {
    const s = await shop();
    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    s.w.crash();
    await s.w.say("Use staging.", s.manager);
    await s.w.boot();
    await until(() => asked(s).length === 0, "the question leaves the inbox");
    noSurprises(s);
  });

  it("refuses the same question while it is open, a question past the limit of open ones, and one too long to read in a terminal", async () => {
    const s = await shop({ tuning: { limits: { mailMaxChars: 200 } } });
    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    assert.match(
      await s.refused(s.manager, "ask_user", { question: WHICH }),
      /^You asked the user exactly that \d+s ago, and it is still waiting for them\.\nDo not ask it again: tropero keeps reminding the user, and their answer reaches you as a message\.$/,
    );
    await s.w.ok(s.manager, "ask_user", { question: WHEN });
    await s.w.ok(s.manager, "ask_user", { question: "Is the old API still in use?" });
    assert.equal(
      await s.refused(s.manager, "ask_user", { question: "One more thing?" }),
      "3 questions of yours are waiting for the user, and the limit is 3.\nWait for the user's answer: one answer closes them all. Until then, carry on with what does not depend on them.",
    );
    assert.match(await s.refused(s.manager, "ask_user", { question: "x".repeat(201) }), /^The question has 201 characters, and the limit is 200\./);

    const one = await shop({ tuning: { limits: { askMaxOpen: 1 } } });
    await one.w.ok(one.manager, "ask_user", { question: WHICH });
    assert.match(await one.refused(one.manager, "ask_user", { question: WHEN }), /^1 question of yours is waiting for the user, and the limit is 1\./);
    assert.equal(asked(s).length, 3);
  });

  it("stays open when the seat moves to a fresh session, which is told what it asked and still gets the answer", async () => {
    const s = await shop();
    await s.w.ok(s.manager, "ask_user", { question: WHICH });
    await s.w.orchestrator.renewSeat({ session: "manager-1", note: false });
    const fresh = s.w.ledger.getSession(s.manager.id) as SessionRow;

    assert.match(
      s.promptOf(fresh),
      new RegExp(`# Questions waiting for the user\\nThe earlier session asked the user these with ask_user, and the user has not answered yet\\..*\\n<your-question asked="\\d+s ago">\\n${WHICH.replace("?", "\\?")}\\n</your-question>\\n`),
    );
    assert.deepEqual(asked(s).map(([seat, text]) => [seat, text]), [["manager-1", WHICH]]);
    await s.w.orchestrator.answerAsUser({ agent: "manager-1", answer: "Staging." });
    await answerTo(s, fresh);
    assert.deepEqual(asked(s), []);
    noSurprises(s);
  });

  it("leaves the inbox when its seat is closed, and an answer to a seat that asked nothing is refused with the names of those that did", async () => {
    const s = await shop();
    const chief = await s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir });
    await s.w.ok(chief, "ask_user", { question: WHEN });
    await assert.rejects(s.w.orchestrator.answerAsUser({ agent: "manager-1", answer: reply("X") }), (error: Error) => {
      assert.ok(isTroperoError(error));
      assert.deepEqual([error.message, error.nextAction], ["manager-1 has no question waiting for an answer.", "Waiting for an answer: chief-1."]);
      return true;
    });
    assert.equal((await s.w.inboxOf(s.manager)).some((text) => text.includes("<user-answer>")), false, "nothing was sent to the Manager");

    await s.w.orchestrator.closeSeat({ session: "chief-1" });
    assert.deepEqual(asked(s), []);
    assert.equal(s.w.ledger.counts().asks, 0);
  });
});

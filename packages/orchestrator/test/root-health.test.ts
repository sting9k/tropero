import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import type { InboxItem } from "@tropero/orchestrator";
import { TOOLS, project, quiesce, reply, repo, until, world, type World } from "./world.ts";

const again = (error: string) =>
  `[tropero] Automated system notice. The agent host cut short the turn in which you were reading the message below (${error}), so tropero is delivering it again, once. If you had already acted on part of it, do not act twice: check with list_agents what is already running.\n\n`;
const unmarked = (text: string) => text.replace(/\n\n<tropero-message id="[^"]+"\/>$/, "");
/** Mọi lần kết quả của scout-1 tới Lead, cũ trước. */
const copies = async (w: World) => (await w.leadInbox()).map((entry) => entry.text).filter((text) => text.includes('<agent-result agent="scout-1"'));
const advice = (w: World) => w.orchestrator.inbox().filter((item) => item.kind === "renew");
const leadNow = (w: World) => w.ledger.getSession(w.lead.id) as World["lead"];

/**
 * scout-1 báo cáo xong và Lead đang đọc kết quả đó. `directive` nằm trong báo cáo nên lái lượt đọc của Lead trên host giả:
 * `[[sleep:400]]` cho lượt dài 400 ms, `[[fail:…]]` cho lượt hỏng.
 */
async function leadReads(w: World, directive: string): Promise<void> {
  const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
  await w.report(scout, `The module has three parts. ${directive}`);
  await until(async () => (await copies(w)).length >= 1, "the result to reach the lead");
  // Hộp thư đi đã coi tin là giao xong: từ đây nó không tự gửi lại nữa.
  await until(() => w.ledger.unconfirmedMessages(w.lead.id).length === 0, "the delivery to be confirmed");
}

/** Vài vòng xử lý đầy đủ và một lần khởi động lại: thứ gì định gửi thêm thì đã gửi. */
async function settleTwice(w: World): Promise<void> {
  await w.host.waitForTurn(leadNow(w).hostSessionId, 2_000);
  await quiesce(w);
  w.crash();
  await w.boot();
  await quiesce(w);
}

describe("a lead whose turn the agent host cuts short", () => {
  it("is given the message it was reading again, exactly once, with a line saying so", async () => {
    const w = await world({}, TOOLS);
    await leadReads(w, "[[sleep:400]]");
    w.host.simulateCrash(w.lead.hostSessionId, "API Error: 529\nOverloaded");

    await until(async () => (await copies(w)).length === 2, "the result to be delivered again");
    const [first, second] = await copies(w);
    assert.equal(unmarked(second as string), again("API Error: 529 Overloaded") + unmarked(first as string));

    await settleTwice(w);
    assert.equal((await copies(w)).length, 2);
    assert.equal(leadNow(w).attention, null, "the lead is not left marked as failed");
    assert.deepEqual(advice(w), []);
  });

  it("is given the message again when the host restarted in the middle of the turn", async () => {
    const w = await world({}, TOOLS);
    await leadReads(w, "[[sleep:600]]");
    await w.host.simulateRestart();

    await until(async () => (await copies(w)).length === 2, "the result to be delivered again");
    const [first, second] = await copies(w);
    assert.equal(unmarked(second as string), again("session closed without a turn-ended event") + unmarked(first as string));

    await settleTwice(w);
    assert.equal((await copies(w)).length, 2);
    assert.deepEqual(advice(w), []);
  });

  it("is not given the message again when it was the user who stopped the turn", async () => {
    const w = await world({}, TOOLS);
    await leadReads(w, "[[sleep:400]]");
    await w.host.cancelTurn(w.lead.hostSessionId);

    await settleTwice(w);
    assert.equal((await copies(w)).length, 1);
  });

  it("is not sent the message a third time: the user is told to renew the lead, until the lead completes a turn", async () => {
    const told: InboxItem[] = [];
    const w = await world({}, { ...TOOLS, onNeedsHuman: (item) => told.push(item) });
    await leadReads(w, "[[fail:API Error: 529 Overloaded]]");

    await until(() => advice(w).length === 1, "the user to be told");
    const [item] = advice(w);
    assert.deepEqual(
      { ...item, since: 0, waitingMs: 0 },
      {
        kind: "renew",
        key: `renew:${w.lead.id}:failing`,
        subject: "failing",
        session: "lead-1",
        tree: "lead-1",
        owner: null,
        title: "",
        what: "The turns of lead-1 keep failing on the agent host",
        text: "The agent host cut short a turn in which lead-1 was reading a message from tropero, and then the turn in which it read that message again. lead-1 may not have acted on it.",
        done: "Delivered the message a second time, and will not deliver it a third. The agents of lead-1 keep working and their results are kept. This item goes away once lead-1 completes a turn.",
        next: ["tropero renew lead-1"],
        since: 0,
        waitingMs: 0,
        needsYou: true,
        act: null,
      },
    );
    await settleTwice(w);
    assert.equal((await copies(w)).length, 2);
    assert.deepEqual(told.map((entry) => `${entry.kind}: ${entry.subject}`), ["renew: failing"], "the user is told once");

    await w.say("Carry on with what you have.");
    assert.deepEqual(advice(w), []);
    await quiesce(w);
  });
});

describe("a session whose first turn the agent host cuts short, while it was reading the words tropero opened it with", () => {
  /** Một Chief mở manager-1 với `part`. `briefs`: mọi lần lời mở tới manager-1, cũ trước. */
  async function opened(part: string) {
    const w = await world({}, { ...TOOLS, trusted: () => true, work: { dir: project() } });
    const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/chief", cwd: project() });
    await w.say("Make the login retry three times.", chief);
    await w.ok(chief, "start_coordinator", { role: "manager", directory: repo(), part });
    const manager = () => w.ledger.findSessionByHandle("manager-1") as SessionRow;
    const briefs = async () => (await w.inboxOf(manager())).filter((text) => text.includes("opened you for something the user asked it for"));
    return { w, manager, briefs };
  }

  it("is given those words again, once: nothing else ever told it what it is there for", async () => {
    const { w, manager, briefs } = await opened("The login retry is yours. [[sleep:400]]");
    w.host.simulateCrash(manager().hostSessionId, "API Error: 529 Overloaded");

    await until(async () => (await briefs()).length === 2, "the opening words to be delivered again");
    const [first, second] = await briefs();
    assert.equal(
      unmarked(second as string),
      `[tropero] Automated system notice. The agent host cut short the turn in which you were reading the message below (API Error: 529 Overloaded), so tropero is delivering it again, once. If you had already acted on part of it, do not act twice.\n\n${first}`,
    );

    await w.host.waitForTurn(manager().hostSessionId, 2_000);
    await quiesce(w);
    w.crash();
    await w.boot();
    await quiesce(w);
    assert.deepEqual([(await briefs()).length, manager().attention, w.orchestrator.inbox().filter((item) => item.kind === "renew")], [2, null, []]);
  });

  it("is given those words again also when the host cut that turn short before it had answered the call that opened the session", async () => {
    const w = await world({}, { ...TOOLS, trusted: () => true, work: { dir: project() } });
    const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/chief", cwd: project() });
    await w.say("Make the login retry three times.", chief);
    // Host báo lượt mở hỏng trước khi lời gọi tạo phiên trả về: sự kiện tới trước dòng phiên trong sổ cái.
    const create = w.host.createSession.bind(w.host);
    w.host.createSession = async (spec) => {
      w.host.createSession = create;
      const session = await create(spec);
      w.host.simulateCrash(session.id, "API Error: 401 Unauthorized");
      return session;
    };
    await w.ok(chief, "start_coordinator", { role: "manager", directory: repo(), part: "The login retry is yours. [[sleep:400]]" });
    const manager = () => w.ledger.findSessionByHandle("manager-1") as SessionRow;
    const briefs = async () => (await w.inboxOf(manager())).filter((text) => text.includes("opened you for something the user asked it for"));
    await until(async () => (await briefs()).length === 2, "the opening words to be delivered again");
    assert.match((await briefs())[1] as string, /^\[tropero\] Automated system notice\. The agent host cut short the turn in which you were reading the message below \(API Error: 401 Unauthorized\), so tropero is delivering it again, once\./);
    await w.host.waitForTurn(manager().hostSessionId, 2_000);
    await quiesce(w);
  });

  it("is put before the user when the turn that reads them again is cut short too", async () => {
    const { w, briefs } = await opened("The login retry is yours. [[fail:API Error: 529 Overloaded]]");
    await until(() => w.orchestrator.inbox().some((item) => item.kind === "renew"), "the user to be told");
    assert.deepEqual([w.orchestrator.inbox().filter((item) => item.kind === "renew").map((item) => `${item.session}: ${item.subject}`), (await briefs()).length], [["manager-1: failing"], 2]);
    await quiesce(w);
  });
});

describe("a lead whose session is gone from the agent host", () => {
  it("is put before the user, taken back if the host finds the session again, and can still be renewed", async () => {
    const told: InboxItem[] = [];
    const w = await world({}, { limits: { renewNoteWaitMs: 500 }, onNeedsHuman: (item) => told.push(item) });
    const reconnect = async () => {
      w.host.simulateDisconnect();
      w.host.simulateReconnect();
      await w.runtime.reconcile();
      await w.orchestrator.pump();
    };

    // Host tạm thời không thấy phiên, rồi thấy lại.
    const getSession = w.host.getSession.bind(w.host);
    w.host.getSession = async (id) => (id === w.lead.hostSessionId ? null : getSession(id));
    await reconnect();
    assert.deepEqual(advice(w).map((item) => item.subject), ["gone"]);
    w.host.getSession = getSession;
    await w.orchestrator.pump();
    assert.deepEqual(advice(w), []);

    w.host.simulateDeletion(w.lead.hostSessionId);
    await reconnect();
    const [item] = advice(w);
    assert.deepEqual(
      { ...item, since: 0, waitingMs: 0 },
      {
        kind: "renew",
        key: `renew:${w.lead.id}:gone`,
        subject: "gone",
        session: "lead-1",
        tree: "lead-1",
        owner: null,
        title: "",
        what: "The session of lead-1 is gone from the agent host",
        text: "tropero can no longer find the session of lead-1 on the agent host, so nothing can be delivered to it.",
        done: "tropero can deliver nothing to it. The agents of lead-1 keep working and their results are kept; a fresh session starts from them.",
        next: ["tropero renew lead-1"],
        since: 0,
        waitingMs: 0,
        needsYou: true,
        act: null,
      },
    );
    assert.deepEqual(told.map((entry) => entry.subject), ["gone", "gone"]);

    const report = await w.orchestrator.renewSeat({ session: "lead-1" });
    assert.equal(report.generation, 2);
    assert.notEqual(await w.host.getSession(leadNow(w).hostSessionId), null);
    assert.deepEqual(advice(w), []);
    await quiesce(w);
  });
});

describe("a lead with messages waiting when its turn or its session is lost", () => {
  it("is given the cut message again even when another message from tropero was already queued behind that turn", async () => {
    const w = await world({}, { ...TOOLS, limits: { treeMaxTokens: 1_000 } });
    await leadReads(w, "[[sleep:2500]]");
    // Cây tới ngưỡng cảnh báo trong lúc Lead còn đọc: tin báo xếp hàng sau lượt đó.
    await w.delegate("scout", "Map B", `[[tokens:900]] ${reply("B")}`);
    await until(() => w.ledger.unconfirmedMessages(w.lead.id).some((message) => message.state === "sent"), "the budget warning to be queued behind the turn");
    await w.host.simulateRestart();

    await until(async () => (await copies(w)).length === 2, "the result to be delivered again");
    await settleTwice(w);
    assert.equal((await copies(w)).length, 2, "and only once more");
  });

  it("keeps what its agents send while its session is gone from the host, and delivers it to the session that replaces it", async () => {
    const w = await world({}, { ...TOOLS, limits: { renewNoteWaitMs: 300 } });
    const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
    w.host.simulateDeletion(w.lead.hostSessionId);
    await w.ok(scout, "notify_owner", { message: "NOTE-ONE: the schema changed." });
    await w.report(scout, "RESULT-ONE body.");
    await quiesce(w);
    await quiesce(w);
    assert.deepEqual(advice(w).map((item) => item.subject), ["gone"]);

    await w.orchestrator.renewSeat({ session: "lead-1" });
    const received = async () =>
      (await w.host.readTranscript(leadNow(w).hostSessionId, { limit: 200 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]")).map((entry) => entry.text);
    await until(async () => (await received()).some((text) => text.includes("NOTE-ONE") && text.includes("RESULT-ONE body.")), "the note and the result to reach the new session");
    await quiesce(w);
    assert.equal((await received()).filter((text) => text.includes("RESULT-ONE body.")).length, 1);
    assert.deepEqual(w.ledger.check(), []);
  });
});

describe("a lead that shows no sign of receiving messages", () => {
  /** Phiên host của Lead nhận tin rồi làm rơi; `restore()` cho nó nhận lại như thường. */
  function deaf(w: World): () => void {
    const deliver = w.host.deliver.bind(w.host);
    const id = w.lead.hostSessionId;
    w.host.deliver = async (to, delivery) => (to === id ? { accepted: true } : deliver(to, delivery));
    return () => void (w.host.deliver = deliver);
  }
  /** Scout báo cáo cho một Lead không nhận tin, tới khi tropero thôi gửi và báo cho người. */
  async function givenUp(w: World): Promise<void> {
    const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
    await w.report(scout, "RESULT-ONE body.");
    await until(async () => {
      await w.orchestrator.pump({ full: true });
      return advice(w).length > 0;
    }, "the user to be told");
  }
  const batches = (w: World) => w.ledger.messagesTo(w.lead.id, "updates", 0).map((message) => [message.state, message.attempts, message.lastError]);

  it("is reported to the user after the allowed deliveries, keeps what its agents report, and is given it once it completes a turn", async () => {
    const w = await world({}, { ...TOOLS, limits: { deliveryMaxAttempts: 2 } });
    const restore = deaf(w);
    await givenUp(w);

    assert.deepEqual(advice(w).map((item) => [item.subject, item.what, item.next]), [["undeliverable", "lead-1 is not taking tropero's updates", ["tropero renew lead-1"]]]);
    assert.match(advice(w)[0]?.text ?? "", /^tropero sent lead-1 the same update 2 times, and no turn of lead-1 ever read it\./);
    assert.match(advice(w)[0]?.done ?? "", /If you talk to lead-1 in the Paseo app and it completes a turn, this item goes away and what was kept is delivered then; otherwise give it a fresh session\.$/);
    assert.equal(w.ledger.unreceivedResults(w.lead.id).length, 1, "the result is kept");
    await quiesce(w);
    await quiesce(w);
    assert.deepEqual(batches(w), [["sent", 2, null]], "nothing more is sent while the lead does not read, and the message is kept as it is");

    // Người gõ một câu vào phiên của Lead và lượt đó chạy xong: phiên vẫn sống.
    restore();
    await w.say("Are you there?");
    await until(async () => (await w.deliveries("scout-1")) === 1, "the kept result to reach the lead");
    await quiesce(w);
    assert.deepEqual(advice(w), []);
    assert.equal(await w.deliveries("scout-1"), 1);
    assert.deepEqual(batches(w), [["confirmed", 3, null]], "the same message went out once more");
  });

  it("is given a result once when it reads the queued deliveries late, after tropero had stopped sending", async () => {
    const w = await world({}, { ...TOOLS, limits: { deliveryMaxAttempts: 2 } });
    // Host nhận và xếp hàng từng bản, nhưng phiên chưa đọc tới: chẳng hạn nó đang đứng ở một lời nhắc.
    const deliver = w.host.deliver.bind(w.host);
    const id = w.lead.hostSessionId;
    const queued: Array<() => Promise<unknown>> = [];
    w.host.deliver = async (to, delivery) => (to === id ? (queued.push(() => deliver(to, delivery)), { accepted: true }) : deliver(to, delivery));
    await givenUp(w);

    // Phiên chạy lại và đọc hết những gì host đã xếp hàng cho nó.
    w.host.deliver = deliver;
    for (const go of queued) await go();
    await w.host.waitForTurn(id, 2_000);
    await until(() => advice(w).length === 0, "the advice to go away");
    await quiesce(w);
    await quiesce(w);
    const read = (await w.host.readTranscript(id, { limit: 500 })).filter((entry) => entry.role === "user" && entry.turnId !== null && entry.text.includes("RESULT-ONE body."));
    assert.deepEqual([...new Set(read.map((entry) => /<tropero-message id="([^"]+)"/.exec(entry.text)?.[1]))].length, 1, "the result did not travel again in a second message");
    assert.deepEqual(batches(w), [["confirmed", 2, null]]);
  });

  it("is renewed while tropero still waits on its last delivery: the session that replaces it is given the result, and is not reported", async () => {
    const w = await world({}, { ...TOOLS, limits: { deliveryMaxAttempts: 2, renewNoteWaitMs: 300 } }, 1_000);
    deaf(w);
    const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
    await w.report(scout, "RESULT-ONE body.");
    await until(() => batches(w)[0]?.[1] === 1, "the first delivery");
    w.advance(1_001);
    await w.orchestrator.pump({ full: true });
    await until(() => batches(w)[0]?.[1] === 2, "the second delivery");
    assert.deepEqual([batches(w), advice(w)], [[["sent", 2, null]], []]);

    await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    const received = async () =>
      (await w.host.readTranscript(leadNow(w).hostSessionId, { limit: 200 })).filter((entry) => entry.role === "user" && entry.text.includes("RESULT-ONE body.")).length;
    await until(async () => (await received()) === 1, "the result to reach the new session");
    w.advance(60_000);
    await quiesce(w);
    assert.deepEqual(advice(w), []);
    assert.deepEqual(batches(w), [["confirmed", 3, null]]);
  });

  it("has what was kept delivered to the session that replaces it", async () => {
    const w = await world({}, { ...TOOLS, limits: { deliveryMaxAttempts: 2, renewNoteWaitMs: 300 } });
    deaf(w);
    await givenUp(w);

    await w.orchestrator.renewSeat({ session: "lead-1" });
    const received = async () =>
      (await w.host.readTranscript(leadNow(w).hostSessionId, { limit: 200 })).filter((entry) => entry.role === "user" && entry.text.includes("RESULT-ONE body.")).length;
    await until(async () => (await received()) === 1, "the kept result to reach the new session");
    await quiesce(w);
    assert.deepEqual(advice(w), []);
    assert.equal(await received(), 1);
  });
});

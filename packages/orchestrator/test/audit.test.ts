import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import { renderAudit } from "@tropero/orchestrator";
import { DONE, TOOLS, busy, definition, nest, quiesce, reply, rosterOf, until, world } from "./world.ts";

const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));
/** Giờ, quãng và số lượt đổi theo từng lần chạy: bỏ khỏi phép so. */
const steady = (text: string) =>
  text
    .replaceAll(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z/g, "<time>")
    .replaceAll(/\b\d+s later/g, "<span> later")
    .replaceAll(/\b\d+ turns?\b/g, "<turns>");

/**
 * Người nói với lead-1; lead-1 giao builder-1; builder-1 giao scout-1. scout-1 hỏi và được builder-1 trả lời, được chỉ dẫn thêm,
 * rồi báo cáo; người chỉ dẫn builder-1 từ dòng lệnh; builder-1 gửi kèm kết quả của scout-1 trong báo cáo của nó.
 */
async function threeLevels() {
  const w = await world({}, { ...TOOLS, rosterFor: () => TREE });
  await w.say("Rename the endpoints. Do not touch billing.");
  const builder = await w.delegate("builder", "Rename the endpoints", busy("X", 600), { acceptance: ["Every endpoint is renamed.", "The tests pass."], constraints: ["Do not touch billing."], writes: ["src/api"] });
  const scout = await w.delegate("scout", "List the endpoints", busy("Y", 600), {}, builder);
  await w.ok(scout, "await_owner", { question: "The old names too?" });
  await until(async () => (await w.inboxOf(builder)).some((text) => text.includes("<agent-question ")), "the question to reach the builder");
  await w.ok(builder, "reply_agent", { agent: "scout-1", answer: "Only the current ones." });
  await w.ok(builder, "steer_agent", { agent: "scout-1", message: "Skip the tests folder." });
  await w.report(scout, "There are three endpoints.");
  await until(async () => (await w.inboxOf(builder)).some((text) => text.includes('<agent-result agent="scout-1"')), "the result to reach the builder");
  const typed = await w.orchestrator.callAsUser({ session: "lead-1", tool: "steer_agent", args: { agent: "builder-1", message: "Keep the old routes as aliases." } });
  assert.equal(typed.isError, undefined, typed.text);
  await w.ok(builder, "attach_handoff", { results: ["result:scout-1#1"] });
  await w.report(builder, "Renamed all three.");
  await until(async () => (await w.deliveries("builder-1")) === 1, "the result to reach the lead");
  await quiesce(w);
  return w;
}

describe("tropero audit", () => {
  it("traces a result three levels down: the user's words, every assignment on the way as its owner wrote it, what was asked and sent meanwhile, the result and where it went", async () => {
    const w = await threeLevels();
    const report = w.orchestrator.auditOf("result:scout-1#1");
    const text = steady(renderAudit(report));
    const sections = text.split("\n\n# ");
    assert.equal(sections[0], "Audit of result:scout-1#1, from tropero's own records. Times are UTC.");
    assert.equal(sections[1], "The session the user spoke to\nlead-1: Lead in flexible mode on fake/model, in /tmp. Opened <time>; still open.");
    assert.equal(
      sections[2],
      "What the user said\nintent:1: the user's own messages to lead-1, copied unchanged, as tropero had them at <time>.\n[message 1 of 1]\n  Rename the endpoints. Do not touch billing.",
    );
    assert.equal(
      sections[3],
      [
        'Step 1: lead-1 gave builder-1 the task "Rename the endpoints"',
        "builder-1 is a builder on fake/model. Given <time>; ended <time>, <span> later. <turns>, 0 tokens.",
        "The task, as lead-1 wrote it:",
        "  [[sleep:600]] Reply with exactly X and nothing else.",
        "Acceptance:\n- A1: Every endpoint is renamed.\n- A2: The tests pass.",
        "Constraints:\n- Do not touch billing.",
        "Files it may change: src/api.",
        "The user's words tropero passed down with it: intent:1. They go with every task; they do not show who asked for this one.",
        "",
        "Sent to builder-1 during the task:",
        "- <time> steer: received by builder-1 at <time>, after 1 delivery",
        "",
        "Raised during the task:",
        "- <time> the user acted on builder-1 from the command line, and lead-1 was told; received by lead-1 at <time>, after 1 delivery:",
        "  Called steer_agent in your place.\n  agent: builder-1\n  message: Keep the old routes as aliases.\n\n  What tropero answered:\n  Sent. builder-1 will read it at its next step and keep working on its task. Its result will arrive as a message, as before.",
        "",
        "Result result:builder-1#2: completed, recorded <time>; received by lead-1 at <time>, after 1 delivery.",
        "- A1 met: Every endpoint is renamed. Evidence: Observed in this session.",
        "- A2 met: The tests pass. Evidence: Observed in this session.",
        "Gaps, as builder-1 reports them: none",
        "The report, as builder-1 wrote it:\n  Renamed all three.",
        "Sent up with it: result:scout-1#1.",
      ].join("\n"),
    );
    assert.equal(
      sections[4],
      [
        'Step 2: builder-1 gave scout-1 the task "List the endpoints"',
        "scout-1 is a scout on fake/model. Given <time>; ended <time>, <span> later. <turns>, 0 tokens.",
        "The task, as builder-1 wrote it:",
        "  [[sleep:600]] Reply with exactly Y and nothing else.",
        "Acceptance:\n- A1: The task is done.",
        // Ràng buộc của lời giao phía trên đi xuống theo từng tầng.
        "Constraints:\n- Do not touch billing.",
        "It was given no files to change.",
        "The user's words tropero passed down with it: intent:1. They go with every task; they do not show who asked for this one.",
        "",
        "Sent to scout-1 during the task:",
        "- <time> answer: received by scout-1 at <time>, after 1 delivery",
        "- <time> steer: received by scout-1 at <time>, after 1 delivery",
        "",
        "Raised during the task:",
        "- <time> scout-1 asked builder-1 (received by builder-1 at <time>, after 1 delivery):\n  The old names too?\n  Answered by builder-1 at <time>:\n  Only the current ones.",
        "",
        "Result result:scout-1#1: completed, recorded <time>; received by builder-1 at <time>, after 1 delivery.",
        "- A1 met: The task is done. Evidence: Observed in this session.",
        "Gaps, as scout-1 reports them: none",
        "The report, as scout-1 wrote it:\n  There are three endpoints.",
        "Sent up by builder-1 with its own result, result:builder-1#2.",
      ].join("\n"),
    );
    assert.equal(sections.length, 5);
    // Bản cho máy mang đúng các mốc mà bản cho người in ra.
    const [first, second] = report.chain;
    assert.ok(first && second && first.result && second.result);
    assert.ok(first.givenAt <= second.givenAt && second.result.at <= first.result.at, "the inner task lies within the outer one");
    assert.deepEqual([second.result.delivery.how, second.result.delivery.state, second.result.handedUpBy], ["message", "confirmed", [{ agent: "builder-1", title: "Rename the endpoints", ref: "result:builder-1#2" }]]);
  });

  it("of an agent traces its latest task and lists the earlier ones; of a seat lists the hands that held it, the tasks it gave and its messages; reading changes nothing", async () => {
    const w = await threeLevels();
    await w.ok(w.lead, "resume_agent", { ref: "result:builder-1#2", title: "Add the aliases", task: busy("Z", 5_000), acceptance: [DONE] });
    const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: "/tmp" });
    await w.ok(manager, "message_staff", { staff: "lead-1", message: "Hold the release until Friday." });
    await until(async () => (await w.leadInbox()).some((entry) => entry.text.includes("<seat-message ")), "the message to reach the lead");
    await w.host.waitForTurn(w.lead.hostSessionId, 2_000);
    const before = w.lead.hostSessionId;
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    await quiesce(w);
    const seen = () => JSON.stringify([w.ledger.counts(), w.ledger.getSession(w.lead.id)]);
    const untouched = seen();

    const agent = steady(renderAudit(w.orchestrator.auditOf("builder-1"))).split("\n\n# ");
    assert.match(agent[3] ?? "", /^Step 1: lead-1 gave builder-1 the task "Add the aliases"\nbuilder-1 is a builder on fake\/model\. Given <time>; still open\. /);
    assert.match(agent[3] ?? "", /\n\nNo result yet: the task is still open\.$/);
    assert.equal(agent[4], 'Earlier tasks of builder-1\n- <time> builder-1 "Rename the endpoints": completed, result:builder-1#2\nSee one in full with "tropero audit <ref>".');

    const now = w.ledger.getSession(w.lead.id)?.hostSessionId;
    const seat = steady(renderAudit(w.orchestrator.auditOf("lead-1"))).split("\n\n# ");
    assert.equal(
      seat[1],
      [
        "The session the user spoke to",
        "lead-1: Lead in flexible mode on fake/model, in /tmp. Opened <time>; still open.",
        '2 host sessions have held it in turn; each change was a "tropero renew":',
        `- 1st (${before}): until <time>`,
        `- 2nd (${now}): holds it now`,
      ].join("\n"),
    );
    assert.match(seat[2] ?? "", /^What the user said\nintent:\d+: the user's own messages to lead-1, copied unchanged, as tropero had them at <time>\.\n\[message 1 of 2\]\n {2}Rename the endpoints\. Do not touch billing\.\n\[message 2 of 2, typed at the command line as an instruction to builder-1\]\n {2}Keep the old routes as aliases\.$/);
    assert.equal(
      seat[3],
      [
        "Tasks lead-1 gave",
        '- <time> builder-1 "Rename the endpoints": completed, result:builder-1#2',
        '- <time> builder-1 "Add the aliases": still open',
        'See one in full with "tropero audit <ref>", or "tropero audit <agent>" for a task that is still open.',
      ].join("\n"),
    );
    assert.equal(seat[4], "Messages with other sessions\n- <time> manager-1 to lead-1 (read):\n  Hold the release until Friday.");
    assert.equal(seen(), untouched);

    // Kết quả có chủ đã đóng trước khi nhận: chuỗi nói rõ là nó không bao giờ tới, không nói "chưa gửi".
    const builder = w.ledger.findSessionByHandle("builder-1");
    assert.ok(builder);
    const leaf = await nest(w, builder, "leaf-1", reply("LEAF"));
    await until(() => w.ledger.resultsOf(leaf.id).length === 1, "the nested agent to have a result");
    const ref = `result:leaf-1#${w.ledger.resultsOf(leaf.id)[0]?.index}`;
    const reached = () => w.orchestrator.auditOf(ref).chain.at(-1)?.result?.delivery.state;
    assert.ok(["waiting", "pending", "sent"].includes(reached() as string), "its owner is in the middle of a turn");
    await w.ok(w.lead, "stop_agent", { agent: "builder-1" });
    await quiesce(w);
    assert.ok(["dropped", "failed"].includes(reached() as string));
    assert.match(renderAudit(w.orchestrator.auditOf(ref)), /\nResult result:leaf-1#\d+: completed, recorded [^;]+; never (sent to|received by) builder-1[.:]/);

    for (const [subject, message] of [["result:scout-1#9", 'No result is called "result:scout-1#9".'], ["nobody-1", 'No session is called "nobody-1".']] as const) {
      assert.throws(() => w.orchestrator.auditOf(subject), (error) => isTroperoError(error) && error.message === message);
    }
  });

  it("of a task shows the messages its giver had read from other sessions since the user's words last changed, and says tropero cannot tell whether one of them led to the task", async () => {
    const w = await world({}, TOOLS);
    const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: "/tmp" });
    await w.say("Rename the endpoints.");
    await w.delegate("scout", "First", busy("A", 3_000));
    // Người nói thêm, rồi Manager viết cho Lead; hai việc sau đó đều mang cùng một bản lời của người.
    await w.say("Also update the docs.");
    await w.ok(manager, "message_staff", { staff: "lead-1", message: "lead-2 is changing the same API: freeze the route names." });
    await until(() => w.ledger.unreceivedMail(w.lead.id).length === 0, "the lead to read the message");
    await w.host.waitForTurn(w.lead.hostSessionId, 2_000);
    await w.delegate("scout", "Second", busy("B", 3_000));
    await w.delegate("scout", "Third", busy("C", 3_000));

    const heard = (agent: string) => w.orchestrator.auditOf(agent).heard.map((mail) => [mail.from, mail.text]);
    assert.deepEqual(heard("scout-1"), [], "the first task was given before any message was read");
    assert.deepEqual([heard("scout-2"), heard("scout-3")], [[["manager-1", "lead-2 is changing the same API: freeze the route names."]], [["manager-1", "lead-2 is changing the same API: freeze the route names."]]]);

    const printed = steady(renderAudit(w.orchestrator.auditOf("scout-3"))).split("\n\n# ");
    assert.equal(
      printed[3],
      "Messages lead-1 had read from other sessions before it gave this task\nThe latest one, newest first. tropero does not know whether any of them led to the task.\n- read <time>, from manager-1:\n  lead-2 is changing the same API: freeze the route names.",
    );
    assert.match(printed[4] ?? "", /^Step 1: lead-1 gave scout-3 the task "Third"\n/);
    assert.match(printed[4] ?? "", /\nThe user's words tropero passed down with it: intent:2\. They go with every task; they do not show who asked for this one\.\n/);
    assert.doesNotMatch(renderAudit(w.orchestrator.auditOf("scout-1")), /had read from other sessions/);
  });
});

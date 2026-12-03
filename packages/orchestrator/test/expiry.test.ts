import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, quiesce, reply, until, world, type World } from "./world.ts";

const DAY = 24 * 60 * MINUTE;
const refused = async (w: World, caller: SessionRow, tool: string, args: Record<string, unknown>) => {
  const result = await w.tool(caller, tool, args);
  assert.equal(result.isError, true, result.text);
  return result.text;
};
/** Một agent làm xong một việc và kết quả đã tới Lead. */
async function finished(w: World, title: string, text: string): Promise<SessionRow> {
  const agent = await w.delegate("scout", title, reply("OK"));
  await w.report(agent, text);
  await until(async () => (await w.deliveries(agent.handle as string)) === 1, `the result of ${agent.handle} to reach the lead`);
  return agent;
}

describe("work older than the retention period", () => {
  it("is read back as expired with what is kept of it, and can no longer be attached, handed up or continued; open work and the user's latest words stay whole", async () => {
    // Hai trần theo đồng hồ tắt đi: ca này cho một nhiệm vụ mở qua nhiều ngày của đồng hồ giả.
    const w = await world({}, { ...TOOLS, limits: { taskMaxWallMs: 0, stalledAfterMs: 0 } });
    await w.say("Map the API before Friday.");
    const mapper = await finished(w, "Map the API", "The API has three endpoints.");
    const counter = await finished(w, "List the tests", "There are 40 tests.");
    const whole = await w.ok(w.lead, "read_evidence", { ref: "result:scout-1#1" });
    assert.match(whole, /\n\nThe API has three endpoints\.\n\nEnd of the report\.$/);

    w.advance(89 * DAY);
    await w.orchestrator.pump();
    assert.equal(w.orchestrator.stats().expired, 0);
    assert.equal(await w.ok(w.lead, "read_evidence", { ref: "result:scout-1#1" }), whole, "nothing changes before the period is over");
    await w.say("Count the tests again, by file.");
    await w.ok(w.lead, "resume_agent", { ref: "result:scout-2#2", task: busy("X", 5_000), acceptance: [DONE] });

    w.advance(DAY + MINUTE);
    await w.orchestrator.pump();
    assert.equal(w.orchestrator.stats().expired, 3, "two tasks and the earlier record of the user's words");
    const expiredAt = w.ledger.latestRequestFor(mapper.id)?.expiredAt;
    assert.ok(expiredAt);
    const day = new Date(expiredAt).toISOString().slice(0, 10);
    const why = `expired on ${day}: tropero keeps the text of old work for a limited time`;

    assert.equal(
      await w.ok(w.lead, "read_evidence", { ref: "result:scout-1#1" }),
      [
        `result:scout-1#1: report of scout-1 on "Map the API", status completed. Its text ${why}. What the agent claimed for each criterion is kept, below. Lines 1-3 of 3.`,
        "",
        "Acceptance, as the agent reports it:\n- A1 met: The task is done. Evidence: Observed in this session.\nGaps, as the agent reports them: none",
        "",
        "End of what is kept.",
      ].join("\n"),
    );
    assert.equal(
      await w.ok(w.lead, "read_evidence", { ref: "intent:1" }),
      `intent:1: the user's own messages to lead-1. Their text ${why}. The current record of what the user said to lead-1 is intent:2.`,
    );
    assert.equal(
      await refused(w, w.lead, "delegate_agent", { agent_type: "scout", title: "Check the map", task: reply("OK"), acceptance: [DONE], files: ["result:scout-1#1"] }),
      `Nothing was started: 1 of 1 attachments cannot be used.\n- result:scout-1#1: its text ${why}, so there is nothing left to attach\nFix "files" and call again.`,
    );
    assert.equal(
      await refused(w, w.lead, "resume_agent", { ref: "result:scout-1#1", task: reply("OK"), acceptance: [DONE] }),
      `The text of result:scout-1#1 ${why}. tropero no longer has what scout-1 was asked or what it reported, so its session cannot be continued.\nDelegate a new agent and give it the whole task afresh.`,
    );
    // scout-2 đang làm việc tiếp theo; báo cáo cũ của chính nó đã hết hạn.
    assert.equal(
      await refused(w, counter, "attach_handoff", { results: ["result:scout-2#2"] }),
      `Nothing was attached: the text of result:scout-2#2 ${why}, so it would hand your owner nothing to read.\nAttach only results that still have their text, and say in your own report what the old one found.`,
    );

    const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: "/tmp" });
    const old = await w.ok(manager, "inspect_staff", { staff: "lead-1", agent: "scout-1" });
    assert.match(old, new RegExp(`\\n<agent-task>\\n\\[The text of this task ${why}\\.\\]\\n</agent-task>\\nAcceptance:\\n- A1: The task is done\\.\\n`));
    // Việc còn mở và lời mới nhất của người thì còn nguyên.
    assert.match(await w.ok(manager, "inspect_staff", { staff: "lead-1", agent: "scout-2" }), /\n<agent-task>\n\[\[sleep:5000\]\] Reply with exactly X and nothing else\.\n<\/agent-task>\n/);
    assert.match(await w.ok(w.lead, "read_evidence", { ref: "intent:2" }), /\[message 1 of 2\]\nMap the API before Friday\.\n\n\[message 2 of 2\]\nCount the tests again, by file\./);
    await quiesce(w);
  });

  it("is kept for good when the retention period is set to 0", async () => {
    const w = await world({}, { ...TOOLS, expireAfterMs: 0 });
    await finished(w, "Map the API", "The API has three endpoints.");
    w.advance(400 * DAY);
    await w.orchestrator.pump();
    assert.equal(w.orchestrator.stats().expired, 0);
    assert.match(await w.ok(w.lead, "read_evidence", { ref: "result:scout-1#1" }), /\n\nThe API has three endpoints\.\n\nEnd of the report\.$/);
    await quiesce(w);
  });
});

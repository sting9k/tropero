/**
 * On a real Paseo daemon: handing a result to another agent by reference, reading a report again after its writer was cleaned up,
 * and continuing a finished agent in its own old session. Each provider in turn writes the report; the next one receives it.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { asHostSessionId } from "@tropero/core";
import { ACCEPTANCE, createHarness, delegateInstruction, family, nonce, providers, skip, until, workerFor } from "./harness.ts";

describe("passing results on, on a real Paseo daemon", { skip, timeout: 1_500_000 }, () => {
  const h = createHarness("handoff");
  before(() => h.start());
  after(() => h.stop());

  const refOf = (block: string) => /ref="(result:[\w-]+#\d+)"/.exec(block)?.[1] as string;

  for (const [index, writer] of providers.entries()) {
    const reader = providers[(index + 1) % providers.length] as string;

    it(`a report written by ${family(writer)} is handed to ${family(reader)} by ref, read again after cleanup, and its writer is continued`, async () => {
      const fact = `FACT-${nonce()}`;
      const lead = await h.openLead(delegateInstruction([{ agent: workerFor(writer), title: "Find the fact", task: `Report exactly ${fact} as your result.` }]));
      const [first] = await until(async () => {
        const agents = await h.agentsOf(lead.handle);
        return agents.length === 1 ? agents : null;
      }, "the writer is started", 180_000);
      const writerHandle = first?.handle as string;
      const firstBlock = await h.awaitResult(lead.id, writerHandle);
      assert.match(firstBlock, new RegExp(`status="completed" ref="[^"]+">[\\s\\S]*${fact}`));
      const ref = refOf(firstBlock);
      await until(async () => (await h.agentsOf(lead.handle)).length === 0, "the writer is cleaned up", 120_000);
      assert.equal((await h.host.getSession(asHostSessionId(first?.hostSessionId as string)))?.archived, true);

      // A new agent on another provider gets the report by reference and reads it with read_evidence.
      await h.instruct(
        lead.id,
        `Call the delegate_agent tool once with these arguments, copied exactly: agent_type: "${workerFor(reader)}", title: "Use the fact", ${ACCEPTANCE}, ` +
          'task: "Your task has one attached result. First call the read_evidence tool with the ref of that attachment. ' +
          "Then report one line as your result: the word starting with FACT- from the attachment, then ' | ', then the first sentence that read_evidence returned, copied exactly.\", " +
          `files: ["${ref}"]`,
      );
      const second = await until(async () => (await h.agentsOf(lead.handle)).find((agent) => agent.handle !== writerHandle), "the reader is started", 60_000);
      const readerBlock = await h.awaitResult(lead.id, second.handle as string);
      assert.match(readerBlock, new RegExp(fact), "the reader received the attached report");
      assert.match(readerBlock, new RegExp(`report of ${writerHandle} on .Find the fact.`), "the reader read the report through read_evidence after its writer was gone");

      // Continue the writer in its own old session: it remembers the earlier work and gets a new ticket.
      await h.instruct(
        lead.id,
        `Call the resume_agent tool once with these arguments, copied exactly: ref: "${ref}", title: "Fact again", ${ACCEPTANCE}, ` +
          "task: \"What exact word did you report as the result of your earlier task in this conversation? Report that word followed directly by -AGAIN as your result.\"",
      );
      const again = await h.awaitResult(lead.id, writerHandle, 2);
      assert.match(again, new RegExp(`task="Fact again" status="completed" ref="[^"]+">[\\s\\S]*${fact}-AGAIN`), "the writer remembered its earlier work");
      assert.notEqual(refOf(again), ref);
      await until(async () => (await h.agentsOf(lead.handle)).length === 0, "everything is cleaned up again", 120_000);
      assert.equal((await h.resultBlocks(lead.id, writerHandle)).length, 2);

      // Another Lead cannot continue this agent, even knowing the reference.
      const marker = `REFUSED-${nonce()}`;
      const stranger = await h.openLead(
        `Call the resume_agent tool once with ref: "${ref}", task: "Report OK." and ${ACCEPTANCE}. Then reply with exactly ${marker}: followed by the full text the tool returned, and end your turn.`,
      );
      const refusal = await until(
        async () => (await h.host.readTranscript(stranger.id, { limit: 50 })).findLast((entry) => entry.role === "assistant" && entry.text.includes(marker)),
        "the other lead reports what the tool said",
        180_000,
      );
      assert.match(refusal.text, /You have no result/);
      assert.equal((await h.agentsOf(stranger.handle)).length, 0);
      assert.equal((await h.agentsOf(lead.handle)).length, 0, "the agent was not brought back for someone else");
    });
  }

  it("reports how often an agent had to be reminded to file its report", async () => {
    const counters = (await h.status()).counters;
    console.log(`[measure] handoff suite: report reminders ${counters.nudges}, results ${counters["ledger.results"]}`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });
});

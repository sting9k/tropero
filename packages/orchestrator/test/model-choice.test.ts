import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolDefinition } from "@tropero/core";
import { ROSTER, TOOLS, definition, quiesce, reply, rosterOf, until, world, type World } from "./world.ts";

/** Host có hai model cho provider `fake`: model của Lead, không có mức suy luận, và `deep` có ba mức. */
const HOST = { models: { fake: [{ id: "model", aliases: [], thinking: [] }, { id: "deep", aliases: ["deep-latest"], thinking: ["low", "medium", "high"] }] } };
const CHOICES = ["fake/deep", "fake/deep-latest", "fake/gone"];
const READS = { capabilities: ["read" as const] };

const delegateSchema = (tools: ToolDefinition[]) => (tools.find((tool) => tool.name === "delegate_agent")?.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties;
const specOf = (w: World, handle: string) => w.host.specOf((w.ledger.findSessionByHandle(handle) as World["lead"]).hostSessionId);
const agents = (w: World) => w.ledger.childrenOf(w.lead.id).length;
const task = (extra: Record<string, unknown>) => ({ agent_type: "scout", title: "Map the module", task: reply("MAPPED"), acceptance: ["The task is done."], ...extra });
/** Lời từ chối một lần giao: thông điệp và việc nên làm, như agent đọc. */
async function refusal(w: World, extra: Record<string, unknown>): Promise<string> {
  const result = await w.tool(w.lead, "delegate_agent", task(extra));
  assert.equal(result.isError, true, result.text);
  return result.text;
}

describe("choosing a model for one delegation", () => {
  it("is not offered, and is refused, until the user lists the models that may be chosen", async () => {
    const w = await world(HOST, TOOLS);
    assert.deepEqual(Object.keys(delegateSchema(w.orchestrator.toolsFor(w.lead.id))).filter((name) => name === "model" || name === "thinking"), []);

    assert.match(await refusal(w, { model: "fake/deep" }), /Choosing a model or a reasoning level per agent is turned off\..*Leave "model" and "thinking" out\./s);
    assert.match(await refusal(w, { thinking: "high" }), /Choosing a model or a reasoning level per agent is turned off\./);
    assert.equal(agents(w), 0);

    const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
    await w.report(scout, "Three parts.");
    await until(async () => (await w.deliveries("scout-1")) === 1, "the result to reach the lead");
    assert.doesNotMatch((await w.leadInbox()).map((entry) => entry.text).join("\n"), / model="/, "a result names its model only where models can differ");
    await quiesce(w);
  });

  it("runs the agent on the model and reasoning level asked for, and puts the model on its result", async () => {
    const w = await world(HOST, { ...TOOLS, modelChoices: CHOICES });
    const schema = delegateSchema(w.orchestrator.toolsFor(w.lead.id));
    assert.deepEqual(schema.model?.enum, CHOICES);
    assert.ok(schema.thinking);

    assert.match(await w.ok(w.lead, "delegate_agent", task({ model: "fake/deep-latest", thinking: "high" })), /^Accepted: scout-1 \(scout on fake\/deep-latest, reasoning high\) is now working on "Map the module"\./);
    assert.deepEqual([specOf(w, "scout-1")?.provider, specOf(w, "scout-1")?.thinking], ["fake/deep-latest", "high"]);
    // Không chọn gì: agent chạy trên model của loại nó, ở đây là model của Lead.
    assert.match(await w.ok(w.lead, "delegate_agent", task({ title: "Map the tests" })), /^Accepted: scout-2 \(scout on fake\/model\) is now working/);
    assert.deepEqual([specOf(w, "scout-2")?.provider, specOf(w, "scout-2")?.thinking], ["fake/model", undefined]);

    for (const handle of ["scout-1", "scout-2"]) await w.report(w.ledger.findSessionByHandle(handle) as World["lead"], `Report of ${handle}.`);
    await until(async () => (await w.deliveries("scout-1")) === 1 && (await w.deliveries("scout-2")) === 1, "both results to reach the lead");
    const inbox = (await w.leadInbox()).map((entry) => entry.text).join("\n");
    assert.match(inbox, /<agent-result agent="scout-1" type="scout" model="fake\/deep-latest" task="Map the module" /);
    assert.match(inbox, /<agent-result agent="scout-2" type="scout" model="fake\/model" task="Map the tests" /);
    await quiesce(w);
  });

  it("refuses, before anything is started, a model outside the list, one the host does not have, and a reasoning level the model does not have", async () => {
    const w = await world(HOST, { ...TOOLS, modelChoices: CHOICES });

    assert.match(await refusal(w, { model: "fake/huge" }), /"fake\/huge" is not a model you may choose\..*Use one of: fake\/deep, fake\/deep-latest, fake\/gone; or leave "model" out\./s);
    assert.match(await refusal(w, { model: "fake/gone" }), /The agent host has no model "fake\/gone"\..*Use another model, or leave "model" out\./s);
    assert.match(await refusal(w, { model: "fake/deep", thinking: "ultra" }), /Model fake\/deep has no reasoning level "ultra" \(it has: low, medium, high\)\..*Use one of those, or leave "thinking" out\./s);
    assert.match(await refusal(w, { thinking: "high" }), /Model fake\/model has no reasoning level "high" \(it has none to choose from\)\./);
    assert.equal(agents(w), 0);
    assert.deepEqual(await w.orchestrator.unusableModelChoices(), [{ model: "fake/gone", reason: "the agent host does not list it" }]);
    await quiesce(w);
  });

  it("drops a reasoning level an agent type asks for but its model does not have, and says so, or refuses when told to be strict", async () => {
    const roster = rosterOf(...ROSTER.definitions.values(), definition("thinker", { ...READS, model: "deep", thinking: "ultra" }), definition("ponderer", { ...READS, model: "deep", thinking: "medium" }));
    const thinker = { agent_type: "thinker", title: "Think it over", task: reply("THOUGHT"), acceptance: ["The task is done."] };

    const w = await world(HOST, { ...TOOLS, rosterFor: () => roster });
    assert.match(
      await w.ok(w.lead, "delegate_agent", thinker),
      /^Accepted: thinker-1 \(thinker on fake\/deep\) .*\nNote: the "thinking" setting of this agent type is not enforced for this agent \(model fake\/deep has no reasoning level "ultra"; it has: low, medium, high\)\./s,
    );
    assert.equal(specOf(w, "thinker-1")?.thinking, undefined);
    await w.ok(w.lead, "delegate_agent", { ...thinker, agent_type: "ponderer" });
    assert.equal(specOf(w, "ponderer-1")?.thinking, "medium");

    const strict = await world(HOST, { ...TOOLS, rosterFor: () => roster, onUnsupported: "fail" });
    const refused = await strict.tool(strict.lead, "delegate_agent", thinker);
    assert.equal(refused.isError, true);
    assert.match(refused.text, /Model fake\/deep has no reasoning level "ultra" \(it has: low, medium, high\)\..*Use another agent type for now, and tell the user that the "thinker" agent type asks for a reasoning level its model does not have\./s);
    assert.equal(agents(strict), 0);
  });
});

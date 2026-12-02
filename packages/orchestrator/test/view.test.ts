import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import { DONE, NO_INTENT, TOOLS, busy, definition, quiesce, reply, rosterOf, until, world } from "./world.ts";

const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));

describe("what the person outside the tree sees", () => {
  for (const usage of ["turn", "session"] as const) {
    it(`counts every turn toward its session and its tree, the lead's own included, on a provider that reports usage per ${usage}`, async () => {
      const w = await world({ capabilities: { usage } }, NO_INTENT);
      await w.say(`[[tokens:300]] ${reply("PLANNED")}`);
      const scout = await w.delegate("scout", "First", `[[tokens:4000]] ${reply("A")}`);
      await until(() => w.ledger.getSession(scout.id)?.closedAt !== null, "the first result is delivered");
      await w.ok(w.lead, "resume_agent", { ref: "result:scout-1#1", task: `[[tokens:200]] ${reply("B")}`, acceptance: [DONE] });
      await until(async () => (await w.deliveries("scout-1")) === 2, "the second result reaches the lead");
      await until(() => w.ledger.getSession(scout.id)?.closedAt !== null, "the agent is closed");
      await quiesce(w);

      const [tree] = w.orchestrator.trees({ root: "scout-1", closed: true });
      const rows = Object.fromEntries((tree?.nodes ?? []).map((node) => [node.handle, node]));
      assert.deepEqual(tree?.nodes.map((node) => [node.handle, node.depth, node.owner, node.state === "closed"]), [
        ["lead-1", 0, null, false],
        ["scout-1", 1, "lead-1", true],
      ]);
      assert.deepEqual([rows["scout-1"]?.turns, rows["scout-1"]?.tokens], [2, 4_200], "the agent's two tasks add up on its session");
      // Lượt của Lead: một lượt người nói, và các lượt đọc kết quả.
      assert.equal(rows["lead-1"]?.tokens, 300);
      assert.ok((rows["lead-1"]?.turns ?? 0) >= 2);
      assert.deepEqual(tree?.total, { turns: (rows["lead-1"]?.turns ?? 0) + 2, tokens: 4_500, cacheTokens: 0 }, "the tree is the sum of its sessions");
      assert.deepEqual(w.orchestrator.trees().map((open) => open.nodes.map((node) => node.handle)), [["lead-1"]], "a finished agent is left out unless asked for");
    });
  }

  it("shows a tree parent before child, each agent with its state, task, lane and open question, and never loses an agent whose owner is gone", async () => {
    const w = await world({}, { ...TOOLS, rosterFor: () => TREE });
    const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
    const scout = await w.delegate("scout", "Look", busy("Y", 5_000), {}, builder);
    await w.ok(scout, "await_owner", { question: "Which module?" });
    w.advance(3 * 60_000);

    const [tree] = w.orchestrator.trees();
    assert.equal(tree?.root, "lead-1");
    assert.deepEqual(
      tree?.nodes.map((node) => [node.handle, node.depth, node.owner, node.state, node.title, node.writes, node.question]),
      [
        ["lead-1", 0, null, "idle", null, null, null],
        ["builder-1", 1, "lead-1", "waiting", "Build", ["src"], null],
        ["scout-1", 2, "builder-1", "blocked", "Look", null, "Which module?"],
      ],
    );
    const ages = tree?.nodes.map((node) => node.ageMs) ?? [];
    assert.equal(ages[0], null);
    assert.ok((ages[1] ?? 0) >= 3 * 60_000 && (ages[2] ?? 0) >= 3 * 60_000);
    // Lead mang nhiều chữ mô tả tool hơn agent lá: con số này là thứ người dùng thấy trong `tropero stats`.
    const [leadTools, , leafTools] = tree?.nodes.map((node) => node.toolTokens ?? 0) ?? [];
    assert.ok((leadTools ?? 0) > (leafTools ?? 0) && (leafTools ?? 0) > 0);

    // Chủ của scout-1 đã đóng mà nó còn mở (quãng giữa lúc cha chết và lúc cây con bị dừng): nó vẫn phải hiện ra.
    w.crash();
    w.ledger.closeSession(builder.id);
    assert.deepEqual(w.orchestrator.trees()[0]?.nodes.map((node) => [node.handle, node.depth]), [
      ["lead-1", 0],
      ["scout-1", 1],
    ]);

    assert.throws(
      () => w.orchestrator.trees({ root: "nobody-9" }),
      (error) => isTroperoError(error) && error.message === 'No session is called "nobody-9".' && error.nextAction === 'Run "tropero status" to see the sessions.',
    );
  });
});

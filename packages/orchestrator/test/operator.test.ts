import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError, sleep } from "@tropero/core";
import { DONE, TOOLS, busy, definition, quiesce, reply, rosterOf, until, world, type World } from "./world.ts";

const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));
const tree = () => world({}, { ...TOOLS, rosterFor: () => TREE });

const inboxText = async (w: World) => (await w.leadInbox()).map((entry) => entry.text).join("\n\n");
const userMessages = (w: World, hostSessionId: Parameters<World["host"]["specOf"]>[0]) => /<user-messages ref="intent:\d+">\n([\s\S]*?)\n<\/user-messages>/.exec(w.host.specOf(hostSessionId)?.prompt ?? "")?.[1];

describe("the user acting from the command line", () => {
  it("stops an agent with everything it started, tells the owner which agents and where their work is kept, and leaves the owner able to continue it", async () => {
    const w = await tree();
    const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
    const scout = await w.delegate("scout", "Look", busy("Y", 5_000), {}, builder);

    const [done, ...rest] = await w.orchestrator.stopAsUser({ session: "builder-1", reason: "wrong branch" });
    assert.deepEqual(rest, []);
    assert.deepEqual([done?.agent, done?.owner, done?.report.stopped, done?.report.ref], ["builder-1", "lead-1", ["scout-1", "builder-1"], "result:builder-1#2"]);
    for (const agent of [builder, scout]) assert.equal((await w.host.getSession(agent.hostSessionId))?.archived ?? true, true, `${agent.handle} is gone from the host`);
    assert.deepEqual(
      w.ledger.resultsOf(builder.id).map((result) => [result.status, result.reason, result.detail]),
      [["canceled", "stopped", "Stopped by the user from the command line: wrong branch"]],
    );

    await until(async () => (await inboxText(w)).includes("<user-action"), "the lead is told");
    const told = await inboxText(w);
    assert.match(told, /^\[tropero\] 1 action taken by the user about your agents\. No other agents are working for you\.\n/);
    assert.ok(
      told.includes(
        '<user-action agent="builder-1" type="builder" task="Build">\nThe user stopped builder-1 from the command line, giving this reason: wrong branch\nStopped with it, because builder-1 had started them: scout-1.\n' +
          "What builder-1 had done is kept as result:builder-1#2; read it with read_evidence. No result message will arrive for it.\nContinue or replace builder-1 only if the user asks for that.\n</user-action>",
      ),
      told,
    );
    assert.match(told, /\nThe user took those actions from the command line, in your place\. Do not repeat or undo them: plan from the state each one reports\./);
    assert.equal(await w.deliveries("builder-1"), 0, "a stopped agent delivers no result message");

    // Dừng bởi người là một lần dừng sạch: chủ tiếp tục được agent đó nếu người bảo vậy.
    await w.ok(w.lead, "resume_agent", { ref: "result:builder-1#2", task: busy("Z", 5_000), acceptance: [DONE] });
    await quiesce(w);
  });

  it("stops every agent of a lead when the lead is named, keeps the lead, and says so when there is nothing to stop", async () => {
    const w = await tree();
    await w.delegate("scout", "One", busy("X", 5_000));
    await w.delegate("scout", "Two", busy("Y", 5_000));
    const done = await w.orchestrator.stopAsUser({ session: "lead-1" });
    assert.deepEqual(done.map((entry) => [entry.agent, entry.owner, entry.report.stopped]), [
      ["scout-1", "lead-1", ["scout-1"]],
      ["scout-2", "lead-1", ["scout-2"]],
    ]);
    assert.deepEqual(w.ledger.listOpenSessions().map((session) => session.handle), ["lead-1"]);
    await until(async () => ((await inboxText(w)).match(/<user-action /g) ?? []).length === 2, "the lead is told about both");

    await assert.rejects(w.orchestrator.stopAsUser({ session: "lead-1" }), (error) => isTroperoError(error) && error.message === "lead-1 has no agents at work." && error.nextAction === 'Run "tropero status" to see what is running.');
    await assert.rejects(w.orchestrator.stopAsUser({ session: "scout-1" }), (error) => isTroperoError(error) && error.message === "scout-1 has ended.");
    await quiesce(w);
  });

  it("calls a tool in a session's place through the tool's own checks, tells the session what was done, and the result arrives like any other", async () => {
    const w = await tree();
    const refused = await w.orchestrator.callAsUser({ session: "lead-1", tool: "delegate_agent", args: { agent_type: "scout", title: "Map it", task: "x" } });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /^"acceptance" is required: a list of at least one entry\./);

    const accepted = await w.orchestrator.callAsUser({ session: "lead-1", tool: "delegate_agent", args: { agent_type: "scout", title: "Map it", task: busy("X", 300), acceptance: [DONE] } });
    assert.match(accepted.text, /^Accepted: scout-1 \(scout on fake\/model\) is now working on "Map it"\./);
    const scout = w.ledger.findSessionByHandle("scout-1");
    assert.equal(w.ledger.ownerOf(scout?.id as never), w.lead.id, "the agent belongs to the session the user acted for");

    const listed = await w.orchestrator.callAsUser({ session: "lead-1", tool: "list_agents", args: {} });
    assert.match(listed.text, /^1 agent:\n- scout-1 \(scout\) "Map it": working/);

    await until(async () => (await inboxText(w)).includes("<user-action"), "the lead is told");
    const told = await inboxText(w);
    assert.match(
      told,
      /<user-action agent="scout-1" type="scout" task="Map it">\nCalled delegate_agent in your place\.\nagent_type: scout\ntitle: Map it\ntask: \[\[sleep:300\]\] Reply with exactly X and nothing else\.\nacceptance: \["The task is done\."\]\n\nWhat tropero answered:\nAccepted: scout-1 /,
    );
    assert.equal((told.match(/<user-action /g) ?? []).length, 1, "reading the list of agents is not reported");

    await w.report(scout as never, "MAPPED");
    await until(async () => (await w.deliveries("scout-1")) === 1, "the result reaches the lead");

    // Tool của agent là lời của chính agent; người không nói thay nó được.
    const builder = await w.delegate("builder", "Build", busy("Y", 5_000));
    await assert.rejects(
      w.orchestrator.callAsUser({ session: builder.handle as string, tool: "report_result", args: {} }),
      (error) => isTroperoError(error) && error.message === '"report_result" is not a tool that can be called for builder-1.' && /^Use one of: delegate_agent, list_agents, .*, read_evidence\.$/.test(error.nextAction ?? ""),
    );
    await assert.rejects(w.orchestrator.callAsUser({ session: "nobody-9", tool: "list_agents", args: {} }), (error) => isTroperoError(error) && error.message === 'No session is called "nobody-9".');
    await quiesce(w);
  });

  it("adds what the user typed at the command line to the words that later agents receive, in order, without repeating the chat", async () => {
    const w = await tree();
    await w.say("Keep the public API stable.");
    const task = busy("X", 5_000);
    await w.orchestrator.callAsUser({ session: "lead-1", tool: "delegate_agent", args: { agent_type: "scout", title: "First", task, acceptance: [DONE] } });
    const first = w.ledger.findSessionByHandle("scout-1");
    assert.equal(userMessages(w, first?.hostSessionId as never), "Keep the public API stable.", "its own task is not repeated above it as the user's words");

    await w.ok(first as never, "await_owner", { question: "Tabs or spaces?" });
    await w.orchestrator.answerAsUser({ agent: "scout-1", answer: "Use spaces." });
    await w.say("Also update the changelog.");
    const second = await w.delegate("scout", "Second", busy("Y", 5_000));
    assert.equal(
      userMessages(w, second.hostSessionId),
      [
        "[message 1 of 4]\nKeep the public API stable.",
        `[message 2 of 4, typed at the command line as a task for scout-1]\n${task}`,
        "[message 3 of 4, typed at the command line as an answer to a question from scout-1]\nUse spaces.",
        "[message 4 of 4]\nAlso update the changelog.",
      ].join("\n\n"),
    );
    await quiesce(w);
  });
});

describe("the mode a lead is opened in", () => {
  it("in orchestrate mode leaves the lead tools to read, search and load skills only, tells it so, and still lets it delegate", async () => {
    const w = await world();
    const lead = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp", mode: "orchestrate" });

    // Thứ thực thi là bộ tool của phiên, không phải lời dặn.
    const spec = w.host.specOf(lead.hostSessionId);
    assert.deepEqual(spec?.capabilities, ["read", "search", "skills"]);
    assert.match(spec?.systemPrompt ?? "", /\n- You coordinate and do not carry out the work: this session can read and search, but has no tools to change files or run commands\. Every edit, every command and every test run goes to an agent; put small related steps into one task rather than one agent each\./);
    assert.doesNotMatch(spec?.systemPrompt ?? "", /Do small things yourself/);

    const flexible = w.host.specOf(w.lead.hostSessionId);
    assert.equal(flexible?.capabilities, undefined, "a lead opened without a mode keeps every tool group");
    assert.match(flexible?.systemPrompt ?? "", /\n- Do small things yourself: /);
    assert.doesNotMatch(flexible?.systemPrompt ?? "", /You coordinate and do not carry out the work/);
    assert.deepEqual(w.orchestrator.trees().map((tree) => [tree.root, tree.mode]), [["lead-1", "flexible"], ["lead-2", "orchestrate"]]);

    await w.delegate("scout", "Look", reply("OK"), {}, lead);
    await quiesce(w);
  });

  it("refuses orchestrate mode where the provider's own tools cannot be limited, and a mode that does not exist, and opens nothing", async () => {
    const w = await world({ capabilities: { restrictCapabilities: false } });
    await assert.rejects(w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp", mode: "orchestrate" }), (error: unknown) => {
      assert.ok(isTroperoError(error));
      assert.equal(error.category, "host_unsupported");
      assert.equal(error.message, 'A Lead in "orchestrate" mode must be unable to change files or run commands, and the built-in tools of fake/model cannot be limited on this host.');
      assert.equal(error.nextAction, 'Open it in "flexible" mode, or on a provider whose tools can be limited, such as Claude Code.');
      return true;
    });
    await assert.rejects(w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp", mode: "solo" as never }), (error: unknown) => {
      assert.ok(isTroperoError(error));
      assert.equal(error.category, "invalid_request");
      assert.equal(error.message, 'Unknown Lead mode "solo".');
      assert.equal(error.nextAction, "Use one of: flexible, orchestrate.");
      return true;
    });
    assert.deepEqual(w.ledger.listOpenSessions().map((session) => session.handle), ["lead-1"]);
    assert.equal((await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" })).handle, "lead-2", "a refused lead uses up no name");
  });
});

describe("the user acting from the command line while other things happen", () => {
  it("keeps what the user typed when the lead's words are being read at the same moment", async () => {
    const w = await world({}, TOOLS);
    await w.say("Please build the importer.");
    const scout = await w.delegate("scout", "Map A", busy("A", 5_000));
    // Một lần đọc lời của người đang chờ transcript của Lead đúng lúc người gõ lệnh.
    const read = w.host.readTranscript.bind(w.host);
    let slowed = false;
    w.host.readTranscript = async (id, options) => {
      if (id === w.lead.hostSessionId && !slowed) {
        slowed = true;
        await sleep(300);
      }
      return read(id, options);
    };
    const reading = w.orchestrator.intentOf("lead-1");
    await sleep(20);
    const steered = await w.orchestrator.callAsUser({ session: "lead-1", tool: "steer_agent", args: { agent: scout.handle, message: "Skip the legacy tables." } });
    assert.equal(steered.isError ?? false, false, steered.text);
    await reading;
    w.host.readTranscript = read;

    assert.match((await w.orchestrator.intentOf("lead-1"))?.text ?? "", /Please build the importer\.[\s\S]*Skip the legacy tables\./);
    await quiesce(w);
  });

  it("stops the rest of a lead's agents when one of them finishes on its own in the meantime", async () => {
    const w = await world({}, TOOLS);
    const slow = await w.delegate("scout", "Map A", busy("A", 5_000));
    const quick = await w.delegate("scout", "Map B", busy("B", 150));
    // scout-2 báo cáo xong đúng lúc scout-1 đang được dừng trên host: kết quả của nó được ghi ngay sau lượt dừng đó, trước lượt dừng chính nó.
    const terminate = w.host.terminate.bind(w.host);
    let once = false;
    w.host.terminate = async (id) => {
      if (id === slow.hostSessionId && !once) {
        once = true;
        await w.report(quick, "B is mapped.");
        await sleep(200);
      }
      return terminate(id);
    };

    const done = await w.orchestrator.stopAsUser({ session: "lead-1" });
    assert.deepEqual(done.map((entry) => [entry.agent, entry.report.stopped]), [["scout-1", ["scout-1"]]]);
    await until(async () => (await w.deliveries("scout-2")) === 1, "the result of the agent that finished to reach the lead");
    assert.deepEqual(w.ledger.resultsOf(quick.id).map((result) => result.status), ["completed"]);
    await quiesce(w);
  });
});

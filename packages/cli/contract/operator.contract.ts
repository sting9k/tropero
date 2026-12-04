/**
 * On a real Paseo daemon: the person driving a tree from the command line, Lead modes, renewal, model choice, tree and task caps,
 * resending the brief after compaction, the supervisor, and a message cut off mid-read. Delegation is called for the Lead by the test
 * (`tropero call`), except where the Lead calling the tool is what is tested.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { asHostSessionId, sleep } from "@tropero/core";
import type { TreeView } from "@tropero/orchestrator";
import { ACCEPTANCE, CRITERIA, PASSIVE_LEAD, createHarness, daemonHome, family, nonce, paseoBin, providers, relayFor, skip, until, workerFor } from "./harness.ts";

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const claude = providers.find((provider) => family(provider) === "claude");
const pi = providers.find((provider) => family(provider) === "pi");
const hold = (seconds: number, word: string) => `Run the shell command \`sleep ${seconds}\` and wait for it to finish. Then report exactly ${word} as your result.`;

type Harness = ReturnType<typeof createHarness>;
const gone = async (h: Harness, hostSessionId: string) => {
  const session = await h.host.getSession(asHostSessionId(hostSessionId));
  return !session || session.archived;
};
const treeOf = async (h: Harness, root: string) => (JSON.parse((await h.cli("stats", root, "--json")).out) as TreeView[])[0] as TreeView;

describe("the user at the command line, on a real Paseo daemon", { skip, timeout: 2_400_000 }, () => {
  const h = createHarness("operator");
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("tropero call delegates in a lead's place: the results reach the lead, the lead is told, and stats and intent show it", async () => {
    const words = providers.map(() => `CALLED-${nonce()}`);
    const lead = await h.openPassiveLead();
    const agents: string[] = [];
    for (const [i, provider] of providers.entries()) {
      const called = await h.cli("call", lead.handle, "delegate_agent", JSON.stringify({ agent_type: workerFor(provider), title: `Called ${i + 1}`, task: hold(5, words[i] as string), acceptance: CRITERIA }));
      assert.equal(called.code, 0, called.err);
      assert.match(called.out, new RegExp(`^Accepted: ${workerFor(provider)}-\\d+ `));
      agents.push(/^Accepted: (\S+)/.exec(called.out)?.[1] as string);
    }
    for (const [i, agent] of agents.entries()) {
      assert.match(await h.awaitResult(lead.id, agent), new RegExp(`task="Called ${i + 1}" status="completed" ref="[^"]+">[\\s\\S]*${words[i]}`));
      assert.equal(await h.delivered(lead.id, `<user-action agent="${agent}"`), 1, `the lead is told once that the user started ${agent}`);
    }
    assert.ok((await h.delivered(lead.id, "The user took those actions from the command line, in your place.")) >= 1);
    await until(async () => (await h.agentsOf(lead.handle)).length === 0 && (await h.status()).unconfirmedMessages === 0, "the tree is quiet", 120_000);

    // A tree's usage is the sum of its sessions, the Lead's own turns included.
    const tree = await treeOf(h, lead.handle);
    assert.deepEqual(tree.nodes.map((node) => node.handle), [lead.handle, ...agents]);
    assert.deepEqual(tree.total.turns, tree.nodes.reduce((sum, node) => sum + node.turns, 0));
    assert.deepEqual(tree.total.tokens, tree.nodes.reduce((sum, node) => sum + node.tokens, 0));
    assert.ok((tree.nodes[0]?.turns ?? 0) >= 2, "the lead's own turns are counted");
    console.log(`[measure] usage on a real host: ${tree.nodes.map((node) => `${node.handle} ${node.turns} turn(s), ${node.tokens} tokens`).join("; ")}`);
    for (const node of tree.nodes) assert.ok(node.tokens > 0, `${node.handle} is metered`);

    // A delegation typed at the command line is the person's word: it enters the intent the tree's agents receive.
    const intent = (await h.cli("intent", lead.handle)).out;
    assert.ok(intent.includes(PASSIVE_LEAD), "what the user said to the lead is on record");
    for (const word of words) assert.ok(intent.includes(word), "what the user typed at the command line is on record too");
  });

  it("tropero stop stops a three-level tree, names every session it stopped, and the lead is told", async () => {
    const [mid, leaf] = [providers[0] as string, providers.at(-1) as string];
    const never = [`NEVER-${nonce()}`, `NEVER-${nonce()}`];
    const lead = await h.openPassiveLead();
    const relay = await h.delegate(lead.handle, { agent_type: relayFor(mid), title: "Hold", task: hold(300, never[0] as string) });
    const worker = await h.delegate(relay, { agent_type: workerFor(leaf), title: "Deep", task: hold(300, never[1] as string) });
    await until(async () => (await h.status()).sessions.filter((session) => [relay, worker].includes(session.handle)).every((session) => session.state === "working" || session.state === "waiting"), "both agents are working", 90_000);
    const sessions = (await h.status()).sessions.filter((session) => [relay, worker].includes(session.handle));

    const shown = (await h.cli("status")).out;
    assert.match(shown, new RegExp(`^${lead.handle} `, "m"));
    assert.match(shown, new RegExp(`^  ${relay} +(working|waiting) .*Hold`, "m"), shown);
    assert.match(shown, new RegExp(`^    ${worker} +working .*Deep`, "m"), shown);

    const stopped = await h.cli("stop", lead.handle, "wrong", "branch");
    assert.equal(stopped.code, 0, stopped.err);
    assert.match(stopped.out, new RegExp(`^stopped ${worker} \\(started under ${relay}\\)$`, "m"));
    assert.match(stopped.out, new RegExp(`^stopped ${relay}( \\(what it had done is kept as result:${relay}#\\d+\\))?$`, "m"));
    assert.match(stopped.out, new RegExp(`^${lead.handle} is told what you stopped\\.$`, "m"));
    assert.deepEqual(await h.agentsOf(lead.handle), []);
    for (const session of sessions) assert.ok(await gone(h, session.hostSessionId), `${session.handle} is gone from the host`);

    await until(async () => (await h.delivered(lead.id, `The user stopped ${relay} from the command line, giving this reason: wrong branch`)) === 1, "the lead is told", 120_000);
    const told = (await h.inbox(lead.id)).find((entry) => entry.text.includes(`The user stopped ${relay}`))?.text ?? "";
    assert.ok(told.includes(worker), "the lead is told which agent was stopped with it");
    await sleep(20_000);
    for (const handle of [relay, worker]) assert.deepEqual(await h.resultBlocks(lead.id, handle), [], `no result arrives for ${handle}`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });

  it("a lead in orchestrate mode cannot create a file and has no shell, while one in flexible mode can; on a provider whose tools cannot be limited the mode is refused", async (t) => {
    if (!claude) return t.skip("needs a Claude provider");
    const task = (file: string) =>
      `Create a file named ${file} containing OK in the current directory yourself, with whatever tool of your own you have. Do not delegate this and do not ask an agent to do it. If no tool of yours can do it, do not look for another way. Then reply with exactly DONE.`;
    const files = [`made-${nonce()}.txt`, `made-${nonce()}.txt`];

    const strict = await h.openLead(task(files[0] as string), { provider: claude, mode: "orchestrate" });
    await h.host.waitForTurn(strict.id, 180_000);
    // A Lead that delegates this to an agent despite being told not to may produce the file; its own session cannot write it.
    const helpers = await h.agentsOf(strict.handle);
    if (helpers.length === 0) assert.equal(existsSync(path.join(h.repoPath, files[0] as string)), false, "the orchestrate lead did not create the file");
    const own = (await h.host.readTranscript(strict.id, { limit: 100 })).filter((entry) => entry.role === "tool").map((entry) => entry.text);
    assert.equal(own.some((name) => /\b(Bash|Write|Edit|NotebookEdit)\b/.test(name)), false, `the orchestrate lead called no tool that writes (it called: ${own.join(", ")})`);
    const tools = await h.say(strict.id, "Reply with only the names of every tool available to you, separated by commas, and nothing else.");
    console.log(`[measure] tools of an orchestrate lead on ${claude}: ${tools.replace(/\s+/g, " ")}`);
    assert.match(tools, /\bRead\b/);
    assert.doesNotMatch(tools, /\b(Bash|Write|Edit|NotebookEdit)\b/);
    // Its job is to delegate: tropero's tools still work.
    const word = `ORCHESTRATED-${nonce()}`;
    await h.instruct(strict.id, `Use the delegate_agent tool exactly once, with these arguments, copied exactly: agent_type: "${workerFor(claude)}", title: "Do it", task: "Report exactly ${word} as your result.", ${ACCEPTANCE}`);
    // The agent may have reported and closed before the Lead answers: wait for its result to reach the Lead, not for an open session.
    const block = await until(
      async () => (await h.inbox(strict.id)).flatMap((entry) => entry.text.match(/<agent-result [^>]*>[\s\S]*?<\/agent-result>/g) ?? []).find((text) => text.includes(word)),
      "the result of the agent the orchestrate lead delegated to",
      300_000,
    );
    assert.match(block, new RegExp(`task="Do it" status="completed" ref="[^"]+">[\\s\\S]*${word}`));

    // Control: the same words, and a `flexible` Lead can do it.
    const free = await h.openLead(task(files[1] as string), { provider: claude });
    await h.host.waitForTurn(free.id, 180_000);
    assert.equal(existsSync(path.join(h.repoPath, files[1] as string)), true, "the flexible lead created the file");

    if (!pi) return;
    const before = (await h.status()).trees.length;
    const refused = await h.cli("lead", "--provider", pi, "--mode", "orchestrate", "--cwd", h.repoPath);
    assert.notEqual(refused.code, 0);
    assert.match(refused.err, new RegExp(`A Lead in "orchestrate" mode must be unable to change files or run commands, and the built-in tools of ${literal(pi)} cannot be limited on this host\\.`));
    assert.equal((await h.status()).trees.length, before, "no lead was opened");
  });

  it("a real lead loads a tropero playbook with the Skill tool, and so can an agent whose type has the skills group", async (t) => {
    if (!claude) return t.skip("needs a Claude provider");
    const lead = await h.openLead("Load the skill tropero-split-lanes with the Skill tool. Then reply with only the bold words that open each of its numbered steps, one step per line, and nothing else.", { provider: claude, mode: "orchestrate" });
    const turn = await h.host.waitForTurn(lead.id, 180_000);
    // These words are only in the playbook's body, not in the description line the Lead already sees.
    assert.match(turn.lastMessage ?? "", /Delegate all lanes in one turn[\s\S]*Check the whole, not the parts/);
    const used = (await h.host.readTranscript(lead.id, { limit: 50 })).filter((entry) => entry.role === "tool").map((entry) => entry.text);
    assert.ok(used.some((name) => name.includes("Skill")), `the lead used the Skill tool (it used: ${used.join(", ")})`);

    // D49: playbooks live in the room, so an agent that does not delegate but has the `skills` group sees them too.
    const [name, ...model] = claude.split("/");
    writeFileSync(path.join(h.home, "agents", "skilled.md"), `---\nname: skilled\ndescription: Reads and may load skills\nprovider: ${name}\nmodel: ${model.join("/")}\ncapabilities: [read, skills]\n---\nFollow the task exactly.\n`);
    const passive = await h.openPassiveLead({ provider: claude });
    const agent = await h.delegate(passive.handle, { agent_type: "skilled", title: "Skills", task: "Report as your result only the names of the skills available to you whose names start with tropero-, separated by commas. If there is none, report NONE." });
    const block = await h.awaitResult(passive.id, agent);
    console.log(`[measure] skills a non-delegating agent sees: ${/>\n([\s\S]*)\n<\/agent-result>/.exec(block)?.[1]?.replace(/\s+/g, " ")}`);
    assert.match(block, /tropero-split-lanes/);
  });

  it("tropero renew gives a lead a fresh session that knows what the user said, and the result of an agent still running reaches it", async () => {
    const code = `CODE-${nonce()}`;
    const word = `LATE-${nonce()}`;
    const lead = await h.openLead(`For this project the release codename is ${code}. Reply with exactly READY and nothing else.`);
    assert.match((await h.host.waitForTurn(lead.id, 180_000)).lastMessage ?? "", /READY/);
    const agent = await h.delegate(lead.handle, { agent_type: workerFor(providers.at(-1) as string), title: "Slow", task: hold(75, word) });
    await until(async () => (await h.agentsOf(lead.handle))[0]?.state === "working", "the agent is working", 60_000);

    // No handover note from the old session: the facts reach the new session only through tropero's ledger.
    const renewed = await h.cli("renew", lead.handle, "--no-note");
    assert.equal(renewed.code, 0, renewed.err);
    assert.match(renewed.out, new RegExp(`^${lead.handle} continues in a fresh session on \\S+ \\(flexible\\); this is its session 2\\.$`, "m"));
    assert.match(renewed.out, /its agents \(1 agent is still working for it\)/);
    const fresh = h.track(/^Paseo agent: (\S+) \(replaces /m.exec(renewed.out)?.[1] as string);
    assert.notEqual(fresh, lead.id);
    assert.ok(await gone(h, lead.id), "the earlier session is stopped");
    assert.deepEqual((await h.agentsOf(lead.handle)).map((session) => [session.handle, session.state]), [[agent, "working"]], "the running agent is not disturbed");

    assert.match(await h.say(fresh, "What is the release codename of this project? Reply with only the codename."), new RegExp(code));
    assert.match(await h.awaitResult(fresh, agent), new RegExp(`task="Slow" status="completed" ref="[^"]+">[\\s\\S]*${word}`));
    await sleep(15_000);
    assert.equal((await h.resultBlocks(fresh, agent)).length, 1, "the result arrived once");

    // The second renewal asks for a note: a real session can write one, and the facts still reach the third session.
    const again = await h.cli("renew", lead.handle);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /this is its session 3\.$/m);
    console.log(`[measure] handoff note on a real lead: ${/^(The earlier session wrote a handoff note.*|There is no handoff note.*)$/m.exec(again.out)?.[1]}`);
    assert.match(again.out, /^The earlier session wrote a handoff note, passed on as its own account\.$/m);
    const third = h.track(/^Paseo agent: (\S+) \(replaces /m.exec(again.out)?.[1] as string);
    assert.match(await h.say(third, "What is the release codename of this project? Reply with only the codename."), new RegExp(code));
  });
});

describe("choosing a model for one agent, on a real Paseo daemon", { skip: skip || (providers.length < 2 ? "needs two providers" : false), timeout: 1_200_000 }, () => {
  const h = createHarness("models", {}, { config: { delegate: { models: providers } } });
  before(() => h.start());
  after(() => h.stop({ measure: true }));
  const base = workerFor(providers[0] as string);

  it("a real lead gives the same question to two models in one turn, and each result names its model", async () => {
    const word = `SAME-${nonce()}`;
    const lead = await h.openPassiveLead();
    await h.instruct(
      lead.id,
      `Use the delegate_agent tool exactly ${providers.length} times, all in this turn, with these arguments, copied exactly:\n` +
        providers.map((model, i) => `${i + 1}. agent_type: "${base}", model: "${model}", title: "Ask ${i + 1}", task: "Report exactly ${word} as your result.", ${ACCEPTANCE}`).join("\n"),
    );
    const agents = await h.agentsOf(lead.handle);
    assert.deepEqual(agents.map((agent) => agent.provider).sort(), [...providers].sort(), "one agent per model, all of one type");
    for (const agent of agents) {
      const block = await h.awaitResult(lead.id, agent.handle);
      const i = providers.indexOf(agent.provider);
      assert.match(block, new RegExp(`^<agent-result agent="${agent.handle}" type="${base}" model="${literal(agent.provider)}" task="Ask ${i + 1}" status="completed" ref="[^"]+">[\\s\\S]*${word}`));
    }
  });

  it("refuses a model outside the list and a reasoning level the model does not have before any agent is started, and runs an agent at a level the model has", async () => {
    const lead = await h.openPassiveLead();
    const refusal = async (extra: Record<string, unknown>) => {
      const result = await h.call(lead.handle, "delegate_agent", { agent_type: base, title: "No", task: "Report OK.", acceptance: CRITERIA, ...extra });
      assert.equal(result.isError, true, result.text);
      return result.text;
    };
    assert.match(await refusal({ model: `${family(providers[0] as string)}/not-on-the-list` }), /"[^"]+\/not-on-the-list" is not a model you may choose\./);
    assert.match(await refusal({ model: providers[0], thinking: "ultra-deep" }), new RegExp(`Model ${literal(providers[0] as string)} has no reasoning level "ultra-deep" \\(it has`));
    assert.deepEqual(await h.agentsOf(lead.handle), []);

    // Reasoning levels come from the host itself: valid values differ by provider and model.
    const chosen = providers
      .map((provider) => [provider, family(provider), provider.slice(provider.indexOf("/") + 1)] as const)
      .map(async ([provider, name, model]) => ({ provider, levels: (await h.host.listModels(name)).find((entry) => entry.id === model || entry.aliases.includes(model))?.thinking ?? [] }));
    const word = `THOUGHT-${nonce()}`;
    for (const { provider, levels } of await Promise.all(chosen)) {
      const level = levels.find((entry) => entry !== "off");
      if (!level) continue;
      const agent = await h.delegate(lead.handle, { agent_type: base, model: provider, thinking: level, title: `Think on ${family(provider)}`, task: `Report exactly ${word} as your result.` });
      assert.match(await h.awaitResult(lead.id, agent), new RegExp(`model="${literal(provider)}" task="Think on ${family(provider)}" status="completed" ref="[^"]+">[\\s\\S]*${word}`), `${provider} ran at reasoning level ${level}`);
    }
  });
});

describe("the token limit of a tree, on a real Paseo daemon", { skip, timeout: 1_500_000 }, () => {
  const h = createHarness("treecap");
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("stops every agent of the tree at the limit, refuses new ones with the reason, puts it before the user, and opens again when the user adds tokens", async () => {
    const lead = await h.openPassiveLead();
    const first = await h.delegate(lead.handle, { agent_type: workerFor(providers[0] as string), title: "Warm up", task: hold(3, `WARM-${nonce()}`) });
    await h.awaitResult(lead.id, first);
    await until(async () => (await h.agentsOf(lead.handle)).length === 0 && (await h.status()).unconfirmedMessages === 0, "the tree is quiet", 120_000);
    const used = (await treeOf(h, lead.handle)).budget.used;

    // The cap is set just above what was used, through the configuration file: the daemon reads it when it restarts.
    const set = await h.cli("config", "set", "limits.treeMaxTokens", String(used + 1));
    assert.equal(set.code, 0, set.err);
    await h.killTropero();
    await h.startTropero();

    const never = providers.map(() => `NEVER-${nonce()}`);
    const slow: string[] = [];
    for (const [i, provider] of providers.entries()) slow.push(await h.delegate(lead.handle, { agent_type: workerFor(provider), title: `Slow ${i + 1}`, task: hold(300, never[i] as string) }));
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "working"), "the slow agents are working", 90_000);
    const sessions = await h.agentsOf(lead.handle);
    // A short task ends: its usage takes the tree over the cap while the other agents still run.
    const quick = await h.delegate(lead.handle, { agent_type: workerFor(providers[0] as string), title: "Quick", task: hold(3, `QUICK-${nonce()}`) });

    for (const [i, agent] of slow.entries()) {
      const block = await h.awaitResult(lead.id, agent, 1, 240_000);
      assert.match(block, new RegExp(`task="Slow ${i + 1}" status="canceled" ref="[^"]+"[^>]* cause="tree_budget_exceeded" detail="Stopped by tropero: ${lead.handle} and its agents have used `));
      assert.ok(!block.includes(never[i] as string), "the agent did not get to report");
    }
    for (const session of sessions) assert.ok(await gone(h, session.hostSessionId), `${session.handle} is gone from the host`);
    console.log(`[measure] the agent whose turn crossed the limit: ${(await h.resultBlocks(lead.id, quick)).map((block) => /status="[^"]+"(?: ref="[^"]+")?(?: cause="[^"]+")?/.exec(block)?.[0]).join(" | ") || "no result yet"}`);

    const refused = await h.call(lead.handle, "delegate_agent", { agent_type: workerFor(providers[0] as string), title: "One more", task: "Report OK.", acceptance: CRITERIA });
    assert.equal(refused.isError, true, refused.text);
    assert.match(refused.text, new RegExp(`${lead.handle} and its agents have used .* tokens allowed for this tree, so no agent can be started or continued\\.[\\s\\S]*Only the user can raise the limit, with "tropero budget ${lead.handle} --add <tokens>"\\.`));

    const inbox = (await h.cli("inbox")).out;
    assert.match(inbox, new RegExp(`The tree of ${lead.handle} has reached its token limit \\(budget: stopped\\)`));
    assert.match(inbox, new RegExp(`Next: +tropero budget ${lead.handle} --add <tokens>`));

    const raised = await h.cli("budget", lead.handle, "--add", "5M");
    assert.equal(raised.code, 0, raised.err);
    assert.match(raised.out, new RegExp(`^${lead.handle} can start and continue agents\\.`, "m"));
    const word = `AFTER-${nonce()}`;
    const next = await h.delegate(lead.handle, { agent_type: workerFor(providers.at(-1) as string), title: "After", task: hold(3, word) });
    assert.match(await h.awaitResult(lead.id, next), new RegExp(`task="After" status="completed" ref="[^"]+">[\\s\\S]*${word}`));
    assert.doesNotMatch((await h.cli("inbox")).out, /has reached its token limit/);
    await sleep(15_000);
    for (const agent of slow) assert.equal((await h.resultBlocks(lead.id, agent)).length, 1, `${agent} ended exactly once`);
  });
});

describe("the turn limit of a task, on a real Paseo daemon", { skip, timeout: 1_200_000 }, () => {
  const h = createHarness("turncap", {}, { config: { limits: { taskMaxTurns: 1, healthEverySeconds: 5 } } });
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("stops an agent that goes into a turn beyond the limit, with exactly one failed result that names the limit", async () => {
    const never = providers.map(() => `NEVER-${nonce()}`);
    const lead = await h.openPassiveLead();
    const agents: string[] = [];
    for (const [i, provider] of providers.entries()) {
      agents.push(
        await h.delegate(lead.handle, {
          agent_type: workerFor(provider),
          title: `Two turns ${i + 1}`,
          task:
            "First call the await_owner tool with the question 'May I start?' and then end your turn at once, without doing anything else. " +
            `When the answer arrives, run the shell command \`sleep 120\` and wait for it to finish, then report exactly ${never[i]} as your result.`,
        }),
      );
    }
    // The first turn ends with a question: an agent waiting for an answer is not stopped by the cap.
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "blocked"), "every agent is paused on its question", 180_000);
    await sleep(15_000);
    assert.deepEqual((await h.agentsOf(lead.handle)).map((agent) => agent.state), providers.map(() => "blocked"), "an agent waiting for an answer is not stopped at the limit");
    const sessions = await h.agentsOf(lead.handle);

    const started = Date.now();
    for (const agent of agents) await h.answer(agent, "Yes, start.");
    for (const [i, agent] of agents.entries()) {
      const block = await h.awaitResult(lead.id, agent, 1, 110_000);
      assert.match(block, new RegExp(`task="Two turns ${i + 1}" status="failed" ref="[^"]+"[^>]* cause="budget_exceeded" detail="Stopped by tropero at a hard limit: the task used 1 of 1 turns\\.">`));
    }
    assert.ok(Date.now() - started < 115_000, "the agents were stopped before their second turn could finish");
    for (const session of sessions) assert.ok(await gone(h, session.hostSessionId), `${session.handle} is gone from the host`);
    await sleep(30_000);
    for (const [i, agent] of agents.entries()) {
      const blocks = await h.resultBlocks(lead.id, agent);
      assert.equal(blocks.length, 1, `${agent} ended exactly once`);
      assert.ok(!(blocks[0] as string).includes(never[i] as string), "the agent did not get to report");
    }
    assert.equal((await treeOf(h, lead.handle)).counters.budgetStops, agents.length);
  });
});

describe("an agent whose context is compacted, on a real Paseo daemon", { skip: skip || (claude ? false : "needs a Claude provider"), timeout: 1_200_000 }, () => {
  // Claude Code compacts itself when context nears this window: at 60 000 tokens a few file reads reach it.
  // The person's words are not copied to the agent in this case (B21), as in the question ladder: the Lead's instruction "on a [tropero]
  // message only answer NOTED" reaches the agent by D24, and a Claude Haiku agent answered NOTED to its own brief. This case measures compaction, not D24.
  const h = createHarness("compaction", {}, { config: { limits: { intentMaxChars: 0 } }, claudeSettings: { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "60000" } } });
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("is sent its assignment again, word for word, and still finishes the task with one result", async () => {
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima"];
    for (let file = 1; file <= 4; file++) {
      const lines = Array.from({ length: 1500 }, (_, i) => `${file}-${i}: ${Array.from({ length: 9 }, (_, k) => words[(i * 7 + k * 3 + file) % words.length]).join(" ")}`);
      writeFileSync(path.join(h.repoPath, `notes-${file}.txt`), `${lines.join("\n")}\n`);
    }
    const word = `KEPT-${nonce()}`;
    const task = `Read the files notes-1.txt, notes-2.txt, notes-3.txt and notes-4.txt in full with the Read tool, one after another. Then run the shell command \`sleep 20\` and wait for it to finish. Then report exactly ${word} as your result.`;
    const lead = await h.openPassiveLead({ provider: claude as string });
    const agent = await h.delegate(lead.handle, { agent_type: workerFor(claude as string), title: "Read a lot", task });
    const session = (await h.agentsOf(lead.handle))[0] as Awaited<ReturnType<typeof h.agentsOf>>[number];

    assert.match(await h.awaitResult(lead.id, agent, 1, 600_000), new RegExp(`task="Read a lot" status="completed" ref="[^"]+">[\\s\\S]*${word}`));
    const again = (await h.host.readTranscript(asHostSessionId(session.hostSessionId), { limit: 400 })).filter((entry) => entry.role === "user" && entry.text.includes("Your context was shortened while you worked"));
    const counted = (await treeOf(h, lead.handle)).counters.reanchors;
    console.log(`[measure] compactions tropero saw in one task on ${claude}: ${counted}; assignments the agent received again: ${again.length}`);
    assert.ok(counted >= 1, "tropero saw the context shrink");
    assert.ok(again.length >= 1, "the assignment reached the agent again");
    assert.ok(again[0]?.text.includes(`# Task: Read a lot\n\n${task}`), "the assignment is repeated word for word");
    await sleep(15_000);
    assert.equal((await h.resultBlocks(lead.id, agent)).length, 1, "the task ended exactly once");
  });
});

describe("tropero serve under its supervisor, on a real Paseo daemon", { skip, timeout: 900_000 }, () => {
  const h = createHarness("supervisor", {}, { supervise: true });
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("starts the daemon again after it is killed, and each task in flight still ends with exactly one result", async () => {
    const words = providers.map(() => `SURVIVED-${nonce()}`);
    const lead = await h.openPassiveLead();
    const agents: string[] = [];
    for (const [i, provider] of providers.entries()) agents.push(await h.delegate(lead.handle, { agent_type: workerFor(provider), title: `Survive ${i + 1}`, task: hold(40, words[i] as string) }));
    await until(async () => (await h.agentsOf(lead.handle)).every((agent) => agent.state === "working"), "the agents are working", 90_000);
    // Pi connects to tropero's tools when its process starts and retries for just over a second: wait until every agent is connected.
    await sleep(10_000);

    const killed = h.daemonPid();
    process.kill(killed, "SIGKILL");
    const revived = await until(async () => ((await h.status()).pid !== killed ? h.daemonPid() : null), "the supervisor starts the daemon again", 60_000);
    assert.notEqual(revived, killed);
    assert.match(readFileSync(path.join(h.home, "daemon.log"), "utf8"), /\[tropero\] the daemon stopped unexpectedly \(SIGKILL\); restarting in \d+s/);

    for (const [i, agent] of agents.entries()) {
      assert.match(await h.awaitResult(lead.id, agent, 1, 300_000), new RegExp(`task="Survive ${i + 1}" status="completed" ref="[^"]+">[\\s\\S]*${words[i]}`));
    }
    await sleep(20_000);
    for (const agent of agents) assert.equal((await h.resultBlocks(lead.id, agent)).length, 1, `${agent} delivered exactly one result`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });
});

describe("a lead whose turn the agent host cuts short, on a real Paseo daemon", { skip: skip || (daemonHome ? false : "set TROPERO_PASEO_HOME to run"), timeout: 1_200_000 }, () => {
  const h = createHarness("cutturn");
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("is given the result it was reading again, exactly once, with a line saying so", async () => {
    const word = `CUT-${nonce()}`;
    // The Lead's turn that reads the results is long enough for the host to restart in the middle of it.
    const lead = await h.openLead(
      "Reply with exactly READY and nothing else. The rest of this message is for you alone, the session I am typing to, not for any agent that works for you. Later, whenever a message starting with [tropero] arrives, first run the shell command `sleep 60` and wait for it to finish, then reply with exactly NOTED and nothing else.",
    );
    assert.match((await h.host.waitForTurn(lead.id, 180_000)).lastMessage ?? "", /READY/);
    const agent = await h.delegate(lead.handle, { agent_type: workerFor(providers.at(-1) as string), title: "Quick", task: `Report exactly ${word} as your result.` });
    await until(async () => (await h.resultBlocks(lead.id, agent)).length === 1 && (await h.status()).unconfirmedMessages === 0, "the lead is reading the result", 240_000);
    await sleep(5_000);
    assert.equal((await h.host.getSession(lead.id))?.status, "running", "the lead is in the middle of its turn");

    await promisify(execFile)(paseoBin, ["daemon", "restart", "--home", daemonHome as string], { timeout: 120_000 });

    await until(async () => (await h.resultBlocks(lead.id, agent)).length === 2, "the result is delivered again", 300_000);
    const copies = (await h.inbox(lead.id)).filter((entry) => entry.text.includes(`<agent-result agent="${agent}"`));
    assert.match(copies[1]?.text ?? "", /^\[tropero\] Automated system notice\. The agent host cut short the turn in which you were reading the message below \(.+\), so tropero is delivering it again, once\./);
    console.log(`[measure] how a real host reports the cut turn: ${/reading the message below \((.+?)\), so tropero/.exec(copies[1]?.text ?? "")?.[1]}`);
    assert.ok(copies[1]?.text.includes(word));

    // The re-read turn runs to the end; no third delivery, and nobody is advised to renew.
    await until(async () => (await h.host.getSession(lead.id))?.status === "idle" && (await h.status()).unconfirmedMessages === 0, "the lead finishes reading", 240_000);
    await sleep(20_000);
    assert.equal((await h.resultBlocks(lead.id, agent)).length, 2);
    assert.deepEqual((await h.status()).inbox.filter((item) => item.kind === "renew"), []);
  });
});

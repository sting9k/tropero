/**
 * On a real Paseo daemon with tropero as its own process. Same environment variables as `packages/host-paseo/contract/paseo.contract.ts`.
 * The first provider of `TROPERO_PASEO_PROVIDERS` is the Lead; each provider has a `worker-<name>` definition.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { asHostSessionId, sleep } from "@tropero/core";
import { createHarness, daemonHome, delegateInstruction, family, nonce, paseoBin, providers, skip, until, workerFor } from "./harness.ts";

describe("delegation on a real Paseo daemon", { skip, timeout: 900_000 }, () => {
  const h = createHarness("delegation");
  const { status, inbox, delivered, startTropero, killTropero } = h;
  const openLead = async (prompt: string) => (await h.openLead(prompt)).id;
  let host: typeof h.host;

  const echoTask = (seconds: number, word: string) =>
    `Run the shell command \`sleep ${seconds}\` and wait for it to finish. Then report exactly ${word} as your result.`;

  before(async () => {
    await h.start();
    host = h.host;
  });
  after(() => h.stop());

  it("a lead fans work out across providers, stays responsive, and receives every result once", async () => {
    const words = providers.map((provider) => `${family(provider).toUpperCase()}-${nonce()}`);
    const extra = `EXTRA-${nonce()}`;
    const tasks = [
      ...providers.map((provider, i) => ({ agent: workerFor(provider), title: `Echo ${i + 1}`, task: echoTask(25, words[i] as string) })),
      // The third agent also checks that it has no delegation tool.
      {
        agent: workerFor(providers[0] as string),
        title: "Echo extra",
        task: `If any of your tools has "delegate" in its name, report exactly HAS-DELEGATE as your result. Otherwise run the shell command \`sleep 20\`, then report exactly ${extra} as your result.`,
      },
    ];
    const lead = await openLead(delegateInstruction(tasks));
    const first = await host.waitForTurn(lead, 180_000);
    assert.match(first.lastMessage ?? "", /DELEGATED/, `the lead delegated (status ${first.status})`);
    const working = (await status()).sessions.filter((session) => session.role === "agent");
    assert.equal(working.length, tasks.length, "every delegation created an agent");
    assert.deepEqual([...new Set(working.map((session) => family(session.provider)))].sort(), [...new Set(providers.map(family))].sort());

    // Talk to the Lead while the agents still work.
    const chat = `STILL-HERE-${nonce()}`;
    await host.deliver(lead, { messageId: `chat-${chat}`, text: `Reply with exactly ${chat} and nothing else. Do not call any tool.`, behavior: "queue" });
    await until(async () => (await host.readTranscript(lead, { limit: 100 })).some((entry) => entry.role === "assistant" && entry.text.includes(chat)), "the lead answers a chat message", 90_000);
    assert.ok((await status()).openRequests > 0, "agents were still working while the lead chatted");

    for (const word of [...words, extra]) await until(async () => (await delivered(lead, word)) >= 1, `the result ${word} reaches the lead`, 300_000);
    await until(async () => (await status()).sessions.every((session) => session.role !== "agent"), "the agents are cleaned up", 120_000);
    await sleep(20_000);
    for (const word of [...words, extra]) assert.equal(await delivered(lead, word), 1, `${word} is delivered exactly once`);
    // Agents tend to explain why they do not report HAS-DELEGATE, so only the start of the report is checked.
    assert.ok(!(await inbox(lead)).some((entry) => /<agent-result [^>]*>\n\W*HAS-DELEGATE/.test(entry.text)), "an agent has no delegation tool");
    const final = await status();
    assert.equal(final.unconfirmedMessages, 0);
    // Every agent here has tropero's tools: a result can only arrive through `report_result`.
    for (const block of (await inbox(lead)).flatMap((entry) => entry.text.match(/<agent-result [^>]*>/g) ?? [])) assert.match(block, /status="completed" ref="result:[\w-]+#\d+">/);
    console.log(`[measure] report reminders needed for ${tasks.length} tasks: ${final.counters.nudges}`);
  });

  const piProvider = providers.find((provider) => family(provider) === "pi");

  // D109: Pi does not declare MCP tools to the model by default; Pi's room declares tropero's server with `exposure: "direct"`.
  it("a Pi agent has tropero's tools declared to it: it reports its result by calling the tool itself, not through a code-mode script", { skip: piProvider ? false : "needs a Pi provider" }, async () => {
    const word = `DIRECT-${nonce()}`;
    const lead = await openLead(delegateInstruction([{ agent: workerFor(piProvider as string), title: "Report directly", task: echoTask(8, word) }]));
    const agent = await until(async () => (await status()).sessions.find((session) => session.role === "agent" && family(session.provider) === "pi"), "the Pi agent exists", 180_000);
    // The session is cleaned up after the result arrives: keep the last transcript that could still be read.
    let tools: string[] = [];
    const read = async () => {
      const entries = await host.readTranscript(asHostSessionId(agent.hostSessionId), { limit: 200 }).catch(() => null);
      if (entries && entries.length > 0) tools = entries.filter((entry) => entry.role === "tool").map((entry) => entry.text);
    };
    await until(async () => (await read(), (await delivered(lead, word)) >= 1), `the result ${word} reaches the lead`, 300_000);
    await read();
    assert.ok(tools.some((name) => name.endsWith("report_result")), `the agent called report_result (tools it called: ${tools.join(", ")})`);
    assert.ok(!tools.includes("codemode"), `the agent reached tropero's tools without a code-mode script (tools it called: ${tools.join(", ")})`);
    console.log(`[measure] pi direct exposure: tools the agent called: ${tools.join(", ")}`);
    await host.waitForTurn(lead, 120_000);
  });

  it("delivers a result once when tropero is killed after the agent finishes but before delivery", async () => {
    const word = `SURVIVED-${nonce()}`;
    const lead = await openLead(delegateInstruction([{ agent: workerFor(providers[0] as string), title: "Outlive tropero", task: echoTask(15, word) }]));
    const agent = await until(async () => (await status()).sessions.find((session) => session.role === "agent" && session.owner !== null && session.state === "working"), "the agent is working", 180_000);
    await host.waitForTurn(lead, 120_000);
    await killTropero();

    const finished = await until(
      async () => {
        const session = await host.getSession(asHostSessionId(agent.hostSessionId));
        return session && session.status !== "running" && session.status !== "initializing" ? session : null;
      },
      "the agent finishes while tropero is down",
      180_000,
    );
    assert.equal(finished.status, "idle");
    assert.equal(await delivered(lead, word), 0, "nothing is delivered while tropero is down");

    await startTropero();
    await until(async () => (await delivered(lead, word)) >= 1, "the result is delivered after the restart", 120_000);
    await until(async () => (await status()).unconfirmedMessages === 0, "the receipt is recorded", 60_000);
    await sleep(25_000);
    assert.equal(await delivered(lead, word), 1, "the result is delivered exactly once");
  });

  it("reports a lost task once when the Paseo daemon restarts while the agent is working", async (t) => {
    if (!daemonHome) return t.skip("set TROPERO_PASEO_HOME to run");
    const word = `NEVER-${nonce()}`;
    const lead = await openLead(delegateInstruction([{ agent: workerFor(providers.at(-1) as string), title: "Doomed task", task: echoTask(120, word) }]));
    await until(async () => (await status()).sessions.find((session) => session.role === "agent" && session.state === "working"), "the agent is working", 180_000);
    await host.waitForTurn(lead, 120_000);
    await sleep(5_000);

    await promisify(execFile)(paseoBin, ["daemon", "restart", "--home", daemonHome], { timeout: 120_000 });
    await until(async () => host.isConnected(), "the test reconnects to Paseo", 60_000);

    const report = await until(async () => (await inbox(lead)).find((entry) => entry.text.includes('title="Doomed task"') || entry.text.includes('task="Doomed task"')), "the failure report reaches the lead", 180_000);
    assert.match(report.text, /task="Doomed task" status="failed" ref="[^"]+" cause="[a-z_]+" detail="[^"]+"/);
    assert.doesNotMatch(report.text, new RegExp(word), "no result was invented");
    await until(async () => (await status()).unconfirmedMessages === 0, "the receipt is recorded", 60_000);
    await sleep(25_000);
    assert.equal((await inbox(lead)).filter((entry) => entry.text.includes('task="Doomed task"')).length, 1, "the report is delivered exactly once");
    assert.equal((await status()).sessions.filter((session) => session.role === "agent").length, 0, "the lost agent is cleaned up");
  });
});

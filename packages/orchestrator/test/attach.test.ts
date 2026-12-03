import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import type { HostSession } from "@tropero/host";
import type { SessionRow } from "@tropero/ledger";
import type { AttachReply } from "@tropero/orchestrator";
import { DONE, MINUTE, TOOLS, hold, project, quiesce, reply, toNoon, until, world, type Tuning, type World } from "./world.ts";

/** Phiên mở tay của provider `fake` được gắn tool. */
const HAND: Tuning = { ...TOOLS, attach: { providers: ["fake"], secret: "kept outside the ledger" } };
const NAMED = (handle: string) => `This session is now ${handle}, a Lead in tropero. The user finds it under that name in "tropero status".\n\n`;

/** Người mở một phiên trong app của host, và hook của plugin hỏi tropero về nó. */
async function open(w: World, cwd = project()): Promise<{ session: HostSession; cwd: string; answer: AttachReply }> {
  const session = await w.host.createSession({ provider: "fake/model", cwd });
  return { session, cwd, answer: w.orchestrator.attachSession({ session: session.id, provider: "fake", cwd }) };
}

/** Hook hỏi lại về một phiên đang có: người vừa mở lại nó. */
const reopen = (w: World, session: HostSession): AttachReply => w.orchestrator.attachSession({ session: session.id, provider: "fake", cwd: session.cwd });

/** Token mà một phiên được gắn. */
function tokenOf(answer: AttachReply): string {
  assert.equal(answer.attach, true, answer.attach ? "" : answer.why);
  return (answer as Extract<AttachReply, { attach: true }>).token;
}

/** Phiên giữ token này gọi một tool, như cổng MCP làm: token lạ hoặc đã thu hồi thì không lời gọi nào tới tropero. */
async function call(w: World, token: string, name: string, args: Record<string, unknown> = {}) {
  const caller = w.ledger.resolveToken(token);
  assert.ok(caller, "the token is not accepted");
  return w.orchestrator.call(caller, name, args);
}
const toolsOf = (w: World, token: string) => {
  const caller = w.ledger.resolveToken(token);
  return caller ? w.orchestrator.toolsFor(caller).map((tool) => tool.name) : [];
};
const seats = (w: World) => w.ledger.openSeats().map((seat) => seat.handle);
const seat = (w: World, handle: string) => w.ledger.findSessionByHandle(handle) as SessionRow;
const titleOf = async (w: World, workspaceId: string | null) => (await w.host.listWorkspaces()).find((workspace) => workspace.id === workspaceId)?.title;

describe("a session the user opened in the app of the host", () => {
  it("is offered the tools and the rules of a flexible Lead, and is no seat until it calls a tool", async () => {
    const w = await world({}, HAND);
    const { answer } = await open(w);
    const token = tokenOf(answer);
    assert.equal(answer.attach && answer.url, TOOLS.mcpUrl);
    assert.deepEqual(toolsOf(w, token), w.orchestrator.toolsFor(w.lead.id).map((tool) => tool.name), "the tools of the Lead that tropero opened");
    const rules = w.host.specOf(w.lead.hostSessionId)?.systemPrompt as string;
    assert.ok(answer.attach && answer.prompt.startsWith("The user opened this session directly, and tropero's tools are available in it. They are optional"), "it is told the tools are optional");
    assert.ok(answer.attach && answer.prompt.endsWith(`\n\n${rules}`), "then the rules of the Lead that tropero opened");
    assert.deepEqual(seats(w), ["lead-1"]);
    assert.deepEqual(w.orchestrator.trees().map((tree) => tree.root), ["lead-1"]);
    await quiesce(w);
  });

  it("becomes a Lead at its first call: named once, in the project of its folder, with the user's words going down to its agents and their results coming back to it", async () => {
    const w = await world({}, HAND);
    const { session, cwd, answer } = await open(w);
    const token = tokenOf(answer);
    await w.host.deliver(session.id, { messageId: "said-1", text: "Keep the public API stable.", behavior: "queue" });
    await w.host.waitForTurn(session.id, 2_000);

    const first = await call(w, token, "delegate_agent", { agent_type: "scout", title: "Map the module", task: reply("MAPPED"), acceptance: [DONE] });
    assert.equal(first.isError, undefined, first.text);
    assert.ok(first.text.startsWith(`${NAMED("lead-2")}Accepted: scout-1`), first.text);
    const lead = seat(w, "lead-2");
    assert.deepEqual(
      { role: lead.role, mode: lead.mode, cwd: lead.cwd, project: lead.project, host: lead.hostSessionId, provider: lead.provider, closed: lead.closedAt },
      { role: "lead", mode: "flexible", cwd, project: cwd, host: session.id, provider: "fake/model", closed: null },
    );
    assert.deepEqual(w.orchestrator.trees().map((tree) => tree.root), ["lead-1", "lead-2"]);

    const scout = seat(w, "scout-1");
    assert.match(w.host.specOf(scout.hostSessionId)?.prompt ?? "", /Keep the public API stable\./, "the agent reads what the user said in that session");
    await w.report(scout, "The module has THREE parts.");
    await until(async () => (await w.host.readTranscript(session.id, { limit: 100 })).some((entry) => entry.role === "user" && entry.text.includes('<agent-result agent="scout-1"') && entry.text.includes("THREE parts")), "the result reaches the session the user opened");

    const second = await call(w, token, "list_agents");
    assert.equal(second.isError, undefined, second.text);
    assert.doesNotMatch(second.text, /This session is now/);
    await quiesce(w);
  });

  it("keeps one token however often it opens, before and after it became a Lead and across a restart of tropero; another session gets another", async () => {
    const w = await world({}, HAND);
    const { session, answer } = await open(w);
    const token = tokenOf(answer);
    assert.equal(tokenOf(reopen(w, session)), token);
    w.crash();
    await w.boot();
    assert.equal(tokenOf(reopen(w, session)), token, "after a restart");

    const first = await call(w, token, "list_agents");
    assert.ok(first.text.startsWith(NAMED("lead-2")), first.text);
    assert.equal(tokenOf(reopen(w, session)), token, "after it became a Lead");
    assert.equal((await call(w, token, "list_agents")).isError, undefined);
    assert.deepEqual(seats(w), ["lead-1", "lead-2"], "opening it again made no second Lead");

    assert.notEqual(tokenOf((await open(w)).answer), token);
    await quiesce(w);
  });

  it("gets no tools when its provider is not listed, when no provider is listed, or when the provider takes none on this host", async () => {
    const elsewhere = await world({}, { ...TOOLS, attach: { providers: ["claude"], secret: "s" } });
    const unlisted = (await open(elsewhere)).answer;
    assert.match(unlisted.attach ? "" : unlisted.why, /attach\.providers does not list fake/);

    const off = (await open(await world({}, { ...TOOLS, attach: { providers: [], secret: "s" } }))).answer;
    assert.match(off.attach ? "" : off.why, /attach\.providers does not list fake/);

    const deaf = (await open(await world({ capabilities: { mcpServers: false } }, { ...TOOLS, attach: { providers: ["fake"], secret: "s" } }))).answer;
    assert.match(deaf.attach ? "" : deaf.why, /takes no tools/);
  });

  it("is left alone when tropero opened it: a Lead and an agent keep the one identity they have", async () => {
    const w = await world({}, HAND);
    const scout = await w.delegate("scout", "Map the module", reply("MAPPED"));
    for (const own of [w.lead, scout]) {
      const answer = w.orchestrator.attachSession({ session: own.hostSessionId, provider: "fake", cwd: own.cwd });
      assert.match(answer.attach ? "" : answer.why, /tropero opened this session/, own.handle ?? "");
    }
    await w.report(scout, "Mapped.");
    await quiesce(w);
  });

  it("gets no tools again once the user closed its Lead, and its workspace keeps the name the user knows", async () => {
    const w = await world({}, HAND);
    const { session, cwd, answer } = await open(w);
    const token = tokenOf(answer);
    assert.equal((await call(w, token, "list_agents")).isError, undefined);
    await quiesce(w);
    assert.equal(await titleOf(w, session.workspaceId), path.basename(cwd), "tropero does not rename a workspace the user made");

    await w.orchestrator.closeSeat({ session: "lead-2" });
    assert.equal(w.ledger.resolveToken(token), null, "its token is dead");
    const again = reopen(w, session);
    assert.match(again.attach ? "" : again.why, /lead-2 is closed/);
    assert.equal(w.ledger.resolveToken(token), null, "and stays dead after it opens again");
    assert.equal(await titleOf(w, session.workspaceId), path.basename(cwd));
    await quiesce(w);
  });

  it("starts over after the user renewed its Lead: the renewed Lead moves to a workspace of its own, and the session becomes a new Lead under a new token", async () => {
    const w = await world({}, { ...HAND, limits: { renewNoteWaitMs: 2_000 } });
    const { session, cwd, answer } = await open(w);
    const token = tokenOf(answer);
    assert.equal((await call(w, token, "list_agents")).isError, undefined);

    await w.orchestrator.renewSeat({ session: "lead-2" });
    const renewed = seat(w, "lead-2");
    assert.notEqual(renewed.hostSessionId, session.id);
    const home = (await w.host.getSession(renewed.hostSessionId))?.workspaceId as string;
    assert.notEqual(home, session.workspaceId, "not in the workspace the user made");
    assert.equal(await titleOf(w, session.workspaceId), path.basename(cwd));
    assert.equal(w.ledger.resolveToken(token), null, "the token of the session the user opened no longer speaks for lead-2");

    // Người nói tiếp trong phiên cũ: host mở lại nó, và hook hỏi tropero lần nữa.
    await w.host.deliver(session.id, { messageId: "said-again", text: "One more thing.", behavior: "queue" });
    await w.host.waitForTurn(session.id, 2_000);
    const fresh = tokenOf(reopen(w, session));
    assert.notEqual(fresh, token);
    const first = await call(w, fresh, "list_agents");
    assert.ok(first.text.startsWith(NAMED("lead-3")), first.text);
    assert.deepEqual(seats(w), ["lead-1", "lead-2", "lead-3"]);
    assert.equal(seat(w, "lead-3").hostSessionId, session.id);
    await quiesce(w);
  });

  it("is not taken while the user has halted every session, and is taken once they let sessions work again", async () => {
    const w = await world({}, HAND);
    const token = tokenOf((await open(w)).answer);
    await w.orchestrator.haltSeats({ all: true });
    const refused = await call(w, token, "list_agents");
    assert.equal(refused.isError, true, refused.text);
    assert.match(refused.text, /The user halted every session, so this session cannot become a Lead until they let sessions work again\./);
    assert.match(refused.text, /"tropero resume --all"/);
    assert.deepEqual(seats(w), ["lead-1"]);

    w.orchestrator.resumeSeats({ all: true });
    const taken = await call(w, token, "list_agents");
    assert.ok(taken.text.startsWith(NAMED("lead-2")), taken.text);
    await quiesce(w);
  });

  it("is not taken when the user halts every session while the host is still being asked about it", async () => {
    const w = await world({}, HAND);
    const token = tokenOf((await open(w)).answer);
    const held = hold(w, "getSession");
    const first = call(w, token, "list_agents");
    await until(() => held.reached(), "the host is asked about the session");
    const halting = w.orchestrator.haltSeats({ all: true });
    held.release();
    const refused = await first;
    await halting;
    assert.equal(refused.isError, true, refused.text);
    assert.match(refused.text, /The user halted every session, so this session cannot become a Lead/);
    assert.deepEqual(seats(w), ["lead-1"]);
    await quiesce(w);
  });

  it("is not taken once the day's token limit is reached: it reads the fact \"tropero lead\" gets, and a next step that leaves the limit to the user", async () => {
    const w = await world({}, { ...HAND, limits: { intentMaxChars: 0, taskMaxTokens: 0, treeMaxTokens: 0, environmentTokensPerDay: 30_000 } });
    toNoon(w);
    const token = tokenOf((await open(w)).answer);
    await w.say(`[[tokens:31000]] ${reply("NOTED")}`);
    await until(() => w.ledger.getTree(w.lead.id).tokens === 31_000, "the tokens are counted");

    const toUser = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: project() }).then(
      () => assert.fail("a Lead was opened past the limit"),
      (error: unknown) => (isTroperoError(error) ? error.message : assert.fail(String(error))),
    );
    assert.match(toUser, /^All sessions together have used 31k of the 30k tokens allowed for today/);
    const refused = await call(w, token, "list_agents");
    assert.equal(refused.isError, true, refused.text);
    assert.ok(refused.text.includes(toUser), refused.text);
    assert.match(refused.text, /Carry on without tropero tools\. Only the user can allow more for today, with "tropero budget --environment --add <tokens>"/);
    assert.doesNotMatch(refused.text, /Wait until then/);
    assert.deepEqual(seats(w), ["lead-1"]);
    await quiesce(w);
  });

  it("becomes one Lead, named once, when its first two calls arrive together", async () => {
    const w = await world({}, HAND);
    const token = tokenOf((await open(w)).answer);
    const held = hold(w, "getSession");
    const both = [call(w, token, "list_agents"), call(w, token, "list_agents")];
    await until(() => held.reached(), "the host is asked about the session");
    held.release();
    const results = await Promise.all(both);
    assert.deepEqual(results.map((result) => result.isError), [undefined, undefined], results.map((result) => result.text).join("\n"));
    assert.equal(results.filter((result) => result.text.startsWith(NAMED("lead-2"))).length, 1, "named once");
    assert.deepEqual(seats(w), ["lead-1", "lead-2"]);
    await quiesce(w);
  });

  it("is not taken when the host no longer has it", async () => {
    const w = await world({}, HAND);
    const { session, answer } = await open(w);
    const token = tokenOf(answer);
    w.host.simulateDeletion(session.id);
    const refused = await call(w, token, "list_agents");
    assert.equal(refused.isError, true, refused.text);
    assert.match(refused.text, /The agent host no longer has this session, so tropero cannot make it a Lead\./);
    assert.deepEqual(seats(w), ["lead-1"]);
    await quiesce(w);
  });

  it("is charged, as a Lead, only for what it uses from then on, on a provider that reports the total of a session", async () => {
    const w = await world({ capabilities: { usage: "session" } }, HAND);
    const { session, answer } = await open(w);
    await w.host.deliver(session.id, { messageId: "before", text: `[[tokens:5000]] ${reply("NOTED")}`, behavior: "queue" });
    await w.host.waitForTurn(session.id, 2_000);
    assert.ok((await call(w, tokenOf(answer), "list_agents")).text.startsWith(NAMED("lead-2")));
    await w.host.deliver(session.id, { messageId: "after", text: `[[tokens:300]] ${reply("NOTED")}`, behavior: "queue" });
    await until(() => w.ledger.getTree(seat(w, "lead-2").id).tokens > 0, "the Lead's tokens are counted");
    await quiesce(w);
    assert.equal(w.ledger.getTree(seat(w, "lead-2").id).tokens, 300);
  });

  it("keeps nothing in memory about a Lead that was closed before a call of its succeeded", async () => {
    const w = await world({}, HAND);
    const token = tokenOf((await open(w)).answer);
    const refused = await call(w, token, "no_such_tool");
    assert.equal(refused.isError, true, refused.text);
    assert.deepEqual(seats(w), ["lead-1", "lead-2"], "the call that was refused made it a Lead all the same");
    assert.equal(w.orchestrator.stats().unnamedLeads, 1);
    await w.orchestrator.closeSeat({ session: "lead-2" });
    await quiesce(w);
    const { adopting, unnamedLeads } = w.orchestrator.stats();
    assert.deepEqual({ adopting, unnamedLeads }, { adopting: 0, unnamedLeads: 0 });
  });

  it("is forgotten with its token when it called no tool for as long as finished work is kept, and gets tools again the next time it opens; one that became a Lead is kept", async () => {
    const w = await world({}, { ...HAND, expireAfterMs: 60 * MINUTE });
    const idle = await open(w);
    const idleToken = tokenOf(idle.answer);
    const used = tokenOf((await open(w)).answer);
    assert.equal((await call(w, used, "list_agents")).isError, undefined);

    w.advance(61 * MINUTE);
    await w.orchestrator.pump();
    assert.equal(w.ledger.resolveToken(idleToken), null, "the token of the session that never called is gone");
    assert.equal(w.ledger.attached.of("fake", idle.session.id), null);
    assert.equal((await call(w, used, "list_agents")).isError, undefined, "the Lead keeps its tools");

    assert.equal(tokenOf(reopen(w, idle.session)), idleToken);
    assert.ok(toolsOf(w, idleToken).includes("delegate_agent"));
    await quiesce(w);

    // Người bảo giữ thân việc mãi mãi: dòng giữ chỗ không phải thứ đó, và vẫn được dọn.
    const forever = await world({}, { ...HAND, expireAfterMs: 0 });
    const kept = tokenOf((await open(forever)).answer);
    forever.advance(91 * 24 * 60 * MINUTE);
    await forever.orchestrator.pump();
    assert.equal(forever.ledger.resolveToken(kept), null, "forgotten too when finished work is kept for good");
  });
});

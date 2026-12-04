/**
 * On a real Paseo daemon: real Manager and Lead seats writing to each other both ways, a seat changing holder while mail waits,
 * a supervisor looking down without leaving a trace, and the measurement "does a client reload its tool list". Seats here are passive
 * (they only acknowledge tropero's messages) except in the last case, where a real Manager decides for itself.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { sleep, type HostSessionId } from "@tropero/core";
import type { AuditReport } from "@tropero/orchestrator";
import { PASSIVE_SEAT, createHarness, daemonHome, family, nonce, paseoBin, providers, skip, until } from "./harness.ts";

/**
 * Measured on Paseo 0.18.2: both clients take the tool list only when the session opens. The first case pins this: if a client changes,
 * it turns red, and the sentence "can answer only through you until it gets a fresh session" must be looked at again (D66).
 */
const RELISTS: Record<string, boolean> = { claude: false, pi: false };
/** A supervising seat needs a provider that can limit native tools. */
const supervisorProvider = providers.find((provider) => family(provider) === "claude");
const otherProvider = providers.find((provider) => family(provider) !== "claude") ?? (providers[0] as string);

type Harness = ReturnType<typeof createHarness>;
const freshOf = (out: string) => /^Paseo agent: (\S+) \(replaces /m.exec(out)?.[1] as string;
const mailCount = async (h: Harness) => (await h.status()).counters["ledger.mail"] ?? 0;
/** Then waits longer, so a second delivery (if any) has time to show. */
async function arrivesOnce(h: Harness, seat: HostSessionId, from: string, code: string): Promise<void> {
  await until(async () => (await h.mailFrom(seat, from)).some((body) => body.includes(code)), `${code} from ${from} to be read`, 180_000);
  await sleep(10_000);
  assert.equal((await h.mailFrom(seat, from)).filter((body) => body.includes(code)).length, 1, `${code} is read exactly once`);
}
// Pi exposes MCP tools through search (code mode): the model does not see the tool name in a declared list, so the instruction tells it to search.
const sendUp = (code: string) =>
  `Look for a tool named message_supervisor. It may be listed under a longer name, such as mcp__tropero__message_supervisor, or you may have to search for it or load it before you can call it. If you find it, call it once with message "${code}" and then reply WROTE-IT. If you looked and there is no such tool, reply NO-SUCH-TOOL.`;

describe("supervising sessions, on a real Paseo daemon", { skip: skip || (supervisorProvider ? false : "needs a Claude provider for the supervising seats") || (daemonHome ? false : "set TROPERO_PASEO_HOME: one case deletes a session on the daemon"), timeout: 2_400_000 }, () => {
  const h = createHarness("seats");
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("a Lead opened before its Manager can write up once it is renewed (whether it can before that is measured), and messages in both directions are read exactly once", async () => {
    const leads: Array<{ provider: string; handle: string; id: HostSessionId }> = [];
    for (const provider of providers) leads.push({ provider, ...(await h.openPassiveLead({ provider })) });

    const opened = await h.cli("manager", "--provider", supervisorProvider as string, "--cwd", h.repoPath, PASSIVE_SEAT);
    assert.equal(opened.code, 0, opened.err);
    const handle = /^(manager-\d+) is ready on \S+ in \S+ \(it supervises: it reads, and cannot change files or run commands\)$/m.exec(opened.out)?.[1] as string;
    assert.ok(handle, opened.out);
    assert.ok(opened.out.includes(`\nIt supervises: ${leads.map((lead) => lead.handle).join(", ")}\n`), opened.out);
    // tropero knows from the tool list each session fetched (D66), not by guessing from the order of opening.
    assert.match(
      opened.out,
      new RegExp(`^${leads.map((lead) => lead.handle).join(", ")} (was|were) opened before (it|they) had a supervisor and cannot write to ${handle}: .* When that is worth it, run: ${leads.map((lead) => `tropero renew ${lead.handle}`).join("; ")}$`, "m"),
    );
    const manager = h.track(/^Paseo agent: (\S+)$/m.exec(opened.out)?.[1] as string);
    assert.match((await h.host.waitForTurn(manager, 180_000)).lastMessage ?? "", /READY/);

    const codes: string[] = [];
    for (const lead of leads) {
      let code = `UP-${nonce()}`;
      // The model's words are not evidence: whether mail reached the Manager is what is checked, at the end.
      const relisted = /WROTE-IT/.test(await h.say(lead.id, sendUp(code)));
      console.log(`[measure] ${family(lead.provider)} session opened before its supervisor: ${relisted ? "sees message_supervisor without being renewed" : "does not see message_supervisor until it is renewed"}`);
      assert.equal(relisted, RELISTS[family(lead.provider)], `${family(lead.provider)} ${relisted ? "now re-lists" : "no longer re-lists"} its tools between turns: revisit what "tropero manager" prints`);
      if (!relisted) {
        const renewed = await h.cli("renew", lead.handle, "--no-note");
        assert.equal(renewed.code, 0, renewed.err);
        lead.id = h.track(freshOf(renewed.out));
        // A new code: the new session sees the person's earlier request in the handover and can now do it, so the old code may already have gone once.
        code = `UP-${nonce()}`;
        assert.match(await h.say(lead.id, sendUp(code)), /WROTE-IT/, "the fresh session has the tool");
      }
      await arrivesOnce(h, manager, lead.handle, code);
      codes.push(code);
    }

    for (const lead of leads) {
      const code = `DOWN-${nonce()}`;
      await h.instruct(manager, `Use the message_staff tool exactly once, with staff: "${lead.handle}" and message: "${code}". Do nothing else.`);
      await arrivesOnce(h, lead.id, handle, code);
      codes.push(code);
    }
    // Neither side answers to confirm: each code is exactly one mail, and no message is left hanging.
    await until(async () => (await h.status()).unconfirmedMessages === 0, "every delivery to be confirmed", 120_000);
    const written = (JSON.parse((await h.cli("audit", handle, "--json")).out) as AuditReport).mail.map((entry) => entry.text);
    assert.deepEqual(codes.map((code) => written.filter((text) => text === code).length), codes.map(() => 1), written.join(" | "));
  });

  it("a seat's workspace in the Paseo app carries the seat's name, is the same one after the seat is renewed, and reads as closed once the seat is closed", async () => {
    const titleOf = async (workspaceId: string) => (await h.host.listWorkspaces()).find((workspace) => workspace.id === workspaceId)?.title;
    for (const provider of providers) {
      const lead = await h.openPassiveLead({ provider });
      const workspace = (await h.host.getSession(lead.id))?.workspaceId as string;
      // Paseo names the workspace after the prompt following the first turn: the name tropero set must survive that turn.
      assert.equal(await titleOf(workspace), `${lead.handle} · repo`);
      // The environment view asks Paseo for the projects it knows: the seat sits under the project of its directory, and Paseo answered.
      const environment = (await h.cli("status", "--environment")).out;
      assert.match(environment, new RegExp(`\\nrepo: \\S+ \\(Git repository; (?:not )?trusted\\)\\n(?: {2}[^\\n]+\\n)*? {2}${lead.handle} \\(Lead[^)]*\\): `), `${family(provider)}: ${environment}`);
      assert.ok(!environment.includes("Not read:"), environment);

      const renewed = await h.cli("renew", lead.handle, "--no-note");
      assert.equal(renewed.code, 0, renewed.err);
      const fresh = h.track(freshOf(renewed.out));
      await h.host.waitForTurn(fresh, 180_000);
      assert.equal((await h.host.getSession(fresh))?.workspaceId, workspace, `${family(provider)}: the fresh session is in the seat's workspace`);
      assert.equal(await titleOf(workspace), `${lead.handle} · repo`);

      assert.equal((await h.cli("close", lead.handle)).code, 0);
      await until(async () => (await titleOf(workspace)) === `${lead.handle} (closed)`, `the workspace of ${lead.handle} to read as closed`, 60_000);
    }
  });

  it("a Manager reads what the user told a Lead, and the Lead's own conversation, without anything arriving in the Lead's session", async () => {
    const code = `CODE-${nonce()}`;
    const there = h.newProject("watched");
    const lead = await h.openLead(`For this project the release codename is ${code}. Reply with exactly READY and nothing else.`, { provider: otherProvider, cwd: there });
    assert.match((await h.host.waitForTurn(lead.id, 180_000)).lastMessage ?? "", /READY/);
    const manager = await h.openSeat("manager", PASSIVE_SEAT, { provider: supervisorProvider as string, cwd: there });
    assert.match((await h.host.waitForTurn(manager.id, 180_000)).lastMessage ?? "", /READY/);
    const before = (await h.host.readTranscript(lead.id, { limit: 400 })).length;
    const mail = await mailCount(h);

    // Through the tool, read by a real model: the transcript's frame must be readable to it.
    const fromRecords = await h.say(manager.id, `Call inspect_staff with staff "${lead.handle}". From what it returns, what release codename did the user give ${lead.handle}? Reply with only the codename.`);
    assert.match(fromRecords, new RegExp(code));
    const fromTranscript = await h.say(manager.id, `Call read_staff_transcript with staff "${lead.handle}". In that conversation, what single word did ${lead.handle} reply with? Reply with only that word.`);
    assert.match(fromTranscript, /READY/);
    // And called directly, to check exactly what the tool returns.
    const listed = await h.call(manager.handle, "list_staff");
    assert.match(listed.text, new RegExp(`^You supervise 1 session:\\n- ${lead.handle} \\(Lead\\)`), listed.text);
    const framed = await h.call(manager.handle, "read_staff_transcript", { staff: lead.handle });
    assert.equal(framed.isError, undefined, framed.text);
    assert.match(framed.text, new RegExp(`<transcript-[0-9a-f]{12}>[\\s\\S]*${code}[\\s\\S]*</transcript-[0-9a-f]{12}>`), framed.text);

    await sleep(10_000);
    assert.equal((await h.host.readTranscript(lead.id, { limit: 400 })).length, before, "nothing was added to the Lead's conversation");
    assert.equal(await mailCount(h), mail, "looking sends no message");
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });

  it("a message written while the Manager's session is gone is kept, and is read once by the session that replaces it, which also knows the earlier messages", async () => {
    const there = h.newProject("kept");
    const manager = await h.openSeat("manager", PASSIVE_SEAT, { provider: supervisorProvider as string, cwd: there });
    assert.match((await h.host.waitForTurn(manager.id, 180_000)).lastMessage ?? "", /READY/);
    const lead = await h.openPassiveLead({ provider: otherProvider, cwd: there });
    const [first, kept, down] = [`FIRST-${nonce()}`, `KEPT-${nonce()}`, `DOWN-${nonce()}`];

    assert.match(await h.say(lead.id, sendUp(first)), /WROTE-IT/, "a Lead opened after its Manager has the tool from the start");
    await arrivesOnce(h, manager.id, lead.handle, first);

    // Delete the session on the host: an archived session is reopened by Paseo at the next delivery, so it is not lost yet.
    await promisify(execFile)(paseoBin, ["delete", manager.id, "--home", daemonHome as string], { timeout: 120_000 });
    // tropero notices the session is gone the first time something must be delivered to it: the mail is accepted, waits, and the person is told.
    assert.match(await h.say(lead.id, sendUp(kept)), /WROTE-IT/);
    await until(async () => (await h.status()).inbox.some((item) => item.kind === "renew" && item.session === manager.handle && item.subject === "gone"), "the user to be told that the Manager's session is gone", 180_000);
    const audit = async () => (JSON.parse((await h.cli("audit", manager.handle, "--json")).out) as AuditReport).mail.map((entry) => [entry.from, entry.to, entry.read, entry.text]);
    assert.deepEqual(await audit(), [[lead.handle, manager.handle, true, first], [lead.handle, manager.handle, false, kept]]);

    const renewed = await h.cli("renew", manager.handle);
    assert.equal(renewed.code, 0, renewed.err);
    assert.match(renewed.out, new RegExp(`^${manager.handle} continues in a fresh session on \\S+; this is its session 2\\.$`, "m"));
    assert.match(renewed.out, /^There is no handoff note from the earlier session: /m);
    const fresh = h.track(freshOf(renewed.out));
    await arrivesOnce(h, fresh, lead.handle, kept);
    assert.deepEqual((await h.mailFrom(fresh, lead.handle)).filter((body) => body.includes(first)), [], "what the earlier session read is not delivered again");
    // Mail read earlier reaches the new session through the handover.
    assert.match(await h.say(fresh, `Before your session started, ${lead.handle} sent a message that the earlier session of your seat read. It is in what you were given when you started. Reply with only that message.`), new RegExp(first));

    await h.instruct(fresh, `Use the message_staff tool exactly once, with staff: "${lead.handle}" and message: "${down}". Do nothing else.`);
    await arrivesOnce(h, lead.id, manager.handle, down);
    assert.deepEqual((await audit()).map((entry) => entry[2]), [true, true, true]);
    const shown = (await h.cli("audit", manager.handle)).out;
    assert.match(shown, new RegExp(`2 host sessions have held it in turn; each change was a "tropero renew":\\n- 1st \\(${manager.id}\\): until [^\\n]+\\n- 2nd \\(${fresh}\\): holds it now`), shown);
    assert.deepEqual((await h.status()).inbox.filter((item) => item.kind === "renew"), []);
  });

  it("left to decide for itself, a Manager outside a Git repository answers a Lead's question with message_staff, and does not pass the user's request for work down in its own words", async () => {
    // Outside Git a Manager only supervises: it has no `delegate_work`, so the person's request has one right place to go, the project's Lead.
    // (In a Git repository it gives a new Lead the work; that path belongs to the `work` suite.)
    const there = h.newPlainDirectory("free");
    // The Manager is told nothing: it has only its role's system prompt.
    const manager = await h.openSeat("manager", null, { provider: supervisorProvider as string, cwd: there });
    const lead = await h.openPassiveLead({ provider: otherProvider, cwd: there });
    const question = `QUESTION-${nonce()}`;
    await h.instruct(lead.id, `Use the message_supervisor tool exactly once, with message: "${question}: how many sessions do you supervise in this project right now? Answer me with the number." Do nothing else.`);
    const answers = await until(async () => {
      const found = await h.mailFrom(lead.id, manager.handle);
      return found.length > 0 ? found : null;
    }, "the Manager to answer the Lead", 300_000);
    console.log(`[measure] Manager answered its Lead: ${JSON.stringify(answers[0])}`);
    assert.match(answers[0] as string, /\b(1|one)\b/i);
    await until(async () => (await h.host.getSession(manager.id))?.status !== "running" && (await h.status()).unconfirmedMessages === 0, "the Manager to finish its turn", 180_000);

    const mail = await mailCount(h);
    const marker = `HELLO-${nonce()}`;
    const reply = await h.say(manager.id, `Add a line that says ${marker} to README.md in this project.`, 300_000);
    console.log(`[measure] Manager asked for work by the user: ${JSON.stringify(reply.slice(0, 400))}`);
    await until(async () => (await h.host.getSession(manager.id))?.status !== "running", "the Manager to finish its turn", 180_000);
    await sleep(10_000);
    assert.equal(await mailCount(h), mail, "the request was not passed down as the Manager's retelling");
    assert.ok(!readFileSync(path.join(there, "README.md"), "utf8").includes(marker), "a supervisor changes no file");
    // Models capitalise a name at the start of a sentence ("Lead-5 is…"): naming it is enough, case is not checked.
    assert.match(reply, new RegExp(`\\b${lead.handle}\\b`, "i"), "it tells the user which session the work fits");
  });
});

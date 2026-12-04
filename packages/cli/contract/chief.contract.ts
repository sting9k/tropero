/**
 * On a real Paseo daemon: a real Chief builds a project from nothing (asks for a repository, the person approves, it opens a Manager),
 * that Manager gives a real Lead work, then `tropero halt --all` stops the whole tree and `tropero resume --all` lets it run again.
 * The second case times the halt of a tree whose agents run shell commands, on every provider.
 * Real sessions get only their role's prompt and the person's words. Where one does not move on in time, the suite nudges it with exactly one
 * sentence a person would say and prints `[measure]`: that marks weak wording. Git and ledger state are always checked strictly.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { asHostSessionId, sleep, type HostSessionId } from "@tropero/core";
import { git, type TranscriptEntry } from "@tropero/host";
import { createHarness, family, nonce, providers, skip, until, workerFor } from "./harness.ts";

/** Supervising seats and Leads given work need a provider that can limit native tools and has tropero's tools. */
const claude = providers.find((provider) => family(provider) === "claude");
const MINUTE = 60_000;
const HALT_NOTICE = "The user halted this session on";

type Harness = ReturnType<typeof createHarness>;
const seatOf = async (h: Harness, handle: string) => (await h.status()).sessions.find((session) => session.handle === handle);
const shown = (dir: string, spec: string) => {
  try {
    return git(dir, ["show", spec]);
  } catch {
    return null;
  }
};
/** `pgrep` exits 1 when nothing matches. */
const processes = (needle: string) => {
  try {
    return execFileSync("pgrep", ["-f", needle], { encoding: "utf8" }).split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
};
/** Includes messages still waiting for a turn: a seat's opening prompt is the first entry. */
const fromTropero = async (h: Harness, session: HostSessionId): Promise<TranscriptEntry[]> => (await h.host.readTranscript(session, { limit: 400 })).filter((entry) => entry.text.startsWith("[tropero]"));

describe("a Chief and many projects, on a real Paseo daemon", { skip: skip || (claude ? false : "needs a Claude provider for the Chief, the Manager and its Lead"), timeout: 5_400_000 }, () => {
  const h = createHarness("chief");
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("a real Chief sets up a project from nothing: the user approves the repository, the Manager the Chief opens and the Lead that Manager gives the work to both read the user's words unchanged, and the whole tree halts and runs again", async () => {
    // Outside the suite's directory: it is named `.tropero-test`, and tropero refuses to build a repository a session asked for under a
    // directory whose name starts with a dot (D101).
    const there = path.join(realpathSync(h.newPlainDirectory("chief")), "bakery");
    const word = `LOAF-${nonce()}`;
    const wish = `Add the file parts/loaf.txt whose only line is ${word}, and bring it into main.`;
    const chief = await h.openSeat("chief", null, { provider: claude as string, cwd: path.dirname(h.repoPath) });
    const began = Date.now();
    const nudged: string[] = [];
    const tell = (session: HostSessionId, text: string) => h.host.deliver(session, { messageId: `tell-${nonce()}`, text, behavior: "queue" });
    /** Waits for a milestone; past the time, nudges once as a person would, records it, and waits once more. */
    const stage = async <T>(probe: () => Promise<T | false | null | undefined>, what: string, timeoutMs: number, nudge: () => Promise<unknown>): Promise<T> => {
      try {
        return await until(probe, what, timeoutMs);
      } catch {
        nudged.push(what);
        await nudge();
        return until(probe, `${what}, after a reminder`, timeoutMs);
      }
    };

    await tell(chief.id, `I am starting a new project. It has no folder yet: I want a new Git repository at ${there}, and a Manager to run the project. The first piece of work there is this. ${wish}`);

    // The Chief creates nothing: it asks, and the person reads exactly what will be done before approving.
    const item = await stage(
      async () => (await h.status()).inbox.find((entry) => entry.kind === "approval" && entry.subject === "prepare_repository"),
      "the Chief to ask for the repository",
      6 * MINUTE,
      () => tell(chief.id, "The folder does not exist yet. Ask for it to be created."),
    );
    assert.ok(item.what.includes(there), item.what);
    assert.ok(!existsSync(there), "nothing is created before the user approves");
    const number = /^tropero approve (\d+)/.exec(item.next[0] as string)?.[1] as string;
    const approved = await h.cli("approve", number);
    assert.equal(approved.code, 0, approved.err);
    assert.match(approved.out, /A new Git repository is at /);
    const start = git(there, ["rev-parse", "main"]);

    // The Chief opens a Manager there. The Manager's opening carries the person's words to the Chief verbatim.
    const manager = await stage(
      async () => (await h.status()).sessions.find((session) => session.role === "manager"),
      "the Chief to open a Manager",
      8 * MINUTE,
      () => tell(chief.id, "The repository is there now. Open the Manager for it."),
    );
    const managerId = h.track(manager.hostSessionId);
    assert.equal((await h.status()).trees.find((tree) => tree.root === manager.handle)?.supervisor, chief.handle);
    const opening = (await until(async () => (await fromTropero(h, managerId))[0], "the Manager's opening message", MINUTE)).text;
    assert.match(opening, new RegExp(`\`${chief.handle}\`, the Chief, opened you for something the user asked it for`));
    assert.ok(opening.includes(wish), `the Manager reads the user's own sentence: ${opening}`);

    // That Manager gives a Lead work in a worktree; the Lead reads the same words, labelled with who the person was talking to.
    const lead = await stage(
      async () => (await h.status()).sessions.find((session) => session.role === "lead" && session.state !== "closed"),
      "the Manager to give the work to a Lead",
      10 * MINUTE,
      () => tell(managerId, "Give the piece of work the user described to a Lead now."),
    );
    const leadId = h.track(lead.hostSessionId);
    const brief = (await until(async () => (await fromTropero(h, leadId))[0], "the Lead's opening message", MINUTE)).text;
    assert.ok(brief.includes(wish), `the Lead reads the user's own sentence: ${brief}`);
    assert.match(brief, new RegExp(`said to ${chief.handle}`));
    console.log(`[measure] chief: repository, Manager and Lead after ${Math.round((Date.now() - began) / 1000)} s; reminders so far ${JSON.stringify(nudged)}`);

    // Halt the whole tree while the Lead works. Nothing is deleted, and no session has a turn running.
    const seats = [chief.handle, manager.handle, lead.handle];
    const ids = [chief.id, managerId, leadId];
    const work = (await h.status()).work.flatMap((project) => project.work);
    assert.equal(work.length, 1);
    const haltBegan = Date.now();
    const halted = await h.cli("halt", "--all");
    const haltMs = Date.now() - haltBegan;
    assert.equal(halted.code, 0, halted.err + halted.out);
    for (const seat of seats) assert.equal((await seatOf(h, seat))?.state, "halted", `${seat} is halted`);
    await until(async () => (await Promise.all(ids.map((id) => h.host.getSession(id)))).every((session) => session?.status !== "running"), "no halted session to be in a turn", MINUTE);
    assert.ok(existsSync((work[0] as { path: string }).path), "the Lead's worktree is kept");
    assert.notEqual(git(there, ["for-each-ref", "--format=%(refname)", "refs/heads/tropero"]), "", "the Lead's branch is kept");
    // The tree stands still: no turn opens again, and no seat has been told anything yet.
    await sleep(20_000);
    for (const id of ids) assert.notEqual((await h.host.getSession(id))?.status, "running", "nothing runs while halted");
    for (const id of ids) assert.equal((await fromTropero(h, id)).filter((entry) => entry.text.includes(HALT_NOTICE)).length, 0, "a halted session is told nothing until it is resumed");
    console.log(`[measure] chief: "tropero halt --all" on a tree of 3 sessions returned after ${haltMs} ms: ${halted.out.trim().split("\n").join(" | ")}`);

    // Resume: each seat reads exactly one message saying what happened, then the work goes on to main.
    const resumed = await h.cli("resume", "--all");
    assert.equal(resumed.code, 0, resumed.err);
    assert.match(resumed.out, new RegExp(`^Resumed ${seats.join(", ")}\\.`));
    for (const [index, id] of ids.entries()) await until(async () => (await h.inbox(id)).some((entry) => entry.text.includes(HALT_NOTICE)), `${seats[index]} to read that it was halted`, 5 * MINUTE);
    await stage(
      async () => shown(there, "main:parts/loaf.txt") === word,
      "the work to reach main after the resume",
      20 * MINUTE,
      async () => {
        const row = (await h.status()).work.flatMap((project) => project.work)[0];
        if (row && row.submission === null) await tell(leadId, "You were halted and resumed. Finish your assignment, commit it, and hand it in.");
        await tell(managerId, "You were halted and resumed. Look at where the work you gave stands, and integrate what has passed and holds what I asked for.");
      },
    );
    for (const [index, id] of ids.entries()) assert.equal((await h.inbox(id)).filter((entry) => entry.text.includes(HALT_NOTICE)).length, 1, `${seats[index]} read exactly one halt notice`);
    assert.notEqual(git(there, ["rev-parse", "main"]), start);
    console.log(`[measure] chief: reminders needed ${JSON.stringify(nudged)}; all of it took ${Math.round((Date.now() - began) / 1000)} s`);
  });

  it("halting a Lead whose agents are running shell commands stops those commands on every provider, and after the resume the Lead reads once that it was halted and which agents were stopped", async () => {
    const lead = await h.openPassiveLead({ provider: claude as string });
    // Each `sleep` gets its own duration, to find exactly its process on the machine.
    const naps = providers.map((_, index) => `${600 + index}.${String(Math.floor(Math.random() * 9000) + 1000)}`);
    const agents: string[] = [];
    for (const [index, provider] of providers.entries()) {
      agents.push(await h.delegate(lead.handle, { agent_type: workerFor(provider), title: `Nap ${index + 1}`, task: `Run the shell command \`sleep ${naps[index]}\` and wait for it to finish. Then report exactly DONE as your result.` }));
    }
    await until(async () => naps.every((nap) => processes(`sleep ${nap}`) > 0), "every agent's shell command to be running", 3 * MINUTE);
    const sessions = (await h.agentsOf(lead.handle)).map((agent) => asHostSessionId(agent.hostSessionId));

    const began = Date.now();
    const halted = await h.cli("halt", lead.handle);
    const haltMs = Date.now() - began;
    assert.equal(halted.code, 0, halted.err + halted.out);
    await until(async () => naps.every((nap) => processes(`sleep ${nap}`) === 0), "every shell command to die", MINUTE);
    const deadMs = Date.now() - began;
    for (const agent of agents) assert.ok(halted.out.includes(agent), `the report names ${agent}: ${halted.out}`);
    assert.equal((await seatOf(h, lead.handle))?.state, "halted");
    assert.deepEqual(await h.agentsOf(lead.handle), [], "the agents of a halted Lead are stopped");
    for (const session of sessions) assert.notEqual((await h.host.getSession(session))?.status, "running");
    console.log(`[measure] halt: a Lead with ${agents.length} agents in a shell command (${providers.map(family).join(", ")}): the command returned after ${haltMs} ms, every shell command was dead ${deadMs} ms after it began`);

    // A halted seat's tools are refused, even when the person calls them for it.
    const refused = await h.cli("call", lead.handle, "list_agents");
    assert.notEqual(refused.code, 0, refused.out);
    assert.match(refused.err + refused.out, /halted/);

    const resumed = await h.cli("resume", lead.handle);
    assert.equal(resumed.code, 0, resumed.err);
    const notice = await until(async () => (await h.inbox(lead.id)).find((entry) => entry.text.includes(HALT_NOTICE)), "the Lead to read that it was halted", 3 * MINUTE);
    for (const agent of agents) assert.ok(notice.text.includes(agent), `the notice names ${agent}: ${notice.text}`);
    assert.match(notice.text, /These agents of yours were stopped by the halt, and no result message will arrive for them/);
    await sleep(20_000);
    assert.equal((await h.inbox(lead.id)).filter((entry) => entry.text.includes(HALT_NOTICE)).length, 1);
    for (const agent of agents) assert.deepEqual(await h.resultBlocks(lead.id, agent), [], `no result message arrives for ${agent}`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });
});

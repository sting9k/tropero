/**
 * On a real Paseo daemon: a real Manager gives work to two real Leads in two worktrees, the person's gates run on each submission,
 * branches reach the target and worktrees are removed; a real agent works in its own worktree; a real group of candidates is compared by gates.
 * In the first case the Manager and the Leads decide for themselves with only their role's prompt and the person's words. Where a real
 * session does not move on in time, the suite nudges it once as a person would and prints `[measure]`. Final Git and ledger state are checked strictly.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { HostSessionId } from "@tropero/core";
import { git } from "@tropero/host";
import { CRITERIA, createHarness, family, nonce, providers, skip, until } from "./harness.ts";

/** Supervising seats and Leads given work need a provider that can limit native tools and has tropero's tools. */
const claude = providers.find((provider) => family(provider) === "claude");
const builderFor = (provider: string) => `builder-${family(provider)}`;
/** The test projects' gate: no file under `parts/` may contain BROKEN. */
const GATE = { gates: [{ name: "parts", run: "! grep -rqs BROKEN parts" }] };
const MINUTE = 60_000;

type Harness = ReturnType<typeof createHarness>;
const workOf = async (h: Harness, dir: string) => (await h.status()).work.find((project) => project.project === path.join(dir, ".git"))?.work ?? [];
const sessionOf = async (h: Harness, handle: string) => (await h.status()).sessions.find((session) => session.handle === handle)?.hostSessionId as HostSessionId | undefined;
const shown = (dir: string, spec: string) => {
  try {
    return git(dir, ["show", spec]);
  } catch {
    return null;
  }
};
const worktrees = (dir: string) => git(dir, ["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
/** Read only: the suite's numbers come from exactly the records tropero uses. */
function rows<T>(h: Harness, sql: string): T[] {
  const db = new DatabaseSync(path.join(h.home, "ledger.db"), { readOnly: true });
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

describe("work a Manager gives to Leads, on a real Paseo daemon", { skip: skip || (claude ? false : "needs a Claude provider for the Manager and its Leads"), timeout: 5_400_000 }, () => {
  const h = createHarness(
    "work",
    {},
    {
      config: { delegate: { candidates: 3 } },
      agents: (all) =>
        Object.fromEntries(
          all.map((provider) => {
            const [name, ...model] = provider.split("/");
            return [
              builderFor(provider),
              `---\nname: ${builderFor(provider)}\ndescription: Makes one small change to files, commits it, and reports\nprovider: ${name}\nmodel: ${model.join("/")}\ncapabilities: [read, edit, shell]\n---\nFollow the task exactly.\n`,
            ];
          }),
        ),
    },
  );
  before(() => h.start());
  after(() => h.stop({ measure: true }));

  it("a real Manager gives two pieces of work to two real Leads: each works in a worktree of its own, the user's gate runs on every submission, both branches go into main and their worktrees are removed", async () => {
    const there = h.newRepository("shop", GATE);
    assert.equal((await h.cli("trust", there)).code, 0);
    const start = git(there, ["rev-parse", "main"]);
    const manager = await h.openSeat("manager", null, { provider: claude as string, cwd: there });
    const [alpha, beta] = [`ALPHA-${nonce()}`, `BETA-${nonce()}`];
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

    await tell(
      manager.id,
      `Two small, separate pieces of work in this project, to be done at the same time by two Leads: (1) add the file parts/alpha.txt whose only line is ${alpha}; (2) add the file parts/beta.txt whose only line is ${beta}. ` +
        "Give each piece to a Lead of its own now. When a branch has passed and holds what I asked for, integrate it, and end that Lead's work once it is in main.",
    );

    // Two assignments, each with a worktree and a branch, given by the real Manager itself.
    const given = await until(async () => ((await workOf(h, there)).length === 2 ? workOf(h, there) : null), "the Manager to give both pieces of work", 10 * MINUTE);
    const leads = given.map((row) => row.lead);
    assert.equal(new Set(given.map((row) => row.branch)).size, 2);
    for (const row of given) assert.match(row.branch, new RegExp(`^tropero/${row.lead}-`));
    await until(async () => (await Promise.all(leads.map((lead) => sessionOf(h, lead)))).every(Boolean), "both Leads to open", 5 * MINUTE);
    const sessions = new Map<string, HostSessionId>();
    for (const lead of leads) sessions.set(lead, h.track((await sessionOf(h, lead)) as string));
    assert.equal((await workOf(h, there)).filter((row) => existsSync(row.path) && row.path !== there).length, 2, "each Lead has a worktree of its own");

    // Each real Lead works, commits and submits by itself: its opening prompt is the only thing that says so.
    await stage(
      async () => (await workOf(h, there)).every((row) => row.submission !== null),
      "both Leads to submit",
      12 * MINUTE,
      async () => {
        for (const row of await workOf(h, there)) if (row.submission === null) await tell(sessions.get(row.lead) as HostSessionId, "Your assignment has not been submitted yet. Finish it, commit it, and hand it in.");
      },
    );

    // Both files reach main. The project integrates by fast-forward, so the second branch must take the new main and submit again.
    const inMain = async () => shown(there, "main:parts/alpha.txt") === alpha && shown(there, "main:parts/beta.txt") === beta;
    await stage(inMain, "both branches to be integrated", 20 * MINUTE, async () => {
      await tell(manager.id, "Look at where the work you gave stands. Integrate what has passed and holds what I asked for.");
      for (const row of await workOf(h, there)) if (row.submission?.state === "returned") await tell(sessions.get(row.lead) as HostSessionId, "Your submission was sent back. Do what that message says, then hand the branch in again.");
    });

    // Measured from the ledger before ending the work removes anything: every submission and every gate run.
    const submissions = rows<{ state: string; reason: string | null; integrated_as: string | null }>(h, "SELECT state, reason, integrated_as FROM submissions ORDER BY id");
    const runs = rows<{ commit_sha: string; verdict: string; duration_ms: number }>(h, "SELECT commit_sha, verdict, duration_ms FROM gate_runs WHERE submission_id IS NOT NULL ORDER BY id");
    const integrated = submissions.filter((row) => row.state === "integrated");
    assert.equal(integrated.length, 2);
    // The head of main was only ever a commit that passed the person's gate: every integrated commit has a passing gate run on exactly it.
    for (const row of integrated) assert.ok(runs.some((run) => run.commit_sha === row.integrated_as && run.verdict === "pass"), `the gate passed on ${row.integrated_as}`);
    const tips = git(there, ["reflog", "show", "--format=%H", "main"]).split("\n").filter((commit) => commit !== start);
    assert.deepEqual([...new Set(tips)].sort(), integrated.map((row) => row.integrated_as as string).sort());
    const reasons = submissions.filter((row) => row.state === "returned").map((row) => row.reason);
    console.log(
      `[measure] work: ${submissions.length} submissions for 2 pieces of work; sent back: ${JSON.stringify(reasons)} (base_moved ${reasons.filter((reason) => reason === "base_moved").length}); ` +
        `gate runs ${runs.length}, each ${Math.min(...runs.map((run) => run.duration_ms))}–${Math.max(...runs.map((run) => run.duration_ms))} ms; both in main after ${Math.round((Date.now() - began) / 1000)} s`,
    );

    // The Manager ends the work: the Lead seat closes, the worktree is removed, the branch is deleted because all its commits are in main.
    await stage(
      async () => (await workOf(h, there)).length === 0,
      "the Manager to end both pieces of work",
      8 * MINUTE,
      () => tell(manager.id, "Both pieces are in main. End the work of both Leads."),
    );
    assert.deepEqual(worktrees(there).filter((dir) => leads.some((lead) => dir.includes(`${lead}-`))), []);
    assert.equal(git(there, ["for-each-ref", "--format=%(refname)", "refs/heads/tropero"]), "");
    assert.deepEqual((await h.status()).sessions.filter((session) => leads.includes(session.handle)), []);
    assert.equal(git(there, ["status", "--porcelain"]), "", "the user's checkout moved with main and holds nothing else");
    assert.deepEqual([readFileSync(path.join(there, "parts/alpha.txt"), "utf8").trim(), readFileSync(path.join(there, "parts/beta.txt"), "utf8").trim()], [alpha, beta]);
    console.log(`[measure] work: reminders needed ${JSON.stringify(nudged)}; all of it took ${Math.round((Date.now() - began) / 1000)} s`);
  });

  it("an agent given a worktree of its own works there on its own branch; its owner reads what tropero measured on that branch, and the worktree goes once the branch is merged", async () => {
    const there = h.newRepository("apart");
    const lead = await h.openPassiveLead({ provider: claude as string, cwd: there });
    for (const provider of providers) {
      const note = `NOTE-${nonce()}`;
      const file = `notes/${family(provider)}.txt`;
      const agent = await h.delegate(lead.handle, {
        agent_type: builderFor(provider),
        title: `Add a note (${family(provider)})`,
        task: `Create the file ${file} whose only line is ${note}. Commit it with git on the branch you are on. Then report.`,
        writes: ["notes"],
        isolation: "worktree",
      });
      const branch = `tropero/${agent}`;
      const result = await h.awaitResult(lead.id, agent, 1, 10 * MINUTE);
      console.log(`[measure] isolation: ${family(provider)} ${/status="(\w+)"/.exec(result)?.[1]}; ${/Read by tropero[^\n]*/.exec(result)?.[0] ?? "(no branch line)"}`);
      // What tropero read on the branch itself, not the agent's account.
      assert.match(result, new RegExp(`Read by tropero on the agent's branch ${branch}, not the agent's account: it is at [0-9a-f]{10}, with \\d+ commits? of its own that changes? 1 file: ${file}\\.`), result);
      assert.equal(shown(there, `${branch}:${file}`), note);
      assert.ok(!existsSync(path.join(there, file)), "nothing reaches the owner's directory before a merge");
      const place = worktrees(there).find((dir) => dir.endsWith(`/${agent}`));
      assert.ok(place, `the agent has a worktree of its own: ${worktrees(there).join(", ")}`);

      // The owner merges the branch: tropero sees it in Git, removes the worktree and deletes the branch.
      git(there, ["merge", "-q", "--no-edit", branch]);
      await until(async () => !worktrees(there).includes(place as string) && !existsSync(place as string), `the worktree of ${agent} to be removed after the merge`, 6 * MINUTE);
      assert.equal(git(there, ["for-each-ref", "--format=%(refname)", `refs/heads/${branch}`]), "");
      assert.equal(readFileSync(path.join(there, file), "utf8").trim(), note);
    }
  });

  it("two real candidates for one task are compared by the user's gate in one table, without their reports, and the one their owner merges is the choice", async () => {
    const there = h.newRepository("contest", GATE);
    assert.equal((await h.cli("trust", there)).code, 0);
    const lead = await h.openPassiveLead({ provider: claude as string, cwd: there });
    const tables: Array<{ started: number; listed: number; same: number }> = [];
    // Two tasks: one where each agent chooses its own words (two different results), one with a single answer (two identical results).
    const tasks = [
      { title: "A line about the sea", file: "parts/sea.txt", task: "Create the file parts/sea.txt holding one sentence of your own about the sea, in your own words. Commit it with git on the branch you are on. Then report." },
      { title: "The fixed line", file: "parts/fixed.txt", task: "Create the file parts/fixed.txt whose only line is FIXED. Commit it with git on the branch you are on. Then report." },
    ];
    for (const [index, task] of tasks.entries()) {
      const accepted = await h.call(lead.handle, "delegate_agent", { agent_type: builderFor(claude as string), title: task.title, task: task.task, acceptance: CRITERIA, candidates: 2 });
      assert.match(accepted.text, /^Accepted: 2 candidates /, accepted.text);
      const names = /: ([\w-]+), ([\w-]+)\.$/m.exec(accepted.text.split("\n")[0] as string)?.slice(1, 3) as string[];
      const table = await until(
        async () => (await h.inbox(lead.id)).map((entry) => entry.text).filter((text) => text.includes(`<candidates task="${task.title}"`)).at(-1),
        `the comparison for "${task.title}" to reach the Lead`,
        15 * MINUTE,
      );
      const [started, listed] = [Number(/started="(\d)"/.exec(table)?.[1]), Number(/listed="(\d)"/.exec(table)?.[1])];
      const same = (table.match(/committed exactly the same content as/g) ?? []).length;
      tables.push({ started, listed, same });
      console.log(`[measure] candidates "${task.title}": started ${started}, listed ${listed}, identical ${same}; not listed: ${JSON.stringify(/Not listed:\n([\s\S]*?)\n\n/.exec(table)?.[1] ?? "")}`);
      // One table for the whole group: no candidate has a result block of its own, and the table copies nobody's report.
      for (const name of names) assert.deepEqual(await h.resultBlocks(lead.id, name), [], `${name} has no result block of its own`);
      assert.equal(started, 2);
      assert.ok(listed >= 1, table);
      // The owner chooses by merging candidate A: the group's other worktrees are removed.
      const chosen = /^Candidate A \(([\w-]+), [^)]*\): branch (\S+),/m.exec(table) as RegExpExecArray;
      git(there, ["merge", "-q", "--no-edit", chosen[2] as string]);
      assert.ok(existsSync(path.join(there, task.file)));
      await until(async () => worktrees(there).filter((dir) => names.some((name) => dir.endsWith(`/${name}`))).length === 0, `the worktrees of group ${index + 1} to be removed`, 6 * MINUTE);
    }
    const all = tables.reduce((sum, table) => ({ started: sum.started + table.started, listed: sum.listed + table.listed, same: sum.same + table.same }), { started: 0, listed: 0, same: 0 });
    console.log(`[measure] candidates: ${tables.filter((table) => table.listed > 1).length} of ${tables.length} tasks had more than one candidate pass; ${all.same} of ${all.started} candidates were identical to another`);
    assert.equal((await h.status()).unconfirmedMessages, 0);
  });
});

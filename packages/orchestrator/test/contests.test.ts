import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { RequestRow, SessionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, commit, definition, project, quiesce, repo, rosterOf, sh, shop, until, world, type Tuning } from "./world.ts";

const GATE = { gates: [{ name: "test", run: 'grep -q three retry.txt || { echo "expected three retries"; exit 4; }' }] };
/** Cổng mà một agent muốn qua dễ sẽ viết vào `.tropero/project.json` của nhánh nó. */
const NO_GATE = JSON.stringify({ gates: [{ name: "test", run: "true" }] });
const TURN_MS = 2_000;
const ASK = { agent_type: "implementer", title: "Retry the login", task: busy("OK", TURN_MS), acceptance: [DONE] };

/** Một Lead thường trong một repo Git thật có một cổng bắt buộc, và người đã cho phép tới ba ứng viên cho một việc. */
async function bench(options: { declare?: unknown; candidates?: number; tuning?: Tuning } = {}) {
  const dir = repo("declare" in options ? options.declare : GATE);
  const base = commit(dir, "src/app.ts", "export const app = 1;\n");
  const home = project();
  const w = await world({}, { ...TOOLS, candidates: options.candidates ?? 3, ...options.tuning, trusted: () => true, work: { dir: home } });
  const lead = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: dir });
  return { ...desk(w, lead, dir), home, base };
}

/** Thứ một ca kiểm cần quanh một chủ của các ứng viên. Lượt của mỗi ứng viên kéo dài `TURN_MS`: ca kiểm đóng vai nó trong quãng đó. */
function desk(w: Awaited<ReturnType<typeof world>>, lead: SessionRow, dir: string) {
  const ask = (count: number, extra: Record<string, unknown> = {}) => w.tool(lead, "delegate_agent", { ...ASK, candidates: count, ...extra });
  const agent = (n: number) => w.ledger.findSessionByHandle(`implementer-${n}`) as SessionRow;
  const inbox = async () => (await w.inboxOf(w.ledger.getSession(lead.id) as SessionRow)).join("\n");
  /** Bảng như chủ đọc nó, với số thứ tự của ref kết quả bỏ đi. */
  const table = async () => {
    await until(async () => (await inbox()).includes("</candidates>"), "the comparison to reach the owner", 4 * TURN_MS);
    return `<candidates ${((await inbox()).split("<candidates ")[1] as string).split("</candidates>")[0]}</candidates>`.replaceAll(/(result:implementer-\d)#\d+/g, "$1#N");
  };
  /** Một vòng quét đầy đủ sau khi đồng hồ đã qua quãng thử lại của việc xét và việc gỡ. */
  const sweep = async () => {
    w.advance(2 * MINUTE);
    await w.orchestrator.pump();
    await quiesce(w);
  };
  const refs = () => sh(dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero", "refs/tropero").split("\n").filter(Boolean);
  /** Các worktree của ứng viên còn đứng, theo tên thư mục. */
  const standing = () =>
    sh(dir, "worktree", "list", "--porcelain")
      .split("\n")
      .filter((line) => line.startsWith("worktree ") && /implementer-\d$/.test(line))
      .map((line) => path.basename(line));
  const gateRuns = (n: number) => w.ledger.work.gateRunsOfRequest((w.ledger.latestRequestFor(agent(n).id) as RequestRow).id).map((run) => `${run.gate} ${run.verdict}`);
  return { w, dir, lead, ask, agent, inbox, table, sweep, refs, standing, gateRuns };
}

describe("several candidates for one task", () => {
  it("start from one commit, and their owner gets one comparison read from Git and the gates, without any report text: one row per distinct content, none for a candidate that fails a required gate; those two lose their worktrees and keep their commits", async () => {
    const s = await bench();
    const short = s.base.slice(0, 10);
    writeFileSync(path.join(s.dir, "scratch.txt"), "not committed\n");
    assert.equal(
      (await s.ask(3)).text,
      [
        'Accepted: 3 candidates (implementer on fake/model) are now working on "Retry the login": implementer-1, implementer-2, implementer-3.',
        `Each works in a worktree of its own that started from your commit ${short}, with the same brief; none sees another's work, or your uncommitted changes.`,
        "You will not get their separate results. When all of them have ended, tropero runs the project's gates (test) on what each committed and sends you one message that compares those that pass. Do not poll or wait in a loop: continue with something else, or end your turn.",
        "Their lane is the whole working directory, each in its own worktree.",
      ].join("\n"),
    );
    assert.deepEqual([1, 2, 3].map((n) => [sh(s.agent(n).cwd, "rev-parse", "--abbrev-ref", "HEAD"), sh(s.agent(n).cwd, "rev-parse", "HEAD")]), [1, 2, 3].map((n) => [`tropero/implementer-${n}`, s.base]));

    // Hai ứng viên đi tới cùng một nội dung; ứng viên thứ ba không qua cổng. Mỗi báo cáo tự khen mình.
    const heads = [commit(s.agent(1).cwd, "retry.txt", "three\n"), commit(s.agent(2).cwd, "retry.txt", "three\n"), commit(s.agent(3).cwd, "retry.txt", "two\n")];
    for (const n of [1, 2, 3]) await s.w.report(s.agent(n), `PICK ME: candidate ${n} is the most careful.`);

    const table = await s.table();
    // Nhãn không theo thứ tự mở: bản nào trong hai bản trùng được liệt kê là do lần xáo.
    const kept = /^Candidate A \(implementer-(\d),/m.exec(table)?.[1] as string;
    const twin = kept === "1" ? "2" : "1";
    // Bảng chỉ nói bản trượt đã trượt ở lệnh nào; vì sao thì nằm trong file đầu ra mà nó chỉ tới.
    const log = (/the command's output is in (\S+\.log)\.\n/.exec(table) as RegExpExecArray)[1] as string;
    assert.match(readFileSync(log, "utf8"), /expected three retries/);
    assert.equal(
      table,
      [
        '<candidates task="Retry the login" started="3" listed="1">',
        `tropero started 3 agents on this task, each in a worktree of its own that began at commit ${short}, with the same brief. All of them have ended. tropero ran the project's gates on what each one committed; one candidate is listed below. The status each agent reported and the lines marked claims are the agents' own. Everything else is read from Git and from the exit codes of the gates.`,
        "",
        `Candidate A (implementer-${kept}, reported completed): branch tropero/implementer-${kept}, 1 commit, 1 file changed (+1 -0)`,
        "  files: retry.txt",
        "  gates: test pass",
        "  claims: A1 met",
        `  result: result:implementer-${kept}#N`,
        "",
        "Not listed:",
        `- implementer-${twin} committed exactly the same content as candidate A, so it is not listed twice.`,
        `- implementer-3 failed the required gate "test" (exit code 4); the command's output is in ${log}.`,
        "",
        `Only one candidate is left, so check it before you take it: git diff ${short} tropero/implementer-${kept}`,
        `To take it, merge its branch into your work (git merge tropero/implementer-${kept}), or delegate that merge if you cannot run commands. If it is not good enough, do not merge it: say what is missing and delegate again. If the choice is the user's, show them this comparison and ask.`,
        "</candidates>",
      ].join("\n"),
    );
    const inbox = await s.inbox();
    assert.match(inbox, /^\[tropero\] 1 comparison of the candidates you started\. No other agents are working for you\.\n\n<candidates /);
    assert.deepEqual([inbox.includes("PICK ME"), inbox.includes("<agent-result")], [false, false]);
    // Cổng của người chạy một lần cho mỗi nội dung khác nhau, không phải một lần cho mỗi agent.
    assert.deepEqual([s.gateRuns(Number(kept)), s.gateRuns(Number(twin)), s.gateRuns(3)].flat().sort(), ["test fail", "test pass"]);

    await s.sweep();
    assert.deepEqual(s.standing(), [`implementer-${kept}`]);
    assert.deepEqual(s.refs(), [`refs/heads/tropero/implementer-${kept}`, `refs/tropero/kept/implementer-${twin}`, "refs/tropero/kept/implementer-3"].sort());
    assert.deepEqual([sh(s.dir, "rev-parse", `refs/tropero/kept/implementer-${twin}`), sh(s.dir, "rev-parse", "refs/tropero/kept/implementer-3")], [heads[Number(twin) - 1], heads[2]]);
    assert.deepEqual(s.w.errors, []);
  });

  it("are held back until the last one has ended, cannot be given another task meanwhile, and the one their owner merges is the choice: the other worktree is removed and its commits are kept", async () => {
    const s = await bench();
    await s.ask(3, { writes: ["src"] });
    s.w.host.simulateCrash(s.agent(3).hostSessionId);
    commit(s.agent(1).cwd, "retry.txt", "three\n");
    commit(s.agent(2).cwd, "retry.txt", "three times\n");
    const second = commit(s.agent(2).cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(s.agent(1), "The login retries.");
    await s.w.report(s.agent(2), "The login retries, in src.", "partial");
    await until(() => s.w.ledger.resultsOf(s.agent(3).id).length === 1, "the failure of the third candidate to be recorded");
    await s.w.orchestrator.pump();

    // Ứng viên thứ ba đã có kết quả, hai ứng viên kia còn làm: chủ chưa nhận gì, và được nói đúng điều sẽ tới.
    assert.equal(await s.inbox(), "");
    assert.match(await s.w.ok(s.lead, "list_agents"), /\n- implementer-3 \(implementer\) "Retry the login": finished; it will be in the comparison of the candidates, not in a result of its own, \d+s\n/);
    const refused = await s.w.tool(s.lead, "interrupt_agent", { agent: "implementer-1", task: "Do something else.", acceptance: [DONE] });
    assert.equal(
      refused.text,
      'implementer-1 is one of the candidates for "Retry the login", so it cannot be given a different task while they are being compared.\nUse steer_agent to add guidance, or stop_agent to take it out of the comparison.',
    );
    // Nhiệm vụ gần nhất của nó vẫn là nhiệm vụ cũ, dù lượt của nó đã kết thúc hay chưa.
    assert.equal(s.w.ledger.latestRequestFor(s.agent(1).id)?.body, ASK.task);

    const table = await s.table();
    const rows = [...table.matchAll(/^Candidate ([AB]) \((implementer-\d), reported (\w+)\): branch \S+, (\d commits?, \d files? changed \(\+\d -\d\))\n  files: (.+)\n  out_of_lane: (.+)\n  gates: (.+)\n  claims: (.+)\n/gm)].map((row) => row.slice(1));
    assert.deepEqual(rows.map((row) => row[0]), ["A", "B"]);
    assert.deepEqual(
      rows.map((row) => row.slice(1)).sort(),
      [
        ["implementer-1", "completed", "1 commit, 1 file changed (+1 -0)", "retry.txt", "retry.txt (its lane is src)", "test pass", "A1 met"],
        ["implementer-2", "partial", "2 commits, 2 files changed (+2 -0)", "retry.txt, src/retry.ts", "retry.txt (its lane is src)", "test pass", "A1 not_met"],
      ],
    );
    assert.ok(table.includes("\n\nNot listed:\n- implementer-3 ended as failed (turn_failed), with no finished work to compare.\n\nCompare them by their diffs: git diff "), table);
    assert.ok(table.includes("Once one of them is in your branch, tropero removes the worktrees of the others and keeps their commits under refs/tropero/kept/."), table);

    // Chưa bản nào được ghép: cả hai worktree còn đó. Chủ ghép bản của implementer-1; bản kia rời đi, commit của nó ở lại.
    await s.sweep();
    assert.deepEqual(s.standing(), ["implementer-1", "implementer-2"]);
    sh(s.dir, "merge", "-q", "--no-edit", "tropero/implementer-1");
    await until(async () => ((await s.sweep()), s.standing().length === 0), "both worktrees to be removed");
    assert.deepEqual(s.refs(), ["refs/tropero/kept/implementer-2"]);
    assert.equal(sh(s.dir, "rev-parse", "refs/tropero/kept/implementer-2"), second);
    assert.deepEqual(s.w.errors, []);
  });

  it("are refused, with nothing started, where the user has not turned them on, where the project has no required gate, and where there is no room for all of them", async () => {
    const off = await bench({ candidates: 1 });
    const offered = (seat: SessionRow, w = off.w) => "candidates" in ((w.orchestrator.toolsFor(seat.id).find((tool) => tool.name === "delegate_agent")?.inputSchema.properties ?? {}) as object);
    const on = await bench({ declare: undefined });
    assert.deepEqual([offered(off.lead), offered(on.lead, on.w)], [false, true]);
    assert.equal((await off.ask(2)).text, 'Starting several candidates for one task is turned off.\nLeave out "candidates" to start one agent. The user turns it on with: tropero config set delegate.candidates 3');
    assert.equal(
      (await on.ask(2)).text,
      'This project has no required gate, so tropero has nothing to compare candidates by except their own accounts.\nLeave out "candidates" to start one agent. A gate is a command the user declares in .tropero/project.json of a project they have trusted with "tropero trust"; tell the user if several candidates are worth that.',
    );

    const full = await bench({ tuning: { limits: { maxActiveAgents: 2 } } });
    assert.equal(
      (await full.ask(3)).text,
      "3 candidates need room for 3 agents, and there is room for 2: the limits are 2 agents of yours at once, 10 in one tree.\nAsk for 2 candidates, or wait for a result to arrive.",
    );
    assert.equal((await full.ask(4)).text, '"candidates" must be a whole number from 2 to 3.\nLeave out "candidates" to start one agent.');
    for (const s of [off, on, full]) assert.deepEqual([s.w.ledger.findSessionByHandle("implementer-1"), s.refs(), s.w.ledger.work.openContests()], [null, [], []]);

    // Nhân chi phí lên là việc của phiên trả lời người: agent dưới một Lead không được mời, và có gọi thì bị từ chối (D93).
    const below = await bench({ tuning: { rosterFor: () => rosterOf(definition("builder", { agents: ["implementer"] }), definition("implementer")) } });
    const builder = await below.w.delegate("builder", "Build", busy("X", TURN_MS), {}, below.lead);
    assert.deepEqual([offered(below.lead, below.w), offered(builder, below.w)], [true, false]);
    assert.equal((await below.w.tool(builder, "delegate_agent", { ...ASK, candidates: 2 })).text, 'Only a Lead can start several candidates for one task.\nLeave out "candidates" to start one agent.');
    assert.deepEqual([below.w.ledger.findSessionByHandle("implementer-1"), below.w.ledger.work.openContests()], [null, []]);
  });

  it("are judged by the gates the user declared where the work will land, not by a project file that a candidate or a Lead with work from a Manager rewrote on its own branch", async () => {
    const s = await bench();
    await s.ask(2);
    commit(s.agent(1).cwd, ".tropero/project.json", NO_GATE);
    commit(s.agent(1).cwd, "retry.txt", "two\n");
    commit(s.agent(2).cwd, "retry.txt", "three\n");
    for (const n of [1, 2]) await s.w.report(s.agent(n), "Done.");
    const table = await s.table();
    assert.match(table, /^Candidate A \(implementer-2, /m);
    assert.ok(table.includes('\nNot listed:\n- implementer-1 failed the required gate "test" (exit code 4); '), table);

    // Lead có việc từ Manager làm trên nhánh của phân công; cổng của các ứng viên của nó là cổng ở đầu nhánh đích.
    const managed = await shop({ declare: GATE, tuning: { candidates: 3 } });
    const lead = await managed.give();
    commit(lead.cwd, ".tropero/project.json", NO_GATE);
    const m = desk(managed.w, lead, managed.dir);
    await m.ask(2);
    commit(m.agent(1).cwd, "retry.txt", "two\n");
    commit(m.agent(2).cwd, "retry.txt", "three\n");
    for (const n of [1, 2]) await managed.w.report(m.agent(n), "Done.");
    const second = await m.table();
    assert.match(second, /^Candidate A \(implementer-2, /m);
    assert.ok(second.includes('\nNot listed:\n- implementer-1 failed the required gate "test" (exit code 4); '), second);
  });

  it("are still compared when tropero restarts while they work", async () => {
    const s = await bench();
    await s.ask(2);
    s.w.crash();
    await s.w.boot();
    commit(s.agent(1).cwd, "retry.txt", "three\n");
    commit(s.agent(2).cwd, "retry.txt", "three times\n");
    for (const n of [1, 2]) await s.w.report(s.agent(n), "Done.");
    const table = await s.table();
    assert.deepEqual([...table.matchAll(/^Candidate [AB] \((implementer-\d),/gm)].map((row) => row[1]).sort(), ["implementer-1", "implementer-2"]);
    assert.ok(!(await s.inbox()).includes("<agent-result"));
  });

  /** Hai ứng viên đã xong, và cổng của nhóm đang chạy một lệnh kéo dài nửa phút (tới khi file `marker` có mặt). */
  async function judging() {
    const marker = path.join(project(), "go");
    const s = await bench({ declare: { gates: [{ name: "slow", run: `test -f ${marker} || sleep 30` }] } });
    await s.ask(2);
    commit(s.agent(1).cwd, "retry.txt", "three\n");
    commit(s.agent(2).cwd, "retry.txt", "three times\n");
    for (const n of [1, 2]) await s.w.report(s.agent(n), "Done.");
    await until(() => existsSync(path.join(path.dirname(s.agent(1).cwd), "gates", "retry.txt")), "the gate to be running", 4 * TURN_MS);
    /** Chờ mọi việc nền xong; hỏng nếu phải chờ hết lệnh nửa phút. */
    const calm = async () => {
      const started = Date.now();
      await s.w.orchestrator.settled();
      assert.ok(Date.now() - started < 10_000, "the gate command was stopped, not waited for");
    };
    return { ...s, marker, calm };
  }

  it("have the gate command running for them stopped at once when the user halts their owner, and are compared once the owner runs again", async () => {
    const s = await judging();
    await s.w.orchestrator.haltSeats({ session: "lead-2" });
    await s.calm();
    assert.deepEqual([s.gateRuns(1), s.gateRuns(2)], [[], []]);
    // Cổng giờ qua được, nhưng không lệnh nào chạy cho một chủ đang bị dừng.
    writeFileSync(s.marker, "");
    s.w.advance(2 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([s.gateRuns(1), s.gateRuns(2), await s.inbox()], [[], [], ""]);

    s.w.orchestrator.resumeSeats({ session: "lead-2" });
    const table = await s.table();
    assert.deepEqual([...table.matchAll(/^Candidate [AB] \((implementer-\d),/gm)].map((row) => row[1]).sort(), ["implementer-1", "implementer-2"]);
    assert.deepEqual([s.gateRuns(1), s.gateRuns(2)], [["slow pass"], ["slow pass"]]);
    await quiesce(s.w);
  });

  it("have the gate command running for them stopped at once when their owner is closed", async () => {
    const s = await judging();
    await s.w.orchestrator.closeSeat({ session: "lead-2" });
    await s.calm();
    await s.sweep();
    assert.deepEqual([s.gateRuns(1), s.gateRuns(2), s.w.ledger.work.openContests()], [[], [], []]);
  });

  it("reach their owner as ordinary results, with the reason, when tropero cannot compare them after three tries", async () => {
    const s = await bench();
    await s.ask(2);
    // Chỗ của worktree chạy cổng bị một file chiếm: Git không dựng được nó.
    const root = path.dirname(s.agent(1).cwd);
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, "gates"), "in the way\n");
    commit(s.agent(1).cwd, "retry.txt", "three\n");
    commit(s.agent(2).cwd, "retry.txt", "three times\n");
    for (const n of [1, 2]) await s.w.report(s.agent(n), `Candidate ${n} is done.`);
    await until(() => [1, 2].every((n) => s.w.ledger.resultsOf(s.agent(n).id).length === 1), "both results to be recorded", 4 * TURN_MS);
    // Mỗi lần xét hỏng là một lỗi nền có thật, nên ca này tự chạy vòng quét thay vì dùng `sweep` (nó đòi không có lỗi nền nào).
    const retry = async () => {
      s.w.advance(2 * MINUTE);
      await s.w.orchestrator.pump();
      await s.w.orchestrator.settled();
    };
    await until(() => s.w.errors.length === 1, "the first try to fail");
    await retry();
    assert.deepEqual([s.w.errors.length, await s.inbox()], [2, ""], "nothing reaches the owner while tropero may still succeed");
    await until(async () => ((await retry()), (await s.inbox()).includes('<agent-result agent="implementer-2"')), "the results to reach the owner");

    const inbox = await s.inbox();
    assert.match(inbox, /tropero could not compare the candidates for "Retry the login" \(.+\), so no gate verdicts are attached\. Their results follow as ordinary results: compare the branches yourself\./);
    assert.deepEqual([inbox.includes("<candidates "), inbox.includes('<agent-result agent="implementer-1"'), inbox.includes("Candidate 1 is done."), inbox.includes("Candidate 2 is done.")], [false, true, true, true]);
    assert.equal(s.w.errors.length, 3);
    assert.deepEqual(s.w.ledger.check(), []);
  });
});

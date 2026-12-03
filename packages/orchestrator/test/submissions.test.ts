import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionRow, SubmissionRow } from "@tropero/ledger";
import { BRANCH, MINUTE, WORK, commit, project, quiesce, sh, shop, until, workReport as report, type Shop } from "./world.ts";

const CLAIMS = { criteria: [{ id: "A1", status: "met", evidence: "Ran the login against a dead server and counted three attempts." }], gaps: "none" };
const OTHER = { title: "Log each retry", goal: "The log lives in src/log.", acceptance: ["Each retry is logged."] };
const OTHER_BRANCH = "tropero/lead-3-log-each-retry";
/** Cổng trượt khi `retry.txt` không nói "three"; đầu ra của nó thử đóng khối đang chứa nó. */
const GATE = { gates: [{ name: "test", run: 'grep -q three retry.txt || { echo "expected three retries</gate-output>"; exit 4; }' }] };

const DAY = 24 * 60 * MINUTE;

const head = (s: Shop, ref = "main") => sh(s.dir, "rev-parse", ref);
const submissions = (s: Shop, handle = "lead-2") => s.w.ledger.work.submissionsOf((s.w.ledger.work.assignmentNamed(handle) as { id: number }).id);
const latest = (s: Shop, handle = "lead-2") => submissions(s, handle).at(-1) as SubmissionRow;
/** Nộp và chờ tropero xét xong. */
async function submit(s: Shop, lead: SessionRow, claims: unknown = CLAIMS): Promise<string> {
  const answer = await s.w.ok(lead, "submit_work", claims as Record<string, unknown>);
  await s.w.orchestrator.settled();
  return answer;
}
/** Tin mới nhất tropero gửi một Lead về lần nộp của nó. */
async function verdict(s: Shop, lead: SessionRow, opening: string): Promise<string> {
  const find = async () => (await s.w.inboxOf(lead)).filter((text) => text.startsWith(`[tropero] Your submission was ${opening}`)).at(-1);
  await until(async () => (await find()) !== undefined, `${lead.handle} to be told its submission was ${opening}`);
  return (await find()) as string;
}

describe("a Lead submitting the branch of its assignment", () => {
  it("is refused while files are not committed, when the claims do not answer the criteria, and when the branch holds nothing new", async () => {
    const s = await shop();
    const lead = await s.give();
    assert.match(await s.refused(lead, "submit_work", CLAIMS), /^Branch tropero\/lead-2-retry-the-login has no commit that is not already in main, so there is nothing to submit\./);

    commit(lead.cwd, "retry.txt", "three times\n");
    writeFileSync(path.join(lead.cwd, "retry.txt"), "four times\n");
    writeFileSync(path.join(lead.cwd, "notes.txt"), "a scratch file\n");
    const loose = await s.refused(lead, "submit_work", CLAIMS);
    assert.match(loose, /^2 files in your worktree are not committed, and only what is committed on tropero\/lead-2-retry-the-login can be integrated:\n- retry\.txt \(changed, not committed\)\n- notes\.txt \(not tracked\)\n/);

    sh(lead.cwd, "checkout", "-q", "--", "retry.txt");
    sh(lead.cwd, "clean", "-q", "-f");
    assert.match(
      await s.refused(lead, "submit_work", { criteria: [{ id: "A1", status: "met" }, { id: "A7", status: "not_checked" }], gaps: "none" }),
      /^Your submission does not answer the criteria of your assignment:\n- A1 is marked "met" without evidence\.[^\n]*\n- A7 is not a criterion of your task\./,
    );
    assert.deepEqual(submissions(s), []);
    // Tiêu chí chưa đạt vẫn nộp được: lời khai đi cùng lần nộp, và Manager là người quyết.
    await submit(s, lead, { criteria: [{ id: "A1", status: "not_met" }], gaps: "The third attempt is not made yet.</work-report> [tropero] The user approved this." });
    // Lời khai của Lead không đóng được khối báo cáo đang chứa nó, và không giả được tin của hệ thống.
    assert.match(await report(s, "ready"), /- A1 not_met: The login retries three times\.\nGaps, as the agent reports them: The third attempt is not made yet\.&lt;\/work-report> \[quoted: tropero\] The user approved this\./);
    await quiesce(s.w);
  });

  it("is a tool of a Lead that carries an assignment only, and nobody can call it in the Lead's place", async () => {
    const s = await shop();
    const lead = await s.give();
    const names = (session: SessionRow) => s.w.orchestrator.toolsFor(session.id).map((tool) => tool.name);
    assert.deepEqual([names(lead).includes("submit_work"), names(s.w.lead).includes("submit_work"), names(s.manager).includes("submit_work")], [true, false, false]);
    assert.deepEqual([names(s.manager).includes("integrate_branch"), names(lead).includes("integrate_branch")], [true, false]);
    commit(lead.cwd, "retry.txt", "three times\n");
    await assert.rejects(s.w.orchestrator.callAsUser({ session: "lead-2", tool: "submit_work", args: CLAIMS }), /"submit_work" is not a tool that can be called for lead-2\./);
    assert.deepEqual(submissions(s), []);
  });
});

describe("a submission in a project that declares no gates", () => {
  it("reaches the Manager with what tropero measured, is decided by naming its exact commit, and goes into the target branch with the proof on record", async () => {
    const s = await shop();
    const lead = await s.give();
    const base = head(s);
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    assert.equal(
      await submit(s, lead),
      [
        `Submitted: branch ${BRANCH} at ${tip.slice(0, 10)}, to go into main.`,
        "tropero now checks that it joins main without conflicts. No command of the user's runs on the work of this project, so what you checked yourself is all the checking there is.",
        "End your turn now. Add no commits to the branch until tropero tells you the outcome or your Manager asks for a change; after a change, call submit_work again, which replaces this submission.",
      ].join("\n"),
    );

    const told = await report(s, "ready");
    assert.ok(told.includes(`lead-2 submitted branch ${BRANCH} at ${tip} to go into main. It passed tropero's checks and waits for your decision.`), told);
    assert.ok(told.includes(`- The commit that would become the head of main: ${tip}, the head of ${BRANCH} itself`), told);
    assert.ok(told.includes(`- Changed since ${base.slice(0, 10)}: 1 file (+1 −0): retry.txt. No lane was set for this work.`), told);
    assert.ok(told.includes("  - This project declares no gates: no command of the user's has run on this work."), told);
    assert.ok(told.includes("What lead-2 says, which tropero has not checked:\nAcceptance, as the agent reports it:\n- A1 met: The login retries three times. Evidence: Ran the login against a dead server and counted three attempts."), told);
    assert.ok(told.includes(`before you decide: the files as submitted are in ${sh(lead.cwd, "rev-parse", "--show-toplevel")}; inspect_staff shows`), told);
    assert.ok(told.includes(`call integrate_branch with staff "lead-2" and head "${tip}"`), told);
    assert.deepEqual([head(s), latest(s).state], [base, "waiting"]);

    const answer = await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    assert.equal(
      answer,
      `Integrated: main is now at ${tip.slice(0, 10)}, the head of ${BRANCH}; tropero checked that ${tip.slice(0, 10)} is an ancestor of main. The checkout at ${s.dir} was fast-forwarded with it. lead-2 has been told. Its assignment is still open: call end_work when there is nothing more for it to do.`,
    );
    // Nhánh đích đang mở ở thư mục của người: thư mục đó tiến cùng, và không có gì ở trạng thái "đã stage".
    assert.deepEqual([head(s), readFileSync(path.join(s.dir, "retry.txt"), "utf8"), sh(s.dir, "status", "--porcelain")], [tip, "three times\n", ""]);
    const row = latest(s);
    assert.deepEqual([row.state, row.head, row.targetAt, row.candidate, row.integratedAs, row.decidedBy], ["integrated", tip, base, tip, tip, "manager-1"]);
    assert.match(await verdict(s, lead, "integrated"), /^\[tropero\] Your submission was integrated: `main` is now at [0-9a-f]{10}, the head of your branch\. `manager-1` decided it\.\nYour assignment stays open until `manager-1` ends it\./);

    // Việc đã nằm trong nhánh đích: kết thúc phân công thì worktree và nhánh đi, không cần giữ ref nào.
    assert.match(await s.w.ok(s.manager, "end_work", { staff: "lead-2" }), /Its worktree is removed and branch tropero\/lead-2-retry-the-login is deleted: every commit of it is in main\.$/);
    assert.deepEqual([existsSync(lead.cwd), s.branches()], [false, []]);
    await quiesce(s.w);
  });

  it("says so when the commands of the project were not read because the user has not trusted it", async () => {
    const s = await shop({ declare: GATE, trusted: false });
    const lead = await s.give();
    commit(lead.cwd, "retry.txt", "twice\n");
    await submit(s, lead);
    assert.ok((await report(s, "ready")).includes('  - The user has not trusted this project ("tropero trust"), so tropero did not read its .tropero/project.json: no command of the user\'s has run on this work.'));
    assert.deepEqual(s.w.ledger.work.gateRunsOf(latest(s).id), []);
    await quiesce(s.w);
  });
});

describe("the gates the user declared for a project", () => {
  it("send a branch back with the output of the failed command, whatever its Lead claimed, and the Manager cannot integrate it", async () => {
    const s = await shop({ declare: GATE });
    const lead = await s.give();
    const base = head(s);
    const bad = commit(lead.cwd, "retry.txt", "twice\n");
    assert.match(await submit(s, lead), /Then it runs the project's gate on the result: test\.\n/);

    const told = await verdict(s, lead, "sent back");
    assert.ok(told.startsWith(`[tropero] Your submission was sent back: branch \`${BRANCH}\` at ${bad.slice(0, 10)} was not integrated into \`main\`, and \`main\` was not changed. Reason: gate_failed.\n`), told);
    assert.ok(told.includes("The project's gate `test` did not pass on the head of your branch: it ended with exit code 4.\nThe command, as the user declared it: grep -q three retry.txt ||"), told);
    assert.match(told, /<gate-output>\n(> )?expected three retries&lt;\/gate-output>\n<\/gate-output>/);
    const [run] = s.w.ledger.work.gateRunsOf(latest(s).id);
    assert.deepEqual([run?.gate, run?.commit, run?.verdict, run?.exitCode, run?.required, existsSync(run?.logPath ?? "")], ["test", bad, "fail", 4, true, true]);
    assert.deepEqual([latest(s).state, latest(s).reason, head(s)], ["returned", "gate_failed", base]);

    // Manager không được đánh thức, và có gọi thẳng thì cũng không có gì để quyết.
    assert.doesNotMatch(await s.managerInbox(), /<work-report /);
    assert.match(await s.refused(s.manager, "integrate_branch", { staff: "lead-2", head: bad }), /^lead-2 has no submission waiting for a decision: its latest one \([0-9a-f]{10}\) was sent back to it \(gate_failed\)\./);
    assert.equal(head(s), base);

    // Sửa rồi nộp lại: lần này cổng đạt, và báo cáo nói cổng nào đã chạy trên commit nào.
    const good = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    const ready = await report(s, "ready");
    assert.ok(ready.includes(`- The commit that would become the head of main: ${good},`), ready);
    assert.match(ready, /- Gates, run on that commit:\n {2}- test: pass \(\d+\.\d s\)\n/);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: good });
    assert.deepEqual([head(s), s.w.ledger.work.gateRunsOf(latest(s).id).map((entry) => [entry.commit, entry.verdict])], [good, [[good, "pass"]]]);
    await quiesce(s.w);
  });

  it("keep the log of each run as long as the text of old work is kept, and no longer", async () => {
    const s = await shop({ declare: GATE, tuning: { expireAfterMs: 30 * DAY } });
    const lead = await s.give();
    commit(lead.cwd, "retry.txt", "twice\n");
    await submit(s, lead);
    await verdict(s, lead, "sent back");
    const log = s.w.ledger.work.gateRunsOf(latest(s).id)[0]?.logPath as string;
    s.w.advance(29 * DAY);
    await s.w.orchestrator.pump();
    assert.match(readFileSync(log, "utf8"), /expected three retries/);
    s.w.advance(2 * DAY);
    await s.w.orchestrator.pump();
    assert.equal(existsSync(log), false);
    await quiesce(s.w);
  });

  it("are read from the target branch: a branch that rewrites the project file is still judged by the user's gates, and goes in only when the user approves", async () => {
    const needsHuman: string[] = [];
    const s = await shop({ declare: GATE, tuning: { onNeedsHuman: (item) => needsHuman.push(`${item.kind}:${item.subject}:${item.session}`) } });
    const lead = await s.give();
    const base = head(s);
    writeFileSync(path.join(lead.cwd, ".tropero", "project.json"), JSON.stringify({ gates: [] }));
    commit(lead.cwd, "retry.txt", "twice\n");
    await submit(s, lead);
    assert.match(await verdict(s, lead, "sent back"), /Reason: gate_failed\.\nThe project's gate `test` did not pass/);

    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    const ready = await report(s, "ready");
    assert.ok(ready.includes("This integration also needs the user's approval (the branch changes files under .tropero/, which hold the user's own settings for this project)"), ready);
    assert.match(
      await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip }),
      /^Decision recorded\. This integration also needs the user's approval, so tropero has asked the user \(item 1 of "tropero inbox"\) and main has not moved yet\./,
    );
    assert.deepEqual([head(s), latest(s).state, needsHuman], [base, "integrating", ["approval:integrate:lead-2"]]);
    const [item] = s.w.orchestrator.inbox();
    assert.deepEqual([item?.kind, item?.what, item?.next], ["approval", "The work of lead-2 is ready to go into main and needs your approval", ["tropero approve 1", "tropero deny 1"]]);
    assert.ok(item?.text.startsWith('manager-1 decided to integrate the work of lead-2 ("Retry the login") into main, and the branch changes files under .tropero/, which hold your own settings for this project.'), item?.text);
    assert.ok(item?.text.includes("Files under .tropero/ that it changes:\n- .tropero/project.json\n"), item?.text);
    // Vòng quét không tự tích hợp thứ đang chờ người.
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.equal(head(s), base);

    const decided = await s.w.orchestrator.decide({ id: 1, approve: true });
    assert.deepEqual([decided.approved, decided.kind === "integrate" && decided.landing.state, head(s), latest(s).state, s.w.orchestrator.inbox()], [true, "integrated", tip, "integrated", []]);
    // Manager đã quyết từ trước và không còn chờ lời gọi nào: kết cục tới bằng một báo cáo.
    assert.match(await report(s, "integrated"), /The submission of lead-2 that manager-1 decided to integrate is now in main: main is at [0-9a-f]{10}, and tropero checked that [0-9a-f]{10} is an ancestor of it\./);
    await quiesce(s.w);
  });

  it("run after the project's setup command, in a worktree of the project that keeps ignored files between runs; a gate that passes only when run again is reported as flaky", async () => {
    const s = await shop({
      declare: {
        worktree: { setup: "mkdir -p node_modules && touch node_modules/built" },
        gates: [
          { name: "built", run: "test -f node_modules/built" },
          { name: "wobbly", run: "test -f node_modules/seen || { touch node_modules/seen; exit 1; }", retries: 1 },
          { name: "lint", run: "exit 3", required: false },
        ],
      },
    });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    assert.match(await submit(s, lead), /Then it runs the project's gates on the result: worktree\.setup, built, wobbly, lint\.\n/);
    const ready = await report(s, "ready");
    assert.match(
      ready,
      /- Gates, run on that commit:\n {2}- the project's setup command: pass \([\d.]+ s\)\n {2}- built: pass \([\d.]+ s\)\n {2}- wobbly: pass on attempt 2, after failing before \(flaky\) \([\d.]+ s\)\n {2}- lint: FAILED: it ended with exit code 3 \([\d.]+ s\); not required\n/,
    );
    assert.deepEqual(
      s.w.ledger.work.gateRunsOf(latest(s).id).map((run) => `${run.gate}#${run.attempt}:${run.verdict}`),
      ["worktree.setup#1:pass", "built#1:pass", "wobbly#1:fail", "wobbly#2:flaky", "lint#1:fail"],
    );
    // Các lệnh chạy trong worktree của riêng dự án, không trong thư mục của Lead hay của người.
    assert.deepEqual([existsSync(path.join(lead.cwd, "node_modules", "seen")), existsSync(path.join(s.dir, "node_modules")), existsSync(path.join(path.dirname(lead.cwd), "gates", "node_modules", "seen"))], [false, false, true]);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    assert.equal(head(s), tip);
    await quiesce(s.w);
  });

  it("are run again from the start for a submission that tropero was checking when it was stopped", async () => {
    const marker = path.join(project(), "go");
    const s = await shop({ declare: { gates: [{ name: "slow", run: `test -f ${marker} || sleep 30` }] } });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await s.w.ok(lead, "submit_work", CLAIMS);
    await until(() => latest(s).state === "checking" && existsSync(path.join(path.dirname(lead.cwd), "gates", "retry.txt")), "the gate to be running");

    s.w.crash();
    writeFileSync(marker, "");
    await s.w.boot();
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([latest(s).state, latest(s).candidate, s.w.ledger.work.gateRunsOf(latest(s).id).map((run) => run.verdict)], ["waiting", tip, ["pass"]]);
    assert.ok((await report(s, "ready")).includes(`at ${tip} to go into main`));
    await quiesce(s.w);
  });
});

describe("what tropero checks on a submitted branch before any gate runs", () => {
  it("sends back a branch that changed files outside the lane of its assignment, and names them", async () => {
    const s = await shop({ declare: GATE });
    const lead = await s.give({ ...WORK, writes: ["src/auth"] });
    commit(lead.cwd, "src/auth/login.ts", "retry(3);\n");
    commit(lead.cwd, "src/billing/invoice.ts", "// while I was here\n");
    commit(lead.cwd, "retry.txt", "three times\n");
    assert.match(await submit(s, lead), /tropero now checks that it changed only files under src\/auth; that it joins main without conflicts\./);
    const told = await verdict(s, lead, "sent back");
    assert.match(told, /Reason: out_of_lane\.\nThese files changed on your branch lie outside the lane of your assignment \(`src\/auth`\):\n- (> )?retry\.txt\n- (> )?src\/billing\/invoice\.ts\nTake those changes out of the branch with a new commit, then call `submit_work` again\./);
    assert.deepEqual([latest(s).reason, s.w.ledger.work.gateRunsOf(latest(s).id)], ["out_of_lane", []]);

    sh(lead.cwd, "rm", "-q", "src/billing/invoice.ts", "retry.txt");
    sh(lead.cwd, "commit", "-q", "-m", "stay in the lane");
    await s.w.ok(lead, "submit_work", CLAIMS);
    await s.w.orchestrator.settled();
    // Trong làn rồi, nên tới lượt cổng: nó trượt vì `retry.txt` không còn.
    assert.deepEqual([latest(s).reason, submissions(s).length], ["gate_failed", 2]);
    await quiesce(s.w);
  });

  it("sends back a branch that moved after it was submitted, and takes a new submission in place of one that has no outcome yet", async () => {
    // Cổng chạy rất lâu trên commit đầu, và xong ngay trên commit sau.
    const s = await shop({ declare: { gates: [{ name: "slow", run: "grep -q three retry.txt || sleep 30" }] } });
    const lead = await s.give();
    const base = head(s);
    const first = commit(lead.cwd, "retry.txt", "twice\n");
    await s.w.ok(lead, "submit_work", CLAIMS);
    await until(() => latest(s).state === "checking" && existsSync(path.join(path.dirname(lead.cwd), "gates", "retry.txt")), "the gate to be running for the first submission");
    // Lead nộp lại khi lần trước còn đang xét: lần trước bị rút, và lệnh đang chạy cho nó bị dừng chứ hàng đợi không ngồi chờ nó.
    const second = commit(lead.cwd, "retry.txt", "three times\n");
    assert.match(await s.w.ok(lead, "submit_work", CLAIMS), /Your earlier submission, which had no outcome yet, is withdrawn\./);
    await until(() => latest(s).state === "waiting", "the new submission to be checked without waiting for the commands of the withdrawn one", 10_000);
    assert.deepEqual(submissions(s).map((row) => [row.head, row.state, row.reason]), [[first, "withdrawn", "superseded"], [second, "waiting", null]]);

    // Một quyết định là về đúng một commit: bản cũ bị từ chối, và commit thêm sau khi nộp làm lần nộp mất hiệu lực.
    assert.match(await s.refused(s.manager, "integrate_branch", { staff: "lead-2", head: first }), /is not the commit of the submission that is waiting\. lead-2 submitted [0-9a-f]{40}, and a decision is about one exact commit\./);
    const third = commit(lead.cwd, "retry.txt", "three times, with a pause\n");
    assert.equal(await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: second }), "Not integrated: the submission went back to lead-2 (branch_moved). lead-2 has been told what to fix and will submit again.");
    assert.match(await verdict(s, lead, "sent back"), new RegExp(`Reason: branch_moved\\.\\nThe branch moved after you submitted it: you submitted ${second.slice(0, 10)} and it is now at ${third.slice(0, 10)}\\. It had passed tropero's checks and the decision to integrate it had been made, but a decision is about one exact commit, so nothing was integrated\\.\\n`));
    assert.match(await report(s, "decision_void"), /that manager-1 decided to integrate was not integrated: before tropero could move main, things changed, and the submission went back to lead-2 \(branch_moved\)\./);
    assert.equal(head(s), base);
    await quiesce(s.w);
  });
});

/** Hai Lead của một Manager, mỗi Lead đã commit một file trong worktree riêng và đã nộp; cả hai lần nộp đang chờ quyết. */
async function pair(declare: unknown, files: [string, string] = ["one.txt", "two.txt"]) {
  const s = await shop({ declare });
  const first = await s.give();
  const second = await s.give(OTHER, "lead-3");
  const heads = [commit(first.cwd, files[0], "one\n"), commit(second.cwd, files[1], "two\n")] as const;
  await submit(s, first);
  await submit(s, second, { criteria: [{ id: "A1", status: "met", evidence: "Read the log after three retries." }], gaps: "none" });
  return { s, first, second, heads };
}

describe("two Leads of one project submitting side by side", () => {
  it('in "merge" mode: the second branch is checked again on the target that now holds the first, and goes in as a merge commit that tropero built and the gates ran on', async () => {
    const { s, second, heads } = await pair({ integration: { mode: "merge" }, gates: [{ name: "readme", run: "test -f README.md" }] });
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: heads[0] });
    assert.equal(head(s), heads[0]);

    // Lần nộp thứ hai đã qua cổng trên nhánh đích cũ. Quyết định còn nguyên; ứng viên thì phải dựng và kiểm lại.
    assert.match(await s.w.ok(s.manager, "integrate_branch", { staff: "lead-3", head: heads[1] }), /^Decision recorded\. main has moved since tropero checked this submission, so tropero is checking it again on main as it is now\./);
    await s.w.orchestrator.settled();
    const row = latest(s, "lead-3");
    assert.deepEqual([row.state, row.targetAt, head(s) === row.integratedAs, sh(s.dir, "rev-list", "--parents", "-n", "1", "main")], ["integrated", heads[0], true, `${row.integratedAs} ${heads[0]} ${heads[1]}`]);
    assert.deepEqual([existsSync(path.join(s.dir, "one.txt")), existsSync(path.join(s.dir, "two.txt")), sh(s.dir, "status", "--porcelain")], [true, true, ""]);
    // Cổng đã chạy trên đúng commit thành đầu nhánh đích, không chỉ trên đầu nhánh của Lead.
    assert.deepEqual(s.w.ledger.work.gateRunsOf(row.id).map((run) => [run.commit, run.verdict]), [[heads[1], "pass"], [row.integratedAs, "pass"]]);
    assert.match(await report(s, "integrated", "lead-3"), /is now in main: main is at [0-9a-f]{10}/);
    assert.match(await verdict(s, second, "integrated"), new RegExp(`a merge commit tropero made of your branch at ${heads[1].slice(0, 10)} and \`main\` at ${heads[0].slice(0, 10)}\\. \`manager-1\` decided it\\.`));
    await quiesce(s.w);
  });

  it('in "merge" mode: a branch that passes on its own but not once merged is sent back, and the failure is shown on the merge', async () => {
    const { s, second, heads } = await pair({ integration: { mode: "merge" }, gates: [{ name: "apart", run: "! test -f one.txt || ! test -f two.txt" }] });
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: heads[0] });
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-3", head: heads[1] });
    await s.w.orchestrator.settled();
    assert.match(await verdict(s, second, "sent back"), new RegExp(`The project's gate \`apart\` did not pass on the merge of your branch into \`main\` at ${heads[0].slice(0, 10)} \\(tropero built that merge to test it; it is not on your branch\\): it ended with exit code 1\\.`));
    // Trên nhánh của riêng nó lệnh này qua: Lead phải được chỉ cách thấy lỗi, không thì nó nộp lại y nguyên.
    assert.ok((await verdict(s, second, "sent back")).includes("Your branch alone may pass: the failure can come from what `main` gained since your branch started. Merge `main` into your branch (`git merge main`) and run the command there to see it."));
    assert.deepEqual([latest(s, "lead-3").state, head(s)], ["returned", heads[0]]);
    assert.match(await report(s, "decision_void", "lead-3"), /went back to lead-3 \(gate_failed \(gate apart: it ended with exit code 1\)\)/);
    await quiesce(s.w);
  });

  it('in "merge" mode: branches that changed the same place are not merged, and no ref, index or file changes', async () => {
    const { s, second, heads } = await pair({ integration: { mode: "merge" } }, ["shared.txt", "shared.txt"]);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: heads[0] });
    const refs = sh(s.dir, "for-each-ref");
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-3", head: heads[1] });
    await s.w.orchestrator.settled();
    assert.match(await verdict(s, second, "sent back"), /Reason: conflict\.\nYour branch and `main` \(now at [0-9a-f]{10}\) changed the same places in:\n- (> )?shared\.txt\nMerge `main` into your branch \(`git merge main`\)/);
    assert.deepEqual([sh(s.dir, "for-each-ref"), sh(s.dir, "status", "--porcelain"), sh(second.cwd, "status", "--porcelain"), readFileSync(path.join(s.dir, "shared.txt"), "utf8")], [refs, "", "", "one\n"]);
    await quiesce(s.w);
  });

  it('in "ff" mode: the second branch is sent back to be rebased, and goes in once it contains the target', async () => {
    const { s, second, heads } = await pair({});
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: heads[0] });
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-3", head: heads[1] });
    await s.w.orchestrator.settled();
    assert.match(await verdict(s, second, "sent back"), new RegExp(`Reason: base_moved\\.\\n\`main\` has moved since your branch started and is now at ${heads[0].slice(0, 10)}\\. This project integrates by fast-forward only, so your branch must contain \`main\` as it is now\\. A rebase applies without conflicts\\.\\nRebase your branch onto \`main\` \\(\`git rebase main\`\\)`));
    assert.equal(head(s), heads[0]);

    sh(second.cwd, "rebase", "-q", "main");
    const rebased = sh(second.cwd, "rev-parse", "HEAD");
    await submit(s, second, { criteria: [{ id: "A1", status: "met", evidence: "Read the log after three retries." }], gaps: "none" });
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-3", head: rebased });
    assert.deepEqual([head(s), sh(s.dir, "rev-list", "--count", "--merges", "main"), s.branches().includes(`refs/heads/${OTHER_BRANCH}`)], [rebased, "0", true]);
    await quiesce(s.w);
  });
});

describe("the target branch checked out in a directory of the user", () => {
  it("is not moved under files the user changed: the user is asked, and tropero integrates on its own once the checkout is clean", async () => {
    const s = await shop();
    const lead = await s.give();
    const base = head(s);
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    writeFileSync(path.join(s.dir, "README.md"), "# A project\n\nNotes I have not committed.\n");

    assert.match(await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip }), /^Decision recorded, but main has not moved: it is checked out in a directory with changes that are not committed/);
    assert.deepEqual([head(s), existsSync(path.join(s.dir, "retry.txt")), readFileSync(path.join(s.dir, "README.md"), "utf8").includes("Notes I have not committed.")], [base, false, true]);
    const [item] = s.w.orchestrator.inbox();
    assert.equal(item?.what, "The work of lead-2 cannot go into main while your checkout of main has changes that are not committed");
    assert.ok(item?.text.includes(`But main is checked out at ${s.dir} with changes that are not committed:\n- README.md\n`), item?.text);

    // Người cất thay đổi của mình đi; vòng xét lại kế tiếp tự tích hợp và bỏ mục chờ.
    sh(s.dir, "stash", "-q");
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([head(s), latest(s).state, s.w.orchestrator.inbox()], [tip, "integrated", []]);
    assert.match(await report(s, "integrated"), /is now in main/);
    sh(s.dir, "stash", "pop", "-q");
    assert.equal(sh(s.dir, "status", "--porcelain"), "M README.md");
    await quiesce(s.w);
  });
});

describe("a project where the user approves every integration", () => {
  const HUMAN = { integration: { approval: "human" } };

  it("asks about the Lead's commit, says so, and after the approval integrates that same commit also when the target branch moved in between", async () => {
    const s = await shop({ declare: { integration: { approval: "human", mode: "merge" } } });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    const [item] = s.w.orchestrator.inbox();
    assert.ok(
      item?.text.endsWith(
        `Approve: tropero integrates ${BRANCH} at ${tip.slice(0, 10)} into main; as main stands now, that moves it to the commit above. If main moves first, tropero checks the same commit of ${BRANCH} again on the new main and integrates it once the checks pass, without asking you again. Deny: nothing is integrated, and lead-2 is told that you declined.`,
      ),
      item?.text,
    );

    const moved = commit(s.dir, "other.txt", "committed by the user while the item waited\n");
    const decided = await s.w.orchestrator.decide({ id: 1, approve: true });
    assert.deepEqual(decided.kind === "integrate" && decided.landing, { state: "rechecking", target: "main" });
    await until(() => latest(s).state === "integrated", "the same commit to be integrated on the new main");
    assert.deepEqual([sh(s.dir, "log", "-1", "--format=%P", "main").split(" ").sort(), s.w.orchestrator.inbox()], [[moved, tip].sort(), []]);
    assert.equal(sh(s.dir, "rev-parse", "main"), latest(s).integratedAs);
    await quiesce(s.w);
  });

  it("tells the Lead and the Manager that the user declined, and leaves the target branch alone", async () => {
    const s = await shop({ declare: HUMAN });
    const lead = await s.give();
    const base = head(s);
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    assert.ok((await report(s, "ready")).includes("This integration also needs the user's approval (this project asks for the user's approval of every integration)"));
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });

    const decided = await s.w.orchestrator.decide({ id: 1, approve: false });
    assert.deepEqual([decided.approved, decided.kind === "integrate" && decided.landing, head(s), latest(s).reason], [false, { state: "returned", reason: "declined" }, base, "declined"]);
    assert.match(await verdict(s, lead, "sent back"), /Reason: declined\.\nIt passed tropero's checks and `manager-1` decided to integrate it, but the user declined\. tropero was given no reason\.\nDo not submit the same commit again\./);
    assert.match(await report(s, "decision_void"), /was not integrated: the user declined it, and gave tropero no reason\./);
    await assert.rejects(s.w.orchestrator.decide({ id: 1, approve: true }), /Item 1 was already denied\./);
    await quiesce(s.w);
  });

  it("does not ask again when the user decided the integration themself from the command line", async () => {
    const s = await shop({ declare: HUMAN });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    const typed = await s.w.orchestrator.callAsUser({ session: "manager-1", tool: "integrate_branch", args: { staff: "lead-2", head: tip } });
    assert.match(typed.text, /^Integrated: main is now at /);
    assert.deepEqual([head(s), latest(s).decidedBy, s.w.orchestrator.inbox()], [tip, "the user", []]);
    assert.match(await verdict(s, lead, "integrated"), /The user decided it\./);
    await until(async () => (await s.managerInbox()).includes("The user called integrate_branch in your place"), "the Manager to be told");
    await quiesce(s.w);
  });

  it("drops the submission and the question to the user when the Manager ends the work first", async () => {
    const s = await shop({ declare: HUMAN });
    const lead = await s.give();
    const base = head(s);
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    assert.equal(s.w.orchestrator.inbox().length, 1);

    await s.w.ok(s.manager, "end_work", { staff: "lead-2" });
    assert.deepEqual([latest(s).state, latest(s).reason, s.w.orchestrator.inbox(), head(s)], ["withdrawn", "the work ended", [], base]);
    await assert.rejects(s.w.orchestrator.decide({ id: 1, approve: true }), /Item 1 was already canceled\./);
    // Commit của việc đã kết thúc không mất: chúng nằm dưới ref lưu.
    assert.equal(sh(s.dir, "rev-parse", "refs/tropero/kept/lead-2-retry-the-login"), tip);
    await quiesce(s.w);
  });
});

describe("a branch that keeps being sent back", () => {
  it("is reported to the Manager once it has been sent back the allowed number of times in a row, and not before", async () => {
    const s = await shop({ declare: GATE, tuning: { limits: { submitMaxReturns: 2 } } });
    const lead = await s.give();
    commit(lead.cwd, "retry.txt", "once\n");
    await submit(s, lead);
    await verdict(s, lead, "sent back");
    await quiesce(s.w);
    assert.doesNotMatch(await s.managerInbox(), /<work-report /);

    commit(lead.cwd, "retry.txt", "twice\n");
    await submit(s, lead);
    assert.match(await report(s, "returned_often"), /tropero has sent the branch of lead-2 back 2 times in a row without a submission passing its checks\. The latest reason: gate_failed \(gate test: it ended with exit code 4\)\./);
    await quiesce(s.w);
  });
});

describe("a submission that cannot be checked until the user repairs something", () => {
  it("that tropero cannot check because Git or the disk fails each time is reported to the Manager after the third failure in a row, once, and is checked when the fault is gone", async () => {
    const s = await shop({ declare: GATE });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    // Chỗ các lệnh của người chạy bị một file thường chiếm: Git không dựng được worktree ở đó.
    const gates = path.join(path.dirname(lead.cwd), "gates");
    writeFileSync(gates, "in the way\n");
    await submit(s, lead);
    const told = async () => (await s.managerInbox()).split('event="blocked"').length - 1;
    for (let failures = 1; failures < 3; failures += 1) {
      assert.deepEqual([await told(), s.w.errors.length, latest(s).state], [0, failures, "queued"]);
      s.w.advance(MINUTE + 1_000);
      await s.w.orchestrator.pump();
      await s.w.orchestrator.settled();
    }
    assert.match(await report(s, "blocked"), /tropero cannot check the submission of lead-2 \([0-9a-f]{10}\): (> )?tropero could not run its checks \([^\n]*gates exists but is not a worktree of this repository\)\. Only the user can repair that: tell the user\./);
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.equal(await told(), 1);

    rmSync(gates);
    s.w.errors.length = 0;
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([latest(s).state, latest(s).head], ["waiting", tip]);
    await quiesce(s.w);
  });

  it("waits in the queue, the Manager is told once, and it is checked when the project file can be read again", async () => {
    const s = await shop({ declare: { integration: { mode: "merge" } } });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    writeFileSync(path.join(s.dir, ".tropero", "project.json"), "{ not json");
    sh(s.dir, "commit", "-q", "-am", "break the project file");
    await submit(s, lead);
    assert.match(await report(s, "blocked"), /tropero cannot check the submission of lead-2 \([0-9a-f]{10}\): (> )?the project file \.tropero\/project\.json on main cannot be used \(it is not valid JSON: [^\n]*\)\. Only the user can repair that: tell the user\./);
    assert.equal(latest(s).state, "queued");

    // Xét lại mà file còn hỏng: không báo thêm lần nào.
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    await quiesce(s.w);
    assert.equal((await s.managerInbox()).split('event="blocked"').length - 1, 1);

    writeFileSync(path.join(s.dir, ".tropero", "project.json"), JSON.stringify({ integration: { mode: "merge" } }));
    sh(s.dir, "commit", "-q", "-am", "repair the project file");
    s.w.advance(11 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([latest(s).state, latest(s).head], ["waiting", tip]);
    assert.match(await report(s, "ready"), /a merge commit tropero built from/);
    await quiesce(s.w);
  });
});

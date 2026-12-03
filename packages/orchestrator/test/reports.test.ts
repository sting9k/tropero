import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { renderAudit } from "@tropero/orchestrator";
import { ASKED, BRANCH, MINUTE, WORK, busy, commit, quiesce, reply, repo, sh, shop, until, workReport, type Shop } from "./world.ts";

const CLAIMS = { criteria: [{ id: "A1", status: "met", evidence: "Ran the login against a dead server and counted three attempts." }], gaps: "none" };
const SINCE = "What tropero has on record since ";
const OTHER = { title: "Log each retry", goal: "The log lives in src/log.", acceptance: ["Each retry is logged."] };
/** Dòng về lead-2 trong danh sách việc đang đứng, khi lần nộp `head` của nó chờ Manager quyết. */
const waits = (head: string) => `- lead-2: work "Retry the login" on branch ${BRANCH}, submission ${head.slice(0, 10)} passed tropero's checks and waits for your decision.`;
const reports = async (s: Shop, event: string) => (await s.managerInbox()).split(`event="${event}"`).length - 1;
/** Một vòng quét đầy đủ, rồi chờ mọi việc nó xếp ra chạy xong. */
async function sweep(s: Shop): Promise<void> {
  await s.w.orchestrator.pump();
  await quiesce(s.w);
}
async function submit(s: Shop, lead: SessionRow): Promise<void> {
  await s.w.ok(lead, "submit_work", CLAIMS);
  await s.w.orchestrator.settled();
}

describe("a report to the Manager about work it gave", () => {
  it("states once what happened since the Manager last read about that work: the user's own words to the Lead, what the Lead delegated and what came back, the branch, the tokens", async () => {
    const s = await shop();
    const lead = await s.give();
    await s.w.say("Also log each attempt.", lead);
    const scout = await s.w.delegate("scout", "Find the login", reply("FOUND"), {}, lead);
    await s.w.report(scout, "The login is in src/auth/login.ts.", "partial");
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);

    const first = await workReport(s, "ready");
    const facts = first.slice(first.indexOf(SINCE));
    assert.match(facts, /^What tropero has on record since this work was given, [^\n]+ ago:\n- The user said this to lead-2 directly, which you have not seen\. tropero copied it unchanged\./);
    // Chỉ lời nói thẳng với Lead: lời người nói với Manager thì Manager đã nghe.
    assert.match(facts, /\n<user-messages ref="intent:\d+">\nAlso log each attempt\.\n<\/user-messages>\n/);
    assert.equal(facts.includes(ASKED), false, facts);
    assert.match(facts, /\n- lead-2 gave 1 task to agents, and 1 result came back\. Each is the agent's own account; read one with read_evidence:\n {2}- result:scout-1#\d+: scout-1 \(scout\) "Find the login", partial; it says this is missing: Not finished\.\n/);
    assert.ok(facts.includes(`\n- Branch ${BRANCH} is at ${tip.slice(0, 10)}, 1 commit ahead of main; nothing in its worktree is uncommitted.\n`), facts);
    assert.match(facts, /\n- Tokens: lead-2 and its agents have used 0 of the 20\.0M tokens allowed for this tree\.\n$/);

    // Báo cáo sau bắt đầu từ chỗ Manager đã đọc: không kể lại lời và kết quả cũ.
    commit(lead.cwd, "retry.txt", "three times, with a pause\n");
    await submit(s, lead);
    await workReport(s, "ready");
    await quiesce(s.w);
    const second = (await s.managerInbox()).split(SINCE).at(-1) as string;
    assert.match(second, /^the last report about this work that reached you, [^\n]+ ago:\n- The user has said nothing to lead-2 directly\.\n- lead-2 gave no task to an agent, and no result came back\.\n- Branch [^\n]+ is at [0-9a-f]{10}, 2 commits ahead of main; /);
  });

  it("is written once when a Lead has sat idle with work that is not integrated, and again only after the Lead has taken another turn", async () => {
    const s = await shop({ tuning: { limits: { idleReportSeconds: 600 } } });
    const lead = await s.give();
    await sweep(s);
    s.w.advance(9 * MINUTE);
    await sweep(s);
    assert.equal(await reports(s, "idle"), 0, "not before the time is up");
    s.w.advance(2 * MINUTE);
    await sweep(s);
    const told = await workReport(s, "idle");
    assert.match(told, /lead-2 stopped working 11m ago with its work not integrated: it is not in a turn, no agent is working for it, and nothing submitted yet\.\ntropero does not know why it stopped\./);
    assert.ok(told.includes(SINCE), "the facts since the work was given come with it");

    // Cùng một quãng rảnh, kể cả sau khi tiến trình dựng lại: không báo lần hai.
    s.w.advance(30 * MINUTE);
    await sweep(s);
    s.w.crash();
    await s.w.boot();
    await sweep(s);
    s.w.advance(30 * MINUTE);
    await sweep(s);
    assert.equal(await reports(s, "idle"), 1);

    // Lead chạy thêm một lượt rồi lại đứng yên: một quãng rảnh mới.
    await s.w.say("Any progress?", lead);
    await sweep(s);
    s.w.advance(11 * MINUTE);
    await sweep(s);
    assert.equal(await reports(s, "idle"), 2);
  });

  it("is not written for an idle Lead while an agent still works for it, while its submission waits, or when everything on its branch is integrated", async () => {
    const s = await shop({ tuning: { limits: { idleReportSeconds: 600 } } });
    const lead = await s.give();
    const idleFor = async (minutes: number) => {
      await sweep(s);
      s.w.advance(minutes * MINUTE);
      await sweep(s);
    };
    const scout = await s.w.delegate("scout", "Find the login", busy("FOUND", 1_500), {}, lead);
    await idleFor(11);
    assert.equal(await reports(s, "idle"), 0, "an agent is at work");

    await s.w.report(scout, "The login is in src/auth/login.ts.");
    await until(() => s.w.ledger.openRequests().length === 0, "the task of the agent to end with its turn");
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    await idleFor(11);
    assert.equal(await reports(s, "idle"), 0, "its submission waits for the Manager");

    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    await s.w.orchestrator.settled();
    await idleFor(11);
    assert.equal(await reports(s, "idle"), 0, "nothing on its branch is left to integrate");

    // Nhánh đi tiếp sau lần tích hợp mà Lead không nộp: lại có thứ chưa vào nhánh đích.
    commit(lead.cwd, "retry.txt", "three times, with a pause\n");
    await s.w.say("One more change is in.", lead);
    await idleFor(11);
    assert.match(await workReport(s, "idle"), new RegExp(`no agent is working for it, and submission ${tip.slice(0, 10)} integrated\\.`));
  });

  it("is written once when the tree of a Lead reaches its token limit and once when its session is lost, and one message about both states the facts once", async () => {
    const s = await shop({ tuning: { limits: { treeMaxTokens: 20_000 } } });
    const lead = await s.give();
    await s.w.say(`[[tokens:21000]] ${reply("NOTED")}`, lead);
    const getSession = s.w.host.getSession.bind(s.w.host);
    s.w.host.getSession = async (id) => (id === lead.hostSessionId ? null : getSession(id));
    s.w.host.simulateDisconnect();
    s.w.host.simulateReconnect();
    await s.w.runtime.reconcile();
    await sweep(s);

    const budget = await workReport(s, "budget");
    assert.match(budget, /The tree of lead-2 has reached its token limit: lead-2 and its agents have used 21k of the 20k tokens allowed for this tree\. tropero stopped every agent in the tree, and lead-2 cannot start or continue agents until the limit is raised\./);
    assert.match(budget, /Only the user can raise the limit, with "tropero budget lead-2 --add <tokens>"\./);
    const unwell = await workReport(s, "unwell");
    assert.match(unwell, /lead-2 cannot carry on as it is: its session is gone from the agent host\. Its worktree and its branch are untouched, and messages for it are kept\.\nThe user has been advised to give it a fresh session with "tropero renew lead-2"/);
    const message = (await s.w.inboxOf(s.manager)).find((text) => text.includes('event="budget"')) as string;
    assert.ok(message.includes('event="unwell"'), "both reports travel in one message");
    assert.equal(message.split(SINCE).length - 1, 1, message);

    // Vẫn tình trạng đó ở các vòng quét sau, và sau khi tiến trình dựng lại: không báo lại.
    await sweep(s);
    s.w.crash();
    await s.w.boot();
    s.w.host.simulateDisconnect();
    s.w.host.simulateReconnect();
    await s.w.runtime.reconcile();
    await sweep(s);
    assert.deepEqual([await reports(s, "budget"), await reports(s, "unwell")], [1, 1]);
  });
});

describe("what a Manager can read about the work it gave", () => {
  it("list_staff names each Lead's work, its branch and where its submission stands, and the user sees the same from outside; inspect_staff shows the work as it was written, every submission and what the user's commands said", async () => {
    const gate = { gates: [{ name: "test", run: 'grep -q three retry.txt || { echo "expected three retries"; exit 4; }' }] };
    const s = await shop({ declare: gate });
    await s.w.ok(s.manager, "delegate_work", { ...WORK, constraints: ["Do not change the public API."], writes: ["src/auth", "retry.txt"] });
    // Worktree còn đang dựng: chưa có ghế nào, nhưng việc đã giao phải thấy được.
    assert.match(await s.w.ok(s.manager, "list_staff"), /^You supervise no session right now\.[^\n]*\n- lead-2 is not open yet: tropero is setting up the worktree for "Retry the login", given [^\n]+ ago\.$/);
    /** Việc đã giao như `tropero status` đọc nó, bỏ tuổi. */
    const outside = () => s.w.orchestrator.workOverview().map((project) => ({ ...project, work: project.work.map(({ ageMs: _, path: __, ...work }) => work) }));
    const row = { lead: "lead-2", title: "Retry the login", branch: BRANCH, target: "main" };
    assert.deepEqual(outside(), [{ project: path.join(s.dir, ".git"), work: [{ ...row, state: "preparing", submission: null, standing: "nothing submitted yet" }], queue: [] }]);
    await s.w.orchestrator.settled();
    const lead = s.w.ledger.findSessionByHandle("lead-2") as SessionRow;
    await s.w.host.waitForTurn(lead.hostSessionId, 2_000);
    assert.match(await s.w.ok(s.manager, "list_staff"), new RegExp(`^- lead-2 \\(Lead\\) in [^\\n]*; work "Retry the login" on branch ${BRANCH}, nothing submitted yet`, "m"));

    const failed = commit(lead.cwd, "retry.txt", "once\n");
    await submit(s, lead);
    const passed = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    assert.match(await s.w.ok(s.manager, "list_staff"), new RegExp(`; work "Retry the login" on branch ${BRANCH}, submission ${passed.slice(0, 10)} passed tropero's checks and waits for your decision`));
    // Người đứng ngoài đọc cùng điều đó, không bằng giọng nói với Manager, và thấy thư mục Lead đang làm.
    assert.equal(s.w.orchestrator.workOverview()[0]?.work[0]?.path, lead.cwd);
    assert.deepEqual(outside(), [
      { project: path.join(s.dir, ".git"), work: [{ ...row, state: "open", submission: { head: passed, state: "waiting", reason: null }, standing: `submission ${passed.slice(0, 10)} passed tropero's checks and waits for the Manager's decision` }], queue: [] },
    ]);

    const shown = await s.w.ok(s.manager, "inspect_staff", { staff: "lead-2" });
    const work = (shown.split("\n\n# Its work\n")[1] as string).split("\n\n# ")[0] as string;
    assert.equal(
      work.replaceAll(/\d+[sm] ago/g, "T ago").replaceAll(/\(\d+\.\d s\)/g, "(T)"),
      [
        `"Retry the login", given by manager-1 T ago. Branch ${BRANCH}, to go into main; worktree ${sh(lead.cwd, "rev-parse", "--show-toplevel")}.`,
        "Goal, as it was written for lead-2:",
        "The retry lives in src/auth.",
        "Acceptance criteria:",
        "- A1: The login retries three times.",
        "Lane: src/auth, retry.txt.",
        "Submissions:",
        `- ${failed}, submitted T ago: returned (gate_failed)`,
        `- ${passed}, submitted T ago: passed tropero's checks, waits for a decision`,
        `What the user's commands said about ${passed.slice(0, 10)}, run on the commit ${passed.slice(0, 10)}:`,
        "- test: pass (T)",
      ].join("\n"),
    );
    await quiesce(s.w);
  });

  it("tropero audit of a result under such a Lead shows the work between the user's words and the task", async () => {
    const s = await shop();
    const lead = await s.give();
    const scout = await s.w.delegate("scout", "Find the login", reply("FOUND"), {}, lead);
    await s.w.report(scout, "The login is in src/auth/login.ts.");
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
    await s.w.orchestrator.settled();

    const ref = s.w.ledger.resultsOf(scout.id).map((result) => `result:scout-1#${result.index}`)[0] as string;
    const sections = renderAudit(s.w.orchestrator.auditOf(ref)).split("\n\n# ");
    assert.deepEqual(sections.slice(1).map((section) => section.split("\n")[0]), [
      "The session the user spoke to",
      "What the user said",
      "The work manager-1 gave lead-2",
      'Step 1: lead-2 gave scout-1 the task "Find the login"',
    ]);
    assert.match(sections[2] as string, new RegExp(`\\[message 1 of 1, said to manager-1\\]\\n {2}${ASKED}$`));
    const stamp = "\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\dZ";
    assert.match(
      sections[3] as string,
      new RegExp(
        [
          `^The work manager-1 gave lead-2\\n"Retry the login", given ${stamp}; still open\\. Branch ${BRANCH}, to go into main\\.`,
          "The goal, as manager-1 wrote it:\\n  The retry lives in src/auth\\.",
          "Acceptance:\\n- A1: The login retries three times\\.",
          "No lane was set: it may change any file of the project\\.",
          "The user's words to manager-1 that tropero passed down with it: intent:\\d+\\. lead-2 received them unchanged, and every task it gives carries them\\.",
          `Submissions of lead-2:\\n- ${stamp} ${tip}: integrated as ${tip}, decided by manager-1$`,
        ].join("\\n"),
      ),
    );
    await quiesce(s.w);
  });
});

describe("the work of a project when its Manager changes", () => {
  it("is listed in the handover of a Manager given a fresh session, with what waits for the user; the Manager decides on it as before, and its next report starts from the last one it read", async () => {
    const s = await shop();
    const lead = await s.give();
    const first = commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    await workReport(s, "ready");
    const other = await s.give(OTHER, "lead-3");
    writeFileSync(path.join(other.cwd, "notes.txt"), "what I found\n");
    await s.w.ok(s.manager, "end_work", { staff: "lead-3" });
    // Một dự án khác cũng có việc đã kết thúc đang chờ người: nó không thuộc về Manager này.
    const elsewhere = await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: repo() });
    await s.w.say(ASKED, elsewhere);
    await s.w.ok(elsewhere, "delegate_work", WORK);
    await s.w.orchestrator.settled();
    const far = s.w.ledger.findSessionByHandle("lead-4") as SessionRow;
    await s.w.host.waitForTurn(far.hostSessionId, 2_000);
    writeFileSync(path.join(far.cwd, "notes.txt"), "what I found\n");
    assert.match(await s.w.ok(elsewhere, "end_work", { staff: "lead-4" }), /item 2 of "tropero inbox"/);
    await quiesce(s.w);

    await s.w.orchestrator.renewSeat({ session: "manager-1", note: false });
    const fresh = s.w.ledger.getSession(s.manager.id) as SessionRow;
    assert.notEqual(fresh.hostSessionId, s.manager.hostSessionId);
    const standing = (s.promptOf(fresh).split("\n# Work given in this project that is not finished\n")[1] as string).split("\n\n# ")[0] as string;
    assert.equal(
      standing,
      [
        "From tropero's records, as it stands now. It is yours to supervise and to decide. inspect_staff shows each Lead in full: the user's words that went with its work, the work as it was written, and every submission.",
        waits(first),
        '- lead-3 is closed and its work "Log each retry" has ended; tropero has not removed its worktree yet (branch tropero/lead-3-log-each-retry).',
        '- Waiting for the user, as item 1 of "tropero inbox": Removing the worktree of lead-3 would delete files that exist nowhere else.',
      ].join("\n"),
    );

    // Phân công, lần nộp và con trỏ không đi theo phiên host: báo cáo kế tiếp tới phiên mới, và kể từ báo cáo ghế này đã đọc.
    const second = commit(lead.cwd, "retry.txt", "three times, with a pause\n");
    await submit(s, lead);
    const told = await workReport(s, "ready");
    assert.match(told.slice(told.indexOf(SINCE)), /^What tropero has on record since the last report about this work that reached you, /);
    await s.w.ok(s.manager, "integrate_branch", { staff: "lead-2", head: second });
    await s.w.orchestrator.settled();
    assert.equal(sh(s.dir, "rev-parse", "main"), second);
    await quiesce(s.w);
  });

  it("stays with the project when its Manager is closed: closing lists it, and the next Manager is handed it in one message, then the report nobody read with everything since the work was given", async () => {
    const s = await shop();
    const lead = await s.give();
    await s.w.say("Also log each attempt.", lead);
    commit(lead.cwd, "retry.txt", "three times\n");
    await submit(s, lead);
    assert.ok((await workReport(s, "ready")).includes("Also log each attempt."), "manager-1 was told what the user said to the Lead");
    await quiesce(s.w);

    // Từ đây manager-1 không đọc gì nữa: tin tới phiên của nó rồi rơi.
    const deliver = s.w.host.deliver.bind(s.w.host);
    s.w.host.deliver = async (to, delivery) => (to === s.manager.hostSessionId ? { accepted: true } : deliver(to, delivery));
    const tip = commit(lead.cwd, "retry.txt", "three times, with a pause\n");
    await submit(s, lead);
    await until(() => s.w.ledger.unconfirmedMessages(s.manager.id).length === 1, "the second report to be on its way to manager-1");

    const closed = await s.w.orchestrator.closeSeat({ session: "manager-1" });
    assert.deepEqual([closed.standing, s.stateOf("lead-2"), closed.staff, closed.staffNow], [[waits(tip)], "open", ["lead-2"], null]);
    await quiesce(s.w);

    const next = await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: s.dir });
    await until(async () => (await s.w.inboxOf(next)).length === 2, "manager-2 to be handed the work and the report");
    const [handed, report] = await s.w.inboxOf(next);
    assert.equal(
      (handed as string).split("\n\n<tropero-message ")[0],
      [
        "[tropero] Automated system notice. You are `manager-2`, the new Manager of this project. The Manager before you gave work that is not finished. It is yours now: its Leads answer to you, reports about it come to you, and you decide what is integrated. Where it stands, from tropero's own records:",
        waits(tip),
        "You have heard nothing the user said about this work. Before you decide anything about a Lead's work, read it with inspect_staff: it shows the user's own words that went with the work, the work as it was written, and every submission.",
      ].join("\n"),
    );
    // manager-2 chưa đọc báo cáo nào: khối dữ kiện của nó kể từ lúc giao việc, gồm cả lời người mà manager-1 đã được kể.
    const facts = (report as string).slice((report as string).indexOf(SINCE));
    assert.match(report as string, new RegExp(`<work-report lead="lead-2" work="Retry the login" event="ready" `));
    assert.match(facts, /^What tropero has on record since this work was given, [^\n]+ ago:\n- The user said this to lead-2 directly, which you have not seen\./);
    assert.ok(facts.includes("\nAlso log each attempt.\n"), facts);

    await s.w.ok(next, "integrate_branch", { staff: "lead-2", head: tip });
    await s.w.orchestrator.settled();
    assert.equal(sh(s.dir, "rev-parse", "main"), tip);

    // Dự án hết việc đang đứng: đóng Manager không kể gì, và Manager kế tiếp không nhận tin nào.
    assert.match(await s.w.ok(next, "end_work", { staff: "lead-2" }), /Its worktree is removed/);
    assert.deepEqual((await s.w.orchestrator.closeSeat({ session: "manager-2" })).standing, []);
    const third = await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: s.dir });
    await quiesce(s.w);
    assert.deepEqual([await s.w.inboxOf(third), s.w.ledger.unconfirmedMessages(third.id)], [[], []]);
  });
});

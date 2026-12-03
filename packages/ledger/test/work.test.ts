import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { asHostSessionId, asSessionId } from "@tropero/core";
import { Ledger, MIGRATIONS, type NewSession, type SessionRow } from "@tropero/ledger";

const PROJECT = "/repo/.git";
const DAY = 24 * 60 * 60_000;
const KEEP = 90 * DAY;

/** Một sổ cái có một Manager, và cách ghi một phân công như `delegate_work` ghi nó. */
function office() {
  const time = { now: 1_000 };
  const ledger = Ledger.open(":memory:", { clock: { now: () => time.now } });
  let hosts = 0;
  const session = (extra: Partial<NewSession>): SessionRow =>
    ledger.insertSession({ host: "fake", hostSessionId: asHostSessionId(`h${++hosts}`), provider: "fake/model", role: "lead", cwd: "/repo", project: PROJECT, ...extra });
  const manager = session({ role: "manager", handle: "manager-1" });
  const said = ledger.recordIntent(manager.id, JSON.stringify({ messages: ["Make the login retry."], dropped: 0 }));
  const work = ledger.work;
  let leads = 1;
  /** Một phân công ở `preparing`, với worktree của nó. */
  const assign = (project = PROJECT) => {
    const handle = `lead-${++leads}`;
    const worktree = work.insertWorktree({ project, name: handle, path: `/home/worktrees/${handle}`, branch: `tropero/${handle}`, base: "abc", target: "refs/heads/main" });
    return work.insertAssignment({
      project,
      worktreeId: worktree.id,
      handle,
      delegatedBy: manager.id,
      delegatedGeneration: 1,
      provider: "fake/model",
      mode: "flexible",
      cwd: worktree.path,
      title: "Retry the login",
      body: "The retry lives in src/auth.",
      brief: { acceptance: ["It retries."], constraints: [], writes: null },
      intentId: said.id,
    });
  };
  /** Mở Lead của một phân công, như lúc worktree đã sẵn. */
  const open = (assignment: ReturnType<typeof assign>) => {
    const lead = session({ kind: "managed", handle: assignment.handle, cwd: assignment.cwd });
    work.readyWorktree(assignment.worktreeId, lead.id);
    assert.equal(work.openAssignment(assignment.id, lead.id), true);
    return lead;
  };
  /** Xếp các báo cáo vào một tin gửi Manager. */
  const carry = (ids: number[], to = manager) => {
    const message = ledger.enqueueMessage({ recipientId: to.id, kind: "updates", body: "reports", behavior: "queue" });
    work.assignReports(ids, message.id);
    ledger.recordAttempt(message.id);
    return message;
  };
  return { time, ledger, work, manager, said, session, assign, open, carry };
}

describe("a ledger from before delegated work", () => {
  it("upgrades with its sessions untouched and takes a first assignment", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tropero-ledger-"));
    try {
      const file = path.join(dir, "ledger.sqlite");
      const old = new DatabaseSync(file);
      for (const migration of MIGRATIONS.slice(0, 16)) old.exec(migration);
      old.exec("PRAGMA user_version = 16");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle, tree_id, project) VALUES
          ('ses_manager', 'fake', 'h1', 'fake/model', 'manager', '/repo', 1, 'manager-1', 'ses_manager', '/repo/.git');
      `);
      old.close();

      const ledger = Ledger.open(file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const manager = ledger.getSession(asSessionId("ses_manager"));
      assert.deepEqual([manager?.handle, manager?.kind, manager?.project], ["manager-1", "ordinary", "/repo/.git"]);
      const worktree = ledger.work.insertWorktree({ project: "/repo/.git", name: "lead-1", path: "/w/lead-1", branch: "tropero/lead-1", base: "abc", target: null });
      const assignment = ledger.work.insertAssignment({
        project: "/repo/.git",
        worktreeId: worktree.id,
        handle: "lead-1",
        delegatedBy: asSessionId("ses_manager"),
        delegatedGeneration: 1,
        provider: "fake/model",
        mode: "flexible",
        cwd: "/w/lead-1",
        title: "A piece",
        body: "Do it.",
        brief: { acceptance: ["Done."], constraints: [], writes: null },
        intentId: null,
      });
      assert.deepEqual([assignment.state, ledger.work.standingAssignments("/repo/.git").map((row) => row.handle), ledger.counts().assignments], ["preparing", ["lead-1"], 1]);
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("an assignment", () => {
  it("takes a place in its project from the moment it is given until its worktree has left tropero's hands, and each step is taken once", () => {
    const { ledger, work, assign, open } = office();
    const one = assign();
    const elsewhere = assign("/other/.git");
    const standing = () => work.standingAssignments(PROJECT).map((row) => [row.handle, row.state]);
    assert.deepEqual(standing(), [["lead-2", "preparing"]]);
    assert.deepEqual(work.standingAssignments().map((row) => row.handle), ["lead-2", elsewhere.handle]);

    const lead = open(one);
    assert.equal(work.openAssignment(one.id, lead.id), false, "a second opening does nothing");
    assert.deepEqual([work.assignmentOf(lead.id)?.handle, work.worktreeOf(lead.id)?.state, work.getAssignment(one.id)?.openedAt], ["lead-2", "ready", 1_000]);
    assert.deepEqual(ledger.check(), []);

    // Một bước chỉ đi được từ đúng trạng thái của nó: người đến sau nhận `false`.
    assert.equal(work.moveAssignment(one.id, ["preparing"], "failed", "too late"), false);
    ledger.transaction(() => {
      ledger.closeSession(lead.id);
      assert.equal(work.moveAssignment(one.id, ["open"], "ending"), true);
    });
    assert.deepEqual([standing(), work.getAssignment(one.id)?.endedAt], [[["lead-2", "ending"]], null]);
    work.retireWorktree(one.worktreeId, "removed", { keptRef: "refs/tropero/kept/lead-2" });
    assert.equal(work.moveAssignment(one.id, ["ending"], "ended", "commits kept at refs/tropero/kept/lead-2"), true);
    assert.equal(work.moveAssignment(one.id, ["ending"], "ended", "again"), false);
    const ended = work.getAssignment(one.id);
    assert.deepEqual([standing(), ended?.state, ended?.note, ended?.endedAt, work.standingWorktrees(PROJECT)], [[], "ended", "commits kept at refs/tropero/kept/lead-2", 1_000, []]);

    // Tên và nhánh của một worktree đã gỡ không được dùng lại.
    assert.deepEqual([work.worktreeNameTaken(PROJECT, "lead-2"), work.worktreeNameTaken(PROJECT, "lead-9"), work.worktreeNameTaken("/other/.git", "lead-2")], [true, false, false]);
    assert.throws(() => work.insertWorktree({ project: PROJECT, name: "lead-2", path: "/elsewhere", branch: "tropero/lead-2", base: "abc", target: null }), /UNIQUE/);
    assert.deepEqual(ledger.check(), []);
  });

  it("that is open without an open Lead of its own, or a Lead of that kind without an open assignment, is reported by the consistency check", () => {
    const { ledger, work, assign, open, session } = office();
    const lead = open(assign());
    ledger.closeSession(lead.id);
    assert.deepEqual(ledger.check(), ["assignment lead-2 is open but has no open managed Lead"]);
    work.moveAssignment(work.assignmentOf(lead.id)?.id as number, ["open"], "ending");
    session({ kind: "managed", handle: "lead-7" });
    assert.deepEqual(ledger.check(), ["managed Lead lead-7 is open without an open assignment"]);
  });
});

describe("an item waiting for the user's approval", () => {
  it("is one per thing to decide and does not change once written, and of two decisions only the first counts", () => {
    const { time, work, manager } = office();
    const ask = (body: string) => work.askApproval({ kind: "remove_worktree", project: PROJECT, subject: "worktree:1", askedBy: manager.id, body, confirm: "tropero/lead-2" });
    const first = ask("notes.txt would be lost");
    time.now += 5_000;
    // Người duyệt đúng thứ đã đọc (D95): xin lại với nội dung khác vẫn nhận lại mục cũ, nguyên văn.
    const again = ask("notes.txt and .env would be lost");
    assert.deepEqual([again.id, again.body, again.createdAt, work.openApprovals().length], [first.id, "notes.txt would be lost", 1_000, 1]);
    const other = work.askApproval({ kind: "remove_worktree", project: PROJECT, subject: "worktree:2", askedBy: null, body: "x", confirm: null });
    assert.deepEqual(work.openApprovals().map((row) => row.id), [first.id, other.id]);

    assert.equal(work.decideApproval(first.id, "approved", "user"), true);
    assert.equal(work.decideApproval(first.id, "denied", "user"), false);
    assert.deepEqual([work.getApproval(first.id)?.state, work.getApproval(first.id)?.decidedAt, work.openApprovalFor("remove_worktree", "worktree:1")], ["approved", 6_000, null]);

    // Việc đã duyệt không làm được: mục trở lại hàng chờ, với cùng số.
    work.reopenApproval(first.id, "Git said no");
    assert.deepEqual([work.openApprovalFor("remove_worktree", "worktree:1")?.id, work.getApproval(first.id)?.note, work.getApproval(first.id)?.decidedAt], [first.id, "Git said no", null]);
    assert.equal(work.decideApproval(first.id, "denied", "user"), true);
    work.reopenApproval(first.id, "a denial is final");
    assert.equal(work.getApproval(first.id)?.state, "denied");
    // Đã quyết xong thì lần xin sau là một mục mới.
    assert.notEqual(ask("again").id, first.id);
  });

  it("expires only what was asked with a deadline, and keeps what an approved item still has to carry out until that is recorded, once", () => {
    const { time, work, manager, said } = office();
    const request = () =>
      work.askApproval({ kind: "prepare_repository", project: null, subject: "directory:/x", askedBy: manager.id, intentId: said.id, body: "Create a Git repository in /x.", confirm: null, payload: { directory: "/x" }, expiresAt: time.now + 60_000 });
    const timed = request();
    const untimed = work.askApproval({ kind: "remove_worktree", project: PROJECT, subject: "worktree:1", askedBy: null, body: "x", confirm: null });
    assert.deepEqual(
      [timed.payload, timed.intentId, timed.expiresAt, untimed.payload, untimed.intentId, untimed.expiresAt, work.openApprovalsBy(manager.id).length],
      [{ directory: "/x" }, said.id, 61_000, null, null, null, 1],
    );

    time.now += 59_999;
    assert.deepEqual(work.expireApprovals(), []);
    time.now += 1;
    assert.deepEqual(work.expireApprovals().map((row) => [row.id, row.state, row.decidedBy, row.decidedAt]), [[timed.id, "expired", "tropero", 61_000]]);
    assert.equal(work.decideApproval(timed.id, "approved", "user"), false, "an expired item can no longer be approved");
    assert.deepEqual([work.expireApprovals(), work.openApprovals().map((row) => row.id), work.openApprovalsBy(manager.id).length], [[], [untimed.id], 0]);

    // Đã duyệt mà việc chưa xong (tropero chết giữa chừng): chỉ mục mang sẵn việc phải làm mới được làm nốt.
    const next = request();
    assert.notEqual(next.id, timed.id);
    assert.deepEqual(work.unfinishedApprovals(), [], "an open item has nothing to carry out yet");
    work.decideApproval(next.id, "approved", "user");
    work.decideApproval(untimed.id, "approved", "user");
    assert.deepEqual(work.unfinishedApprovals().map((row) => row.id), [next.id]);
    time.now += 5_000;
    assert.deepEqual([work.finishApproval(next.id, "Created /x."), work.finishApproval(next.id, "Created it twice.")], [true, false]);
    assert.deepEqual([work.getApproval(next.id)?.outcome, work.getApproval(next.id)?.finishedAt, work.unfinishedApprovals()], ["Created /x.", 66_000, []]);
    time.now += 10 * 60_000;
    assert.deepEqual(work.expireApprovals(), [], "a decided item does not expire");
  });

  it("the text of an item goes once the time text is kept has passed since its end; an open item, and an approved one whose work is not recorded as done, keep theirs", () => {
    const { ledger, time, work, manager, said } = office();
    const ask = (subject: string, payload?: unknown) => work.askApproval({ kind: "prepare_repository", project: null, subject, askedBy: manager.id, intentId: said.id, body: `Create a Git repository in ${subject}.`, confirm: null, ...(payload === undefined ? {} : { payload }) });
    const denied = ask("/denied");
    const open = ask("/open");
    const working = ask("/working", { directory: "/working" });
    const done = ask("/done", { directory: "/done" });
    // Loại đọc lại mọi thứ từ sổ cái lúc duyệt: việc xong ngay trong lần duyệt, không có kết cục nào được ghi sau đó.
    const plain = ask("/plain");
    work.decideApproval(plain.id, "approved", "user");
    work.decideApproval(denied.id, "denied", "user", "Not there.");
    work.decideApproval(working.id, "approved", "user");
    work.decideApproval(done.id, "approved", "user");
    work.finishApproval(done.id, "Created /done.");
    // Lần gỡ một worktree đã được duyệt mà worktree còn đứng: tropero nhận ra quyết định đó bằng chính lời xin này.
    const standing = work.insertWorktree({ project: PROJECT, name: "lead-9", path: "/w/lead-9", branch: "tropero/lead-9", base: "abc", target: null });
    const removal = work.askApproval({ kind: "remove_worktree", project: PROJECT, subject: `worktree:${standing.id}`, askedBy: null, intentId: null, body: "notes.txt would be lost", confirm: "tropero/lead-9" });
    work.decideApproval(removal.id, "approved", "user");
    const texts = () => [denied, open, working, done, plain, removal].map((item) => work.getApproval(item.id)?.body);

    time.now += KEEP;
    assert.equal(ledger.expire(KEEP).approvals, 0, "exactly at the limit is not past it");
    time.now += 1;
    assert.equal(ledger.expire(KEEP).approvals, 3);
    assert.deepEqual(texts(), ["", "Create a Git repository in /open.", "Create a Git repository in /working.", "", "", "notes.txt would be lost"]);
    work.retireWorktree(standing.id, "removed");
    assert.equal(ledger.expire(KEEP).approvals, 1, "the worktree is gone, so nothing reads that text again");
    const end = work.getApproval(denied.id);
    assert.deepEqual([end?.state, end?.decidedBy, end?.note, end?.subject, work.getApproval(done.id)?.outcome, work.getApproval(done.id)?.payload], ["denied", "user", "Not there.", "/denied", "Created /done.", { directory: "/done" }]);

    // Việc đã duyệt không làm được: mục trở lại hàng chờ với đúng lời người đã đọc.
    work.reopenApproval(working.id, "Git said no");
    assert.deepEqual([work.getApproval(working.id)?.state, work.getApproval(working.id)?.body], ["open", "Create a Git repository in /working."]);
    assert.equal(ledger.expire(KEEP).approvals, 0);
  });

  it("upgrades a ledger whose items were written before deadlines existed: numbers are never reused, and the user is not called afresh about an item already announced", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tropero-ledger-"));
    try {
      const file = path.join(dir, "ledger.sqlite");
      const old = new DatabaseSync(file);
      for (const migration of MIGRATIONS.slice(0, 19)) old.exec(migration);
      old.exec("PRAGMA user_version = 19");
      old.exec(`
        INSERT INTO approvals (id, kind, project, subject, body, confirm, state, decided_by, note, created_at, told_at, decided_at) VALUES
          (1, 'remove_worktree', '/repo/.git', 'worktree:1', 'notes.txt would be lost', 'tropero/lead-2', 'open', NULL, NULL, 100, 150, NULL),
          (2, 'integrate', '/repo/.git', 'submission:4', 'The gate asks for you.', NULL, 'open', NULL, NULL, 200, NULL, NULL),
          (7, 'remove_worktree', '/repo/.git', 'worktree:3', 'x', NULL, 'denied', 'user', 'keep it', 300, 310, 400);
        DELETE FROM approvals WHERE id = 7;
      `);
      old.close();

      const time = { now: 1_000 };
      const ledger = Ledger.open(file, { clock: { now: () => time.now } });
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      assert.deepEqual(
        ledger.work.openApprovals().map((row) => [row.id, row.kind, row.body, row.confirm, row.payload, row.expiresAt, row.createdAt]),
        [
          [1, "remove_worktree", "notes.txt would be lost", "tropero/lead-2", null, null, 100],
          [2, "integrate", "The gate asks for you.", null, null, null, 200],
        ],
      );
      assert.deepEqual([ledger.humanCall("approval:1"), ledger.humanCall("approval:2")], [{ count: 1, firstAt: 150, lastAt: 150 }, null]);
      assert.equal(ledger.work.askApproval({ kind: "remove_worktree", project: null, subject: "worktree:9", askedBy: null, body: "y", confirm: null }).id, 8, "item 7 existed once: its number is not given out again");
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("counts the calls to the user about one item, and forgets an item that left the queue", () => {
    const { time, ledger } = office();
    assert.equal(ledger.humanCall("approval:1"), null);
    ledger.noteHumanCall("approval:1");
    time.now += 500;
    ledger.noteHumanCall("approval:1");
    ledger.noteHumanCall("notice:ntc_1");
    assert.deepEqual([ledger.humanCall("approval:1"), ledger.humanCall("notice:ntc_1")], [{ count: 2, firstAt: 1_000, lastAt: 1_500 }, { count: 1, firstAt: 1_500, lastAt: 1_500 }]);
    ledger.keepHumanCalls(["notice:ntc_1"]);
    assert.deepEqual([ledger.humanCall("approval:1"), ledger.humanCall("notice:ntc_1")?.count], [null, 1]);
  });
});

describe("a report on delegated work", () => {
  it("belongs to the project: it waits for a message, counts as unread until that message has a receipt, and comes back when the message fails", () => {
    const { time, ledger, work, manager, session, assign, open, carry } = office();
    const one = assign();
    open(one);
    const elsewhere = assign("/other/.git");
    const report = work.insertReport({ assignmentId: one.id, event: "submitted", detail: { head: "abc" } });
    work.insertReport({ assignmentId: elsewhere.id, event: "not_started" });
    assert.deepEqual([work.undeliveredReports(PROJECT).map((row) => [row.id, row.event, row.detail]), work.projectsWithUndeliveredReports().sort()], [[[report.id, "submitted", { head: "abc" }]], ["/other/.git", PROJECT].sort()]);
    assert.deepEqual([work.reportWaiting(one.id, "submitted"), work.reportWaiting(one.id, "not_started"), work.reportCursor(one.id, manager.id)], [true, false, null]);

    time.now += 1_000;
    const first = carry([report.id]);
    assert.throws(() => work.assignReports([report.id], first.id), /already assigned/);
    assert.deepEqual([work.undeliveredReports(PROJECT), work.reportWaiting(one.id, "submitted"), work.reportCursor(one.id, manager.id)], [[], true, null]);

    // Tin hỏng vì ghế Manager đã đóng: báo cáo không mất theo ghế, nó chờ Manager kế tiếp của dự án, và con trỏ đứng yên.
    ledger.closeSession(manager.id);
    ledger.failMessage(first.id, "recipient is closed");
    assert.deepEqual([work.undeliveredReports(PROJECT).map((row) => row.id), work.reportCursor(one.id, manager.id)], [[report.id], null]);

    time.now += 1_000;
    const next = session({ role: "manager", handle: "manager-2" });
    const second = carry([report.id], next);
    ledger.confirmDelivery(second.id, "transcript");
    // Con trỏ là của ghế đã đọc: Manager kế tiếp sau nó chưa đọc gì về việc này.
    assert.deepEqual([work.undeliveredReports(PROJECT), work.reportWaiting(one.id, "submitted"), work.reportCursor(one.id, next.id), work.reportCursor(one.id, manager.id)], [[], false, 3_000, null]);
    assert.deepEqual(ledger.check(), []);
  });
});

describe("a submitted branch", () => {
  const CLAIMS = { criteria: [{ id: "A1", status: "met" as const, evidence: "Saw three attempts." }], gaps: "none" };

  it("is one per assignment in the queue: submitting again withdraws the one before, each step is taken once, and the oldest of a project comes first", () => {
    const { work, assign, open } = office();
    const one = assign();
    const two = assign();
    open(one);
    open(two);
    const first = work.submit({ assignmentId: one.id, head: "aaa", claims: CLAIMS }).submission;
    const other = work.submit({ assignmentId: two.id, head: "bbb", claims: CLAIMS }).submission;
    assert.deepEqual([first.state, first.claims, work.pendingSubmissions(PROJECT).map((row) => row.head), work.projectsWithPendingSubmissions()], ["queued", CLAIMS, ["aaa", "bbb"], [PROJECT]]);

    // Hai nơi cùng muốn xét một lần nộp: chỉ nơi đến trước đi được.
    assert.deepEqual([work.moveSubmission(first.id, ["queued"], "checking"), work.moveSubmission(first.id, ["queued"], "checking")], [true, false]);
    const again = work.submit({ assignmentId: one.id, head: "ccc", claims: CLAIMS });
    assert.deepEqual([again.withdrawn.map((row) => row.head), work.getSubmission(first.id)?.state, work.getSubmission(first.id)?.reason, work.standingSubmission(one.id)?.head], [["aaa"], "withdrawn", "superseded", "ccc"]);
    assert.equal(work.moveSubmission(first.id, ["checking"], "waiting", { candidate: "aaa" }), false, "a check that finishes after the submission was withdrawn changes nothing");

    // Đã qua bước xét thì chờ quyết, không còn là việc của hàng đợi; có quyết định thì quay lại hàng đợi để được ghi vào nhánh đích.
    work.moveSubmission(again.submission.id, ["queued"], "checking");
    work.moveSubmission(again.submission.id, ["checking"], "waiting", { targetAt: "t0", candidate: "ccc", detail: { files: 1 } });
    assert.deepEqual(work.pendingSubmissions(PROJECT).map((row) => row.head), ["bbb"]);
    work.moveSubmission(again.submission.id, ["waiting"], "integrating", { decidedBy: "manager-1" });
    assert.deepEqual(work.pendingSubmissions(PROJECT).map((row) => [row.head, row.state]), [["bbb", "queued"], ["ccc", "integrating"]]);
    work.moveSubmission(again.submission.id, ["integrating"], "integrated", { integratedAs: "ccc" });
    const done = work.getSubmission(again.submission.id);
    assert.deepEqual([done?.state, done?.targetAt, done?.candidate, done?.decidedBy, done?.integratedAs, done?.settledAt, work.standingSubmission(one.id)], ["integrated", "t0", "ccc", "manager-1", "ccc", 1_000, null]);

    // Tiến trình chết giữa lúc xét: lần nộp đang xét dở quay lại hàng đợi, thứ khác ở yên.
    work.moveSubmission(other.id, ["queued"], "checking");
    work.requeueChecking();
    assert.deepEqual(work.submissionsOf(two.id).map((row) => row.state), ["queued"]);
  });

  it("left in the queue of an assignment that is no longer open is reported by the consistency check", () => {
    const { ledger, work, assign, open } = office();
    const one = assign();
    const lead = open(one);
    work.submit({ assignmentId: one.id, head: "aaa", claims: CLAIMS });
    assert.deepEqual(ledger.check(), []);
    ledger.transaction(() => {
      ledger.closeSession(lead.id);
      work.moveAssignment(one.id, ["open"], "ending");
    });
    assert.deepEqual(ledger.check(), ["assignment lead-2 is ending but still has a submission in the queue"]);
    work.withdrawSubmissions(one.id, "the work ended");
    assert.deepEqual([ledger.check(), work.submissionsOf(one.id).map((row) => [row.state, row.reason])], [[], [["withdrawn", "the work ended"]]]);
  });
});

describe("a group of candidates for one task", () => {
  it("is judged once: its verdict stands against a later one, a group that was given up takes none, and each task leads back to its group", () => {
    const { ledger, work, manager, session } = office();
    const candidate = (title: string) => {
      const agent = session({ role: "agent" });
      ledger.addOwnership(manager.id, agent.id);
      return { agent, task: ledger.insertRequest({ kind: "task", ownerId: manager.id, targetId: agent.id, title, body: "Make it retry." }) };
    };
    const group = work.insertContest({ ownerId: manager.id, project: PROJECT, title: "Retry", base: "abc", gatesAt: "abc", asked: 2 });
    const [one, two] = [candidate("Retry"), candidate("Retry")];
    work.addContestEntry(group.id, one.task.id);
    work.addContestEntry(group.id, two.task.id);
    const outcomes = () => work.contestEntries(group.id).map((entry) => [entry.requestId, entry.label, entry.outcome, entry.detail.head ?? null]);
    assert.deepEqual([work.openContests().map((open) => open.id), outcomes()], [[group.id], [[one.task.id, null, null, null], [two.task.id, null, null, null]]]);

    const verdict = [
      { requestId: one.task.id, label: "A", outcome: "listed" as const, detail: { head: "aaa" } },
      { requestId: two.task.id, label: null, outcome: "gate_failed" as const, detail: { head: "bbb" } },
    ];
    assert.equal(work.judgeContest(group.id, verdict), true);
    // Một lần xét thứ hai (hai tiến trình, hoặc một lần xét lại sau khi khởi động) không đổi được nhãn mà chủ đã có thể đã đọc.
    assert.equal(work.judgeContest(group.id, [{ ...verdict[0], label: "B", outcome: "gate_failed" }, { ...verdict[1], label: "A", outcome: "listed" }] as typeof verdict), false);
    assert.equal(work.voidContest(group.id), false);
    assert.deepEqual(outcomes(), [[one.task.id, "A", "listed", "aaa"], [two.task.id, null, "gate_failed", "bbb"]]);
    assert.deepEqual([work.getContest(group.id)?.state, work.openContests(), work.contestOfRequest(two.task.id)?.id, work.contestEntryOfSession(two.agent.id)?.outcome], ["judged", [], group.id, "gate_failed"]);

    const dropped = work.insertContest({ ownerId: manager.id, project: PROJECT, title: "Log it", base: "abc", gatesAt: "abc", asked: 2 });
    const third = candidate("Log it");
    work.addContestEntry(dropped.id, third.task.id);
    assert.equal(work.voidContest(dropped.id), true);
    assert.equal(work.judgeContest(dropped.id, [{ requestId: third.task.id, label: "A", outcome: "listed", detail: {} }]), false);
    assert.deepEqual([work.getContest(dropped.id)?.state, work.contestEntries(dropped.id).map((entry) => entry.outcome), work.contestOfRequest(third.task.id)?.state], ["void", [null], "void"]);
    assert.deepEqual(ledger.check(), []);
  });
});

describe("text of delegated work past its retention", () => {
  it("stays while the assignment is not ended: its goal, the user's words it carries, and every task in the tree of its Lead; afterwards each goes by its own age", () => {
    const { time, ledger, work, said, manager, session, assign, open } = office();
    const one = assign();
    const lead = open(one);
    // Một nhiệm vụ đã xong và đã tới Lead từ lâu, trong cây của Lead đó.
    const agent = session({ role: "agent" });
    ledger.addOwnership(lead.id, agent.id);
    const task = ledger.insertRequest({ kind: "task", ownerId: lead.id, targetId: agent.id, title: "Find the login", body: "Find where the login is." });
    const result = ledger.recordResult({ requestId: task.id, status: "completed", body: "It is in src/auth." });
    assert.ok(result);
    const message = ledger.enqueueMessage({ recipientId: lead.id, kind: "updates", body: "one result", behavior: "queue" });
    ledger.assignResults([result.id], message.id);
    ledger.recordAttempt(message.id);
    ledger.confirmDelivery(message.id, "transcript");
    // Manager đã nói thêm: bản ghi lời lúc giao không còn là bản mới nhất của nó.
    ledger.recordIntent(manager.id, JSON.stringify({ messages: ["Make the login retry.", "And log it."], dropped: 0 }));

    // Một lần nộp của phân công đó, với lời khai của Lead và đầu ra của một cổng.
    const claims = { criteria: [{ id: "A1", status: "met" as const, evidence: "Saw three attempts." }], gaps: "none" };
    const submission = work.submit({ assignmentId: one.id, head: "aaa", claims }).submission;
    work.moveSubmission(submission.id, ["queued"], "returned", { reason: "gate_failed", detail: { gate: { name: "test" } } });
    work.insertGateRun({ project: PROJECT, submissionId: submission.id, requestId: null, gate: "test", gateHash: "h", required: true, commit: "aaa", attempt: 1, exitCode: 1, verdict: "fail", durationMs: 5, excerpt: "expected three", logPath: "/logs/1.log" });
    const submitted = () => [work.getSubmission(submission.id)?.claims, work.getSubmission(submission.id)?.detail, work.gateRunsOf(submission.id).map((run) => run.excerpt)];
    // Nhiệm vụ đó là một ứng viên: đầu ra của cổng chạy trên nó là văn bản của nhiệm vụ đó.
    work.insertGateRun({ project: PROJECT, submissionId: null, requestId: task.id, gate: "test", gateHash: "h", required: true, commit: "bbb", attempt: 1, exitCode: 4, verdict: "fail", durationMs: 5, excerpt: "expected three, as a candidate", logPath: "/logs/2.log" });
    const candidateRun = () => work.gateRunsOfRequest(task.id).map((run) => [run.excerpt, run.verdict, run.exitCode]);

    const kept = () => [ledger.getRequest(task.id)?.body, ledger.getIntent(said.id)?.expiredAt, work.getAssignment(one.id)?.body];
    time.now += KEEP + 1;
    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 0, intents: 0, assignments: 0, approvals: 0, more: false });
    assert.deepEqual(kept(), ["Find where the login is.", null, "The retry lives in src/auth."]);
    assert.deepEqual(submitted(), [claims, { gate: { name: "test" } }, ["expected three"]]);

    ledger.transaction(() => {
      ledger.closeSession(lead.id);
      work.moveAssignment(one.id, ["open"], "ending");
    });
    work.retireWorktree(one.worktreeId, "removed");
    work.moveAssignment(one.id, ["ending"], "ended");
    // Việc đã kết thúc: nhiệm vụ trong cây hết hạn theo tuổi của chính nó; mục tiêu của phân công tính từ lúc việc kết thúc.
    time.now += KEEP;
    assert.deepEqual(candidateRun(), [["expected three, as a candidate", "fail", 4]]);
    assert.deepEqual(ledger.expire(KEEP), { tasks: 1, mail: 0, intents: 0, assignments: 0, approvals: 0, more: false });
    assert.deepEqual([submitted()[2], candidateRun()], [["expected three"], [["", "fail", 4]]]);
    time.now += 1;
    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 0, intents: 0, assignments: 1, approvals: 0, more: false });
    const gone = work.getAssignment(one.id);
    assert.deepEqual([ledger.getRequest(task.id)?.body, gone?.body, gone?.title, gone?.brief.acceptance, gone?.expiredAt], ["", "", "Retry the login", ["It retries."], time.now]);
    // Lời khai và đầu ra của cổng là văn bản của agent: chúng đi cùng mục tiêu. Kết luận, commit và mã thoát ở lại.
    const run = work.gateRunsOf(submission.id)[0];
    assert.deepEqual([submitted(), work.getSubmission(submission.id)?.reason, run?.verdict, run?.exitCode, run?.commit], [[{ criteria: [], gaps: "" }, null, [""]], "gate_failed", "fail", 1, "aaa"]);
    // Lời của người đi sau phân công cuối cùng còn trỏ tới nó.
    assert.equal(ledger.expire(KEEP).intents, 1);
    assert.notEqual(ledger.getIntent(said.id)?.expiredAt, null);
    assert.deepEqual(ledger.check(), []);
  });
});

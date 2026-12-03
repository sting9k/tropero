import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { AssignmentRow, SessionRow, SubmissionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, commit, project, quiesce, repo, seeded, sh, until, world } from "./world.ts";

/** Cổng của cả hai dự án: không file nào dưới `parts/` được mang chữ BROKEN. */
const GATE = { name: "parts", run: "! grep -rqs BROKEN parts" };
const CLAIMS = { criteria: [{ id: "A1", status: "met", evidence: "Read the file after writing it." }], gaps: "none" };
const TURN_MS = 400;

/** Các file dưới `parts/` mang chữ BROKEN ở một commit. `git grep` thoát với mã 1 khi không file nào khớp. */
function broken(dir: string, at: string): string[] {
  try {
    return sh(dir, "grep", "-l", "BROKEN", at, "--", "parts").split("\n");
  } catch (error) {
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
}

describe("a long run of Managers giving work in several projects", () => {
  it("moves a target branch only to commits that passed the user's gates, through failing gates, branches sent back, agents in worktrees of their own, work ended early and random kills, and leaves no worktree, assignment or table entry behind", async () => {
    const PIECES = 22;
    const random = seeded(20261209);
    const chance = (of: number) => random() * of < 1;
    const home = project();
    // Dự án thứ nhất chỉ fast-forward: nhánh đích đổi thì Lead phải rebase. Dự án thứ hai để tropero dựng commit merge.
    const dirs = [repo({ gates: [GATE] }), repo({ gates: [GATE], integration: { mode: "merge" } })];
    const w = await world({}, { ...TOOLS, candidates: 2, trusted: () => true, work: { dir: home }, limits: { maxOpenAssignments: 3 } });
    const managers: SessionRow[] = [];
    for (const [index, dir] of dirs.entries()) {
      const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: dir });
      await w.say(`Write the parts of project ${index + 1}, one file each.`, manager);
      managers.push(manager);
    }
    const first = dirs.map((dir) => sh(dir, "rev-parse", "main"));
    const store = w.ledger.work;
    const session = (handle: string) => w.ledger.findSessionByHandle(handle) as SessionRow;
    const latest = (assignment: AssignmentRow): SubmissionRow | null => store.submissionsOf(assignment.id).at(-1) ?? null;

    interface Piece {
      at: number;
      handle: string;
      /** Lần commit kế tiếp của Lead có làm hỏng cổng không. */
      breaks: boolean;
      /** Người không còn muốn việc này: Manager kết thúc nó thay vì tích hợp. */
      unwanted: boolean;
      /** Lần nộp cuối cùng mà ca kiểm đã xử lý, để mỗi lần trả về chỉ được sửa một lần. */
      handled: number;
      end: "integrated" | "unwanted" | "never_started" | null;
    }
    const pieces: Piece[] = [];
    const seen = { gateFailed: 0, baseMoved: 0, kills: 0, isolated: 0, contests: 0, approvals: 0 };
    const kill = async () => {
      const dying = w.orchestrator;
      w.crash();
      // `crash` dừng các lệnh Git và cổng đang chạy, nhưng không cắt được vòng xử lý đang dở trong cùng tiến trình này. Một tiến trình
      // chết thật thì không còn vòng nào chạy: chờ vòng đó dừng rồi mới dựng lại, để hai bộ điều phối không cùng ghi một sổ cái.
      await dying.settled();
      await w.boot();
      seen.kills++;
    };

    /** Lead giao một phần việc cho một agent có worktree riêng, rồi ghép nhánh của agent đó vào nhánh của mình. */
    const viaAgent = async (lead: SessionRow, file: string) => {
      const agent = await w.delegate("implementer", `Write ${file}`, busy("OK", TURN_MS), { isolation: "worktree" }, lead);
      commit(agent.cwd, file, "OK\n");
      await w.report(agent, "Wrote the file.");
      await until(() => w.ledger.resultsOf(agent.id).length === 1, `${agent.handle} to end`, 5_000);
      sh(lead.cwd, "merge", "-q", "--no-edit", `tropero/${agent.handle}`);
      seen.isolated++;
    };
    /** Lead cho hai ứng viên làm cùng một phần, chờ bảng, rồi ghép một bản. */
    const viaCandidates = async (lead: SessionRow, file: string) => {
      const before = w.ledger.childrenOf(lead.id).length;
      await w.ok(lead, "delegate_agent", { agent_type: "implementer", title: `Write ${file}`, task: busy("OK", TURN_MS), acceptance: [DONE], candidates: 2 });
      const [one, two] = w.ledger.childrenOf(lead.id).slice(before).map((id) => w.ledger.getSession(id) as SessionRow) as [SessionRow, SessionRow];
      commit(one.cwd, file, "OK\n");
      commit(two.cwd, file, "OK, the other way\n");
      for (const candidate of [one, two]) await w.report(candidate, "Wrote the file.");
      await until(async () => (await w.inboxOf(session(lead.handle as string))).join("\n").includes(`<candidates task="Write ${file}"`), `the comparison for ${file}`, 10_000);
      sh(lead.cwd, "merge", "-q", "--no-edit", `tropero/${one.handle}`);
      seen.contests++;
    };

    /** Một bước của một phần việc: Lead hoặc Manager làm điều kế tiếp mà trạng thái trong sổ cái đòi. */
    const step = async (piece: Piece) => {
      const assignment = store.assignmentNamed(piece.handle) as AssignmentRow;
      if (assignment.state === "failed") return void (piece.end = "never_started");
      if (assignment.state !== "open") return;
      const manager = managers[piece.at] as SessionRow;
      const lead = session(piece.handle);
      const submission = latest(assignment);
      const file = `parts/${piece.handle}.txt`;
      if (submission === null || (submission.state === "returned" && submission.id !== piece.handled)) {
        if (submission === null) {
          if (chance(4)) await viaAgent(lead, `parts/${piece.handle}-more.txt`);
          else if (chance(5)) await viaCandidates(lead, `parts/${piece.handle}-more.txt`);
          commit(lead.cwd, file, piece.breaks ? "BROKEN\n" : "OK\n");
        } else {
          piece.handled = submission.id;
          if (submission.reason === "gate_failed") {
            seen.gateFailed++;
            commit(lead.cwd, file, "OK\n");
          } else {
            assert.equal(submission.reason, "base_moved", `${piece.handle} was sent back for a reason this run does not produce`);
            seen.baseMoved++;
            sh(lead.cwd, "rebase", "-q", "main");
          }
        }
        await w.ok(lead, "submit_work", CLAIMS);
      } else if (submission.state === "waiting") {
        if (piece.unwanted) {
          // Lead để lại một file Git không giữ: việc gỡ worktree phải chờ người, và người duyệt.
          writeFileSync(path.join(lead.cwd, "notes.txt"), "scratch\n");
          await w.ok(manager, "end_work", { staff: piece.handle });
          piece.end = "unwanted";
        } else await w.ok(manager, "integrate_branch", { staff: piece.handle, head: submission.head });
      } else if (submission.state === "integrated") {
        await w.ok(manager, "end_work", { staff: piece.handle });
        piece.end = "integrated";
      }
    };
    /** Người duyệt mọi mục đang chờ: ở ca này chỉ có việc gỡ worktree còn file chưa commit. */
    const approve = async () => {
      for (const item of w.orchestrator.inbox().filter((entry) => entry.kind === "approval")) {
        const [, id, branch] = /tropero approve (\d+) (\S+)/.exec(item.next.join("\n")) as RegExpExecArray;
        await w.orchestrator.decide({ id: Number(id), approve: true, confirm: branch as string });
        seen.approvals++;
      }
    };

    for (let round = 1; pieces.some((piece) => piece.end === null) || pieces.length < PIECES; round++) {
      assert.ok(round <= 200, `the run does not settle: ${JSON.stringify(pieces.filter((piece) => piece.end === null))}`);
      for (const [at, manager] of managers.entries()) {
        if (pieces.length >= PIECES || store.standingAssignments(manager.project as string).length >= 3 || !chance(1.5)) continue;
        const answer = await w.ok(manager, "delegate_work", { title: `Part ${pieces.length + 1}`, goal: "Write one file under parts/.", acceptance: ["The file exists."] });
        pieces.push({ at, handle: /^Accepted: (lead-\d+) /.exec(answer)?.[1] as string, breaks: chance(3), unwanted: chance(7), handled: 0, end: null });
      }
      // Có khi tiến trình chết lúc worktree còn đang dựng.
      if (chance(6)) await kill();
      await w.orchestrator.settled();
      for (const piece of pieces.filter((entry) => entry.end === null)) {
        await step(piece);
        // Và có khi chết giữa lúc một lần nộp đang được xét hay đang được ghi vào nhánh đích.
        if (chance(9)) await kill();
      }
      await approve();
      w.advance(2 * MINUTE);
      await w.orchestrator.pump({ full: true });
      await w.orchestrator.settled();
    }
    // Vài vòng quét nữa cho các worktree còn chờ lượt gỡ.
    await until(
      async () => {
        await approve();
        w.advance(2 * MINUTE);
        await w.orchestrator.pump({ full: true });
        await w.orchestrator.settled();
        return store.standingWorktrees().length === 0 && store.standingAssignments().length === 0;
      },
      "every worktree to leave",
      20_000,
    );
    await quiesce(w);

    const ends = (end: Piece["end"]) => pieces.filter((piece) => piece.end === end).length;
    assert.ok(
      ends("integrated") >= 10 && ends("unwanted") >= 1 && seen.gateFailed >= 3 && seen.baseMoved >= 1 && seen.kills >= 5 && seen.isolated >= 2 && seen.contests >= 1 && seen.approvals >= 1,
      `the run exercised what it claims (${JSON.stringify({ integrated: ends("integrated"), unwanted: ends("unwanted"), neverStarted: ends("never_started"), ...seen })})`,
    );

    for (const [at, dir] of dirs.entries()) {
      // Mọi giá trị nhánh đích từng có, theo reflog của Git: ngoài commit đầu, mỗi cái là một lần tích hợp có cổng đạt trên đúng commit đó.
      const tips = sh(dir, "reflog", "show", "--format=%H", "refs/heads/main").split("\n").filter((tip) => tip !== first[at]);
      const integrated = pieces
        .filter((piece) => piece.at === at)
        .flatMap((piece) => store.submissionsOf((store.assignmentNamed(piece.handle) as AssignmentRow).id))
        .filter((submission) => submission.state === "integrated");
      assert.deepEqual([...tips].sort(), integrated.map((submission) => submission.integratedAs as string).sort(), `main of project ${at + 1} moved only by integrations`);
      for (const submission of integrated) {
        assert.equal(submission.integratedAs, submission.candidate, "what was integrated is the commit that was checked");
        assert.deepEqual(
          store.gateRunsOf(submission.id).filter((run) => run.commit === submission.candidate).map((run) => `${run.gate} ${run.verdict}`).slice(-1),
          ["parts pass"],
          `the gate passed on ${submission.candidate}`,
        );
        assert.deepEqual(broken(dir, submission.candidate as string), [], `nothing under parts/ is broken at ${submission.candidate}`);
      }
      // Việc đã tích hợp có file của nó trên nhánh đích; việc người không còn muốn thì không, và commit của nó còn ở ref lưu.
      for (const piece of pieces.filter((entry) => entry.at === at)) {
        const onMain = sh(dir, "ls-tree", "-r", "--name-only", "main", "--", `parts/${piece.handle}.txt`) !== "";
        assert.equal(onMain, piece.end === "integrated", `${piece.handle} (${piece.end})`);
      }
      const leftover = sh(dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero").split("\n").filter(Boolean);
      assert.deepEqual(leftover, [], "no branch of tropero's is left");
      const worktrees = sh(dir, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => path.basename(line));
      assert.deepEqual(worktrees.sort(), ["gates", "repo"], "only the user's checkout and the gate worktree are left");
      assert.equal(sh(dir, "status", "--porcelain"), "", "the user's checkout is clean and at the target branch");
    }
    const kept = dirs.flatMap((dir) => sh(dir, "for-each-ref", "--format=%(refname)", "refs/tropero/kept").split("\n").filter(Boolean));
    assert.ok(kept.length >= ends("unwanted"), `commits that were not integrated are kept (${kept.join(", ")})`);
    assert.equal(existsSync(path.join(home, "worktrees")), true);

    assert.deepEqual((await w.host.listSessions()).map((entry) => entry.id).sort(), [w.lead, ...managers].map((seat) => (w.ledger.getSession(seat.id) as SessionRow).hostSessionId).sort(), "only the seats the user opened are left on the host");
    assert.deepEqual(w.orchestrator.inbox(), [], "nothing is left waiting for the user");
    const stats = w.orchestrator.stats();
    const tables = ["starting", "preparingWork", "settlingWorktrees", "removalQueues", "worktreeRetries", "submissionQueues", "submissionHolds", "gateLines", "contestsLaunching", "contestsJudging", "contestRetries"];
    assert.deepEqual(Object.fromEntries(tables.map((name) => [name, stats[name]])), Object.fromEntries(tables.map((name) => [name, 0])));
    assert.deepEqual(w.ledger.openOperations(), []);
  });
});

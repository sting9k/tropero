import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { HostSession } from "@tropero/host";
import type { SessionRow } from "@tropero/ledger";
import { gitShim } from "../../git/test/shim.ts";
import { DONE, KEPT, MINUTE, TOOLS, WORK, busy, commit, project, quiesce, reply, repo, sh, shop, until, world, type Tuning } from "./world.ts";

const ISOLATED = { isolation: "worktree" };
const TURN_MS = 2_000;

/** Một Lead thường trong một repo Git thật, trên một máy có thư mục của tropero. Repo có `src/app.ts` và `docs/guide.md`. */
async function bench(options: { declare?: unknown; tuning?: Tuning } = {}) {
  const dir = repo(options.declare);
  commit(dir, "src/app.ts", "export const app = 1;\n");
  const base = commit(dir, "docs/guide.md", "# Guide\n");
  const home = project();
  const w = await world({}, { ...TOOLS, ...options.tuning, trusted: () => true, work: { dir: home } });
  const lead = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: dir });
  /**
   * Giao một việc cho một implementer có worktree riêng. Lượt của nó kéo dài `TURN_MS`: ca kiểm đóng vai agent (commit, báo cáo)
   * trong quãng đó, và kết quả tới Lead khi lượt hết.
   */
  const isolated = (title: string, extra: Record<string, unknown> = {}) => w.delegate("implementer", title, busy("OK", TURN_MS), { ...ISOLATED, ...extra }, lead);
  /** Kết quả mới nhất của một agent như Lead đọc nó: phần giữa thẻ mở và thẻ đóng. */
  const resultOf = async (handle: string) => {
    const find = async () => (await w.inboxOf(lead)).join("\n").split(`<agent-result agent="${handle}" `).at(-1);
    await until(async () => (await w.inboxOf(lead)).join("\n").includes(`<agent-result agent="${handle}" `), `the result of ${handle} to reach the Lead`, 3 * TURN_MS);
    return ((await find()) as string).split("</agent-result>")[0] as string;
  };
  /** Một vòng quét đầy đủ sau khi đồng hồ đã qua quãng thử lại của việc gỡ. */
  const sweep = async () => {
    w.advance(2 * MINUTE);
    await w.orchestrator.pump();
    await quiesce(w);
  };
  const branches = () => sh(dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero", "refs/tropero").split("\n").filter(Boolean);
  return { w, dir, home, lead, base, isolated, resultOf, sweep, branches };
}

describe("an agent given a worktree of its own", () => {
  it("starts on its own branch from the commit its owner is at, is told where it works and what reaches its owner, and holds no lane against another agent", async () => {
    const s = await bench({ declare: { worktree: { setup: "npm ci" } } });
    const base = sh(s.dir, "rev-parse", "HEAD");
    writeFileSync(path.join(s.dir, "scratch.txt"), "not committed\n");

    const given = await s.w.ok(s.lead, "delegate_agent", { agent_type: "implementer", title: "Retry", task: reply("OK"), acceptance: [DONE], writes: ["src"], ...ISOLATED });
    assert.match(
      given,
      new RegExp(
        `\\nIt works in a worktree of its own on branch tropero/implementer-1, which started from your commit ${base.slice(0, 10)}\\. Your directory has 1 uncommitted change: the agent does not see it\\. Its result will say what tropero read on that branch; nothing reaches your directory until you merge it\\.\\nIts lane is src, in its own worktree\\.$`,
      ),
    );
    const agent = s.w.ledger.findSessionByHandle("implementer-1") as SessionRow;
    assert.ok(agent.cwd.startsWith(path.join(s.home, "worktrees")), agent.cwd);
    assert.deepEqual([sh(agent.cwd, "rev-parse", "--abbrev-ref", "HEAD"), sh(agent.cwd, "rev-parse", "HEAD"), existsSync(path.join(agent.cwd, "scratch.txt"))], ["tropero/implementer-1", base, false]);
    const prompt = s.w.host.specOf(agent.hostSessionId)?.prompt ?? "";
    assert.ok(
      prompt.includes(
        [
          "# Where you work",
          `- Your working directory is a Git worktree of your own: \`${agent.cwd}\`, on branch \`tropero/implementer-1\`, which started from the commit \`lead-2\` was at (${base.slice(0, 10)}). Nothing you change here touches the files of \`lead-2\` or of another agent.`,
          "- Of the files you change, `lead-2` gets only what is committed on `tropero/implementer-1`: commit your work there before you report, unfinished work included. Do not switch branches, do not change any other branch, and do not push.",
          "- It is a fresh checkout: files that Git ignores, such as installed dependencies and build output, are not in it. The project sets them up with this command; run it once before you build or run a test: `npm ci`",
        ].join("\n"),
      ),
      prompt,
    );
    assert.match(await s.w.ok(s.lead, "inspect_agent", { agent: "implementer-1" }), new RegExp(`\\nIt works in a worktree of its own: ${agent.cwd}, on branch tropero/implementer-1, which started from ${base.slice(0, 10)}\\.\\n`));

    // Hai agent ở hai worktree khai cùng một làn; trong thư mục của Lead thì làn đó vẫn chỉ cho một agent.
    const lane = { writes: ["src"] };
    await s.w.delegate("implementer", "Retry, second try", reply("OK"), { ...lane, ...ISOLATED }, s.lead);
    await s.w.delegate("implementer", "Retry, in place", reply("OK"), lane, s.lead);
    const refused = await s.w.tool(s.lead, "delegate_agent", { agent_type: "implementer", title: "Retry, in place again", task: reply("OK"), acceptance: [DONE], ...lane });
    assert.match(refused.text, /^Nothing was started: src overlaps the lane of implementer-3 \(src\), which is still working\./);
    assert.equal(refused.isError, true);
  });

  it("is not offered where there is no Git repository, and is refused there with the way to go on", async () => {
    const w = await world({}, { ...TOOLS, trusted: () => true, work: { dir: project() } });
    const plain = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: project() });
    const inRepo = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: repo() });
    const offered = (seat: SessionRow) => "isolation" in ((w.orchestrator.toolsFor(seat.id).find((tool) => tool.name === "delegate_agent")?.inputSchema.properties ?? {}) as object);
    assert.deepEqual([offered(plain), offered(inRepo)], [false, true]);
    const refused = await w.tool(plain, "delegate_agent", { agent_type: "implementer", title: "Retry", task: reply("OK"), acceptance: [DONE], ...ISOLATED });
    assert.equal(refused.text, 'Your working directory is not inside a Git repository, so an agent cannot get a worktree of its own.\nLeave out "isolation" to start the agent in your own directory, or tell the user.');
    assert.equal(w.ledger.findSessionByHandle("implementer-1"), null);
  });

  it("leaves no worktree, branch or session behind when the agent cannot be opened, or when tropero is stopped while opening it", async () => {
    const s = await bench();
    s.w.host.createSession = async () => {
      throw new Error("the host is out of memory");
    };
    const failed = await s.w.tool(s.lead, "delegate_agent", { agent_type: "implementer", title: "Retry", task: reply("OK"), acceptance: [DONE], ...ISOLATED });
    assert.equal(failed.isError, true);
    // Worktree vừa tạo được gỡ ở nền: lời gọi đã hỏng không chờ nó.
    await s.w.orchestrator.settled();
    assert.deepEqual([s.branches(), sh(s.dir, "worktree", "list").split("\n").length, s.w.ledger.work.standingWorktrees()], [[], 1, []]);

    // Lần này host không bao giờ trả lời, và tropero bị dừng giữa chừng: lần chạy sau dọn worktree không có phiên nào.
    s.w.host.createSession = () => new Promise<HostSession>(() => {});
    void s.w.tool(s.lead, "delegate_agent", { agent_type: "implementer", title: "Retry", task: reply("OK"), acceptance: [DONE], ...ISOLATED });
    await until(() => s.branches().length === 1, "the worktree to be created");
    s.w.crash();
    await s.w.boot();
    await s.w.orchestrator.pump();
    await until(() => s.branches().length === 0, "the leftover worktree to be removed");
    await s.w.orchestrator.settled();
    assert.deepEqual([sh(s.dir, "worktree", "list").split("\n").length, s.w.ledger.work.standingWorktrees()], [1, []]);
    await quiesce(s.w);
  });
});

describe("the result of an agent that worked in a worktree of its own", () => {
  it("when it cannot be opened, does not keep its owner waiting for another worktree of that repository that is still being removed", async () => {
    const s = await bench();
    const earlier = await s.isolated("Retry");
    commit(earlier.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(earlier, "Done.");
    await until(() => s.w.ledger.getSession(earlier.id)?.closedAt !== null, "the earlier agent to be closed", 3 * TURN_MS);
    sh(s.dir, "merge", "-q", "--ff-only", "tropero/implementer-1");
    // Lệnh gỡ worktree của agent trước kéo dài một giây.
    const shim = gitShim(`case "$*" in *"worktree remove"*) mkdir "$SHIM/removing"; sleep 1; "$REAL" "$@"; code=$?; rmdir "$SHIM/removing"; exit $code;; esac`);
    try {
      s.w.advance(2 * MINUTE);
      void s.w.orchestrator.pump();
      await until(() => existsSync(path.join(shim.dir, "removing")), "the earlier worktree to be on its way out");
      s.w.host.createSession = async () => {
        throw new Error("the host is out of memory");
      };
      const failed = await s.w.tool(s.lead, "delegate_agent", { agent_type: "implementer", title: "Log", task: reply("OK"), acceptance: [DONE], ...ISOLATED });
      assert.deepEqual([failed.isError, existsSync(path.join(shim.dir, "removing"))], [true, true]);
      await s.w.orchestrator.settled();
      assert.deepEqual([s.branches(), sh(s.dir, "worktree", "list").split("\n").length, s.w.ledger.work.standingWorktrees()], [[], 1, []]);
    } finally {
      shim.restore();
    }
    await quiesce(s.w);
  });

  it("carries what tropero read on its branch: its commits, the files they change, and those outside its lane, also when a file was moved into the lane", async () => {
    const s = await bench();
    const agent = await s.isolated("Retry", { writes: ["src"] });
    sh(agent.cwd, "mv", "docs/guide.md", "src/guide.md");
    writeFileSync(path.join(agent.cwd, "README.md"), "# A project, retried\n");
    const head = commit(agent.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(agent, "The login retries three times.");

    const result = await s.resultOf("implementer-1");
    assert.equal(
      (result.split(">\n")[1] as string).split("\n\n")[0],
      [
        `Read by tropero on the agent's branch tropero/implementer-1, not the agent's account: it is at ${head.slice(0, 10)}, with 1 commit of its own that changes 4 files: README.md, docs/guide.md, src/guide.md, src/retry.ts.`,
        "out_of_lane: 2 of those files are outside its lane (src): README.md, docs/guide.md.",
        "None of it is in your directory. To take it, check it, then merge it there: git merge tropero/implementer-1",
      ].join("\n"),
    );
    // Số đo đi cùng kết quả ở mọi nơi nó được đọc lại; lời mời ghép nhánh chỉ dành cho chủ của agent.
    const ref = /ref="(result:implementer-1#\d+)"/.exec(result)?.[1] as string;
    assert.match(await s.w.ok(s.lead, "read_evidence", { ref }), new RegExp(`\\nRead by tropero on the agent's branch tropero/implementer-1, not the agent's account: it is at ${head.slice(0, 10)}, with 1 commit of its own`));
    const reviewer = await s.w.delegate("scout", "Review the retry", reply("OK"), { files: [ref] }, s.lead);
    const handed = s.w.host.specOf(reviewer.hostSessionId)?.prompt ?? "";
    assert.deepEqual([handed.includes("out_of_lane: 2 of those files are outside its lane (src): README.md, docs/guide.md."), handed.includes("git merge")], [true, false]);
  });

  it("cannot be reported as done while the worktree holds work that is not on the branch; an agent that reports not_done is heard, and its result says what is left there", async () => {
    const s = await bench();
    const agent = await s.isolated("Retry");
    writeFileSync(path.join(agent.cwd, "README.md"), "# A project, retried\n");
    writeFileSync(path.join(agent.cwd, "notes.txt"), "what I found\n");
    const claim = async (status: string) => ({ ticket: await s.w.ticketOf(agent), status, criteria: s.w.claimsOf(agent, status), gaps: status === "completed" ? "none" : "Not finished.", report: "Report." });
    for (const status of ["completed", "partial"]) {
      const refused = await s.w.tool(agent, "report_result", await claim(status));
      assert.equal(
        refused.text,
        [
          "Your worktree holds 2 things that are not on your branch tropero/implementer-1, and your owner receives only what is committed there:",
          "- changed, not committed: README.md",
          "- not tracked: notes.txt",
          "This report was not recorded.",
          'Commit what belongs to your work, unfinished work included, and delete what does not. Then call report_result again. If you cannot commit, report "not_done" and say why under gaps.',
        ].join("\n"),
      );
    }
    assert.equal(s.w.ledger.openRequestOf(agent.id)?.report, null);

    await s.w.report(agent, "I could not commit.", "not_done");
    const result = await s.resultOf("implementer-1");
    assert.equal(
      (result.split(">\n")[1] as string).split("\n\n")[0],
      [
        `Read by tropero on the agent's branch tropero/implementer-1, not the agent's account: it is at ${s.base.slice(0, 10)}, with no commit of its own.`,
        `uncommitted: its worktree ${agent.cwd} holds 2 things that are not on the branch: changed, not committed: README.md, not tracked: notes.txt.`,
      ].join("\n"),
    );

    // Đã commit hết thì báo cáo được ghi.
    const other = await s.isolated("Retry again");
    commit(other.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(other, "Done.");
    assert.match(await s.resultOf("implementer-2"), /with 1 commit of its own that changes 1 file: src\/retry\.ts\.\nNone of it is in your directory/);
  });
});

describe("the worktree of an agent that has finished", () => {
  it("is removed once its branch is in its owner's branch, and until then stays, so the agent can be continued in it", async () => {
    const s = await bench();
    const merged = await s.isolated("Retry");
    const kept = await s.isolated("Log");
    const first = commit(merged.cwd, "src/retry.ts", "export const retries = 3;\n");
    commit(kept.cwd, "src/log.ts", "export const log = 1;\n");
    await s.w.report(merged, "Done.");
    await s.w.report(kept, "Done.");
    const ref = /ref="(result:implementer-2#\d+)"/.exec(await s.resultOf("implementer-2"))?.[1] as string;
    const mergedRef = /ref="(result:implementer-1#\d+)"/.exec(await s.resultOf("implementer-1"))?.[1] as string;
    await until(() => s.w.ledger.getSession(kept.id)?.closedAt !== null && s.w.ledger.getSession(merged.id)?.closedAt !== null, "both agents to be closed");
    await quiesce(s.w);

    // Chưa ghép: cả hai thư mục ở lại qua các vòng quét.
    await s.sweep();
    assert.deepEqual([existsSync(merged.cwd), existsSync(kept.cwd)], [true, true]);

    sh(s.dir, "merge", "-q", "--ff-only", "tropero/implementer-1");
    // Nhánh chưa ghép được soi lại mười phút một lần, không phải ở mỗi vòng quét.
    s.w.advance(10 * MINUTE);
    await s.sweep();
    assert.deepEqual([existsSync(merged.cwd), existsSync(kept.cwd), s.branches(), sh(s.dir, "rev-parse", "HEAD")], [false, true, ["refs/heads/tropero/implementer-2"], first]);
    const refused = await s.w.tool(s.lead, "resume_agent", { ref: mergedRef, task: reply("OK"), acceptance: [DONE] });
    assert.equal(
      refused.text,
      'implementer-1 worked in a worktree of its own, which tropero has removed. Its session cannot be continued without that directory.\nDelegate a new agent and pass the ref in "files" so it can read what was done.',
    );

    // Agent chưa được ghép làm tiếp trong đúng thư mục cũ, và thư mục không bị gỡ dưới chân nó.
    await s.w.ok(s.lead, "resume_agent", { ref, task: reply("OK"), acceptance: [DONE] });
    await s.sweep();
    assert.deepEqual([existsSync(kept.cwd), s.w.ledger.getSession(kept.id)?.closedAt], [true, null]);
  });

  it("stays while the user has halted the session it worked for, even with its branch merged, and is removed once that session runs again", async () => {
    const s = await bench();
    const agent = await s.isolated("Retry");
    commit(agent.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(agent, "Done.");
    await until(() => s.w.ledger.getSession(agent.id)?.closedAt !== null, "the agent to be closed", 3 * TURN_MS);
    sh(s.dir, "merge", "-q", "--ff-only", "tropero/implementer-1");
    await s.w.orchestrator.haltSeats({ session: "lead-2" });
    await s.sweep();
    assert.deepEqual([existsSync(agent.cwd), s.branches()], [true, ["refs/heads/tropero/implementer-1"]]);

    s.w.orchestrator.resumeSeats({ session: "lead-2" });
    await s.sweep();
    assert.deepEqual([existsSync(agent.cwd), s.branches()], [false, []]);
  });

  it("is removed when its owner is closed: commits that were never merged are kept under a ref, and files that exist nowhere else wait for the user", async () => {
    const s = await bench();
    const unmerged = await s.isolated("Retry");
    const dirty = await s.isolated("Log");
    const head = commit(unmerged.cwd, "src/retry.ts", "export const retries = 3;\n");
    writeFileSync(path.join(dirty.cwd, "notes.txt"), "what I found\n");
    await s.w.report(unmerged, "Done.");
    await s.w.report(dirty, "I could not finish.", "not_done");
    await s.resultOf("implementer-1");
    await s.resultOf("implementer-2");
    await until(() => s.w.ledger.getSession(unmerged.id)?.closedAt !== null && s.w.ledger.getSession(dirty.id)?.closedAt !== null, "both agents to be closed");

    await s.w.orchestrator.closeSeat({ session: "lead-2" });
    await s.sweep();
    assert.deepEqual(
      [existsSync(unmerged.cwd), existsSync(path.join(dirty.cwd, "notes.txt")), sh(s.dir, "rev-parse", "refs/tropero/kept/implementer-1"), s.branches().sort()],
      [false, true, head, ["refs/heads/tropero/implementer-2", "refs/tropero/kept/implementer-1"]],
    );
    const [item] = s.w.orchestrator.inbox();
    assert.deepEqual(
      [item?.kind, item?.what, item?.done, item?.next],
      [
        "approval",
        "Removing the worktree of implementer-2 would delete files that exist nowhere else",
        "implementer-2 has finished, and its worktree was left in place. tropero removes nothing there until you decide.",
        ["tropero approve 1 tropero/implementer-2", "tropero deny 1"],
      ],
    );
    assert.match(item?.text ?? "", new RegExp(`^The agent implementer-2 has finished, and tropero wants to remove its worktree at ${path.dirname(dirty.cwd)}/implementer-2\\. These things exist only there and would be deleted with it:\\n- not tracked: notes\\.txt\\n`));

    await s.w.orchestrator.decide({ id: 1, approve: true, confirm: "tropero/implementer-2" });
    assert.deepEqual([existsSync(dirty.cwd), s.w.orchestrator.inbox(), s.w.ledger.work.standingWorktrees()], [false, [], []]);
    await quiesce(s.w);
  });

  it("is removed, once the user approves, only after the removal of another worktree of that repository has ended", async () => {
    const s = await bench();
    const other = await s.w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: s.dir });
    const dirty = await s.isolated("Log");
    writeFileSync(path.join(dirty.cwd, "notes.txt"), "what I found\n");
    await s.w.report(dirty, "I could not finish.", "not_done");
    await until(() => s.w.ledger.getSession(dirty.id)?.closedAt !== null, "the first agent to be closed", 3 * TURN_MS);
    await s.w.orchestrator.closeSeat({ session: "lead-2" });
    await s.sweep();
    assert.deepEqual(s.w.orchestrator.inbox().map((item) => item.next), [["tropero approve 1 tropero/implementer-1", "tropero deny 1"]]);

    // Lead thứ hai của cùng repo có một agent đã xong và đã gộp: vòng quét gỡ worktree của nó, mỗi lệnh gỡ kéo dài một giây.
    const merged = await s.w.delegate("implementer", "Retry", busy("OK", TURN_MS), ISOLATED, other);
    commit(merged.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(merged, "Done.");
    await until(() => s.w.ledger.getSession(merged.id)?.closedAt !== null, "the second agent to be closed", 3 * TURN_MS);
    sh(s.dir, "merge", "-q", "--ff-only", "tropero/implementer-2");
    const shim = gitShim(`case "$*" in *"worktree remove"*) mkdir "$SHIM/removing" 2>/dev/null || touch "$SHIM/overlap"; sleep 1; "$REAL" "$@"; code=$?; rmdir "$SHIM/removing" 2>/dev/null; exit $code;; esac`);
    try {
      s.w.advance(2 * MINUTE);
      void s.w.orchestrator.pump();
      await until(() => existsSync(path.join(shim.dir, "removing")), "the second worktree to be on its way out");
      await s.w.orchestrator.decide({ id: 1, approve: true, confirm: "tropero/implementer-1" });
      await s.w.orchestrator.settled();
      assert.deepEqual([existsSync(path.join(shim.dir, "overlap")), existsSync(dirty.cwd), existsSync(merged.cwd), s.w.ledger.work.standingWorktrees()], [false, false, false, []]);
    } finally {
      shim.restore();
    }
    await quiesce(s.w);
  });

  it("is not removed under an agent that was continued in it: the question to the user is withdrawn, and an approval typed for it deletes nothing", async () => {
    const s = await bench();
    const agent = await s.isolated("Log");
    writeFileSync(path.join(agent.cwd, "notes.txt"), "what I found\n");
    await s.w.report(agent, "I could not finish.", "not_done");
    const ref = /ref="(result:implementer-1#\d+)"/.exec(await s.resultOf("implementer-1"))?.[1] as string;
    await until(() => s.w.ledger.getSession(agent.id)?.closedAt !== null, "the agent to be closed");
    await s.sweep();
    assert.deepEqual(s.w.orchestrator.inbox().map((item) => item.next[0]), ["tropero approve 1 tropero/implementer-1"]);

    // Chủ cho agent làm tiếp trong đúng thư mục đó, và agent viết thêm.
    await s.w.ok(s.lead, "resume_agent", { ref, task: busy("OK", 3 * TURN_MS), acceptance: [DONE] });
    writeFileSync(path.join(agent.cwd, "new-work.ts"), "export const fresh = 1;\n");
    assert.deepEqual(s.w.orchestrator.inbox(), []);
    await assert.rejects(s.w.orchestrator.decide({ id: 1, approve: true, confirm: "tropero/implementer-1" }), /Item 1 was already canceled\./);
    assert.deepEqual([s.w.ledger.getSession(agent.id)?.closedAt, existsSync(path.join(agent.cwd, "new-work.ts"))], [null, true]);
  });

  it("is removed one at a time in one repository: a Lead's worktree and its agent's are never being removed at the same moment, and both go", async () => {
    const s = await shop();
    const lead = await s.give();
    const agent = await s.w.delegate("implementer", "Retry", busy("OK", TURN_MS), ISOLATED, lead);
    commit(agent.cwd, "src/retry.ts", "export const retries = 3;\n");
    await s.w.report(agent, "Done.");
    await until(() => s.w.ledger.getSession(agent.id)?.closedAt !== null, "the agent to be closed", 3 * TURN_MS);
    sh(lead.cwd, "merge", "-q", "--ff-only", "tropero/implementer-1");
    // Mỗi lệnh gỡ kéo dài thêm 0,3 giây, và ghi lại nếu nó bắt đầu khi một lệnh gỡ khác còn chạy.
    const shim = gitShim(`case "$*" in *"worktree remove"*) mkdir "$SHIM/removing" 2>/dev/null || touch "$SHIM/overlap"; touch "$SHIM/ran"; sleep 0.3; "$REAL" "$@"; code=$?; rmdir "$SHIM/removing" 2>/dev/null; exit $code;; esac`);
    try {
      // Đóng ghế của Lead mở một vòng quét, và vòng quét gỡ worktree của agent trong lúc `end_work` gỡ worktree của Lead.
      await s.w.ok(s.manager, "end_work", { staff: "lead-2" });
      await s.w.orchestrator.pump();
      await s.w.orchestrator.settled();
      assert.deepEqual([existsSync(path.join(shim.dir, "ran")), existsSync(path.join(shim.dir, "overlap"))], [true, false]);
      assert.deepEqual([existsSync(agent.cwd), existsSync(lead.cwd), s.w.orchestrator.inbox(), s.branches()], [false, false, [], [KEPT]]);
    } finally {
      shim.restore();
    }
    await quiesce(s.w);
  });

  it("of a Lead that carries work is judged by what the user declared and by where its commits went, also once that Lead's own branch is gone", async () => {
    const s = await shop({ declare: { worktree: { rebuildable: ["node_modules/"] } } });
    const lead = await s.give();
    // Lead sửa khai báo trên nhánh của nó: danh sách "dựng lại được" của người không đọc ở đó.
    commit(lead.cwd, ".tropero/project.json", JSON.stringify({ worktree: { rebuildable: ["node_modules/", "secrets/"] } }));
    const agent = await s.w.delegate("implementer", "Retry", busy("OK", TURN_MS), ISOLATED, lead);
    const made = commit(agent.cwd, "src/retry.ts", "export const retries = 3;\n");
    mkdirSync(path.join(agent.cwd, "node_modules", "left-pad"), { recursive: true });
    writeFileSync(path.join(agent.cwd, "node_modules", "left-pad", "index.js"), "");
    await s.w.report(agent, "Done.");
    await until(() => s.w.ledger.getSession(agent.id)?.closedAt !== null, "the agent to be closed", 3 * TURN_MS);
    sh(lead.cwd, "merge", "-q", "--ff-only", "tropero/implementer-1");

    // Việc kết thúc khi worktree của agent chưa được gỡ: hai lần gỡ chạy lần lượt, và lần nào đi trước thì commit của agent cũng
    // nằm ở ref lưu của Lead, không ở một ref riêng.
    await s.w.ok(s.manager, "end_work", { staff: "lead-2" });
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([existsSync(agent.cwd), s.w.orchestrator.inbox(), s.branches()], [false, [], [KEPT]]);
    assert.equal(sh(s.dir, "merge-base", "--is-ancestor", made, KEPT), "");
    await quiesce(s.w);

    // Còn thứ người không khai là dựng lại được thì vẫn hỏi, dù Lead đã tự thêm nó vào khai báo trên nhánh của mình.
    const second = await s.give({ ...WORK, title: "Second piece" }, "lead-3");
    commit(second.cwd, ".tropero/project.json", JSON.stringify({ worktree: { rebuildable: ["node_modules/", "secrets/"] } }));
    commit(second.cwd, ".gitignore", "node_modules/\nsecrets/\n");
    const other = await s.w.delegate("implementer", "Log", busy("OK", TURN_MS), ISOLATED, second);
    mkdirSync(path.join(other.cwd, "secrets"));
    writeFileSync(path.join(other.cwd, "secrets", "key.pem"), "k\n");
    await s.w.report(other, "Done.");
    await until(() => s.w.ledger.getSession(other.id)?.closedAt !== null, "the second agent to be closed", 3 * TURN_MS);
    s.w.advance(2 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([existsSync(other.cwd), s.w.orchestrator.inbox().map((item) => item.text.split("\n")[1])], [true, ["- ignored by Git, and not listed as rebuildable: secrets/"]]);
  });
});

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import type { AttachReply, TriggerSource } from "@tropero/orchestrator";
import { DONE, MINUTE, TOOLS, busy, project, quiesce, reply, repo, toNoon, until, world } from "./world.ts";

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SECRET = "5a1e0c9d8b7f6e5d4c3b2a19081726354453627180919a8b7c6d5e4f3a2b1c0d";
const sign = (body: Buffer) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
// Chữ đi kèm mỗi lời của người và mỗi báo cáo: đủ nhiều để một thân văn bản không được dọn lộ ra trong chỗ sổ cái chiếm.
const BULK = "The quick brown fox jumps over the lazy dog. ".repeat(1_200);
// Mỗi ngày có chừng này kB chữ như thế đi vào sổ cái: lời của người một lần, hai báo cáo.
const BULK_KB_A_DAY = (3 * BULK.length) / 1024;

describe("six simulated weeks of delegated tasks, hand-opened Leads, mail, questions, triggers, approvals, halts and renewals (D124)", () => {
  it("keeps the tables in memory at the size of the work in progress, and the ledger grows by its outline rows only once every text is past the time it is kept", async () => {
    // Dài hơn cửa sổ giữ dài nhất (30 ngày của trí nhớ về các lần giao của trigger) cộng hai tuần để so.
    const DAYS = 44;
    const KEEP_DAYS = 3;
    const shop = repo();
    const docs = repo();
    const source = (name: string, repoName: string, dir: string, auto: boolean): TriggerSource => ({ name, repo: repoName, project: dir, on: ["issues.opened"], say: "Reproduce each new issue.", from: [], auto, perDay: 20, tokensPerDay: 0, provider: "fake/manager" });
    const sources = [source("shop", "acme/shop", shop, true), source("docs", "acme/docs", docs, false)];
    const w = await world(
      {},
      {
        ...TOOLS,
        attach: { providers: ["fake"], secret: "s" },
        peers: true,
        trusted: () => true,
        work: { dir: project() },
        triggers: { sources: () => sources, secretOf: () => SECRET },
        retentionMs: KEEP_DAYS * DAY,
        expireAfterMs: KEEP_DAYS * DAY,
      },
    );
    toNoon(w);
    const seat = (handle: string) => w.ledger.findSessionByHandle(handle) as SessionRow;
    const settle = async () => {
      await w.orchestrator.settled();
      await w.orchestrator.pump();
      await w.orchestrator.settled();
    };
    let deliveries = 0;
    const issue = (name: string, repoName: string, title: string) => {
      const body = Buffer.from(JSON.stringify({ action: "opened", issue: { number: ++deliveries, title, body: `Steps for ${title}. ${BULK.slice(0, 3_000)}`, html_url: `https://github.com/${repoName}/issues/${deliveries}`, user: { login: "alice" }, author_association: "OWNER" }, repository: { full_name: repoName }, sender: { login: "alice" } }));
      return w.orchestrator.receiveTrigger({ name, event: "issues", delivery: `delivery-${deliveries}`, signature: sign(body), body });
    };
    const days: Array<{ stats: Record<string, number>; counts: ReturnType<typeof w.ledger.counts>; deliveries: number }> = [];

    for (let day = 1; day <= DAYS; day++) {
      // Một phiên người tự mở thành Lead, giao một việc, nhận kết quả, nhận một thư của Lead khác.
      const cwd = project();
      const session = await w.host.createSession({ provider: "fake/model", cwd });
      const answer: AttachReply = w.orchestrator.attachSession({ session: session.id, provider: "fake", cwd });
      assert.equal(answer.attach, true);
      const caller = w.ledger.resolveToken(answer.attach ? answer.token : "");
      assert.ok(caller);
      await w.host.deliver(session.id, { messageId: `said-${day}`, text: `Day ${day}: map the module. ${BULK}`, behavior: "queue" });
      await w.host.waitForTurn(session.id, 2_000);
      const accepted = await w.orchestrator.call(caller, "delegate_agent", { agent_type: "scout", title: `Map ${day}`, task: reply("MAPPED"), acceptance: [DONE] });
      assert.equal(accepted.isError, undefined, accepted.text);
      const hand = w.ledger.getSession(caller) as SessionRow;
      const scout = seat(/Accepted: (\S+)/.exec(accepted.text)?.[1] as string);
      await w.report(scout, `Day ${day}: the module has three parts. ${BULK}`);
      await until(async () => (await w.host.readTranscript(session.id, { limit: 50 })).some((entry) => entry.text.includes(`<agent-result agent="${scout.handle}"`)), `day ${day}: the result reaches the session the user opened`);
      await w.ok(w.lead, "message_peer", { peer: hand.handle, message: `Day ${day}: the build is green. ${BULK.slice(0, 3_000)}` });

      // Một phiên người mở mà không dùng tool nào: chỉ có dòng giữ chỗ.
      const unused = await w.host.createSession({ provider: "fake/model", cwd });
      assert.equal(w.orchestrator.attachSession({ session: unused.id, provider: "fake", cwd }).attach, true);
      await w.host.terminate(unused.id);

      // Một agent của lead-1 hỏi, người trả lời thay, agent báo cáo.
      const asker = await w.delegate("scout", `Ask ${day}`, busy("ASKED", 30));
      await w.ok(asker, "await_owner", { question: `Day ${day}: main or release?` });
      await w.orchestrator.answerAsUser({ agent: asker.handle as string, answer: "Main." });
      await w.report(asker, `Day ${day}: done on main. ${BULK}`);

      // Một sự kiện tự chạy tới Manager của repo; một sự kiện chờ người duyệt, ngày chẵn duyệt, ngày lẻ từ chối.
      assert.equal(issue("shop", "acme/shop", `Cart total ${day}`).result, "taken");
      assert.equal(issue("docs", "acme/docs", `Typo ${day}`).result, "waiting");
      await settle();
      const waiting = w.orchestrator.inbox().find((item) => item.act?.kind === "decide");
      assert.ok(waiting?.act?.kind === "decide", `day ${day}: the event waits for the user`);
      await w.orchestrator.decide({ id: waiting.act.id, approve: day % 2 === 0, ...(day % 2 === 0 ? {} : { note: "Not this one." }) });
      await settle();

      // Người dừng mọi phiên rồi cho chạy lại, đổi phiên của lead-1, và đóng Lead của ngày.
      await w.orchestrator.haltSeats({ all: true });
      w.orchestrator.resumeSeats({ all: true });
      await w.orchestrator.renewSeat({ session: "lead-1", note: false });
      await w.orchestrator.closeSeat({ session: hand.handle as string });
      // Mỗi ba ngày các Manager do trigger mở được cho nghỉ: sự kiện kế tiếp mở cái mới.
      if (day % 3 === 0) for (const open of w.ledger.openSeats().filter((candidate) => candidate.role === "manager")) await w.orchestrator.closeSeat({ session: open.handle as string });
      if (day % 4 === 0) {
        w.crash();
        await w.boot();
      }

      // Một ngày trôi qua, sáu giờ một bước: việc dọn chạy giữa các bước.
      for (let step = 0; step < 4; step++) {
        w.advance(6 * HOUR);
        await settle();
      }
      await quiesce(w);
      days.push({ stats: w.orchestrator.stats(), counts: w.ledger.counts(), deliveries: w.ledger.triggers.counts().deliveries });
    }

    // Bảng trong bộ nhớ: cuối mỗi ngày không còn gì của việc đã xong, và thứ theo dõi theo phiên chỉ có cho phiên đang mở.
    const tables = ["starting", "seating", "renewing", "hints", "dirty", "watched", "compacted", "cutTurns", "requestsRunning", "haltsActive", "triggersRunning", "preparingWork", "settlingWorktrees", "removalQueues", "submissionQueues", "gateLines", "adopting", "unnamedLeads"];
    for (const [index, { stats, counts }] of days.entries()) {
      assert.deepEqual(Object.fromEntries(tables.map((name) => [name, stats[name]])), Object.fromEntries(tables.map((name) => [name, 0])), `day ${index + 1}`);
      assert.ok((stats.watchedStatuses ?? 0) <= counts.openSessions && (stats.repeats ?? 0) <= counts.openSessions, `day ${index + 1}: status and repeat tracking are kept only for open sessions (${stats.watchedStatuses}, ${stats.repeats}, ${counts.openSessions})`);
      assert.ok((stats.triggerSourcesSeen ?? 0) <= sources.length, `day ${index + 1}: one entry a trigger`);
    }

    // Sổ cái: các bảng của việc đang chạy không cao hơn hai tuần đầu, và trí nhớ về các lần giao của trigger dừng ở 30 ngày.
    const early = days.slice(0, 14);
    const late = days.slice(-14);
    const peak = (span: typeof days, read: (day: (typeof days)[number]) => number) => Math.max(...span.map(read));
    for (const name of ["openSessions", "operations", "asks", "worktrees"] as const) {
      assert.ok(peak(late, (day) => day.counts[name]) <= peak(early, (day) => day.counts[name]), `${name} in the last two weeks: ${peak(late, (day) => day.counts[name])}, in the first two: ${peak(early, (day) => day.counts[name])}`);
    }
    assert.ok(peak(late, (day) => day.deliveries) <= 30 * sources.length, `deliveries remembered: ${peak(late, (day) => day.deliveries)}`);
    // Mỗi phiên giữ một token (phiên đã đóng còn được tiếp tục). Phần dư là của phiên mở tay chưa gọi tool, và nó không tăng.
    const spare = (day: (typeof days)[number]) => day.counts.tokens - day.counts.sessions;
    assert.ok(peak(late, spare) <= peak(early, spare), `tokens beyond one a session in the last two weeks: ${peak(late, spare)}, in the first two: ${peak(early, spare)}`);

    // Chữ: mỗi ngày BULK_KB_A_DAY kB đi vào, và sau hạn lưu không thân nào ở lại. Thứ còn tăng là các dòng khung, đo được 40 kB một
    // ngày với lượng việc này; một thân văn bản bị giữ lại mỗi ngày thêm ít nhất 52 kB.
    const OUTLINE_KB_A_DAY = 60;
    const grown = ((days.at(-1)?.counts.usedKb ?? 0) - (days.at(-8)?.counts.usedKb ?? 0)) / 7;
    assert.ok(BULK_KB_A_DAY > 2 * OUTLINE_KB_A_DAY, "the text of a day outweighs its outline rows");
    assert.ok(grown <= OUTLINE_KB_A_DAY, `the ledger grew ${Math.round(grown)} kB a day in the last week, with ${Math.round(BULK_KB_A_DAY)} kB of text coming in each day`);

    assert.deepEqual(w.orchestrator.inbox(), [], "nothing is left waiting for the user");
    assert.deepEqual(w.ledger.openOperations(), []);
    assert.deepEqual(w.ledger.check(), []);
  });
});

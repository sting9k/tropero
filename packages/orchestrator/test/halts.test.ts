import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError, sleep } from "@tropero/core";
import type { SeatRole, SessionRow, SubmissionRow } from "@tropero/ledger";
import { describeHalt, haltNotice, staffHaltedMessage } from "@tropero/orchestrator";
import { gitShim } from "../../git/test/shim.ts";
import { DONE, MINUTE, TOOLS, WORK, busy, commit, hold, nest, project, quiesce, repo, sh, shop, until, workReport, world, type World } from "./world.ts";

const SAID = "Stop the work at once if the migration starts to fail.";
const WHY = "The migration is failing on every run, and the Leads keep retrying it.";
const open = (w: World, role: SeatRole, cwd: string) => w.orchestrator.openSeat({ role, provider: "fake/model", cwd });
const refused = async (w: World, caller: SessionRow, tool: string, args: Record<string, unknown> = {}) => {
  const result = await w.tool(caller, tool, args);
  assert.equal(result.isError, true, result.text);
  return result.text;
};
const failure = async (attempt: Promise<unknown> | (() => unknown)) => {
  let caught: unknown;
  await (typeof attempt === "function" ? Promise.resolve().then(attempt) : attempt).catch((error: unknown) => (caught = error));
  assert.ok(isTroperoError(caught), `expected a refusal, got ${String(caught)}`);
  return `${caught.message}\n${caught.nextAction ?? ""}`;
};
/** Tuổi đổi theo từng lần chạy: bỏ khỏi phép so. */
const steady = (text: string) => text.replaceAll(/\b\d+s\b/g, "0s");
/** Các tin tropero đã gửi một phiên, bỏ dấu mang mã tin ở cuối mỗi tin. */
const mail = async (w: World, seat: SessionRow) => (await w.inboxOf(w.ledger.getSession(seat.id) as SessionRow)).map((text) => text.replace(/\n\n<tropero-message id="[^"]+"\/>$/, ""));
const now = (w: World, seat: SessionRow) => w.ledger.getSession(seat.id) as SessionRow;
const halted = (w: World) => w.ledger.haltedSeats().map((seat) => seat.handle);
/** Ngày giờ một ghế bị dừng, như tin của nó phải viết. */
const whenHalted = (w: World, seat: SessionRow) => {
  const at = new Date(now(w, seat).haltedAt as number).toISOString();
  return `${at.slice(0, 10)} at ${at.slice(11, 16)} UTC`;
};
const END = (name: string) => `End your turn now. Only the user can resume it, with "tropero resume ${name}": tell them that if they wrote to you. Nothing was deleted, and what is sent here meanwhile is kept.`;
const REFUSED = (name: string) => `The user halted this session 0s ago: no tool of tropero runs here until the user resumes it.\n${END(name)}`;
const NOTICE = (when: string, agents: string) =>
  [
    `[tropero] Automated system notice. The user halted this session on ${when}, and has now resumed it.`,
    "- While it was halted, none of your tools ran. What was sent to you meanwhile was kept, and follows this message.",
    `- Any turn you were in was cancelled.${agents}`,
    "- Nothing was deleted: assignments, branches, worktrees and uncommitted files are as they were.",
    "The user resumed you, so the work goes on. Look at where it stands before you act: what you had started may be half done.",
  ].join("\n");

/** Tên các phiên host còn mở. */
const live = async (w: World) => (await w.host.listSessions()).filter((session) => session.status !== "closed").map((session) => session.title).sort();

/**
 * chief-1 đã nghe người nói; manager-1 ở `/tmp` với lead-1 dưới nó; lead-2 ở một dự án khác, không có Manager nên thuộc về Chief.
 * lead-1 có implementer-1 đang làm một lượt dài.
 */
async function floor() {
  const w = await world({}, TOOLS);
  const there = project();
  const manager = await open(w, "manager", "/tmp");
  const chief = await open(w, "chief", there);
  const other = await open(w, "lead", there);
  await w.say(SAID, chief);
  const builder = await w.delegate("implementer", "Run the migration", busy("X", 5_000));
  const resultOf = (agent: SessionRow) => {
    const request = w.ledger.latestRequestFor(agent.id);
    const result = request ? w.ledger.resultForRequest(request.id) : null;
    return result ? [result.status, result.reason, result.detail] : null;
  };
  return { w, there, manager, chief, other, lead: w.lead, builder, resultOf };
}

describe("tropero halt, typed by the user", () => {
  it("with --all halts every session: turns are cancelled, agents are stopped below before above, nothing is closed or deleted, and the user reads one line per session", async () => {
    const f = await floor();
    const { w } = f;
    const scout = await nest(w, f.builder, "scout-7", busy("Y", 5_000));
    // lead-2 đang ở giữa một lượt dài của chính nó.
    await w.host.deliver(f.other.hostSessionId, { messageId: "user-long", text: busy("Z", 5_000), behavior: "queue" });
    await until(async () => (await w.host.getSession(f.other.hostSessionId))?.status === "running", "lead-2 to be in a turn");

    const report = await w.orchestrator.haltSeats({ all: true });
    assert.equal(
      describeHalt(report, true),
      [
        'Halted 4 sessions: nothing in them runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.',
        "- chief-1 (Chief): halted",
        "- manager-1 (Manager): halted",
        "- lead-1 (Lead): halted; stopped 2 agents (scout-7, implementer-1)",
        "- lead-2 (Lead): halted",
      ].join("\n"),
    );
    assert.equal((await w.host.getSession(f.other.hostSessionId))?.status, "idle", "the turn of lead-2 was cancelled");
    assert.deepEqual(
      [f.resultOf(f.builder), f.resultOf(scout)],
      [
        ["canceled", "stopped", "Stopped because the user halted the session it worked for."],
        ["canceled", "owner_ended", "Stopped together with its owner implementer-1."],
      ],
    );
    assert.deepEqual([now(w, f.builder).closedAt !== null, now(w, scout).closedAt !== null], [true, true]);
    // Ghế còn mở, phiên host của nó còn nguyên, và nó hiện ra là `halted` chứ không phải rảnh.
    assert.deepEqual(w.ledger.openSeats().map((seat) => seat.handle), ["lead-1", "manager-1", "chief-1", "lead-2"]);
    assert.deepEqual(w.orchestrator.trees().map((tree) => [tree.nodes[0]?.handle, tree.nodes[0]?.state]), [["chief-1", "halted"], ["manager-1", "halted"], ["lead-1", "halted"], ["lead-2", "halted"]]);
    for (const seat of [f.chief, f.manager, f.lead, f.other]) assert.ok(await w.host.getSession(seat.hostSessionId), `${seat.handle} keeps its host session`);
    // Mọi tool của một ghế bị dừng bị từ chối, kể cả tool chỉ đọc.
    assert.equal(steady(await refused(w, f.lead, "list_agents")), REFUSED("lead-1"));
    assert.equal(steady(await refused(w, f.chief, "list_staff")), REFUSED("chief-1"));

    // Dừng lần nữa không đổi gì: mốc cũ được giữ, và người đọc đúng điều đó.
    const stamps = w.ledger.haltedSeats().map((seat) => seat.haltedAt);
    w.advance(MINUTE);
    const again = await w.orchestrator.haltSeats({ all: true });
    assert.equal(
      describeHalt(again, true),
      [
        "Nothing new was halted: every session in that scope was halted already.",
        "- chief-1 (Chief): was already halted",
        "- manager-1 (Manager): was already halted",
        "- lead-1 (Lead): was already halted; stopped 2 agents (scout-7, implementer-1)",
        "- lead-2 (Lead): was already halted",
      ].join("\n"),
    );
    assert.deepEqual(w.ledger.haltedSeats().map((seat) => seat.haltedAt), stamps);
    // Mỗi ghế vẫn chỉ có một tin chờ nó, không phải một tin cho mỗi lần dừng.
    assert.deepEqual([f.chief, f.manager, f.lead, f.other].map((seat) => w.ledger.messagesTo(seat.id, "halt_notice", 0).length), [1, 1, 1, 1]);
    // Tin của lead-1 kể agent của chính nó; agent lồng bên dưới (kết quả số 1 của cây) đã nằm trong kết quả của chủ nó.
    const when = whenHalted(w, f.lead);
    w.orchestrator.resumeSeats({ session: "lead-1" });
    await until(async () => (await mail(w, f.lead)).length === 1, "lead-1 to read that it was halted");
    assert.deepEqual(await mail(w, f.lead), [NOTICE(when, " This agent of yours was stopped by the halt, and no result message will arrive for it: implementer-1 (what it had done is kept as result:implementer-1#2).")]);
    await quiesce(w);
  });

  it("on one session halts it and what is under it only; its supervisor is told, what is written to it is kept, and after resume it reads one notice first, then each kept thing once", async () => {
    const f = await floor();
    const { w } = f;
    const report = await w.orchestrator.haltSeats({ session: "manager-1" });
    assert.deepEqual(report.nodes.map((node) => [node.handle, node.state, node.stopped]), [["manager-1", "halted", []], ["lead-1", "halted", ["implementer-1"]]]);
    assert.deepEqual(halted(w), ["lead-1", "manager-1"]);
    await until(async () => (await mail(w, f.chief)).length === 1, "the Chief to be told");
    assert.deepEqual(await mail(w, f.chief), [
      "[tropero] Automated system notice. The user halted manager-1, with the session under it. Nothing runs there until the user resumes them: their tools are refused, what you write to them is kept, and their submissions are not examined. Work, branches and worktrees are as they were. Do not hand that work to another session and do not work around the halt: only the user ends it.",
    ]);
    // Chief còn chạy: nó thấy cấp dưới bị dừng, và thư nó viết được giữ lại kèm lý do.
    assert.match(steady(await w.ok(f.chief, "list_staff")), /^You supervise 2 sessions:\n- manager-1 \(Manager\) in \/tmp: halted by the user, runs again only when the user resumes it; supervises lead-1\n- lead-2 \(Lead\) in [^\n]+: idle; no agents open\n/);
    assert.match(await w.ok(f.chief, "message_staff", { staff: "manager-1", message: "Tell me where the migration stands." }), / The user halted manager-1: the message is kept, and manager-1 reads it when the user resumes it\. Only the user can do that\.$/);

    // Thời gian trôi, vòng quét chạy: không gì tới ghế bị dừng, và nó không bị nhắc.
    const before = { manager: (await mail(w, f.manager)).length, lead: (await mail(w, f.lead)).length };
    w.advance(30 * MINUTE);
    await w.orchestrator.pump();
    await quiesce(w);
    assert.deepEqual({ manager: (await mail(w, f.manager)).length, lead: (await mail(w, f.lead)).length }, before);

    const when = [whenHalted(w, f.manager), whenHalted(w, f.lead)];
    // Một Lead người mở dưới Manager đang bị dừng không bị dừng theo, nên không được đếm là vừa chạy lại.
    await open(w, "lead", "/tmp");
    assert.deepEqual(w.orchestrator.resumeSeats({ session: "manager-1" }), { resumed: ["manager-1", "lead-1"] });
    assert.deepEqual(halted(w), []);
    await until(async () => (await mail(w, f.manager)).length === before.manager + 2 && (await mail(w, f.lead)).length === before.lead + 1, "the kept messages to arrive");
    const [notice, kept] = (await mail(w, f.manager)).slice(before.manager);
    assert.equal(notice, NOTICE(when[0] as string, ""));
    assert.match(kept as string, /<seat-message from="chief-1" [^>]*>\nTell me where the migration stands\.\n<\/seat-message>/);
    assert.deepEqual((await mail(w, f.lead)).slice(before.lead), [
      NOTICE(when[1] as string, " This agent of yours was stopped by the halt, and no result message will arrive for it: implementer-1 (what it had done is kept as result:implementer-1#1)."),
    ]);
    await until(async () => (await mail(w, f.chief)).length === 2, "the Chief to be told of the resume");
    assert.equal((await mail(w, f.chief))[1], "[tropero] Automated system notice. The user resumed manager-1, with the session under it: they run again, and what was kept for them is being delivered.");
    // Ghế chạy lại như trước: tool của nó trả lời.
    assert.equal(await w.ok(f.lead, "list_agents"), "No agents are working for you.");
    await quiesce(w);
    // Không tin nào tới hai lần sau khi mọi thứ đã lắng.
    assert.deepEqual([(await mail(w, f.manager)).length, (await mail(w, f.lead)).length, (await mail(w, f.chief)).length], [before.manager + 2, before.lead + 1, 2]);
  });

  it("is read first by a session that runs again, also before what was already waiting for that session when the halt came", async () => {
    const f = await floor();
    const { w } = f;
    const { deliver } = w.host;
    // Thư của Chief chưa tới được manager-1 lúc lệnh dừng tới: host không nhận tin nào cho nó.
    let tried = false;
    w.host.deliver = async (id, delivery) => {
      if (id !== f.manager.hostSessionId) return deliver.call(w.host, id, delivery);
      tried = true;
      throw new Error("The agent host did not take the message.");
    };
    await w.ok(f.chief, "message_staff", { staff: "manager-1", message: "Tell me where the migration stands." });
    await until(() => tried, "the message to be on its way to manager-1");
    const before = (await mail(w, f.manager)).length;
    await w.orchestrator.haltSeats({ session: "manager-1" });
    w.host.deliver = deliver;
    const when = whenHalted(w, f.manager);
    w.orchestrator.resumeSeats({ session: "manager-1" });
    await until(async () => (await mail(w, f.manager)).length === before + 2, "the notice and the kept message to arrive");
    const [notice, kept] = (await mail(w, f.manager)).slice(before);
    assert.equal(notice, NOTICE(when, ""));
    assert.match(kept as string, /<seat-message from="chief-1" [^>]*>\nTell me where the migration stands\.\n<\/seat-message>/);
    await quiesce(w);
  });

  it("says which agents the agent host would not stop and which turn it would not cancel; the sessions are halted all the same, and running the command again stops what was left", async () => {
    const f = await floor();
    const { w } = f;
    const { terminate, cancelTurn } = w.host;
    w.host.terminate = async (id) => {
      if (id === f.builder.hostSessionId) throw new Error("the host is not answering");
      return terminate.call(w.host, id);
    };
    w.host.cancelTurn = async (id) => {
      if (id === f.other.hostSessionId) throw new Error("the host is not answering");
      return cancelTurn.call(w.host, id);
    };
    const report = await w.orchestrator.haltSeats({ all: true });
    assert.equal(
      describeHalt(report, true),
      [
        'Halted 4 sessions: nothing in them runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.',
        "- chief-1 (Chief): halted",
        "- manager-1 (Manager): halted",
        "- lead-1 (Lead): halted; still running, because the agent host would not stop it: implementer-1",
        "- lead-2 (Lead): halted; the agent host would not cancel the turn it was in (the host is not answering), but its tools are refused",
        'Some agents are still running. To stop them, halt again in a moment: "tropero halt <name>" for one session and those under it, or "tropero halt --all".',
      ].join("\n"),
    );
    assert.deepEqual([halted(w).length, now(w, f.builder).closedAt, f.resultOf(f.builder)], [4, null, null]);
    // Agent còn chạy đó cũng không gọi được tool nào: nó thuộc một cây đang bị dừng.
    assert.equal(steady(await refused(w, f.builder, "notify_owner", { message: "Still migrating." })), `The user halted lead-1, the session you work for 0s ago: no tool of tropero runs here until the user resumes it.\n${END("lead-1")}`);

    w.host.terminate = terminate;
    w.host.cancelTurn = cancelTurn;
    const again = await w.orchestrator.haltSeats({ session: "lead-1" });
    assert.deepEqual(again.nodes, [{ handle: "lead-1", role: "lead", state: "already_halted", turnKept: null, stopped: ["implementer-1"], running: [] }]);
    assert.deepEqual(f.resultOf(f.builder), ["canceled", "stopped", "Stopped because the user halted the session it worked for."]);
    // Tin chờ lead-1 kể điều đúng sau lần dừng thứ hai: agent đó đã bị dừng, không còn "kết quả sẽ tới như thường".
    const when = whenHalted(w, f.lead);
    w.orchestrator.resumeSeats({ session: "lead-1" });
    await until(async () => (await mail(w, f.lead)).length === 1, "lead-1 to read that it was halted");
    assert.deepEqual(await mail(w, f.lead), [NOTICE(when, " This agent of yours was stopped by the halt, and no result message will arrive for it: implementer-1 (what it had done is kept as result:implementer-1#1).")]);
    await quiesce(w);
  });

  it("tells a session which of its agents the agent host would not stop, and the result of each reaches it as usual once it runs again", async () => {
    const f = await floor();
    const { w } = f;
    const { terminate } = w.host;
    w.host.terminate = async () => {
      throw new Error("the host is not answering");
    };
    await w.orchestrator.haltSeats({ session: "lead-1" });
    w.host.terminate = terminate;
    const when = whenHalted(w, f.lead);
    w.orchestrator.resumeSeats({ session: "lead-1" });
    await until(async () => (await mail(w, f.lead)).length === 1, "lead-1 to read that it was halted");
    assert.deepEqual(await mail(w, f.lead), [NOTICE(when, " implementer-1 could not be stopped then. Its result arrives as usual.")]);
    // Lượt của agent đó đã bị huỷ lúc dừng: khi cây chạy lại, nó được xét như mọi agent khác và lead-1 đọc kết quả của nó.
    await until(async () => (await mail(w, f.lead)).length === 2, "lead-1 to read the result");
    assert.match((await mail(w, f.lead))[1] as string, /<agent-result agent="implementer-1" [^>]*status="canceled" ref="result:implementer-1#1" cause="turn_canceled"/);
    await quiesce(w);
  });

  it("is refused where there is nothing to halt or to resume, and a halted session is not renewed or driven from the command line until it is resumed; closing it stays possible", async () => {
    const w = await world({}, TOOLS);
    // Không có Chief: Lead dưới một Manager không phải là "cấp dưới của Chief".
    await open(w, "manager", "/tmp");
    assert.equal(await failure(w.orchestrator.haltSeats({ staff: true })), 'No Chief is open, so no session is under one.\nName a session, or halt every session with "tropero halt --all".');
    await w.orchestrator.closeSeat({ session: "manager-1" });
    assert.equal(await failure(w.orchestrator.haltSeats({ session: "lead-9" })), 'No Lead, Manager or Chief is called "lead-9".\nRun "tropero status" to see them.');
    assert.equal(await failure(() => w.orchestrator.resumeSeats({ all: true })), 'No session is halted.\n"tropero status" shows every session.');
    const other = await open(w, "lead", project());
    await w.orchestrator.haltSeats({ session: "lead-2" });
    assert.equal(await failure(() => w.orchestrator.resumeSeats({ session: "lead-1" })), "lead-1 is not halted, and no session under it is.\nHalted now: lead-2.");
    assert.equal(await failure(w.orchestrator.renewSeat({ session: "lead-2" })), 'lead-2 is halted.\nResume it first with "tropero resume lead-2", then renew it.');
    assert.equal(await failure(w.orchestrator.callAsUser({ session: "lead-2", tool: "list_agents", args: {} })), 'lead-2 is halted: nothing runs in it until you resume it.\nRun "tropero resume lead-2" first.');
    // lead-1 không bị dừng, nên vẫn chạy như thường.
    assert.equal(await w.ok(w.lead, "list_agents"), "No agents are working for you.");
    const closed = await w.orchestrator.closeSeat({ session: "lead-2" });
    assert.deepEqual([closed.handle, now(w, other).closedAt !== null, halted(w)], ["lead-2", true, []]);

    // Một Chief không có cấp dưới, rồi không còn ghế nào: không có gì để dừng, và người lẫn Chief đọc đúng điều đó.
    const chief = await open(w, "chief", project());
    await w.orchestrator.closeSeat({ session: "lead-1" });
    await w.say(SAID, chief);
    assert.equal(await refused(w, chief, "stop_hierarchy", { scope: "staff", reason: WHY }), "You supervise no session right now, so there is nothing to halt.\nlist_staff shows who is under you.");
    assert.equal(await failure(w.orchestrator.haltSeats({ staff: true })), 'No session is open under the Chief.\nRun "tropero status" to see the sessions.');
    await w.orchestrator.closeSeat({ session: "chief-1" });
    // Dừng tất cả thì không bị từ chối: nó còn giữ thứ chưa mở (ca của trigger kiểm điều đó).
    assert.equal(describeHalt(await w.orchestrator.haltSeats({ all: true }), true), "No session is open, so none was halted.");
    await quiesce(w);
  });

  it("follows the sessions as they are: one opened while the halt is under way is halted too, and one closed meanwhile is left out of the report", async () => {
    const f = await floor();
    const { w } = f;
    const { cancelTurn } = w.host;
    let changed = false;
    // Giữa lượt huỷ lượt đầu tiên, người mở một Lead mới dưới Chief và đóng lead-2.
    w.host.cancelTurn = async (id) => {
      if (!changed) {
        changed = true;
        await open(w, "lead", f.there);
        await w.orchestrator.closeSeat({ session: "lead-2" });
      }
      return cancelTurn.call(w.host, id);
    };
    const report = await w.orchestrator.haltSeats({ staff: true });
    w.host.cancelTurn = cancelTurn;
    assert.deepEqual(report.nodes.map((node) => [node.handle, node.state]), [["manager-1", "halted"], ["lead-1", "halted"], ["lead-3", "halted"]]);
    assert.deepEqual(halted(w), ["lead-1", "manager-1", "lead-3"]);
    await quiesce(w);
  });

  it("is not started a second time by a sweep that comes while it is under way, and the supervisor of a session with no agent is told at once", async () => {
    const f = await floor();
    const { w } = f;
    const { cancelTurn } = w.host;
    const calls: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    w.host.cancelTurn = async (id) => {
      calls.push(id);
      await held;
      return cancelTurn.call(w.host, id);
    };
    const halting = w.orchestrator.haltSeats({ session: "lead-2" });
    await until(() => calls.length === 1, "the halt to reach the agent host");
    w.advance(2 * MINUTE);
    await w.orchestrator.pump();
    release();
    await halting;
    w.host.cancelTurn = cancelTurn;
    assert.deepEqual(calls, [f.other.hostSessionId]);
    // Không agent nào bị dừng, nên không gì khác đánh thức vòng xử lý: tin cho Chief vẫn đi ngay.
    await until(async () => (await mail(w, f.chief)).length === 1, "the Chief to be told");
    assert.deepEqual(await mail(w, f.chief), [
      "[tropero] Automated system notice. The user halted lead-2. Nothing runs there until the user resumes it: its tools are refused, what you write to it is kept, and its submissions are not examined. Work, branches and worktrees are as they were. Do not hand that work to another session and do not work around the halt: only the user ends it.",
    ]);
    await quiesce(w);
  });

  it("waits for an agent that was being started when the halt came, and stops it with the rest", async () => {
    const f = await floor();
    const { w } = f;
    const { createSession } = w.host;
    let creating = false;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    w.host.createSession = async (spec) => {
      creating = true;
      await held;
      return createSession.call(w.host, spec);
    };
    const starting = w.tool(f.lead, "delegate_agent", { agent_type: "scout", title: "Map the schema", task: busy("M", 5_000), acceptance: [DONE] });
    await until(() => creating, "the new agent to be on its way to the host");
    w.host.createSession = createSession;
    const halting = w.orchestrator.haltSeats({ session: "lead-1" });
    await sleep(150);
    release();
    assert.deepEqual((await halting).nodes.map((node) => [node.handle, node.stopped]), [["lead-1", ["implementer-1", "scout-1"]]]);
    await starting;
    const scout = w.ledger.findSessionByHandle("scout-1") as SessionRow;
    assert.deepEqual([scout.closedAt !== null, f.resultOf(scout)?.slice(0, 2)], [true, ["canceled", "stopped"]]);
    await quiesce(w);
  });

  it("refuses an agent whose delegation had passed the door when the halt came but had not taken its place yet: no agent is started after the halt has swept", async () => {
    const w = await world({ models: { fake: [{ id: "model", aliases: [], thinking: [] }, { id: "deep", aliases: [], thinking: [] }] } }, { ...TOOLS, modelChoices: ["fake/deep"] });
    const listing = hold(w, "listModels");
    const starting = w.tool(w.lead, "delegate_agent", { agent_type: "scout", title: "Map the schema", task: busy("M", 5_000), acceptance: [DONE], model: "fake/deep" });
    await until(listing.reached, "the delegation to be waiting for the agent host");
    assert.deepEqual((await w.orchestrator.haltSeats({ session: "lead-1" })).nodes.map((node) => [node.handle, node.stopped]), [["lead-1", []]]);
    listing.release();
    const result = await starting;
    assert.deepEqual([result.isError, steady(result.text)], [true, REFUSED("lead-1")]);
    assert.equal(w.ledger.findSessionByHandle("scout-1"), null);
    assert.deepEqual(await live(w), ["lead-1"]);
    await quiesce(w);
  });

  it("opens nothing for a Chief that was halted while the session it asked for was being created: the new host session is stopped, and no session is recorded", async () => {
    const w = await world({}, { ...TOOLS, trusted: () => true, work: { dir: project() } });
    const chief = await open(w, "chief", project());
    await w.say(SAID, chief);
    const creating = hold(w, "createSession");
    const starting = w.tool(chief, "start_coordinator", { role: "manager", directory: repo(), part: "The migration is yours." });
    await until(creating.reached, "the Manager to be on its way to the agent host");
    assert.deepEqual((await w.orchestrator.haltSeats({ all: true })).nodes.map((node) => node.handle).sort(), ["chief-1", "lead-1"]);
    creating.release();
    const result = await starting;
    assert.deepEqual([result.isError, steady(result.text)], [true, REFUSED("chief-1")]);
    assert.deepEqual([w.ledger.openSeats().map((seat) => seat.handle).sort(), await live(w)], [["chief-1", "lead-1"], ["chief-1", "lead-1"]]);
    await quiesce(w);
  });

  it("cancels the turn in which the session it leaves was to write a hand-over note, when the user halted that session just as the note was asked for", async () => {
    const f = await floor();
    const { w } = f;
    const asking = hold(w, "getSession");
    const renewing = w.orchestrator.renewSeat({ session: "lead-2" });
    await until(asking.reached, "the renewal to be about to ask for the note");
    await w.orchestrator.haltSeats({ session: "lead-2" });
    asking.release();
    assert.equal(await failure(renewing), 'lead-2 is halted.\nResume it first with "tropero resume lead-2", then renew it.');
    const transcript = await w.host.readTranscript(f.other.hostSessionId, { limit: 50 });
    assert.deepEqual([transcript.at(-1)?.role, /hand-?over|handoff|note/i.test(transcript.at(-1)?.text ?? ""), (await w.host.getSession(f.other.hostSessionId))?.status], ["user", true, "idle"]);
    await quiesce(w);
  });

  it("does not move a session to a new host session when the user halted it while that host session was being created: the renewal is refused and the session stays where it was", async () => {
    const f = await floor();
    const { w } = f;
    const creating = hold(w, "createSession");
    const renewing = w.orchestrator.renewSeat({ session: "lead-2", note: false });
    await until(creating.reached, "the new host session to be on its way");
    await w.orchestrator.haltSeats({ session: "lead-2" });
    creating.release();
    assert.equal(await failure(renewing), 'lead-2 is halted.\nResume it first with "tropero resume lead-2", then renew it.');
    const after = now(w, f.other);
    assert.deepEqual([after.hostSessionId, after.generation, after.haltedAt !== null], [f.other.hostSessionId, f.other.generation, true]);
    await until(async () => (await live(w)).length === 5, "the host session that was not used to be stopped");
    assert.deepEqual(await live(w), ["chief-1", "implementer-1: Run the migration", "lead-1", "lead-2", "manager-1"]);
    await quiesce(w);
  });

  it("does not tell a halted supervisor about a session that is halted under it later: when both run again, the supervisor reads only that it was halted itself", async () => {
    const w = await world({}, TOOLS);
    const there = project();
    const chief = await open(w, "chief", there);
    await w.orchestrator.haltSeats({ session: "chief-1" });
    await open(w, "lead", there);
    assert.deepEqual((await w.orchestrator.haltSeats({ session: "lead-2" })).nodes.map((node) => [node.handle, node.state]), [["lead-2", "halted"]]);
    const when = whenHalted(w, chief);
    assert.deepEqual(w.orchestrator.resumeSeats({ session: "chief-1" }), { resumed: ["chief-1", "lead-1", "lead-2"] });
    await until(async () => (await mail(w, chief)).length === 1, "the Chief to read that it was halted");
    await quiesce(w);
    assert.deepEqual(await mail(w, chief), [NOTICE(when, "")]);
  });

  it("tells a supervisor that was halted after a session under it that the session runs again, when one resume takes both: the supervisor had read that it was halted", async () => {
    const f = await floor();
    const { w } = f;
    await w.orchestrator.haltSeats({ session: "lead-2" });
    await until(async () => (await mail(w, f.chief)).length === 1, "the Chief to read that lead-2 was halted");
    w.advance(MINUTE);
    await w.orchestrator.haltSeats({ session: "chief-1" });
    const when = whenHalted(w, f.chief);
    assert.deepEqual(w.orchestrator.resumeSeats({ session: "chief-1" }), { resumed: ["chief-1", "manager-1", "lead-1", "lead-2"] });
    await until(async () => (await mail(w, f.chief)).length === 3, "the Chief to read that it was halted, then that lead-2 runs again");
    await quiesce(w);
    // manager-1 bị dừng cùng lúc với Chief: Chief chưa từng đọc là nó bị dừng, nên không có tin nào về nó.
    assert.deepEqual((await mail(w, f.chief)).slice(1), [NOTICE(when, ""), "[tropero] Automated system notice. The user resumed lead-2: it runs again, and what was kept for it is being delivered."]);
  });

  it("is finished at the next start when tropero dies in the middle of it: every session stays halted, the agents are stopped, and each session is told once", async () => {
    const f = await floor();
    const { w } = f;
    const { terminate } = w.host;
    // Tiến trình "chết" đúng lúc đang dừng agent đầu tiên: lời gọi tới host không bao giờ trả về.
    let reached = false;
    w.host.terminate = () => {
      reached = true;
      return new Promise<void>(() => undefined);
    };
    void w.orchestrator.haltSeats({ all: true });
    await until(() => reached, "the halt to reach the agents");
    assert.equal(halted(w).length, 4, "the sessions are marked before anything is stopped");
    assert.equal(await failure(() => w.orchestrator.resumeSeats({ session: "lead-1" })), "lead-1 is still being halted.\nRun this again in a moment.");
    w.crash();
    w.host.terminate = terminate;
    // Host trả lời chậm: lượt làm nốt chạy ở nền, ngoài hàng đợi của vòng xử lý, và `settled()` phải chờ cả nó.
    const { cancelTurn } = w.host;
    w.host.cancelTurn = async (id) => {
      await sleep(200);
      return cancelTurn.call(w.host, id);
    };
    await w.boot();
    await w.orchestrator.pump();
    await w.orchestrator.settled();
    w.host.cancelTurn = cancelTurn;
    assert.deepEqual(w.ledger.openOperations(), []);
    await quiesce(w);
    assert.equal(halted(w).length, 4);
    assert.deepEqual([now(w, f.builder).closedAt !== null, f.resultOf(f.builder)?.slice(0, 2)], [true, ["canceled", "stopped"]]);
    assert.equal(steady(await refused(w, f.lead, "list_agents")), REFUSED("lead-1"));
    // Một tin cho mỗi ghế, còn nằm chờ: vòng quét sau không viết thêm tin nào.
    w.advance(2 * MINUTE);
    await w.orchestrator.pump();
    await quiesce(w);
    assert.deepEqual([f.chief, f.manager, f.lead, f.other].map((seat) => w.ledger.messagesTo(seat.id, "halt_notice", 0).map((message) => message.state)), [["pending"], ["pending"], ["pending"], ["pending"]]);
    const when = [f.other, f.chief, f.manager].map((seat) => whenHalted(w, seat));
    w.orchestrator.resumeSeats({ all: true });
    await until(async () => (await mail(w, f.other)).length === 1 && (await mail(w, f.chief)).length === 1 && (await mail(w, f.manager)).length === 1, "each session to read that it was halted");
    await quiesce(w);
    // Mọi ghế chạy lại cùng lúc: không ai được báo riêng về cấp dưới của mình.
    assert.deepEqual([await mail(w, f.other), await mail(w, f.chief), await mail(w, f.manager)], when.map((at) => [NOTICE(at, "")]));
  });
});

describe("what a halt is told in, for one and for several", () => {
  const AT = Date.UTC(2026, 11, 3, 9, 30);
  const WHEN = "2026-12-03 at 09:30 UTC";

  it("names one stopped agent or several, and one agent the host would not stop or several, each in its own number", () => {
    const one = { agent: "scout-1", ref: "result:scout-1#1" };
    assert.equal(haltNotice({ at: AT, stopped: [one], running: [] }), NOTICE(WHEN, " This agent of yours was stopped by the halt, and no result message will arrive for it: scout-1 (what it had done is kept as result:scout-1#1)."));
    assert.equal(
      haltNotice({ at: AT, stopped: [one, { agent: "scout-2", ref: null }], running: [] }),
      NOTICE(WHEN, " These agents of yours were stopped by the halt, and no result message will arrive for them: scout-1 (what it had done is kept as result:scout-1#1), scout-2."),
    );
    assert.equal(haltNotice({ at: AT, stopped: [], running: ["scout-1"] }), NOTICE(WHEN, " scout-1 could not be stopped then. Its result arrives as usual."));
    assert.equal(haltNotice({ at: AT, stopped: [], running: ["scout-1", "scout-2"] }), NOTICE(WHEN, " These could not be stopped then: scout-1, scout-2. Their results arrive as usual."));
    assert.equal(haltNotice({ at: AT, stopped: [], running: [] }), NOTICE(WHEN, ""));
  });

  it("tells a supervisor of one session or of several, with none, one or several sessions under them", () => {
    const rest = (many: boolean) =>
      many
        ? "Nothing runs there until the user resumes them: their tools are refused, what you write to them is kept, and their submissions are not examined."
        : "Nothing runs there until the user resumes it: its tools are refused, what you write to it is kept, and its submissions are not examined.";
    const tail = "Work, branches and worktrees are as they were. Do not hand that work to another session and do not work around the halt: only the user ends it.";
    const told = (who: string, many: boolean) => `[tropero] Automated system notice. The user halted ${who}. ${rest(many)} ${tail}`;
    assert.equal(staffHaltedMessage({ staff: ["lead-2"], below: 0 }), told("lead-2", false));
    assert.equal(staffHaltedMessage({ staff: ["manager-1"], below: 1 }), told("manager-1, with the session under it", true));
    assert.equal(staffHaltedMessage({ staff: ["manager-1"], below: 3 }), told("manager-1, with the 3 sessions under it", true));
    assert.equal(staffHaltedMessage({ staff: ["manager-1", "manager-2", "lead-2"], below: 1 }), told("manager-1, manager-2 and lead-2, with the session under them", true));
  });

  it("reports to the Chief that asked in the number of what was halted, and says how the user stops what is still running", () => {
    const node = (handle: string, running: string[] = []) => ({ handle, role: "lead" as const, state: "halted" as const, turnKept: null, stopped: [], running });
    assert.equal(describeHalt({ nodes: [node("lead-2")] }, false), "Halted 1 session: nothing in it runs until the user resumes it, and only the user can. Nothing was deleted.\n- lead-2 (Lead): halted");
    assert.equal(
      describeHalt({ nodes: [node("lead-2"), node("lead-3", ["scout-1"])] }, false),
      [
        "Halted 2 sessions: nothing in them runs until the user resumes them, and only the user can. Nothing was deleted.",
        "- lead-2 (Lead): halted",
        "- lead-3 (Lead): halted; still running, because the agent host would not stop it: scout-1",
        'Some agents are still running: tell the user, who stops them by halting again, with "tropero halt <name>" or "tropero halt --all".',
      ].join("\n"),
    );
  });
});

describe("a Chief asking to halt sessions", () => {
  it("halts nothing by asking: the user reads the scope as it is now and the Chief's reason, and approving halts whatever is in the scope then, a session opened since included", async () => {
    const f = await floor();
    const { w } = f;
    assert.match(await w.ok(f.chief, "stop_hierarchy", { scope: "staff", reason: WHY }), /^Asked: item 1 waits for the user, who decides with "tropero approve 1" or "tropero deny 1 <why>"; /);
    assert.deepEqual(halted(w), []);
    assert.deepEqual(
      w.orchestrator.inbox().filter((item) => item.kind === "approval").map((item) => [item.what, item.text]),
      [
        [
          "chief-1 asks for your approval: halting every session under the Chief",
          [
            "chief-1 asks to halt every session under the Chief.",
            `- In that scope now:\n  - manager-1 (Manager) in /tmp\n  - lead-1 (Lead) in /tmp: 1 agent at work\n  - lead-2 (Lead) in ${f.there}: no agent at work`,
            "- You approve the scope, not this list: whatever is in it when you approve is halted, a session opened since then included.",
            '- Halting cancels the turns that are running, stops the agents of those sessions and the gate commands running for them. Nothing is deleted. A halted session runs again only when you run "tropero resume".',
            `The reason chief-1 gave, in its own words:\n${WHY}`,
          ].join("\n"),
        ],
      ],
    );
    assert.equal(await w.ok(w.lead, "list_agents").then((text) => text.includes("implementer-1")), true, "the agents work on until the user decides");

    await open(w, "lead", f.there);
    const lines = ["- manager-1 (Manager): halted", "- lead-1 (Lead): halted; stopped 1 agent (implementer-1)", "- lead-2 (Lead): halted", "- lead-3 (Lead): halted"];
    const decided = await w.orchestrator.decide({ id: 1, approve: true });
    assert.deepEqual(
      [decided.kind === "request" && decided.state, decided.kind === "request" && decided.outcome],
      ["done", ['Halted 4 sessions: nothing in them runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.', ...lines].join("\n")],
    );
    assert.deepEqual(halted(w), ["lead-1", "manager-1", "lead-2", "lead-3"]);
    // Chief không nằm trong phạm vi `staff`: nó đọc kết cục từng ghế, và không nhận thêm tin "cấp dưới bị dừng" cho việc chính nó xin.
    await until(async () => (await mail(w, f.chief)).length === 1, "the Chief to be told the outcome");
    assert.deepEqual(await mail(w, f.chief), [
      ["[tropero] Automated system notice. The user approved what you asked for (item 1): halting every session under the Chief. tropero has done it.", "Halted 4 sessions: nothing in them runs until the user resumes them, and only the user can. Nothing was deleted.", ...lines].join("\n"),
    ]);
    await quiesce(w);
    assert.equal((await mail(w, f.chief)).length, 1);
    // Chief đã đọc rằng các ghế đó bị dừng, nên nó phải được báo khi người cho chúng chạy lại.
    assert.deepEqual(w.orchestrator.resumeSeats({ all: true }), { resumed: ["manager-1", "lead-1", "lead-2", "lead-3"] });
    await until(async () => (await mail(w, f.chief)).length === 2, "the Chief to be told of the resume");
    assert.equal((await mail(w, f.chief))[1], "[tropero] Automated system notice. The user resumed manager-1, lead-2 and lead-3, with the session under them: they run again, and what was kept for them is being delivered.");
    await quiesce(w);
  });

  it("is told that nothing was halted when the scope has emptied by the time the user approves", async () => {
    const f = await floor();
    const { w } = f;
    await w.ok(f.chief, "stop_hierarchy", { scope: "target", staff: "manager-1", reason: WHY });
    await w.orchestrator.closeSeat({ session: "manager-1" });
    const decided = await w.orchestrator.decide({ id: 1, approve: true });
    assert.deepEqual([decided.kind === "request" && decided.state, decided.kind === "request" && decided.outcome, halted(w)], ["failed", "Nothing was halted: no open session is in that scope any more.", []]);
    await until(async () => (await mail(w, f.chief)).length === 1, "the Chief to be told the outcome");
    assert.match((await mail(w, f.chief))[0] as string, /halting manager-1 and every session under it\. tropero could not do it:\nNothing was halted: no open session is in that scope any more\.\n/);
    await quiesce(w);
  });

  it("with the scope `all` halts the Chief too: on resume it reads that it was halted, then the outcome of what it asked", async () => {
    const f = await floor();
    const { w } = f;
    await w.ok(f.chief, "stop_hierarchy", { scope: "all", reason: WHY });
    assert.equal(w.orchestrator.inbox().find((item) => item.kind === "approval")?.what, "chief-1 asks for your approval: halting every session, the Chief included");
    await w.orchestrator.decide({ id: 1, approve: true });
    assert.deepEqual(halted(w), ["lead-1", "manager-1", "chief-1", "lead-2"]);
    await quiesce(w);
    assert.deepEqual(await mail(w, f.chief), [], "nothing reaches a halted Chief");
    // Chỉ lead-1 chạy lại: Manager của nó còn bị dừng, nên không có gì để báo nó.
    assert.deepEqual(w.orchestrator.resumeSeats({ session: "lead-1" }), { resumed: ["lead-1"] });
    assert.deepEqual([halted(w), w.ledger.messagesTo(f.manager.id, "staff_resume", 0)], [["manager-1", "chief-1", "lead-2"], []]);
    const when = whenHalted(w, f.chief);
    w.orchestrator.resumeSeats({ session: "chief-1" });
    await until(async () => (await mail(w, f.chief)).length === 2, "the Chief to read both messages");
    const [first, second] = await mail(w, f.chief);
    assert.equal(first, NOTICE(when, ""));
    assert.match(second as string, /^\[tropero\] Automated system notice\. The user approved what you asked for \(item 1\): halting every session, the Chief included\. tropero has done it\.\nHalted 4 sessions: /);
    // `resume chief-1` cho chạy lại cả mọi ghế đang bị dừng dưới nó.
    assert.deepEqual(halted(w), []);
    await quiesce(w);
    assert.equal((await mail(w, f.chief)).length, 2);
  });

  it("is refused with the reason when the scope is not one of the three, when the target is missing or is not a session the Chief supervises, when the reason is too long, when everything in the scope is halted already, and when the same scope is waiting for the user", async () => {
    const f = await floor();
    const { w } = f;
    const ask = (args: Record<string, unknown>) => refused(w, f.chief, "stop_hierarchy", { reason: WHY, ...args });
    assert.equal(await ask({ scope: "everything" }), '"scope" must be "target", "staff" or "all"; you passed "everything".\nCall again with one of the three.');
    assert.equal(await ask({ scope: "target" }), 'With "scope": "target", "staff" must name the session to halt.\nTake the name from list_staff.');
    assert.equal(await ask({ scope: "all", staff: "manager-1" }), '"staff" goes with "scope": "target" only, and you passed "scope": "all".\nTo halt manager-1 alone, pass "scope": "target".');
    // Lead của một Manager không phải cấp dưới trực tiếp của Chief (D58): Chief dừng nó bằng cách dừng Manager của nó.
    assert.equal(await ask({ scope: "target", staff: "lead-1" }), "You do not supervise lead-1. It answers to manager-1.\nYou supervise: manager-1, lead-2.");
    assert.equal(await ask({ scope: "staff", reason: "x".repeat(4_001) }), '"reason" has 4001 characters, and the limit is 4000.\nSay why in a sentence or two.');
    assert.deepEqual(w.orchestrator.inbox().filter((item) => item.kind === "approval"), []);

    await w.orchestrator.haltSeats({ session: "manager-1" });
    assert.equal(await ask({ scope: "target", staff: "manager-1" }), "Every session in that scope is halted already.\nNothing runs there until the user resumes it. There is nothing more to ask for.");
    // Phạm vi còn ghế đang chạy thì vẫn xin được, và mục duyệt nói ghế nào đã bị dừng.
    await w.ok(f.chief, "stop_hierarchy", { scope: "staff", reason: WHY });
    assert.match(w.orchestrator.inbox().find((item) => item.kind === "approval")?.text ?? "", /\n {2}- manager-1 \(Manager\) in \/tmp: halted already\n {2}- lead-1 \(Lead\) in \/tmp: halted already\n {2}- lead-2 \(Lead\) in [^\n]+: no agent at work\n/);
    // Hai ghế đích khác nhau là hai lời xin; xin lại đúng ghế đang chờ duyệt thì bị từ chối như mọi lời xin lặp.
    await open(w, "lead", f.there);
    await w.ok(f.chief, "stop_hierarchy", { scope: "target", staff: "lead-2", reason: WHY });
    await w.ok(f.chief, "stop_hierarchy", { scope: "target", staff: "lead-3", reason: WHY });
    assert.match(steady(await ask({ scope: "target", staff: "lead-3" })), /^You asked for exactly this 0s ago \(item 3\), and it is still waiting for the user\.\n/);
    await quiesce(w);
  });
});

describe("an approved halt that the agent host leaves unanswered", () => {
  it("does not keep a stopping tropero waiting: the approving command returns at once and says the halt is still to be finished", async () => {
    const f = await floor();
    const { w } = f;
    await w.ok(f.chief, "stop_hierarchy", { scope: "staff", reason: WHY });
    // Host không trả lời lời huỷ lượt: việc đã duyệt không tự kết thúc được, kể cả khi tiến trình được bảo dừng.
    w.host.cancelTurn = () => new Promise<never>(() => undefined);
    const began = Date.now();
    const deciding = w.orchestrator.decide({ id: 1, approve: true });
    await until(() => halted(w).length > 0, "the halt to begin");
    w.crash();
    const decided = await deciding;
    assert.deepEqual([decided.kind === "request" && decided.state, decided.kind === "request" && decided.outcome], ["running", null]);
    assert.ok(Date.now() - began < 5_000, "the command did not wait out its 20 s limit");
  });
});

describe("work a Manager gave, when the user halts sessions", () => {
  const CLAIMS = { criteria: [{ id: "A1", status: "met", evidence: "Ran the login against a dead server and counted three attempts." }], gaps: "none" };
  const latest = (s: Awaited<ReturnType<typeof shop>>) => s.w.ledger.work.submissionsOf((s.w.ledger.work.assignmentNamed("lead-2") as { id: number }).id).at(-1) as SubmissionRow;

  it("stands still for a halted Lead: the gate running for its submission is stopped, the submission is not examined, the Manager cannot integrate, end or stop the work, and the worktree stays; after resume the submission is examined", async () => {
    const marker = path.join(project(), "go");
    const s = await shop({ declare: { gates: [{ name: "slow", run: `test -f ${marker} || sleep 30` }] } });
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await s.w.ok(lead, "submit_work", CLAIMS);
    await until(() => latest(s).state === "checking" && existsSync(path.join(path.dirname(lead.cwd), "gates", "retry.txt")), "the gate to be running");

    const started = Date.now();
    await s.w.orchestrator.haltSeats({ session: "lead-2" });
    await s.w.orchestrator.settled();
    assert.ok(Date.now() - started < 10_000, "the gate command was stopped, not waited for");
    assert.deepEqual([latest(s).state, s.w.ledger.work.gateRunsOf(latest(s).id)], ["queued", []]);
    // Vòng quét không xét lần nộp của một Lead bị dừng, kể cả khi cổng giờ đã qua được.
    writeFileSync(marker, "");
    s.w.advance(30 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([latest(s).state, s.w.ledger.work.gateRunsOf(latest(s).id)], ["queued", []]);

    const still = "The user halted lead-2: nothing of its work moves until the user resumes it.\nOnly the user can resume it. If its work should go on, or should end, tell the user.";
    assert.equal(await s.refused(s.manager, "integrate_branch", { staff: "lead-2", head: tip }), still);
    assert.equal(await s.refused(s.manager, "end_work", { staff: "lead-2" }), still);
    assert.equal(await s.refused(s.manager, "stop_lead", { staff: "lead-2", reason: "The plan changed." }), still);
    assert.deepEqual([s.stateOf("lead-2"), existsSync(path.join(lead.cwd, "retry.txt")), sh(s.dir, "rev-parse", "tropero/lead-2-retry-the-login")], ["open", true, tip]);

    s.w.orchestrator.resumeSeats({ session: "lead-2" });
    await until(() => latest(s).state === "waiting", "the submission to be examined after the resume", 10_000);
    assert.deepEqual(s.w.ledger.work.gateRunsOf(latest(s).id).map((run) => run.verdict), ["pass"]);
    await quiesce(s.w);
  });

  it("stops the project's setup command that was running for a Manager's work when that Manager is halted, and opens no Lead: the work is recorded as never started, and the Manager reads why once it runs again", async () => {
    // Lệnh setup này báo là nó đã chạy rồi không bao giờ tự xong: chỉ lệnh dừng mới kết thúc được nó trước hạn của chính nó.
    const started = path.join(project(), "started");
    const s = await shop({ declare: { worktree: { setup: `touch ${started}; while true; do sleep 0.1; done` } } });
    await s.w.ok(s.manager, "delegate_work", WORK);
    await until(() => existsSync(started), "the setup command to be running");
    await s.w.orchestrator.haltSeats({ session: "manager-1" });
    await until(() => s.stateOf("lead-2") === "failed", "the work to be recorded as never started");
    await quiesce(s.w);
    assert.equal(s.w.ledger.findSessionByHandle("lead-2"), null);
    assert.ok(!(await s.managerInbox()).includes("<work-report "), "the report waits while the Manager is halted");

    s.w.orchestrator.resumeSeats({ session: "manager-1" });
    assert.match(await workReport(s, "not_started"), /\n(> )?the user halted manager-1 before lead-2 was opened\. Give the work again if it is still wanted/);
    await quiesce(s.w);
  });

  it("does not open the Lead of a Manager that was closed, when the user halts every session while that Lead is being created", async () => {
    const s = await shop();
    const creating = hold(s.w, "createSession");
    await s.w.ok(s.manager, "delegate_work", WORK);
    await until(creating.reached, "the Lead to be on its way to the agent host");
    await s.w.orchestrator.closeSeat({ session: "manager-1" });
    await s.w.orchestrator.haltSeats({ all: true });
    creating.release();
    await until(() => s.stateOf("lead-2") === "failed", "the work to be recorded as never started");
    await quiesce(s.w);
    assert.equal(s.w.ledger.findSessionByHandle("lead-2"), null);
    assert.deepEqual(await live(s.w), ["lead-1"]);
  });

  it("does not move the target branch for a decision that was being carried out when the Lead was halted: the decision stands, and the branch moves once the Lead runs again", async () => {
    const s = await shop();
    const lead = await s.give();
    const tip = commit(lead.cwd, "retry.txt", "three times\n");
    await s.w.ok(lead, "submit_work", CLAIMS);
    await until(() => latest(s).state === "waiting", "the submission to wait for the Manager");
    const before = sh(s.dir, "rev-parse", "main");
    // Lệnh Git đầu tiên của việc đưa vào nhánh đích (đọc lại đầu nhánh của Lead) kéo dài nửa giây: lệnh dừng tới trong quãng đó.
    const shim = gitShim(`case "$*" in *"rev-parse --verify"*"refs/heads/tropero/lead-2-"*) touch "$SHIM/reached"; sleep 0.5;; esac`);
    try {
      const deciding = s.w.tool(s.manager, "integrate_branch", { staff: "lead-2", head: tip });
      await until(() => existsSync(path.join(shim.dir, "reached")), "the integration to be under way");
      await s.w.orchestrator.haltSeats({ session: "lead-2" });
      const answer = await deciding;
      assert.deepEqual(
        [answer.isError === true, answer.text],
        [false, "Not integrated yet: the user halted lead-2 before main was moved, and nothing of its work moves while it is halted. Your decision stands: tropero integrates it once the user resumes lead-2, and a work report tells you the outcome."],
      );
    } finally {
      shim.restore();
    }
    s.w.advance(30 * MINUTE);
    await s.w.orchestrator.pump();
    await s.w.orchestrator.settled();
    assert.deepEqual([sh(s.dir, "rev-parse", "main"), latest(s).state], [before, "integrating"]);

    s.w.orchestrator.resumeSeats({ session: "lead-2" });
    await until(() => latest(s).state === "integrated", "the submission to be integrated after the resume");
    assert.equal(sh(s.dir, "rev-parse", "main"), tip);
    await workReport(s, "integrated");
    await quiesce(s.w);
  });

  it("does not report a halted Lead to its Manager as idle, however long the halt lasts; once it runs again and then sits idle, that is reported", async () => {
    const s = await shop({ tuning: { limits: { idleReportSeconds: 600 } } });
    await s.give();
    const idle = async () => (await s.managerInbox()).split('event="idle"').length - 1;
    const idleFor = async (minutes: number) => {
      await s.w.orchestrator.pump();
      await quiesce(s.w);
      s.w.advance(minutes * MINUTE);
      await s.w.orchestrator.pump();
      await quiesce(s.w);
    };
    await s.w.orchestrator.haltSeats({ session: "lead-2" });
    await idleFor(11);
    await idleFor(11);
    assert.equal(await idle(), 0);

    s.w.orchestrator.resumeSeats({ session: "lead-2" });
    await quiesce(s.w);
    await idleFor(11);
    assert.equal(await idle(), 1);
  });

  it("does not keep a Lead whose host session was being created when its Manager was halted: that host session is stopped, and the work is recorded as never started", async () => {
    const s = await shop();
    const creating = hold(s.w, "createSession");
    await s.w.ok(s.manager, "delegate_work", WORK);
    await until(creating.reached, "the Lead to be on its way to the agent host");
    await s.w.orchestrator.haltSeats({ session: "manager-1" });
    creating.release();
    await until(() => s.stateOf("lead-2") === "failed", "the work to be recorded as never started");
    await quiesce(s.w);
    assert.equal(s.w.ledger.findSessionByHandle("lead-2"), null);
    assert.deepEqual(await live(s.w), ["lead-1", "manager-1"]);

    s.w.orchestrator.resumeSeats({ session: "manager-1" });
    assert.match(await workReport(s, "not_started"), /\n(> )?the user halted manager-1 before lead-2 was opened\. Give the work again if it is still wanted/);
    await quiesce(s.w);
  });
});

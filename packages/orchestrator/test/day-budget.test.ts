import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTroperoError } from "@tropero/core";
import type { InboxItem, OrchestratorLimits } from "@tropero/orchestrator";
import type { SessionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, WORK, busy, definition, quiesce, reply, rosterOf, shop, until, world, type Tuning, type World } from "./world.ts";

const HOUR = 60 * MINUTE;
const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));
const MORE = "tropero budget --environment --add <tokens>";
const TO_SEAT = `Work already running goes on, and its results still reach you. Only the user can allow more for today, with "${MORE}": tell them what is waiting. tropero tells you when work is taken again.`;
const TO_AGENT = "Carry on with your own task without starting or continuing agents, and say in your report what you could not hand on.";
const TO_USER = `Wait until then, or allow more for today with "${MORE}".`;
const NEW_DAY = "[tropero] Automated system notice. New work is taken again: a new day began, and the daily token limit of this environment counts from zero. What was refused at the limit was not kept: give it again if it is still needed.";
const RAISED = "[tropero] Automated system notice. New work is taken again: the user raised today's token limit of this environment. What was refused at the limit was not kept: give it again if it is still needed.";

/**
 * Trần đếm theo ngày của máy. Mỗi ca đưa đồng hồ giả tới 12 giờ trưa kế tiếp trước khi làm gì, để không ca nào vắt qua nửa đêm
 * thật. Trả về nửa đêm kế tiếp và số giờ còn lại tới đó (12, trừ ngày đổi giờ).
 */
function toNoon(w: World): { midnight: number; hours: number; day: string; next: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const noon = now.getTime() <= today.getTime() ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  w.advance(noon.getTime() - now.getTime());
  const midnight = new Date(noon.getFullYear(), noon.getMonth(), noon.getDate() + 1);
  const name = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  return { midnight: midnight.getTime(), hours: Math.round((midnight.getTime() - noon.getTime()) / HOUR), day: name(noon), next: name(midnight) };
}

/** Một môi trường có trần 30k token mỗi ngày, cảnh báo ở 24k. Trần của nhiệm vụ và của cây tắt, trừ khi ca đặt chúng. */
async function capped(limits: Partial<OrchestratorLimits> = {}, extra: Tuning = {}, host: Parameters<typeof world>[0] = {}) {
  // Lời của người không được chép xuống, để chỉ thị `[[tokens:…]]` không lọt vào lời giao.
  const w = await world(host, { ...TOOLS, rosterFor: () => TREE, ...extra, limits: { intentMaxChars: 0, taskMaxTokens: 0, treeMaxTokens: 0, environmentTokensPerDay: 30_000, ...limits } });
  return { w, ...toNoon(w) };
}

/** Lead dùng chừng này token trong một lượt. Chờ tới khi sổ cái đã cộng, mà không hỏi trần ngày: hỏi là làm nó tự xét lại. */
const spend = async (w: World, tokens: number) => {
  const used = () => w.ledger.getTree(w.lead.id).tokens;
  const before = used();
  await w.say(`[[tokens:${tokens}]] ${reply("NOTED")}`);
  await until(() => used() === before + tokens, `${tokens} tokens are counted`);
};
const spent = (used: string, limit: string) => `All sessions together have used ${used} of the ${limit} tokens allowed for today`;
const refusal = (hours: number, used = "31k", limit = "30k") => `${spent(used, limit)}, so no new work is taken until midnight (in ${hours}h).`;
const TASK = { agent_type: "scout", title: "More", task: busy("Z", 5_000), acceptance: [DONE] };
const refused = async (w: World, caller: SessionRow, tool: string, args: Record<string, unknown>) => {
  const result = await w.tool(caller, tool, args);
  assert.equal(result.isError, true, result.text);
  return result.text;
};
/** Lời từ chối mà chính người nhận được: lỗi của lệnh, không phải câu trả lời của một tool. */
const refusedUser = async (attempt: Promise<unknown>) => {
  let caught: unknown;
  await attempt.catch((error: unknown) => (caught = error));
  assert.ok(isTroperoError(caught), `expected a refusal, got ${String(caught)}`);
  return [caught.category, caught.message, caught.nextAction, caught.details];
};
const reopened = async (w: World, seat: SessionRow) => (await w.inboxOf(seat)).filter((text) => text.includes("New work is taken again")).map((text) => text.replace(/\n\n<tropero-message id="[^"]+"\/>$/, ""));
const environment = (w: World) => w.orchestrator.inbox().filter((item) => item.tree === "environment");

describe("the daily token limit of the whole environment", () => {
  it("at the limit takes no new work from a seat, an agent or the user, and leaves the work already running alone: its result is still delivered", async () => {
    const { w, hours, midnight } = await capped();
    const earlier = await w.delegate("scout", "Survey", busy("S", 200));
    await w.report(earlier, "Three endpoints.");
    await until(async () => (await w.deliveries("scout-1")) === 1, "the earlier result reaches the lead");
    const ref = /ref="(result:scout-1#\d+)"/.exec((await w.leadInbox()).map((entry) => entry.text).join("\n"))?.[1] as string;
    const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
    const running = await w.delegate("scout", "Look", busy("Y", 1_500));
    await spend(w, 31_000);
    const sessions = w.ledger.listOpenSessions().length;

    const toSeat = `${refusal(hours)}\n${TO_SEAT}`;
    assert.equal(await refused(w, w.lead, "delegate_agent", TASK), toSeat);
    assert.equal(await refused(w, w.lead, "resume_agent", { ref, task: busy("S2", 5_000), acceptance: [DONE] }), toSeat);
    assert.equal(await refused(w, w.lead, "interrupt_agent", { agent: "builder-1", title: "Something else", task: busy("X2", 5_000), acceptance: [DONE] }), toSeat);
    assert.equal(await refused(w, builder, "delegate_agent", TASK), `${refusal(hours)}\n${TO_AGENT}`);

    const toUser = ["agent_busy", refusal(hours), TO_USER, { code: "environment_budget", reopensAt: midnight }];
    assert.deepEqual(await refusedUser(w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" })), toUser);
    assert.deepEqual(await refusedUser(w.orchestrator.callAsUser({ session: "lead-1", tool: "delegate_agent", args: TASK })), toUser);

    assert.equal(w.ledger.listOpenSessions().length, sessions, "nothing was opened");
    assert.deepEqual(
      w.ledger.openRequests().map((request) => request.title),
      ["Build", "Look"],
      "the running agents keep the tasks they had",
    );
    await w.report(running, "Looked.");
    await until(async () => (await w.deliveries("scout-2")) === 1, "the result of the running agent reaches its owner");
    assert.match((await w.leadInbox()).map((entry) => entry.text).join("\n"), /<agent-result agent="scout-2" type="scout" task="Look" status="completed"/);
  });

  for (const usage of ["turn", "session"] as const) {
    it(`shows the user the day close to its limit and then at it, with what the agents at work may still use, and calls them when each begins, on a provider that reports usage per ${usage}`, async () => {
    const humans: InboxItem[] = [];
    const called = () => humans.filter((item) => item.tree === "environment").map((item) => item.subject);
    const { w, hours, day } = await capped({ taskMaxTokens: 20_000, treeMaxTokens: 50_000 }, { onNeedsHuman: (item) => humans.push(item) }, { capabilities: { usage } });
    const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
    await w.delegate("scout", "Look", busy("Y", 5_000), {}, builder);
    const other = await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" });
    await w.delegate("scout", "Read", busy("Z", 5_000), {}, other);
    const shown = () => environment(w).map((item) => [item.kind, item.key, item.subject, item.session, item.needsYou, item.what, item.text, item.done, item.next]);

    await spend(w, 23_000);
    assert.deepEqual(shown(), []);
    await spend(w, 2_000);
    assert.deepEqual(called(), ["environment_warned"], "the user is called when the day comes close, not at the next sweep");
    // Cây của lead-1: hai nhiệm vụ còn 40k theo trần nhiệm vụ, cây còn 25k. Cây của lead-2: một nhiệm vụ còn 20k, cây còn 50k.
    assert.deepEqual(shown(), [
      [
        "budget",
        `environment:${day}:warned`,
        "environment_warned",
        "environment",
        true,
        "This environment is close to its daily token limit",
        `${spent("25k", "30k")} (${day}). Agents already at work may still use up to 45k more.`,
        `Nothing is refused yet. At the limit no new work is taken until midnight (in ${hours}h); work already running goes on.`,
        [MORE, "tropero budget --environment"],
      ],
    ]);
    await w.delegate("scout", "Close to the limit", busy("W", 5_000), {}, other);

    await spend(w, 6_000);
    assert.deepEqual(called(), ["environment_warned", "environment_closed"]);
    // Cây của lead-1 còn 19k. Cây của lead-2 nay có hai nhiệm vụ: 40k.
    assert.deepEqual(shown(), [
      [
        "budget",
        `environment:${day}:closed`,
        "environment_closed",
        "environment",
        true,
        "The daily token limit of this environment is reached",
        `${spent("31k", "30k")} (${day}). Agents already at work may still use up to 59k more.`,
        `No new work is taken until midnight (in ${hours}h): no agent is started or continued, no work is given to a Lead, no Lead, Manager or Chief is opened. Work already running goes on and its results are delivered.`,
        [MORE, "tropero budget --environment"],
      ],
    ]);
    await quiesce(w);
    assert.deepEqual(called(), ["environment_warned", "environment_closed"], "a sweep does not call again");
    });
  }

  it("says that no agent is at work, or that the agents at work have no limit of their own, when that is so", async () => {
    const { w } = await capped();
    await spend(w, 31_000);
    assert.match(environment(w)[0]?.text ?? "", /\)\. No agent is at work\.$/);
    assert.deepEqual(w.orchestrator.addEnvironmentBudget(10_000).state, "open");
    await w.delegate("scout", "Look", busy("Y", 5_000));
    await spend(w, 10_000);
    assert.match(environment(w)[0]?.text ?? "", /\)\. Agents already at work have no token limit of their own\.$/);
  });

  it("takes work again when a new day begins, counts that day from zero, and tells each seat that was refused exactly once", async () => {
    const { w, hours, next } = await capped();
    const builder = await w.delegate("builder", "Build", busy("X", 5_000), { writes: ["src"] });
    const seat = () => w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" });
    const [typedFor, viaAgent, gone, quiet] = [await seat(), await seat(), await seat(), await seat()];
    const helper = await w.delegate("builder", "Help", busy("H", 5_000), { writes: ["docs"] }, viaAgent);
    await spend(w, 31_000);
    // lead-1 bị từ chối hai lần, và agent của nó một lần: một ghế, một tin. Với lead-2 thì chính người bị từ chối, không phải ghế.
    await refused(w, w.lead, "delegate_agent", TASK);
    await refused(w, w.lead, "delegate_agent", TASK);
    await refused(w, builder, "delegate_agent", TASK);
    await refusedUser(w.orchestrator.callAsUser({ session: "lead-2", tool: "delegate_agent", args: TASK }));
    // Ở cây của lead-3 chỉ agent bị từ chối: ghế của cây đó được báo.
    await refused(w, helper, "delegate_agent", TASK);
    await refused(w, gone, "delegate_agent", TASK);
    await w.orchestrator.closeSeat({ session: "lead-4" });
    // Phần người cho thêm chỉ tính cho ngày đó. 500 chưa đủ để mở cửa.
    assert.equal(w.orchestrator.addEnvironmentBudget(500).state, "closed");
    assert.deepEqual(await reopened(w, w.lead), []);

    w.advance((hours + 1) * HOUR);
    await quiesce(w);
    await until(async () => (await reopened(w, w.lead)).length === 1, "the refused seat is told");
    assert.deepEqual(await reopened(w, w.lead), [NEW_DAY]);
    const view = w.orchestrator.environmentBudget();
    assert.deepEqual([view.day, view.limit, view.added, view.used, view.state], [next, 30_000, 0, 0, "open"]);
    assert.deepEqual(environment(w), []);
    await w.delegate("scout", "More", busy("Z", 5_000));

    await quiesce(w);
    assert.deepEqual(await reopened(w, w.lead), [NEW_DAY], "told once");
    assert.deepEqual(await reopened(w, viaAgent), [NEW_DAY], "the seat is told when only an agent of its tree was refused");
    // Agent đang giữa một lượt dài, nên tin gửi nó chưa vào transcript: đọc thẳng những gì tropero đã viết cho từng phiên.
    const written = (session: SessionRow) => w.ledger.messagesTo(session.id, "day_budget", 0).length;
    assert.deepEqual([written(builder), written(helper)], [0, 0], "an agent is not told: its seat is");
    assert.deepEqual([written(typedFor), written(quiet)], [0, 0], "a seat that was not refused is told nothing");
    assert.equal(written(gone), 0, "nothing is written for a seat that was refused and then closed");
  });

  it("tells a refused seat at the first sweep after midnight, when no session is doing anything", async () => {
    const { w, hours } = await capped();
    await spend(w, 31_000);
    await refused(w, w.lead, "delegate_agent", TASK);
    await quiesce(w);

    w.advance((hours + 1) * HOUR);
    await quiesce(w);
    await until(async () => (await reopened(w, w.lead)).length === 1, "the refused seat is told");
    assert.deepEqual(await reopened(w, w.lead), [NEW_DAY]);
  });

  it("takes work again the same day once the user allows enough for it, and says so to the seats that were refused", async () => {
    const { w, hours } = await capped();
    await spend(w, 31_000);
    await refused(w, w.lead, "delegate_agent", TASK);

    const view = w.orchestrator.addEnvironmentBudget(1_000);
    assert.deepEqual([view.limit, view.added, view.used, view.state], [31_000, 1_000, 31_000, "closed"]);
    assert.equal(await refused(w, w.lead, "delegate_agent", TASK), `${refusal(hours, "31k", "31k")}\n${TO_SEAT}`);
    assert.deepEqual(await reopened(w, w.lead), []);

    const raised = w.orchestrator.addEnvironmentBudget(9_000);
    assert.deepEqual([raised.limit, raised.added, raised.used, raised.state], [40_000, 10_000, 31_000, "open"]);
    await until(async () => (await reopened(w, w.lead)).length === 1, "the refused seat is told");
    assert.deepEqual(await reopened(w, w.lead), [RAISED]);
    assert.deepEqual(environment(w), []);
    await w.delegate("scout", "More", busy("Z", 5_000));

    for (const tokens of [0, -5, 1.5]) {
      assert.deepEqual((await refusedUser((async () => w.orchestrator.addEnvironmentBudget(tokens))())).slice(0, 2), ["invalid_request", "The number of tokens to add must be a whole number above 0."]);
    }
    assert.equal(w.orchestrator.environmentBudget().limit, 40_000);
  });

  it("keeps the day's count, the closed door and the seats to tell across a restart", async () => {
    const { w, hours } = await capped();
    await spend(w, 31_000);
    await refused(w, w.lead, "delegate_agent", TASK);
    w.crash();
    await w.boot();

    assert.equal(await refused(w, w.lead, "delegate_agent", TASK), `${refusal(hours)}\n${TO_SEAT}`);
    assert.equal(environment(w)[0]?.subject, "environment_closed");
    w.orchestrator.addEnvironmentBudget(10_000);
    await until(async () => (await reopened(w, w.lead)).length === 1, "the refused seat is told");
    await quiesce(w);
    assert.deepEqual(await reopened(w, w.lead), [RAISED]);
  });

  it("is off when limits.environmentTokensPerDay is 0: nothing is counted against a limit, refused or shown, and there is nothing to add to", async () => {
    const { w, day } = await capped({ environmentTokensPerDay: 0 });
    await spend(w, 5_000_000);
    const view = w.orchestrator.environmentBudget();
    assert.deepEqual([view.day, view.limit, view.used, view.state], [day, null, 5_000_000, "open"]);
    assert.deepEqual(environment(w), []);
    await w.delegate("scout", "More", busy("Z", 5_000));
    assert.deepEqual((await refusedUser((async () => w.orchestrator.addEnvironmentBudget(1_000))())).slice(0, 3), [
      "invalid_request",
      "This environment has no daily token limit (limits.environmentTokensPerDay is 0), so there is nothing to add to.",
      'Set one with "tropero config set limits.environmentTokensPerDay <tokens>" and restart the daemon.',
    ]);
  });

  it("refuses work for a Lead and the opening of a Manager or a Chief, and writes nothing for them", async () => {
    const s = await shop({ tuning: { limits: { environmentTokensPerDay: 30_000 } } });
    const { hours } = toNoon(s.w);
    await spend(s.w, 31_000);

    assert.equal(await s.refused(s.manager, "delegate_work", WORK), `${refusal(hours)}\n${TO_SEAT}`);
    const toUser = ["agent_busy", refusal(hours), TO_USER];
    assert.deepEqual((await refusedUser(s.w.orchestrator.callAsUser({ session: "manager-1", tool: "delegate_work", args: WORK }))).slice(0, 3), toUser);
    assert.deepEqual((await refusedUser(s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir }))).slice(0, 3), toUser);
    assert.deepEqual([s.branches(), s.stateOf("lead-2"), s.w.ledger.listOpenSessions().length], [[], undefined, 2]);

    s.w.orchestrator.addEnvironmentBudget(10_000);
    await until(async () => (await reopened(s.w, s.manager)).length === 1, "the Manager is told");
    await s.give();
    assert.equal(s.stateOf("lead-2"), "open");
  });
});

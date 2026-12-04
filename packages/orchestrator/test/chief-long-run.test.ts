import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError, sleep } from "@tropero/core";
import { dayOf, type AssignmentRow, type SessionRow, type SubmissionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, commit, project, quiesce, reply, seeded, sh, toNoon, until, world } from "./world.ts";

const HOUR = 60 * MINUTE;
const CAP = 30_000;
const CLAIMS = { criteria: [{ id: "A1", status: "met", evidence: "Read the file after writing it." }], gaps: "none" };
/** Các tool nhận việc mới: chạm trần ngày thì chúng bị từ chối (D107). */
const TAKES_WORK = new Set(["delegate_agent", "delegate_work", "start_coordinator"]);
const HALT_NOTICE = "The user halted this session on";
const REOPENED = "New work is taken again";
const TURN_MS = 400;

describe("a long run of a Chief setting up projects", () => {
  it("opens no turn in a halted session, takes no work at the daily limit, does each approved request once and tells its outcome once, through halts and resumes of every scope, requests refused and lapsed, and random kills, and leaves no table entry behind", { timeout: 240_000 }, async () => {
    const PROJECTS = 12;
    const random = seeded(20261203);
    const chance = (of: number) => random() * of < 1;
    const pick = <T>(from: T[]) => from[Math.floor(random() * from.length)] as T;
    const home = project();
    const base = project();
    const trusted: string[] = [];
    const w = await world({}, { ...TOOLS, trusted: (found) => trusted.includes(found), trust: (found) => void trusted.push(found), work: { dir: home }, limits: { environmentTokensPerDay: CAP, taskMaxTokens: 0, treeMaxTokens: 0, maxOpenSeats: 40 } });
    // Đồng hồ của ca: trần ngày đếm theo ngày, nên ca tự biết bây giờ là ngày nào mà không hỏi bộ điều phối (hỏi là làm nó tự xét lại).
    let skew = 0;
    const advance = (ms: number) => {
      skew += ms;
      return w.advance(ms);
    };
    toNoon({ advance });
    const now = () => Date.now() + skew;
    const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: project() });
    const store = w.ledger.work;
    const fresh = (seat: SessionRow) => w.ledger.getSession(seat.id) as SessionRow;
    const named = (handle: string) => w.ledger.findSessionByHandle(handle) as SessionRow;
    /** Ghế mà mốc dừng của một phiên nằm trên đó: chính nó, hoặc ghế gốc của cây nếu nó là agent. */
    const seatOf = (session: SessionRow) => (session.role === "agent" ? (w.ledger.getSession(session.treeId) as SessionRow) : fresh(session));
    const halted = (session: SessionRow) => seatOf(session).haltedAt !== null;
    const closedToday = () => {
      const row = w.ledger.usageDay(dayOf(now()));
      return row.tokens >= CAP + row.added;
    };

    const seen = { kills: 0, halts: 0, resumes: 0, refusedHalted: 0, refusedCapped: 0, closures: 0, denied: 0, lapsed: 0, stopsApproved: 0, agentsStopped: 0, killedMidApproval: 0, killedMidHalt: 0 };
    const violations: string[] = [];
    /** Lần đóng cửa thứ mấy của trần ngày, và ghế nào đã bị từ chối trong lần đó: mỗi ghế như thế nhận đúng một tin khi cửa mở lại. */
    let wasClosed = false;
    const refusedAt = new Map<string, Set<number>>();
    const track = () => {
      const closed = closedToday();
      if (closed && !wasClosed) seen.closures++;
      wasClosed = closed;
    };
    // Mọi tin tropero gửi đi qua đây: tin gửi vào một phiên mà ghế của nó đang bị dừng là một lượt tropero mở ở nơi người đã bảo đứng yên.
    const { deliver } = w.host;
    w.host.deliver = async (id, message) => {
      const to = w.ledger.listOpenSessions().find((session) => session.hostSessionId === id);
      if (to && halted(to) && !message.messageId.startsWith("user-")) violations.push(`tropero sent ${to.handle} a message while ${seatOf(to).handle} was halted: ${message.text.slice(0, 80)}`);
      return deliver.call(w.host, id, message);
    };
    /** Số lần mỗi ghế được cho chạy lại: mỗi lần là đúng một tin "bạn đã bị dừng". */
    const resumedTimes = new Map<string, number>();

    /**
     * Một phiên gọi một tool. Lời từ chối chỉ được có hai lý do mà ca này tạo ra: ghế của phiên (hoặc ghế `about` mà lời gọi động tới)
     * đang bị dừng, hoặc trần ngày đã đóng. Lời gọi được nhận khi một trong hai điều đó đang đúng là một vi phạm.
     */
    const attempt = async (caller: SessionRow, tool: string, args: Record<string, unknown>, about: SessionRow | null = null): Promise<string | null> => {
      const stopped = halted(caller) || (about !== null && halted(about));
      const capped = TAKES_WORK.has(tool) && closedToday();
      const result = await w.tool(fresh(caller), tool, args);
      if (result.isError) {
        if (stopped) {
          assert.match(result.text, /^The user halted /, `${caller.handle} ${tool}`);
          seen.refusedHalted++;
        } else if (capped) {
          assert.match(result.text, /so no new work is taken until/, `${caller.handle} ${tool}`);
          seen.refusedCapped++;
          const seat = seatOf(caller).handle as string;
          refusedAt.set(seat, (refusedAt.get(seat) ?? new Set()).add(seen.closures));
        } else assert.fail(`${caller.handle} ${tool} was refused for a reason this run does not produce: ${result.text}`);
        return null;
      }
      if (stopped) violations.push(`${tool} ran for ${caller.handle} while ${halted(caller) ? "it" : about?.handle} was halted`);
      if (capped) violations.push(`${tool} of ${caller.handle} was taken after the daily limit closed`);
      return result.text;
    };

    const kill = async () => {
      const dying = w.orchestrator;
      w.crash();
      // Một tiến trình chết thật thì không còn vòng nào chạy: chờ vòng đang dở dừng rồi mới dựng lại, để hai bộ điều phối không cùng ghi.
      await dying.settled();
      await w.boot();
      await w.orchestrator.settled();
      seen.kills++;
    };

    /**
     * Tiến trình chết khi một lời gọi tới host còn treo. Khác `kill`, việc đang dở không tự xong được trong tiến trình cũ: nó nằm lại
     * trong sổ cái (một ý định dừng, một lời xin đã duyệt), và chỉ lần khởi động sau làm nốt.
     */
    const killDuring = async (begin: () => Promise<unknown>) => {
      const { cancelTurn, terminate } = w.host;
      const hang = () => new Promise<never>(() => undefined);
      Object.assign(w.host, { cancelTurn: hang, terminate: hang });
      void begin().catch(() => undefined);
      await sleep(30);
      const dying = w.orchestrator;
      w.crash();
      // Lời gọi treo không bao giờ về, nên tiến trình cũ không ghi gì thêm sau nó; phần còn lại của tiến trình cũ được chờ cho lắng.
      await Promise.race([dying.settled(), sleep(300)]);
      Object.assign(w.host, { cancelTurn, terminate });
      await w.boot();
      await w.orchestrator.settled();
      seen.kills++;
    };

    /** Lời xin người duyệt mà Chief đang chờ: loại, và điều người sẽ làm với nó theo hạt giống. */
    interface Asked {
      id: number;
      kind: "prepare" | "stop";
      fate: "approve" | "deny" | "lapse";
      job: Job | null;
    }
    interface Job {
      n: number;
      dir: string;
      word: string;
      /** `wanted`: người đã nói với Chief, chưa có lời xin nào đang mở. `ready`: repo đã có. */
      stage: "new" | "wanted" | "asked" | "ready" | "managed" | "given" | "done";
      /** Người phải nói thêm với Chief trước khi nó xin lại được: lời xin trước bị từ chối. */
      mustSayMore: boolean;
      manager: string | null;
      lead: string | null;
      /** Agent mà Lead của dự án đã giao một việc phụ. Tên agent chỉ duy nhất trong một cây, nên ca giữ cả dòng của nó. */
      agent: SessionRow | null | "over";
      reported: boolean;
    }
    const jobs: Job[] = Array.from({ length: PROJECTS }, (_, index) => ({ n: index + 1, dir: path.join(base, `project-${index + 1}`), word: `WORD-${index + 1}`, stage: "new", mustSayMore: false, manager: null, lead: null, agent: null, reported: false }));
    const asked: Asked[] = [];
    const settledItems: Asked[] = [];
    const fate = (): Asked["fate"] => (chance(5) ? "deny" : chance(5) ? "lapse" : "approve");
    const itemOf = (text: string) => Number(/^Asked: item (\d+) /.exec(text)?.[1]);
    const say = (text: string) => w.say(`${text} ${reply("NOTED")}`, fresh(chief));

    /** Một bước của một dự án: phiên có lượt làm điều kế tiếp mà trạng thái đòi. */
    const step = async (job: Job) => {
      if (job.stage === "new") {
        await say(`Project ${job.n}: I want a new repository at ${job.dir}, a Manager for it, and the file parts/word.txt holding ${job.word}.`);
        job.stage = "wanted";
      } else if (job.stage === "wanted") {
        if (asked.length >= 4) return;
        if (job.mustSayMore) {
          await say(`About project ${job.n}: go ahead after all, at ${job.dir}.`);
          job.mustSayMore = false;
        }
        const answer = await attempt(chief, "prepare_repository", { directory: job.dir });
        if (answer === null) return;
        asked.push({ id: itemOf(answer), kind: "prepare", fate: fate(), job });
        job.stage = "asked";
      } else if (job.stage === "ready") {
        const answer = await attempt(chief, "start_coordinator", { role: "manager", directory: job.dir, part: `Project ${job.n} is yours.` });
        if (answer === null) return;
        job.manager = /^Started: (manager-\d+),/.exec(answer)?.[1] as string;
        job.stage = "managed";
      } else if (job.stage === "managed") {
        const answer = await attempt(named(job.manager as string), "delegate_work", { title: `Word ${job.n}`, goal: "Write parts/word.txt.", acceptance: ["The file holds the word."] });
        if (answer === null) return;
        job.lead = /^Accepted: (lead-\d+) /.exec(answer)?.[1] as string;
        Object.assign(job, { agent: null, reported: false, stage: "given" });
      } else if (job.stage === "given") {
        const assignment = store.assignmentNamed(job.lead as string) as AssignmentRow;
        // Manager bị dừng trước khi Lead kịp mở: việc được ghi là chưa bắt đầu, và Manager giao lại sau.
        if (assignment.state === "failed") return void (job.stage = "managed");
        if (assignment.state !== "open") return;
        const manager = named(job.manager as string);
        const lead = named(job.lead as string);
        const submission: SubmissionRow | null = store.submissionsOf(assignment.id).at(-1) ?? null;
        if (submission === null) {
          if (job.agent === null) {
            const answer = await attempt(lead, "delegate_agent", { agent_type: "implementer", title: `Look at project ${job.n}`, task: busy("OK", TURN_MS), acceptance: [DONE] });
            if (answer !== null) job.agent = w.ledger.childrenOf(lead.id).map((id) => w.ledger.getSession(id) as SessionRow).find((child) => child.handle === /^Accepted: (\S+)/.exec(answer)?.[1]) as SessionRow;
            return;
          }
          if (job.agent !== "over") {
            const agent = fresh(job.agent);
            const results = w.ledger.resultsOf(agent.id);
            if (results.length > 0) {
              // Một lần dừng đã dừng agent này thì kết quả do hệ thống ghi: Lead tự làm tiếp.
              if (results.some((result) => result.reason === "stopped" || result.reason === "owner_ended")) seen.agentsStopped++;
              return void (job.agent = "over");
            }
            if (!job.reported) job.reported = (await attempt(agent, "report_result", { ticket: await w.ticketOf(agent), status: "completed", criteria: w.claimsOf(agent, "completed"), gaps: "none", report: "Looked." })) !== null;
            // Kết quả được chốt khi lượt của agent kết thúc: Lead chờ nó rồi mới nộp.
            else await sleep(TURN_MS / 8);
            return;
          }
          if (halted(lead)) return;
          if (halted(lead)) return;
          commit(lead.cwd, "parts/word.txt", `${job.word}\n`);
          await attempt(lead, "submit_work", CLAIMS);
        } else if (submission.state === "waiting") {
          await attempt(manager, "integrate_branch", { staff: job.lead, head: submission.head }, lead);
        } else if (submission.state === "integrated") {
          if ((await attempt(manager, "end_work", { staff: job.lead }, lead)) !== null) job.stage = "done";
        } else assert.ok(submission.state === "queued" || submission.state === "checking", `${job.lead}: a submission in state ${submission.state} (${submission.reason})`);
      }
    };

    /** Người xử lý các lời xin đang mở theo số phận đã gieo; lời xin hết hạn thì rời hàng chờ mà không ai quyết. */
    const decide = async () => {
      const open = new Set(w.orchestrator.inbox().filter((item) => item.kind === "approval").map((item) => Number(/^tropero approve (\d+)/.exec(item.next[0] as string)?.[1])));
      for (const item of [...asked]) {
        const over = () => {
          asked.splice(asked.indexOf(item), 1);
          settledItems.push(item);
        };
        if (!open.has(item.id)) {
          assert.equal(item.fate, "lapse", `item ${item.id} left the user's list without a decision`);
          seen.lapsed++;
          if (item.job) item.job.stage = "wanted";
          over();
        } else if (item.fate === "deny") {
          await w.orchestrator.decide({ id: item.id, approve: false, note: chance(2) ? "Not now." : null });
          seen.denied++;
          if (item.job) Object.assign(item.job, { stage: "wanted", mustSayMore: true });
          over();
        } else if (item.fate === "approve") {
          if (item.kind === "stop" && (chance(2) || seen.killedMidApproval === 0)) {
            // Tiến trình chết giữa lúc làm việc người vừa duyệt: lần khởi động sau làm nốt, và kết cục tới Chief đúng một lần.
            // Lần dừng được duyệt đầu tiên luôn đi đường này: số lần dừng trong một lượt chạy tuỳ nhịp máy, có khi chỉ hai.
            await killDuring(() => w.orchestrator.decide({ id: item.id, approve: true }));
            seen.killedMidApproval++;
          } else if (chance(3)) {
            // Tiến trình bị tắt ngay sau khi người duyệt.
            void w.orchestrator.decide({ id: item.id, approve: true }).catch(() => undefined);
            await kill();
          } else await w.orchestrator.decide({ id: item.id, approve: true });
          if (item.kind === "stop") seen.stopsApproved++;
          over();
        }
      }
      for (const job of jobs.filter((entry) => entry.stage === "asked" && !asked.some((item) => item.job === entry))) {
        await until(() => existsSync(path.join(job.dir, ".git")), `the repository of project ${job.n}`, 10_000);
        job.stage = "ready";
      }
    };

    const seats = () => w.ledger.openSeats();
    const haltSome = async () => {
      const staffed = seats().some((seat) => seat.role !== "chief" && seat.id !== w.lead.id);
      const scope = chance(3) ? { all: true as const } : staffed && chance(2) ? { staff: true as const } : { session: pick(seats()).handle as string };
      if (chance(3)) {
        // Tiến trình chết giữa một lần dừng: mốc đã nằm trong sổ cái, và lần khởi động sau dừng nốt.
        await killDuring(() => w.orchestrator.haltSeats(scope));
        seen.killedMidHalt++;
      } else await w.orchestrator.haltSeats(scope);
      seen.halts++;
    };
    const resumeSome = async () => {
      const stopped = w.ledger.haltedSeats();
      if (stopped.length === 0) return;
      const { resumed } = w.orchestrator.resumeSeats(chance(2) ? { all: true } : { session: pick(stopped).handle as string });
      for (const handle of resumed) resumedTimes.set(handle, (resumedTimes.get(handle) ?? 0) + 1);
      seen.resumes++;
    };
    /** Chief xin dừng các ghế dưới nó. Ngoài hai lý do của `attempt`, lời xin còn bị từ chối khi không còn gì để dừng hoặc người vừa từ chối đúng việc đó. */
    const askToStop = async () => {
      if (asked.length >= 4 || asked.some((item) => item.kind === "stop") || halted(chief)) return;
      const under = seats().filter((seat) => seat.role !== "chief" && seat.id !== w.lead.id);
      if (under.length === 0) return;
      const result = await w.tool(fresh(chief), "stop_hierarchy", { scope: "staff", reason: "The run asks for a halt." });
      if (result.isError) return void assert.match(result.text, /is halted already|The user refused exactly this/, result.text);
      asked.push({ id: itemOf(result.text), kind: "stop", fate: fate(), job: null });
    };
    /** lead-1 không giữ việc gì: người dùng nó để tiêu token, cho trần ngày chạm. */
    const spend = async (tokens: number) => {
      const before = w.ledger.usageDay(dayOf(now())).tokens;
      await w.say(`[[tokens:${tokens}]] ${reply("NOTED")}`, fresh(w.lead));
      await until(() => w.ledger.usageDay(dayOf(now())).tokens === before + tokens, `${tokens} tokens are counted`);
      track();
    };
    /** Không phiên nào dưới một ghế bị dừng còn ở trong một lượt. Lượt do người mở (lời nói với Chief, với lead-1) đã xong trước khi tới đây. */
    const still = async () => {
      for (const session of w.ledger.listOpenSessions().filter(halted)) {
        const live = await w.host.getSession(session.hostSessionId);
        if (live?.status === "running") violations.push(`${session.handle} is in a turn while ${seatOf(session).handle} is halted`);
      }
    };

    for (let round = 1; jobs.some((job) => job.stage !== "done"); round++) {
      assert.ok(round <= 400, `the run does not settle: ${JSON.stringify(jobs.filter((job) => job.stage !== "done"))} ${JSON.stringify(asked)} halted ${w.ledger.haltedSeats().map((seat) => seat.handle)}`);
      for (const job of jobs.filter((entry) => entry.stage !== "done" && entry.n <= 2 + round / 3)) {
        await step(job);
        if (chance(25)) await kill();
      }
      // Mọi lời xin của vòng này được quyết trước khi thời gian trôi: chỉ lời xin người cố ý bỏ mặc mới hết hạn.
      if (chance(7)) await askToStop();
      await decide();
      if (chance(4)) await haltSome();
      await w.orchestrator.settled();
      await still();
      if (chance(3)) await resumeSome();
      if (!closedToday() && chance(9)) await spend(CAP + w.ledger.usageDay(dayOf(now())).added - w.ledger.usageDay(dayOf(now())).tokens + 1_000);
      else if (closedToday() && chance(3)) {
        // Cửa mở lại theo một trong hai cách: người cho thêm, hoặc sang ngày mới.
        if (chance(2)) w.orchestrator.addEnvironmentBudget(20_000);
        else advance(24 * HOUR);
        track();
      }
      // Thỉnh thoảng một đêm dài trôi qua: lời xin không ai quyết hết hạn.
      if (asked.some((item) => item.fate === "lapse") && chance(3)) advance(25 * HOUR);
      else advance(2 * MINUTE);
      track();
      await w.orchestrator.pump({ full: true });
      await w.orchestrator.settled();
      await still();
    }
    // Kết: mọi ghế chạy lại, cửa mở, và không lời xin nào còn chờ.
    for (const item of asked) if (item.fate === "lapse") item.fate = "deny";
    await decide();
    if (w.ledger.haltedSeats().length > 0) for (const handle of w.orchestrator.resumeSeats({ all: true }).resumed) resumedTimes.set(handle, (resumedTimes.get(handle) ?? 0) + 1);
    advance(24 * HOUR);
    track();
    // Một lần đóng cửa được dựng, không chờ may rủi: mọi ghế đang chạy và cửa đang mở; người tiêu quá trần, và lời giao việc của
    // lead-1 bị từ chối vì trần chứ không vì lý do nào khác. Sang ngày mới, lead-1 nghe đúng một lần rằng việc lại được nhận.
    await spend(CAP + 1_000);
    assert.equal(await attempt(w.lead, "delegate_agent", { agent_type: "implementer", title: "After the limit", task: busy("OK", TURN_MS), acceptance: [DONE] }), null);
    advance(24 * HOUR);
    track();
    await until(
      async () => {
        advance(2 * MINUTE);
        await w.orchestrator.pump({ full: true });
        await w.orchestrator.settled();
        return store.standingWorktrees().length === 0 && store.standingAssignments().length === 0 && w.ledger.unconfirmedMessages().length === 0;
      },
      "the run to drain",
      20_000,
    );
    await quiesce(w);
    assert.deepEqual(w.errors.filter((error) => !isTroperoError(error)), []);

    assert.deepEqual(violations, []);
    assert.ok(
      seen.kills >= 10 && seen.halts >= 6 && seen.resumes >= 5 && seen.refusedHalted >= 20 && seen.refusedCapped >= 1 && seen.closures >= 2 && seen.denied >= 2 && seen.lapsed >= 1 && seen.stopsApproved >= 1 && seen.agentsStopped >= 2 && seen.killedMidApproval >= 1 && seen.killedMidHalt >= 1,
      `the run exercised what it claims (${JSON.stringify(seen)})`,
    );

    // Mỗi dự án: đúng một repo với một commit gốc, file của nó trên main, không thư mục tạm nào nằm lại.
    for (const job of jobs) {
      assert.equal(sh(job.dir, "show", "main:parts/word.txt"), job.word);
      assert.equal(sh(job.dir, "rev-list", "--max-parents=0", "--count", "main"), "1");
      assert.deepEqual(sh(job.dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero"), "");
    }
    assert.deepEqual(readdirSync(base).sort(), jobs.map((job) => path.basename(job.dir)).sort(), "nothing but the repositories is left beside them");
    assert.deepEqual(trusted.length, PROJECTS, "each repository was trusted once");

    // Mỗi lời xin: Chief đọc kết cục của nó đúng một lần.
    const toChief = await w.inboxOf(fresh(chief));
    for (const item of settledItems) assert.equal(toChief.filter((text) => text.includes(`(item ${item.id})`)).length, 1, `the outcome of item ${item.id} (${item.kind}, ${item.fate})`);
    // Mỗi lần được cho chạy lại: đúng một tin nói ghế đã bị dừng. Mỗi lần cửa mở lại: đúng một tin cho ghế từng bị từ chối.
    const lasting = [fresh(chief), fresh(w.lead), ...jobs.map((job) => named(job.manager as string))];
    for (const seat of lasting) {
      const mail = await w.inboxOf(seat);
      assert.equal(mail.filter((text) => text.includes(HALT_NOTICE)).length, resumedTimes.get(seat.handle as string) ?? 0, `halt notices of ${seat.handle}`);
      assert.equal(mail.filter((text) => text.includes(REOPENED)).length, refusedAt.get(seat.handle as string)?.size ?? 0, `"work is taken again" notices of ${seat.handle}`);
    }

    assert.deepEqual(w.ledger.haltedSeats(), []);
    assert.deepEqual((await w.host.listSessions()).map((entry) => entry.id).sort(), lasting.map((seat) => seat.hostSessionId).sort(), "only the Chief, the user's Lead and the Managers are left on the host");
    assert.deepEqual(w.orchestrator.inbox(), [], "nothing is left waiting for the user");
    const stats = w.orchestrator.stats();
    const tables = ["starting", "seating", "renewing", "requestsRunning", "haltsActive", "preparingWork", "settlingWorktrees", "removalQueues", "worktreeRetries", "submissionQueues", "submissionHolds", "gateLines"];
    assert.deepEqual(Object.fromEntries(tables.map((name) => [name, stats[name]])), Object.fromEntries(tables.map((name) => [name, 0])));
    assert.deepEqual(w.ledger.openOperations(), []);
  });
});

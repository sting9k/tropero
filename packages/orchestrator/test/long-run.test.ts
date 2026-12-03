import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, definition, project, quiesce, reply, rosterOf, seeded, until, world } from "./world.ts";

const TREE = rosterOf(definition("builder", { agents: ["scout"] }), definition("scout", { capabilities: ["read", "search"] }));

describe("a long run of several trees with the user at the command line", () => {
  it("ends every task exactly once through user calls and stops, leads moving to fresh sessions and random kills, and keeps nothing in memory", async () => {
    const ROUNDS = 30;
    const random = seeded(20261204);
    const pick = <T>(...options: T[]) => options[Math.floor(random() * options.length)] as T;
    // Agent giả trả lời tức thì: nới số lần nhắc để ca kiểm đóng vai agent cha không phải chạy đua với lần nhắc cuối.
    const w = await world({}, { ...TOOLS, rosterFor: () => TREE, limits: { maxReportNudges: 100 } });
    const leads = [w.lead, await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp/b" }), await w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp/c" })];
    const now = (lead: SessionRow) => w.ledger.getSession(lead.id) as SessionRow;
    /** Mọi phiên host mà một Lead từng có, cũ trước. */
    const hostSessions = new Map(leads.map((lead) => [lead.id, [lead.hostSessionId]]));
    const expected: Array<{ lead: SessionRow; handle: string; status: string | null }> = [];
    let renewals = 0;

    for (let round = 1; round <= ROUNDS; round++) {
      // Hai cây cùng có việc trong một vòng.
      const first = pick(0, 1, 2);
      const jobs: Array<{ lead: SessionRow; builder: SessionRow }> = [];
      for (const lead of [leads[first], leads[(first + pick(1, 2)) % 3]] as SessionRow[]) {
        const args = { agent_type: "builder", title: `Area ${round}`, task: busy("X", 20), acceptance: [DONE], writes: [`area-${round}`] };
        // Việc do Lead giao, hoặc do người gõ ở dòng lệnh thay Lead.
        const accepted = pick(true, false) ? await w.orchestrator.callAsUser({ session: lead.handle as string, tool: "delegate_agent", args }) : await w.orchestrator.call(lead.id, "delegate_agent", args);
        assert.equal(accepted.isError, undefined, accepted.text);
        const builder = w.ledger.findSessionByHandle(/^Accepted: (\S+)/.exec(accepted.text)?.[1] as string) as SessionRow;
        jobs.push({ lead, builder });
        for (let index = 0; index < pick(0, 1, 2); index++) {
          const child = await w.delegate("scout", `Read ${round}.${index}`, busy("Y", 5_000), {}, builder);
          const fate = pick("reports", "dies", "runs");
          if (fate === "reports") await w.report(child, `Done by ${child.handle}.`);
          if (fate !== "runs") w.host.simulateCrash(child.hostSessionId);
        }
        if (pick(true, false, false)) await w.orchestrator.callAsUser({ session: lead.handle as string, tool: "steer_agent", args: { agent: builder.handle, message: "Keep it small." } });
      }
      w.advance(pick(1, 7, 25) * MINUTE);
      if (pick(true, false, false)) {
        w.crash();
        await w.boot();
      }
      // Một Lead đổi sang phiên mới trong lúc agent của nó còn chạy.
      if (pick(true, false, false)) {
        const lead = (jobs[pick(0, 1)] as (typeof jobs)[number]).lead;
        await w.orchestrator.renewSeat({ session: lead.handle as string, note: false });
        hostSessions.get(lead.id)?.push(now(lead).hostSessionId);
        renewals++;
      }

      for (const { lead, builder } of jobs) {
        const handle = builder.handle as string;
        // Người đã dừng cả cây thì agent này không còn.
        if (!w.ledger.openRequestOf(builder.id)) continue;
        const fate = pick("reports", "dies", "stopped by its lead", "stopped by the user", "tree stopped by the user");
        if (fate === "stopped by its lead") {
          await w.ok(now(lead), "stop_agent", { agent: handle });
          expected.push({ lead, handle, status: null });
        } else if (fate === "stopped by the user") {
          await w.orchestrator.stopAsUser({ session: handle, reason: "changed my mind" });
          expected.push({ lead, handle, status: null });
        } else if (fate === "tree stopped by the user") {
          await w.orchestrator.stopAsUser({ session: lead.handle as string });
          expected.push({ lead, handle, status: null });
        } else if (fate === "dies") {
          w.host.simulateCrash(builder.hostSessionId);
          expected.push({ lead, handle, status: "failed" });
        } else {
          for (const agent of w.orchestrator.listAgents(builder.id)) await w.ok(builder, "stop_agent", { agent: agent.handle });
          // Báo cáo chỉ được nhận khi mọi kết quả của agent con đã tới tay: thử lại cho tới lúc đó.
          await until(
            async () =>
              (await w.tool(builder, "report_result", { ticket: await w.ticketOf(builder), status: "partial", criteria: [{ id: "A1", status: "not_checked", evidence: "" }], gaps: "Not verified.", report: `Area ${round} done.` }))
                .isError !== true,
            `${handle} files its report`,
          );
          w.host.simulateCrash(builder.hostSessionId);
          expected.push({ lead, handle, status: "partial" });
        }
      }
      // Một chỉ dẫn gửi cho agent vừa bị dừng được khép ở vòng quét đầy đủ kế tiếp; ở đây vòng đó được gọi thẳng.
      await w.orchestrator.pump();
      await until(() => w.ledger.listOpenSessions().length === leads.length && w.ledger.unconfirmedMessages().length === 0, `round ${round} is delivered and cleaned up`, 10_000);
    }

    await quiesce(w);
    // Những gì mỗi Lead thật sự đã đọc, qua mọi phiên host nó từng có.
    const read = new Map<string, string>();
    for (const lead of leads) {
      const texts: string[] = [];
      for (const id of hostSessions.get(lead.id) ?? []) {
        texts.push(...(await w.host.readTranscript(id, { limit: 5_000 })).filter((entry) => entry.role === "user" && entry.turnId !== null).map((entry) => entry.text));
      }
      read.set(lead.id, texts.join("\n\n"));
    }
    assert.equal(expected.length, ROUNDS * 2, "every task met exactly one fate");
    for (const { lead, handle, status } of expected) {
      const blocks = read.get(lead.id)?.match(new RegExp(`<agent-result agent="${handle}"[^>]* status="(\\w+)"`, "g")) ?? [];
      assert.deepEqual(blocks.map((block) => /status="(\w+)"/.exec(block)?.[1]), status === null ? [] : [status], `${handle} ends exactly once for ${lead.handle}`);
    }
    assert.ok(renewals >= 5, "leads moved to fresh sessions during the run");
    assert.deepEqual(w.orchestrator.trees().map((tree) => tree.generation).reduce((sum, generation) => sum + generation, 0), leads.length + renewals);
    assert.deepEqual((await w.host.listSessions()).map((session) => session.id).sort(), leads.map((lead) => now(lead).hostSessionId).sort(), "only the leads' current sessions are left on the host");
    assert.deepEqual(w.orchestrator.inbox(), [], "nothing is left waiting for the user");
    const stats = w.orchestrator.stats();
    assert.deepEqual(
      { starting: stats.starting, hints: stats.hints, dirty: stats.dirty, watched: stats.watched, compacted: stats.compacted, cutTurns: stats.cutTurns },
      { starting: 0, hints: 0, dirty: 0, watched: 0, compacted: 0, cutTurns: 0 },
    );
    // Hai bảng này chỉ giữ phiên còn mở: ở đây là các Lead.
    assert.ok((stats.watchedStatuses ?? 0) <= leads.length && (stats.repeats ?? 0) <= leads.length, `status and repeat tracking are kept only for open sessions (${stats.watchedStatuses}, ${stats.repeats})`);
    assert.deepEqual(w.ledger.openOperations(), []);
  });
});

describe("a long run of several projects whose sessions write to each other while old work expires", () => {
  it("delivers every message between sessions exactly once through sessions being replaced, sessions that drop what they are sent and random kills, expires old text along the way, and keeps nothing in memory", async () => {
    const ROUNDS = 30;
    const HOUR = 60 * MINUTE;
    const random = seeded(20261205);
    const pick = <T>(...options: T[]) => options[Math.floor(random() * options.length)] as T;
    const w = await world({}, { ...TOOLS, peers: true, expireAfterMs: 6 * HOUR, retentionMs: 2 * HOUR, limits: { deliveryMaxAttempts: 2, mailMaxWaiting: 2 } });
    const open = (role: "lead" | "manager" | "chief", cwd: string) => w.orchestrator.openSeat({ role, provider: "fake/model", cwd });
    // Ba dự án. Dự án thứ ba không có Manager: Lead của nó thưa thẳng với Chief.
    const dirs = ["/tmp", project(), project()] as const;
    const leads = [w.lead, await open("lead", dirs[1]), await open("lead", dirs[2])] as const;
    const managers = [await open("manager", dirs[0]), await open("manager", dirs[1])] as const;
    const chief = await open("chief", dirs[0]);
    const seats = [...leads, ...managers, chief];
    const now = (seat: SessionRow) => w.ledger.getSession(seat.id) as SessionRow;
    const name = (seat: SessionRow) => seat.handle as string;
    /** Mọi phiên host mà một ghế từng có, cũ trước. */
    const hostSessions = new Map(seats.map((seat) => [seat.id, [seat.hostSessionId]]));
    const renew = async (seat: SessionRow) => {
      await w.orchestrator.renewSeat({ session: name(seat), note: false });
      hostSessions.get(seat.id)?.push(now(seat).hostSessionId);
    };

    // Phiên host có trong `deaf` nhận tin của tropero rồi làm rơi: không lượt nào đọc tin đó.
    const deaf = new Set<string>();
    const deliver = w.host.deliver.bind(w.host);
    w.host.deliver = async (to, delivery) => (deaf.has(to) ? { accepted: true } : deliver(to, delivery));

    const routes: Array<{ from: SessionRow; tool: string; args: Record<string, string>; to: SessionRow }> = [
      { from: leads[0], tool: "message_supervisor", args: {}, to: managers[0] },
      { from: leads[1], tool: "message_supervisor", args: {}, to: managers[1] },
      { from: leads[2], tool: "message_supervisor", args: {}, to: chief },
      { from: managers[0], tool: "message_supervisor", args: {}, to: chief },
      { from: managers[0], tool: "message_staff", args: { staff: name(leads[0]) }, to: leads[0] },
      { from: managers[1], tool: "message_staff", args: { staff: name(leads[1]) }, to: leads[1] },
      { from: chief, tool: "message_staff", args: { staff: name(managers[1]) }, to: managers[1] },
      { from: chief, tool: "message_staff", args: { staff: name(leads[2]) }, to: leads[2] },
      { from: leads[0], tool: "message_peer", args: { peer: name(leads[2]) }, to: leads[2] },
      { from: managers[1], tool: "message_peer", args: { peer: name(managers[0]) }, to: managers[0] },
    ];
    const sent: Array<{ body: string; from: string; to: SessionRow }> = [];
    let refused = 0;
    const send = async (route: (typeof routes)[number]) => {
      const body = `Note ${sent.length + refused + 1} of the run`;
      const result = await w.tool(route.from, route.tool, { ...route.args, message: body });
      // Hàng rào thư vẫn đứng trong ca này: một thư bị từ chối vì quá trần là kết cục hợp lệ, và không được tới nơi.
      if (result.isError) {
        assert.match(result.text, /and the limit is \d+\./, result.text);
        refused++;
      } else sent.push({ body, from: name(route.from), to: route.to });
    };
    const results: Array<{ lead: SessionRow; scout: SessionRow }> = [];
    const refOf = (scout: SessionRow) => `result:${name(scout)}#${w.ledger.resultsOf(scout.id)[0]?.index}`;
    let renewals = 0;
    let dropped = 0;

    for (let round = 1; round <= ROUNDS; round++) {
      const dropping = pick(true, false, false) ? pick(...seats) : null;
      if (dropping) {
        deaf.add(now(dropping).hostSessionId);
        // Một phiên viết dồn cho ghế đó: thư thứ ba vượt trần thư chờ và bị từ chối.
        const route = routes.find((candidate) => candidate.to.id === dropping.id) as (typeof routes)[number];
        for (let index = 0; index < 3; index++) await send(route);
      }
      for (let index = 0; index < pick(2, 3, 5); index++) await send(pick(...routes));

      // Người nói thêm với một Lead, rồi Lead đó giao một việc và việc xong ngay: có thứ để hết hạn lưu.
      const lead = pick(...leads.filter((seat) => seat !== dropping));
      if (pick(true, false)) {
        await deliver(now(lead).hostSessionId, { messageId: `user-${round}`, text: `Keep survey ${round} short.`, behavior: "queue" });
        await w.host.waitForTurn(now(lead).hostSessionId, 2_000);
      }
      const scout = await w.delegate("scout", `Survey ${round}`, reply("SEEN"), {}, lead);
      await w.report(scout, `Survey ${round} found nothing new.`);
      results.push({ lead, scout });

      if (pick(true, false, false)) {
        w.crash();
        await w.boot();
      }
      if (dropping) {
        // tropero thôi gửi sau số lần cho phép và báo cho người; người đổi phiên cho ghế đó.
        await until(
          async () => {
            await w.orchestrator.pump({ full: true });
            return w.orchestrator.inbox().some((item) => item.kind === "renew" && item.session === name(dropping));
          },
          `the user to be told that ${name(dropping)} receives nothing`,
          10_000,
        );
        await renew(dropping);
        dropped++;
      } else if (pick(true, false, false)) await renew(pick(...seats));
      renewals = [...hostSessions.values()].reduce((sum, ids) => sum + ids.length - 1, 0);

      await until(
        () => seats.every((seat) => w.ledger.unreceivedMail(seat.id).length + w.ledger.undeliveredResults(seat.id).length === 0) && w.ledger.unconfirmedMessages().length === 0 && w.ledger.listOpenSessions().length === seats.length,
        `round ${round} is delivered and cleaned up`,
        10_000,
      );
      // Cấp trên nhìn xuống, và một Lead đọc lại một kết quả cũ: còn nguyên, hoặc được nói rõ là đã hết hạn.
      const watched = pick(0, 1);
      assert.match(await w.ok(managers[watched], "inspect_staff", { staff: name(leads[watched]) }), new RegExp(`^${name(leads[watched])}: Lead, `));
      assert.match(await w.ok(chief, "list_staff"), /^You supervise 3 sessions/);
      const old = pick(...results);
      assert.match(await w.ok(old.lead, "read_evidence", { ref: refOf(old.scout) }), /Survey \d+ found nothing new\.|Its text expired on \d{4}-\d\d-\d\d/);
      // Thời gian trôi giữa hai vòng, có khi quá hạn lưu; nhịp dọn chạy trong lần quét kế tiếp. Việc của vòng cuối còn trong hạn.
      if (round < ROUNDS) w.advance(pick(10 * MINUTE, 50 * MINUTE, 3 * HOUR, 9 * HOUR));
      await w.orchestrator.pump({ full: true });
    }

    await quiesce(w);
    assert.ok(sent.length >= 60 && refused >= 3 && dropped >= 3 && renewals > dropped, `the run exercised what it claims (${sent.length} messages, ${refused} refused, ${dropped} dropped rounds, ${renewals} renewals)`);
    // Những gì mỗi ghế thật sự đã đọc trong tin của tropero, qua mọi phiên host nó từng có.
    const read = new Map<string, string>();
    for (const seat of seats) {
      const texts: string[] = [];
      for (const id of hostSessions.get(seat.id) ?? []) {
        texts.push(...(await w.host.readTranscript(id, { limit: 5_000 })).filter((entry) => entry.role === "user" && entry.turnId !== null && entry.text.startsWith("[tropero]")).map((entry) => entry.text));
      }
      read.set(seat.id, texts.join("\n\n"));
    }
    for (const { body, from, to } of sent) {
      const copies = read.get(to.id)?.match(new RegExp(`<seat-message from="${from}" role="[^"]+" relation="[^"]+" sent="[^"]+">\\n${body}\\n</seat-message>`, "g")) ?? [];
      assert.equal(copies.length, 1, `"${body}" from ${from} is read exactly once by ${name(to)}`);
    }
    assert.equal(w.ledger.counts().mail, sent.length, "a refused message leaves no record");
    // Mọi kết quả tới Lead của nó đúng một lần, và sổ cái nói đúng như thế khi được hỏi lại.
    for (const { lead, scout } of results) {
      const ref = refOf(scout);
      assert.equal(read.get(lead.id)?.split(`<agent-result agent="${name(scout)}"`).length, 2, `${ref} is read exactly once by ${name(lead)}`);
      assert.equal(w.orchestrator.auditOf(ref).chain.at(-1)?.result?.delivery.state, "confirmed", ref);
    }
    const tasks = leads.flatMap((lead) => w.ledger.requestsOwnedBy(lead.id, 1_000));
    const expired = tasks.filter((task) => task.expiredAt !== null).length;
    assert.ok(expired > 0 && expired < tasks.length, `old tasks lost their text and recent ones kept it (${expired} of ${tasks.length})`);

    assert.deepEqual((await w.host.listSessions()).map((session) => session.id).sort(), seats.map((seat) => now(seat).hostSessionId).sort(), "only the current session of each seat is left on the host");
    assert.deepEqual(w.orchestrator.inbox(), [], "nothing is left waiting for the user");
    const stats = w.orchestrator.stats();
    assert.deepEqual(
      { starting: stats.starting, hints: stats.hints, dirty: stats.dirty, watched: stats.watched, compacted: stats.compacted, cutTurns: stats.cutTurns },
      { starting: 0, hints: 0, dirty: 0, watched: 0, compacted: 0, cutTurns: 0 },
    );
    assert.ok((stats.watchedStatuses ?? 0) <= seats.length && (stats.repeats ?? 0) <= seats.length, `status and repeat tracking are kept only for open sessions (${stats.watchedStatuses}, ${stats.repeats})`);
    assert.deepEqual(w.ledger.openOperations(), []);
  });
});

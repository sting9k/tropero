import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { DONE, MINUTE, TOOLS, busy, definition, quiesce, rosterOf, seeded, until, world } from "./world.ts";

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

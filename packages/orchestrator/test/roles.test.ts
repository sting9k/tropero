import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { SessionRole, SessionRow } from "@tropero/ledger";
import { renderToolTable, TOOL_TABLE, type Scope } from "../src/roles.ts";
import { busy, DONE, project, repo, shop } from "./world.ts";

const ROLES: readonly SessionRole[] = ["agent", "lead", "manager", "chief"];
const GOLDEN = fileURLToPath(new URL("../tool-table.md", import.meta.url));

/**
 * Một phiên cho mỗi vai, trong cùng một môi trường: Chief, Manager trong một repo, Lead nhận việc của Manager, agent của Lead đó.
 * Thêm hai phiên đứng ngoài: Lead gốc của `world` (không thuộc Manager nào) và một Manager ở repo khác.
 */
async function everyRole() {
  const s = await shop({ tuning: { peers: true } });
  const chief = await s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir });
  const lead = await s.give();
  const agent = await s.w.delegate("scout", "Look", busy("Y", 5_000), {}, lead);
  const seats: Record<SessionRole, SessionRow> = { agent, lead, manager: s.manager, chief };
  const elsewhere = await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: repo() });
  // Mọi thứ một lời gọi bị từ chối có thể đã để lại: dòng trong sổ cái, phiên trên host, tin trong transcript của bốn phiên.
  const seen = async () =>
    JSON.stringify([
      s.w.ledger.counts(),
      await Promise.all(ROLES.map(async (role) => [s.w.ledger.getSession(seats[role].id), (await s.w.host.readTranscript(seats[role].hostSessionId, { limit: 500 })).length])),
    ]);
  return { s, seats, seen, elsewhere };
}

describe("the tool and role table", () => {
  // Một môi trường cho cả ba ca: không ca nào ở đây để lại gì trong nó, và ca đầu khẳng định đúng điều đó.
  let shared: Awaited<ReturnType<typeof everyRole>>;
  before(async () => {
    shared = await everyRole();
  });

  it("refuses every tool a role never has, by name, and leaves no trace of the call", async () => {
    const { s, seats, seen } = shared;
    await s.w.orchestrator.settled();
    const before = await seen();
    let walked = 0;
    for (const row of TOOL_TABLE) {
      for (const role of ROLES) {
        if (row.roles[role] !== undefined) continue;
        const result = await s.w.tool(seats[role], row.name, {});
        assert.deepEqual(
          [result.isError, result.text],
          [true, `Tool "${row.name}" is not available to this session.\nUse only the tools listed for you.`],
          `${role} called ${row.name}`,
        );
        walked += 1;
      }
    }
    assert.ok(walked > 40, `the walk covered ${walked} cells`);
    await s.w.orchestrator.settled();
    assert.equal(await seen(), before);
  });

  // Viết tay, không đọc từ bảng: các ranh giới mà thiết kế hứa. Mở một ô ở đây là đổi thiết kế, không phải sửa bảng.
  const FORBIDDEN: Record<SessionRole, string[]> = {
    // Chief không làm việc của dự án và không với tay qua một Manager xuống agent.
    chief: ["delegate_work", "integrate_branch", "stop_lead", "end_work", "delegate_agent", "steer_agent", "stop_agent", "submit_work"],
    // Manager giao việc cho Lead; nó không có agent của riêng mình và không nộp việc.
    // Bản đọc cả môi trường là của Chief: một Manager thấy dự án của nó, một Lead thấy việc của nó.
    manager: ["delegate_agent", "reply_agent", "steer_agent", "stop_agent", "submit_work", "report_result", "list_environment", "start_coordinator", "prepare_repository", "stop_hierarchy"],
    // Lead không giao việc của dự án, không tích hợp, không giám sát ai.
    // Câu hỏi của Lead đi lên Manager; chỉ ghế giám sát hỏi thẳng người (D104).
    lead: ["delegate_work", "integrate_branch", "stop_lead", "end_work", "message_staff", "read_staff_transcript", "report_result", "ask_user", "list_environment", "start_coordinator", "prepare_repository", "stop_hierarchy"],
    // Agent chỉ nói với chủ của nó.
    agent: ["delegate_work", "integrate_branch", "submit_work", "message_staff", "message_supervisor", "message_peer", "list_peers", "list_staff", "ask_user", "list_environment", "start_coordinator", "prepare_repository", "stop_hierarchy"],
  };

  it("never offers a role a tool that belongs to another role's job", async () => {
    const { s, seats } = shared;
    for (const role of ROLES) {
      const offered = s.w.orchestrator.toolsFor(seats[role].id).map((tool) => tool.name);
      assert.deepEqual(FORBIDDEN[role].filter((name) => offered.includes(name)), [], `${role} is offered a tool it must not have`);
      for (const name of FORBIDDEN[role]) assert.match((await s.w.tool(seats[role], name, {})).text, /is not available to this session\./, `${role} called ${name}`);
    }
  });

  it("refuses, at every tool whose target has a scope, a target outside that scope", async () => {
    const { s, seats, elsewhere } = shared;
    // Mỗi phạm vi một lời gọi nhắm ra ngoài nó, và đúng lời từ chối của phạm vi đó (không phải "tool này không có").
    // `own_results` (đích của `resume_agent`) cần một kết quả có thật của người khác: ca của nó nằm ở orchestrator.test.ts.
    const outside: Record<Exclude<Scope, "own_results">, { caller: SessionRow; target: Record<string, string>; refusal: RegExp }> = {
      own_agents: { caller: s.w.lead, target: { agent: "scout-1" }, refusal: /^You have no agent named "scout-1"\./ },
      direct_staff: { caller: seats.chief, target: { staff: "lead-2" }, refusal: /^You do not supervise lead-2\. It answers to manager-1\./ },
      own_project: { caller: elsewhere, target: { staff: "lead-2" }, refusal: /^"lead-2" is not a Lead that was given work in this project\./ },
      peers: { caller: seats.lead, target: { peer: "manager-2" }, refusal: /^manager-2 is not a peer of yours: your peers are the other Leads\./ },
    };
    // Các tham số bắt buộc khác của những tool này, để lời gọi đi tới phép kiểm đích.
    const FILLER = { message: "Hello.", answer: "Yes.", task: "Look again.", acceptance: [DONE], head: "0".repeat(40), scope: "target", reason: "It must stop." };
    const scoped = TOOL_TABLE.filter((row) => row.scope !== undefined && row.scope !== "own_results");
    assert.equal(scoped.length, 14);
    for (const row of scoped) {
      const { caller, target, refusal } = outside[row.scope as keyof typeof outside];
      const result = await s.w.tool(caller, row.name, { ...FILLER, ...target });
      assert.match(result.text, refusal, `${caller.handle} called ${row.name}`);
    }
  });

  // Lời của chính một phiên (báo cáo, câu hỏi, thư, lần nộp): người không nói thay nó được từ dòng lệnh.
  const OWN_WORDS = ["report_result", "await_owner", "notify_owner", "attach_handoff", "message_staff", "submit_work", "message_supervisor", "message_peer", "ask_user", "start_coordinator", "prepare_repository", "stop_hierarchy"];

  it("does not let the user call, in a session's place, a tool that carries the session's own words", async () => {
    const { s, seats } = shared;
    for (const role of ROLES) {
      for (const tool of OWN_WORDS) {
        await assert.rejects(
          s.w.orchestrator.callAsUser({ session: seats[role].handle as string, tool, args: {} }),
          (error: Error) => error.message.includes("is not a tool that can be called for") || error.message.includes("has no tools that can be called in its place"),
          `${tool} for ${role}`,
        );
      }
    }
  });

  it("is the table printed in tool-table.md", () => {
    const printed = `# Which session has which tool\n\nPrinted from \`packages/orchestrator/src/roles.ts\`; a test fails when the two differ. \`never\`: a call by name is refused.\n\n${renderToolTable(ROLES)}`;
    // Đổi bảng có chủ ý: chạy lại với TROPERO_WRITE_TOOL_TABLE=1 rồi xem diff của file.
    if (process.env.TROPERO_WRITE_TOOL_TABLE === "1") writeFileSync(GOLDEN, printed);
    assert.equal(readFileSync(GOLDEN, "utf8"), printed);
  });

  it("is what the standing instructions agree with: a Lead, a Manager and a Chief are told of no tool that they do not have", async () => {
    const { s, seats, elsewhere } = shared;
    // Thêm một Manager ở thư mục không phải repo Git: nó không giao việc được, nên đọc bản chỉ dẫn khác.
    const watching = await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: project() });
    const known = new Set(TOOL_TABLE.map((row) => row.name));
    for (const seat of [s.w.lead, seats.lead, seats.manager, elsewhere, watching, seats.chief]) {
      const prompt = s.w.host.specOf(seat.hostSessionId)?.systemPrompt ?? "";
      const has = new Set(s.w.orchestrator.toolsFor(seat.id).map((tool) => tool.name));
      const named = [...new Set([...prompt.matchAll(/`([a-z_]+)`/g)].map((match) => match[1] as string).filter((name) => known.has(name)))];
      assert.ok(named.length > 0, `${seat.handle} is told of its tools by name`);
      assert.deepEqual(named.filter((name) => !has.has(name)), [], `${seat.handle} is told of a tool it does not have`);
    }
  });
});

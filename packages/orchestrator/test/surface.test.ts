import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ToolDefinition } from "@tropero/core";
import { BUNDLED_AGENTS_DIR, bundledPlaybooks, loadRoster } from "@tropero/definitions";
import { TOOLS, project, shop, world } from "./world.ts";

/**
 * Trần bề mặt tool theo vai. Đơn vị: số ký tự JSON của tên, mô tả và lược đồ, chia 4.
 * Nâng một trần là một quyết định có ghi lý do trong ROADMAP, không phải sửa số cho ca này xanh.
 */
const CAPS = { lead: 2_800, delegating: 3_600, leaf: 1_200 };
/**
 * Ghế trong một tổ chức có tầng giám sát (G8). Lead có cấp trên mang thêm đúng một tool, `message_supervisor`; ghế giám sát chỉ có
 * tool đọc và tool thư. `peers`: khi người bật `peers.enabled`, Lead và Manager mang thêm `list_peers` và `message_peer`.
 * G10 (D104): Manager và Chief có thêm `ask_user`, khoảng 160 token; trần của hai ghế đó được nâng một lần, tới số đo được.
 * G10 (D98): mỗi tool riêng của Chief nâng trần của Chief một lần, tới số đo được: `list_environment` khoảng 150 token,
 * `start_coordinator` (D100) khoảng 225 token, `prepare_repository` (D101) khoảng 200 token, `stop_hierarchy` (D102) khoảng 235 token.
 */
const SEAT_CAPS = { supervisedLead: 3_050, manager: 1_420, chief: 1_960, peers: 350 };

/**
 * Tầng giao việc của Manager (G9), đo trong một repo Git. Manager có thêm bốn tool (D77: trần của nó được nâng một lần, tới số đo
 * được); Lead mang phân công có thêm `submit_work`. `supervisor`: phần một Manager mang thêm khi có Chief phía trên, tức
 * `message_supervisor`. `isolation` và `candidates`: phần `delegate_agent` dài thêm cho một phiên đứng trong repo Git, và cho một
 * Lead khi người cho phép nhiều ứng viên (D79, D93).
 */
const WORK_CAPS = { manager: 2_420, managedLead: 3_600, supervisor: 270, isolation: 150, candidates: 140 };

const size = (tools: ToolDefinition[]) => Math.ceil(JSON.stringify(tools).length / 4);
const delegateTool = (tools: ToolDefinition[]) => size(tools.filter((tool) => tool.name === "delegate_agent"));
const BUNDLED = loadRoster({ bundled: BUNDLED_AGENTS_DIR });

/** Hai model người cho chọn (D52): mỗi tên thêm chữ vào lược đồ của mọi lượt, nên trần được đo khi chúng có mặt. */
const CHOICES = ["claude/claude-opus-5-5", "pi/zai/glm-5.3-flash"];

/** Một Lead, một agent còn giao tiếp được và một agent lá, với các loại agent đi kèm tropero. */
async function surfaces() {
  const w = await world({}, { ...TOOLS, rosterFor: () => BUNDLED, modelChoices: CHOICES });
  const delegating = await w.delegate("generalist", "Middle", "[[sleep:5000]] wait");
  const leaf = await w.delegate("scout", "Leaf", "[[sleep:5000]] wait");
  return {
    lead: w.orchestrator.toolsFor(w.lead.id),
    delegating: w.orchestrator.toolsFor(delegating.id),
    leaf: w.orchestrator.toolsFor(leaf.id),
  };
}

/** Một Lead có Manager phía trên, Manager đó, và Chief; `peers`: kênh peer có bật không. */
async function seats(peers: boolean) {
  const w = await world({}, { ...TOOLS, rosterFor: () => BUNDLED, modelChoices: CHOICES, peers });
  const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: "/tmp" });
  const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: "/tmp" });
  return { supervisedLead: w.orchestrator.toolsFor(w.lead.id), manager: w.orchestrator.toolsFor(manager.id), chief: w.orchestrator.toolsFor(chief.id) };
}

/**
 * Một Manager trong một repo Git, Lead nó giao việc, một Lead thường cùng repo với một agent còn giao tiếp được, và một Lead ngoài
 * mọi repo; `supervisedManager` là chính Manager đó sau khi có Chief phía trên.
 */
async function workSeats(candidates: number) {
  const s = await shop({ tuning: { rosterFor: () => BUNDLED, modelChoices: CHOICES, candidates } });
  const managed = await s.give();
  const plain = await s.w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: s.dir });
  const delegating = await s.w.delegate("generalist", "Middle", "[[sleep:5000]] wait", {}, plain);
  const tools = (session: { id: Parameters<typeof s.w.orchestrator.toolsFor>[0] }) => s.w.orchestrator.toolsFor(session.id);
  const seen = { manager: tools(s.manager), managedLead: tools(managed), plainLead: tools(plain), delegating: tools(delegating), outside: tools(s.w.lead) };
  await s.w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: s.dir });
  return { ...seen, supervisedManager: tools(s.manager) };
}

/** Mọi tên mà một agent có thể gõ theo lược đồ: tên tool, tên tham số, giá trị enum. */
function vocabulary(tools: ToolDefinition[]): Set<string> {
  const words = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== "object") return;
    const schema = node as { properties?: Record<string, unknown>; enum?: unknown[] };
    for (const name of Object.keys(schema.properties ?? {})) words.add(name);
    for (const value of schema.enum ?? []) if (typeof value === "string") words.add(value);
    Object.values(node).forEach(walk);
  };
  for (const tool of tools) {
    words.add(tool.name);
    walk(tool.inputSchema);
  }
  return words;
}

describe("the tool surface", () => {
  it("stays under its cap for each role, because every tool is described again on every turn of every agent", async () => {
    const tools = await surfaces();
    for (const role of ["lead", "delegating", "leaf"] as const) {
      const used = size(tools[role]);
      assert.ok(used <= CAPS[role], `${role}: ${used} of ${CAPS[role]}; shorten a description or drop a tool before adding one`);
    }
  });

  it("stays under its cap for a supervised Lead, a Manager and a Chief, and the peer channel adds a bounded amount only where it is switched on", async () => {
    const plain = await seats(false);
    const withPeers = await seats(true);
    for (const role of ["supervisedLead", "manager", "chief"] as const) {
      const used = size(plain[role]);
      assert.ok(used <= SEAT_CAPS[role], `${role}: ${used} of ${SEAT_CAPS[role]}; shorten a description or drop a tool before adding one`);
      // Chief không có peer: chỉ có một Chief.
      const added = size(withPeers[role]) - used;
      assert.ok(role === "chief" ? added === 0 : added > 0 && added <= SEAT_CAPS.peers, `${role}: the peer tools add ${added}, cap ${SEAT_CAPS.peers}`);
    }
  });

  it("stays under its cap for a Manager that gives work and for the Lead that carries it; a Chief above the Manager, a worktree of its own and several candidates each add a bounded amount to delegate_agent, and candidates are offered to a Lead only", async () => {
    const off = await workSeats(1);
    const on = await workSeats(3);
    for (const role of ["manager", "managedLead"] as const) {
      const used = size(off[role]);
      assert.ok(used <= WORK_CAPS[role], `${role}: ${used} of ${WORK_CAPS[role]}; shorten a description or drop a tool before adding one`);
    }
    const supervisor = size(off.supervisedManager) - size(off.manager);
    assert.ok(supervisor > 0 && supervisor <= WORK_CAPS.supervisor, `a Chief above adds ${supervisor} to the Manager, cap ${WORK_CAPS.supervisor}`);
    const isolation = delegateTool(off.plainLead) - delegateTool(off.outside);
    assert.ok(isolation > 0 && isolation <= WORK_CAPS.isolation, `isolation adds ${isolation} to delegate_agent, cap ${WORK_CAPS.isolation}`);
    const several = delegateTool(on.plainLead) - delegateTool(off.plainLead);
    assert.ok(several > 0 && several <= WORK_CAPS.candidates, `candidates add ${several} to delegate_agent, cap ${WORK_CAPS.candidates}`);
    assert.ok(size(on.managedLead) <= WORK_CAPS.managedLead + WORK_CAPS.candidates, `managedLead with candidates: ${size(on.managedLead)}`);
    // Agent tầng giữa không được mời mở nhóm ứng viên: bề mặt của nó trong repo Git vẫn dưới trần chung.
    assert.deepEqual(on.delegating, off.delegating);
    assert.ok(size(on.delegating) <= CAPS.delegating, `delegating in a Git repository: ${size(on.delegating)} of ${CAPS.delegating}`);
  });

  it("is unchanged for a Lead and its agents outside a Git repository, with the work of a Manager switched on and candidates allowed", async () => {
    const before = await surfaces();
    const w = await world({}, { ...TOOLS, rosterFor: () => BUNDLED, modelChoices: CHOICES, candidates: 3, trusted: () => true, work: { dir: project() } });
    const delegating = await w.delegate("generalist", "Middle", "[[sleep:5000]] wait");
    const leaf = await w.delegate("scout", "Leaf", "[[sleep:5000]] wait");
    assert.deepEqual({ lead: w.orchestrator.toolsFor(w.lead.id), delegating: w.orchestrator.toolsFor(delegating.id), leaf: w.orchestrator.toolsFor(leaf.id) }, before);
  });

  it("is what the playbooks are written against: every tool, parameter, result state and agent type they name exists", async () => {
    const tools = await surfaces();
    // Một playbook được nói tới tham số chỉ có khi người bật nó: bề mặt rộng nhất là của một Lead trong repo Git, với `delegate.candidates` bật.
    const widest = (await workSeats(3)).plainLead;
    const known = new Set([...vocabulary([...tools.lead, ...tools.delegating, ...widest]), ...BUNDLED.definitions.keys()]);
    for (const playbook of bundledPlaybooks()) {
      const text = readFileSync(path.join(playbook.dir, "SKILL.md"), "utf8");
      // Chỉ xét định danh trong dấu `…`: `resume_agent`, `writes`, `validator`. Đường dẫn ví dụ như `attempts/a` thì bỏ qua.
      const named = [...text.matchAll(/`([a-z][a-z0-9_-]*)`/g)].map((match) => match[1] as string);
      assert.ok(named.length > 0, `${playbook.name} names no tool`);
      assert.deepEqual(named.filter((word) => !known.has(word)), [], `${playbook.name} names things an agent does not have`);
    }
  });
});

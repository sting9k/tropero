import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ToolDefinition } from "@tropero/core";
import { BUNDLED_AGENTS_DIR, bundledPlaybooks, loadRoster } from "@tropero/definitions";
import { TOOLS, world } from "./world.ts";

/**
 * Trần bề mặt tool theo vai. Đơn vị: số ký tự JSON của tên, mô tả và lược đồ, chia 4.
 * Nâng một trần là một quyết định có ghi lý do trong ROADMAP, không phải sửa số cho ca này xanh.
 */
const CAPS = { lead: 2_800, delegating: 3_600, leaf: 1_200 };
/**
 * Ghế trong một tổ chức có tầng giám sát (G8). Lead có cấp trên mang thêm đúng một tool, `message_supervisor`; ghế giám sát chỉ có
 * tool đọc và tool thư. `peers`: khi người bật `peers.enabled`, Lead và Manager mang thêm `list_peers` và `message_peer`.
 */
const SEAT_CAPS = { supervisedLead: 3_050, manager: 1_250, chief: 1_000, peers: 350 };

const size = (tools: ToolDefinition[]) => Math.ceil(JSON.stringify(tools).length / 4);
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

  it("is what the playbooks are written against: every tool, parameter, result state and agent type they name exists", async () => {
    const tools = await surfaces();
    const known = new Set([...vocabulary([...tools.lead, ...tools.delegating]), ...BUNDLED.definitions.keys()]);
    for (const playbook of bundledPlaybooks()) {
      const text = readFileSync(path.join(playbook.dir, "SKILL.md"), "utf8");
      // Chỉ xét định danh trong dấu `…`: `resume_agent`, `writes`, `validator`. Đường dẫn ví dụ như `attempts/a` thì bỏ qua.
      const named = [...text.matchAll(/`([a-z][a-z0-9_-]*)`/g)].map((match) => match[1] as string);
      assert.ok(named.length > 0, `${playbook.name} names no tool`);
      assert.deepEqual(named.filter((word) => !known.has(word)), [], `${playbook.name} names things an agent does not have`);
    }
  });
});

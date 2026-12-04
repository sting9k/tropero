import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ToolDefinition } from "@tropero/core";
import { BUNDLED_AGENTS_DIR, bundledPlaybooks, loadRoster } from "@tropero/definitions";
import { TOOLS, project, shop, world } from "./world.ts";

/**
 * Tool surface caps per role. Unit: JSON characters of names, descriptions and schemas, divided by 4. Raising a cap is a decision
 * with its reason recorded in DECISIONS.md, not an edit to turn this case green.
 */
const CAPS = { lead: 2_800, delegating: 3_600, leaf: 1_200 };
/**
 * A Lead with a supervisor carries exactly one more tool, `message_supervisor`; supervising seats only have read and mail tools.
 * `peers`: with `peers.enabled`, Leads and Managers also carry `list_peers` and `message_peer`.
 */
const SEAT_CAPS = { supervisedLead: 3_050, manager: 1_420, chief: 1_960, peers: 350 };

/**
 * Measured in a Git repo. `supervisor`: what a Manager adds with a Chief above it (`message_supervisor`). `isolation` and
 * `candidates`: how much longer `delegate_agent` gets for a session in a Git repo, and for a Lead when the user allows several
 * candidates (D79, D93).
 */
const WORK_CAPS = { manager: 2_420, managedLead: 3_600, supervisor: 270, isolation: 150, candidates: 140 };

const size = (tools: ToolDefinition[]) => Math.ceil(JSON.stringify(tools).length / 4);
const delegateTool = (tools: ToolDefinition[]) => size(tools.filter((tool) => tool.name === "delegate_agent"));
const BUNDLED = loadRoster({ bundled: BUNDLED_AGENTS_DIR });

/** Each name adds text to every turn's schema, so the caps are measured with them present (D52). */
const CHOICES = ["claude/claude-opus-5-5", "pi/zai/glm-5.3-flash"];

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

async function seats(peers: boolean) {
  const w = await world({}, { ...TOOLS, rosterFor: () => BUNDLED, modelChoices: CHOICES, peers });
  const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: "/tmp" });
  const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: "/tmp" });
  return { supervisedLead: w.orchestrator.toolsFor(w.lead.id), manager: w.orchestrator.toolsFor(manager.id), chief: w.orchestrator.toolsFor(chief.id) };
}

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
    // A middle-tier agent is not offered candidate groups: its surface in a Git repo stays under the shared cap.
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
    // A playbook may mention a parameter that only exists when the user turns it on: the widest surface is a Lead in a Git repo with
    // `delegate.candidates` on.
    const widest = (await workSeats(3)).plainLead;
    const known = new Set([...vocabulary([...tools.lead, ...tools.delegating, ...widest]), ...BUNDLED.definitions.keys()]);
    for (const playbook of bundledPlaybooks()) {
      const text = readFileSync(path.join(playbook.dir, "SKILL.md"), "utf8");
      // Only identifiers in backticks count: `resume_agent`, `writes`, `validator`. Example paths like `attempts/a` are skipped.
      const named = [...text.matchAll(/`([a-z][a-z0-9_-]*)`/g)].map((match) => match[1] as string);
      assert.ok(named.length > 0, `${playbook.name} names no tool`);
      assert.deepEqual(named.filter((word) => !known.has(word)), [], `${playbook.name} names things an agent does not have`);
    }
  });
});

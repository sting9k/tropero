import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { AGENT_CAPABILITIES, type AgentCapability } from "@tropero/host";
import { definitionError, parseDefinition } from "./parse.ts";
import { LAYERS, type AgentDefinition, type DefinitionLayer, type ListPatch, type RawDefinition } from "./schema.ts";

/** Thư mục của từng lớp. Bỏ trống hoặc `null`: lớp đó không được nạp. */
export type RosterDirs = Partial<Record<DefinitionLayer, string | null>>;

export interface Roster {
  definitions: Map<string, AgentDefinition>;
  /** Các lớp đã nạp, kèm số file. */
  layers: Array<{ layer: DefinitionLayer; dir: string; files: number }>;
}

/** `applyList(["a","b"], { base: null, add: ["c"], remove: ["a"] })` → `["b","c"]`. */
function applyList(inherited: string[], patch: ListPatch): string[] {
  const result = [...(patch.base ?? inherited)];
  for (const item of patch.add) if (!result.includes(item)) result.push(item);
  return result.filter((item) => !patch.remove.includes(item));
}

function readLayer(layer: DefinitionLayer, dir: string): RawDefinition[] {
  if (!existsSync(dir)) return [];
  const seen = new Map<string, string>();
  return readdirSync(dir)
    .filter((entry) => entry.endsWith(".md"))
    .sort()
    .map((entry) => {
      const file = path.join(dir, entry);
      const raw = parseDefinition(readFileSync(file, "utf8"), file, layer);
      const earlier = seen.get(raw.name);
      if (earlier) throw definitionError(file, raw.lines.name ?? 2, `duplicate definition "${raw.name}"; already defined in ${earlier}`);
      seen.set(raw.name, file);
      return raw;
    });
}

function overlay(lower: AgentDefinition | null, raw: RawDefinition): AgentDefinition {
  if (!lower && raw.bodyMode) {
    throw definitionError(raw.file, raw.lines.bodyMode ?? 2, '"bodyMode" is only valid when overriding a definition from a lower layer');
  }
  // Chỉ có phần sửa đổi mà lớp dưới không giới hạn: lấy đủ mọi nhóm làm gốc. Ví dụ `[-edit]` → mọi nhóm trừ `edit`.
  const capabilities = raw.capabilities
    ? (applyList(lower?.capabilities ?? (raw.capabilities.base ? [] : [...AGENT_CAPABILITIES]), raw.capabilities) as AgentCapability[])
    : (lower?.capabilities ?? null);
  let body = lower?.body ?? "";
  if (raw.body !== "") body = raw.bodyMode === "append" && body !== "" ? `${body}\n\n${raw.body}` : raw.body;
  return {
    name: raw.name,
    description: raw.description ?? lower?.description ?? null,
    enabled: raw.enabled ?? lower?.enabled ?? true,
    provider: raw.provider ?? lower?.provider ?? null,
    model: raw.model ?? lower?.model ?? null,
    thinking: raw.thinking ?? lower?.thinking ?? null,
    systemPromptMode: raw.systemPromptMode ?? lower?.systemPromptMode ?? "append",
    capabilities,
    agents: raw.agents ? applyList(lower?.agents ?? [], raw.agents) : (lower?.agents ?? []),
    body,
    sources: [...(lower?.sources ?? []), { layer: raw.layer, file: raw.file }],
  };
}

/**
 * Nạp và gộp các lớp định nghĩa. Một file hỏng làm cả lần nạp thất bại; không
 * có danh sách dở dang.
 */
export function loadRoster(dirs: RosterDirs): Roster {
  const definitions = new Map<string, AgentDefinition>();
  const layers: Roster["layers"] = [];
  const lastSource = new Map<string, RawDefinition>();

  for (const layer of LAYERS) {
    const dir = dirs[layer];
    if (!dir) continue;
    const raws = readLayer(layer, dir);
    layers.push({ layer, dir, files: raws.length });
    for (const raw of raws) {
      definitions.set(raw.name, overlay(definitions.get(raw.name) ?? null, raw));
      if (raw.agents) lastSource.set(raw.name, raw);
    }
  }

  for (const definition of definitions.values()) {
    for (const target of definition.agents) {
      if (definitions.has(target) && target !== definition.name) continue;
      const source = lastSource.get(definition.name);
      const problem = target === definition.name ? `"${definition.name}" cannot list itself in "agents"` : `"agents" refers to unknown definition "${target}"`;
      throw definitionError(source?.file ?? definition.sources.at(-1)?.file ?? "", source?.lines.agents ?? 2, problem);
    }
  }
  return { definitions, layers };
}

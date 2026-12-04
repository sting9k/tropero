import type { AgentCapability } from "@tropero/host";

/** Order of precedence: `bundled < global < project < private`. */
export const LAYERS = ["bundled", "global", "project", "private"] as const;
export type DefinitionLayer = (typeof LAYERS)[number];

/** `[read, +web, -edit]` → `{ base: ["read"], add: ["web"], remove: ["edit"] }`. `base: null`: the list only modifies the inherited one. */
export interface ListPatch {
  base: string[] | null;
  add: string[];
  remove: string[];
}

export interface RawDefinition {
  name: string;
  file: string;
  layer: DefinitionLayer;
  enabled?: boolean;
  description?: string;
  provider?: string;
  model?: string;
  thinking?: string;
  systemPromptMode?: "append" | "replace";
  bodyMode?: "append" | "replace";
  capabilities?: ListPatch;
  agents?: ListPatch;
  body: string;
  lines: Record<string, number>;
}

export interface AgentDefinition {
  name: string;
  description: string | null;
  enabled: boolean;
  provider: string | null;
  model: string | null;
  thinking: string | null;
  systemPromptMode: "append" | "replace";
  capabilities: AgentCapability[] | null;
  agents: string[];
  body: string;
  sources: Array<{ layer: DefinitionLayer; file: string }>;
}

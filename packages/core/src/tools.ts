import type { SessionId } from "./ids.ts";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** `isError`: the agent reads `text`, corrects itself and calls again. */
export interface ToolResult {
  text: string;
  isError?: boolean;
}

/** Each session sees only the tools it may use. */
export interface ToolSurface {
  toolsFor(caller: SessionId): ToolDefinition[];
  call(caller: SessionId, name: string, args: unknown): Promise<ToolResult>;
}

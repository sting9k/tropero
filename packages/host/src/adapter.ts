import { isTroperoError, type HostSessionId } from "@tropero/core";

export type HostSessionStatus = "initializing" | "idle" | "running" | "error" | "closed";

export interface HostSession {
  id: HostSessionId;
  provider: string;
  cwd: string;
  status: HostSessionStatus;
  parentId: HostSessionId | null;
  workspaceId: string | null;
  title: string | null;
  labels: Record<string, string>;
  archived: boolean;
  lastError: string | null;
  usage: TurnUsage | null;
}

export const AGENT_CAPABILITIES = ["read", "search", "edit", "shell", "web", "skills"] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

export type McpServerSpec =
  | { type: "http"; url: string; headers?: Record<string, string> }
  | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> };

/**
 * A host that cannot honour `unattended`, `capabilities`, `preapprovedTools` or `providerSettings` refuses to create the session.
 * A child runs in its own `cwd` even when its parent runs elsewhere (D78). `workspaceId` (D99) never comes with `parentId`; a
 * workspace that is gone or archived is refused with `target_not_found`.
 */
export interface SessionSpec {
  provider: string;
  cwd: string;
  parentId?: HostSessionId;
  title?: string;
  labels?: Record<string, string>;
  systemPrompt?: string;
  mcpServers?: Record<string, McpServerSpec>;
  preapprovedTools?: Array<{ server: string; tool: string }>;
  modeId?: string;
  unattended?: boolean;
  thinking?: string;
  capabilities?: AgentCapability[];
  /** The host stores these as plain text: no secret goes here, except the session's own MCP token (D109), which the host already stores that way. */
  env?: Record<string, string>;
  providerSettings?: Record<string, unknown>;
  prompt?: string;
  workspaceId?: string;
}

export interface HostProject {
  id: string;
  name: string;
  root: string;
  kind: string;
}

export interface HostWorkspace {
  id: string;
  title: string;
  directory: string;
  kind: string;
  project: HostProject;
}

/** Another host that this host has registered and can call: one hop, one direction (the other side cannot call back). */
export interface HostPeer {
  serverId: string;
  label: string;
  online: boolean;
}

export interface HostDirectory {
  self: { serverId: string };
  hosts: HostPeer[];
}

/** Notes: a map from key to JSON value that the host keeps and never reads. */
export interface WorkspaceNotes {
  id: string;
  directory: string;
  notes: Record<string, unknown>;
}

/**
 * How a message is delivered while the session runs a turn (to an idle session all three open a new turn):
 * - `queue`: wait for the current turn to end.
 * - `steer`: insert into the current turn.
 * - `interrupt`: cancel the current turn and open a new one.
 */
export type DeliveryBehavior = "queue" | "steer" | "interrupt";

export interface Delivery {
  /**
   * The same `messageId` is not delivered twice. After a host restart an old id is
   * silently ignored, so every resend must use a new id (for example `msg_1.1`, `msg_1.2`).
   */
  messageId: string;
  text: string;
  behavior: DeliveryBehavior;
}

/** `"unknown"`: the wait ran out before the host confirmed. Not a failure. */
export interface DeliveryAck {
  accepted: true | "unknown";
}

export type TurnOutcome =
  | { kind: "completed" }
  | { kind: "failed"; error: string }
  | { kind: "canceled" };

export interface TurnUsage {
  /** Without cache reads, which are `cachedInputTokens`. */
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  totalCostUsd?: number;
  contextWindowUsedTokens?: number;
  contextWindowMaxTokens?: number;
}

export type HostEvent =
  | { type: "connection"; state: "connected" | "disconnected" }
  | { type: "session"; session: HostSession }
  | {
      type: "turn_ended";
      sessionId: HostSessionId;
      outcome: TurnOutcome;
      turnId: string | null;
      usage: TurnUsage | null;
    };

export interface TranscriptEntry {
  role: "user" | "assistant" | "tool";
  text: string;
  /** Kept in the host's memory only: after a host restart every old entry has `null`, and so has a message that never reached the agent. See `wasProcessed`. */
  turnId: string | null;
  viaAgent?: boolean;
}

export interface TurnWait {
  /** `timeout`: the wait ran out; the turn may still be running. */
  status: "idle" | "error" | "permission" | "timeout";
  lastMessage: string | null;
}

export interface ProviderCapabilities {
  mcpServers: boolean;
  preapproveMcpTools: boolean;
  permissionRequests: boolean;
  restrictCapabilities: boolean;
  replaceSystemPrompt: boolean;
  unattended: boolean;
  /** `turn`: each `turn_ended` carries that turn's tokens (Claude). `session`: only `HostSession.usage`, a running total that arrives after the turn (Pi). `none`: not measured. */
  usage: "turn" | "session" | "none";
}

export interface HostModel {
  id: string;
  aliases: string[];
  thinking: string[];
}

export interface HostInfo {
  host: string;
  version: string | null;
}

/** The only boundary between tropero and the place agents run. Its behaviour is pinned by `defineHostContract`. */
export interface HostAdapter {
  connect(): Promise<void>;
  close(): Promise<void>;
  info(): HostInfo;
  isConnected(): boolean;
  diagnostics?(): Record<string, number>;

  /** Events are only an early signal: the host does not replay an event that was missed. */
  subscribe(listener: (event: HostEvent) => void): () => void;

  capabilities(provider: string): ProviderCapabilities;
  listModels(provider: string): Promise<HostModel[]>;

  createSession(spec: SessionSpec): Promise<HostSession>;
  /** `null`: the host states that the session does not exist. When it cannot tell, it throws `host_unavailable`. */
  getSession(id: HostSessionId): Promise<HostSession | null>;
  /** Sessions not stopped for good, including ones an agent started in the background by itself. */
  listSessions(): Promise<HostSession[]>;

  /** Every project the host knows. The host does not scan the disk: a directory nobody opened is not here. */
  listProjects(): Promise<HostProject[]>;
  listWorkspaces(): Promise<HostWorkspace[]>;
  renameWorkspace(id: string, title: string): Promise<void>;

  directory(): Promise<HostDirectory>;
  /**
   * Opens a workspace with no session in a directory of this host, named `title`. If a workspace is already there (even archived),
   * that one is returned with its notes intact: calling again any number of times is safe.
   */
  openWorkspace(directory: string, title: string): Promise<WorkspaceNotes>;
  /**
   * The three operations below run on this host or, with `server`, on the registered host with that `serverId`. `server` not
   * registered: `target_not_found`. It cannot be reached: `host_unavailable`, and for a write it is unknown whether it was applied.
   *
   * Reads a workspace. `null`: the host states it does not exist, or it is archived.
   */
  readWorkspace(id: string, server?: string): Promise<WorkspaceNotes | null>;
  findWorkspaces(key: string, server?: string): Promise<WorkspaceNotes[]>;
  /**
   * Patches the notes of a workspace: each key in `patch` has its whole value replaced, `null` deletes the key, keys not named stay.
   * Two sides patching two different keys at the same moment lose nothing. One call is applied whole or not at all.
   */
  patchWorkspace(id: string, patch: Record<string, unknown>, server?: string): Promise<void>;

  deliver(id: HostSessionId, delivery: Delivery, options?: { timeoutMs?: number }): Promise<DeliveryAck>;
  waitForTurn(id: HostSessionId, timeoutMs: number): Promise<TurnWait>;
  /** Cancels the running turn and keeps the session. */
  cancelTurn(id: HostSessionId): Promise<void>;
  /**
   * Stops for good: cancels the turn, reclaims the process, removes it from the list. Children (`parentId`) still attached to it and
   * running in the same directory are stopped too. A child in another directory may not be (Paseo 0.18.2 leaves it alive): whoever needs it stopped stops it.
   */
  terminate(id: HostSessionId): Promise<void>;
  /** Cuts a session from its parent on the host: when the parent is stopped, this session is not. A session without a parent is unchanged. */
  detach(id: HostSessionId): Promise<void>;

  /** The latest entries, oldest first. */
  readTranscript(id: HostSessionId, options?: { limit?: number }): Promise<TranscriptEntry[]>;
  readLastTurn(id: HostSessionId): Promise<TranscriptEntry[]>;
  /**
   * A cheap mark that tells whether the session took another step since last asked: a changed value means yes. Marks cannot be ordered.
   * `null`: the session has taken no step yet.
   */
  progressMark(id: HostSessionId): Promise<string | null>;
}

export function assistantText(entries: TranscriptEntry[]): string {
  return entries.filter((entry) => entry.role === "assistant").map((entry) => entry.text).join("");
}

/**
 * The final answer of a turn: the assistant text after the last tool call.
 * For example `[user, assistant "Let me look", tool, assistant "Done: …"]` → `"Done: …"`.
 */
export function finalMessage(entries: TranscriptEntry[]): string {
  let start = entries.length;
  while (start > 0 && entries[start - 1]?.role === "assistant") start--;
  return entries.slice(start).map((entry) => entry.text).join("").trim();
}

export const NEVER_SENT = { reachedHost: false } as const;

/** Whether this error certainly happened before the call left the process. Then a retry cannot take effect twice. */
export function neverSent(error: unknown): boolean {
  return isTroperoError(error) && error.category === "host_unavailable" && (error.details as { reachedHost?: unknown } | null)?.reachedHost === false;
}

/**
 * Whether the user entry at `index` really entered a turn: it has a `turnId`, or agent output follows it directly.
 * For example after a host restart: `[user(null), assistant(null)]` → processed; `[user(null)]` or `[user(null), user]` → not.
 */
export function wasProcessed(entries: TranscriptEntry[], index: number): boolean {
  const entry = entries[index];
  if (!entry || entry.role !== "user") return false;
  const next = entries[index + 1];
  return entry.turnId !== null || (next !== undefined && next.role !== "user");
}

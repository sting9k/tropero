import { existsSync } from "node:fs";
import path from "node:path";
import { TroperoError, asHostSessionId, sleep, type HostSessionId } from "@tropero/core";
import type {
  Delivery,
  DeliveryAck,
  HostAdapter,
  HostDirectory,
  HostEvent,
  HostInfo,
  HostModel,
  HostProject,
  HostSession,
  HostWorkspace,
  ProviderCapabilities,
  SessionSpec,
  TranscriptEntry,
  TurnWait,
  WorkspaceNotes,
} from "./adapter.ts";
import { NEVER_SENT } from "./adapter.ts";

export interface FakeHostOptions {
  capabilities?: Partial<ProviderCapabilities>;
  queueSurvivesRestart?: boolean;
  restartReportsFailure?: boolean;
  eventsOmitTurnId?: boolean;
  models?: Record<string, HostModel[]>;
  serverId?: string;
}

/** Where a call to a registered host fails: before the write is applied; after it is applied, with the answer lost; on a read. */
export type RouteFault = "before_write" | "after_write" | "read";

interface FakeWorkspace {
  title: string;
  directory: string;
  archived: boolean;
  notes: Record<string, unknown>;
}

interface FakeTurn {
  id: string;
  tokens: number;
  timer: NodeJS.Timeout;
  replies: string[];
  appended: string[];
  failure: string | null;
  usesTool: boolean;
}

interface FakeSessionState {
  session: HostSession;
  queue: Delivery[];
  turn: FakeTurn | null;
  transcript: TranscriptEntry[];
  seen: Set<string>;
}

function parsePrompt(text: string): { sleepMs: number; reply: string; failure: string | null; usesTool: boolean; tokens: number } {
  const sleepMs = Number(/\[\[sleep:(\d+)\]\]/.exec(text)?.[1] ?? 20);
  const tokens = Number(/\[\[tokens:(\d+)\]\]/.exec(text)?.[1] ?? 0);
  const reply = /reply with exactly (?:the (?:single )?word )?([A-Za-z0-9_-]+)/i.exec(text)?.[1] ?? "OK";
  const failure = /\[\[fail:([^\]]+)\]\]/.exec(text)?.[1] ?? null;
  return { sleepMs, reply, failure, usesTool: text.includes("[[tool]]"), tokens };
}

function parseSteer(text: string): string | null {
  return /append the word ([A-Za-z0-9_-]+)/i.exec(text)?.[1] ?? null;
}

/**
 * An in-memory fake host. The fake "agent" understands these directives in a prompt:
 * - `Reply with exactly PONG` → answers `PONG` (default `OK`).
 * - `[[sleep:300]]` → the turn lasts 300 ms (default 20).
 * - `[[fail:rate limited]]` → the turn fails with that error and the session goes to `error`.
 * - `[[tool]]` → a lead-in sentence and one tool call come before the answer.
 * - `[[tokens:5000]]` → that turn uses 5 000 input tokens (default 0).
 * - a steer message `append the word X` → adds ` X` to the end of the answer.
 */
export class FakeHost implements HostAdapter {
  private connected = false;
  private counter = 0;
  private readonly options: FakeHostOptions;
  private readonly listeners = new Set<(event: HostEvent) => void>();
  private readonly sessions = new Map<string, FakeSessionState>();
  private readonly specs = new Map<string, SessionSpec>();
  private readonly workspaces = new Map<string, FakeWorkspace>();
  private readonly links = new Map<string, { host: FakeHost; label: string; cut: boolean; faults: RouteFault[] }>();
  private renameFailure: string | null = null;
  private readonly stuck = new Map<string, string>();

  constructor(options: FakeHostOptions = {}) {
    this.options = options;
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.emit({ type: "connection", state: "connected" });
  }

  async close(): Promise<void> {
    for (const state of this.sessions.values()) if (state.turn) clearTimeout(state.turn.timer);
    this.connected = false;
    this.listeners.clear();
  }

  info(): HostInfo {
    return { host: "fake", version: "0.0.0" };
  }

  isConnected(): boolean {
    return this.connected;
  }

  subscribe(listener: (event: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listModels(provider: string): Promise<HostModel[]> {
    this.requireConnected("host.listModels");
    const models = this.options.models ?? { fake: [{ id: "model", aliases: [], thinking: [] }] };
    return (models[provider] ?? []).map((model) => ({ ...model }));
  }

  capabilities(_provider: string): ProviderCapabilities {
    return {
      mcpServers: true,
      preapproveMcpTools: true,
      permissionRequests: false,
      restrictCapabilities: true,
      replaceSystemPrompt: false,
      unattended: true,
      usage: "turn",
      ...this.options.capabilities,
    };
  }

  async createSession(spec: SessionSpec): Promise<HostSession> {
    this.requireConnected("host.createSession");
    if (spec.preapprovedTools?.length && !this.capabilities(spec.provider).preapproveMcpTools) {
      throw new TroperoError({
        category: "host_unsupported",
        operation: "host.createSession",
        message: `Provider ${spec.provider} cannot preapprove MCP tools.`,
        nextAction: "Remove preapprovedTools for this provider.",
      });
    }
    if (spec.capabilities && !this.capabilities(spec.provider).restrictCapabilities) {
      throw new TroperoError({
        category: "host_unsupported",
        operation: "host.createSession",
        message: `Provider ${spec.provider} cannot restrict tools on this host.`,
      });
    }
    if (spec.unattended && !this.capabilities(spec.provider).unattended) {
      throw new TroperoError({
        category: "host_unsupported",
        operation: "host.createSession",
        message: `Provider ${spec.provider} has no known unattended mode on this host.`,
      });
    }
    if (spec.workspaceId !== undefined && spec.parentId) {
      throw new TroperoError({ category: "invalid_request", operation: "host.createSession", message: "A session is created in a given workspace or under a parent, not both." });
    }
    if (spec.workspaceId !== undefined && this.workspaces.get(spec.workspaceId)?.archived !== false) {
      throw new TroperoError({ category: "target_not_found", operation: "host.createSession", message: `Workspace ${spec.workspaceId} has no available directory` });
    }
    const parent = spec.parentId ? this.state(spec.parentId, "host.createSession") : null;
    const id = asHostSessionId(`fake_${++this.counter}`);
    // As Paseo: each root session gets a new workspace named after the first words of the prompt; a child in its parent's directory shares the parent's workspace.
    const workspaceId = spec.workspaceId ?? (parent && parent.session.cwd === spec.cwd ? parent.session.workspaceId : `ws_auto_${this.counter}`);
    if (workspaceId !== null && !this.workspaces.has(workspaceId)) {
      this.workspaces.set(workspaceId, { title: (spec.prompt ?? "").slice(0, 60) || path.basename(spec.cwd), directory: spec.cwd, archived: false, notes: {} });
    }
    const session: HostSession = {
      id,
      provider: spec.provider,
      cwd: spec.cwd,
      status: "idle",
      parentId: spec.parentId ?? null,
      workspaceId,
      title: spec.title ?? null,
      labels: { ...(spec.labels ?? {}) },
      archived: false,
      lastError: null,
      usage: null,
    };
    const state: FakeSessionState = { session, queue: [], turn: null, transcript: [], seen: new Set() };
    this.sessions.set(id, state);
    this.specs.set(id, structuredClone(spec));
    this.emit({ type: "session", session: { ...session } });
    if (spec.prompt !== undefined) this.startTurn(state, [spec.prompt]);
    return { ...state.session };
  }

  async getSession(id: HostSessionId): Promise<HostSession | null> {
    this.requireConnected("host.getSession");
    const state = this.sessions.get(id);
    return state ? { ...state.session } : null;
  }

  async listSessions(): Promise<HostSession[]> {
    this.requireConnected("host.listSessions");
    return [...this.sessions.values()].filter((s) => !s.session.archived).map((s) => ({ ...s.session }));
  }

  /** As Paseo: every directory that ever had a workspace is a project, even when that workspace is archived. */
  private projectAt(directory: string): HostProject {
    return { id: `project:${directory}`, name: path.basename(directory), root: directory, kind: existsSync(path.join(directory, ".git")) ? "git" : "non_git" };
  }

  async listProjects(): Promise<HostProject[]> {
    this.requireConnected("host.listProjects");
    return [...new Set([...this.workspaces.values()].map((workspace) => workspace.directory))].map((directory) => this.projectAt(directory));
  }

  async listWorkspaces(): Promise<HostWorkspace[]> {
    this.requireConnected("host.listWorkspaces");
    return [...this.workspaces]
      .filter(([, workspace]) => !workspace.archived)
      .map(([id, { title, directory }]) => ({ id, title, directory, kind: "directory", project: this.projectAt(directory) }));
  }

  async renameWorkspace(id: string, title: string): Promise<void> {
    this.requireConnected("host.renameWorkspace");
    if (this.renameFailure !== null) throw new TroperoError({ category: "host_unavailable", operation: "host.renameWorkspace", message: this.renameFailure });
    const workspace = this.workspaces.get(id);
    if (!workspace) throw new TroperoError({ category: "target_not_found", operation: "host.renameWorkspace", message: "Workspace not found" });
    workspace.title = title;
  }

  get serverId(): string {
    return this.options.serverId ?? "srv_fake";
  }

  async directory(): Promise<HostDirectory> {
    this.requireConnected("host.directory");
    return { self: { serverId: this.serverId }, hosts: [...this.links].map(([serverId, link]) => ({ serverId, label: link.label, online: !link.cut && link.host.connected })) };
  }

  async openWorkspace(directory: string, title: string): Promise<WorkspaceNotes> {
    this.requireConnected("host.openWorkspace");
    // As Paseo: with several workspaces in one directory the oldest is returned; an archived one is reopened with its notes intact.
    let id = [...this.workspaces].find(([, workspace]) => workspace.directory === directory)?.[0];
    if (id === undefined) {
      id = `ws_open_${++this.counter}`;
      this.workspaces.set(id, { title, directory, archived: false, notes: {} });
    }
    const workspace = this.workspaces.get(id) as FakeWorkspace;
    workspace.archived = false;
    workspace.title = title;
    return { id, directory, notes: structuredClone(workspace.notes) };
  }

  private async across<T>(operation: string, server: string | undefined, kind: "read" | "write", run: (host: FakeHost) => T): Promise<T> {
    this.requireConnected(operation);
    if (server === undefined) return run(this);
    const link = this.links.get(server);
    if (!link) throw new TroperoError({ category: "target_not_found", operation, message: `Unknown host ${server}` });
    const lost = () => new TroperoError({ category: "host_unavailable", operation, message: `The connection to host ${server} was lost.` });
    if (link.cut || !link.host.connected) throw lost();
    const at = link.faults.findIndex((fault) => (kind === "read" ? fault === "read" : fault !== "read"));
    const fault = at < 0 ? null : link.faults.splice(at, 1)[0];
    if (fault === "read" || fault === "before_write") throw lost();
    const value = run(link.host);
    if (fault === "after_write") throw lost();
    return value;
  }

  async readWorkspace(id: string, server?: string): Promise<WorkspaceNotes | null> {
    return this.across("host.readWorkspace", server, "read", (host) => {
      const workspace = host.workspaces.get(id);
      return workspace && !workspace.archived ? { id, directory: workspace.directory, notes: structuredClone(workspace.notes) } : null;
    });
  }

  async findWorkspaces(key: string, server?: string): Promise<WorkspaceNotes[]> {
    return this.across("host.findWorkspaces", server, "read", (host) =>
      [...host.workspaces].filter(([, workspace]) => !workspace.archived && key in workspace.notes).map(([id, workspace]) => ({ id, directory: workspace.directory, notes: structuredClone(workspace.notes) })),
    );
  }

  async patchWorkspace(id: string, patch: Record<string, unknown>, server?: string): Promise<void> {
    await this.across("host.patchWorkspace", server, "write", (host) => {
      // As Paseo: an archived workspace still takes notes.
      const workspace = host.workspaces.get(id);
      if (!workspace) throw new TroperoError({ category: "target_not_found", operation: "host.patchWorkspace", message: "Workspace not found" });
      for (const [key, value] of Object.entries(structuredClone(patch))) {
        if (value === null) delete workspace.notes[key];
        else workspace.notes[key] = value;
      }
    });
  }

  async deliver(id: HostSessionId, delivery: Delivery): Promise<DeliveryAck> {
    this.requireConnected("host.deliver");
    const state = this.state(id, "host.deliver");
    if (state.seen.has(delivery.messageId)) return { accepted: true };
    if (state.session.archived) {
      // As Paseo (measured): a message sent to a session stopped for good reopens it with its history intact; the old `turnId`s are gone.
      for (const entry of state.transcript) entry.turnId = null;
      state.session = { ...state.session, archived: false, status: "idle" };
      this.emit({ type: "session", session: { ...state.session } });
    }
    state.seen.add(delivery.messageId);
    if (state.session.status === "closed") this.setStatus(state, "idle");
    if (!state.turn) {
      this.startTurn(state, [...state.queue.splice(0).map((queued) => queued.text), delivery.text]);
      return { accepted: true };
    }
    switch (delivery.behavior) {
      case "queue":
        state.queue.push(delivery);
        break;
      case "steer": {
        state.transcript.push({ role: "user", text: delivery.text, turnId: state.turn.id });
        const word = parseSteer(delivery.text);
        if (word) state.turn.appended.push(word);
        break;
      }
      case "interrupt":
        this.abortTurn(state, true);
        this.startTurn(state, [...state.queue.splice(0).map((queued) => queued.text), delivery.text]);
        break;
    }
    return { accepted: true };
  }

  async waitForTurn(id: HostSessionId, timeoutMs: number): Promise<TurnWait> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const state = this.state(id, "host.waitForTurn");
      const lastMessage = state.transcript.findLast((entry) => entry.role === "assistant")?.text ?? null;
      if (!state.turn) return { status: state.session.status === "error" ? "error" : "idle", lastMessage };
      if (Date.now() >= deadline) return { status: "timeout", lastMessage };
      await sleep(5);
    }
  }

  async cancelTurn(id: HostSessionId): Promise<void> {
    this.requireConnected("host.cancelTurn");
    const state = this.state(id, "host.cancelTurn");
    if (!state.turn) return;
    this.abortTurn(state, true);
    this.setStatus(state, "idle");
  }

  async terminate(id: HostSessionId): Promise<void> {
    this.requireConnected("host.terminate");
    const state = this.state(id, "host.terminate");
    const refusal = this.stuck.get(id);
    if (refusal) throw new TroperoError({ category: "internal_failure", operation: "host.terminate", message: refusal, ids: { hostSessionId: id } });
    this.archive(state);
  }

  async detach(id: HostSessionId): Promise<void> {
    this.requireConnected("host.detach");
    const state = this.state(id, "host.detach");
    if (state.session.parentId === null) return;
    state.session = { ...state.session, parentId: null };
    this.emit({ type: "session", session: { ...state.session } });
  }

  /** As Paseo (measured): stopping a session for good also stops for good every child still attached to it. */
  private archive(state: FakeSessionState): void {
    if (state.turn) this.abortTurn(state, true);
    state.queue = [];
    state.session = { ...state.session, status: "closed", archived: true };
    this.emit({ type: "session", session: { ...state.session } });
    for (const child of this.sessions.values()) {
      if (child.session.parentId === state.session.id && !child.session.archived) this.archive(child);
    }
  }

  async readTranscript(id: HostSessionId, options: { limit?: number } = {}): Promise<TranscriptEntry[]> {
    this.requireConnected("host.readTranscript");
    return this.state(id, "host.readTranscript").transcript.slice(-(options.limit ?? 200)).map((entry) => ({ ...entry }));
  }

  async progressMark(id: HostSessionId): Promise<string | null> {
    this.requireConnected("host.progressMark");
    const steps = this.state(id, "host.progressMark").transcript.length;
    return steps === 0 ? null : String(steps);
  }

  async readLastTurn(id: HostSessionId): Promise<TranscriptEntry[]> {
    this.requireConnected("host.readLastTurn");
    const transcript = this.state(id, "host.readLastTurn").transcript;
    const turnId = transcript.at(-1)?.turnId ?? null;
    if (turnId !== null) return transcript.filter((entry) => entry.turnId === turnId).map((entry) => ({ ...entry }));
    // After a restart no `turnId` is left: start from the last run of user entries.
    let start = transcript.findLastIndex((entry) => entry.role === "user");
    while (start > 0 && transcript[start - 1]?.role === "user") start--;
    return transcript.slice(Math.max(start, 0)).map((entry) => ({ ...entry }));
  }


  /** Simulates a host restart, following the behaviour measured on Paseo 0.18.2. */
  async simulateRestart(downMs = 30): Promise<void> {
    // The shutdown events arrive before the connection drops.
    for (const state of this.sessions.values()) {
      if (state.turn) {
        clearTimeout(state.turn.timer);
        state.turn = null;
        if (this.options.restartReportsFailure) {
          this.emit({ type: "turn_ended", sessionId: state.session.id, outcome: { kind: "failed", error: "agent process exited" }, turnId: null, usage: null });
        }
      }
      // `turnId` lives only in the host's memory: after a restart every old entry has lost it.
      for (const entry of state.transcript) entry.turnId = null;
      // Queued messages are never processed. `seen` is kept: a resend with the same id will be ignored.
      const orphans = state.queue.splice(0);
      if (this.options.queueSurvivesRestart) {
        for (const orphan of orphans) state.transcript.push({ role: "user", text: orphan.text, turnId: null });
      }
      if (!state.session.archived) this.setStatus(state, "closed");
    }
    this.connected = false;
    this.emit({ type: "connection", state: "disconnected" });
    await sleep(downMs);
    this.connected = true;
    this.emit({ type: "connection", state: "connected" });
    for (const state of this.sessions.values()) {
      if (!state.session.archived) this.emit({ type: "session", session: { ...state.session } });
    }
  }

  simulateDisconnect(): void {
    this.connected = false;
    this.emit({ type: "connection", state: "disconnected" });
  }

  simulateReconnect(): void {
    this.connected = true;
    this.emit({ type: "connection", state: "connected" });
  }

  failTerminate(id: HostSessionId, reason: string | null): void {
    if (reason === null) this.stuck.delete(id);
    else this.stuck.set(id, reason);
  }

  /** A person archives a workspace in the host's app: it leaves the list, and no session can be created in it any more. */
  archiveWorkspace(id: string): void {
    const workspace = this.workspaces.get(id);
    if (workspace) workspace.archived = true;
  }

  /** A person registers `other` on this host: from here it can be called, and it cannot call back. */
  link(other: FakeHost, label: string): void {
    this.links.set(other.serverId, { host: other, label, cut: false, faults: [] });
  }

  cutLink(serverId: string, cut: boolean): void {
    const link = this.links.get(serverId);
    if (link) link.cut = cut;
  }

  /** The next call of that kind to this host fails at the point `fault`; several calls queue several failures. */
  failRoute(serverId: string, fault: RouteFault): void {
    this.links.get(serverId)?.faults.push(fault);
  }

  failRename(reason: string | null): void {
    this.renameFailure = reason;
  }

  specOf(id: HostSessionId): SessionSpec | null {
    return this.specs.get(id) ?? null;
  }

  /** The agent's process dies: the running turn (if any) fails and the session goes to `error`. */
  simulateCrash(id: HostSessionId, error = "agent process exited"): void {
    const state = this.sessions.get(id);
    if (!state) return;
    const turnId = state.turn ? this.eventTurnId(state.turn.id) : null;
    if (state.turn) clearTimeout(state.turn.timer);
    state.turn = null;
    state.queue = [];
    state.session = { ...state.session, lastError: error };
    this.setStatus(state, "error");
    this.emit({ type: "turn_ended", sessionId: id, outcome: { kind: "failed", error }, turnId, usage: null });
  }

  simulateContext(id: HostSessionId, contextWindowUsedTokens: number): void {
    const state = this.sessions.get(id);
    if (!state) return;
    state.session = { ...state.session, usage: { ...state.session.usage, contextWindowUsedTokens } };
    this.emit({ type: "session", session: { ...state.session } });
  }

  simulateDeletion(id: HostSessionId): void {
    const state = this.sessions.get(id);
    if (state?.turn) clearTimeout(state.turn.timer);
    this.sessions.delete(id);
  }


  private requireConnected(operation: string): void {
    if (!this.connected) {
      throw new TroperoError({ category: "host_unavailable", operation, message: "The fake host is disconnected.", details: NEVER_SENT });
    }
  }

  private state(id: HostSessionId, operation: string): FakeSessionState {
    const state = this.sessions.get(id);
    if (!state) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No session ${id}.`, ids: { hostSessionId: id } });
    }
    return state;
  }

  private emit(event: HostEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** When the host gives no `turnId` in events, the listener has to work out which turn just ended. */
  private eventTurnId(turnId: string): string | null {
    return this.options.eventsOmitTurnId ? null : turnId;
  }

  private setStatus(state: FakeSessionState, status: HostSession["status"]): void {
    state.session = { ...state.session, status };
    this.emit({ type: "session", session: { ...state.session } });
  }

  private startTurn(state: FakeSessionState, texts: string[]): void {
    const id = `turn_${++this.counter}`;
    let delay = 0;
    const replies: string[] = [];
    let failure: string | null = null;
    let usesTool = false;
    let tokens = 0;
    for (const text of texts) {
      const parsed = parsePrompt(text);
      tokens += parsed.tokens;
      delay = Math.max(delay, parsed.sleepMs);
      replies.push(parsed.reply);
      failure ??= parsed.failure;
      usesTool ||= parsed.usesTool;
      state.transcript.push({ role: "user", text, turnId: id });
    }
    const turn: FakeTurn = { id, tokens, replies, appended: [], failure, usesTool, timer: setTimeout(() => this.completeTurn(state, turn), delay) };
    state.turn = turn;
    this.setStatus(state, "running");
  }

  private completeTurn(state: FakeSessionState, turn: FakeTurn): void {
    if (state.turn !== turn) return;
    state.turn = null;
    if (turn.failure) {
      state.session = { ...state.session, lastError: turn.failure };
      this.setStatus(state, "error");
      this.emit({ type: "turn_ended", sessionId: state.session.id, outcome: { kind: "failed", error: turn.failure }, turnId: this.eventTurnId(turn.id), usage: null });
      return;
    }
    if (turn.usesTool) {
      state.transcript.push({ role: "assistant", text: "Let me look.", turnId: turn.id });
      state.transcript.push({ role: "tool", text: "Read", turnId: turn.id });
    }
    const text = turn.replies.join("\n") + turn.appended.map((word) => ` ${word}`).join("");
    state.transcript.push({ role: "assistant", text, turnId: turn.id });
    // A rough estimate, as a real host reports: about four characters per token.
    const contextWindowUsedTokens = Math.ceil(state.transcript.reduce((sum, entry) => sum + entry.text.length, 0) / 4);
    const perSession = this.capabilities(state.session.provider).usage === "session";
    // As Pi: events carry no tokens, and the session's figure is a running total. As Claude: events carry the tokens of that turn.
    const usage = perSession
      ? { inputTokens: (state.session.usage?.inputTokens ?? 0) + turn.tokens, outputTokens: 0, contextWindowUsedTokens }
      : { inputTokens: turn.tokens, outputTokens: 0, contextWindowUsedTokens };
    state.session = { ...state.session, usage };
    this.setStatus(state, "idle");
    this.emit({ type: "turn_ended", sessionId: state.session.id, outcome: { kind: "completed" }, turnId: this.eventTurnId(turn.id), usage: perSession ? null : usage });
    if (state.queue.length > 0) this.startTurn(state, state.queue.splice(0).map((queued) => queued.text));
  }

  private abortTurn(state: FakeSessionState, announce: boolean): void {
    if (!state.turn) return;
    clearTimeout(state.turn.timer);
    const turnId = this.eventTurnId(state.turn.id);
    state.turn = null;
    if (announce) this.emit({ type: "turn_ended", sessionId: state.session.id, outcome: { kind: "canceled" }, turnId, usage: null });
  }
}

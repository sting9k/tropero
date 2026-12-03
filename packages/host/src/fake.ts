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
  /** Như Pi: khi khởi động lại, tin đang xếp hàng được ghi vào transcript với `turnId` rỗng. Mặc định (như Claude): tin biến mất. */
  queueSurvivesRestart?: boolean;
  /** Như Pi: khi khởi động lại, lượt bị giết được báo `failed`. Mặc định (như Claude): không báo gì. */
  restartReportsFailure?: boolean;
  /** Sự kiện kết thúc lượt không mang `turnId`. */
  eventsOmitTurnId?: boolean;
  /** Model theo provider. Mặc định: provider `fake` có `model`, không có mức suy luận nào. */
  models?: Record<string, HostModel[]>;
  /** Danh tính của host này (mặc định `srv_fake`). Hai host nối nhau bằng `link` phải khác nhau. */
  serverId?: string;
}

/** Nơi một lời gọi sang host đã đăng ký hỏng: trước khi phép ghi áp; phép ghi đã áp mà câu trả lời mất; lúc đọc. */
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
 * Host giả trong bộ nhớ. "Agent" giả hiểu các chỉ dẫn sau trong prompt:
 * - `Reply with exactly PONG` → trả lời `PONG` (mặc định `OK`).
 * - `[[sleep:300]]` → lượt kéo dài 300 ms (mặc định 20).
 * - `[[fail:rate limited]]` → lượt thất bại với lỗi đó, phiên chuyển sang `error`.
 * - `[[tool]]` → trước câu trả lời có một câu dẫn và một lời gọi tool.
 * - `[[tokens:5000]]` → lượt đó dùng 5 000 token vào (mặc định 0).
 * - tin steer `append the word X` → thêm ` X` vào cuối câu trả lời.
 */
export class FakeHost implements HostAdapter {
  private connected = false;
  private counter = 0;
  private readonly options: FakeHostOptions;
  private readonly listeners = new Set<(event: HostEvent) => void>();
  private readonly sessions = new Map<string, FakeSessionState>();
  private readonly specs = new Map<string, SessionSpec>();
  private readonly workspaces = new Map<string, FakeWorkspace>();
  /** Các host đã đăng ký ở host này, theo `serverId`. `faults`: các lỗi còn chờ xảy ra trên đường tới nó, mỗi lời gọi tiêu một cái. */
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
    // Như Paseo: mỗi phiên gốc một workspace mới, tên là mấy chữ đầu của prompt; phiên con ở thư mục của cha thì chung workspace với cha.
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

  /** Như Paseo: mỗi thư mục từng có workspace là một dự án, kể cả khi workspace đó đã bị archive. */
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
    // Như Paseo: nhiều workspace ở một thư mục thì cái cũ nhất được trả; cái đã archive được mở lại, ghi chú còn nguyên.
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

  /** Host mà một phép trên workspace chạy ở đó, sau khi đường tới nó đã cho qua (hoặc đã hỏng theo lỗi đang chờ). */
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
      // Như Paseo: workspace đã archive vẫn nhận ghi chú.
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
      // Như Paseo (đo ngày 2026-12-03): tin gửi vào phiên đã dừng hẳn mở lại phiên đó, còn nguyên lịch sử; `turnId` cũ thì đã mất.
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

  /** Như Paseo (đo ngày 2026-12-03): dừng hẳn một phiên thì mọi phiên con còn gắn với nó cũng bị dừng hẳn. */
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
    // Sau khi khởi động lại không còn `turnId`: lấy từ loạt mục user cuối cùng trở đi.
    let start = transcript.findLastIndex((entry) => entry.role === "user");
    while (start > 0 && transcript[start - 1]?.role === "user") start--;
    return transcript.slice(Math.max(start, 0)).map((entry) => ({ ...entry }));
  }

  // --- Điều khiển cho kiểm thử ---

  /** Mô phỏng host khởi động lại, theo hành vi đo được trên Paseo 0.18.2. */
  async simulateRestart(downMs = 30): Promise<void> {
    // Sự kiện lúc tắt tới trước khi kết nối đứt.
    for (const state of this.sessions.values()) {
      if (state.turn) {
        clearTimeout(state.turn.timer);
        state.turn = null;
        if (this.options.restartReportsFailure) {
          this.emit({ type: "turn_ended", sessionId: state.session.id, outcome: { kind: "failed", error: "agent process exited" }, turnId: null, usage: null });
        }
      }
      // `turnId` chỉ nằm trong bộ nhớ của host: sau khi khởi động lại, mọi mục cũ đều mất nó.
      for (const entry of state.transcript) entry.turnId = null;
      // Tin đang xếp hàng không bao giờ được xử lý. `seen` giữ nguyên: gửi lại cùng id sẽ bị bỏ qua.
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

  /** Làm cho `terminate` của một phiên thất bại với lỗi này; `null` để bỏ. */
  failTerminate(id: HostSessionId, reason: string | null): void {
    if (reason === null) this.stuck.delete(id);
    else this.stuck.set(id, reason);
  }

  /** Người archive một workspace trong app của host: nó rời danh sách, và không phiên nào tạo được trong nó nữa. */
  archiveWorkspace(id: string): void {
    const workspace = this.workspaces.get(id);
    if (workspace) workspace.archived = true;
  }

  /** Người đăng ký `other` ở host này: từ đây gọi sang được nó, còn nó không gọi ngược lại được. */
  link(other: FakeHost, label: string): void {
    this.links.set(other.serverId, { host: other, label, cut: false, faults: [] });
  }

  /** Cắt hoặc nối lại đường tới một host đã đăng ký. */
  cutLink(serverId: string, cut: boolean): void {
    const link = this.links.get(serverId);
    if (link) link.cut = cut;
  }

  /** Lời gọi kế tiếp thuộc loại đó sang host này hỏng ở điểm `fault`; gọi nhiều lần thì các lỗi xếp hàng. */
  failRoute(serverId: string, fault: RouteFault): void {
    this.links.get(serverId)?.faults.push(fault);
  }

  /** Làm cho mọi lần đổi tên workspace thất bại như khi host không trả lời; `null` để bỏ. */
  failRename(reason: string | null): void {
    this.renameFailure = reason;
  }

  /** Cấu hình đã dùng để tạo phiên; để kiểm thử soi lại. */
  specOf(id: HostSessionId): SessionSpec | null {
    return this.specs.get(id) ?? null;
  }

  /** Tiến trình của agent chết: lượt đang chạy (nếu có) thất bại và phiên chuyển sang `error`. */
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

  /** Đặt kích thước context host báo cho một phiên, ví dụ để mô phỏng một lần nén. */
  simulateContext(id: HostSessionId, contextWindowUsedTokens: number): void {
    const state = this.sessions.get(id);
    if (!state) return;
    state.session = { ...state.session, usage: { ...state.session.usage, contextWindowUsedTokens } };
    this.emit({ type: "session", session: { ...state.session } });
  }

  /** Xoá hẳn phiên khỏi host, như khi người dùng xoá agent bằng tay. */
  simulateDeletion(id: HostSessionId): void {
    const state = this.sessions.get(id);
    if (state?.turn) clearTimeout(state.turn.timer);
    this.sessions.delete(id);
  }

  // --- Nội bộ ---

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

  /** Host không báo `turnId` trong sự kiện thì người nghe phải tự suy ra lượt nào vừa kết thúc. */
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
    // Ước lượng thô như một host thật báo: mỗi token khoảng bốn ký tự.
    const contextWindowUsedTokens = Math.ceil(state.transcript.reduce((sum, entry) => sum + entry.text.length, 0) / 4);
    const perSession = this.capabilities(state.session.provider).usage === "session";
    // Như Pi: sự kiện không mang token, còn số của phiên là tổng cộng dồn. Như Claude: sự kiện mang token của riêng lượt.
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

import path from "node:path";
import { createPaseoClient, type PaseoAgent, type PaseoAgentHandle, type PaseoApi, type PaseoClient } from "@getpaseo/client";
import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { TroperoError, asHostSessionId, isTroperoError, sleep, type HostSessionId } from "@tropero/core";
import {
  AGENT_CAPABILITIES,
  NEVER_SENT,
  type AgentCapability,
  type Delivery,
  type DeliveryAck,
  type HostAdapter,
  type HostDirectory,
  type HostEvent,
  type HostInfo,
  type HostModel,
  type HostProject,
  type HostSession,
  type HostSessionStatus,
  type HostWorkspace,
  type ProviderCapabilities,
  type SessionSpec,
  type TranscriptEntry,
  type TurnOutcome,
  type TurnUsage,
  type TurnWait,
  type WorkspaceNotes,
} from "@tropero/host";

/** Bản Paseo thấp nhất được hỗ trợ (ROADMAP.md, D3). */
export const MINIMUM_PASEO_VERSION = "0.18.2";

const PARENT_LABEL = "paseo.parent-agent-id";
const STATUSES: readonly HostSessionStatus[] = ["initializing", "idle", "running", "error", "closed"];
/** Lỗi của Paseo khi gửi tin cho một agent mà tiến trình đã thoát, ví dụ `Pi process exited. Reload agent before sending another message.` */
const RUNTIME_EXITED = /process exited\. Reload agent/i;

export interface PaseoHostOptions {
  /** Ví dụ `ws://127.0.0.1:6767/ws`. */
  url: string;
  password?: string;
  clientId?: string;
  /** Chu kỳ thăm dò kết nối; SDK công khai không có sự kiện cho việc này. */
  connectionPollMs?: number;
  deliverTimeoutMs?: number;
  /** Hạn chờ một lời gọi tới daemon. Quá hạn thì coi như daemon không trả lời; lời gọi không bao giờ treo vô hạn. */
  callTimeoutMs?: number;
  /** Hạn chờ riêng cho việc tạo phiên và tạo worktree, vốn chậm hơn. */
  createTimeoutMs?: number;
}

/** Chỉ gồm provider đã đo trên daemon thật. Provider khác rơi vào `UNKNOWN_PROVIDER` và không chạy không người trực được. */
const CAPABILITIES: Record<string, ProviderCapabilities> = {
  claude: { mcpServers: true, preapproveMcpTools: true, permissionRequests: true, restrictCapabilities: true, replaceSystemPrompt: false, unattended: true, usage: "turn" },
  // Pi không có hệ thống hỏi quyền và chỉ có 4 tool gốc; Paseo không giới hạn được tool của Pi theo từng agent.
  pi: { mcpServers: true, preapproveMcpTools: false, permissionRequests: false, restrictCapabilities: false, replaceSystemPrompt: false, unattended: true, usage: "session" },
};
const UNKNOWN_PROVIDER: ProviderCapabilities = {
  mcpServers: true,
  preapproveMcpTools: false,
  permissionRequests: true,
  restrictCapabilities: false,
  replaceSystemPrompt: false,
  unattended: false,
  usage: "none",
};

/** Tool gốc của Claude Code theo từng nhóm. */
const CLAUDE_TOOLS: Record<AgentCapability, string[]> = {
  read: ["Read"],
  search: ["Glob", "Grep"],
  edit: ["Edit", "Write", "NotebookEdit"],
  shell: ["Bash", "TaskStop"],
  web: ["WebFetch", "WebSearch"],
  skills: ["Skill"],
};
/** Luôn có: Claude cần `ToolSearch` để nạp tool MCP bị hoãn. */
const CLAUDE_ALWAYS = ["ToolSearch"];
/**
 * Tool cần người, tự lên lịch, hoặc đi vòng qua tropero. Cấm cả khi đã có allowlist,
 * phòng khi allowlist không được áp dụng.
 */
const CLAUDE_UNATTENDED_DENY = [
  "AskUserQuestion",
  "EnterPlanMode",
  "ExitPlanMode",
  "Agent",
  "Task",
  "Workflow",
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "RemoteTrigger",
  "EnterWorktree",
  "ExitWorktree",
  "SendMessage",
  "ListAgents",
  "Artifact",
  "PushNotification",
  "SendUserFile",
  "SendFeedback",
];

type ClaudeOptions = { allowedTools?: string[]; disallowedTools?: string[]; extraArgs?: Record<string, string | null> };

/**
 * Ví dụ `["read", "search"]`, không người trực → `--tools Read,Glob,Grep,ToolSearch --strict-mcp-config`.
 * `--tools` là allowlist tool gốc; `--strict-mcp-config` bỏ mọi MCP server cấu hình sẵn trên máy.
 */
function claudeOptions(spec: SessionSpec): ClaudeOptions | null {
  const tools = spec.capabilities || spec.unattended ? claudeToolOptions(spec.capabilities, spec.unattended === true) : null;
  if (!tools && !spec.providerSettings) return null;
  // `--settings` nhận JSON và đứng trên mọi file cấu hình của người dùng lẫn dự án.
  const extraArgs: Record<string, string | null> = { ...tools?.extraArgs };
  if (spec.providerSettings) extraArgs.settings = JSON.stringify(spec.providerSettings);
  return { ...tools, extraArgs };
}

function claudeToolOptions(capabilities: AgentCapability[] | undefined, unattended: boolean): ClaudeOptions {
  const granted = new Set(capabilities ?? AGENT_CAPABILITIES);
  const allowed = AGENT_CAPABILITIES.filter((c) => granted.has(c)).flatMap((c) => CLAUDE_TOOLS[c]);
  const denied = AGENT_CAPABILITIES.filter((c) => !granted.has(c)).flatMap((c) => CLAUDE_TOOLS[c]);
  if (!unattended) return { allowedTools: allowed, disallowedTools: [...denied, "Task", "Agent"] };
  return {
    disallowedTools: [...denied, ...CLAUDE_UNATTENDED_DENY],
    extraArgs: { tools: [...allowed, ...CLAUDE_ALWAYS].join(","), "strict-mcp-config": null },
  };
}

/**
 * Tắt tác vụ nền của Claude Code. Agent chạy lệnh ở nền sẽ kết thúc lượt ngay với một câu "đang chờ",
 * và câu đó bị nhận làm kết quả của nhiệm vụ.
 */
const CLAUDE_UNATTENDED_ENV = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" };

/** Chế độ không hỏi quyền của từng provider. Pi không có chế độ nào: luôn không hỏi. */
const UNATTENDED_MODE: Record<string, string | null> = { claude: "bypassPermissions", pi: null };

/** Âm nếu `a` cũ hơn `b`. Bỏ qua hậu tố prerelease: `0.18.2-beta.1` coi như `0.18.2`. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => (v.split("-")[0] ?? "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

function toSession(agent: PaseoAgent): HostSession {
  const record = agent as unknown as Record<string, unknown>;
  const labels = (record.labels as Record<string, string> | undefined) ?? {};
  const model = typeof record.model === "string" && record.model ? `/${record.model}` : "";
  const status = STATUSES.includes(record.status as HostSessionStatus) ? (record.status as HostSessionStatus) : "error";
  const lastError = record.lastError;
  return {
    id: asHostSessionId(String(record.id)),
    provider: `${String(record.provider)}${model}`,
    cwd: String(record.cwd ?? ""),
    status,
    parentId: labels[PARENT_LABEL] ? asHostSessionId(labels[PARENT_LABEL]) : null,
    workspaceId: (record.workspaceId as string | null | undefined) ?? null,
    title: (record.title as string | null | undefined) ?? null,
    labels: { ...labels },
    archived: Boolean(record.archivedAt),
    lastError: lastError == null ? null : typeof lastError === "string" ? lastError : JSON.stringify(lastError),
    usage: toUsage(record.lastUsage),
  };
}

function toUsage(raw: unknown): TurnUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const usage: TurnUsage = {};
  const source = raw as Record<string, unknown>;
  for (const key of ["inputTokens", "cachedInputTokens", "outputTokens", "totalCostUsd", "contextWindowUsedTokens", "contextWindowMaxTokens"] as const) {
    if (typeof source[key] === "number") usage[key] = source[key];
  }
  return usage;
}

/**
 * HostAdapter cho Paseo. Dùng SDK công khai cộng hai cổng HTTP của daemon:
 * `/api/status` (đọc phiên bản) và `/mcp/agents` (huỷ lượt mà giữ agent).
 */
export class PaseoHost implements HostAdapter {
  private readonly options: PaseoHostOptions;
  private readonly httpOrigin: string;
  private client: PaseoClient | null = null;
  private version: string | null = null;
  private connected = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private releaseDirectory: (() => void) | null = null;
  private readonly listeners = new Set<(event: HostEvent) => void>();
  private readonly tracked = new Map<string, () => void>();
  /** Client tới từng host đã đăng ký, theo `serverId`. Một lời gọi qua nó hỏng thì bỏ: route đã đóng không dùng lại được. */
  private readonly routes = new Map<string, Promise<PaseoApi>>();
  private readonly callTimeoutMs: number;
  private readonly createTimeoutMs: number;
  private timedOut = 0;
  private reloads = 0;

  constructor(options: PaseoHostOptions) {
    this.options = options;
    this.callTimeoutMs = options.callTimeoutMs ?? 60_000;
    this.createTimeoutMs = options.createTimeoutMs ?? 180_000;
    if (!URL.canParse(options.url) || !/^wss?:$/.test(new URL(options.url).protocol)) {
      throw new TroperoError({
        category: "invalid_request",
        operation: "host.connect",
        message: `The address of the Paseo daemon, "${options.url}", is not a ws:// or wss:// URL.`,
        nextAction: 'Give it in full, for example: tropero config set paseoUrl ws://127.0.0.1:6767/ws.',
      });
    }
    const url = new URL(options.url);
    this.httpOrigin = `${url.protocol === "wss:" ? "https:" : "http:"}//${url.host}`;
  }

  async connect(): Promise<void> {
    await this.probeVersion();
    const client = createPaseoClient({
      url: this.options.url,
      clientId: this.options.clientId ?? "tropero",
      ...(this.options.password ? { password: this.options.password } : {}),
    });
    try {
      await this.withTimeout("host.connect", client.connect(), this.callTimeoutMs);
    } catch (error) {
      void client.close().catch(() => {});
      throw new TroperoError({
        category: "host_unavailable",
        operation: "host.connect",
        message: `Could not connect to the Paseo daemon at ${this.options.url}.`,
        nextAction: "Check that the daemon is running and the address is correct.",
        cause: error,
      });
    }
    this.client = client;
    this.connected = true;

    const listed = await this.guard("host.connect", () => client.agents.list({ subscribe: {} }));
    const offUpdates = client.agents.subscribe((update) => {
      const agent = (update as unknown as { agent?: PaseoAgent }).agent;
      if (!agent) return;
      const session = toSession(agent);
      // Phiên đã dừng hẳn không còn lượt nào để nghe: nhả đăng ký timeline của nó.
      if (session.archived) this.untrack(session.id);
      this.emit({ type: "session", session });
    });
    this.releaseDirectory = () => {
      offUpdates();
      void (listed.subscription as { release?: () => unknown } | undefined)?.release?.();
    };

    this.pollTimer = setInterval(() => this.pollConnection(), this.options.connectionPollMs ?? 200);
    this.pollTimer.unref();
    this.emit({ type: "connection", state: "connected" });
  }

  async close(): Promise<void> {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    for (const off of this.tracked.values()) off();
    this.tracked.clear();
    this.releaseDirectory?.();
    this.releaseDirectory = null;
    for (const route of this.routes.values()) void route.then((api) => api.dispose()).catch(() => {});
    this.routes.clear();
    this.connected = false;
    const client = this.client;
    this.client = null;
    this.listeners.clear();
    await client?.close().catch(() => {});
  }

  info(): HostInfo {
    return { host: "paseo", version: this.version };
  }

  isConnected(): boolean {
    return this.connected;
  }

  diagnostics(): Record<string, number> {
    return { trackedTimelines: this.tracked.size, listeners: this.listeners.size, timedOutCalls: this.timedOut, reloads: this.reloads };
  }

  subscribe(listener: (event: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  capabilities(provider: string): ProviderCapabilities {
    return CAPABILITIES[provider.split("/")[0] ?? ""] ?? UNKNOWN_PROVIDER;
  }

  async listModels(provider: string): Promise<HostModel[]> {
    const operation = "host.listModels";
    const client = this.requireClient(operation);
    const listed = await this.guard(operation, () => client.providers.listModels(provider));
    if (listed.error) throw new TroperoError({ category: "host_unsupported", operation, message: `Paseo could not list the models of ${provider}: ${listed.error}` });
    return (listed.models ?? []).map((model) => ({ id: model.id, aliases: model.aliases ?? [], thinking: (model.thinkingOptions ?? []).map((option) => option.id) }));
  }

  async createSession(spec: SessionSpec): Promise<HostSession> {
    const operation = "host.createSession";
    const capabilities = this.capabilities(spec.provider);
    if (spec.preapprovedTools?.length && !capabilities.preapproveMcpTools) {
      throw new TroperoError({
        category: "host_unsupported",
        operation,
        message: `Provider ${spec.provider} cannot preapprove MCP tools.`,
        nextAction: "Remove preapprovedTools for this provider.",
      });
    }
    if (spec.mcpServers && !capabilities.mcpServers) {
      throw new TroperoError({ category: "host_unsupported", operation, message: `Provider ${spec.provider} does not accept MCP servers.` });
    }
    if (spec.capabilities && !capabilities.restrictCapabilities) {
      throw new TroperoError({
        category: "host_unsupported",
        operation,
        message: `Provider ${spec.provider} cannot restrict tools on this host.`,
        nextAction: "Remove capabilities for this provider, or use a provider that supports it.",
      });
    }
    if (spec.unattended && !capabilities.unattended) {
      throw new TroperoError({
        category: "host_unsupported",
        operation,
        message: `Provider ${spec.provider} has no known unattended mode on this host.`,
        nextAction: "Use claude or pi for unattended sessions.",
      });
    }
    const client = this.requireClient(operation);
    const family = spec.provider.split("/")[0] ?? "";
    if (spec.providerSettings && family !== "claude") {
      throw new TroperoError({ category: "host_unsupported", operation, message: `Provider ${spec.provider} takes no per-session settings on this host.` });
    }
    if (spec.workspaceId !== undefined && spec.parentId) {
      throw new TroperoError({ category: "invalid_request", operation, message: "A session is created in a given workspace or under a parent, not both." });
    }
    const modeId = spec.modeId ?? (spec.unattended ? UNATTENDED_MODE[family] : null);
    const options = family === "claude" ? claudeOptions(spec) : null;
    const config = {
      provider: spec.provider,
      ...(modeId ? { modeId } : {}),
      ...(spec.thinking ? { thinkingOptionId: spec.thinking } : {}),
      ...(options ? { options } : {}),
      ...(spec.systemPrompt ? { systemPrompt: spec.systemPrompt } : {}),
      ...(spec.mcpServers ? { mcpServers: spec.mcpServers } : {}),
      ...(spec.preapprovedTools?.length
        ? { toolPolicy: { preapproved: spec.preapprovedTools.map((tool) => ({ kind: "mcp" as const, ...tool })) } }
        : {}),
    };
    const env = family === "claude" && spec.unattended ? { ...CLAUDE_UNATTENDED_ENV, ...spec.env } : spec.env;
    const shared = {
      config,
      ...(spec.parentId ? { parent: spec.parentId as string } : {}),
      ...(spec.title ? { title: spec.title } : {}),
      ...(spec.labels ? { labels: spec.labels } : {}),
      ...(env ? { env } : {}),
      ...(spec.prompt !== undefined ? { prompt: spec.prompt } : {}),
    };
    // Đo trên 0.18.2: agent có cha được Paseo đặt vào thư mục và workspace của cha, `cwd` xin kèm bị bỏ qua không báo gì.
    // Phiên con ở thư mục khác thì mở một workspace của thư mục đó rồi tạo agent trong đó: nó chạy ở đó và vẫn giữ cha.
    // Không dùng cách này cho phiên con cùng thư mục: mỗi phiên gốc có workspace riêng, và `workspaces.open` trả về workspace
    // đầu tiên của thư mục, chưa chắc là của cha; phiên con lạc workspace thì không bị dừng theo cha.
    const parent = spec.parentId ? await this.getSession(spec.parentId) : null;
    const apart = parent !== null && path.resolve(parent.cwd) !== path.resolve(spec.cwd);
    const { workspaceId } = spec;
    const agent = await this.guard(
      operation,
      async () => {
        if (workspaceId === undefined) return apart ? (await client.workspaces.open(spec.cwd)).agents.create(shared) : client.agents.create({ ...shared, cwd: spec.cwd });
        try {
          return await client.workspaces.ref(workspaceId).agents.create(shared);
        } catch (error) {
          // Đo trên 0.18.2: workspace không tồn tại hoặc đã archive thì Paseo trả đúng câu này.
          if (error instanceof Error && /has no available directory/i.test(error.message)) {
            throw new TroperoError({ category: "target_not_found", operation, message: `Paseo cannot create an agent in workspace ${workspaceId}: ${error.message}.`, cause: error });
          }
          throw error;
        }
      },
      undefined,
      this.createTimeoutMs,
    );
    this.track(agent);
    const snapshot = agent.current() ?? (await this.guard(operation, () => agent.refresh(), { hostSessionId: agent.id }))?.agent ?? null;
    if (!snapshot) {
      throw new TroperoError({ category: "internal_failure", operation, message: "Paseo created the agent but returned no snapshot.", ids: { hostSessionId: agent.id } });
    }
    return toSession(snapshot);
  }

  async getSession(id: HostSessionId): Promise<HostSession | null> {
    const client = this.requireClient("host.getSession");
    try {
      const result = await this.withTimeout("host.getSession", client.agents.ref(id).refresh(), this.callTimeoutMs);
      if (!result?.agent) return null;
      const session = toSession(result.agent);
      // Chỉ nghe timeline của phiên còn sống; phiên đã dừng hẳn thì nhả ra, để số đăng ký không tăng mãi.
      if (session.archived) this.untrack(id);
      else this.track(client.agents.ref(id));
      return session;
    } catch (error) {
      if (this.isNotFound(error)) return null;
      throw this.translate("host.getSession", error);
    }
  }

  async listSessions(): Promise<HostSession[]> {
    const operation = "host.listSessions";
    const client = this.requireClient(operation);
    const sessions: HostSession[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await this.guard(operation, () => client.agents.list({ includeBackground: true, filter: { includeArchived: false }, page: { limit: 200, ...(cursor ? { cursor } : {}) } } as never));
      for (const entry of result.entries) {
        const agent = (entry as unknown as { agent?: PaseoAgent }).agent ?? (entry as unknown as PaseoAgent);
        const session = toSession(agent);
        if (!session.archived) sessions.push(session);
      }
      const next = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null };
      if (!next.hasMore || !next.nextCursor) break;
      cursor = next.nextCursor;
    }
    return sessions;
  }

  async listProjects(): Promise<HostProject[]> {
    const operation = "host.listProjects";
    const client = this.requireClient(operation);
    const { projects } = await this.guard(operation, () => client.projects.list());
    return projects.map((project) => ({ id: project.projectId, name: project.projectCustomName ?? project.projectDisplayName, root: project.projectRootPath, kind: project.projectKind }));
  }

  async listWorkspaces(): Promise<HostWorkspace[]> {
    const operation = "host.listWorkspaces";
    const client = this.requireClient(operation);
    const workspaces: HostWorkspace[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await this.guard(operation, () => client.workspaces.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } }));
      for (const entry of result.entries) {
        workspaces.push({
          id: entry.id,
          title: entry.title ?? entry.name,
          directory: entry.workspaceDirectory ?? entry.projectRootPath,
          kind: entry.workspaceKind,
          project: { id: entry.projectId, name: entry.projectCustomName ?? entry.projectDisplayName, root: entry.projectRootPath, kind: entry.projectKind },
        });
      }
      const next = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null };
      if (!next.hasMore || !next.nextCursor) break;
      cursor = next.nextCursor;
    }
    return workspaces;
  }

  async renameWorkspace(id: string, title: string): Promise<void> {
    const operation = "host.renameWorkspace";
    const client = this.requireClient(operation);
    await this.guard(operation, () => client.workspaces.ref(id).setTitle(title));
  }

  async directory(): Promise<HostDirectory> {
    const operation = "host.directory";
    const client = this.requireClient(operation);
    const listed = await this.guard(operation, () => client.hosts.list());
    return {
      self: { serverId: listed.self.serverId },
      // Host chưa nối được lần nào thì chưa có `serverId`: chưa gọi sang được, nên chưa kể.
      hosts: listed.hosts.flatMap((host) => (host.enabled && host.serverId ? [{ serverId: host.serverId, label: host.label ?? "", online: host.status === "online" }] : [])),
    };
  }

  async openWorkspace(directory: string, title: string): Promise<WorkspaceNotes> {
    const operation = "host.openWorkspace";
    const client = this.requireClient(operation);
    const workspace = await this.guard(operation, () => client.workspaces.open(directory));
    if (workspace.current()?.title !== title) await this.guard(operation, () => workspace.setTitle(title));
    return { id: workspace.id, directory, notes: workspace.metadata ?? {} };
  }

  /**
   * Chạy một lời gọi trên host này, hoặc trên một host đã đăng ký. Mọi lỗi qua route làm route bị bỏ: lần gọi sau mở route mới.
   * Đo trên 0.18.2: host đích tắt thì lời gọi hỏng ngay với `DAEMON_CONNECTION_LOST`, và Paseo tự nối lại sau khoảng nửa phút.
   */
  private async across<T>(operation: string, server: string | undefined, run: (api: PaseoApi) => Promise<T>): Promise<T> {
    const client = this.requireClient(operation);
    if (server === undefined) return this.guard(operation, () => run(client));
    let route = this.routes.get(server);
    if (!route) {
      route = client.hosts.client(server);
      this.routes.set(server, route);
      route.catch(() => {});
    }
    try {
      const api = await this.withTimeout(operation, route, this.callTimeoutMs);
      return await this.withTimeout(operation, run(api), this.callTimeoutMs);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code ?? "";
      if (code === "host_unknown") {
        this.routes.delete(server);
        throw new TroperoError({ category: "target_not_found", operation, message: `This Paseo daemon has no host ${server} registered.`, cause: error });
      }
      // Host kia trả lời "không có": đường vẫn tốt.
      if (this.isNotFound(error)) throw new TroperoError({ category: "target_not_found", operation, message: error instanceof Error ? error.message : String(error), cause: error });
      if (this.routes.get(server) === route) this.routes.delete(server);
      void route.then((api) => api.dispose()).catch(() => {});
      // Lỗi nào khác trên đường sang host kia cũng là "không nối được": phép ghi có thể đã áp.
      throw new TroperoError({ category: "host_unavailable", operation, message: `Paseo host ${server} could not be reached: ${error instanceof Error ? error.message : String(error)}`, cause: error });
    }
  }

  async readWorkspace(id: string, server?: string): Promise<WorkspaceNotes | null> {
    // Đo trên 0.18.2: workspace không có, hay đã bị archive, thì `refresh` trả `null`.
    const workspace = await this.across("host.readWorkspace", server, (api) => api.workspaces.ref(id).refresh());
    return workspace ? { id: workspace.id, directory: workspace.workspaceDirectory ?? workspace.projectRootPath, notes: workspace.metadata ?? {} } : null;
  }

  async findWorkspaces(key: string, server?: string): Promise<WorkspaceNotes[]> {
    return this.across("host.findWorkspaces", server, async (api) => {
      const found: WorkspaceNotes[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 50; page++) {
        const result = await api.workspaces.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } });
        for (const entry of result.entries) {
          if (entry.metadata && key in entry.metadata) found.push({ id: entry.id, directory: entry.workspaceDirectory ?? entry.projectRootPath, notes: entry.metadata });
        }
        const next = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null };
        if (!next.hasMore || !next.nextCursor) break;
        cursor = next.nextCursor;
      }
      return found;
    });
  }

  async patchWorkspace(id: string, patch: Record<string, unknown>, server?: string): Promise<void> {
    await this.across("host.patchWorkspace", server, (api) => api.workspaces.ref(id).setMetadata(patch as Parameters<ReturnType<PaseoApi["workspaces"]["ref"]>["setMetadata"]>[0]));
  }

  async deliver(id: HostSessionId, delivery: Delivery, options: { timeoutMs?: number } = {}): Promise<DeliveryAck> {
    const operation = "host.deliver";
    const client = this.requireClient(operation);
    const agent = client.agents.ref(id);
    this.track(agent);
    const timeoutMs = options.timeoutMs ?? this.options.deliverTimeoutMs ?? 10_000;
    const send = async (): Promise<DeliveryAck> => {
      // `send` với messageId đã dùng treo tới khi tin gốc được giao, nên luôn chạy đua với hạn chờ.
      const sending = agent.send(delivery.text, { activeTurnBehavior: delivery.behavior, messageId: delivery.messageId });
      sending.catch(() => {});
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      });
      try {
        const outcome = await Promise.race([sending.then(() => "accepted" as const), timeout]);
        return { accepted: outcome === "accepted" ? true : "unknown" };
      } finally {
        clearTimeout(timer);
      }
    };
    try {
      return await send();
    } catch (error) {
      // Tiến trình Pi chết lúc rảnh không phát sự kiện nào; nó chỉ lộ ra ở lần gửi kế tiếp. Mở lại phiên rồi gửi lại một lần.
      if (!RUNTIME_EXITED.test(error instanceof Error ? error.message : String(error))) throw this.translate(operation, error, { hostSessionId: id });
    }
    try {
      await this.withTimeout(operation, agent.reload(), this.createTimeoutMs);
      this.reloads++;
      return await send();
    } catch (error) {
      throw this.translate(operation, error, { hostSessionId: id });
    }
  }

  async waitForTurn(id: HostSessionId, timeoutMs: number): Promise<TurnWait> {
    const operation = "host.waitForTurn";
    const client = this.requireClient(operation);
    const result = await this.guard(operation, () => client.agents.ref(id).waitForFinish(timeoutMs), { hostSessionId: id }, timeoutMs + 10_000);
    return { status: result.status, lastMessage: result.lastMessage ?? null };
  }

  async cancelTurn(id: HostSessionId): Promise<void> {
    const operation = "host.cancelTurn";
    this.requireClient(operation);
    const mcp = new McpClient({ name: "tropero", version: "0.0.0" });
    try {
      await this.withTimeout(operation, mcp.connect(new StreamableHTTPClientTransport(new URL(`${this.httpOrigin}/mcp/agents`))), this.callTimeoutMs);
      const result = await this.withTimeout(operation, mcp.callTool({ name: "cancel_agent", arguments: { agentId: id } }), this.callTimeoutMs);
      if (result.isError) {
        throw new TroperoError({ category: "internal_failure", operation, message: `Paseo refused to cancel the turn: ${JSON.stringify(result.content)}`, ids: { hostSessionId: id } });
      }
    } catch (error) {
      throw this.translate(operation, error, { hostSessionId: id });
    } finally {
      await mcp.close().catch(() => {});
    }
  }

  async terminate(id: HostSessionId): Promise<void> {
    const operation = "host.terminate";
    const client = this.requireClient(operation);
    await this.guard(operation, () => client.agents.ref(id).archive(), { hostSessionId: id });
    this.untrack(id);
  }

  async detach(id: HostSessionId): Promise<void> {
    const operation = "host.detach";
    const client = this.requireClient(operation);
    await this.guard(operation, () => client.agents.ref(id).detach(), { hostSessionId: id });
  }

  async readTranscript(id: HostSessionId, options: { limit?: number } = {}): Promise<TranscriptEntry[]> {
    return this.readTimeline("host.readTranscript", id, { direction: "tail", limit: options.limit ?? 200 });
  }

  async readLastTurn(id: HostSessionId): Promise<TranscriptEntry[]> {
    return this.readTimeline("host.readLastTurn", id, { direction: "tail", limit: 1, wholeTurns: true });
  }

  /** Ví dụ `"e3f1:42"`: epoch của timeline và số thứ tự kế tiếp. Epoch đổi khi timeline bị thay (ví dụ sau khi nén). */
  async progressMark(id: HostSessionId): Promise<string | null> {
    const operation = "host.progressMark";
    const client = this.requireClient(operation);
    const page = (await this.guard(operation, () => client.agents.ref(id).timeline.refetch({ direction: "tail", limit: 1 } as never), { hostSessionId: id })) as unknown as {
      epoch?: string;
      window?: { nextSeq?: number };
    };
    const next = page.window?.nextSeq ?? 0;
    return next === 0 ? null : `${page.epoch ?? ""}:${next}`;
  }

  // --- Nội bộ ---

  private async probeVersion(): Promise<void> {
    try {
      const response = await fetch(`${this.httpOrigin}/api/status`, {
        signal: AbortSignal.timeout(5_000),
        ...(this.options.password ? { headers: { Authorization: `Bearer ${this.options.password}` } } : {}),
      });
      const body = (await response.json()) as { version?: unknown };
      this.version = typeof body.version === "string" ? body.version : null;
    } catch (error) {
      this.version = null;
      // Không ai nghe ở địa chỉ đó: lần nối WebSocket cũng sẽ bị từ chối, và SDK sẽ thử lại tới hết giờ. Nói ngay.
      if (((error as { cause?: { code?: unknown } }).cause?.code ?? null) === "ECONNREFUSED") {
        throw new TroperoError({
          category: "host_unavailable",
          operation: "host.connect",
          message: `Could not connect to the Paseo daemon at ${this.options.url}: nothing listens there.`,
          nextAction: 'Start the Paseo daemon, or give its address with "tropero config set paseoUrl <ws://host:port/ws>".',
        });
      }
    }
    if (this.version && compareVersions(this.version, MINIMUM_PASEO_VERSION) < 0) {
      throw new TroperoError({
        category: "host_unsupported",
        operation: "host.connect",
        message: `Paseo daemon ${this.version} is older than the minimum supported version ${MINIMUM_PASEO_VERSION}.`,
        nextAction: `Upgrade the daemon to ${MINIMUM_PASEO_VERSION} or newer.`,
      });
    }
  }

  private pollConnection(): void {
    const status = this.client?.getConnectionState().status;
    const connected = status === "connected";
    if (connected === this.connected) return;
    this.connected = connected;
    this.emit({ type: "connection", state: connected ? "connected" : "disconnected" });
  }

  private emit(event: HostEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // Lỗi của một người nghe không được làm hỏng luồng sự kiện.
      }
    }
  }

  /**
   * Nghe timeline của agent để phát `turn_ended`. Gọi lại nhiều lần là vô hại. Mất kết nối thì SDK tự đăng ký lại (đo trên 0.18.2);
   * đăng ký hỏng vì lý do khác thì SDK nhả nó và báo `agent.timeline.error`: phiên được quên ở đây để lần đọc kế tiếp nghe lại.
   */
  private track(agent: PaseoAgentHandle): void {
    if (this.tracked.has(agent.id)) return;
    const sessionId = asHostSessionId(agent.id);
    const stop = () => {
      try {
        subscription();
      } catch {
        // Đã huỷ từ trước.
      }
    };
    // Ghi trước khi đăng ký: lời báo hỏng tới sớm cỡ nào cũng tìm thấy mục để bỏ.
    this.tracked.set(agent.id, stop);
    const subscription = agent.timeline.subscribe((payload) => {
      if ((payload as { type?: unknown }).type === "agent.timeline.error") {
        if (this.tracked.get(agent.id) === stop) this.tracked.delete(agent.id);
        return;
      }
      const event = (payload as { event?: Record<string, unknown> }).event ?? {};
      let outcome: TurnOutcome | null = null;
      if (event.type === "turn_completed") outcome = { kind: "completed" };
      else if (event.type === "turn_canceled") outcome = { kind: "canceled" };
      else if (event.type === "turn_failed") outcome = { kind: "failed", error: String(event.error ?? "unknown error") };
      if (outcome) this.emit({ type: "turn_ended", sessionId, outcome, turnId: typeof event.turnId === "string" ? event.turnId : null, usage: toUsage(event.usage) });
    }) as unknown as (() => void) & { ready?: Promise<unknown> };
    subscription.ready?.catch(() => {});
  }

  private untrack(id: string): void {
    this.tracked.get(id)?.();
    this.tracked.delete(id);
  }

  private async readTimeline(operation: string, id: HostSessionId, query: Record<string, unknown>): Promise<TranscriptEntry[]> {
    const client = this.requireClient(operation);
    const page = await this.guard(operation, () => client.agents.ref(id).timeline.refetch(query as never), { hostSessionId: id });
    const entries: TranscriptEntry[] = [];
    for (const raw of (page.entries ?? []) as unknown as Array<{ item?: { type?: string; text?: unknown; name?: unknown; agentMessage?: { text?: unknown } }; turnId?: string | null }>) {
      const type = raw.item?.type;
      if (type === "tool_call") {
        // Tin từ agent khác (kể cả prompt đầu của phiên tạo kèm `parent`) được Paseo ghi thành tool_call `agent_message`.
        const fromAgent = raw.item?.name === "agent_message" ? raw.item.agentMessage?.text : undefined;
        if (typeof fromAgent === "string") entries.push({ role: "user", text: fromAgent, turnId: raw.turnId ?? null, viaAgent: true });
        else entries.push({ role: "tool", text: typeof raw.item?.name === "string" ? raw.item.name : "", turnId: raw.turnId ?? null });
        continue;
      }
      if (type !== "user_message" && type !== "assistant_message") continue;
      entries.push({
        role: type === "user_message" ? "user" : "assistant",
        text: typeof raw.item?.text === "string" ? raw.item.text : "",
        turnId: raw.turnId ?? null,
      });
    }
    return entries;
  }

  private requireClient(operation: string): PaseoClient {
    if (!this.client || !this.connected) {
      throw new TroperoError({ category: "host_unavailable", operation, message: "Not connected to the Paseo daemon.", details: NEVER_SENT });
    }
    return this.client;
  }

  private async guard<T>(operation: string, run: () => Promise<T>, ids?: Record<string, string>, timeoutMs = this.callTimeoutMs): Promise<T> {
    try {
      return await this.withTimeout(operation, run(), timeoutMs);
    } catch (error) {
      throw this.translate(operation, error, ids);
    }
  }

  /**
   * Chạy đua một lời gọi với hạn chờ. SDK không có hạn chờ riêng: một daemon treo sẽ giữ lời gọi mãi,
   * và mọi vòng xử lý xếp sau nó đứng theo. Quá hạn thì báo `host_unavailable`; vòng sau thử lại.
   */
  private async withTimeout<T>(operation: string, call: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.timedOut++;
        reject(new TroperoError({ category: "host_unavailable", operation, message: `The Paseo daemon did not answer within ${Math.round(timeoutMs / 1000)} seconds.` }));
      }, timeoutMs);
    });
    // Lời gọi thua cuộc vẫn chạy tiếp ở nền; nuốt lỗi của nó để không thành unhandled rejection.
    call.catch(() => {});
    try {
      return await Promise.race([call, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  private isNotFound(error: unknown): boolean {
    const text = error instanceof Error ? `${error.message} ${(error as { code?: string }).code ?? ""}` : String(error);
    return /not[ _]found|unknown agent|no such agent/i.test(text);
  }

  private translate(operation: string, error: unknown, ids?: Record<string, string>): TroperoError {
    if (isTroperoError(error)) return error;
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string } | null)?.code ?? "";
    if (!this.connected || /DAEMON_CONNECTION|not connected|disconnected|ECONNREFUSED|fetch failed/i.test(`${code} ${message}`)) {
      return new TroperoError({ category: "host_unavailable", operation, message: `The Paseo daemon did not respond: ${message}`, cause: error, ...(ids ? { ids } : {}) });
    }
    if (this.isNotFound(error)) {
      return new TroperoError({ category: "target_not_found", operation, message, cause: error, ...(ids ? { ids } : {}) });
    }
    return new TroperoError({ category: "internal_failure", operation, message, cause: error, ...(ids ? { ids } : {}) });
  }
}

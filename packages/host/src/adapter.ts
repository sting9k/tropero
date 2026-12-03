import { isTroperoError, type HostSessionId } from "@tropero/core";

export type HostSessionStatus = "initializing" | "idle" | "running" | "error" | "closed";

export interface HostSession {
  id: HostSessionId;
  /** Dạng `provider/model`, ví dụ `claude/claude-haiku-5-5`. */
  provider: string;
  cwd: string;
  status: HostSessionStatus;
  parentId: HostSessionId | null;
  workspaceId: string | null;
  title: string | null;
  labels: Record<string, string>;
  /** Đã bị dừng hẳn. */
  archived: boolean;
  lastError: string | null;
  /**
   * Số đo gần nhất host đang giữ cho phiên; `null`: chưa có. Kích thước context là của lúc này.
   * Token là của lượt gần nhất hay của cả phiên thì xem `ProviderCapabilities.usage`.
   */
  usage: TurnUsage | null;
}

/**
 * Nhóm tool trung lập với provider. Ví dụ `edit` → Claude: `Edit`, `Write`, `NotebookEdit`.
 * `skills`: nạp skill nằm trong thư mục cấu hình của agent (Claude: tool `Skill`).
 */
export const AGENT_CAPABILITIES = ["read", "search", "edit", "shell", "web", "skills"] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

export type McpServerSpec =
  | { type: "http"; url: string; headers?: Record<string, string> }
  | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> };

export interface SessionSpec {
  provider: string;
  cwd: string;
  /** Phiên cha trên host. Phiên con vẫn chạy ở `cwd` của chính nó, kể cả khi cha chạy ở thư mục khác (D78). */
  parentId?: HostSessionId;
  title?: string;
  labels?: Record<string, string>;
  systemPrompt?: string;
  mcpServers?: Record<string, McpServerSpec>;
  /** Tool MCP dùng không cần hỏi quyền. Pi không hỗ trợ: tạo phiên sẽ bị từ chối. */
  preapprovedTools?: Array<{ server: string; tool: string }>;
  modeId?: string;
  /**
   * Phiên chạy không có người trực: không hỏi quyền, chỉ nạp MCP server trong `mcpServers`,
   * và bỏ các tool cần người hoặc tự lên lịch (hỏi người dùng, plan mode, subagent gốc, cron…).
   * Provider không làm được thì tạo phiên bị từ chối.
   */
  unattended?: boolean;
  /** Mức suy luận, chuyển nguyên cho host (Paseo: `thinkingOptionId`). */
  thinking?: string;
  /** Chỉ cho phép các nhóm tool này. Bỏ trống: mọi nhóm. Provider không hỗ trợ thì tạo phiên bị từ chối. */
  capabilities?: AgentCapability[];
  /** Biến môi trường của tiến trình agent. Host lưu lại dạng văn bản thường: không đặt bí mật vào đây. Ngoại lệ duy nhất là token MCP của chính phiên (D109), thứ host vốn đã lưu như vậy trong `mcpServers`. */
  env?: Record<string, string>;
  /**
   * Cấu hình gốc của provider áp cho riêng phiên này, ví dụ Claude: `{ claudeMdExcludes: ["/home/me/.claude/**"] }`.
   * Provider không nhận thì tạo phiên bị từ chối.
   */
  providerSettings?: Record<string, unknown>;
  /** Có thì phiên chạy lượt đầu ngay khi được tạo. */
  prompt?: string;
  /**
   * Tạo phiên gốc này trong một workspace đã có của host, thay vì để host mở một workspace mới cho nó (D99). Không đi cùng `parentId`.
   * Workspace không còn dùng được (không tồn tại, hoặc đã bị archive) thì tạo phiên bị từ chối với `target_not_found`.
   */
  workspaceId?: string;
}

/** Một dự án của host: một thư mục gốc mà người đã mở trong app của host, hoặc một phiên từng chạy ở đó. */
export interface HostProject {
  id: string;
  name: string;
  root: string;
  /** Ví dụ với Paseo: `git`, `non_git`, `directory`. */
  kind: string;
}

/** Một workspace của host: chỗ một phiên gốc và các phiên con cùng thư mục của nó hiện ra với người trong app của host. */
export interface HostWorkspace {
  id: string;
  /** Tên người thấy: tên đã được đặt, hoặc tên host tự suy ra. */
  title: string;
  directory: string;
  /** Ví dụ với Paseo: `directory`, `local_checkout`, `worktree`. */
  kind: string;
  /** Dự án của host chứa workspace này: host gom workspace theo thư mục gốc. */
  project: HostProject;
}

/** Một host khác mà host này đã đăng ký và gọi sang được: một chặng, một chiều (bên kia không gọi ngược lại được). */
export interface HostPeer {
  serverId: string;
  /** Tên người đặt cho nó lúc đăng ký ở host này. */
  label: string;
  /** Lúc hỏi, host này có đang nối được tới nó không. */
  online: boolean;
}

export interface HostDirectory {
  /** Host này. `serverId` bền qua khởi động lại. */
  self: { serverId: string };
  hosts: HostPeer[];
}

/** Một workspace và các ghi chú trên nó: bản đồ khoá sang giá trị JSON mà host giữ hộ và không bao giờ đọc. */
export interface WorkspaceNotes {
  id: string;
  directory: string;
  notes: Record<string, unknown>;
}

/**
 * Cách giao tin khi phiên đang chạy một lượt (phiên rảnh thì cả ba đều mở lượt mới):
 * - `queue`: chờ lượt hiện tại xong.
 * - `steer`: chèn vào lượt hiện tại.
 * - `interrupt`: huỷ lượt hiện tại, mở lượt mới.
 */
export type DeliveryBehavior = "queue" | "steer" | "interrupt";

export interface Delivery {
  /**
   * Cùng `messageId` không bị giao trùng. Sau khi host khởi động lại, id cũ bị
   * bỏ qua lặng lẽ, nên mỗi lần gửi lại phải dùng id mới (ví dụ `msg_1.1`, `msg_1.2`).
   */
  messageId: string;
  text: string;
  behavior: DeliveryBehavior;
}

/** `"unknown"`: hết hạn chờ mà host chưa xác nhận. Không phải thất bại. */
export interface DeliveryAck {
  accepted: true | "unknown";
}

export type TurnOutcome =
  | { kind: "completed" }
  | { kind: "failed"; error: string }
  | { kind: "canceled" };

export interface TurnUsage {
  /** Token vào, không gồm phần đọc từ cache. */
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
      /** Lượt vừa kết thúc, khớp với `TranscriptEntry.turnId`. `null`: host không cho biết. */
      turnId: string | null;
      usage: TurnUsage | null;
    };

export interface TranscriptEntry {
  /** `tool`: một lời gọi tool; `text` là tên tool. */
  role: "user" | "assistant" | "tool";
  text: string;
  /**
   * Lượt đã nhận mục này. Host chỉ giữ giá trị này trong bộ nhớ: sau khi host khởi động lại,
   * mọi mục cũ đều là `null`. Tin chưa từng tới agent cũng là `null`. Xem `wasProcessed`.
   */
  turnId: string | null;
  /** Mục `user` này do một agent khác gửi qua host, không phải do người gõ. */
  viaAgent?: boolean;
}

export interface TurnWait {
  /** `timeout`: hết hạn chờ, lượt có thể vẫn đang chạy. */
  status: "idle" | "error" | "permission" | "timeout";
  lastMessage: string | null;
}

export interface ProviderCapabilities {
  mcpServers: boolean;
  preapproveMcpTools: boolean;
  permissionRequests: boolean;
  /** Giới hạn được tool gốc của agent theo `SessionSpec.capabilities`. */
  restrictCapabilities: boolean;
  /** Thay được system prompt gốc thay vì chỉ nối thêm. */
  replaceSystemPrompt: boolean;
  /** Chạy được không người trực (`SessionSpec.unattended`). */
  unattended: boolean;
  /**
   * Token được báo ở đâu:
   * - `turn`: `turn_ended.usage` là của riêng lượt vừa xong (Claude).
   * - `session`: sự kiện không mang token; `HostSession.usage` là tổng của cả phiên và tới trễ sau lượt (Pi).
   * - `none`: không đo được.
   */
  usage: "turn" | "session" | "none";
}

/** Một model host chạy được cho một provider. */
export interface HostModel {
  /** Phần sau tên provider. Ví dụ với `pi/zai/glm-5.3-flash` là `zai/glm-5.3-flash`. */
  id: string;
  aliases: string[];
  /** Các mức suy luận model nhận; rỗng: model không có lựa chọn này. */
  thinking: string[];
}

export interface HostInfo {
  host: string;
  version: string | null;
}

/** Ranh giới duy nhất giữa tropero và nơi agent chạy. Hành vi được khoá bằng `defineHostContract`. */
export interface HostAdapter {
  connect(): Promise<void>;
  close(): Promise<void>;
  info(): HostInfo;
  isConnected(): boolean;
  /** Số đo nội bộ để theo dõi khi chạy lâu, ví dụ `{ trackedTimelines: 3 }`. */
  diagnostics?(): Record<string, number>;

  /** Sự kiện chỉ là tín hiệu sớm: host không phát lại sự kiện đã lỡ. */
  subscribe(listener: (event: HostEvent) => void): () => void;

  capabilities(provider: string): ProviderCapabilities;
  /** Các model host chạy được cho một provider (`claude`, `pi`), hỏi lúc chạy vì danh sách đổi theo bản cài. */
  listModels(provider: string): Promise<HostModel[]>;

  createSession(spec: SessionSpec): Promise<HostSession>;
  /** `null`: host khẳng định phiên không tồn tại. Không xác định được thì ném `host_unavailable`. */
  getSession(id: HostSessionId): Promise<HostSession | null>;
  /** Các phiên chưa bị dừng hẳn, kể cả phiên do một agent tự tạo ở nền. */
  listSessions(): Promise<HostSession[]>;

  /** Mọi dự án host biết. Host không quét đĩa: thư mục chưa ai mở thì không có ở đây. */
  listProjects(): Promise<HostProject[]>;
  /** Các workspace chưa bị archive. */
  listWorkspaces(): Promise<HostWorkspace[]>;
  /** Đặt tên người thấy của một workspace. Workspace không tồn tại thì ném `target_not_found`. */
  renameWorkspace(id: string, title: string): Promise<void>;

  /** Host này là ai, và nó gọi sang được những host nào. */
  directory(): Promise<HostDirectory>;
  /**
   * Mở một workspace không có phiên nào ở một thư mục của host này, mang tên `title`. Ở đó đã có workspace (kể cả đã bị archive)
   * thì trả đúng cái đó, còn nguyên ghi chú: gọi lại bao nhiêu lần cũng được.
   */
  openWorkspace(directory: string, title: string): Promise<WorkspaceNotes>;
  /**
   * Ba phép dưới đây chạy trên host này, hoặc khi có `server` thì trên host đã đăng ký mang `serverId` đó. `server` chưa đăng ký:
   * `target_not_found`. Không nối được tới nó: `host_unavailable`, và với phép ghi thì không biết ghi đã áp hay chưa.
   *
   * Đọc một workspace. `null`: host khẳng định không có, hoặc nó đã bị archive.
   */
  readWorkspace(id: string, server?: string): Promise<WorkspaceNotes | null>;
  /** Các workspace chưa bị archive có ghi chú mang khoá `key`. */
  findWorkspaces(key: string, server?: string): Promise<WorkspaceNotes[]>;
  /**
   * Vá ghi chú của một workspace: mỗi khoá trong `patch` được thay cả giá trị, `null` thì khoá bị xoá, khoá không nêu giữ nguyên.
   * Hai bên vá hai khoá khác nhau cùng lúc thì không bên nào mất gì. Một lời gọi áp trọn hoặc không áp gì.
   */
  patchWorkspace(id: string, patch: Record<string, unknown>, server?: string): Promise<void>;

  deliver(id: HostSessionId, delivery: Delivery, options?: { timeoutMs?: number }): Promise<DeliveryAck>;
  waitForTurn(id: HostSessionId, timeoutMs: number): Promise<TurnWait>;
  /** Huỷ lượt đang chạy, giữ phiên. */
  cancelTurn(id: HostSessionId): Promise<void>;
  /**
   * Dừng hẳn: huỷ lượt, thu hồi tiến trình, gỡ khỏi danh sách. Các phiên con (`parentId`) còn gắn với nó và chạy cùng thư mục
   * bị dừng theo. Phiên con chạy ở thư mục khác thì không chắc (Paseo 0.18.2 để nó sống): ai cần nó dừng thì tự dừng nó.
   */
  terminate(id: HostSessionId): Promise<void>;
  /** Cắt một phiên khỏi phiên cha trên host: cha bị dừng thì phiên này không bị dừng theo. Phiên không có cha thì không đổi gì. */
  detach(id: HostSessionId): Promise<void>;

  /** Các mục gần nhất, cũ trước mới sau. */
  readTranscript(id: HostSessionId, options?: { limit?: number }): Promise<TranscriptEntry[]>;
  readLastTurn(id: HostSessionId): Promise<TranscriptEntry[]>;
  /**
   * Dấu rẻ cho biết phiên có thêm bước nào từ lần hỏi trước không: giá trị đổi nghĩa là có. Không so thứ tự được.
   * `null`: phiên chưa có bước nào.
   */
  progressMark(id: HostSessionId): Promise<string | null>;
}

export function assistantText(entries: TranscriptEntry[]): string {
  return entries.filter((entry) => entry.role === "assistant").map((entry) => entry.text).join("");
}

/**
 * Câu trả lời cuối của một lượt: phần assistant sau lời gọi tool cuối cùng.
 * Ví dụ `[user, assistant "Let me look", tool, assistant "Done: …"]` → `"Done: …"`.
 */
export function finalMessage(entries: TranscriptEntry[]): string {
  let start = entries.length;
  while (start > 0 && entries[start - 1]?.role === "assistant") start--;
  return entries.slice(start).map((entry) => entry.text).join("").trim();
}

/** `details` của lỗi `host_unavailable` khi lời gọi bị chặn trước lúc gửi bất cứ thứ gì cho host. */
export const NEVER_SENT = { reachedHost: false } as const;

/** Lỗi này có chắc chắn xảy ra trước khi lời gọi rời tiến trình không. Khi đó thử lại không thể gây tác dụng hai lần. */
export function neverSent(error: unknown): boolean {
  return isTroperoError(error) && error.category === "host_unavailable" && (error.details as { reachedHost?: unknown } | null)?.reachedHost === false;
}

/**
 * Mục user ở vị trí `index` đã thật sự vào một lượt chưa: nó có `turnId`, hoặc ngay sau nó là đầu ra của agent.
 * Ví dụ sau khi host khởi động lại: `[user(null), assistant(null)]` → đã xử lý; `[user(null)]` hay `[user(null), user]` → chưa.
 */
export function wasProcessed(entries: TranscriptEntry[], index: number): boolean {
  const entry = entries[index];
  if (!entry || entry.role !== "user") return false;
  const next = entries[index + 1];
  return entry.turnId !== null || (next !== undefined && next.role !== "user");
}

import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TroperoError } from "@tropero/core";

/** Provider có room. Provider khác chạy với cấu hình mặc định của máy. */
export const ROOM_PROVIDERS = ["claude", "pi"] as const;
export type RoomProvider = (typeof ROOM_PROVIDERS)[number];

/**
 * - `room`: room có đăng nhập riêng.
 * - `shared`: room mượn đăng nhập của máy; mọi thứ khác vẫn tách riêng.
 * - `missing`: không có đăng nhập nào dùng được; agent sẽ lỗi ở lượt đầu.
 */
export type RoomLogin = "room" | "shared" | "missing";

/** Biến môi trường mà mục `tropero` trong `mcp.json` của room Pi đọc token của phiên từ đó (D109). */
export const MCP_TOKEN_ENV = "TROPERO_MCP_TOKEN";

export interface Room {
  provider: RoomProvider;
  /** Thư mục cấu hình của agent, ví dụ `~/.tropero/rooms/claude`. */
  dir: string;
  /** Biến môi trường gắn vào mọi phiên của provider này. Chỉ chứa đường dẫn và cờ, không bao giờ chứa bí mật. */
  env: Record<string, string>;
  /** Cấu hình gốc của provider áp cho mọi phiên trong room (`SessionSpec.providerSettings`). */
  settings?: Record<string, unknown>;
  /** Room đọc token MCP của từng phiên từ biến môi trường này; không có: token chỉ đi theo cấu hình phiên của host. */
  mcpTokenEnv?: string;
  login: RoomLogin;
  /** Điều người dùng nên biết về room này. */
  notes: string[];
}

export interface RoomsOptions {
  /** Thư mục dữ liệu của tropero; room nằm ở `<home>/rooms/<provider>`. */
  home: string;
  env?: NodeJS.ProcessEnv;
  /** Server MCP của tropero. Có thì room Pi khai nó trong `mcp.json` để model thấy tool mà không phải tìm (D109). */
  mcp?: { name: string; url: string };
  /** Thư mục nhà của người dùng; kiểm thử thay bằng thư mục tạm. */
  userHome?: string;
  /** Hỏi `claude auth status` trong room. Kiểm thử thay bằng hàm giả. */
  claudeLoggedIn?: (env: Record<string, string>) => boolean | null | Promise<boolean | null>;
  /** Kết quả dò đăng nhập của Claude được dùng lại trong chừng này. */
  cacheMs?: number;
  now?: () => number;
}

export const roomDir = (home: string, provider: RoomProvider): string => path.join(home, "rooms", provider);

export function isRoomProvider(provider: string): provider is RoomProvider {
  return (ROOM_PROVIDERS as readonly string[]).includes(provider);
}

/** `true`/`false` theo `claude auth status`; `null` nếu không chạy được lệnh. Không chặn vòng sự kiện. */
function askClaude(env: Record<string, string>): Promise<boolean | null> {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  // Không để biến của tiến trình này lẫn vào phép dò: chỉ `env` quyết định Claude Code đọc đăng nhập ở đâu.
  delete merged.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  return new Promise((resolve) => {
    execFile("claude", ["auth", "status"], { env: { ...merged, ...env }, encoding: "utf8", timeout: 10_000 }, (_error, stdout) => {
      // `claude auth status` thoát với mã khác 0 khi chưa đăng nhập nhưng vẫn in JSON: đọc stdout trước.
      try {
        resolve((JSON.parse(stdout) as { loggedIn?: unknown }).loggedIn === true);
      } catch {
        resolve(null);
      }
    });
  });
}

const isSymlink = (file: string): boolean => {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * Room của từng provider: thư mục cấu hình riêng cho các agent do tropero khởi chạy, tách khỏi
 * `~/.claude` và `~/.pi/agent` của người dùng. `CLAUDE.md`, hook, skill, plugin, extension, MCP server
 * và bộ nhớ của người dùng không vào room; thứ duy nhất có thể mượn từ máy là đăng nhập.
 *
 * Người dùng được sửa mọi thứ trong room (ví dụ thêm `CLAUDE.md` áp cho mọi agent của tropero);
 * lớp này chỉ tạo thư mục và liên kết đăng nhập, không ghi đè gì. Thứ tropero tự ghi vào room chỉ có:
 * các playbook `skills/tropero-*`, do daemon ghi lại ở mỗi lần khởi động, và mục của chính nó trong
 * `mcp.json` của room Pi (D109).
 */
export class Rooms {
  private readonly options: RoomsOptions;
  private readonly userHome: string;
  /** Giữ cả phép dò đang chạy: nhiều phiên tạo cùng lúc dùng chung một lần gọi `claude auth status`. */
  private readonly cache = new Map<string, { at: number; value: Promise<boolean | null> }>();

  constructor(options: RoomsOptions) {
    this.options = options;
    this.userHome = options.userHome ?? os.homedir();
  }

  /** Room của một provider, tạo nếu chưa có. `provider` có thể kèm model: `claude/claude-haiku-5-5`. */
  async prepare(provider: string): Promise<Room | null> {
    const family = provider.split("/")[0] ?? "";
    if (!isRoomProvider(family)) return null;
    const dir = roomDir(this.options.home, family);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return family === "claude" ? this.claude(dir) : this.pi(dir);
  }

  /** Mọi room, để hiển thị. */
  async all(): Promise<Room[]> {
    return Promise.all(ROOM_PROVIDERS.map(async (provider) => (await this.prepare(provider)) as Room));
  }

  /** Phần của room gắn vào một phiên sắp tạo; `null` nếu provider không có room. */
  async launchFor(provider: string): Promise<{ env: Record<string, string>; providerSettings?: Record<string, unknown>; mcpTokenEnv?: string } | null> {
    const room = await this.prepare(provider);
    if (!room) return null;
    return { env: room.env, ...(room.settings ? { providerSettings: room.settings } : {}), ...(room.mcpTokenEnv ? { mcpTokenEnv: room.mcpTokenEnv } : {}) };
  }

  /**
   * Claude Code cất đăng nhập theo thư mục cấu hình, nên room mới chưa có đăng nhập.
   * Room đã `claude auth login` thì dùng đăng nhập đó. Chưa thì đặt `CLAUDE_SECURESTORAGE_CONFIG_DIR` rỗng,
   * để Claude Code đọc đăng nhập mặc định của máy trong khi mọi cấu hình khác vẫn nằm ở room.
   * Biến này không có trong tài liệu của Claude Code: đo trên 2.1.317 (macOS); bản khác có thể bỏ nó.
   */
  private async claude(dir: string): Promise<Room> {
    const base = { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
    // Claude Code đọc `.claude/CLAUDE.md` của mọi thư mục cha của dự án. Dự án nằm dưới thư mục nhà
    // thì `~/.claude/CLAUDE.md` và `~/.claude/rules/` của người dùng lọt vào theo đường đó: loại hẳn ra.
    const userDir = path.resolve((this.options.env ?? process.env).CLAUDE_CONFIG_DIR ?? path.join(this.userHome, ".claude"));
    const settings = userDir === path.resolve(dir) ? undefined : { claudeMdExcludes: [`${userDir}/**`] };
    const room = (env: Record<string, string>, login: RoomLogin, notes: string[]): Room => ({ provider: "claude", dir, env, login, notes, ...(settings ? { settings } : {}) });
    const shared = { ...base, CLAUDE_SECURESTORAGE_CONFIG_DIR: "" };
    const own = await this.claudeLoggedIn("own", base);
    if (own === true) return room(base, "room", []);
    const borrowed = await this.claudeLoggedIn("shared", shared);
    if (borrowed === false) {
      return room(shared, "missing", ['Claude Code is not logged in. Run "tropero room login claude", or log in to Claude Code as usual.']);
    }
    const notes = ["Uses this machine's Claude Code login through an undocumented Claude Code variable. Run \"tropero room login claude\" to give the room its own login."];
    if (borrowed === null) notes.push('Could not run "claude auth status" to check the login.');
    return room(shared, "shared", notes);
  }

  private claudeLoggedIn(key: string, env: Record<string, string>): Promise<boolean | null> {
    const now = (this.options.now ?? Date.now)();
    const cached = this.cache.get(key);
    if (cached && now - cached.at < (this.options.cacheMs ?? 60_000)) return cached.value;
    const value = Promise.resolve()
      .then(() => (this.options.claudeLoggedIn ?? askClaude)(env))
      .catch(() => null);
    this.cache.set(key, { at: now, value });
    return value;
  }

  /**
   * Pi cất khoá trong `<agent-dir>/auth.json` và endpoint tự khai trong `models.json`.
   * Room chưa có file riêng thì liên kết tới file của người dùng (Pi hỗ trợ `auth.json` là symlink);
   * `settings.json`, extension, skill, prompt và phiên thì luôn là của room.
   */
  private pi(dir: string): Room {
    const env = this.options.env ?? process.env;
    const source = env.PI_CODING_AGENT_DIR ? path.resolve(env.PI_CODING_AGENT_DIR) : path.join(this.userHome, ".pi", "agent");
    const notes: string[] = [];
    if (path.resolve(source) !== path.resolve(dir)) {
      for (const name of ["auth.json", "models.json"]) {
        const target = path.join(dir, name);
        if (existsSync(target) || isSymlink(target) || !existsSync(path.join(source, name))) continue;
        try {
          symlinkSync(path.join(source, name), target);
        } catch (error) {
          notes.push(`Could not link ${name} from ${source}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    const auth = path.join(dir, "auth.json");
    const login: RoomLogin = !existsSync(auth) ? "missing" : isSymlink(auth) ? "shared" : "room";
    if (login === "shared") notes.push(`Uses the Pi credentials in ${source}. Run "tropero room login pi <provider>" to give the room its own.`);
    if (login === "missing") notes.push('No saved Pi credentials. Run "tropero room login pi <provider>", or provide the provider\'s API key in the environment of the agent host.');
    const declared = this.options.mcp ? declareMcp(dir, this.options.mcp, notes) : false;
    return { provider: "pi", dir, env: { PI_CODING_AGENT_DIR: dir }, login, notes, ...(declared ? { mcpTokenEnv: MCP_TOKEN_ENV } : {}) };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Ghi mục của tropero vào `mcp.json` của room Pi, giữ nguyên mọi thứ khác trong file.
 * Pi mặc định không khai tool MCP cho model (`codemode`); mục có `exposure: "direct"` trong file thắng bản
 * host đăng ký cho phiên, và token của phiên được đọc từ môi trường (đo trên Pi 1.7.0 và Paseo 0.18.2).
 * Trả `false` khi file đang có không đọc được: không ghi đè thứ người đã sửa.
 */
function declareMcp(dir: string, mcp: { name: string; url: string }, notes: string[]): boolean {
  const file = path.join(dir, "mcp.json");
  let config: Record<string, unknown> = {};
  let before: string | null = null;
  if (existsSync(file)) {
    try {
      before = readFileSync(file, "utf8");
      const parsed: unknown = JSON.parse(before);
      if (!isRecord(parsed)) throw new Error("it is not a JSON object");
      config = parsed;
    } catch (error) {
      notes.push(`Could not read ${file} (${error instanceof Error ? error.message : String(error)}), so it was left as it is: Pi agents reach tropero's tools through code mode only. Fix or remove the file.`);
      return false;
    }
  }
  const entry = { url: mcp.url, headers: { Authorization: `Bearer \${${MCP_TOKEN_ENV}}` }, exposure: "direct" };
  const after = `${JSON.stringify({ ...config, mcpServers: { ...(isRecord(config.mcpServers) ? config.mcpServers : {}), [mcp.name]: entry } }, null, 2)}\n`;
  if (after === before) return true;
  try {
    // Ghi qua file tạm: một phiên Pi đang khởi động không đọc phải nửa file.
    writeFileSync(`${file}.tmp`, after, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    return true;
  } catch (error) {
    notes.push(`Could not write ${file} (${error instanceof Error ? error.message : String(error)}): Pi agents reach tropero's tools through code mode only.`);
    return false;
  }
}

/**
 * Lệnh đăng nhập của chính agent, chạy trong room. tropero không chạm vào thông tin đăng nhập:
 * người dùng hoàn tất đăng nhập trong chương trình của agent.
 * Ví dụ `loginCommand(home, "pi", ["zai"])` → `pi auth login zai` với `PI_CODING_AGENT_DIR` trỏ vào room.
 */
export function loginCommand(home: string, provider: string, extra: string[] = []): { command: string; args: string[]; env: Record<string, string>; dir: string } {
  if (!isRoomProvider(provider)) {
    throw new TroperoError({
      category: "invalid_request",
      operation: "rooms.login",
      message: `There is no room for "${provider}".`,
      nextAction: `Use one of: ${ROOM_PROVIDERS.join(", ")}.`,
    });
  }
  const dir = roomDir(home, provider);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (provider === "claude") return { command: "claude", args: ["auth", "login", ...extra], env: { CLAUDE_CONFIG_DIR: dir }, dir };
  if (extra.length === 0) {
    throw new TroperoError({
      category: "invalid_request",
      operation: "rooms.login",
      message: "Pi needs the name of the model provider to log in to.",
      nextAction: 'For example: "tropero room login pi zai".',
    });
  }
  // Gỡ liên kết tới file của người dùng, để lần đăng nhập này ghi vào room chứ không ghi đè file gốc.
  const auth = path.join(dir, "auth.json");
  if (isSymlink(auth)) unlinkSync(auth);
  return { command: "pi", args: ["auth", "login", ...extra], env: { PI_CODING_AGENT_DIR: dir }, dir };
}

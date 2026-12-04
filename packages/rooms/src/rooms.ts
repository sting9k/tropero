import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TroperoError } from "@tropero/core";

/** Providers that have a room. Any other provider runs with the machine's default configuration. */
export const ROOM_PROVIDERS = ["claude", "pi"] as const;
export type RoomProvider = (typeof ROOM_PROVIDERS)[number];

/**
 * - `room`: the room has its own login.
 * - `shared`: the room borrows the machine's login; everything else stays separate.
 * - `missing`: no usable login; an agent will fail on its first turn.
 */
export type RoomLogin = "room" | "shared" | "missing";

export const MCP_TOKEN_ENV = "TROPERO_MCP_TOKEN";

export interface Room {
  provider: RoomProvider;
  dir: string;
  /** Paths and flags only, never a secret. */
  env: Record<string, string>;
  settings?: Record<string, unknown>;
  mcpTokenEnv?: string;
  login: RoomLogin;
  notes: string[];
}

export interface RoomsOptions {
  home: string;
  env?: NodeJS.ProcessEnv;
  mcp?: { name: string; url: string };
  userHome?: string;
  claudeLoggedIn?: (env: Record<string, string>) => boolean | null | Promise<boolean | null>;
  cacheMs?: number;
  now?: () => number;
}

export const roomDir = (home: string, provider: RoomProvider): string => path.join(home, "rooms", provider);

export function isRoomProvider(provider: string): provider is RoomProvider {
  return (ROOM_PROVIDERS as readonly string[]).includes(provider);
}

/** `null`: `claude auth status` could not run. */
function askClaude(env: Record<string, string>): Promise<boolean | null> {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  // Keep this process's own variable out of the check: only `env` decides where Claude Code reads the login.
  delete merged.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  return new Promise((resolve) => {
    execFile("claude", ["auth", "status"], { env: { ...merged, ...env }, encoding: "utf8", timeout: 10_000 }, (_error, stdout) => {
      // `claude auth status` exits non-zero when not logged in but still prints JSON: read stdout first.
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
 * A configuration directory of its own for the agents tropero starts, apart from the user's `~/.claude` and `~/.pi/agent` (D14).
 * Nothing of the user's configuration enters a room; only the login can be borrowed from the machine.
 *
 * The user may edit anything in a room, and this class overwrites nothing. tropero writes only the `skills/tropero-*`
 * playbooks, at each start of the daemon, and its own entry in the `mcp.json` of the Pi room (D109).
 */
export class Rooms {
  private readonly options: RoomsOptions;
  private readonly userHome: string;
  private readonly cache = new Map<string, { at: number; value: Promise<boolean | null> }>();

  constructor(options: RoomsOptions) {
    this.options = options;
    this.userHome = options.userHome ?? os.homedir();
  }

  /** `provider` may carry a model: `claude/claude-haiku-5-5`. */
  async prepare(provider: string): Promise<Room | null> {
    const family = provider.split("/")[0] ?? "";
    if (!isRoomProvider(family)) return null;
    const dir = roomDir(this.options.home, family);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return family === "claude" ? this.claude(dir) : this.pi(dir);
  }

  async all(): Promise<Room[]> {
    return Promise.all(ROOM_PROVIDERS.map(async (provider) => (await this.prepare(provider)) as Room));
  }

  /** `null`: the provider has no room. */
  async launchFor(provider: string): Promise<{ env: Record<string, string>; providerSettings?: Record<string, unknown>; mcpTokenEnv?: string } | null> {
    const room = await this.prepare(provider);
    if (!room) return null;
    return { env: room.env, ...(room.settings ? { providerSettings: room.settings } : {}), ...(room.mcpTokenEnv ? { mcpTokenEnv: room.mcpTokenEnv } : {}) };
  }

  /**
   * Claude Code keeps the login per configuration directory, so a new room has none.
   * A room where `claude auth login` was run uses that login. Otherwise `CLAUDE_SECURESTORAGE_CONFIG_DIR` is set to empty,
   * so Claude Code reads the machine's default login while all other configuration stays in the room.
   * The variable is not in Claude Code's documentation: measured on 2.1.317 (macOS); another version may drop it.
   */
  private async claude(dir: string): Promise<Room> {
    const base = { CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
    // Claude Code reads `.claude/CLAUDE.md` of every parent directory of the project. For a project under the home directory,
    // the user's `~/.claude/CLAUDE.md` and `~/.claude/rules/` would come in that way: exclude them outright.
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
   * Pi keeps keys in `<agent-dir>/auth.json` and self-declared endpoints in `models.json`.
   * A room without its own file links to the user's (Pi accepts `auth.json` as a symlink);
   * `settings.json`, extensions, skills, prompts and sessions are always the room's own.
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
 * Writes tropero's entry into the `mcp.json` of the Pi room and keeps everything else in the file.
 * By default Pi does not declare MCP tools to the model (`codemode`); an entry with `exposure: "direct"` in the file wins over
 * the one the host registers for the session, and the session's token is read from the environment (measured on Pi 1.7.0 and Paseo 0.18.2).
 * Returns `false` when the existing file cannot be read: what the person edited is not overwritten.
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
    // Written through a temporary file: a Pi session that is starting never reads half a file.
    writeFileSync(`${file}.tmp`, after, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    return true;
  } catch (error) {
    notes.push(`Could not write ${file} (${error instanceof Error ? error.message : String(error)}): Pi agents reach tropero's tools through code mode only.`);
    return false;
  }
}

/** tropero does not touch credentials: the user completes the login in the agent's own program, run in the room. */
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
  // Remove the link to the user's file, so this login writes into the room and does not overwrite the original.
  const auth = path.join(dir, "auth.json");
  if (isSymlink(auth)) unlinkSync(auth);
  return { command: "pi", args: ["auth", "login", ...extra], env: { PI_CODING_AGENT_DIR: dir }, dir };
}

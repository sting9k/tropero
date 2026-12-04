import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TroperoError } from "@tropero/core";
import { DEFAULT_HEALTH_EVERY_MS, DEFAULT_LIMITS, LEAD_MODES, MAX_CANDIDATES, type OrchestratorLimits } from "@tropero/orchestrator";

export const DEFAULT_PASEO_URL = "ws://127.0.0.1:6767/ws";
export const DEFAULT_PORT = 6810;
export const DEFAULT_MAX_RSS_MB = 1536;

/**
 * - `seconds`: the file has seconds, the code uses milliseconds. For example `1800` → `1_800_000`.
 * - `secondsList`: for example `[300, 600]`, or `"300,600"` from an environment variable.
 * - `models`: `provider/model` names, for example `["claude/claude-opus-5-5"]`, or `"claude/claude-opus-5-5,pi/zai/glm-5.3-flash"`.
 */
type Kind = "string" | "boolean" | "integer" | "ratio" | "seconds" | "secondsList" | "models";

export interface Setting {
  key: string;
  kind: Kind;
  fallback: unknown;
  describe: string;
  env?: string;
  min?: number;
  max?: number;
  choices?: readonly string[];
}

type LimitRow = [name: string, limit: keyof OrchestratorLimits, kind: Kind, describe: string, env?: string | null, min?: number];

/**
 * Each orchestrator limit has exactly one `limits.*` key; a key ending in `Seconds` maps to a limit ending in `Ms`.
 * A key where 0 does not mean "off" has a minimum: `batchMaxResults: 0` would leave every result stuck with no error.
 */
const LIMITS: LimitRow[] = [
  ["maxActiveAgents", "maxActiveAgents", "integer", "Agents one owner may run at the same time", null, 1],
  ["maxAgentDepth", "maxAgentDepth", "integer", "Levels below a Lead: 2 is Lead, agent, agent's agent", null, 1],
  ["maxTreeAgents", "maxTreeAgents", "integer", "Agents open at once under one Lead", null, 1],
  ["maxDelegationsPerTask", "maxDelegationsPerTask", "integer", "Delegations an agent may make within one task"],
  ["maxResumes", "maxResumes", "integer", "Times one agent session may be continued"],
  ["maxOpenAssignments", "maxOpenAssignments", "integer", "Pieces of work a Manager may have open in one project at the same time, each with a Lead and a worktree of its own", null, 1],
  ["submitMaxReturns", "submitMaxReturns", "integer", "Times in a row a Lead's submitted branch may be sent back before its Manager is told", null, 1],
  ["idleReportSeconds", "idleReportSeconds", "integer", "Time a Lead with work from a Manager may sit idle, with no agent at work and nothing submitted, before the Manager is told; 0 turns the report off"],
  ["taskMaxTurns", "taskMaxTurns", "integer", "Turns one task may take; 0 turns the limit off"],
  ["taskMaxTokens", "taskMaxTokens", "integer", "Input plus output tokens one task may use; 0 turns the limit off"],
  ["taskMaxWallSeconds", "taskMaxWallMs", "seconds", "Time one task may take, not counting waits for its owner; 0 turns the limit off"],
  ["treeMaxTokens", "treeMaxTokens", "integer", "Input plus output tokens a Lead and all of its agents may use together; 0 turns the limit off"],
  ["environmentTokensPerDay", "environmentTokensPerDay", "integer", "Input plus output tokens all sessions together may use in one day, by this machine's clock; at the limit no new work is taken until midnight. 0 turns the limit off"],
  ["budgetWarnRatio", "budgetWarnRatio", "ratio", "Share of a limit at which the owner is warned", null, 0.01],
  ["stalledAfterSeconds", "stalledAfterMs", "seconds", "A running agent with no new step for this long is reported; 0 turns it off"],
  ["repeatNoteAt", "repeatNoteAt", "integer", "Identical tool calls in a row before the agent is told", null, 1],
  ["repeatAlertAt", "repeatAlertAt", "integer", "Identical tool calls in a row before the owner is told", null, 1],
  ["maxReportNudges", "maxReportNudges", "integer", "Reminders to report before a task is recorded as failed"],
  ["maxQuestionsPerTask", "maxQuestionsPerTask", "integer", "Questions an agent may ask its owner within one task"],
  ["maxNotesPerTask", "maxNotesPerTask", "integer", "Notes an agent may send its owner within one task"],
  ["questionRemindAfterSeconds", "questionRemindAfterMs", "secondsList", "Waits before each reminder of an unanswered question", "TROPERO_QUESTION_REMIND_SECONDS"],
  ["questionEscalateAfterSeconds", "questionEscalateAfterMs", "seconds", "Wait before an unanswered question moves one level up; 0 asks no level and brings it to you after the reminders", "TROPERO_QUESTION_ESCALATE_SECONDS"],
  ["humanRepeatSeconds", "humanRepeatMs", "seconds", "First wait before you are told again about something still waiting for you; each later wait is twice as long, up to a day", null, 1],
  ["intentMaxChars", "intentMaxChars", "integer", "Characters of your own words copied into each assignment; 0 stops copying them"],
  ["intentStoreChars", "intentStoreChars", "integer", "Characters of your own words kept for agents to read back", null, 1],
  ["resultMaxChars", "resultMaxChars", "integer", "Characters of one result shown to its owner; the full text stays readable by ref", null, 1],
  ["batchMaxResults", "batchMaxResults", "integer", "Results delivered in one message", null, 1],
  ["evidenceMaxChars", "evidenceMaxChars", "integer", "Characters of evidence shown per acceptance criterion", null, 1],
  ["noticeMaxChars", "noticeMaxChars", "integer", "Characters of one question or note", null, 1],
  ["entryMaxChars", "entryMaxChars", "integer", "Characters of one transcript entry when an agent's work is read", null, 1],
  ["transcriptMaxChars", "transcriptMaxChars", "integer", "Characters of one transcript read", null, 1],
  ["maxAttachments", "maxAttachments", "integer", "Attachments on one assignment"],
  ["attachmentMaxBytes", "attachmentMaxBytes", "integer", "Size of one attached file", null, 1],
  ["attachmentInlineChars", "attachmentInlineChars", "integer", "Characters of an attached result copied into the assignment"],
  ["largeContextTokens", "largeContextTokens", "integer", "Context size at which the owner is advised to start a fresh agent", null, 1],
  ["retireContextTokens", "retireContextTokens", "integer", "Context size above which an agent's session cannot be continued, and at which you are advised to renew a Lead", null, 1],
  ["compactionMinTokens", "compactionMinTokens", "integer", "Smallest context whose halving counts as a compaction", null, 1],
  ["renewNoteWaitSeconds", "renewNoteWaitMs", "seconds", 'How long "tropero renew" waits for the earlier session to write its handoff note'],
  ["deliveryMaxAttempts", "deliveryMaxAttempts", "integer", "Times tropero sends one update to a session without any sign it was read. After that an agent's task ends as failed (undeliverable), and a Lead, Manager or Chief is put in your inbox to renew", null, 1],
  ["mailMaxChars", "mailMaxChars", "integer", "Most characters in one message from a Lead, Manager or Chief to another, and in the text of a trigger's event", null, 1],
  ["mailMaxWaiting", "mailMaxWaiting", "integer", "Messages from one session that may wait unread for another; the next one is refused", null, 1],
  ["mailPerHour", "mailPerHour", "integer", "Messages one session may send to other sessions in an hour", null, 1],
  ["remoteMailNoticeHours", "remoteMailNoticeHours", "integer", "Hours a message to a session on another machine may wait undelivered before its sender is told, once; the message stays queued", null, 1],
  ["askMaxOpen", "askMaxOpen", "integer", "Questions one Manager or Chief may have waiting for you at once; the next one is refused", null, 1],
  ["approvalMaxOpen", "approvalMaxOpen", "integer", "Things one session may have waiting for your approval at once; the next request is refused", null, 1],
  ["approvalExpireHours", "approvalExpireHours", "integer", "Hours a request of a session, or an event of a trigger, waits for your approval before it lapses with nothing done; also how long an event may wait for the agent host, and how long a note about held events stays in the inbox", null, 1],
  ["maxOpenSeats", "maxOpenSeats", "integer", "Leads, Managers and Chiefs open at once, from which a Chief or a trigger can open no further one; your own commands are not limited", null, 1],
  // Under a minute a step could be shorter than the sweep, and the time limit would count too little.
  ["activeStepMaxSeconds", "activeStepMaxMs", "seconds", "Longest gap between two checks of an agent that counts as work; a longer one (the machine asleep) counts as this much. At least 60, so that an ordinary gap between checks counts in full", null, 60],
];

const toFile = (kind: Kind, value: unknown): unknown =>
  kind === "seconds" ? (value as number) / 1000 : kind === "secondsList" ? (value as number[]).map((ms) => ms / 1000) : value;
const fromFile = (kind: Kind, value: unknown): unknown =>
  kind === "seconds" ? (value as number) * 1000 : kind === "secondsList" ? (value as number[]).map((seconds) => seconds * 1000) : value;

export const SETTINGS: Setting[] = [
  { key: "paseoUrl", kind: "string", fallback: DEFAULT_PASEO_URL, env: "TROPERO_PASEO_URL", describe: "Paseo daemon to connect to" },
  { key: "port", kind: "integer", fallback: DEFAULT_PORT, env: "TROPERO_PORT", min: 1, max: 65535, describe: "Port for agent tools and the control API" },
  { key: "notifyCommand", kind: "string", fallback: "", env: "TROPERO_NOTIFY_COMMAND", describe: "Shell command to run when something needs you" },
  { key: "maxRssMb", kind: "integer", fallback: DEFAULT_MAX_RSS_MB, env: "TROPERO_MAX_RSS_MB", min: 1, describe: "Memory limit; above it the daemon stops cleanly and is restarted" },
  { key: "strict", kind: "boolean", fallback: false, describe: "Refuse a delegation when the provider cannot apply part of the agent definition" },
  { key: "rooms", kind: "boolean", fallback: true, describe: "Run agents with tropero's own agent configuration instead of this machine's" },
  { key: "lead.provider", kind: "string", fallback: "", env: "TROPERO_LEAD_PROVIDER", describe: 'Provider and model for "tropero lead", "manager" and "chief" when --provider is not given, for a Lead a Manager gives work to or the Chief opens, and for the Manager a trigger opens; empty: that Lead runs on its Manager\'s provider' },
  { key: "lead.mode", kind: "string", fallback: "flexible", choices: LEAD_MODES, describe: 'Mode for "tropero lead" when --mode is not given, and for a Lead a Manager gives work to: flexible (the Lead may also work itself) or orchestrate (it only reads and delegates)' },
  {
    key: "retention.days",
    kind: "integer",
    fallback: 90,
    min: 0,
    describe: "Days tropero keeps the text of finished work: each task and its report, questions and notes, messages between sessions, and older records of what you said. After that only the outline stays: who gave what to whom, when, the criteria and the status. 0 keeps the text for good",
  },
  {
    key: "attach.providers",
    kind: "string",
    fallback: "claude",
    describe: "With tropero's Paseo plugin installed: providers whose sessions get tropero's tools when you open them yourself in the Paseo app, separated by commas. Such a session becomes a Lead the first time it uses one. Empty: none",
  },
  { key: "peers.enabled", kind: "boolean", fallback: false, describe: "Let Leads write to other Leads, and Managers to other Managers, with list_peers and message_peer" },
  {
    key: "peers.remote",
    kind: "boolean",
    fallback: false,
    describe: "With peers.enabled: let Leads and Managers also write to the Leads and Managers of a tropero on another machine, over the Paseo hosts this machine's Paseo is connected with. Needs the same two settings on the other machine",
  },
  { key: "peers.name", kind: "string", fallback: "", describe: "Name this machine gives itself to tropero on other machines, as in lead-1@name; a machine that registered this one with \"paseo host add --label\" uses that label instead. Empty: a short form of the id of this machine's Paseo" },
  {
    key: "delegate.models",
    kind: "models",
    fallback: [],
    env: "TROPERO_DELEGATE_MODELS",
    describe: "Models a Lead or agent may choose for one delegation, as provider/model; empty means every agent runs on the model of its type",
  },
  {
    key: "delegate.candidates",
    kind: "integer",
    fallback: 1,
    min: 1,
    max: MAX_CANDIDATES,
    describe: "Most agents a Lead may start on one task to compare what they commit; each costs a full agent, and it needs a required gate in the project. 1 turns it off",
  },
  { key: "limits.healthEverySeconds", kind: "seconds", fallback: DEFAULT_HEALTH_EVERY_MS / 1000, min: 1, describe: "How often agents are checked for stalls, compaction and strangers" },
  ...LIMITS.map(
    ([name, limit, kind, describe, env, min]): Setting => ({ key: `limits.${name}`, kind, fallback: toFile(kind, DEFAULT_LIMITS[limit]), describe, ...(env ? { env } : {}), ...(min !== undefined ? { min } : {}) }),
  ),
];

const BY_KEY = new Map(SETTINGS.map((setting) => [setting.key, setting]));

export type Source = "default" | "config.json" | `env ${string}` | `--${string}`;

export interface Config {
  file: string;
  entries: Array<Setting & { value: unknown; source: Source }>;
  get<T = unknown>(key: string): T;
  limits(): Partial<OrchestratorLimits>;
}

export const configFile = (home: string) => path.join(home, "config.json");

function invalid(message: string, nextAction?: string): TroperoError {
  return new TroperoError({ category: "invalid_request", operation: "config", message, ...(nextAction ? { nextAction } : {}) });
}

/** For example `limits.taskMaxTurn` suggests the `limits.*` keys; `prot` suggests the top-level keys. */
function unknownKey(key: string, where: string | null): TroperoError {
  const section = key.includes(".") ? `${key.slice(0, key.indexOf("."))}.` : "";
  const siblings = SETTINGS.map((setting) => setting.key).filter((name) => (section ? name.startsWith(section) : !name.includes(".")));
  const valid = siblings.length > 0 ? siblings : SETTINGS.map((setting) => setting.key);
  return invalid(`Unknown setting "${key}"${where ? ` in ${where}` : ""}.`, `Valid settings here: ${valid.join(", ")}. Run "tropero config" to see every setting and what it does.`);
}

function check(setting: Setting, value: unknown, where: string | null, written: string = JSON.stringify(value)): unknown {
  const bad = (expected: string) => invalid(`Setting "${setting.key}"${where ? ` in ${where}` : ""} must be ${expected}; got ${written}.`);
  const number = (candidate: unknown, whole: boolean) => typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0 && (!whole || Number.isInteger(candidate));
  switch (setting.kind) {
    case "string":
      if (typeof value !== "string") throw bad("a string");
      if (setting.choices && !setting.choices.includes(value)) throw bad(`one of ${setting.choices.join(", ")}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") throw bad("true or false");
      break;
    case "integer":
      if (!number(value, true)) throw bad("a whole number, 0 or more");
      break;
    case "seconds":
      if (!number(value, false)) throw bad("a number of seconds, 0 or more");
      break;
    case "ratio":
      if (!number(value, false) || (value as number) > 1) throw bad("a number from 0 to 1");
      break;
    case "secondsList":
      if (!Array.isArray(value) || !value.every((item) => number(item, false))) throw bad("a list of seconds, such as 300 and 600 (separated by commas on the command line, an array in config.json)");
      break;
    case "models":
      if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && /^[\w.-]+\/[^\s"'[\],]+$/.test(item))) {
        throw bad("a list of provider/model names, such as claude/claude-opus-5-5 and pi/zai/glm-5.3-flash (separated by commas on the command line, an array in config.json)");
      }
      break;
  }
  if (typeof value === "number" && ((setting.min !== undefined && value < setting.min) || (setting.max !== undefined && value > setting.max))) {
    throw bad(setting.max !== undefined ? `from ${setting.min ?? 0} to ${setting.max}` : `${setting.min} or more`);
  }
  return value;
}

/** For example `"300,600"` → `[300, 600]`. */
export function parseText(setting: Setting, text: string, where: string | null): unknown {
  const raw = text.trim();
  const value =
    setting.kind === "string"
      ? text
      : setting.kind === "boolean"
        ? raw === "true" || (raw === "false" ? false : raw)
        : setting.kind === "secondsList"
          ? raw.split(",").map((part) => (part.trim() === "" ? Number.NaN : Number(part.trim())))
          : setting.kind === "models"
            ? raw.split(",").map((part) => part.trim()).filter((part) => part !== "")
          : raw === ""
            ? raw
            : Number(raw);
  return check(setting, value, where, JSON.stringify(text));
}

/** `{"limits": {"taskMaxTurns": 80}}` → `[["limits.taskMaxTurns", 80]]`. An array is a value, not a branch. */
function flatten(node: Record<string, unknown>, prefix = ""): Array<[string, unknown]> {
  return Object.entries(node).flatMap(([name, value]): Array<[string, unknown]> =>
    value !== null && typeof value === "object" && !Array.isArray(value) && !BY_KEY.has(prefix + name)
      ? flatten(value as Record<string, unknown>, `${prefix}${name}.`)
      : [[prefix + name, value]],
  );
}

function readFile(file: string): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw invalid(`Could not read ${file}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw invalid(`${file} is not valid JSON: ${(error as Error).message}`, "Fix the file, or remove it to go back to the defaults.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid(`${file} must hold one JSON object, for example {"port": 6810}.`);
  return parsed as Record<string, unknown>;
}

/**
 * Defaults, then `config.json`, then environment variables, then `flags`. An unknown key or a value of the wrong type is an error:
 * a misspelt limit must not silently fall back to its default.
 */
export function loadConfig(home: string, env: NodeJS.ProcessEnv = process.env, flags: Record<string, { text: string; flag: string }> = {}): Config {
  const file = configFile(home);
  const stored = new Map<string, unknown>();
  for (const [key, value] of flatten(readFile(file))) {
    const setting = BY_KEY.get(key);
    if (!setting) throw unknownKey(key, file);
    stored.set(key, check(setting, value, file));
  }
  const entries = SETTINGS.map((setting) => {
    const flag = flags[setting.key];
    if (flag) return { ...setting, value: parseText(setting, flag.text, `--${flag.flag}`), source: `--${flag.flag}` as const };
    const fromEnv = setting.env ? env[setting.env] : undefined;
    if (setting.env && fromEnv !== undefined && fromEnv.trim() !== "") {
      return { ...setting, value: parseText(setting, fromEnv, `the environment variable ${setting.env}`), source: `env ${setting.env}` as const };
    }
    return stored.has(setting.key) ? { ...setting, value: stored.get(setting.key), source: "config.json" as const } : { ...setting, value: setting.fallback, source: "default" as const };
  });
  const values = new Map(entries.map((entry) => [entry.key, entry]));
  const get = <T>(key: string): T => {
    const entry = values.get(key);
    if (!entry) throw new Error(`no such setting: ${key}`);
    return entry.value as T;
  };
  return {
    file,
    entries,
    get,
    limits: () => {
      const limits = Object.fromEntries(LIMITS.map(([name, limit, kind]) => [limit, fromFile(kind, get(`limits.${name}`))])) as Partial<OrchestratorLimits>;
      // Only the escalation interval was set (the old way, by environment variable): the interval for repeating to the user follows it.
      if ((limits.questionEscalateAfterMs as number) > 0 && values.get("limits.questionEscalateAfterSeconds")?.source !== "default" && values.get("limits.humanRepeatSeconds")?.source === "default") {
        limits.humanRepeatMs = Math.max(limits.questionEscalateAfterMs as number, 60_000);
      }
      return limits;
    },
  };
}

/** `text === null` removes the key. The whole file is checked before writing, and written through a temporary file, so a half file is never left. */
export function writeSetting(home: string, key: string, text: string | null): { file: string; value: unknown } {
  const setting = BY_KEY.get(key);
  if (!setting) throw unknownKey(key, null);
  const file = configFile(home);
  const root = readFile(file);
  const parts = key.split(".");
  const leaf = parts.pop() as string;
  let node = root;
  for (const part of parts) {
    const next = node[part];
    if (next === undefined && text === null) return { file, value: setting.fallback };
    if (next === undefined) node[part] = {};
    else if (next === null || typeof next !== "object" || Array.isArray(next)) throw invalid(`"${part}" in ${file} must be an object.`);
    node = node[part] as Record<string, unknown>;
  }
  if (text === null) delete node[leaf];
  else node[leaf] = parseText(setting, text, null);
  for (const [name, value] of Object.entries(root)) if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) delete root[name];
  for (const [name, value] of flatten(root)) {
    const known = BY_KEY.get(name);
    if (!known) throw unknownKey(name, file);
    check(known, value, file);
  }
  mkdirSync(home, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(root, null, 2)}\n`);
  renameSync(temporary, file);
  return { file, value: text === null ? setting.fallback : node[leaf] };
}

/** How a value is printed, by "tropero config" and on the settings screen. For example `[300, 600]` → `300,600`, `""` → `-`. */
export const shown = (value: unknown): string => (Array.isArray(value) ? value.join(",") || "-" : value === "" ? "-" : String(value));

/** A wrong value here leaves tropero unable to start, or the app unable to find it: the screen of the plugin does not change these (D128). */
const COMMAND_LINE_ONLY = ["port", "paseoUrl"];

const HINT: Record<Kind, string> = {
  string: "Text; empty for none",
  boolean: "true or false",
  integer: "A whole number",
  ratio: "A number from 0 to 1",
  seconds: "A number of seconds",
  secondsList: "Seconds, separated by commas, such as 300,600",
  models: "provider/model names, separated by commas",
};

export interface SettingView {
  key: string;
  describe: string;
  /** What the daemon will use after its next start, as printed; `text` is the same value as the user would type it. */
  value: string;
  text: string;
  fallback: string;
  /** What the running daemon started with. `waits`: that differs from `value`. */
  running: string;
  waits: boolean;
  note: string;
  hint: string;
  choices: string[];
  /** Any of `set`, `unset`. Empty for a setting the file does not decide, or that is changed at the command line only. */
  acts: string[];
}

/**
 * What the settings screen draws (D128): the file as it is now, next to the values the running daemon started with (D30).
 * For example after `tropero config set limits.taskMaxTurns 80` on a daemon started with 60: `value: "80", running: "60", waits: true`.
 */
export function settingsView(home: string, started: Config["entries"], env: NodeJS.ProcessEnv = process.env): { file: string; settings: SettingView[] } {
  const now = loadConfig(home, env);
  const settings = now.entries.map((entry): SettingView => {
    const ran = started.find((candidate) => candidate.key === entry.key) ?? entry;
    // A flag of "tropero serve" is given again at every restart, so it goes on deciding.
    const next = ran.source.startsWith("--") ? ran : entry;
    const fromFile = next.source === "default" || next.source === "config.json";
    const fixed = COMMAND_LINE_ONLY.includes(entry.key);
    return {
      key: entry.key,
      describe: entry.describe,
      value: shown(next.value),
      text: Array.isArray(next.value) ? next.value.join(",") : String(next.value),
      fallback: shown(entry.fallback),
      running: shown(ran.value),
      waits: shown(next.value) !== shown(ran.value),
      note: !fromFile
        ? `Set by ${next.source.replace(/^env /, "the environment variable ")}, which overrides the file: change it there.`
        : fixed
          ? `Changed at the command line only: tropero config set ${entry.key} <value>. A wrong value would leave tropero unable to start, with no screen to put it right.`
          : next.source === "default"
            ? "This is the default."
            : `Set in config.json; the default is ${shown(entry.fallback)}.`,
      hint: HINT[entry.kind],
      choices: [...(entry.choices ?? (entry.kind === "boolean" ? ["true", "false"] : []))],
      acts: !fromFile || fixed ? [] : ["set", ...(next.source === "config.json" ? ["unset"] : [])],
    };
  });
  return { file: now.file, settings };
}

/** The setting may be changed from the plugin's screen. */
export const changedOnScreen = (key: string): boolean => !COMMAND_LINE_ONLY.includes(key);

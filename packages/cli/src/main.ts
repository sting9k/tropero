import { spawn, spawnSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isTroperoError, printable } from "@tropero/core";
import { TrustStore, keyOf, loadRoster, locateProject, projectRoot, resolveRosterDirs, troperoHome, type AgentDefinition } from "@tropero/definitions";
import { Rooms, loginCommand } from "@tropero/rooms";

import { VERSION } from "./version.ts";

const USAGE = `Usage: tropero <command> [options]

Commands:
  serve [--paseo <ws-url>] [--port <n>] [--strict] [--no-rooms] [--notify <command>] [--no-supervise]
                                       Run the tropero daemon in the foreground; it restarts itself after a crash
  lead [--provider <provider/model>] [--mode <flexible|orchestrate>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open a Lead session that can delegate work; in orchestrate mode it cannot change files or run commands itself
  manager [--provider <provider/model>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open the Manager of the project in that directory: a session that supervises the project's Leads
  chief [--provider <provider/model>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open the Chief: a session that supervises the Managers, and the Leads of projects without one
  close <lead|manager|chief>           Retire a Lead, a Manager or a Chief: its session is stopped, and what had not reached it is listed.
                                       A Lead that a Manager gave work to: that work ends, and its worktree is removed when nothing would be lost
  config [--json]                      Show every setting, its value and where the value comes from
  config set <setting> <value>         Change a setting in config.json (applies when the daemon next starts)
  config unset <setting>               Remove a setting from config.json, back to its default
  status [--json]                      Show the daemon and every tree of agents: who is doing what, for how long, at what cost
  status --environment [<filter>] [--json]
                                       Show every project the agent host or tropero knows, with its sessions and standing work, what is
                                       waiting for you, and today's tokens: what a Chief reads. <filter>: part of a project's name or path
  stats [<session>] [--json]           Show what each tree used (turns, tokens), agents that have finished included
  intent <session>                     Print the user's words as the agents in that session's tree receive them
  audit <session|result-ref> [--json]  Trace one piece of work through tropero's records: your words, each hand it passed through, its result
  call <session> <tool> [json]         Call one of a session's tools in its place, for example to delegate or steer; the session is told
  renew <lead|manager|chief> [--mode <flexible|orchestrate>] [--no-note]
                                       Move a Lead, a Manager or a Chief to a fresh session that starts from tropero's records; a Lead's agents keep working
  stop <session> [reason...]           Stop an agent and every agent it started; with a Lead's name, stop all of its agents
  halt <lead|manager|chief>            Halt a session and every session under it: running turns are cancelled, their agents are stopped,
  halt --staff | --all                 and nothing there runs until you resume it. Nothing is deleted. --staff: every session under the
                                       Chief. --all: every session
  resume <lead|manager|chief> | --all  Let halted sessions run again: each is told it was halted, then gets what was kept for it
  inbox [--all] [--json]               List what is waiting for you, each with the command to deal with it; --all adds what is still with the agents' owners
  approve <item> [<branch>] [--yes]    Approve an item of the inbox that asks for your approval; one that deletes files wants the branch name repeated, or --yes
  deny <item> [reason...]              Deny it: nothing it asked for happens. A Chief that asked is told your reason, in your words; for other items no reason is passed on
  answer <session> <text...>           Answer an agent's question in place of its owner, or a question a Manager or the Chief asked you
  budget <session> [--add <tokens>]    Show the token limit of a session's tree, or raise it (for example --add 5M)
  budget --environment [--add <tokens>]  Show what all sessions used today against the daily limit, or raise it for today
  room [--json]                        Show the rooms: the agent configuration tropero's agents run with
  room login <claude|pi> [args...]     Give a room its own login, using the agent's own login command
  definitions [--cwd <dir>] [--json]   Show the effective agent definitions
  prepare <dir> [--clone <url>]        Create a new Git repository at <dir>, or fetch one there over https or ssh
  trigger add <name> --repo <owner/name> --on <event>[,<event>...] --say "<instruction>" [--project <dir>]
              [--from <login>[,<login>...]] [--auto | --no-auto] [--per-day <n>] [--tokens-per-day <tokens>] [--provider <provider/model>]
                                       Let events of a GitHub repository reach the Manager of a project, with your standing
                                       instruction. Each event waits for your approval unless --auto. Prints the webhook secret once.
                                       With --replace: change a trigger, keeping its secret and every setting you do not name
  trigger list [--json]                Show the triggers, what they took today, and how deliveries were answered
  trigger remove <name>                Remove a trigger and its secret
  plugin path                          Print the folder of tropero's Paseo plugin: the trees and your inbox inside the Paseo app, and
                                       tropero's tools in sessions you open there. Install it with: paseo plugin install "$(tropero plugin path)"
  trust [<dir>]                        Trust a project so its definitions load
  untrust [<dir>]                      Stop trusting a project
  version                              Print the version of this tropero; a command refuses to talk to a daemon of another version

Environment:
  TROPERO_HOME            Data directory (default ~/.tropero); settings live in its config.json
  TROPERO_PASEO_PASSWORD  Password of the Paseo daemon, when it has one
  Settings can also come from the environment; "tropero config" names the variable for each one that can.
`;

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

interface Parsed {
  positional: string[];
  flags: Map<string, string | true>;
}

/** Cờ mang giá trị: từ đứng sau nó là giá trị, không phải đối số. */
const VALUED = ["cwd", "paseo", "port", "provider", "title", "notify", "add", "mode", "clone", "repo", "project", "on", "say", "from", "per-day", "tokens-per-day"];

/** Cờ của từng lệnh. Cờ không có ở đây bị từ chối: gõ nhầm một cờ, hay `tropero lead --help`, không được lặng lẽ làm việc khác. */
/** `--mode` chỉ có nghĩa với Lead; với Manager và Chief daemon từ chối nó bằng câu nói vì sao. */
const SEAT_FLAGS = ["provider", "cwd", "title", "mode"];
const FLAGS: Record<string, readonly string[]> = {
  serve: ["paseo", "port", "strict", "no-rooms", "notify", "no-supervise"],
  lead: SEAT_FLAGS,
  manager: SEAT_FLAGS,
  chief: SEAT_FLAGS,
  close: [],
  config: ["json"],
  status: ["json", "environment"],
  stats: ["json"],
  intent: [],
  audit: ["json"],
  call: [],
  renew: ["mode", "no-note"],
  stop: [],
  halt: ["staff", "all"],
  resume: ["all"],
  inbox: ["all", "json"],
  approve: ["yes"],
  deny: [],
  answer: [],
  budget: ["add", "environment"],
  room: ["json"],
  definitions: ["cwd", "json"],
  prepare: ["clone"],
  trigger: ["repo", "on", "say", "project", "from", "auto", "no-auto", "per-day", "tokens-per-day", "provider", "replace", "json"],
  plugin: [],
  trust: [],
  untrust: [],
  version: [],
  help: [],
};

/**
 * `["definitions", "--cwd", "/repo", "--json"]` → positional `["definitions"]`, flags `{cwd: "/repo", json: true}`.
 * Sau một `--` đứng riêng, mọi từ là đối số: đó là cách đưa một đoạn văn bắt đầu bằng `--`.
 */
function parseArgs(argv: string[], valued: string[]): Parsed {
  const parsed: Parsed = { positional: [], flags: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--") {
      parsed.positional.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!valued.includes(name)) {
      parsed.flags.set(name, true);
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`--${name} needs a value`);
    parsed.flags.set(name, value);
  }
  return parsed;
}

function table(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? "").length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd()).join("\n");
}

function definitionRow(definition: AgentDefinition): string[] {
  return [
    definition.name,
    definition.enabled ? "yes" : "no",
    definition.provider ? `${definition.provider}${definition.model ? `/${definition.model}` : ""}` : "(inherit)",
    definition.capabilities ? definition.capabilities.join(",") || "(none)" : "(all)",
    definition.agents.join(",") || "-",
    definition.sources.map((source) => source.layer).join(" < "),
  ];
}

function definitions(args: Parsed, io: CliIo): number {
  const cwd = String(args.flags.get("cwd") ?? process.cwd());
  const resolved = resolveRosterDirs({ cwd });
  const roster = loadRoster(resolved.dirs);
  const list = [...roster.definitions.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (args.flags.has("json")) {
    io.out(JSON.stringify({ project: resolved.project.root, trusted: resolved.trusted, layers: roster.layers, definitions: list }, null, 2));
    return 0;
  }
  io.out(table([["NAME", "ENABLED", "PROVIDER", "CAPABILITIES", "AGENTS", "LAYERS"], ...list.map(definitionRow)]));
  io.out("");
  for (const layer of roster.layers) io.out(`${layer.layer}: ${layer.files} file(s) in ${layer.dir}`);
  if (!resolved.trusted) {
    io.out(`project and private layers skipped: ${resolved.project.root} is not trusted (run "tropero trust")`);
  }
  return 0;
}

/** Ví dụ `{ "taken": 2, "ignored:author": 5 }` → `2 taken, 5 ignored (author)`. */
const describeAnswers = (answers: Record<string, number>) =>
  Object.entries(answers)
    .map(([answer, count]) => {
      const [result, reason] = answer.split(":");
      return `${count} ${result}${reason ? ` (${reason.replaceAll("_", " ")})` : ""}`;
    })
    .join(", ");

/** Một nguồn trigger như người đọc ở dòng lệnh: nghe gì, của ai, việc đi đâu, trần nào. */
function describeTrigger(source: import("@tropero/orchestrator").TriggerSource, trusted: boolean, root: string): string[] {
  return [
    `  Listens to:  ${source.on.join(", ")} in the GitHub repository ${source.repo}`,
    `  Written by:  ${source.from.length > 0 ? source.from.join(", ") : "someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator invited to it"}`,
    `  Project:     ${root}${trusted ? "" : ` (not trusted: each event is held until you run "tropero trust ${root}", and an event held before that must be delivered again)`}`,
    `  You said:    "${source.say}"`,
    `  Each event:  ${source.auto ? "goes to the project's Manager without asking you (--auto)" : 'waits for your approval in "tropero inbox"'}`,
    `  Limits:      ${source.perDay} ${source.perDay === 1 ? "event" : "events"} a day${source.tokensPerDay > 0 ? `; ${tokens(source.tokensPerDay)} tokens a day across the project's sessions, counted from the day's first event` : ""}`,
    `  Manager:     the one open in the project; when none is, tropero opens one on ${source.provider}`,
  ];
}

/** `tropero plugin path` (D120): thư mục plugin Paseo trong bản cài này. Chỉ in đường dẫn, để dùng được trong `$(…)`. */
async function plugin(args: Parsed, io: CliIo): Promise<number> {
  if (args.positional[1] !== "path" || args.positional.length > 2) {
    throw new Error('plugin has one command, "tropero plugin path": it prints the folder to install with: paseo plugin install "$(tropero plugin path)"');
  }
  const { PLUGIN_DIR } = await import("@tropero/host-paseo");
  io.out(PLUGIN_DIR);
  return 0;
}

/**
 * `tropero trigger add | list | remove` (D114, D115): khai một nguồn sự kiện từ ngoài. Khai báo và bí mật là file của người dưới
 * nhà của tropero; daemon đọc lại khi file đổi, nên lệnh chạy được cả khi daemon đang tắt.
 */
async function trigger(args: Parsed, io: CliIo): Promise<number> {
  const { TriggerFiles, checkSource } = await import("./triggers.ts");
  const { loadConfig } = await import("./config.ts");
  const { controlRequest, isNotRunning } = await import("./daemon.ts");
  type Overview = import("@tropero/orchestrator").TriggerOverview & { problem: string | null };
  const home = troperoHome();
  const files = new TriggerFiles(home);
  const trust = new TrustStore(home);
  const placeOf = (directory: string) => {
    const project = keyOf(locateProject(directory));
    return { root: projectRoot(project), trusted: trust.isTrusted(project) };
  };
  const action = args.positional[1] ?? "list";
  const name = args.positional[2] ?? "";

  if (action === "list") {
    // Daemon không chạy thì danh sách vẫn in được từ file; mọi lỗi khác (một daemon của bản khác) phải tới người.
    const overview = await controlRequest<Overview>(home, "GET", "triggers").catch((error: unknown) => (isNotRunning(error) ? null : Promise.reject(error)));
    if (args.flags.has("json")) {
      io.out(JSON.stringify(overview ?? { sources: files.sources().map((source) => ({ source })), problem: files.problem }, null, 2));
      return 0;
    }
    if (files.problem) io.err(files.problem);
    const sources = files.sources();
    if (sources.length === 0) {
      if (!files.problem) io.out('No trigger is set up. Add one with: tropero trigger add <name> --repo <owner/name> --on <event> --say "<your standing instruction>"');
      return files.problem ? 1 : 0;
    }
    const port = loadConfig(home).get<number>("port");
    for (const source of sources) {
      const place = placeOf(source.project);
      io.out(`${source.name}  http://127.0.0.1:${port}/hooks/${source.name}`);
      for (const line of describeTrigger(source, place.trusted, place.root)) io.out(line);
      if (!files.problem && files.secretOf(source.name) === null) {
        io.out(`  Secret:      none that can be used in ${files.secretsPath} (missing, or shorter than 16 characters), so every delivery is refused. Run "tropero trigger remove ${source.name}", add the trigger again, and set its new secret in the webhook.`);
      }
      const seen = overview?.sources.find((entry) => entry.source.name === source.name);
      if (seen) {
        const { today } = seen;
        const took = today.taken + today.asked + today.acted;
        io.out(
          `  Today:       ${took} passed the checks${took > 0 ? ` (${today.acted} passed on to a Manager, ${today.asked} put to you, ${today.taken} not acted on yet)` : ""}, ${today.held} held${seen.tokensToday > 0 ? `; ${tokens(seen.tokensToday)} tokens used in the project since today's first event` : ""}`,
        );
        io.out(`  Next event:  ${overview?.stopped && source.auto ? 'is held: you halted every session with "tropero halt --all"; "tropero resume --all" lifts that' : seen.manager ? `goes to ${seen.manager}` : "opens a Manager"}`);
        io.out(`  Deliveries since the daemon started: ${describeAnswers(seen.answers) || "none"}`);
      }
      io.out("");
    }
    if (!overview) io.out('The daemon is not running: deliveries are refused until "tropero serve" runs.');
    else if (overview.unknown > 0) io.out(`${overview.unknown} ${overview.unknown === 1 ? "delivery" : "deliveries"} since the daemon started went to an address no trigger has.`);
    return 0;
  }

  if (action === "remove") {
    if (!files.remove(name)) throw new Error(`No trigger is called "${name}". "tropero trigger list" shows the ones there are.`);
    io.out(`Removed the trigger "${name}" and its secret. Deliveries to its address are refused from now on, and an event from it that still waits in "tropero inbox" is not passed on if you approve it.`);
    io.out("Remove the webhook in the repository's settings as well, or stop the forwarder: GitHub keeps sending until then.");
    return 0;
  }

  if (action !== "add") throw new Error('trigger takes "add", "list" or "remove", for example: tropero trigger list');
  const text = (key: string) => (typeof args.flags.get(key) === "string" ? (args.flags.get(key) as string) : undefined);
  const listed = (key: string) => text(key)?.split(",").map((entry) => entry.trim()).filter(Boolean);
  const replace = args.flags.has("replace");
  const before = replace ? files.sources().find((entry) => entry.name === name) : undefined;
  const config = loadConfig(home);
  const directory = path.resolve(text("project") ?? before?.project ?? process.cwd());
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder at ${directory}.`);
  if (locateProject(directory).gitCommonDir === null) {
    throw new Error(`${directory} is not inside a Git repository. The events of a trigger go to the Manager of a project, and a Manager works by giving each piece of work to a Lead on a branch of its own.`);
  }
  const provider = text("provider") ?? before?.provider ?? config.get<string>("lead.provider");
  if (typeof provider !== "string" || !provider.includes("/")) {
    throw new Error('trigger add needs --provider <provider/model> for the Manager it opens, for example "--provider claude/claude-sonnet-5-5"; or set it once with: tropero config set lead.provider <provider/model>');
  }
  const tokenLimit = text("tokens-per-day");
  const source = checkSource({
    name,
    repo: text("repo") ?? before?.repo,
    project: realpathSync(directory),
    on: listed("on") ?? before?.on,
    say: text("say") ?? before?.say,
    from: listed("from") ?? before?.from,
    auto: args.flags.has("auto") ? true : args.flags.has("no-auto") ? false : (before?.auto ?? false),
    perDay: text("per-day") === undefined ? before?.perDay : Number(text("per-day")),
    tokensPerDay: tokenLimit === undefined ? before?.tokensPerDay : tokenLimit.trim() === "0" ? 0 : parseTokens(tokenLimit),
    provider,
  });
  const secret = files.add(source, { replace });
  const place = placeOf(source.project);
  const url = `http://127.0.0.1:${config.get<number>("port")}/hooks/${source.name}`;
  io.out(`${replace ? "Changed" : "Added"} the trigger "${source.name}".`);
  for (const line of describeTrigger(source, place.trusted, place.root)) io.out(line);
  const types = (entry: { on: string[] }) => [...new Set(entry.on.map((event) => event.split(".")[0] as string))];
  if (secret === null) {
    io.out(`Its secret and its address (${url}) are unchanged.`);
    if (before && before.repo !== source.repo) io.out(`Add the webhook to ${source.repo}, with the same secret: deliveries from ${before.repo} are ignored from now on.`);
    const added = before ? types(source).filter((type) => !types(before).includes(type)) : [];
    if (added.length > 0) io.out(`The webhook must now also send: ${added.join(", ")} (its events in the repository's settings, or --events of your forwarder).`);
    if (before && (before.say !== source.say || before.repo !== source.repo || before.project !== source.project)) {
      io.out('An event that arrived before this change is not passed on any more: approving it in "tropero inbox" does nothing. Deliver it again from the repository\'s webhook settings if you still want it.');
    }
    return 0;
  }
  io.out("");
  io.out(`Its secret, shown this once: ${secret}`);
  io.out("");
  io.out("tropero listens on this machine only. Carry GitHub's deliveries to that address in one of two ways. Use one, not both: two webhooks deliver each event twice.");
  io.out("  a. A tunnel or proxy of yours, and a webhook you add in the repository (Settings, Webhooks):");
  io.out(`       Payload URL   the address at which your tunnel exposes ${url}`);
  io.out("       Content type  application/json");
  io.out("       Secret        the secret above");
  io.out(`       Events        ${types(source).join(", ")}`);
  io.out("  b. GitHub's own forwarder, which adds a webhook of its own while it runs (an extension of gh, made for trying things out):");
  io.out(`       gh webhook forward --repo=${source.repo} --events=${types(source).join(",")} --url=${url} --secret=<the secret>`);
  return 0;
}

function trust(args: Parsed, io: CliIo, trusted: boolean): number {
  const project = locateProject(args.positional[1] ?? process.cwd());
  const store = new TrustStore(troperoHome());
  if (trusted) store.trust(keyOf(project));
  else store.untrust(keyOf(project));
  // Tin một repo là tin mọi worktree của nó (D80): nói rõ, vì người chỉ gõ một thư mục.
  const scope = project.gitCommonDir === null ? project.root : `the Git repository at ${path.dirname(project.gitCommonDir)}, every worktree of it included`;
  io.out(`${trusted ? "trusted" : "no longer trusted"}: ${scope}`);
  return 0;
}

/** Mã thoát của tiến trình làm việc khi nó tự dừng vì một lỗi không chạy tiếp được. Bộ giám sát khởi động lại. */
const EXIT_FATAL = 70;
/** Mã thoát của tiến trình làm việc khi nó hỏng trước lúc nghe ở cổng: không nối được Paseo, cổng bận, sổ cái không mở được. */
const EXIT_START = 78;

/**
 * Bộ giám sát: chạy daemon thành tiến trình con và khởi động lại khi nó chết bất ngờ (crash, bị giết, quá bộ nhớ).
 * Trạng thái nằm cả trong sổ cái, nên tiến trình mới làm tiếp đúng chỗ tiến trình cũ dừng.
 * Khoảng chờ gấp đôi dần tới 30 giây; chạy ổn một phút thì tính lại từ đầu. Lần khởi động đầu thất bại thì không thử lại:
 * đó là lỗi cấu hình (sai địa chỉ Paseo, cổng bận), người dùng cần thấy ngay.
 */
/** Điều bộ giám sát nhớ giữa hai lần chạy: tiến trình con đã từng chạy được chưa, và đã hỏng liền mấy lần. */
export interface Supervision {
  everRan: boolean;
  failures: number;
}

/**
 * Tiến trình con vừa thoát bất ngờ: dừng hẳn với mã nào, hay chờ bao lâu rồi chạy lại.
 * Ví dụ: `afterExit({ everRan: false, failures: 0 }, { code: 78, signal: null, uptimeMs: 65_000 })` → `{ stop: 1 }`.
 */
export function afterExit(before: Supervision, exit: { code: number | null; signal: NodeJS.Signals | null; uptimeMs: number }): { stop: number } | { state: Supervision; delayMs: number } {
  // Một lần khởi động hỏng không phải một lần chạy, dù nó hỏng sau bao lâu: chờ Paseo trả lời có thể mất một phút.
  const ran = exit.code !== EXIT_START;
  const everRan = before.everRan || (ran && exit.uptimeMs > 10_000);
  if (!everRan && exit.code !== EXIT_FATAL && exit.signal === null) return { stop: exit.code === EXIT_START ? 1 : (exit.code ?? 1) };
  const failures = ran && exit.uptimeMs > 60_000 ? 0 : before.failures + 1;
  return { state: { everRan, failures }, delayMs: Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5)) };
}

async function supervise(argv: string[], io: CliIo): Promise<number> {
  let stopping = false;
  let child: ReturnType<typeof spawn> | null = null;
  const forward = (signal: NodeJS.Signals) => {
    stopping = true;
    child?.kill(signal);
  };
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));

  let state: Supervision = { everRan: false, failures: 0 };
  for (;;) {
    const started = Date.now();
    child = spawn(process.execPath, [...process.execArgv, process.argv[1] as string, "serve", "--no-supervise", ...argv], { stdio: "inherit" });
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child?.once("exit", (code, signal) => resolve({ code, signal }));
      child?.once("error", () => resolve({ code: 1, signal: null }));
    });
    if (stopping || exit.code === 0) return exit.code ?? 0;
    const next = afterExit(state, { ...exit, uptimeMs: Date.now() - started });
    if ("stop" in next) return next.stop;
    state = next.state;
    io.err(`[tropero] the daemon ${exit.code === EXIT_START ? "could not start" : "stopped unexpectedly"} (${exit.signal ?? `exit code ${exit.code}`}); ${exit.code === EXIT_START ? "trying" : "restarting"} in ${Math.round(next.delayMs / 1000)}s`);
    await new Promise((resolve) => setTimeout(resolve, next.delayMs));
    if (stopping) return 0;
  }
}

/** Chạy daemon ở tiền cảnh tới khi nhận SIGINT hoặc SIGTERM. */
async function serve(args: Parsed, io: CliIo, argv: string[]): Promise<number> {
  if (!args.flags.has("no-supervise")) return supervise(argv.filter((arg, index) => !(arg === "serve" && index === argv.indexOf("serve"))), io);
  const { startDaemon } = await import("./daemon.ts");
  const { loadConfig } = await import("./config.ts");
  const { PaseoHost } = await import("@tropero/host-paseo");
  const text = (flag: string) => (typeof args.flags.get(flag) === "string" ? { text: args.flags.get(flag) as string, flag } : null);
  const config = loadConfig(troperoHome(), process.env, {
    ...(text("paseo") ? { paseoUrl: text("paseo") } : {}),
    ...(text("port") ? { port: text("port") } : {}),
    ...(text("notify") ? { notifyCommand: text("notify") } : {}),
    ...(args.flags.has("strict") ? { strict: { text: "true", flag: "strict" } } : {}),
    ...(args.flags.has("no-rooms") ? { rooms: { text: "false", flag: "no-rooms" } } : {}),
  } as Record<string, { text: string; flag: string }>);
  const notify = config.get<string>("notifyCommand");

  let exitCode = 0;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const fatal = (reason: string) => {
    io.err(`[tropero] fatal: ${reason}`);
    exitCode = EXIT_FATAL;
    // Đóng có trật tự có thể treo nếu chính nó đang hỏng: quá 10 giây thì thoát thẳng.
    setTimeout(() => process.exit(EXIT_FATAL), 10_000).unref();
    finish();
  };
  // Sau một ngoại lệ không ai bắt, trạng thái trong bộ nhớ không còn tin được: dừng, để tiến trình mới dựng lại từ sổ cái.
  process.on("uncaughtException", (error) => fatal(`uncaught exception: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`));
  // Một promise hỏng lẻ loi không làm sai sổ cái; ghi lại và chạy tiếp, vòng quét kế tiếp làm lại bước đó.
  process.on("unhandledRejection", (reason) => io.err(`[tropero] error: unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`));
  process.once("SIGINT", finish);
  process.once("SIGTERM", finish);

  let host: InstanceType<typeof PaseoHost> | null = null;
  let daemon;
  try {
    host = new PaseoHost({ url: config.get<string>("paseoUrl"), ...(process.env.TROPERO_PASEO_PASSWORD ? { password: process.env.TROPERO_PASEO_PASSWORD } : {}) });
    io.err(`[tropero] connecting to Paseo at ${config.get<string>("paseoUrl")}`);
    await host.connect();
    daemon = await startDaemon({
      home: troperoHome(),
      host,
      port: config.get<number>("port"),
      log: (line) => io.err(`[tropero] ${line}`),
      orchestrator: {
        onUnsupported: config.get<boolean>("strict") ? "fail" : "drop",
        limits: config.limits(),
        healthEveryMs: config.get<number>("limits.healthEverySeconds") * 1000,
        modelChoices: config.get<string[]>("delegate.models"),
        candidates: config.get<number>("delegate.candidates"),
        peers: config.get<boolean>("peers.enabled"),
        remote: { enabled: config.get<boolean>("peers.remote"), name: config.get<string>("peers.name") || null },
        expireAfterMs: config.get<number>("retention.days") * 24 * 60 * 60_000,
      },
      attach: config.get<string>("attach.providers").split(",").map((name) => name.trim()).filter(Boolean),
      lead: { provider: config.get<string>("lead.provider") || null, mode: config.get<import("@tropero/ledger").LeadMode>("lead.mode") },
      onFatal: fatal,
      maxRssMb: config.get<number>("maxRssMb"),
      ...(notify !== "" ? { notifyCommand: notify } : {}),
      ...(config.get<boolean>("rooms") ? {} : { rooms: false as const }),
    });
  } catch (error) {
    await host?.close().catch(() => {});
    // Mã thoát riêng: bộ giám sát không thử lại lần khởi động đầu, và không coi một lần khởi động hỏng chậm là một lần đã chạy.
    const next = isTroperoError(error) && error.nextAction ? `\n${error.nextAction}` : "";
    io.err(`error: ${error instanceof Error ? error.message : String(error)}${next}`);
    return EXIT_START;
  }
  await done;
  await daemon.close();
  await host.close();
  return exitCode;
}

/** `tropero lead`, `tropero manager`, `tropero chief`: mở một ghế (D56). Provider của mọi ghế mặc định là `lead.provider`. */
async function seat(role: "lead" | "manager" | "chief", args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const { loadConfig } = await import("./config.ts");
  const config = loadConfig(troperoHome());
  const provider = args.flags.get("provider") ?? config.get<string>("lead.provider");
  if (typeof provider !== "string" || !provider.includes("/")) {
    throw new Error(`${role} needs --provider <provider/model>, for example "--provider claude/claude-sonnet-5-5"; or set it once with: tropero config set lead.provider <provider/model>`);
  }
  const cwd = path.resolve(String(args.flags.get("cwd") ?? process.cwd()));
  const prompt = args.positional.slice(1).join(" ");
  const title = args.flags.get("title");
  // Chế độ là của Lead; ghế giám sát không có lựa chọn, và một `--mode` gõ nhầm cho nó bị daemon từ chối.
  const mode = args.flags.get("mode") ?? (role === "lead" ? config.get<string>("lead.mode") : undefined);
  const created = await controlRequest<{ handle: string; hostSessionId: string; provider: string; cwd: string; mode: string; staff: string[]; mute: string[] }>(troperoHome(), "POST", "seat", {
    role,
    provider,
    cwd,
    ...(mode !== undefined ? { mode } : {}),
    ...(prompt ? { prompt } : {}),
    ...(typeof title === "string" ? { title } : {}),
  });
  const limits = role !== "lead" ? " (it supervises: it reads, and cannot change files or run commands)" : created.mode === "orchestrate" ? " (orchestrate: it reads and delegates, and cannot change files or run commands)" : "";
  io.out(`${created.handle} is ready on ${created.provider} in ${created.cwd}${limits}`);
  io.out(`Paseo agent: ${created.hostSessionId}`);
  io.out(`Talk to it in the Paseo app, or run: paseo attach ${created.hostSessionId}`);
  if (role !== "lead") io.out(created.staff.length > 0 ? `It supervises: ${created.staff.join(", ")}` : "It supervises no one yet.");
  // Danh sách tool của một phiên đóng băng từ lúc nó mở (D59, D66): phiên mở trước khi có cấp trên không có tool viết lên.
  if (created.mute.length > 0) {
    const one = created.mute.length === 1;
    const them = one ? "it" : "them";
    io.out(
      `${created.mute.join(", ")} ${one ? "was" : "were"} opened before ${one ? "it" : "they"} had a supervisor and cannot write to ${created.handle}: ${created.handle} can write to ${them}, but ${one ? "it" : "they"} can answer only through you until ${one ? "it gets" : "each gets"} a fresh session. When that is worth it, run: ${created.mute.map((name) => `tropero renew ${name}`).join("; ")}`,
    );
  }
  return 0;
}

/** Việc của một Lead được Manager giao vừa kết thúc cùng ghế của nó: worktree của nó ra sao (D72). */
function workEnded(work: import("@tropero/orchestrator").WorkEnd): string {
  const ended = `Its work "${work.title}" has ended.`;
  const outcome = work.outcome;
  switch (outcome.state) {
    case "removed":
      return outcome.keptRef
        ? `${ended} The worktree is removed. Branch ${work.branch} had commits that are not in ${work.target ?? "any other branch"}: they are kept under ${outcome.keptRef}, and the branch itself is deleted.`
        : `${ended} The worktree is removed and branch ${work.branch} is deleted: every commit of it is in ${work.target ?? "the target branch"}.`;
    case "approval":
      return `${ended} The worktree at ${work.path} holds ${outcome.losing.length === 1 ? "1 thing" : `${outcome.losing.length} things`} that exist nowhere else, so it was not removed. See what would be lost, and decide: tropero inbox`;
    case "kept":
      return `${ended} You chose to keep the worktree at ${work.path} and branch ${work.branch}.`;
    case "busy":
      return `${ended} tropero removes the worktree at ${work.path} as soon as the sessions of its agents have closed (${outcome.sessions.join(", ")}).`;
    case "failed":
      return `${ended} The worktree at ${work.path} could not be removed yet (${outcome.reason}); tropero tries again on its own.`;
  }
}

/** `tropero approve 3 tropero/lead-2-retry` và `tropero deny 3`: quyết một mục chờ duyệt (D73). Chỉ người quyết được; không agent nào có tool này. */
async function decide(args: Parsed, io: CliIo, approve: boolean): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const verb = approve ? "approve" : "deny";
  const id = Number(args.positional[1]);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`${verb} needs the number of an item, as "tropero inbox" prints it in its commands, for example: tropero ${verb} 3`);
  // Sau số mục: khi duyệt là tên nhánh gõ lại; khi từ chối là lý do, lời của người gửi tới phiên đã xin.
  const rest = args.positional.slice(2).join(" ");
  // Câu in ra do daemon viết (D123): giao diện nào làm việc này cũng nói đúng một câu.
  const done = await controlRequest<import("@tropero/orchestrator").Decision & { said: string }>(troperoHome(), "POST", "decide", {
    id,
    approve,
    ...(rest !== "" ? (approve ? { confirm: rest } : { note: rest }) : {}),
    ...(args.flags.has("yes") ? { yes: true } : {}),
  });
  io.out(done.said);
  return done.kind === "request" && done.state === "failed" ? 1 : 0;
}

/**
 * `tropero prepare /work/shop [--clone <url>]`: dựng một repo mới, hoặc lấy một repo về (D101). Người tự gõ lệnh nên không có mục
 * duyệt, và việc chạy ngay trong tiến trình này: một lần lấy về dài không phụ thuộc daemon đang chạy hay không.
 */
async function prepare(args: Parsed, io: CliIo): Promise<number> {
  const { describeLoaded, describePrepared, planPreparation, prepareRepository, untrustedAround } = await import("@tropero/orchestrator");
  const target = args.positional[1];
  const clone = args.flags.get("clone");
  if (!target || clone === true) throw new Error("prepare needs a folder, and an address after --clone, for example: tropero prepare ~/work/shop --clone https://example.com/team/shop.git");
  const home = troperoHome();
  const store = new TrustStore(home);
  const trusts = (directory: string) => store.isTrusted(keyOf(locateProject(directory)));
  // Git chạy trong nhóm tiến trình riêng: Ctrl-C phải tự dừng nó, và thư mục tạm được dọn. Lệnh hỏi máy chủ Git ngay từ bước xét.
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once("SIGINT", interrupt);
  const list = { has: (project: string) => store.isTrusted(project), add: (project: string) => store.trust(project), remove: (project: string) => store.untrust(project) };
  const prepared = await planPreparation({ directory: path.resolve(target), clone: clone ?? null }, { operation: "cli.prepare", home, trusts, byUser: true, signal: stop.signal })
    .then((plan) => prepareRepository(plan.payload, { signal: stop.signal, trust: list }))
    .finally(() => process.off("SIGINT", interrupt));
  if (!prepared.ok) {
    io.err(prepared.why);
    return 1;
  }
  io.out(describePrepared(prepared));
  if (prepared.clone === null) {
    const around = await untrustedAround(prepared.directory, trusts);
    if (around !== null) {
      io.out(`It has one empty commit. It is not trusted yet: it lies inside ${around}, a project you have not trusted, and a session opened in the new one would also read the instructions that folder carries. Once you have looked: tropero trust ${prepared.directory}`);
      return 0;
    }
    store.trust(keyOf(locateProject(prepared.directory)));
    io.out("It has one empty commit, and it is trusted: a Lead, a Manager or the Chief can open a session there.");
    return 0;
  }
  io.out(describeLoaded(prepared.loaded));
  io.out(`It is not trusted yet. Once you have looked at it: tropero trust ${prepared.directory}`);
  return 0;
}

/** `tropero close manager-1`: cho một ghế nghỉ hẳn, và in thứ chưa kịp tới nó (D56). */
async function close(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  if (!session) throw new Error("close needs a Lead, a Manager or a Chief, for example: tropero close lead-1");
  const report = await controlRequest<import("@tropero/orchestrator").CloseReport>(troperoHome(), "POST", "close", { session });
  io.out(
    report.stopError === null
      ? `${report.handle} is closed, and its session ${report.hostSessionId} is stopped.`
      : `${report.handle} is closed, but the agent host did not stop its session ${report.hostSessionId} (${report.stopError}). Stop it in the Paseo app: tropero no longer follows it.`,
  );
  if (report.work) io.out(workEnded(report.work));
  if (report.standing.length > 0) {
    io.out("Work given in this project is not finished, and stays with the project:");
    for (const line of report.standing) io.out(`  ${line}`);
    io.out(`Reports about it wait for the next Manager of the project: open one with "tropero manager". To end one piece of work yourself: tropero close <lead>.`);
  }
  if (report.staff.length > 0) {
    io.out(report.staffNow ? `${report.staff.join(", ")} now ${report.staff.length === 1 ? "answers" : "answer"} to ${report.staffNow}.` : `No session supervises ${report.staff.join(", ")} now.`);
  }
  if (report.undelivered.length > 0) {
    io.out(`${report.undelivered.length === 1 ? "1 result" : `${report.undelivered.length} results`} had not reached it:`);
    for (const result of report.undelivered) io.out(`  ${result.ref}: ${result.agent} "${result.title}", ${result.status}`);
    io.out("Read one in full with: tropero audit <ref>");
  }
  if (report.mail.length > 0) {
    io.out(`${report.mail.length === 1 ? "1 message" : `${report.mail.length} messages`} from other sessions had not reached it:`);
    for (const mail of report.mail) io.out(`  ${mail.from}, ${age(mail.sentMs)} ago: ${mail.body.replaceAll(/\s+/g, " ")}`);
    if (report.mailTold.length > 0) io.out(`tropero is telling ${report.mailTold.join(", ")} to treat ${report.mail.length === 1 ? "it" : "them"} as unread.`);
  }
  if (report.events.length > 0) {
    const one = report.events.length === 1;
    io.out(`${one ? "1 event" : `${report.events.length} events`} from triggers had been sent to this session, and there is no sign that it read ${one ? "it" : "them"}:`);
    for (const event of report.events) io.out(`  ${event.trigger}: ${event.type} by ${event.author}${event.title === null ? "" : `, "${event.title.replaceAll(/\s+/g, " ")}"`} (${event.url})`);
    io.out(`tropero sends ${one ? "it" : "them"} to no other session by itself, and "tropero inbox" lists ${one ? "it" : "them"} as held. To have ${one ? "it" : "them"} acted on, deliver ${one ? "it" : "them"} again from the webhook's list of deliveries in the repository's settings.`);
  }
  return 0;
}

/** `tropero renew lead-1`: chuyển một Lead sang phiên host mới, mở đầu bằng bản bàn giao dựng từ sổ cái (D32, D50). */
async function renew(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  if (!session) throw new Error("renew needs a Lead, a Manager or a Chief, for example: tropero renew lead-1");
  const mode = args.flags.get("mode");
  const report = await controlRequest<import("@tropero/orchestrator").RenewReport>(troperoHome(), "POST", "renew", {
    session,
    ...(mode !== undefined ? { mode } : {}),
    ...(args.flags.has("no-note") ? { note: false } : {}),
  });
  // Chế độ là lựa chọn của Lead; ghế giám sát không có chế độ nào để in.
  io.out(`${report.handle} continues in a fresh session on ${report.provider}${report.role === "lead" ? ` (${report.mode})` : ""}; this is its session ${report.generation}.`);
  const working = report.agents === 0 ? "no agent is working for it" : `${report.agents} agent${report.agents === 1 ? " is" : "s are"} still working for it`;
  io.out(report.role === "lead" ? `It starts from tropero's records: your messages, its agents (${working}), the latest results and its recent messages with other sessions.` : "It starts from tropero's records: your messages and its recent messages with other sessions.");
  io.out(report.note ? "The earlier session wrote a handoff note, passed on as its own account." : `There is no handoff note from the earlier session: ${report.noteMissing}.`);
  io.out(`Paseo agent: ${report.hostSessionId} (replaces ${report.replaced}, which is stopped)`);
  io.out(`Talk to it in the Paseo app, or run: paseo attach ${report.hostSessionId}`);
  return 0;
}

/** Ví dụ `lead-1 (orchestrate, session 2)`: phiên gốc của một cây, chế độ của nó, và phiên host thứ mấy nếu đã đổi phiên. */
function treeTitle(tree: import("@tropero/orchestrator").TreeView): string {
  // Chế độ chỉ là lựa chọn của Lead; ghế giám sát không có lựa chọn nào để in.
  const notes = [tree.role === "lead" ? tree.mode : null, tree.generation > 1 ? `session ${tree.generation}` : null].filter(Boolean);
  return `${tree.root}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
}

/** Ai giám sát ai (D58). Ví dụ `, supervised by manager-1`; `, supervising lead-1, lead-2`; Lead không có cấp trên: chuỗi rỗng. */
function supervision(tree: import("@tropero/orchestrator").TreeView): string {
  if (tree.role === "lead") return tree.supervisor ? `, supervised by ${tree.supervisor}` : "";
  return `, supervising ${tree.staff.length > 0 ? tree.staff.join(", ") : "no one yet"}${tree.supervisor ? `, supervised by ${tree.supervisor}` : ""}`;
}

/**
 * Đường sang tropero ở các máy khác, khi `peers.remote` bật. Ví dụ:
 * `other machines (this one calls itself "oZE1vb"): devbox, 2 sessions, heard 12 seconds ago; B, 1 session, not heard for 3 hours, 1 message waiting for it`.
 */
export function remoteLines(remote: import("@tropero/orchestrator").RemoteLinks): string[] {
  if (!remote.enabled) return [];
  const self = remote.name === null ? "" : ` (this one calls itself "${remote.name}")`;
  if (remote.machines.length === 0) return [`other machines${self}: none found yet. A tropero with peers.remote on, behind a Paseo host this machine's Paseo is connected with, shows here.`];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const machines = remote.machines.map((machine) =>
    [
      machine.name,
      count(machine.seats, "session", "sessions"),
      machine.heardMs === null ? "not heard from yet" : machine.quiet ? `not heard from for ${age(machine.heardMs)}` : `heard ${age(machine.heardMs)} ago`,
      ...(machine.waiting > 0 ? [`${count(machine.waiting, "message", "messages")} waiting for it`] : []),
    ].join(", "),
  );
  return [`other machines${self}: ${machines.join("; ")}`];
}

async function status(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  if (args.flags.has("environment")) {
    const filter = args.positional[1];
    const read = await controlRequest<Awaited<ReturnType<import("@tropero/orchestrator").Orchestrator["readEnvironment"]>>>(troperoHome(), "GET", `environment${filter ? `?filter=${encodeURIComponent(filter)}` : ""}`);
    io.out(args.flags.has("json") ? JSON.stringify(read.view, null, 2) : read.text);
    return 0;
  }
  const report = await controlRequest<import("./daemon.ts").StatusReport>(troperoHome(), "GET", "status");
  if (args.flags.has("json")) {
    io.out(JSON.stringify(report, null, 2));
    return 0;
  }
  io.out(`daemon pid ${report.pid}; host ${report.host.name} ${report.host.version ?? "unknown"} (${report.host.connected ? "connected" : "disconnected"})`);
  io.out(`up ${age(report.uptimeMs)}, memory ${report.memory.rssMb} MB`);
  io.out(`${report.openRequests} task(s) in progress, ${report.unconfirmedMessages} message(s) awaiting receipt`);
  if (report.workOff) io.out(`Managers cannot give work to Leads on this machine: ${report.workOff}.`);
  for (const line of remoteLines(report.remote)) io.out(line);
  // Trần ngày chỉ đáng một dòng khi nó sắp chặn hoặc đang chặn việc mới.
  if (report.day.state !== "open") for (const line of dayBudgetLines(report.day)) io.out(line);
  const yours = report.inbox.filter((item) => item.needsYou);
  const others = report.inbox.length - yours.length;
  if (yours.length > 0) io.out(`${yours.length} item(s) need you (${[...new Set(yours.map((item) => item.session))].join(", ")}): run "tropero inbox"`);
  if (others > 0) io.out(`${others} open question(s) or alert(s) are with the agents' owners${yours.length > 0 ? "" : ': "tropero inbox --all" shows them'}`);
  for (const tree of report.trees) {
    io.out("");
    io.out(`${treeTitle(tree)} in ${tree.cwd}${supervision(tree)}: ${used(tree.total)} so far${limitNote(tree.root, tree.budget)}`);
    io.out(
      table([
        ["SESSION", "STATE", "FOR", "TASK", "USED", "MAY CHANGE", "MODEL", "NOTE"],
        ...tree.nodes.map((node) => [
          `${"  ".repeat(node.depth)}${node.handle}`,
          node.state,
          node.ageMs === null ? "-" : age(node.ageMs),
          node.title ?? "-",
          used(node),
          node.writes ? node.writes.join(",") : "-",
          node.provider,
          [node.question === null ? "" : "has a question", ...node.alerts.map((subject) => `alert: ${subject}`)].filter(Boolean).join("; ") || "-",
        ]),
      ]),
    );
  }
  for (const project of report.work) {
    io.out("");
    // Dự án là thư mục Git chung; người nhận ra nó bằng thư mục làm việc.
    io.out(`Work given to Leads in ${path.basename(project.project) === ".git" ? path.dirname(project.project) : project.project}:`);
    io.out(
      table([
        ["LEAD", "STATE", "FOR", "WORK", "BRANCH", "INTO", "SUBMISSION"],
        ...project.work.map((work) => [work.lead, WORK_STATE[work.state], age(work.ageMs), work.title, work.branch, work.target, work.standing]),
      ]),
    );
    if (project.queue.length > 0) io.out(`tropero checks submissions one at a time, in this order: ${project.queue.join(", ")}`);
  }
  return 0;
}

/** Trạng thái của một phân công như `status` in nó. */
const WORK_STATE: Record<import("@tropero/orchestrator").ProjectWorkView["work"][number]["state"], string> = {
  preparing: "setting up",
  open: "open",
  ending: "ended, worktree not removed yet",
};

/** `1234` → `1.2k`, `2_500_000` → `2.5M`. */
function tokens(count: number): string {
  if (count < 1000) return String(count);
  return count < 1_000_000 ? `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k` : `${(count / 1_000_000).toFixed(1)}M`;
}

const used = (row: { turns: number; tokens: number }) => `${row.turns} turn${row.turns === 1 ? "" : "s"}, ${tokens(row.tokens)} tokens`;

type TreeBudget = import("@tropero/orchestrator").TreeBudget;
type DayBudgetView = import("@tropero/orchestrator").DayBudgetView;

/** Phần nối vào dòng đầu của một cây trong `status`. Ví dụ `, limit 20.0M (close)`. */
function limitNote(root: string, budget: TreeBudget): string {
  if (budget.limit === null) return "";
  const state = budget.state === "stopped" ? ` (reached: its agents are stopped; raise it with "tropero budget ${root} --add <tokens>")` : budget.state === "warned" ? " (close)" : "";
  return `, limit ${tokens(budget.limit)}${state}`;
}

/** `5M` → 5 000 000, `500k` → 500 000, `1200000` → 1 200 000. */
function parseTokens(text: string): number {
  const match = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(text.trim());
  const count = match ? Math.round(Number(match[1]) * (match[2] === "" ? 1 : match[2]?.toLowerCase() === "k" ? 1_000 : 1_000_000)) : Number.NaN;
  if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`"${text}" is not a number of tokens; write for example 5000000, 500k or 5M`);
  return count;
}

/** `tropero budget lead-1`: trần token của cây và mức đã dùng. `--add 5M`: người nới trần. */
async function budget(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  const add = args.flags.get("add");
  if (args.flags.has("environment")) {
    const now =
      add === undefined
        ? await controlRequest<DayBudgetView>(troperoHome(), "GET", "budget/environment")
        : await controlRequest<DayBudgetView>(troperoHome(), "POST", "budget/environment", { add: parseTokens(String(add)) });
    if (add !== undefined) io.out("Limit raised for today.");
    for (const line of dayBudgetLines(now)) io.out(line);
    return add !== undefined && now.state === "closed" ? 1 : 0;
  }
  if (!session) throw new Error("budget needs a session or --environment, for example: tropero budget lead-1, tropero budget lead-1 --add 5M, or tropero budget --environment");
  if (add === undefined) {
    const { root, budget: now } = await controlRequest<{ root: string; budget: TreeBudget }>(troperoHome(), "GET", `budget?session=${encodeURIComponent(session)}`);
    if (now.limit === null) {
      io.out(`${root} and its agents have used ${tokens(now.used)} tokens. Trees have no token limit (limits.treeMaxTokens is 0).`);
      return 0;
    }
    io.out(`${root} and its agents have used ${tokens(now.used)} of ${tokens(now.limit)} tokens${now.added > 0 ? ` (${tokens(now.added)} of that limit added by you)` : ""}.`);
    if (now.state === "stopped") io.out(`The tree is stopped at the limit: its agents were stopped and ${root} cannot start new ones. Raise it with: tropero budget ${root} --add <tokens>`);
    else if (now.state === "warned") io.out(`The tree is close to the limit; at the limit its agents are stopped. Raise it with: tropero budget ${root} --add <tokens>`);
    return 0;
  }
  const { root, budget: now } = await controlRequest<{ root: string; budget: TreeBudget }>(troperoHome(), "POST", "budget", { session, add: parseTokens(String(add)) });
  io.out(`Limit raised. ${root} and its agents have used ${tokens(now.used)} of ${tokens(now.limit ?? 0)} tokens.`);
  if (now.state === "stopped") {
    io.err(`That is still at the limit, so ${root} cannot start agents yet. Add more with: tropero budget ${root} --add <tokens>`);
    return 1;
  }
  io.out(`${root} can start and continue agents. An agent that was stopped at the limit stays stopped until ${root} continues it.`);
  if (now.state === "warned") io.out("The tree is still close to the new limit.");
  return 0;
}

/** Trần token theo ngày của cả môi trường (D107), như `tropero budget --environment` và `tropero status` in nó. */
function dayBudgetLines(now: DayBudgetView): string[] {
  if (now.limit === null) return [`All sessions together have used ${tokens(now.used)} tokens today (${now.day}). There is no daily limit (limits.environmentTokensPerDay is 0).`];
  const lines = [`All sessions together have used ${tokens(now.used)} of ${tokens(now.limit)} tokens allowed for today (${now.day})${now.added > 0 ? `, ${tokens(now.added)} of that limit added by you` : ""}.`];
  const running = now.exposure === null ? "Agents already at work have no token limit of their own." : now.exposure === 0 ? "No agent is at work." : `Agents already at work may still use up to ${tokens(now.exposure)} more.`;
  const midnight = `midnight (in ${age(Math.max(0, now.reopensAt - Date.now()))})`;
  if (now.state === "closed") lines.push(`No new work is taken until ${midnight}. ${running} Allow more for today with: tropero budget --environment --add <tokens>`);
  else if (now.state === "warned") lines.push(`That is close to the limit; at the limit no new work is taken until ${midnight}. ${running}`);
  return lines;
}

/** `tropero stats [lead-1]`: mức dùng của từng cây, kể cả agent đã xong; và các bộ đếm hành vi của cây. */
async function stats(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const root = args.positional[1];
  const { trees } = await controlRequest<{ trees: import("@tropero/orchestrator").TreeView[] }>(troperoHome(), "GET", `trees?closed=1${root ? `&root=${encodeURIComponent(root)}` : ""}`);
  if (args.flags.has("json")) {
    io.out(JSON.stringify(trees, null, 2));
    return 0;
  }
  if (trees.length === 0) io.out('No tree is open. Name a session to see a finished one: "tropero stats lead-1".');
  for (const [index, tree] of trees.entries()) {
    if (index > 0) io.out("");
    io.out(`${treeTitle(tree)} in ${tree.cwd}`);
    io.out(
      table([
        ["SESSION", "STATE", "TURNS", "TOKENS", "CACHE READ", "TOOLS/TURN", "MODEL", "DEFINITION"],
        ...tree.nodes.map((node) => [
          `${"  ".repeat(node.depth)}${node.handle}`,
          node.state,
          String(node.turns),
          tokens(node.tokens),
          tokens(node.cacheTokens),
          node.toolTokens === null ? "-" : tokens(node.toolTokens),
          node.provider,
          node.definitionHash ? `${node.definition ?? node.role}@${node.definitionHash}` : (node.definition ?? node.role),
        ]),
        ["total", "", String(tree.total.turns), tokens(tree.total.tokens), tokens(tree.total.cacheTokens), "", "", ""],
      ]),
    );
    if (tree.budget.limit !== null) {
      const state = tree.budget.state === "stopped" ? " The tree is stopped at the limit." : tree.budget.state === "warned" ? " The tree is close to the limit." : "";
      io.out(`Token limit of the tree: ${tokens(tree.budget.used)} of ${tokens(tree.budget.limit)} used${tree.budget.added > 0 ? `, ${tokens(tree.budget.added)} of the limit added by you` : ""}.${state}`);
    }
    const counted = tree.counters;
    io.out(
      `Reminders to report: ${counted.nudges}. Reports refused: ${counted.rejections}. Alerts: ${counted.alerts}. Tasks stopped at a limit: ${counted.budgetStops}. Assignments sent again after a context compaction: ${counted.reanchors}.`,
    );
  }
  if (trees.length > 0) {
    io.out("");
    io.out("TOKENS is input plus output; tokens read from cache are counted apart. TOOLS/TURN is the estimated size of tropero's tool descriptions, which the session carries on every turn.");
  }
  return 0;
}

/** `tropero audit result:scout-1#4`: đường đi của một việc, từ lời của người tới kết quả, theo sổ cái (D65). */
async function audit(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const subject = args.positional[1];
  if (!subject) throw new Error("audit needs a session or a result, for example: tropero audit result:scout-1#4");
  const { audit: report } = await controlRequest<{ audit: import("@tropero/orchestrator").AuditReport }>(troperoHome(), "GET", `audit?subject=${encodeURIComponent(subject)}`);
  if (args.flags.has("json")) io.out(JSON.stringify(report, null, 2));
  else io.out((await import("@tropero/orchestrator")).renderAudit(report));
  return 0;
}

/** `tropero intent lead-1`: lời của người, đúng như agent trong cây nhận. */
async function intent(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  if (!session) throw new Error("intent needs a session, for example: tropero intent lead-1");
  const { intent: view } = await controlRequest<{ intent: import("@tropero/orchestrator").IntentView | null }>(troperoHome(), "GET", `intent?session=${encodeURIComponent(session)}`);
  if (!view) {
    io.out(`No words of the user are on record for ${session}: nothing was said to its lead yet, or limits.intentMaxChars is 0.`);
    return 0;
  }
  io.out(`What the user said to ${view.to}, as tropero copies it into every assignment in that tree (${view.ref}):`);
  io.out("");
  io.out(view.text);
  if (view.shortened) {
    io.out("");
    io.out(`This is the part that fits in an assignment. Agents read the rest with read_evidence on ${view.ref}.`);
  }
  return 0;
}

/** Ví dụ `45_000` → `45s`, `360_000` → `6m`, `7_200_000` → `2h`. */
function age(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** `tropero inbox`: mọi thứ đang chờ người, mỗi mục kèm việc tropero đã làm và lệnh kế tiếp. `--all`: thêm mục còn nằm ở chủ của agent. */
async function inbox(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const { inbox: items } = await controlRequest<{ inbox: import("@tropero/orchestrator").InboxItem[] }>(troperoHome(), "GET", "inbox");
  const all = args.flags.has("all");
  const shown = items.filter((item) => all || item.needsYou);
  const hidden = items.length - shown.length;
  if (args.flags.has("json")) {
    io.out(JSON.stringify(shown, null, 2));
    return 0;
  }
  const more = hidden > 0 ? `${hidden} open question(s) or alert(s) are with the agents' owners, not yours yet: "tropero inbox --all" shows them.` : "";
  if (shown.length === 0) {
    io.out(more === "" ? "Nothing is waiting for you, and no question or alert is open." : `Nothing is waiting for you. ${more}`);
    return 0;
  }
  for (const [index, item] of shown.entries()) {
    // Chỉ câu hỏi và cảnh báo có một quãng chờ đáng nêu; mục của cả cây thì không.
    const about = [item.subject ? `${item.kind}: ${item.subject}` : item.kind, item.kind === "question" || item.kind === "alert" || item.kind === "ask" ? age(item.waitingMs) : "", item.session === item.tree ? "" : `tree ${item.tree}`]
      .filter(Boolean)
      .join(", ");
    io.out(`${index + 1}. ${item.needsYou ? "" : "(not yours yet) "}${item.what} (${about})`);
    if (item.title !== "") io.out(`   Task: "${item.title}"`);
    for (const line of item.text.trim().split("\n")) io.out(`   ${line}`);
    io.out(`   So far: ${item.done}`);
    for (const [position, command] of item.next.entries()) io.out(`   ${position === 0 ? "Next:  " : "   or: "} ${command}`);
    io.out("");
  }
  if (more !== "") io.out(more);
  return 0;
}

/** `tropero answer scout-1 Use spaces.`: người dùng trả lời thay chủ của agent, hoặc trả lời một ghế đã hỏi mình bằng `ask_user`. */
async function answer(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const agent = args.positional[1];
  const text = args.positional.slice(2).join(" ").trim();
  if (!agent || text === "") throw new Error('answer needs a session and a text, for example: tropero answer scout-1 "Use spaces."');
  const done = await controlRequest<{ said: string }>(troperoHome(), "POST", "answer", { agent, answer: text });
  io.out(done.said);
  return 0;
}

/** `tropero call lead-1 delegate_agent '{"agent_type":"scout",…}'`: gọi một tool của chủ thay cho phiên đó. */
async function call(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const [, session, tool, ...rest] = args.positional;
  if (!session || !tool) throw new Error(`call needs a session and a tool, for example: tropero call lead-1 list_agents, or tropero call lead-1 steer_agent '{"agent":"scout-1","message":"Skip the tests."}'`);
  let parsed: unknown = {};
  if (rest.length > 0) {
    try {
      parsed = JSON.parse(rest.join(" "));
    } catch (error) {
      throw new Error(`the arguments of ${tool} must be one JSON object, for example '{"agent":"scout-1"}': ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const result = await controlRequest<{ text: string; isError?: boolean }>(troperoHome(), "POST", "call", { session, tool, args: parsed });
  (result.isError ? io.err : io.out)(result.text);
  return result.isError ? 1 : 0;
}

/** `tropero stop builder-1 wrong branch`: dừng một agent cùng cây con của nó; tên một Lead thì dừng mọi agent của Lead đó. */
async function stop(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  if (!session) throw new Error("stop needs a session, for example: tropero stop builder-1");
  const reason = args.positional.slice(2).join(" ");
  const { stopped } = await controlRequest<{ stopped: Awaited<ReturnType<import("@tropero/orchestrator").Orchestrator["stopAsUser"]>> }>(troperoHome(), "POST", "stop", { session, reason });
  let left = 0;
  for (const { agent, report } of stopped) {
    for (const handle of report.stopped) io.out(`stopped ${handle}${handle === agent ? (report.ref ? ` (what it had done is kept as ${report.ref})` : "") : ` (started under ${agent})`}`);
    for (const failure of report.failed) io.err(`could not stop ${failure.handle}: ${failure.reason}`);
    for (const handle of report.kept) io.err(`left ${handle} running: an agent below it could not be stopped`);
    left += report.failed.length + report.kept.length;
  }
  const owners = [...new Set(stopped.flatMap((entry) => (entry.owner && entry.report.stopped.length > 0 ? [entry.owner] : [])))];
  if (owners.length > 0) io.out(`${owners.join(", ")} ${owners.length === 1 ? "is" : "are"} told what you stopped.`);
  if (left > 0) io.err(`Some agents are still running. Run "tropero stop ${session}" again in a moment.`);
  return left > 0 ? 1 : 0;
}

/** `tropero halt manager-1`, `tropero halt --staff`, `tropero halt --all`: dừng các ghế (D102). Không gì trong đó chạy cho tới `tropero resume`. */
async function halt(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const { describeHalt } = await import("@tropero/orchestrator");
  const session = args.positional[1];
  const staff = args.flags.has("staff");
  const all = args.flags.has("all");
  if ([session !== undefined, staff, all].filter(Boolean).length !== 1) throw new Error("halt needs exactly one of a session, --staff or --all, for example: tropero halt manager-1");
  const report = await controlRequest<import("@tropero/orchestrator").HaltReport>(troperoHome(), "POST", "halt", session !== undefined ? { session } : staff ? { staff: true } : { all: true });
  const left = report.nodes.some((node) => node.running.length > 0 || node.turnKept !== null);
  (left ? io.err : io.out)(describeHalt(report, true));
  if (all) io.out('Until "tropero resume --all", no trigger with --auto opens a session or writes to one: its events are held, and "tropero inbox" says so.');
  return left ? 1 : 0;
}

/** `tropero resume manager-1`, `tropero resume --all`: cho các ghế đã bị dừng chạy lại (D102). Chỉ người làm được việc này. */
async function resume(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const session = args.positional[1];
  const all = args.flags.has("all");
  if ((session !== undefined) === all) throw new Error("resume needs a session or --all, for example: tropero resume manager-1");
  const { resumed } = await controlRequest<import("@tropero/orchestrator").ResumeReport>(troperoHome(), "POST", "resume", session !== undefined ? { session } : { all: true });
  if (resumed.length === 0) io.out('No session was halted any more. Triggers with --auto act on their events again.');
  else io.out(`Resumed ${resumed.join(", ")}. ${resumed.length === 1 ? "It reads" : "Each reads"} first that it was halted, then what was kept for it.`);
  return 0;
}

const LOGIN_LABEL = { room: "its own", shared: "this machine's", missing: "none" } as const;

/** `tropero room`: liệt kê room. `tropero room login pi zai`: chạy lệnh đăng nhập của chính agent trong room. */
async function room(args: Parsed, io: CliIo): Promise<number> {
  const home = troperoHome();
  const action = args.positional[1];
  if (action === "login") {
    const login = loginCommand(home, args.positional[2] ?? "", args.positional.slice(3));
    io.out(`Running "${login.command} ${login.args.join(" ")}" for the room at ${login.dir}`);
    const env: NodeJS.ProcessEnv = { ...process.env, ...login.env };
    // Biến này làm Claude Code ghi đăng nhập vào chỗ mặc định của máy thay vì vào room.
    delete env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    const result = spawnSync(login.command, login.args, { stdio: "inherit", env });
    if (result.error) throw new Error(`could not run ${login.command}: ${result.error.message}`);
    return result.status ?? 1;
  }
  if (action !== undefined) throw new Error(`unknown room command "${action}"; use "tropero room" or "tropero room login <claude|pi>"`);

  const rooms = await new Rooms({ home }).all();
  if (args.flags.has("json")) {
    io.out(JSON.stringify(rooms, null, 2));
    return 0;
  }
  io.out(table([["ROOM", "LOGIN", "DIRECTORY"], ...rooms.map((entry) => [entry.provider, LOGIN_LABEL[entry.login], entry.dir])]));
  for (const entry of rooms) for (const note of entry.notes) io.out(`\n${entry.provider}: ${note}`);
  io.out("\nAgents started by tropero use these directories instead of your own agent configuration.");
  io.out("Anything you put in a room (instructions, settings, skills) applies to every tropero agent of that kind.");
  io.out('The skills named "tropero-..." in a room are tropero\'s own playbooks: the daemon writes them again at every start.');
  return 0;
}

/** Giá trị như người đọc thấy: `[300, 600]` → `300,600`, chuỗi rỗng → `-`. */
const shown = (value: unknown) => (Array.isArray(value) ? value.join(",") || "-" : value === "" ? "-" : String(value));

/** `tropero config`: mọi khoá, giá trị hiệu lực và nguồn. `config set limits.taskMaxTurns 80`, `config unset port`. */
async function config(args: Parsed, io: CliIo): Promise<number> {
  const { loadConfig, writeSetting } = await import("./config.ts");
  const home = troperoHome();
  const action = args.positional[1];
  if (action === "set" || action === "unset") {
    const key = args.positional[2];
    const value = args.positional.slice(3).join(" ");
    if (!key || (action === "set" && args.positional.length < 4)) {
      throw new Error(action === "set" ? "config set needs a setting and a value, for example: tropero config set limits.taskMaxTurns 80" : "config unset needs a setting, for example: tropero config unset limits.taskMaxTurns");
    }
    const written = writeSetting(home, key, action === "set" ? value : null);
    const entry = loadConfig(home).entries.find((candidate) => candidate.key === key);
    io.out(action === "set" ? `${key} = ${shown(written.value)} in ${written.file}` : `${key} removed from ${written.file}; the default is ${shown(written.value)}`);
    if (entry && entry.source !== "config.json" && entry.source !== "default") io.out(`Note: ${entry.source} is set and overrides the file; the value in effect is ${shown(entry.value)}.`);
    io.out(key.startsWith("lead.") ? '"tropero lead" reads this each time it runs; the daemon does not need a restart.' : 'The daemon reads the file when it starts: restart "tropero serve" to apply this.');
    return 0;
  }
  if (action !== undefined) throw new Error(`unknown config command "${action}"; use "tropero config", "tropero config set <setting> <value>" or "tropero config unset <setting>"`);

  const loaded = loadConfig(home);
  if (args.flags.has("json")) {
    io.out(JSON.stringify({ file: loaded.file, settings: loaded.entries.map(({ key, value, source, env, describe }) => ({ key, value, source, env: env ?? null, describe })) }, null, 2));
    return 0;
  }
  io.out(table([["SETTING", "VALUE", "FROM", "WHAT IT DOES"], ...loaded.entries.map((entry) => [entry.key, shown(entry.value), entry.source, entry.env ? `${entry.describe} (${entry.env})` : entry.describe])]));
  io.out(`\nFile: ${loaded.file}`);
  io.out("Times are in seconds. A running daemon keeps the values it started with.");
  return 0;
}

export function run(argv: string[], terminal: CliIo): number | Promise<number> {
  // Mọi lệnh in qua đây: thứ agent viết, tên file và lời của máy chủ Git đều có thể nằm trong đầu ra của bất kỳ lệnh nào.
  const io: CliIo = { out: (text) => terminal.out(printable(text)), err: (text) => terminal.err(printable(text)) };
  const fail = (error: unknown): number => {
    const next = isTroperoError(error) && error.nextAction ? `\n${error.nextAction}` : "";
    io.err(`error: ${error instanceof Error ? error.message : String(error)}${next}`);
    return 1;
  };
  try {
    const args = parseArgs(argv[0] === "--version" ? ["version"] : argv, VALUED);
    if (args.flags.has("help")) {
      io.out(USAGE);
      return 0;
    }
    const command = args.positional[0];
    const stray = command !== undefined && Object.hasOwn(FLAGS, command) ? [...args.flags.keys()].find((flag) => !FLAGS[command]?.includes(flag)) : undefined;
    if (stray !== undefined) {
      io.err(`"tropero ${command}" has no option --${stray}. "tropero help" lists the options of each command; text that starts with -- goes after a lone --.`);
      return 2;
    }
    switch (command) {
      case "serve":
        return serve(args, io, argv).catch(fail);
      case "inbox":
        return inbox(args, io).catch(fail);
      case "budget":
        return budget(args, io).catch(fail);
      case "renew":
        return renew(args, io).catch(fail);
      case "answer":
        return answer(args, io).catch(fail);
      case "approve":
        return decide(args, io, true).catch(fail);
      case "deny":
        return decide(args, io, false).catch(fail);
      case "lead":
      case "manager":
      case "chief":
        return seat(command, args, io).catch(fail);
      case "close":
        return close(args, io).catch(fail);
      case "status":
        return status(args, io).catch(fail);
      case "stats":
        return stats(args, io).catch(fail);
      case "call":
        return call(args, io).catch(fail);
      case "stop":
        return stop(args, io).catch(fail);
      case "halt":
        return halt(args, io).catch(fail);
      case "resume":
        return resume(args, io).catch(fail);
      case "intent":
        return intent(args, io).catch(fail);
      case "audit":
        return audit(args, io).catch(fail);
      case "config":
        return config(args, io).catch(fail);
      case "definitions":
        return definitions(args, io);
      case "room":
        return room(args, io).catch(fail);
      case "prepare":
        return prepare(args, io).catch(fail);
      case "trigger":
        return trigger(args, io).catch(fail);
      case "plugin":
        return plugin(args, io).catch(fail);
      case "trust":
        return trust(args, io, true);
      case "untrust":
        return trust(args, io, false);
      case "version":
        io.out(VERSION);
        return 0;
      case undefined:
      case "help":
        io.out(USAGE);
        return 0;
      default:
        io.err(`unknown command "${command}"\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    return fail(error);
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), { out: (text) => console.log(text), err: (text) => console.error(text) });
}

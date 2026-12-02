import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { isTroperoError } from "@tropero/core";
import { TrustStore, loadRoster, locateProject, resolveRosterDirs, troperoHome, type AgentDefinition } from "@tropero/definitions";
import { Rooms, loginCommand } from "@tropero/rooms";

const DEFAULT_PASEO_URL = "ws://127.0.0.1:6767/ws";

const USAGE = `Usage: tropero <command> [options]

Commands:
  serve [--paseo <ws-url>] [--port <n>] [--strict] [--no-rooms] [--notify <command>] [--no-supervise]
                                       Run the tropero daemon in the foreground; it restarts itself after a crash
  lead --provider <provider/model> [--cwd <dir>] [--title <text>] [prompt...]
                                       Open a Lead session that can delegate work
  status [--json]                      Show the daemon and its sessions
  questions [--json]                   List the questions agents are waiting on
  answer <agent> <text...>             Answer an agent's question yourself, in place of its owner
  room [--json]                        Show the rooms: the agent configuration tropero's agents run with
  room login <claude|pi> [args...]     Give a room its own login, using the agent's own login command
  definitions [--cwd <dir>] [--json]   Show the effective agent definitions
  trust [<dir>]                        Trust a project so its definitions load
  untrust [<dir>]                      Stop trusting a project

Environment:
  TROPERO_HOME        Data directory (default ~/.tropero)
  TROPERO_PASEO_URL   Paseo daemon to connect to (default ${DEFAULT_PASEO_URL})
  TROPERO_PORT        Port for agent tools and the control API (default 6810)
  TROPERO_NOTIFY_COMMAND  Shell command to run when a question needs you (details in TROPERO_AGENT, TROPERO_QUESTION, ...)
  TROPERO_MAX_RSS_MB  Memory limit; above it the daemon stops cleanly and is restarted (default 1536)
  TROPERO_QUESTION_REMIND_SECONDS    Waits before each reminder of an unanswered question (default "300,600")
  TROPERO_QUESTION_ESCALATE_SECONDS  Wait before an unanswered question moves one level up (default 1800; 0 turns it off)
`;

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

interface Parsed {
  positional: string[];
  flags: Map<string, string | true>;
}

/** `["definitions", "--cwd", "/repo", "--json"]` → positional `["definitions"]`, flags `{cwd: "/repo", json: true}`. */
function parseArgs(argv: string[], valued: string[]): Parsed {
  const parsed: Parsed = { positional: [], flags: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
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

function trust(args: Parsed, io: CliIo, trusted: boolean): number {
  const project = locateProject(args.positional[1] ?? process.cwd());
  const store = new TrustStore(troperoHome());
  if (trusted) store.trust(project.root);
  else store.untrust(project.root);
  io.out(`${trusted ? "trusted" : "no longer trusted"}: ${project.root}`);
  return 0;
}

/** Mã thoát của tiến trình làm việc khi nó tự dừng vì một lỗi không chạy tiếp được. Bộ giám sát khởi động lại. */
const EXIT_FATAL = 70;

/**
 * Bộ giám sát: chạy daemon thành tiến trình con và khởi động lại khi nó chết bất ngờ (crash, bị giết, quá bộ nhớ).
 * Trạng thái nằm cả trong sổ cái, nên tiến trình mới làm tiếp đúng chỗ tiến trình cũ dừng.
 * Khoảng chờ gấp đôi dần tới 30 giây; chạy ổn một phút thì tính lại từ đầu. Lần khởi động đầu thất bại thì không thử lại:
 * đó là lỗi cấu hình (sai địa chỉ Paseo, cổng bận), người dùng cần thấy ngay.
 */
async function supervise(argv: string[], io: CliIo): Promise<number> {
  let stopping = false;
  let child: ReturnType<typeof spawn> | null = null;
  const forward = (signal: NodeJS.Signals) => {
    stopping = true;
    child?.kill(signal);
  };
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));

  let everRan = false;
  let failures = 0;
  for (;;) {
    const started = Date.now();
    child = spawn(process.execPath, [...process.execArgv, process.argv[1] as string, "serve", "--no-supervise", ...argv], { stdio: "inherit" });
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child?.once("exit", (code, signal) => resolve({ code, signal }));
      child?.once("error", () => resolve({ code: 1, signal: null }));
    });
    const uptime = Date.now() - started;
    if (stopping || exit.code === 0) return exit.code ?? 0;
    if (uptime > 10_000) everRan = true;
    if (!everRan && exit.code !== EXIT_FATAL && exit.signal === null) return exit.code ?? 1;
    failures = uptime > 60_000 ? 0 : failures + 1;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5));
    io.err(`[tropero] the daemon stopped unexpectedly (${exit.signal ?? `exit code ${exit.code}`}); restarting in ${Math.round(delay / 1000)}s`);
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (stopping) return 0;
  }
}

/** `"300,600"` → `[300_000, 600_000]`. Trả về `null` khi biến không được đặt. */
function secondsList(name: string): number[] | null {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return null;
  const values = raw.split(",").map((part) => Number(part.trim()));
  if (values.some((value) => !Number.isFinite(value) || value < 0)) throw new Error(`${name} must be a comma-separated list of seconds, for example "300,600"; got "${raw}"`);
  return values.map((value) => value * 1000);
}

/** Chạy daemon ở tiền cảnh tới khi nhận SIGINT hoặc SIGTERM. */
async function serve(args: Parsed, io: CliIo, argv: string[]): Promise<number> {
  if (!args.flags.has("no-supervise")) return supervise(argv.filter((arg, index) => !(arg === "serve" && index === argv.indexOf("serve"))), io);
  const { startDaemon, DEFAULT_PORT } = await import("./daemon.ts");
  const { PaseoHost } = await import("@tropero/host-paseo");
  const url = String(args.flags.get("paseo") ?? process.env.TROPERO_PASEO_URL ?? DEFAULT_PASEO_URL);
  const port = Number(args.flags.get("port") ?? process.env.TROPERO_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`invalid port "${String(args.flags.get("port") ?? process.env.TROPERO_PORT)}"`);
  const maxRssMb = Number(process.env.TROPERO_MAX_RSS_MB ?? 0);
  const notify = args.flags.get("notify") ?? process.env.TROPERO_NOTIFY_COMMAND;
  const remind = secondsList("TROPERO_QUESTION_REMIND_SECONDS");
  const escalate = secondsList("TROPERO_QUESTION_ESCALATE_SECONDS");
  if (escalate && escalate.length !== 1) throw new Error("TROPERO_QUESTION_ESCALATE_SECONDS takes one number of seconds");
  const limits = {
    ...(remind ? { questionRemindAfterMs: remind } : {}),
    ...(escalate ? { questionEscalateAfterMs: escalate[0] as number, humanRepeatMs: Math.max(escalate[0] as number, 60_000) } : {}),
  };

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

  const host = new PaseoHost({ url, ...(process.env.TROPERO_PASEO_PASSWORD ? { password: process.env.TROPERO_PASEO_PASSWORD } : {}) });
  await host.connect();
  let daemon;
  try {
    daemon = await startDaemon({
      home: troperoHome(),
      host,
      port,
      log: (line) => io.err(`[tropero] ${line}`),
      orchestrator: { onUnsupported: args.flags.has("strict") ? "fail" : "drop", limits },
      onFatal: fatal,
      ...(typeof notify === "string" && notify !== "" ? { notifyCommand: notify } : {}),
      ...(Number.isFinite(maxRssMb) && maxRssMb > 0 ? { maxRssMb } : {}),
      ...(args.flags.has("no-rooms") ? { rooms: false as const } : {}),
    });
  } catch (error) {
    await host.close();
    throw error;
  }
  await done;
  await daemon.close();
  await host.close();
  return exitCode;
}

async function lead(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const provider = args.flags.get("provider") ?? process.env.TROPERO_LEAD_PROVIDER;
  if (typeof provider !== "string" || !provider.includes("/")) {
    throw new Error('lead needs --provider <provider/model>, for example "--provider claude/claude-sonnet-5-5"');
  }
  const cwd = path.resolve(String(args.flags.get("cwd") ?? process.cwd()));
  const prompt = args.positional.slice(1).join(" ");
  const title = args.flags.get("title");
  const created = await controlRequest<{ handle: string; hostSessionId: string; provider: string; cwd: string }>(troperoHome(), "POST", "lead", {
    provider,
    cwd,
    ...(prompt ? { prompt } : {}),
    ...(typeof title === "string" ? { title } : {}),
  });
  io.out(`${created.handle} is ready on ${created.provider} in ${created.cwd}`);
  io.out(`Paseo agent: ${created.hostSessionId}`);
  io.out(`Talk to it in the Paseo app, or run: paseo attach ${created.hostSessionId}`);
  return 0;
}

async function status(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const report = await controlRequest<import("./daemon.ts").StatusReport>(troperoHome(), "GET", "status");
  if (args.flags.has("json")) {
    io.out(JSON.stringify(report, null, 2));
    return 0;
  }
  io.out(`daemon pid ${report.pid}; host ${report.host.name} ${report.host.version ?? "unknown"} (${report.host.connected ? "connected" : "disconnected"})`);
  io.out(`up ${age(report.uptimeMs)}, memory ${report.memory.rssMb} MB`);
  io.out(`${report.openRequests} task(s) in progress, ${report.unconfirmedMessages} message(s) awaiting receipt`);
  const waiting = report.questions.filter((question) => question.needsHuman);
  const asked = report.questions.filter((question) => question.kind === "question").length;
  const alerts = report.questions.length - asked;
  if (report.questions.length > 0) {
    io.out(
      [asked > 0 ? `${asked} question(s) waiting for an answer` : "", alerts > 0 ? `${alerts} open alert(s)` : ""].filter(Boolean).join(", ") +
        (waiting.length > 0 ? `; ${waiting.length} need you (${waiting.map((question) => question.agent).join(", ")}): run "tropero questions"` : ""),
    );
  }
  if (report.sessions.length > 0) {
    io.out("");
    io.out(
      table([
        ["HANDLE", "ROLE", "DEFINITION", "PROVIDER", "OWNER", "STATE"],
        ...report.sessions.map((s) => [s.handle ?? "-", s.role, s.definition ?? "-", s.provider, s.owner ?? "-", s.state]),
      ]),
    );
  }
  return 0;
}

/** Ví dụ `45_000` → `45s`, `360_000` → `6m`, `7_200_000` → `2h`. */
function age(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
}

/** `tropero questions`: các câu hỏi agent đang chờ và các cảnh báo còn mở, cái cần người đứng trước. */
async function questions(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const report = await controlRequest<import("./daemon.ts").StatusReport>(troperoHome(), "GET", "status");
  if (args.flags.has("json")) {
    io.out(JSON.stringify(report.questions, null, 2));
    return 0;
  }
  if (report.questions.length === 0) {
    io.out("No agent is waiting for an answer, and no alert is open.");
    return 0;
  }
  const ordered = [...report.questions].sort((a, b) => Number(b.needsHuman) - Number(a.needsHuman) || a.askedAt - b.askedAt);
  for (const question of ordered) {
    const who = question.needsHuman ? "NEEDS YOU" : `waiting on ${question.owner ?? "its owner"}`;
    // Cảnh báo do tropero viết: không trả lời được, chỉ xem rồi xử lý agent.
    const what = question.kind === "alert" ? ` alert (${question.subject ?? "alert"})` : "";
    io.out(`${question.agent} "${question.title}"${what}: ${who}, ${age(question.waitingMs)}, reminded ${question.reminders}x`);
    for (const line of question.question.trim().split("\n")) io.out(`  ${line}`);
    io.out("");
  }
  if (report.questions.some((question) => question.kind === "question")) io.out('Answer a question yourself with: tropero answer <agent> "<your answer>"');
  if (report.questions.some((question) => question.kind === "alert")) io.out("An alert closes when what it reports stops being true, or when the agent finishes or is stopped.");
  return 0;
}

/** `tropero answer scout-1 Use spaces.`: người dùng trả lời thay chủ của agent. */
async function answer(args: Parsed, io: CliIo): Promise<number> {
  const { controlRequest } = await import("./daemon.ts");
  const agent = args.positional[1];
  const text = args.positional.slice(2).join(" ").trim();
  if (!agent || text === "") throw new Error('answer needs an agent and a text, for example: tropero answer scout-1 "Use spaces."');
  const done = await controlRequest<{ handle: string; owner: string | null }>(troperoHome(), "POST", "answer", { agent, answer: text });
  io.out(`Answer sent. ${done.handle} continues its task${done.owner ? `; ${done.owner} is told that you answered` : ""}.`);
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
  return 0;
}

export function run(argv: string[], io: CliIo): number | Promise<number> {
  const fail = (error: unknown): number => {
    const next = isTroperoError(error) && error.nextAction ? `\n${error.nextAction}` : "";
    io.err(`error: ${error instanceof Error ? error.message : String(error)}${next}`);
    return 1;
  };
  try {
    const args = parseArgs(argv, ["cwd", "paseo", "port", "provider", "title", "notify"]);
    switch (args.positional[0]) {
      case "serve":
        return serve(args, io, argv).catch(fail);
      case "questions":
        return questions(args, io).catch(fail);
      case "answer":
        return answer(args, io).catch(fail);
      case "lead":
        return lead(args, io).catch(fail);
      case "status":
        return status(args, io).catch(fail);
      case "definitions":
        return definitions(args, io);
      case "room":
        return room(args, io).catch(fail);
      case "trust":
        return trust(args, io, true);
      case "untrust":
        return trust(args, io, false);
      case undefined:
      case "help":
        io.out(USAGE);
        return 0;
      default:
        io.err(`unknown command "${args.positional[0]}"\n\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    return fail(error);
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), { out: (text) => console.log(text), err: (text) => console.error(text) });
}

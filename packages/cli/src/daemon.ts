import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { TroperoError, isTroperoError, toTroperoError } from "@tropero/core";
import { TrustStore, installPlaybooks, loadRoster, resolveRosterDirs } from "@tropero/definitions";
import { MIN_GIT, gitVersion } from "@tropero/git";
import type { HostAdapter } from "@tropero/host";
import { Ledger, SEAT_ROLES, type LeadMode, type SeatRole } from "@tropero/ledger";
import { createMcpHandler } from "@tropero/mcp";
import { LEAD_MODES, MCP_SERVER_NAME, Orchestrator, TRIGGER_BODY_MAX, describeAnswer, describeDecision, haltedAll, overviewActs, projectActs, type DayBudgetView, type InboxItem, type OrchestratorOptions, type ProjectWorkView, type RemoteLinks, type TreeView, type WorkOptions } from "@tropero/orchestrator";
import { Rooms } from "@tropero/rooms";
import { Runtime } from "@tropero/runtime";

import { DEFAULT_MAX_RSS_MB, DEFAULT_PORT, changedOnScreen, loadConfig, settingsView, type Config } from "./config.ts";
import { definitionsShown, listTriggers, putTrigger, removeTrigger, setSetting, setTrust } from "./files.ts";
import { dayBudgetLines, parseTokens, remoteLines, roomsShown, said, saidClose, saidDayRaised, saidHalt, saidRenew, saidResume, saidSeat, stopLines, treeRaisedLines } from "./say.ts";
import { TriggerFiles } from "./triggers.ts";
import { VERSION } from "./version.ts";

const LEASE_KEY = "daemon";
const LEASE_TTL_MS = 30_000;
const CONTROL_BODY_MAX = 1024 * 1024;
const WATCHDOG_MS = 60_000;

export interface DaemonOptions {
  home: string;
  host: HostAdapter;
  port?: number;
  log?: (line: string) => void;
  orchestrator?: Pick<OrchestratorOptions, "onUnsupported" | "limits" | "coalesceMs" | "sweepMs" | "debounceMs" | "retentionMs" | "expireAfterMs" | "healthEveryMs" | "modelChoices" | "candidates" | "peers" | "remote">;
  outbox?: { deliverTimeoutMs?: number; resendGraceMs?: number; confirmGraceMs?: number };
  lead?: OrchestratorOptions["lead"];
  attach?: readonly string[];
  rooms?: Rooms | false;
  /**
   * Shell command run when an item enters the user's queue (or is still there after a while). Details are in environment variables:
   * `TROPERO_EVENT` (`question`, `alert`, `budget`, `renew`, `approval`, `ask`, `trigger`), `TROPERO_SUBJECT`, `TROPERO_SESSION`, `TROPERO_TREE`,
   * `TROPERO_OWNER`, `TROPERO_TITLE`, `TROPERO_WHAT`, `TROPERO_TEXT`, `TROPERO_NEXT`, `TROPERO_WAITING_SECONDS`.
   */
  notifyCommand?: string | null;
  /** Above this resident memory the process stops in order, so the supervisor restarts it before the operating system kills it. */
  maxRssMb?: number;
  onFatal?: (reason: string) => void;
  /** The settings this daemon started with, flags of "tropero serve" included. Left out: the settings file as it is at the start. */
  settings?: Config["entries"];
  /** Stops this process so that its supervisor starts it again. Left out when nothing would start it again. */
  onRestart?: () => void;
}

export interface DaemonInfo {
  pid: number;
  port: number;
  adminToken: string;
  startedAt: number;
  version: string;
}

export interface Daemon {
  info: DaemonInfo;
  ledger: Ledger;
  orchestrator: Orchestrator;
  close(): Promise<void>;
}

export interface StatusReport {
  pid: number;
  host: { name: string; version: string | null; connected: boolean };
  trees: TreeView[];
  sessions: Array<{ handle: string; role: string; definition: string | null; provider: string; owner: string | null; state: string; hostSessionId: string }>;
  openRequests: number;
  unconfirmedMessages: number;
  uptimeMs: number;
  memory: { rssMb: number; heapUsedMb: number };
  inbox: InboxItem[];
  counters: Record<string, number>;
  workOff: string | null;
  work: ProjectWorkView[];
  day: DayBudgetView;
  remote: RemoteLinks;
  version: string;
  /** What `tropero status` prints under its first lines: why Managers cannot give work, and the other machines. */
  notes: string[];
  daySaid: string;
  /** What the user can do with everything at once right now (D128): any of `halt_all`, `halt_staff`, `resume_all`, `raise_day`. */
  acts: string[];
}

const infoFile = (home: string) => path.join(home, "daemon.json");

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** One daemon per ledger. The lease of a dead process is taken back at once. */
function acquireDaemonLease(ledger: Ledger, holder: string): void {
  if (ledger.acquireLease(LEASE_KEY, holder, LEASE_TTL_MS)) return;
  const current = ledger.leaseHolder(LEASE_KEY);
  const pid = Number(current?.split(":")[1]);
  if (current && Number.isInteger(pid) && !pidAlive(pid) && ledger.releaseLease(LEASE_KEY, current) && ledger.acquireLease(LEASE_KEY, holder, LEASE_TTL_MS)) {
    return;
  }
  throw new TroperoError({
    category: "invalid_request",
    operation: "daemon.start",
    message: `Another tropero daemon is already running on this home (${current ?? "unknown holder"}).`,
    nextAction: "Stop it first, or use a different TROPERO_HOME.",
  });
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > CONTROL_BODY_MAX) {
      throw new TroperoError({ category: "invalid_request", operation: "control.body", message: `The request body is larger than ${CONTROL_BODY_MAX} bytes.` });
    }
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? {} : JSON.parse(text);
}

/** Text such as "5M" comes from the plugin, which checks no value itself (D128); a number comes from the command line. */
function tokensOf(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return parseTokens(value);
  } catch (error) {
    throw new TroperoError({ category: "invalid_request", operation: "control.budget", message: (error as Error).message });
  }
}

const TRIGGER_ADD = 'A trigger is added at the command line, which prints its secret once: tropero trigger add <name> --repo <owner/name> --on <event> --say "<your standing instruction>"';

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

/** Agent text put into an environment variable: NUL makes `spawn` throw, and the environment has a size limit. */
const envText = (text: string) => text.replaceAll("\0", "").slice(0, 4_000);

const describeWait = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 3_600_000)}h`);

/**
 * The tropero process: ties the ledger to the host, runs the orchestrator, and opens a local HTTP port for `/mcp` (agents' tools),
 * `/control/*` (the command line) and `/hooks/<source name>` (triggers, D114).
 */
/**
 * The key that derives hand-opened sessions' tokens (D121): a file only the owner can read, created on first run. It is not in the ledger,
 * so a copy of the ledger gives nobody a token (D126).
 */
function attachSecret(home: string): string {
  const file = path.join(home, "attach-secret");
  try {
    const kept = readFileSync(file, "utf8").trim();
    if (kept !== "") return kept;
  } catch {
  }
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
  const log = options.log ?? (() => {});
  // The data directory holds the user's words, agents' results and keys: only its owner may enter it (D126).
  mkdirSync(options.home, { recursive: true, mode: 0o700 });
  try {
    chmodSync(options.home, 0o700);
  } catch (error) {
    // Someone else's directory (for example `TROPERO_HOME=/tmp`): do not run where it cannot be locked.
    throw new TroperoError({
      category: "invalid_request",
      operation: "daemon.start",
      message: `tropero could not make its data directory, ${options.home}, readable by you alone.`,
      nextAction: "Give tropero a directory of its own that you own: set TROPERO_HOME to one, or leave it unset for ~/.tropero.",
      cause: error,
    });
  }
  const ledger = Ledger.open(path.join(options.home, "ledger.db"));
  const holder = `pid:${process.pid}:${randomBytes(4).toString("hex")}`;
  try {
    acquireDaemonLease(ledger, holder);
  } catch (error) {
    ledger.close();
    throw error;
  }

  const adminToken = randomBytes(32).toString("base64url");
  const onError = (error: unknown) => log(`error: ${error instanceof Error ? error.message : String(error)}`);
  const closers: Array<() => void | Promise<void>> = [() => ledger.close(), () => void ledger.releaseLease(LEASE_KEY, holder)];
  const unwind = async () => {
    for (const close of closers.splice(0).reverse()) await Promise.resolve(close()).catch(onError);
  };

  try {
    const server = http.createServer();
    await new Promise<void>((resolve, reject) => {
      const port = options.port ?? DEFAULT_PORT;
      server.once("error", (error: NodeJS.ErrnoException) =>
        reject(
          error.code === "EADDRINUSE"
            ? new TroperoError({ category: "invalid_request", operation: "daemon.listen", message: `Port ${port} on 127.0.0.1 is in use.`, nextAction: 'If another "tropero serve" runs, stop it first. Otherwise choose a port: tropero config set port <number>.' })
            : error,
        ),
      );
      server.listen(port, "127.0.0.1", resolve);
    });
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    );
    const port = (server.address() as AddressInfo).port;
    // The MCP URL is in the configuration of every session already created: a new port would cut them off from their tools.
    const previousPort = ledger.getConfig("daemon.port");
    if (previousPort && previousPort !== String(port)) {
      log(`warning: the port changed from ${previousPort} to ${port}; sessions created earlier can no longer reach their tools`);
    }
    ledger.setConfig("daemon.port", String(port));

    const mcpUrl = `http://127.0.0.1:${port}/mcp`;
    const rooms = options.rooms === false ? null : (options.rooms ?? new Rooms({ home: options.home, mcp: { name: MCP_SERVER_NAME, url: mcpUrl } }));
    if (!rooms) log("rooms are off: agents run with this machine's own agent configuration");
    for (const room of (await rooms?.all()) ?? []) {
      // Playbooks (D37) are tropero's skills in the room: written at every start, so the version shipped with the code is the one agents load.
      const playbooks = installPlaybooks(path.join(room.dir, "skills"), { modelOverrides: (options.orchestrator?.modelChoices ?? []).length > 0 });
      log(`room ${room.provider}: ${room.dir} (login: ${room.login}; playbooks: ${playbooks.join(", ")})`);
      if (room.login === "missing") for (const note of room.notes) log(`warning: ${note}`);
    }

    // Giving Leads work needs `git merge-tree --write-tree` (D81): with an older Git that tier is off rather than failing mid-integration.
    const found = await gitVersion();
    const workOff = found?.supported ? null : `Git ${MIN_GIT.join(".")} or newer is needed, and this machine has ${found ? found.raw : "no git that runs"}`;
    if (workOff !== null) log(`warning: Managers cannot give work to Leads: ${workOff}`);
    const trust = new TrustStore(options.home);
    const started = options.settings ?? loadConfig(options.home).entries;
    const triggerFiles = new TriggerFiles(options.home);
    let triggerProblem: string | null = null;
    const work: WorkOptions | null = workOff === null ? { dir: options.home } : null;

    const runtime = new Runtime({ host: options.host, ledger, onError, ...(options.outbox ? { outbox: options.outbox } : {}) });
    const orchestrator = new Orchestrator({
      host: options.host,
      ledger,
      outbox: runtime.outbox,
      rosterFor: (cwd) => loadRoster(resolveRosterDirs({ cwd, home: options.home }).dirs),
      mcpUrl,
      ...(rooms ? { sessionDefaults: (provider: string) => rooms.launchFor(provider) } : {}),
      onError,
      onNeedsHuman: (item) => needsHuman(item),
      trusted: (project) => trust.isTrusted(project),
      trust: (project) => trust.trust(project),
      distrust: (project) => trust.untrust(project),
      home: options.home,
      triggers: {
        sources: () => {
          const sources = triggerFiles.sources();
          // A broken declaration file means no source runs: say so once per breakage.
          if (triggerFiles.problem !== triggerProblem && (triggerProblem = triggerFiles.problem) !== null) log(`warning: ${triggerProblem}`);
          return sources;
        },
        secretOf: (name) => triggerFiles.secretOf(name),
      },
      ...(options.lead ? { lead: options.lead } : {}),
      attach: {
        providers: options.attach ?? [],
        secret: attachSecret(options.home),
        onAdopted: (seat) => log(`${seat.handle} is a session the user opened themself in ${seat.cwd} (${seat.provider}): it used a tropero tool, and is a Lead from now on`),
      },
      ...(work ? { work } : {}),
      ...options.orchestrator,
    });

    const needsHuman = (item: InboxItem): void => {
      // An item about an outside event carries that event's text: the log says only what it is; the user reads the rest in `tropero inbox`.
      const outside = item.kind === "trigger" || (item.kind === "approval" && item.subject === "trigger");
      const text = outside ? '"tropero inbox" shows it' : item.text.replaceAll(/\s+/g, " ").slice(0, 200);
      // An item about a whole tree just happened: no wait worth naming.
      const waited = item.kind === "question" || item.kind === "alert" ? `, for ${describeWait(item.waitingMs)}` : "";
      log(`needs you: ${item.what}${waited}: ${text} (next: ${item.next[0] ?? "tropero inbox"})`);
      if (!options.notifyCommand) return;
      try {
        const child = spawn("sh", ["-c", options.notifyCommand], {
          stdio: "ignore",
          timeout: 30_000,
          env: {
            ...process.env,
            TROPERO_EVENT: item.kind,
            TROPERO_SUBJECT: item.subject ?? "",
            TROPERO_SESSION: item.session,
            TROPERO_TREE: item.tree,
            TROPERO_OWNER: item.owner ?? "",
            TROPERO_TITLE: envText(item.title),
            TROPERO_WHAT: envText(item.what),
            TROPERO_TEXT: envText(item.text),
            TROPERO_NEXT: envText(item.next[0] ?? ""),
            TROPERO_WAITING_SECONDS: String(Math.round(item.waitingMs / 1000)),
          },
        });
        child.on("error", (error) => log(`warning: the notify command could not run: ${error.message}`));
        child.unref();
      } catch (error) {
        log(`warning: the notify command could not run: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const startedAt = Date.now();

    const mcp = createMcpHandler({ version: VERSION, resolveToken: (token) => ledger.resolveToken(token), surface: orchestrator, onList: (token, names) => ledger.noteListed(token, names) });
    const status = (): StatusReport => {
      const trees = orchestrator.trees();
      const day = orchestrator.environmentBudget();
      const remote = orchestrator.remoteLinks();
      return {
        pid: process.pid,
        host: { name: options.host.info().host, version: options.host.info().version, connected: options.host.isConnected() },
        trees,
        sessions: trees.flatMap((tree) =>
          tree.nodes.filter((node) => node.state !== "closed").map(({ handle, role, definition, provider, owner, state, hostSessionId }) => ({ handle, role, definition, provider, owner, state, hostSessionId })),
        ),
        openRequests: ledger.openRequests().length,
        unconfirmedMessages: ledger.unconfirmedMessages().length,
        uptimeMs: Date.now() - startedAt,
        memory: { rssMb: megabytes(process.memoryUsage.rss()), heapUsedMb: megabytes(process.memoryUsage().heapUsed) },
        inbox: orchestrator.inbox(),
        counters: {
          ...orchestrator.stats(),
          ...Object.fromEntries(Object.entries(options.host.diagnostics?.() ?? {}).map(([key, value]) => [`host.${key}`, value])),
          ...Object.fromEntries(Object.entries(ledger.counts()).map(([key, value]) => [`ledger.${key}`, value])),
        },
        workOff,
        work: orchestrator.workOverview(),
        day,
        remote,
        version: VERSION,
        notes: [...(workOff ? [`Managers cannot give work to Leads on this machine: ${workOff}.`] : []), ...remoteLines(remote)],
        daySaid: dayBudgetLines(day).join(" "),
        acts: overviewActs(trees, haltedAll(ledger), day),
      };
    };
    /**
     * The trigger door (D114). No token: a delivery is authenticated by the signature on its body. The body is read raw, because the signature
     * covers exactly the bytes sent; past the cap the rest is dropped without being kept in memory.
     */
    const hook = async (req: http.IncomingMessage, res: http.ServerResponse, name: string): Promise<void> => {
      if (req.method !== "POST") return void res.writeHead(405, { allow: "POST" }).end();
      const header = (key: string) => (typeof req.headers[key] === "string" ? (req.headers[key] as string) : undefined);
      const chunks: Buffer[] = [];
      let size = 0;
      // Unknown name or no signature: the answer is already known, so the body is not collected in memory.
      const heard = orchestrator.hasTrigger(name) && header("x-hub-signature-256") !== undefined;
      try {
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (heard && size <= TRIGGER_BODY_MAX) chunks.push(chunk as Buffer);
          else chunks.length = 0;
        }
      } catch {
        // The sender gave up: nothing to answer, and not this process's fault.
        return void res.destroy();
      }
      const reply = orchestrator.receiveTrigger({
        name,
        event: header("x-github-event"),
        delivery: header("x-github-delivery"),
        signature: header("x-hub-signature-256"),
        body: size > TRIGGER_BODY_MAX ? null : Buffer.concat(chunks),
      });
      // A refused or ignored delivery leaves only a counter; one taken into the ledger gets a log line with none of the body's text.
      if (reply.result === "taken" || reply.result === "waiting" || reply.result === "held") {
        log(`trigger ${name}: ${reply.result}${reply.reason ? ` (${reply.reason})` : ""}`);
      }
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: reply.result, ...(reply.reason ? { reason: reply.reason } : {}) }));
    };
    const control = async (req: http.IncomingMessage, res: http.ServerResponse, route: string, query: URLSearchParams): Promise<void> => {
      const send = (code: number, body: unknown) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${adminToken}`) return send(401, { error: { message: "Missing or wrong admin token." } });
      try {
        if (req.method === "GET" && route === "status") return send(200, status());
        if (req.method === "GET" && route === "trees") {
          const root = query.get("root");
          return send(200, { trees: orchestrator.trees({ closed: query.has("closed"), ...(root ? { root } : {}) }) });
        }
        if (req.method === "GET" && route === "intent") return send(200, { intent: await orchestrator.intentOf(query.get("session") ?? "") });
        if (req.method === "GET" && route === "audit") return send(200, { audit: orchestrator.auditOf(query.get("subject") ?? "") });
        if (req.method === "GET" && route === "inbox") return send(200, { inbox: orchestrator.inbox() });
        if (req.method === "GET" && route === "triggers") {
          const overview = { ...orchestrator.triggerOverview(), problem: triggerFiles.problem };
          return send(200, { ...overview, ...listTriggers(options.home, overview, port), add: TRIGGER_ADD });
        }
        if (req.method === "POST" && route === "trigger/change") {
          const body = (await readBody(req)) as Record<string, unknown>;
          const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : undefined);
          if (typeof body.name !== "string") throw new TroperoError({ category: "invalid_request", operation: "control.trigger", message: '"name" is required.' });
          // Only what "tropero trigger add --replace" changes without a new secret: the app has no place to show one (D128).
          const put = putTrigger(
            options.home,
            body.name,
            { say: text("say"), from: text("from"), perDay: text("perDay"), tokensPerDay: text("tokensPerDay"), auto: typeof body.auto === "boolean" ? body.auto : undefined },
            { replace: true, cwd: options.home, keepSecret: true, port },
          );
          log(`the user changed the trigger ${body.name}`);
          return send(200, { said: put.lines.join("\n") });
        }
        if (req.method === "POST" && route === "trigger/remove") {
          const body = (await readBody(req)) as { name?: unknown };
          if (typeof body.name !== "string") throw new TroperoError({ category: "invalid_request", operation: "control.trigger", message: '"name" is required.' });
          const done = removeTrigger(options.home, body.name);
          log(`the user removed the trigger ${body.name}`);
          return send(200, { said: done });
        }
        if (req.method === "GET" && route === "rooms") {
          const listed = roomsShown(await (rooms ?? new Rooms({ home: options.home })).all());
          return send(200, rooms ? listed : { ...listed, notes: ["Rooms are off (--no-rooms, or the setting rooms): agents run with this machine's own agent configuration.", ...listed.notes] });
        }
        if (req.method === "GET" && route === "definitions") {
          const cwd = query.get("cwd");
          if (!cwd) throw new TroperoError({ category: "invalid_request", operation: "control.definitions", message: '"cwd" is required.' });
          return send(200, definitionsShown(options.home, cwd));
        }
        if (req.method === "POST" && route === "renew") {
          const body = (await readBody(req)) as { session?: unknown; mode?: unknown; note?: unknown };
          if (typeof body.session !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.renew", message: '"session" is required.' });
          }
          const report = await orchestrator.renewSeat({
            session: body.session,
            ...(body.mode !== undefined ? { mode: body.mode as LeadMode } : {}),
            ...(body.note === false ? { note: false } : {}),
          });
          log(`${report.role} ${report.handle} renewed on ${report.provider} in ${report.mode} mode (${report.hostSessionId} replaces ${report.replaced}; handoff note: ${report.note ? "yes" : `no, ${report.noteMissing}`})`);
          return send(200, { ...report, said: saidRenew(report) });
        }
        if (req.method === "GET" && route === "environment") return send(200, await orchestrator.readEnvironment(query.get("filter")));
        if (req.method === "GET" && route === "budget/environment") return send(200, orchestrator.environmentBudget());
        if (req.method === "POST" && route === "budget/environment") {
          const body = (await readBody(req)) as { add?: unknown };
          const add = tokensOf(body.add);
          if (typeof add !== "number") throw new TroperoError({ category: "invalid_request", operation: "control.budget", message: 'A number of tokens in "add" is required.' });
          const raised = orchestrator.addEnvironmentBudget(add);
          log(`the user added ${add} tokens to today's limit of the environment (now ${raised.used} of ${raised.limit} used)`);
          return send(200, { ...raised, said: saidDayRaised(raised) });
        }
        if (req.method === "GET" && route === "budget") return send(200, orchestrator.budgetOfTree(query.get("session") ?? ""));
        if (req.method === "POST" && route === "budget") {
          const body = (await readBody(req)) as { session?: unknown; add?: unknown };
          const add = tokensOf(body.add);
          if (typeof body.session !== "string" || typeof add !== "number") {
            throw new TroperoError({ category: "invalid_request", operation: "control.budget", message: '"session" and a number of tokens in "add" are required.' });
          }
          const raised = orchestrator.addBudget({ session: body.session, tokens: add });
          log(`the user added ${add} tokens to the limit of ${raised.root}'s tree (now ${raised.budget.used} of ${raised.budget.limit} used)`);
          return send(200, { ...raised, said: said(treeRaisedLines(raised.root, raised.budget)) });
        }
        if (req.method === "GET" && route === "projects") {
          const { view } = await orchestrator.readEnvironment(query.get("filter"));
          const work = orchestrator.workOverview();
          const chief = orchestrator.trees().some((tree) => tree.role === "chief");
          const settings = loadConfig(options.home);
          return send(200, {
            projects: view.projects.map((project) => {
              const given = work.find((entry) => entry.project === project.key);
              return { ...project, work: given?.work ?? [], queue: given?.queue ?? [], acts: projectActs(project, chief) };
            }),
            moreProjects: view.moreProjects,
            unread: view.unread,
            seat: { provider: settings.get<string>("lead.provider"), mode: settings.get<string>("lead.mode"), modes: LEAD_MODES },
            // In a folder the list does not have: what "tropero lead --cwd <dir>" and "tropero trust <dir>" do.
            acts: ["lead", "manager", ...(chief ? [] : ["chief"]), "trust"],
          });
        }
        if (req.method === "GET" && route === "config") {
          const view = settingsView(options.home, started);
          const waiting = view.settings.filter((setting) => setting.waits).map((setting) => setting.key);
          return send(200, {
            ...view,
            waiting: waiting.length,
            said: [
              waiting.length === 0 ? "tropero runs with the settings shown here." : `${waiting.length === 1 ? "1 change waits" : `${waiting.length} changes wait`} for a restart of tropero: ${waiting.join(", ")}.`,
              ...(options.onRestart ? [] : ['This tropero was started with --no-supervise, so it cannot restart itself: stop it, and run "tropero serve" again.']),
            ].join(" "),
            acts: options.onRestart ? ["restart"] : [],
          });
        }
        if (req.method === "POST" && route === "config") {
          const body = (await readBody(req)) as { key?: unknown; value?: unknown };
          if (typeof body.key !== "string" || (typeof body.value !== "string" && body.value !== null)) {
            throw new TroperoError({ category: "invalid_request", operation: "control.config", message: '"key", and a text or null in "value", are required.' });
          }
          if (!changedOnScreen(body.key)) {
            throw new TroperoError({
              category: "invalid_request",
              operation: "control.config",
              message: `${body.key} is changed at the command line only: a wrong value would leave tropero unable to start, with no screen to put it right.`,
              nextAction: `Run: tropero config set ${body.key} <value>`,
            });
          }
          const done = setSetting(options.home, body.key, body.value);
          log(`the user ${body.value === null ? "removed" : "changed"} the setting ${body.key}`);
          return send(200, { said: done });
        }
        if (req.method === "POST" && route === "restart") {
          const restart = options.onRestart;
          if (!restart) {
            throw new TroperoError({
              category: "invalid_request",
              operation: "control.restart",
              message: "This tropero was started with --no-supervise, so nothing would start it again.",
              nextAction: 'Stop it, and run "tropero serve" again.',
            });
          }
          log("the user asked for a restart");
          send(200, { said: "tropero is restarting. It reads its settings again, and every session goes on where it was. The screens read again in a few seconds." });
          // After the answer has left: the process is about to stop listening.
          setTimeout(restart, 100);
          return;
        }
        if (req.method === "POST" && route === "trust") {
          const body = (await readBody(req)) as { dir?: unknown; trusted?: unknown };
          if (typeof body.dir !== "string" || typeof body.trusted !== "boolean") {
            throw new TroperoError({ category: "invalid_request", operation: "control.trust", message: '"dir" and true or false in "trusted" are required.' });
          }
          const done = setTrust(options.home, body.dir, body.trusted);
          log(`the user set ${done}`);
          return send(200, { said: done });
        }
        if (req.method === "POST" && route === "seat") {
          const body = (await readBody(req)) as { role?: unknown; provider?: unknown; cwd?: unknown; prompt?: unknown; title?: unknown; mode?: unknown };
          if (typeof body.cwd !== "string" || !SEAT_ROLES.includes(body.role as SeatRole)) {
            throw new TroperoError({ category: "invalid_request", operation: "control.seat", message: `"role" (one of ${SEAT_ROLES.join(", ")}) and "cwd" are required.` });
          }
          // Left out, the provider and a Lead's mode are the settings file's as it is now: what "tropero lead" without flags uses (D56).
          const settings = loadConfig(options.home);
          const provider = typeof body.provider === "string" && body.provider.trim() !== "" ? body.provider.trim() : settings.get<string>("lead.provider");
          if (!provider.includes("/")) {
            throw new TroperoError({
              category: "invalid_request",
              operation: "control.seat",
              message: `A ${body.role} needs a provider and a model, for example "claude/claude-sonnet-5-5".`,
              nextAction: "Name one, or set it once with: tropero config set lead.provider <provider/model>",
            });
          }
          const mode = body.mode ?? (body.role === "lead" ? settings.get<string>("lead.mode") : undefined);
          const seat = await orchestrator.openSeat({
            role: body.role as SeatRole,
            provider,
            cwd: body.cwd,
            // `openSeat` refuses an unknown value.
            ...(mode !== undefined ? { mode: mode as LeadMode } : {}),
            ...(typeof body.prompt === "string" && body.prompt !== "" ? { prompt: body.prompt } : {}),
            ...(typeof body.title === "string" && body.title !== "" ? { title: body.title } : {}),
          });
          log(`${seat.role} ${seat.handle} created on ${seat.provider} in ${seat.mode} mode (${seat.hostSessionId})`);
          const { staff, mute } = orchestrator.supervisionOf(seat);
          const created = { handle: seat.handle as string, id: seat.id, role: seat.role as SeatRole, hostSessionId: seat.hostSessionId, provider: seat.provider, cwd: seat.cwd, mode: seat.mode as string, staff, mute };
          return send(200, { ...created, said: saidSeat(created) });
        }
        if (req.method === "POST" && route === "close") {
          const body = (await readBody(req)) as { session?: unknown };
          if (typeof body.session !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.close", message: '"session" is required.' });
          }
          const report = await orchestrator.closeSeat({ session: body.session });
          log(`${report.role} ${report.handle} closed (${report.hostSessionId} stopped; ${report.undelivered.length} result(s) and ${report.mail.length} message(s) had not reached it${report.work ? `; its worktree: ${report.work.outcome.state}` : ""})`);
          return send(200, { ...report, said: saidClose(report) });
        }
        if (req.method === "POST" && route === "decide") {
          const body = (await readBody(req)) as { id?: unknown; approve?: unknown; confirm?: unknown; yes?: unknown; note?: unknown };
          if (typeof body.id !== "number" || !Number.isInteger(body.id) || typeof body.approve !== "boolean") {
            throw new TroperoError({ category: "invalid_request", operation: "control.decide", message: 'A whole number in "id" and true or false in "approve" are required.' });
          }
          const decided = await orchestrator.decide({ id: body.id, approve: body.approve, ...(typeof body.confirm === "string" ? { confirm: body.confirm } : {}), ...(body.yes === true ? { yes: true } : {}), ...(typeof body.note === "string" ? { note: body.note } : {}) });
          const did = decided.kind === "integrate" ? `${decided.what} (${decided.landing.state})` : decided.kind === "request" ? `${decided.what}${decided.askedBy === null ? "" : `, asked by ${decided.askedBy}`} (${decided.state})` : `removing ${decided.what} (${decided.outcome.state})`;
          log(`the user ${decided.approved ? "approved" : "denied"} item ${decided.id}: ${did}`);
          return send(200, { ...decided, said: describeDecision(decided, { reason: !decided.approved && typeof body.note === "string" && body.note.trim() !== "" }) });
        }
        if (req.method === "POST" && route === "answer") {
          const body = (await readBody(req)) as { agent?: unknown; answer?: unknown; item?: unknown };
          if (typeof body.agent !== "string" || typeof body.answer !== "string" || body.answer.trim() === "") {
            throw new TroperoError({ category: "invalid_request", operation: "control.answer", message: '"agent" and a non-empty "answer" are required.' });
          }
          const answered = await orchestrator.answerAsUser({ agent: body.agent, answer: body.answer, ...(typeof body.item === "string" ? { item: body.item } : {}) });
          log(`the user answered ${answered.closed ? `what ${answered.handle} asked them` : `the question of ${answered.handle}`}`);
          return send(200, { ...answered, said: describeAnswer(answered) });
        }
        if (req.method === "POST" && route === "call") {
          const body = (await readBody(req)) as { session?: unknown; tool?: unknown; args?: unknown };
          if (typeof body.session !== "string" || typeof body.tool !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.call", message: '"session" and "tool" are required.' });
          }
          const result = await orchestrator.callAsUser({ session: body.session, tool: body.tool, args: body.args ?? {} });
          log(`the user called ${body.tool} for ${body.session}${result.isError ? " (refused)" : ""}`);
          return send(200, { ...result, said: result.text });
        }
        if (req.method === "POST" && route === "stop") {
          const body = (await readBody(req)) as { session?: unknown; reason?: unknown };
          if (typeof body.session !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.stop", message: '"session" is required.' });
          }
          const stopped = await orchestrator.stopAsUser({ session: body.session, ...(typeof body.reason === "string" && body.reason.trim() !== "" ? { reason: body.reason.trim() } : {}) });
          log(`the user stopped ${stopped.flatMap((entry) => entry.report.stopped).join(", ") || "nothing"} (asked for ${body.session})`);
          return send(200, { stopped, said: said(stopLines(stopped, body.session)) });
        }
        if (req.method === "POST" && route === "halt") {
          const body = (await readBody(req)) as { session?: unknown; staff?: unknown; all?: unknown };
          const scope = typeof body.session === "string" ? { session: body.session } : body.staff === true ? { staff: true as const } : body.all === true ? { all: true as const } : null;
          if (scope === null) throw new TroperoError({ category: "invalid_request", operation: "control.halt", message: 'One of "session", "staff": true or "all": true is required.' });
          const report = await orchestrator.haltSeats(scope);
          const fresh = report.nodes.filter((node) => node.state === "halted").map((node) => node.handle);
          const left = report.nodes.flatMap((node) => node.running);
          log(`the user halted ${fresh.join(", ") || "nothing new"} (${report.nodes.reduce((count, node) => count + node.stopped.length, 0)} agent(s) stopped${left.length > 0 ? `; still running: ${left.join(", ")}` : ""})`);
          return send(200, { ...report, said: saidHalt(report, scope !== null && "all" in scope) });
        }
        if (req.method === "POST" && route === "resume") {
          const body = (await readBody(req)) as { session?: unknown; all?: unknown };
          const target = typeof body.session === "string" ? { session: body.session } : body.all === true ? { all: true as const } : null;
          if (target === null) throw new TroperoError({ category: "invalid_request", operation: "control.resume", message: 'One of "session" or "all": true is required.' });
          const report = orchestrator.resumeSeats(target);
          log(`the user resumed ${report.resumed.join(", ")}`);
          return send(200, { ...report, said: saidResume(report) });
        }
        if (req.method === "POST" && route === "attach") {
          const body = (await readBody(req)) as { session?: unknown; provider?: unknown; cwd?: unknown };
          if (typeof body.session !== "string" || typeof body.provider !== "string" || typeof body.cwd !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.attach", message: '"session", "provider" and "cwd" are required.' });
          }
          return send(200, orchestrator.attachSession({ session: body.session, provider: body.provider, cwd: body.cwd }));
        }
        return send(404, { error: { message: `No such control route: ${req.method} ${route}.` } });
      } catch (error) {
        const failure = toTroperoError(error, `control.${route}`);
        return send(failure.category === "internal_failure" ? 500 : 400, { error: failure.toJSON() });
      }
    };
    server.on("request", (req, res) => {
      // The caller chose the path: a malformed URL (for example `//`) must not kill the process.
      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://localhost");
      } catch {
        return void res.writeHead(400).end();
      }
      if (url.pathname === "/mcp") return void mcp(req, res);
      if (url.pathname.startsWith("/hooks/")) {
        return void hook(req, res, url.pathname.slice("/hooks/".length)).catch((error: unknown) => {
          onError(error);
          if (!res.headersSent) res.writeHead(500).end();
        });
      }
      if (url.pathname.startsWith("/control/")) return void control(req, res, url.pathname.slice("/control/".length), url.searchParams);
      res.writeHead(404).end();
    });

    let fatal = false;
    const giveUp = (reason: string) => {
      if (fatal) return;
      fatal = true;
      log(`error: ${reason}`);
      options.onFatal?.(reason);
    };
    const renew = setInterval(() => {
      // A lost lease means another daemon writes the same ledger: going on would deliver messages twice.
      try {
        if (!ledger.acquireLease(LEASE_KEY, holder, LEASE_TTL_MS)) giveUp("lost the daemon lease to another process");
      } catch (error) {
        log(`error: could not renew the daemon lease: ${error instanceof Error ? error.message : String(error)}`);
      }
    }, LEASE_TTL_MS / 3);
    renew.unref();
    closers.push(() => clearInterval(renew));

    const maxRssMb = options.maxRssMb ?? DEFAULT_MAX_RSS_MB;
    const watchdog = setInterval(() => {
      const rssMb = megabytes(process.memoryUsage.rss());
      if (rssMb > maxRssMb) giveUp(`memory use is ${rssMb} MB, over the ${maxRssMb} MB limit; stopping so the supervisor can restart a clean process`);
    }, WATCHDOG_MS);
    watchdog.unref();
    closers.push(() => clearInterval(watchdog));

    await runtime.start();
    orchestrator.start();
    // A model the user allowed that the host cannot run: say so now, rather than let a Lead trip on it mid-work.
    for (const { model, reason } of await orchestrator.unusableModelChoices()) log(`warning: model ${model} in delegate.models cannot be used: ${reason}`);
    closers.push(() => {
      orchestrator.stop();
      runtime.stop();
    });

    const info: DaemonInfo = { pid: process.pid, port, adminToken, startedAt: Date.now(), version: VERSION };
    // Written through a temporary file: commands and the plugin read it at any time and must never see half of it.
    writeFileSync(`${infoFile(options.home)}.tmp`, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${infoFile(options.home)}.tmp`, infoFile(options.home));
    closers.push(() => rmSync(infoFile(options.home), { force: true }));
    log(`listening on http://127.0.0.1:${port} (host ${options.host.info().host} ${options.host.info().version ?? "unknown"})`);

    return { info, ledger, orchestrator, close: unwind };
  } catch (error) {
    await unwind();
    throw error;
  }
}

/** A command that can do its work without the daemon recognises exactly this error with `isNotRunning`. */
const NOT_RUNNING = "The tropero daemon is not running.";
const notRunning = () => new TroperoError({ category: "host_unavailable", operation: "daemon.connect", message: NOT_RUNNING, nextAction: 'Start it with "tropero serve".' });
export const isNotRunning = (error: unknown): boolean => isTroperoError(error) && error.message === NOT_RUNNING;

export function readDaemonInfo(home: string): DaemonInfo {
  let info: DaemonInfo;
  try {
    info = JSON.parse(readFileSync(infoFile(home), "utf8")) as DaemonInfo;
  } catch {
    info = { pid: 0, port: 0, adminToken: "", startedAt: 0, version: VERSION };
  }
  if (!info.pid || !pidAlive(info.pid)) throw notRunning();
  // After an upgrade the old daemon may still run and silently ignore what a new command sends. No half-understood conversation.
  if (info.version !== VERSION) {
    throw new TroperoError({
      category: "host_unavailable",
      operation: "daemon.connect",
      message: `The running daemon is ${info.version ? `tropero ${info.version}` : "an earlier tropero"}, and this command is tropero ${VERSION}.`,
      nextAction: 'After an upgrade, stop the daemon (Ctrl-C where "tropero serve" runs) and start it again with this tropero; sessions and their work are kept. If two tropero are installed, use the one that started the daemon.',
    });
  }
  return info;
}

export async function controlRequest<T>(home: string, method: "GET" | "POST", route: string, body?: unknown): Promise<T> {
  const info = readDaemonInfo(home);
  const response = await fetch(`http://127.0.0.1:${info.port}/control/${route}`, {
    method,
    headers: { authorization: `Bearer ${info.adminToken}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => {
    // A dead daemon's file is still there, and its pid now belongs to another process: nobody listens on the port.
    throw notRunning();
  });
  const payload = (await response.json()) as { error?: { message?: string; category?: string; nextAction?: string | null } };
  if (!response.ok) {
    throw new TroperoError({
      category: (payload.error?.category as "invalid_request" | undefined) ?? "internal_failure",
      operation: `control.${route}`,
      message: payload.error?.message ?? `The daemon answered ${response.status}.`,
      ...(payload.error?.nextAction ? { nextAction: payload.error.nextAction } : {}),
    });
  }
  return payload as T;
}

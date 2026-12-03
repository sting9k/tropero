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
import { MCP_SERVER_NAME, Orchestrator, TRIGGER_BODY_MAX, describeAnswer, describeDecision, type DayBudgetView, type InboxItem, type OrchestratorOptions, type ProjectWorkView, type RemoteLinks, type TreeView, type WorkOptions } from "@tropero/orchestrator";
import { Rooms } from "@tropero/rooms";
import { Runtime } from "@tropero/runtime";

import { DEFAULT_MAX_RSS_MB, DEFAULT_PORT } from "./config.ts";
import { TriggerFiles } from "./triggers.ts";
import { VERSION } from "./version.ts";

const LEASE_KEY = "daemon";
const LEASE_TTL_MS = 30_000;
/** Thân của một lời gọi điều khiển không bao giờ cần lớn hơn chừng này. */
const CONTROL_BODY_MAX = 1024 * 1024;
const WATCHDOG_MS = 60_000;

export interface DaemonOptions {
  /** Thư mục dữ liệu: sổ cái `ledger.db` và `daemon.json`. */
  home: string;
  host: HostAdapter;
  /** Cổng của MCP và API điều khiển. `0`: để hệ điều hành chọn (chỉ dùng cho kiểm thử). */
  port?: number;
  log?: (line: string) => void;
  orchestrator?: Pick<OrchestratorOptions, "onUnsupported" | "limits" | "coalesceMs" | "sweepMs" | "debounceMs" | "retentionMs" | "expireAfterMs" | "healthEveryMs" | "modelChoices" | "candidates" | "peers" | "remote">;
  outbox?: { deliverTimeoutMs?: number; resendGraceMs?: number; confirmGraceMs?: number };
  /** Provider và chế độ của Lead mà tropero mở thay một Manager (G9) hay một Chief (G10). */
  lead?: OrchestratorOptions["lead"];
  /** Provider mà phiên người tự mở trong app của host được gắn tool (D121), ví dụ `["claude"]`. Bỏ trống: không phiên nào. */
  attach?: readonly string[];
  /** `false`: agent chạy với cấu hình của máy thay vì trong room. Mặc định: room ở `<home>/rooms`. */
  rooms?: Rooms | false;
  /**
   * Lệnh shell chạy mỗi khi một mục vào hàng chờ của người (hoặc vẫn nằm đó sau một quãng nữa), ví dụ để bắn thông báo ra màn hình.
   * Chi tiết nằm trong biến môi trường: `TROPERO_EVENT` (`question`, `alert`, `budget`, `renew`, `approval`, `ask`, `trigger`), `TROPERO_SUBJECT`, `TROPERO_SESSION`, `TROPERO_TREE`,
   * `TROPERO_OWNER`, `TROPERO_TITLE`, `TROPERO_WHAT`, `TROPERO_TEXT`, `TROPERO_NEXT`, `TROPERO_WAITING_SECONDS`.
   */
  notifyCommand?: string | null;
  /** Bộ nhớ thường trú vượt mức này thì tiến trình tự dừng có trật tự, để bộ giám sát khởi động lại thay vì bị hệ điều hành giết. */
  maxRssMb?: number;
  /** Tiến trình không nên chạy tiếp (mất lease, quá bộ nhớ). Người gọi đóng daemon và thoát với mã lỗi. */
  onFatal?: (reason: string) => void;
}

/** Nội dung `<home>/daemon.json`: cách CLI tìm và xác thực với daemon đang chạy. */
export interface DaemonInfo {
  pid: number;
  port: number;
  adminToken: string;
  startedAt: number;
  /** Bản tropero của daemon: một lệnh của bản khác không nói chuyện với nó (D125). */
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
  /** Mỗi cây một mục: phiên gốc và các agent còn mở của nó, cha trước con. */
  trees: TreeView[];
  /** Các phiên còn mở, dạng phẳng: cùng dữ liệu với `trees`, tiện cho script. */
  sessions: Array<{ handle: string; role: string; definition: string | null; provider: string; owner: string | null; state: string; hostSessionId: string }>;
  openRequests: number;
  unconfirmedMessages: number;
  uptimeMs: number;
  memory: { rssMb: number; heapUsedMb: number };
  /** Mọi câu hỏi và cảnh báo đang mở, cùng các cây gần chạm hoặc đã chạm trần token; mục cần người đứng trước. */
  inbox: InboxItem[];
  /** Số đo nội bộ: kích thước các bảng trong bộ nhớ, số dòng sổ cái, thời gian một vòng xử lý. */
  counters: Record<string, number>;
  /** Vì sao Manager trên máy này không giao được việc cho Lead; `null`: giao được. */
  workOff: string | null;
  /** Việc các Manager đã giao và chưa kết thúc, theo dự án. */
  work: ProjectWorkView[];
  /** Mức dùng hôm nay của cả môi trường so với trần ngày (D107). */
  day: DayBudgetView;
  /** Đường sang tropero ở các máy khác (D111). */
  remote: RemoteLinks;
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

/** Mỗi sổ cái chỉ có một daemon. Lease của tiến trình đã chết thì được lấy lại ngay. */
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

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

/** Văn bản của agent đặt vào biến môi trường: bỏ NUL (làm `spawn` ném lỗi) và cắt ngắn, vì môi trường có trần kích thước. */
const envText = (text: string) => text.replaceAll("\0", "").slice(0, 4_000);

const describeWait = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)}s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)}m` : `${Math.round(ms / 3_600_000)}h`);

/**
 * Tiến trình tropero: nối sổ cái với host, chạy bộ điều phối, và mở một cổng HTTP cục bộ cho
 * `/mcp` (agent gọi tool), `/control/*` (CLI điều khiển) và `/hooks/<tên nguồn>` (trigger từ ngoài, D114).
 */
/**
 * Khoá suy ra token của phiên mở tay (D121): một file chỉ người chủ đọc được, sinh ở lần chạy đầu. Nó không nằm trong sổ cái,
 * nên một bản chép của sổ cái không cho ai một token nào (D126).
 */
function attachSecret(home: string): string {
  const file = path.join(home, "attach-secret");
  try {
    const kept = readFileSync(file, "utf8").trim();
    if (kept !== "") return kept;
  } catch {
    // Chưa có file: lần chạy đầu.
  }
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
  const log = options.log ?? (() => {});
  // Thư mục dữ liệu giữ lời của người, kết quả của agent và các khoá: chỉ người chủ vào được (D126).
  mkdirSync(options.home, { recursive: true, mode: 0o700 });
  try {
    chmodSync(options.home, 0o700);
  } catch (error) {
    // Thư mục của người khác (ví dụ `TROPERO_HOME=/tmp`): không chạy ở nơi không khoá được.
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
    // URL của MCP nằm trong cấu hình của mọi phiên đã tạo: đổi cổng thì phiên cũ mất tool.
    const previousPort = ledger.getConfig("daemon.port");
    if (previousPort && previousPort !== String(port)) {
      log(`warning: the port changed from ${previousPort} to ${port}; sessions created earlier can no longer reach their tools`);
    }
    ledger.setConfig("daemon.port", String(port));

    const mcpUrl = `http://127.0.0.1:${port}/mcp`;
    const rooms = options.rooms === false ? null : (options.rooms ?? new Rooms({ home: options.home, mcp: { name: MCP_SERVER_NAME, url: mcpUrl } }));
    if (!rooms) log("rooms are off: agents run with this machine's own agent configuration");
    for (const room of (await rooms?.all()) ?? []) {
      // Playbook (D37) là skill của tropero trong room: ghi lại ở mỗi lần khởi động, để bản đi kèm mã luôn là bản agent nạp.
      const playbooks = installPlaybooks(path.join(room.dir, "skills"), { modelOverrides: (options.orchestrator?.modelChoices ?? []).length > 0 });
      log(`room ${room.provider}: ${room.dir} (login: ${room.login}; playbooks: ${playbooks.join(", ")})`);
      if (room.login === "missing") for (const note of room.notes) log(`warning: ${note}`);
    }

    // Giao việc cho Lead cần `git merge-tree --write-tree` (D81): Git cũ hơn thì cả tầng đó tắt, thay vì hỏng giữa một lần tích hợp.
    const found = await gitVersion();
    const workOff = found?.supported ? null : `Git ${MIN_GIT.join(".")} or newer is needed, and this machine has ${found ? found.raw : "no git that runs"}`;
    if (workOff !== null) log(`warning: Managers cannot give work to Leads: ${workOff}`);
    const trust = new TrustStore(options.home);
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
          // File khai báo hỏng thì không nguồn nào chạy: nói một lần cho mỗi lần hỏng.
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

    /** Một mục không còn cấp nào bên dưới xử lý được: ghi ra log và chạy lệnh thông báo của người dùng, nếu có. */
    const needsHuman = (item: InboxItem): void => {
      // Mục về một sự kiện từ ngoài mang chữ của sự kiện đó: log chỉ ghi nó là gì, người đọc phần còn lại trong `tropero inbox`.
      const outside = item.kind === "trigger" || (item.kind === "approval" && item.subject === "trigger");
      const text = outside ? '"tropero inbox" shows it' : item.text.replaceAll(/\s+/g, " ").slice(0, 200);
      // Mục của cả cây vừa xảy ra: không có quãng chờ nào đáng nêu.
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
        day: orchestrator.environmentBudget(),
        remote: orchestrator.remoteLinks(),
      };
    };
    /**
     * Cửa nhận trigger (D114). Không cần token: thứ xác thực một lần giao là chữ ký trên thân của nó. Thân được đọc thô, vì chữ ký
     * tính trên đúng các byte đã gửi; quá trần thì phần còn lại bị bỏ mà không giữ trong bộ nhớ.
     */
    const hook = async (req: http.IncomingMessage, res: http.ServerResponse, name: string): Promise<void> => {
      if (req.method !== "POST") return void res.writeHead(405, { allow: "POST" }).end();
      const header = (key: string) => (typeof req.headers[key] === "string" ? (req.headers[key] as string) : undefined);
      const chunks: Buffer[] = [];
      let size = 0;
      // Tên lạ hoặc không có chữ ký: câu trả lời đã rõ, nên thân không được gom vào bộ nhớ.
      const heard = orchestrator.hasTrigger(name) && header("x-hub-signature-256") !== undefined;
      try {
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (heard && size <= TRIGGER_BODY_MAX) chunks.push(chunk as Buffer);
          else chunks.length = 0;
        }
      } catch {
        // Bên gửi bỏ dở: không có gì để trả lời, và không phải lỗi của tiến trình này.
        return void res.destroy();
      }
      const reply = orchestrator.receiveTrigger({
        name,
        event: header("x-github-event"),
        delivery: header("x-github-delivery"),
        signature: header("x-hub-signature-256"),
        body: size > TRIGGER_BODY_MAX ? null : Buffer.concat(chunks),
      });
      // Lần giao bị từ chối hay bị bỏ qua chỉ để lại một bộ đếm; thứ đã vào sổ cái thì có một dòng log, không kèm chữ nào của thân.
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
        if (req.method === "GET" && route === "triggers") return send(200, { ...orchestrator.triggerOverview(), problem: triggerFiles.problem });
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
          return send(200, report);
        }
        if (req.method === "GET" && route === "environment") return send(200, await orchestrator.readEnvironment(query.get("filter")));
        if (req.method === "GET" && route === "budget/environment") return send(200, orchestrator.environmentBudget());
        if (req.method === "POST" && route === "budget/environment") {
          const body = (await readBody(req)) as { add?: unknown };
          if (typeof body.add !== "number") throw new TroperoError({ category: "invalid_request", operation: "control.budget", message: 'A number of tokens in "add" is required.' });
          const raised = orchestrator.addEnvironmentBudget(body.add);
          log(`the user added ${body.add} tokens to today's limit of the environment (now ${raised.used} of ${raised.limit} used)`);
          return send(200, raised);
        }
        if (req.method === "GET" && route === "budget") return send(200, orchestrator.budgetOfTree(query.get("session") ?? ""));
        if (req.method === "POST" && route === "budget") {
          const body = (await readBody(req)) as { session?: unknown; add?: unknown };
          if (typeof body.session !== "string" || typeof body.add !== "number") {
            throw new TroperoError({ category: "invalid_request", operation: "control.budget", message: '"session" and a number of tokens in "add" are required.' });
          }
          const raised = orchestrator.addBudget({ session: body.session, tokens: body.add });
          log(`the user added ${body.add} tokens to the limit of ${raised.root}'s tree (now ${raised.budget.used} of ${raised.budget.limit} used)`);
          return send(200, raised);
        }
        if (req.method === "POST" && route === "seat") {
          const body = (await readBody(req)) as { role?: unknown; provider?: unknown; cwd?: unknown; prompt?: unknown; title?: unknown; mode?: unknown };
          if (typeof body.provider !== "string" || typeof body.cwd !== "string" || !SEAT_ROLES.includes(body.role as SeatRole)) {
            throw new TroperoError({ category: "invalid_request", operation: "control.seat", message: `"role" (one of ${SEAT_ROLES.join(", ")}), "provider" and "cwd" are required.` });
          }
          const seat = await orchestrator.openSeat({
            role: body.role as SeatRole,
            provider: body.provider,
            cwd: body.cwd,
            // Giá trị lạ do `openSeat` từ chối.
            ...(body.mode !== undefined ? { mode: body.mode as LeadMode } : {}),
            ...(typeof body.prompt === "string" && body.prompt !== "" ? { prompt: body.prompt } : {}),
            ...(typeof body.title === "string" && body.title !== "" ? { title: body.title } : {}),
          });
          log(`${seat.role} ${seat.handle} created on ${seat.provider} in ${seat.mode} mode (${seat.hostSessionId})`);
          const { staff, mute } = orchestrator.supervisionOf(seat);
          return send(200, { handle: seat.handle, id: seat.id, role: seat.role, hostSessionId: seat.hostSessionId, provider: seat.provider, cwd: seat.cwd, mode: seat.mode, staff, mute });
        }
        if (req.method === "POST" && route === "close") {
          const body = (await readBody(req)) as { session?: unknown };
          if (typeof body.session !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.close", message: '"session" is required.' });
          }
          const report = await orchestrator.closeSeat({ session: body.session });
          log(`${report.role} ${report.handle} closed (${report.hostSessionId} stopped; ${report.undelivered.length} result(s) and ${report.mail.length} message(s) had not reached it${report.work ? `; its worktree: ${report.work.outcome.state}` : ""})`);
          return send(200, report);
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
          return send(200, result);
        }
        if (req.method === "POST" && route === "stop") {
          const body = (await readBody(req)) as { session?: unknown; reason?: unknown };
          if (typeof body.session !== "string") {
            throw new TroperoError({ category: "invalid_request", operation: "control.stop", message: '"session" is required.' });
          }
          const stopped = await orchestrator.stopAsUser({ session: body.session, ...(typeof body.reason === "string" && body.reason.trim() !== "" ? { reason: body.reason.trim() } : {}) });
          log(`the user stopped ${stopped.flatMap((entry) => entry.report.stopped).join(", ") || "nothing"} (asked for ${body.session})`);
          return send(200, { stopped });
        }
        if (req.method === "POST" && route === "halt") {
          const body = (await readBody(req)) as { session?: unknown; staff?: unknown; all?: unknown };
          const scope = typeof body.session === "string" ? { session: body.session } : body.staff === true ? { staff: true as const } : body.all === true ? { all: true as const } : null;
          if (scope === null) throw new TroperoError({ category: "invalid_request", operation: "control.halt", message: 'One of "session", "staff": true or "all": true is required.' });
          const report = await orchestrator.haltSeats(scope);
          const fresh = report.nodes.filter((node) => node.state === "halted").map((node) => node.handle);
          const left = report.nodes.flatMap((node) => node.running);
          log(`the user halted ${fresh.join(", ") || "nothing new"} (${report.nodes.reduce((count, node) => count + node.stopped.length, 0)} agent(s) stopped${left.length > 0 ? `; still running: ${left.join(", ")}` : ""})`);
          return send(200, report);
        }
        if (req.method === "POST" && route === "resume") {
          const body = (await readBody(req)) as { session?: unknown; all?: unknown };
          const target = typeof body.session === "string" ? { session: body.session } : body.all === true ? { all: true as const } : null;
          if (target === null) throw new TroperoError({ category: "invalid_request", operation: "control.resume", message: 'One of "session" or "all": true is required.' });
          const report = orchestrator.resumeSeats(target);
          log(`the user resumed ${report.resumed.join(", ")}`);
          return send(200, report);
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
      // Đường dẫn do bên gọi đặt: một URL hỏng (ví dụ `//`) không được làm chết tiến trình.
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
      // Mất lease nghĩa là một daemon khác đang ghi cùng sổ cái: chạy tiếp sẽ giao tin trùng.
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
    // Model người cho phép chọn mà host không chạy được: nói ngay, thay vì để Lead vấp phải giữa việc.
    for (const { model, reason } of await orchestrator.unusableModelChoices()) log(`warning: model ${model} in delegate.models cannot be used: ${reason}`);
    closers.push(() => {
      orchestrator.stop();
      runtime.stop();
    });

    const info: DaemonInfo = { pid: process.pid, port, adminToken, startedAt: Date.now(), version: VERSION };
    // Ghi qua file tạm: lệnh và plugin đọc file này bất cứ lúc nào, và không bao giờ thấy một nửa.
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

/** Daemon không chạy. Một lệnh làm được việc của nó mà không cần daemon thì nhận ra đúng lỗi này bằng `isNotRunning`. */
const NOT_RUNNING = "The tropero daemon is not running.";
const notRunning = () => new TroperoError({ category: "host_unavailable", operation: "daemon.connect", message: NOT_RUNNING, nextAction: 'Start it with "tropero serve".' });
export const isNotRunning = (error: unknown): boolean => isTroperoError(error) && error.message === NOT_RUNNING;

/** Đọc `daemon.json` và kiểm tra tiến trình còn sống. */
export function readDaemonInfo(home: string): DaemonInfo {
  let info: DaemonInfo;
  try {
    info = JSON.parse(readFileSync(infoFile(home), "utf8")) as DaemonInfo;
  } catch {
    info = { pid: 0, port: 0, adminToken: "", startedAt: 0, version: VERSION };
  }
  if (!info.pid || !pidAlive(info.pid)) throw notRunning();
  // Sau một lần nâng cấp, daemon cũ còn chạy: nó có thể lặng lẽ bỏ qua điều một lệnh mới gửi. Không nói chuyện nửa chừng.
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

/** Gọi API điều khiển của daemon đang chạy. */
export async function controlRequest<T>(home: string, method: "GET" | "POST", route: string, body?: unknown): Promise<T> {
  const info = readDaemonInfo(home);
  const response = await fetch(`http://127.0.0.1:${info.port}/control/${route}`, {
    method,
    headers: { authorization: `Bearer ${info.adminToken}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => {
    // File của một daemon đã chết còn nằm lại, và số tiến trình của nó nay thuộc về một tiến trình khác: cổng không ai nghe.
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

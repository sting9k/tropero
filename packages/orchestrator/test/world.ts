import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach } from "node:test";
import { newRequestId, requestMarker, sleep } from "@tropero/core";
import type { AgentDefinition, Roster } from "@tropero/definitions";
import { FakeHost } from "@tropero/host";
import { Ledger, type SessionRow } from "@tropero/ledger";
import { Orchestrator, type OrchestratorOptions } from "@tropero/orchestrator";
import { Runtime, createTrackedSession } from "@tropero/runtime";

// Dừng mọi bộ hẹn giờ sau mỗi ca, để tiến trình kiểm thử thoát ngay khi xong.
const worlds: Array<() => void> = [];
afterEach(() => {
  for (const stop of worlds.splice(0)) stop();
});

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** Một thư mục trống, không thuộc repo Git nào: một dự án riêng. Lead của `world()` nằm ở `/tmp`. */
export function project(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "tropero-project-")));
  made.push(dir);
  return dir;
}

/** Chạy Git trong một thư mục và trả đầu ra đã bỏ khoảng trắng hai đầu. */
export const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Một repo Git thật với một commit trên `main`: `README.md`, và `.gitignore` bỏ qua `node_modules/` cùng `.env`.
 * `declare`: nội dung `.tropero/project.json`, được commit cùng.
 */
export function repo(declare?: unknown): string {
  const dir = path.join(project(), "repo");
  mkdirSync(path.join(dir, ".tropero"), { recursive: true });
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.name", "Test");
  sh(dir, "config", "user.email", "test@example.invalid");
  writeFileSync(path.join(dir, "README.md"), "# A project\n");
  writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n.env\n");
  if (declare !== undefined) writeFileSync(path.join(dir, ".tropero", "project.json"), JSON.stringify(declare));
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "first commit");
  return dir;
}

export const reply = (word: string) => `Reply with exactly ${word} and nothing else.`;
export const busy = (word: string, ms: number) => `[[sleep:${ms}]] ${reply(word)}`;

export function definition(name: string, extra: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    name,
    description: `The ${name} agent`,
    enabled: true,
    provider: null,
    model: null,
    thinking: null,
    systemPromptMode: "append",
    capabilities: null,
    agents: [],
    body: `You are ${name}.`,
    sources: [],
    ...extra,
  };
}

export function rosterOf(...definitions: AgentDefinition[]): Roster {
  return { definitions: new Map(definitions.map((d) => [d.name, d])), layers: [] };
}

export const ROSTER = rosterOf(
  definition("scout", { capabilities: ["read", "search"] }),
  definition("implementer"),
  definition("retired", { enabled: false }),
);

export type Tuning = Partial<
  Pick<OrchestratorOptions, "limits" | "coalesceMs" | "onUnsupported" | "mcpUrl" | "neverStartedGraceMs" | "debounceMs" | "sessionDefaults" | "onNeedsHuman" | "retentionMs" | "expireAfterMs" | "transcriptLimit" | "healthEveryMs" | "modelChoices" | "candidates" | "rosterFor" | "peers" | "work" | "trusted" | "trust" | "distrust" | "home" | "approveWaitMs" | "lead" | "remote" | "triggers" | "attach">
>;

/** Có URL MCP thì agent có tool của tropero, và phải kết thúc bằng `report_result`. */
export const TOOLS: Tuning = { mcpUrl: "http://127.0.0.1:1/mcp" };
export const MINUTE = 60_000;
/** Tiêu chí mặc định của các ca không kiểm tiêu chí. */
export const DONE = "The task is done.";
/** Ca nào lái Lead bằng chỉ thị của host giả thì tắt việc chép lời của người, để chỉ thị đó không lọt vào lời giao của agent con. */
export const NO_INTENT: Tuning = { limits: { intentMaxChars: 0 } };

/**
 * Một "thế giới" kiểm thử. `crash()` bỏ mọi trạng thái trong bộ nhớ; `boot()` dựng lại từ sổ cái, như khởi động lại tiến trình.
 * `resendGraceMs`: ân hạn gửi lại của hộp thư đi, mặc định 0; ca nào cần trạng thái "đã gửi, còn trong ân hạn" thì đặt số dương.
 */
export async function world(hostOptions: ConstructorParameters<typeof FakeHost>[0] | FakeHost = {}, tuning: Tuning = {}, resendGraceMs = 0) {
  // Một host có sẵn: một tropero mới (sổ cái mới) trên cùng một host.
  const host = hostOptions instanceof FakeHost ? hostOptions : new FakeHost(hostOptions);
  await host.connect();
  // Đồng hồ chỉnh được: `advance(ms)` cho thời gian trôi mà không phải chờ thật.
  let skew = 0;
  const clock = { now: () => Date.now() + skew };
  const ledger = Ledger.open(":memory:", { clock });
  const errors: unknown[] = [];
  let runtime!: Runtime;
  let orchestrator!: Orchestrator;

  /** `over`: cấu hình đổi ở lần khởi động này và các lần sau, như khi người sửa cấu hình rồi chạy lại. */
  const boot = async (over: Tuning = {}) => {
    // Sửa tại chỗ: ca kiểm nào giữ chính đối tượng này và đổi nó giữa hai lần khởi động thì vẫn được như cũ.
    Object.assign(tuning, over);
    runtime = new Runtime({ host, ledger, outbox: { clock, deliverTimeoutMs: 500, resendGraceMs, confirmGraceMs: 300 } });
    orchestrator = new Orchestrator({
      host,
      ledger,
      clock,
      outbox: runtime.outbox,
      rosterFor: () => ROSTER,
      coalesceMs: 0,
      debounceMs: 5,
      sweepMs: 60_000,
      onError: (error) => errors.push(error),
      ...tuning,
      // Một bước nhảy của đồng hồ giả là agent làm việc suốt quãng đó, không phải máy ngủ.
      limits: { activeStepMaxMs: 24 * 60 * MINUTE, ...tuning.limits },
    });
    await runtime.start();
    orchestrator.start();
  };
  const crash = () => {
    orchestrator.stop();
    runtime.stop();
  };
  await boot();
  worlds.push(() => crash());

  const lead = await orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: "/tmp" });
  /** Giao một việc với một tiêu chí mặc định. `extra`: `files`, `acceptance`, `constraints`, `writes`; `from`: người giao, mặc định là Lead. */
  const delegate = async (agentType: string, title: string, task: string, extra: string[] | Record<string, unknown> = {}, from: SessionRow = lead) => {
    const more = Array.isArray(extra) ? { files: extra } : extra;
    const result = await orchestrator.call(from.id, "delegate_agent", { agent_type: agentType, title, task, acceptance: [DONE], ...more });
    assert.equal(result.isError, undefined, result.text);
    const handle = /^Accepted: (\S+)/.exec(result.text)?.[1] as string;
    return ledger.findSessionByHandle(handle) as SessionRow;
  };
  /** Số lần kết quả của một agent thật sự vào một lượt của Lead. */
  const deliveries = async (handle: string) =>
    (await host.readTranscript(lead.hostSessionId, { limit: 500 })).filter(
      (entry) => entry.role === "user" && entry.turnId !== null && entry.text.includes(`<agent-result agent="${handle}"`),
    ).length;
  const leadInbox = async () =>
    (await host.readTranscript(lead.hostSessionId, { limit: 500 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]"));

  /** Người nói với một ghế (mặc định là Lead): một tin user thường, không qua tropero. Trả về khi lượt của ghế đó đã kết thúc. */
  let spoken = 0;
  const say = async (text: string, to: SessionRow = lead) => {
    await host.deliver(to.hostSessionId, { messageId: `user-${++spoken}`, text, behavior: "queue" });
    await host.waitForTurn(to.hostSessionId, 2_000);
  };

  /** Gọi một tool và trả về văn bản; `ok` khẳng định lời gọi không lỗi. */
  const tool = async (caller: SessionRow, name: string, args: Record<string, unknown> = {}) => orchestrator.call(caller.id, name, args);
  const ok = async (caller: SessionRow, name: string, args: Record<string, unknown> = {}) => {
    const result = await tool(caller, name, args);
    assert.equal(result.isError, undefined, result.text);
    return result.text;
  };

  /** Ticket như agent thấy nó: đọc từ tin gần nhất của tropero trong transcript của agent, không đọc từ sổ cái. */
  const ticketOf = async (agent: SessionRow): Promise<string> => {
    const entries = await host.readTranscript(agent.hostSessionId, { limit: 500 });
    const found = entries.findLast((entry) => entry.role === "user" && /ticket `tk-[0-9a-f]{6}`/.test(entry.text));
    const ticket = /ticket `(tk-[0-9a-f]{6})`/.exec(found?.text ?? "")?.[1];
    assert.ok(ticket, `${agent.handle} was never told a ticket`);
    return ticket;
  };
  /** Một lời khai cho mỗi tiêu chí của nhiệm vụ đang mở: "completed" thì mọi tiêu chí đạt kèm bằng chứng, còn lại thì chưa đạt. */
  const claimsOf = (agent: SessionRow, status: string) =>
    (ledger.openRequestOf(agent.id)?.brief?.acceptance ?? []).map((_, index) =>
      status === "completed" ? { id: `A${index + 1}`, status: "met", evidence: "Observed in this session." } : { id: `A${index + 1}`, status: "not_met", evidence: "" },
    );
  /** Đóng vai agent: gọi `report_result` với ticket nó được giao. */
  const report = async (agent: SessionRow, text: string, status: "completed" | "partial" | "not_done" = "completed") =>
    ok(agent, "report_result", { ticket: await ticketOf(agent), status, criteria: claimsOf(agent, status), gaps: status === "completed" ? "none" : "Not finished.", report: text });
  /** Các tin tropero gửi cho một agent, cũ trước. */
  const inboxOf = async (agent: SessionRow) =>
    (await host.readTranscript(agent.hostSessionId, { limit: 500 })).filter((entry) => entry.role === "user" && entry.text.startsWith("[tropero]")).map((entry) => entry.text);

  /**
   * Đóng vai client của một phiên hỏi danh sách tool: ghi lại đúng thứ cổng MCP ghi cho lần hỏi đó (D66), với token mà
   * phiên host của nó được cấp. Cần `TOOLS`.
   */
  const listTools = (session: SessionRow) => {
    const now = ledger.getSession(session.id) as SessionRow;
    const server = host.specOf(now.hostSessionId)?.mcpServers?.tropero;
    const token = /^Bearer (\S+)$/.exec((server?.type === "http" && server.headers?.Authorization) || "")?.[1];
    assert.ok(token, `${now.handle} was given no token`);
    ledger.noteListed(token, orchestrator.toolsFor(now.id).map((entry) => entry.name));
  };

  return {
    host,
    ledger,
    lead,
    errors,
    listTools,
    boot,
    crash,
    delegate,
    say,
    deliveries,
    leadInbox,
    tool,
    ok,
    ticketOf,
    claimsOf,
    report,
    inboxOf,
    advance: (ms: number) => void (skew += ms),
    get orchestrator() {
      return orchestrator;
    },
    get runtime() {
      return runtime;
    },
  };
}

export async function until(probe: () => boolean | Promise<boolean>, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(10);
  }
}

/** Số ngẫu nhiên lặp lại được, để một lần chạy hỏng có thể chạy lại y hệt. */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type World = Awaited<ReturnType<typeof world>>;

/**
 * Trần ngày đếm theo ngày của máy. Ca nào in hay xét "tới nửa đêm" thì đưa đồng hồ giả tới 12 giờ trưa kế tiếp trước khi làm gì,
 * để không vắt qua nửa đêm thật. Trả về nửa đêm kế tiếp và số giờ còn lại tới đó (12, trừ ngày đổi giờ).
 */
export function toNoon(w: Pick<World, "advance">): { midnight: number; hours: number; day: string; next: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const noon = now.getTime() <= today.getTime() ? today : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  w.advance(noon.getTime() - now.getTime());
  const midnight = new Date(noon.getFullYear(), noon.getMonth(), noon.getDate() + 1);
  const name = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
  return { midnight: midnight.getTime(), hours: Math.round((midnight.getTime() - noon.getTime()) / (60 * MINUTE)), day: name(noon), next: name(midnight) };
}

/** Gắn một agent con vào `owner` mà không qua `delegate_agent`: uỷ quyền lồng nhau chưa mở cho agent. */
export async function nest(w: World, owner: SessionRow, handle: string, prompt: string): Promise<SessionRow> {
  const id = newRequestId();
  return createTrackedSession(
    { host: w.host, ledger: w.ledger },
    { provider: "fake/model", cwd: "/tmp", parentId: owner.hostSessionId, prompt: `${prompt}\n\n${requestMarker(id)}` },
    {
      role: "agent",
      ownerId: owner.id,
      handle,
      onCommit: (row) => void w.ledger.insertRequest({ id, kind: "task", ownerId: owner.id, targetId: row.id, title: handle, body: prompt }),
    },
  );
}

/** Chờ hệ thống lắng xuống rồi khẳng định không có lỗi nền và sổ cái nhất quán. */
/**
 * Giữ lời gọi kế tiếp tới một phép của host cho tới `release()`; `reached()`: lời gọi đó đã tới host. Các lời gọi sau đi thẳng.
 * Để dựng đúng thứ tự "một việc đang chờ host thì một việc khác xảy ra".
 */
export function hold<K extends "createSession" | "listModels" | "readTranscript" | "getSession" | "cancelTurn">(w: World, method: K) {
  const real = w.host[method] as (...args: unknown[]) => Promise<unknown>;
  let reached = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  (w.host as unknown as Record<K, typeof real>)[method] = async (...args) => {
    (w.host as unknown as Record<K, typeof real>)[method] = real;
    reached = true;
    await held;
    return real.apply(w.host, args);
  };
  return { reached: () => reached, release };
}

export async function quiesce(w: World): Promise<void> {
  await sleep(60);
  await w.orchestrator.pump();
  await w.orchestrator.settled();
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.ledger.check(), []);
}

// --- Một Manager trong một repo Git thật (G9) ---

export const ASKED = "Make the login retry three times. Do not change the public API.";
export const WORK = { title: "Retry the login", goal: "The retry lives in src/auth.", acceptance: ["The login retries three times."] };
/** Lead của `world()` là lead-1, nên Lead đầu tiên được giao việc là lead-2. */
export const NAME = "lead-2-retry-the-login";
export const BRANCH = `tropero/${NAME}`;
export const KEPT = `refs/tropero/kept/${NAME}`;

/** Một Manager trong một repo Git thật, đã nghe người nói `said` (`null`: người chưa nói gì). */
export async function shop(options: { declare?: unknown; tuning?: Tuning; said?: string | null; trusted?: boolean | ((project: string) => boolean) } = {}) {
  const dir = repo(options.declare);
  const home = project();
  const w = await world({}, { ...TOOLS, ...options.tuning, trusted: typeof options.trusted === "function" ? options.trusted : () => options.trusted !== false, work: { dir: home } });
  const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: dir });
  if (options.said !== null) await w.say(options.said ?? ASKED, manager);
  const promptOf = (session: SessionRow) => w.host.specOf(session.hostSessionId)?.prompt ?? "";
  const refused = async (caller: SessionRow, tool: string, args: Record<string, unknown>) => {
    const result = await w.tool(caller, tool, args);
    assert.equal(result.isError, true, result.text);
    return result.text;
  };
  /** Giao một việc và chờ Lead của nó mở xong lượt đầu. */
  const give = async (work: Record<string, unknown> = WORK, handle = "lead-2") => {
    await w.ok(manager, "delegate_work", work);
    await w.orchestrator.settled();
    const lead = w.ledger.findSessionByHandle(handle) as SessionRow;
    assert.ok(lead, `${handle} was opened`);
    await w.host.waitForTurn(lead.hostSessionId, 2_000);
    return lead;
  };
  const branches = () => sh(dir, "for-each-ref", "--format=%(refname)", "refs/heads/tropero", "refs/tropero").split("\n").filter(Boolean);
  /** Các tin phiên host hiện tại của Manager đã nhận: sau một lần đổi phiên, chỉ còn tin của phiên mới. */
  const managerInbox = async () => (await w.inboxOf(w.ledger.getSession(manager.id) as SessionRow)).join("\n\n");
  const stateOf = (handle: string) => w.ledger.work.assignmentNamed(handle)?.state;
  return { w, manager, dir, home, promptOf, refused, give, branches, managerInbox, stateOf };
}

export type Shop = Awaited<ReturnType<typeof shop>>;

/** Đóng vai một Lead: ghi một file trong worktree của nó và commit. Trả về SHA. */
export function commit(cwd: string, file: string, text: string): string {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), text);
  sh(cwd, "add", "-A");
  sh(cwd, "commit", "-q", "-m", `write ${file}`);
  return sh(cwd, "rev-parse", "HEAD");
}

/** Báo cáo mới nhất mang sự kiện này trong các tin Manager đã nhận: phần giữa thẻ mở và thẻ đóng của nó. */
export async function workReport(s: Shop, event: string, lead = "lead-2"): Promise<string> {
  const opening = `<work-report lead="${lead}" `;
  const find = async () => (await s.managerInbox()).split(opening).filter((part) => new RegExp(`^work="[^"]*" event="${event}" `).test(part)).at(-1);
  await until(async () => (await find()) !== undefined, `the Manager to be told "${event}" about ${lead}`);
  return ((await find()) as string).split("</work-report>")[0] as string;
}

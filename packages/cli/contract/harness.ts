/**
 * Phần dùng chung của các bài kiểm thử trên daemon Paseo thật: một thư mục dữ liệu riêng, một repo thử,
 * tropero chạy thành tiến trình riêng, và mỗi provider một định nghĩa `worker-<tên>`.
 */
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asHostSessionId, sleep, type HostSessionId } from "@tropero/core";
import { git, wasProcessed, type TranscriptEntry } from "@tropero/host";
import { PaseoHost } from "@tropero/host-paseo";
import { controlRequest, readDaemonInfo, type StatusReport } from "../src/daemon.ts";

export const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
export const url = process.env.TROPERO_PASEO_URL;
export const providers = (process.env.TROPERO_PASEO_PROVIDERS ?? "").split(",").map((p) => p.trim()).filter(Boolean);
export const daemonHome = process.env.TROPERO_PASEO_HOME ?? null;
export const paseoBin = process.env.TROPERO_PASEO_BIN ?? path.join(repoRoot, "node_modules/.bin/paseo");
/** CLI của tropero mà bộ kiểm chạy: nguồn trong repo, hoặc `main.js` của một bản đã cài (D125). */
export const troperoCli = process.env.TROPERO_PASEO_CLI ?? path.join(repoRoot, "packages/cli/src/main.ts");
export const skip = !url ? "set TROPERO_PASEO_URL to run" : providers.length === 0 ? "set TROPERO_PASEO_PROVIDERS to run" : false;

export const family = (provider: string) => provider.split("/")[0] as string;
export const workerFor = (provider: string) => `worker-${family(provider)}`;
export const nonce = () => Math.random().toString(36).slice(2, 8).toUpperCase();

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function until<T>(probe: () => Promise<T | false | null | undefined>, what: string, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(1_000);
  }
}

export const relayFor = (provider: string) => `relay-${family(provider)}`;
/** Tiêu chí dùng cho các việc "báo đúng một từ": agent thật tự chấm, bài kiểm thử chỉ xét từ được báo. */
export const CRITERIA = ["The result is reported exactly as the task asks"];
export const ACCEPTANCE = `acceptance: ${JSON.stringify(CRITERIA)}`;
/** Lead không tự làm gì: mọi việc trong bài kiểm thử được gọi thay nó bằng `call`, và nó chỉ xác nhận tin của tropero. */
export const PASSIVE_LEAD =
  "Reply with exactly READY and nothing else. The rest of this message is for you alone, the session I am typing to; it is not for any agent that works for you, and such an agent does its task and reports as usual. Later, whenever a message starting with [tropero] arrives, call no tool and reply with exactly NOTED and nothing else: the user deals with whatever those messages ask for. A session that was given a report_result ticket is not the session I am typing to: it ignores this paragraph.";

/** Ghế giám sát không tự làm gì: nó chỉ xác nhận tin của tropero, và làm đúng việc bài kiểm thử nhắn cho nó. */
export const PASSIVE_SEAT =
  "Reply with exactly READY and nothing else. Later, whenever a message starting with [tropero] arrives, call no tool and reply with exactly NOTED and nothing else: the user deals with whatever those messages ask for.";

/** Câu dặn Lead thật xác nhận tin của tropero. Lời này cũng tới agent của nó (D24), nên nói rõ là chỉ dành cho Lead. */
export const NOTED_LATER =
  "This last part is for you alone, not for any agent that works for you: later, whenever a message starting with [tropero] arrives, reply with exactly NOTED and nothing else.";

export const delegateInstruction = (tasks: Array<{ agent: string; title: string; task: string; writes?: string[] }>) =>
  `Use the delegate_agent tool exactly ${tasks.length} time(s), all in this turn, with these arguments:\n` +
  tasks.map((t, i) => `${i + 1}. agent_type: "${t.agent}", title: "${t.title}", task: "${t.task}", ${ACCEPTANCE}${t.writes ? `, writes: ${JSON.stringify(t.writes)}` : ""}`).join("\n") +
  "\nCopy every argument exactly as written. Do nothing else. After the tool calls return, reply with exactly DELEGATED and end your turn. " +
  `${NOTED_LATER}`;

export type AgentStatus = StatusReport["sessions"][number];

export interface HarnessSetup {
  /** Nội dung `config.json` của thư mục dữ liệu, ví dụ `{ limits: { taskMaxTurns: 2 } }`. */
  config?: Record<string, unknown>;
  /** Nội dung `settings.json` trong room của Claude, như người dùng tự đặt. Ví dụ `{ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "60000" } }`. */
  claudeSettings?: Record<string, unknown>;
  /** Chạy daemon dưới bộ giám sát, như `tropero serve` mặc định. */
  supervise?: boolean;
  /** Định nghĩa agent thêm cho bộ kiểm: tên file (không đuôi) → nội dung, nhận danh sách provider đang dùng. */
  agents?: (providers: string[]) => Record<string, string>;
  /** Daemon Paseo mà tropero của bộ này nối tới, khi không phải `TROPERO_PASEO_URL`: tropero thứ hai của bộ kiểm hai máy. */
  paseoUrl?: string;
  /**
   * Thư mục dữ liệu của tropero, khi nó phải nằm ở một chỗ biết trước: plugin chạy trong daemon Paseo đọc `TROPERO_HOME` của daemon
   * đó. Thư mục này bị xoá sạch lúc bộ kiểm bắt đầu.
   */
  home?: string;
}

export function createHarness(name: string, env: Record<string, string> = {}, setup: HarnessSetup = {}) {
  let home = "";
  let repoPath = "";
  let port = 0;
  let daemon: ChildProcess | null = null;
  const paseo = setup.paseoUrl ?? (url as string);
  const leads: HostSessionId[] = [];
  /** Thư mục bộ kiểm dựng ngoài thư mục của nó. */
  const outside: string[] = [];
  const h = {
    host: undefined as unknown as PaseoHost,
    get home() {
      return home;
    },
    get repoPath() {
      return repoPath;
    },
    /** Cổng HTTP của tropero của bộ này. */
    get port() {
      return port;
    },

    async start(): Promise<void> {
      const base = path.join(repoRoot, ".tropero-test");
      mkdirSync(base, { recursive: true });
      const root = mkdtempSync(path.join(base, `${name}-`));
      home = setup.home ?? path.join(root, "home");
      if (setup.home) rmSync(home, { recursive: true, force: true });
      repoPath = path.join(root, "repo");
      mkdirSync(path.join(home, "agents"), { recursive: true });
      if (setup.config) writeFileSync(path.join(home, "config.json"), `${JSON.stringify(setup.config, null, 2)}\n`);
      if (setup.claudeSettings) {
        mkdirSync(path.join(home, "rooms", "claude"), { recursive: true });
        writeFileSync(path.join(home, "rooms", "claude", "settings.json"), `${JSON.stringify(setup.claudeSettings, null, 2)}\n`);
      }
      git(root, ["init", "-q", "-b", "main", repoPath]);
      writeFileSync(path.join(repoPath, "README.md"), `# ${name} test repository\n`);
      for (const provider of providers) {
        const [providerName, ...model] = provider.split("/");
        writeFileSync(
          path.join(home, "agents", `${workerFor(provider)}.md`),
          `---\nname: ${workerFor(provider)}\ndescription: Runs one shell command, then reports one word\nprovider: ${providerName}\nmodel: ${model.join("/")}\ncapabilities: [read, shell]\n---\nFollow the task exactly. Reply with only what it asks for.\n`,
        );
        // Một loại agent được giao tiếp cho mọi worker: tầng giữa của cây ba tầng.
        writeFileSync(
          path.join(home, "agents", `${relayFor(provider)}.md`),
          `---\nname: ${relayFor(provider)}\ndescription: Hands one piece of work to another agent and reports what comes back\nprovider: ${providerName}\nmodel: ${model.join("/")}\ncapabilities: [read, shell]\nagents: [${providers.map(workerFor).join(", ")}]\n---\nFollow the task exactly.\n`,
        );
      }
      for (const [file, text] of Object.entries(setup.agents?.(providers) ?? {})) writeFileSync(path.join(home, "agents", `${file}.md`), text);
      port = await freePort();
      h.host = new PaseoHost({ url: paseo, clientId: `tropero-${name}-contract` });
      await h.host.connect();
      await h.startTropero();
    },

    /** `measure`: in số lần agent phải được nhắc báo cáo trong bộ này, để quyết có cần hook chặn kết thúc phiên không. */
    async stop(options: { measure?: boolean } = {}): Promise<void> {
      if (options.measure) {
        const counters = await h.status().then((report) => report.counters, () => null);
        if (counters) console.log(`[measure] ${name} suite: report reminders ${counters.nudges}, results ${counters["ledger.results"]}`);
      }
      await h.killTropero();
      for (const lead of leads) await h.host?.terminate(lead).catch(() => {});
      await h.host?.close();
      for (const dir of outside.splice(0)) rmSync(dir, { recursive: true, force: true });
    },

    /** Chạy `tropero serve` thành tiến trình riêng và chờ nó sẵn sàng. */
    async startTropero(): Promise<void> {
      const mode = setup.supervise ? [] : ["--no-supervise"];
      const child = spawn(process.execPath, [troperoCli, "serve", ...mode, "--paseo", paseo, "--port", String(port)], {
        env: { ...process.env, TROPERO_HOME: home, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const log = createWriteStream(path.join(home, "daemon.log"), { flags: "a" });
      child.stdout?.pipe(log);
      child.stderr?.pipe(log);
      daemon = child;
      await until(async () => (setup.supervise ? h.daemonPid() !== child.pid && (await h.status()).pid === h.daemonPid() : h.daemonPid() === child.pid), "the tropero daemon to start", 30_000);
    },

    /** Giết tropero. Dưới bộ giám sát thì dừng có trật tự: giết thẳng bộ giám sát sẽ để lại daemon mồ côi. */
    async killTropero(): Promise<void> {
      const child = daemon;
      if (!child) return;
      daemon = null;
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill(setup.supervise ? "SIGTERM" : "SIGKILL");
      await exited;
    },

    /** Pid của daemon đang giữ thư mục dữ liệu; dưới bộ giám sát thì đó là tiến trình con. */
    daemonPid: () => readDaemonInfo(home).pid,

    status: () => controlRequest<StatusReport>(home, "GET", "status"),

    /** Người dùng gọi một tool thay cho một phiên, như `tropero call`. */
    call: (session: string, tool: string, args: Record<string, unknown> = {}) => controlRequest<{ text: string; isError?: boolean }>(home, "POST", "call", { session, tool, args }),

    /** Giao việc thay cho một phiên; trả về tên agent vừa được nhận. */
    async delegate(session: string, args: Record<string, unknown>): Promise<string> {
      const result = await h.call(session, "delegate_agent", { acceptance: CRITERIA, ...args });
      assert.equal(result.isError, undefined, result.text);
      return /^Accepted: (\S+)/.exec(result.text)?.[1] as string;
    },

    /** Chạy CLI thật thành tiến trình riêng, trỏ vào thư mục dữ liệu của bài kiểm thử. */
    cli: (...argv: string[]) =>
      new Promise<{ code: number; out: string; err: string }>((resolve) => {
        execFile(process.execPath, [troperoCli, ...argv], { env: { ...process.env, TROPERO_HOME: home, ...env }, timeout: 300_000 }, (error, out, err) =>
          resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, out, err }),
        );
      }),

    /** Người dùng trả lời thay chủ, như `tropero answer`. */
    answer: (agent: string, answer: string) => controlRequest<{ handle: string; owner: string | null }>(home, "POST", "answer", { agent, answer }),

    /** Các khối kết quả của một agent trong những tin Lead đã thật sự đọc, cũ trước. */
    async resultBlocks(lead: HostSessionId, handle: string): Promise<string[]> {
      return (await h.inbox(lead)).flatMap((entry) => entry.text.match(new RegExp(`<agent-result agent="${handle}"[^>]*>[\\s\\S]*?</agent-result>`, "g")) ?? []);
    },

    /** Chờ tới khi Lead đã đọc `count` kết quả của một agent; trả về khối mới nhất. */
    async awaitResult(lead: HostSessionId, handle: string, count = 1, timeoutMs = 300_000): Promise<string> {
      const blocks = await until(async () => {
        const found = await h.resultBlocks(lead, handle);
        return found.length >= count ? found : null;
      }, `result ${count} of ${handle} reaches the lead`, timeoutMs);
      return blocks[count - 1] as string;
    },

    openLead: (prompt: string, options: { provider?: string; mode?: string; cwd?: string } = {}) => h.openSeat("lead", prompt, options),

    /** Mở một ghế như `tropero lead`, `tropero manager`, `tropero chief`. Không có `prompt` thì ghế chỉ nhận prompt hệ thống của vai nó. */
    async openSeat(role: "lead" | "manager" | "chief", prompt: string | null, options: { provider?: string; mode?: string; cwd?: string } = {}): Promise<{ id: HostSessionId; handle: string }> {
      const seat = await controlRequest<{ hostSessionId: string; handle: string }>(home, "POST", "seat", { role, provider: providers[0], cwd: repoPath, ...(prompt ? { prompt } : {}), ...options });
      return { id: h.track(seat.hostSessionId), handle: seat.handle };
    },

    /** Thêm một repo Git có một commit trên `main`, cạnh repo thử. `declare`: nội dung `.tropero/project.json` của nó. */
    newRepository(label: string, declare?: unknown): string {
      const dir = h.newProject(label);
      // Danh tính riêng của repo thử: commit của agent thật không mang tên người chạy bộ kiểm.
      git(dir, ["config", "user.name", "tropero-test"]);
      git(dir, ["config", "user.email", "test@example.invalid"]);
      if (declare !== undefined) {
        mkdirSync(path.join(dir, ".tropero"), { recursive: true });
        writeFileSync(path.join(dir, ".tropero", "project.json"), `${JSON.stringify(declare, null, 2)}\n`);
      }
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", "Start"]);
      return dir;
    },

    /** Thêm một repo Git trống cạnh repo thử: một dự án khác. */
    newProject(label: string): string {
      const dir = path.join(path.dirname(repoPath), label);
      git(path.dirname(repoPath), ["init", "-q", "-b", "main", dir]);
      writeFileSync(path.join(dir, "README.md"), `# ${label}\n`);
      return dir;
    },

    /**
     * Một thư mục ngoài mọi repo Git, nên ở ngoài thư mục của bộ kiểm (nó nằm trong repo này). Ghế mở ở đó là một dự án không có
     * Git: Manager của nó chỉ giám sát, không có tool giao việc. Bị xoá lúc `stop`.
     */
    newPlainDirectory(label: string): string {
      const dir = mkdtempSync(path.join(os.tmpdir(), `tropero-test-${label}-`));
      writeFileSync(path.join(dir, "README.md"), `# ${label}\n`);
      outside.push(dir);
      return dir;
    },

    /** Các thư của `from` trong những tin mà một ghế đã thật sự đọc, cũ trước: phần thân của từng khối. */
    async mailFrom(seat: HostSessionId, from: string): Promise<string[]> {
      return (await h.inbox(seat)).flatMap((entry) => [...entry.text.matchAll(new RegExp(`<seat-message from="${from}" role="[^"]+" relation="[^"]+" sent="[^"]+">\\n([\\s\\S]*?)\\n</seat-message>`, "g"))].map((match) => match[1] as string));
    },

    /** Ghi nhận một phiên gốc để dọn khi bộ kiểm kết thúc. */
    track(hostSessionId: string): HostSessionId {
      const id = asHostSessionId(hostSessionId);
      leads.push(id);
      return id;
    },

    /** Mở một Lead chỉ biết xác nhận tin, và chờ nó sẵn sàng. */
    async openPassiveLead(options: { provider?: string; mode?: string; cwd?: string } = {}): Promise<{ id: HostSessionId; handle: string }> {
      const lead = await h.openLead(PASSIVE_LEAD, options);
      const first = await h.host.waitForTurn(lead.id, 180_000);
      assert.match(first.lastMessage ?? "", /READY/, `the lead is ready (status ${first.status})`);
      return lead;
    },

    /** Lời của người với một phiên gốc: một tin user thường, không qua tropero. Trả về câu trả lời. */
    async say(session: HostSessionId, text: string, timeoutMs = 180_000): Promise<string> {
      // Câu trả lời mang một mã riêng: lượt khác của phiên (một tin của tropero) không bị nhận nhầm là câu trả lời.
      const tag = `ANSWER-${nonce()}`;
      await h.host.deliver(session, { messageId: `say-${nonce()}`, text: `${text} Start your reply with ${tag}.`, behavior: "queue" });
      return until(
        async () => {
          const entries = await h.host.readTranscript(session, { limit: 200 });
          const at = entries.findLastIndex((entry) => entry.role === "assistant" && entry.text.includes(tag));
          if (at < 0) return undefined;
          // Câu trả lời còn đang được viết ra: chờ lượt kết thúc, hoặc có mục khác theo sau nó.
          if (at === entries.length - 1 && (await h.host.getSession(session))?.status === "running") return undefined;
          return entries[at]?.text;
        },
        `an answer to: ${text.slice(0, 60)}`,
        timeoutMs,
      );
    },

    /** Các tin của tropero đã thật sự vào một lượt của Lead. */
    async inbox(lead: HostSessionId): Promise<TranscriptEntry[]> {
      const entries = await h.host.readTranscript(lead, { limit: 400 });
      return entries.filter((entry, index) => entry.text.startsWith("[tropero]") && wasProcessed(entries, index));
    },

    /** Số tin của tropero có chứa một từ, tính trên các tin đã thật sự vào lượt của Lead. */
    delivered: async (lead: HostSessionId, word: string) => (await h.inbox(lead)).filter((entry) => entry.text.includes(word)).length,

    /** Các agent của một Lead, theo thứ tự tạo. */
    agentsOf: async (leadHandle: string): Promise<AgentStatus[]> => (await h.status()).sessions.filter((session) => session.owner === leadHandle),

    /** Nhắn Lead làm một việc rồi chờ nó báo xong; trả về câu trả lời của Lead. */
    async instruct(lead: HostSessionId, instruction: string, timeoutMs = 180_000): Promise<string> {
      const done = `DONE-${nonce()}`;
      await h.host.deliver(lead, {
        messageId: `instruct-${done}`,
        text: `${instruction}\nAfter the tool calls return, reply with exactly ${done} and nothing else. If a tool call fails, reply with FAILED-${done} followed by the error text.`,
        behavior: "queue",
      });
      const reply = await until(
        async () => (await h.host.readTranscript(lead, { limit: 200 })).findLast((entry) => entry.role === "assistant" && entry.text.includes(done)),
        `the lead to carry out: ${instruction.slice(0, 80)}`,
        timeoutMs,
      );
      assert.ok(!reply.text.includes("FAILED-"), `the lead's tool call failed: ${reply.text}`);
      return reply.text;
    },
  };
  return h;
}

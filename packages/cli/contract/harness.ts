/**
 * Phần dùng chung của các bài kiểm thử trên daemon Paseo thật: một thư mục dữ liệu riêng, một repo thử,
 * tropero chạy thành tiến trình riêng, và mỗi provider một định nghĩa `worker-<tên>`.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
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
export const ACCEPTANCE = 'acceptance: ["The result is reported exactly as the task asks"]';

export const delegateInstruction = (tasks: Array<{ agent: string; title: string; task: string; writes?: string[] }>) =>
  `Use the delegate_agent tool exactly ${tasks.length} time(s), all in this turn, with these arguments:\n` +
  tasks.map((t, i) => `${i + 1}. agent_type: "${t.agent}", title: "${t.title}", task: "${t.task}", ${ACCEPTANCE}${t.writes ? `, writes: ${JSON.stringify(t.writes)}` : ""}`).join("\n") +
  "\nCopy every argument exactly as written. Do nothing else. After the tool calls return, reply with exactly DELEGATED and end your turn. " +
  "Later, whenever a message starting with [tropero] arrives, reply with exactly NOTED and nothing else.";

export type AgentStatus = StatusReport["sessions"][number];

export function createHarness(name: string, env: Record<string, string> = {}) {
  let home = "";
  let repoPath = "";
  let port = 0;
  let daemon: ChildProcess | null = null;
  const leads: HostSessionId[] = [];
  const h = {
    host: undefined as unknown as PaseoHost,
    get home() {
      return home;
    },
    get repoPath() {
      return repoPath;
    },

    async start(): Promise<void> {
      const base = path.join(repoRoot, ".tropero-test");
      mkdirSync(base, { recursive: true });
      const root = mkdtempSync(path.join(base, `${name}-`));
      home = path.join(root, "home");
      repoPath = path.join(root, "repo");
      mkdirSync(path.join(home, "agents"), { recursive: true });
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
      port = await freePort();
      h.host = new PaseoHost({ url: url as string, clientId: `tropero-${name}-contract` });
      await h.host.connect();
      await h.startTropero();
    },

    async stop(): Promise<void> {
      await h.killTropero();
      for (const lead of leads) await h.host?.terminate(lead).catch(() => {});
      await h.host?.close();
    },

    /** Chạy `tropero serve` thành tiến trình riêng và chờ nó sẵn sàng. */
    async startTropero(): Promise<void> {
      const child = spawn(process.execPath, [path.join(repoRoot, "packages/cli/src/main.ts"), "serve", "--no-supervise", "--paseo", url as string, "--port", String(port)], {
        env: { ...process.env, TROPERO_HOME: home, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const log = createWriteStream(path.join(home, "daemon.log"), { flags: "a" });
      child.stdout?.pipe(log);
      child.stderr?.pipe(log);
      daemon = child;
      await until(async () => readDaemonInfo(home).pid === child.pid, "the tropero daemon to start", 30_000);
    },

    async killTropero(): Promise<void> {
      const child = daemon;
      if (!child) return;
      daemon = null;
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await exited;
    },

    status: () => controlRequest<StatusReport>(home, "GET", "status"),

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

    async openLead(prompt: string): Promise<{ id: HostSessionId; handle: string }> {
      const lead = await controlRequest<{ hostSessionId: string; handle: string }>(home, "POST", "lead", { provider: providers[0], cwd: repoPath, prompt });
      const id = asHostSessionId(lead.hostSessionId);
      leads.push(id);
      return { id, handle: lead.handle };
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

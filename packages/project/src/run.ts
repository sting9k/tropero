import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Gate } from "./declaration.ts";

/** Kết luận của một lần chạy lệnh, chỉ từ mã thoát và đồng hồ. `error`: lệnh không khởi động được. */
export type RunVerdict = "pass" | "fail" | "timed_out" | "error";
/** Kết luận của một cổng trên một commit. `flaky`: trượt rồi đạt khi chạy lại trên cùng commit; tính là đạt. */
export type GateVerdict = RunVerdict | "flaky";

export interface CommandSpec {
  /** Một dòng lệnh shell. */
  command: string;
  cwd: string;
  timeoutMs: number;
  /** Toàn bộ đầu ra (stdout và stderr, theo thứ tự tới) ghi vào đây. */
  logPath: string;
  /** Trần của file log. Mặc định 10 MiB; phần vượt bị bỏ. */
  maxLogBytes?: number;
  /** Thêm vào môi trường đã lọc. */
  env?: Record<string, string>;
  /** Hết giờ: INT, chờ, TERM, chờ, KILL. Mặc định 7,5 giây và 2,5 giây. */
  graceMs?: readonly [number, number];
  /** Dừng lệnh khi daemon tắt. */
  signal?: AbortSignal;
}

export interface CommandOutcome {
  verdict: RunVerdict;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  outputBytes: number;
  /** File log thiếu phần cuối vì đầu ra vượt trần. */
  truncated: boolean;
  /** Đoạn đầu và đoạn cuối của đầu ra, cho người và model đọc. */
  excerpt: string;
}

const HEAD_CHARS = 2_000;
const TAIL_CHARS = 6_000;

/**
 * Tên biến mang thông tin đăng nhập: lệnh của người chạy cả mã do agent viết (test), nên không nhận những biến mà tiến trình
 * của tropero tình cờ có. `GIT_*` đổi repo và danh tính mà Git nhìn thấy.
 */
const WITHHELD = /^GIT_|(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|API_?KEY|ASKPASS)$/i;

/** Môi trường của một lệnh được khai: của tiến trình, trừ các biến bị giữ lại, thêm `CI=true` vì không ai ngồi trước nó. */
export function commandEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!WITHHELD.test(key)) env[key] = value;
  return { ...env, CI: "true", ...extra };
}

/** Ghép đoạn đầu và đoạn cuối, nói rõ phần giữa đã bị bỏ. */
function excerptOf(head: string, tail: string, total: number): string {
  if (total <= HEAD_CHARS + TAIL_CHARS) return (head + tail.slice(Math.max(0, head.length + tail.length - total))).trimEnd();
  return `${head}\n[… ${total - HEAD_CHARS - TAIL_CHARS} characters left out; the full output is in the log file …]\n${tail}`.trimEnd();
}

/**
 * Chạy một lệnh được khai, trong nhóm tiến trình riêng, có hạn giờ (D74). Hết giờ thì cả nhóm bị dừng; tiến trình con tự tách
 * khỏi nhóm thì sống sót, và đó là một giới hạn đã ghi. Không bao giờ ném lỗi: lệnh không chạy được là kết luận `error`.
 */
export async function runCommand(spec: CommandSpec): Promise<CommandOutcome> {
  await mkdir(path.dirname(spec.logPath), { recursive: true });
  const log = createWriteStream(spec.logPath, { flags: "w" });
  const maxLogBytes = spec.maxLogBytes ?? 10 * 1024 * 1024;
  const [interruptMs, terminateMs] = spec.graceMs ?? [7_500, 2_500];
  const started = Date.now();
  let head = "";
  let tail = "";
  let chars = 0;
  let bytes = 0;
  let truncated = false;
  let timedOut = false;

  const take = (chunk: Buffer) => {
    if (bytes < maxLogBytes) log.write(chunk.subarray(0, maxLogBytes - bytes));
    if (bytes + chunk.length > maxLogBytes) truncated = true;
    bytes += chunk.length;
    const text = chunk.toString("utf8");
    chars += text.length;
    if (head.length < HEAD_CHARS) head += text.slice(0, HEAD_CHARS - head.length);
    tail = (tail + text).slice(-TAIL_CHARS);
  };

  const outcome = await new Promise<Pick<CommandOutcome, "exitCode" | "signal"> & { failed: string | null }>((resolve) => {
    const child = spawn("/bin/sh", ["-c", spec.command], { cwd: spec.cwd, env: commandEnv(spec.env), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const timers: NodeJS.Timeout[] = [];
    // Số âm: gửi cho cả nhóm tiến trình mà `detached` vừa lập.
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, signal);
      } catch {
        // Nhóm đã hết tiến trình.
      }
    };
    const stop = () => {
      kill("SIGINT");
      timers.push(setTimeout(() => kill("SIGTERM"), interruptMs), setTimeout(() => kill("SIGKILL"), interruptMs + terminateMs));
    };
    timers.push(
      setTimeout(() => {
        timedOut = true;
        stop();
      }, spec.timeoutMs),
    );
    const abort = () => {
      timedOut = true;
      kill("SIGKILL");
    };
    spec.signal?.addEventListener("abort", abort, { once: true });
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const done = (exitCode: number | null, signal: string | null, failed: string | null) => {
      timers.forEach(clearTimeout);
      spec.signal?.removeEventListener("abort", abort);
      resolve({ exitCode, signal, failed });
    };
    child.on("error", (error) => done(null, null, error.message));
    child.on("close", (exitCode, signal) => done(exitCode, signal, null));
  });
  await new Promise<void>((resolve) => log.end(resolve));

  const verdict: RunVerdict = outcome.failed !== null ? "error" : timedOut ? "timed_out" : outcome.exitCode === 0 ? "pass" : "fail";
  return {
    verdict,
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    durationMs: Date.now() - started,
    outputBytes: bytes,
    truncated,
    excerpt: outcome.failed !== null ? `The command could not be started: ${outcome.failed}` : excerptOf(head, tail, chars),
  };
}

export interface GateAttempt extends CommandOutcome {
  /** Đếm từ 1. */
  attempt: number;
  logPath: string;
}

export interface GateOutcome {
  gate: Gate;
  verdict: GateVerdict;
  attempts: GateAttempt[];
}

export const passed = (verdict: GateVerdict) => verdict === "pass" || verdict === "flaky";

/**
 * Chạy một cổng trong một thư mục đang ở đúng commit được xét. Trượt hoặc hết giờ thì chạy lại tới `retries` lần, luôn trên
 * cùng thư mục và cùng commit; đạt ở một lần chạy lại là `flaky`.
 */
export async function runGate(gate: Gate, options: { cwd: string; logDir: string; label: string; signal?: AbortSignal; graceMs?: readonly [number, number] }): Promise<GateOutcome> {
  const attempts: GateAttempt[] = [];
  for (let attempt = 1; attempt <= gate.retries + 1; attempt += 1) {
    const logPath = path.join(options.logDir, `${options.label}-${gate.name}-${attempt}.log`);
    const outcome = await runCommand({
      command: gate.run,
      cwd: options.cwd,
      timeoutMs: gate.timeoutSeconds * 1_000,
      logPath,
      env: { TROPERO_GATE: gate.name },
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.graceMs ? { graceMs: options.graceMs } : {}),
    });
    attempts.push({ ...outcome, attempt, logPath });
    if (outcome.verdict === "pass") return { gate, verdict: attempt === 1 ? "pass" : "flaky", attempts };
    if (outcome.verdict === "error" || options.signal?.aborted) break;
  }
  return { gate, verdict: (attempts.at(-1) as GateAttempt).verdict, attempts };
}

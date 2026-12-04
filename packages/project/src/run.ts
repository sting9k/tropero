import { spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Writable } from "node:stream";
import type { Gate } from "./declaration.ts";

/** Decided by the exit code and the clock only. `error`: the command could not start. */
export type RunVerdict = "pass" | "fail" | "timed_out" | "error";
/** `flaky`: failed, then passed on a rerun of the same commit; counts as a pass. */
export type GateVerdict = RunVerdict | "flaky";

export interface CommandSpec {
  command: string;
  cwd: string;
  timeoutMs: number;
  logPath: string;
  maxLogBytes?: number;
  env?: Record<string, string>;
  graceMs?: readonly [number, number];
  signal?: AbortSignal;
}

export interface CommandOutcome {
  verdict: RunVerdict;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  outputBytes: number;
  truncated: boolean;
  excerpt: string;
}

const HEAD_CHARS = 2_000;
const TAIL_CHARS = 6_000;

/**
 * Names of variables that carry credentials. The person's command also runs code an agent wrote (tests), so it does not get
 * the variables tropero's process happens to have. `GIT_*` would change the repository and the identity Git sees.
 */
const WITHHELD = /^GIT_|^SSH_(AUTH_SOCK|AGENT_PID)$|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|ACCESS_KEY|PRIVATE_KEY|ASKPASS/i;

/** `CI=true` because nobody sits in front of the command. */
export function commandEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!WITHHELD.test(key)) env[key] = value;
  return { ...env, CI: "true", ...extra };
}

function excerptOf(head: string, tail: string, total: number): string {
  if (total <= HEAD_CHARS + TAIL_CHARS) return (head + tail.slice(Math.max(0, head.length + tail.length - total))).trimEnd();
  return `${head}\n[… ${total - HEAD_CHARS - TAIL_CHARS} characters left out; the full output is in the log file …]\n${tail}`.trimEnd();
}

/**
 * The wrapper of every declared command (D96). A watcher process sits in the same group and reads fd 3, whose other end only
 * tropero holds: when tropero dies (even by `SIGKILL`) the fd closes and the whole group is killed at once, so the next process
 * does not rebuild a directory the old command is still writing to. The person's command does not see fd 3.
 */
const WRAPPER = '(cat <&3; kill -KILL 0) >/dev/null 2>&1 & exec 3<&-; exec /bin/sh -c "$1"';
/** The command has exited but its output is still open (a child that left the group holds it): wait this long for what is on its way, then stop. */
const DRAIN_MS = 1_000;

/**
 * The verdict is there as soon as the command exits: what it left in its process group is stopped, while a child that left the
 * group survives, which is a recorded limit. Never throws: a command that cannot run, or whose output cannot be recorded, gives `error`.
 */
export async function runCommand(spec: CommandSpec): Promise<CommandOutcome> {
  const maxLogBytes = spec.maxLogBytes ?? 10 * 1024 * 1024;
  const [interruptMs, terminateMs] = spec.graceMs ?? [7_500, 2_500];
  const started = Date.now();
  const unstarted = (verdict: RunVerdict, excerpt: string): CommandOutcome => ({ verdict, exitCode: null, signal: null, durationMs: Date.now() - started, outputBytes: 0, truncated: false, excerpt });
  if (spec.signal?.aborted) return unstarted("timed_out", "");
  let logFailed: string | null = null;
  let log: WriteStream;
  try {
    await mkdir(path.dirname(spec.logPath), { recursive: true });
    log = createWriteStream(spec.logPath, { flags: "w" });
    await once(log, "open");
  } catch (error) {
    return unstarted("error", `The log file ${spec.logPath} could not be opened: ${(error as Error).message}`);
  }
  let head = "";
  let tail = "";
  let chars = 0;
  let bytes = 0;
  let truncated = false;
  let timedOut = false;

  const take = (chunk: Buffer) => {
    if (bytes < maxLogBytes && logFailed === null) log.write(chunk.subarray(0, maxLogBytes - bytes));
    if (bytes + chunk.length > maxLogBytes) truncated = true;
    bytes += chunk.length;
    const text = chunk.toString("utf8");
    chars += text.length;
    if (head.length < HEAD_CHARS) head += text.slice(0, HEAD_CHARS - head.length);
    tail = (tail + text).slice(-TAIL_CHARS);
  };

  const outcome = await new Promise<Pick<CommandOutcome, "exitCode" | "signal"> & { failed: string | null }>((resolve) => {
    const child = spawn("/bin/sh", ["-c", WRAPPER, "sh", spec.command], { cwd: spec.cwd, env: commandEnv(spec.env), detached: true, stdio: ["ignore", "pipe", "pipe", "pipe"] });
    const watch = child.stdio[3] as Writable | null | undefined;
    // Nothing is written to this end; an error of a closed pipe is nobody's concern.
    watch?.on("error", () => undefined);
    const timers: NodeJS.Timeout[] = [];
    // A negative pid: the signal goes to the whole process group that `detached` created.
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, signal);
      } catch {
        // The group has no process left.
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
    // The stop arrived while the log file was being opened: the event passed before anyone listened, so the flag is checked again here.
    if (spec.signal?.aborted) abort();
    // Disk full, or the log file removed midway: the command is no longer recorded, so it does not go on.
    log.on("error", (error) => {
      logFailed ??= error.message;
      kill("SIGKILL");
    });
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    let settled = false;
    const done = (exitCode: number | null, signal: string | null, failed: string | null) => {
      if (settled) return;
      settled = true;
      timers.forEach(clearTimeout);
      spec.signal?.removeEventListener("abort", abort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      watch?.destroy();
      resolve({ exitCode, signal, failed });
    };
    child.on("error", (error) => done(null, null, error.message));
    child.on("exit", (exitCode, signal) => {
      kill("SIGKILL");
      child.once("close", () => done(exitCode, signal, null));
      timers.push(setTimeout(() => done(exitCode, signal, null), DRAIN_MS));
    });
  });
  if (!log.destroyed) await new Promise<void>((resolve) => log.end(resolve));

  const failed = outcome.failed !== null ? `The command could not be started: ${outcome.failed}` : logFailed !== null ? `The output of the command could not be written to ${spec.logPath}: ${logFailed}` : null;
  const verdict: RunVerdict = failed !== null ? "error" : timedOut ? "timed_out" : outcome.exitCode === 0 ? "pass" : "fail";
  return {
    verdict,
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    durationMs: Date.now() - started,
    outputBytes: bytes,
    truncated,
    excerpt: failed ?? excerptOf(head, tail, chars),
  };
}

export interface GateAttempt extends CommandOutcome {
  attempt: number;
  logPath: string;
}

export interface GateOutcome {
  gate: Gate;
  verdict: GateVerdict;
  attempts: GateAttempt[];
}

export const passed = (verdict: GateVerdict) => verdict === "pass" || verdict === "flaky";

/** A rerun happens in the same directory on the same commit; a pass on a rerun is `flaky`. */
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

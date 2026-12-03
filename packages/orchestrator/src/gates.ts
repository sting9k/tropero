import { createHash } from "node:crypto";
import path from "node:path";
import type { RequestId } from "@tropero/core";
import { checkoutDetached } from "@tropero/git";
import type { WorkStore } from "@tropero/ledger";
import { passed, runGate, type Gate, type ProjectDeclaration } from "@tropero/project";
import type { GateFailure } from "./messages.ts";

/** Tên của lệnh `worktree.setup` trong `gate_runs`. Tên cổng của người không chứa dấu chấm, nên không trùng được. */
export const SETUP_GATE = "worktree.setup";
/** Thư mục của worktree chạy cổng, cạnh các worktree của Lead và của agent (tên của chúng luôn bắt đầu bằng tên một phiên). */
const GATES_DIR = "gates";

/** Các lệnh của người chạy trên một commit, theo thứ tự: lệnh dựng (nếu có) rồi các cổng như người khai. */
export function gateSteps(declaration: ProjectDeclaration): Gate[] {
  const setup = declaration.worktree.setup;
  return [
    ...(setup === null
      ? []
      : [{ name: SETUP_GATE, run: setup, required: true, timeoutSeconds: declaration.worktree.setupTimeoutSeconds, retries: 0, hash: createHash("sha256").update(setup).digest("hex").slice(0, 16) }]),
    ...declaration.gates,
  ];
}

export interface GateLineDeps {
  store: WorkStore;
  /** Thư mục của tropero trên máy này; `null`: tầng worktree đang tắt, không lệnh nào chạy. */
  dir: string | null;
  /** Thư mục chứa các worktree của một dự án. */
  root(project: string): Promise<string>;
}

/**
 * Nơi các lệnh của người chạy (D74). Mỗi dự án có một worktree chạy cổng, nên mỗi lúc chỉ một commit được xét trong đó: lần nộp
 * của các Lead và các ứng viên của một nhóm (D91) xếp chung một hàng.
 */
export class GateLine {
  private readonly deps: GateLineDeps;
  /** Lượt chạy đang chạy hoặc đang chờ của từng dự án, nối đuôi nhau. */
  private readonly tails = new Map<string, Promise<unknown>>();

  constructor(deps: GateLineDeps) {
    this.deps = deps;
  }

  /** Số dự án đang có lượt chạy, cho số đo nội bộ. */
  get waiting(): number {
    return this.tails.size;
  }

  /**
   * Chạy các lệnh trên một commit và ghi mỗi lần thử vào sổ cái, gắn với lần nộp hoặc với nhiệm vụ của ứng viên. Dừng ở lệnh bắt
   * buộc đầu tiên không đạt: thứ tự khai là thứ tự người muốn, và cả hàng đang chờ. Trả lệnh đã trượt, hoặc `null`; bị ngắt giữa
   * chừng cũng là `null`, và người gọi phân biệt bằng chính `signal`.
   */
  run(input: { project: string; commit: string; steps: Gate[]; label: string; of: { submissionId: number | null; requestId: RequestId | null }; signal: AbortSignal }): Promise<GateFailure | null> {
    if (input.steps.length === 0) return Promise.resolve(null);
    const next = (this.tails.get(input.project) ?? Promise.resolve()).then(
      () => this.runNow(input),
      () => this.runNow(input),
    );
    const tail: Promise<unknown> = next
      .catch(() => undefined)
      .finally(() => {
        if (this.tails.get(input.project) === tail) this.tails.delete(input.project);
      });
    this.tails.set(input.project, tail);
    return next;
  }

  private async runNow({ project, commit, steps, label, of, signal }: Parameters<GateLine["run"]>[0]): Promise<GateFailure | null> {
    if (signal.aborted) return null;
    const root = await this.deps.root(project);
    const cwd = path.join(root, GATES_DIR);
    await checkoutDetached(project, { path: cwd, commit, reason: "tropero: where the gates of this project run" });
    const logDir = path.join(this.deps.dir as string, "logs", "gates", path.basename(root));
    for (const [index, gate] of steps.entries()) {
      if (signal.aborted) return null;
      const outcome = await runGate(gate, { cwd, logDir, label, signal });
      // Bị ngắt: kết luận của lần chạy dở không nói gì về commit này.
      if (signal.aborted) return null;
      const last = outcome.attempts.at(-1) as (typeof outcome.attempts)[number];
      for (const attempt of outcome.attempts) {
        this.deps.store.insertGateRun({
          project,
          ...of,
          gate: gate.name,
          gateHash: gate.hash,
          required: gate.required,
          commit,
          attempt: attempt.attempt,
          exitCode: attempt.exitCode,
          verdict: attempt === last ? outcome.verdict : attempt.verdict,
          durationMs: attempt.durationMs,
          excerpt: attempt.excerpt,
          logPath: attempt.logPath,
        });
      }
      if (gate.required && !passed(outcome.verdict)) {
        return {
          name: gate.name,
          run: gate.run,
          verdict: outcome.verdict as GateFailure["verdict"],
          exitCode: last.exitCode,
          timeoutSeconds: gate.timeoutSeconds,
          excerpt: last.excerpt,
          logPath: last.logPath,
          notRun: steps.slice(index + 1).map((later) => later.name),
        };
      }
    }
    return null;
  }
}

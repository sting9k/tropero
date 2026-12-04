import { createHash } from "node:crypto";
import path from "node:path";
import type { RequestId } from "@tropero/core";
import { checkoutDetached } from "@tropero/git";
import type { WorkStore } from "@tropero/ledger";
import { passed, runGate, type Gate, type ProjectDeclaration } from "@tropero/project";
import type { GateFailure } from "./messages.ts";

/** Gate names the user declares contain no dot, so this name cannot clash with one. */
export const SETUP_GATE = "worktree.setup";
/** Beside the Lead and agent worktrees, whose names always start with a session name, so the names cannot clash. */
const GATES_DIR = "gates";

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
  dir: string | null;
  root(project: string): Promise<string>;
}

/**
 * Where the user's commands run (D74). One gate worktree per project, so one commit at a time: Lead submissions and contest
 * candidates (D91) share one queue.
 */
export class GateLine {
  private readonly deps: GateLineDeps;
  private readonly tails = new Map<string, Promise<unknown>>();

  constructor(deps: GateLineDeps) {
    this.deps = deps;
  }

  get waiting(): number {
    return this.tails.size;
  }

  /**
   * Stops at the first required command that fails: the declared order is the order the user wants, and the whole queue is waiting.
   * Returns the failed command or `null`; an abort also returns `null`, and the caller tells them apart by `signal`.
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
      // Aborted: a half-run verdict says nothing about this commit.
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

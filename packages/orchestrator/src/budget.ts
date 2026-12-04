import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import type { Ledger, SessionRow, TreeRow } from "@tropero/ledger";
import { formatTokens, spent } from "./format.ts";
import { budgetRaisedMessage, budgetWarningMessage } from "./messages.ts";
import type { InboxItem, OrchestratorLimits, StopReport, SystemEnd, TreeBudget } from "./types.ts";

export const BUDGET_KIND = "budget";

export interface TreeBudgetDeps {
  ledger: Ledger;
  limits: OrchestratorLimits;
  clock: Clock;
  callHuman(): void;
  touch(id: SessionId): void;
  fullPump(): void;
  stopTree(rootId: SessionId, end: SystemEnd): Promise<StopReport>;
  guarded(step: () => Promise<void>): Promise<void>;
}

/** The tree's token cap (D35): usage, the "near" and "stopped" marks, and keeping a capped tree stopped. */
export class TreeBudgets {
  private readonly deps: TreeBudgetDeps;
  private readonly ledger: Ledger;
  private readonly limits: OrchestratorLimits;
  private readonly clock: Clock;

  constructor(deps: TreeBudgetDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.limits = deps.limits;
    this.clock = deps.clock;
  }

  ofTree(handle: string): { root: string; budget: TreeBudget } {
    const root = this.requireRoot(handle, "orchestrator.budgetOfTree");
    return { root: root.handle ?? root.id, budget: this.view(this.ledger.getTree(root.id)) };
  }

  /** Agents already stopped do not restart on their own: the root session decides which to resume with `resume_agent`. */
  add(input: { session: string; tokens: number }): { root: string; budget: TreeBudget } {
    const operation = "orchestrator.addBudget";
    if (!Number.isSafeInteger(input.tokens) || input.tokens <= 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "The number of tokens to add must be a whole number above 0.", nextAction: 'For example: tropero budget lead-1 --add 5000000' });
    }
    const root = this.requireRoot(input.session, operation);
    const handle = root.handle ?? root.id;
    if (this.limits.treeMaxTokens <= 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Trees have no token limit (limits.treeMaxTokens is 0), so there is nothing to add to.", nextAction: 'Set one with "tropero config set limits.treeMaxTokens <tokens>" and restart the daemon.' });
    }
    const before = this.view(this.ledger.getTree(root.id));
    this.ledger.addTreeTokens(root.id, input.tokens);
    const budget = this.view(this.sync(root.id, { quiet: true }));
    // The root session only knows of the cap if it was warned or refused; if not, raising the cap is none of its business.
    if (root.closedAt === null && before.state !== "open") {
      this.tellRoot(root, budgetRaisedMessage({ added: formatTokens(input.tokens), spent: spent(budget), was: before.state, now: budget.state }));
    }
    return { root: handle, budget };
  }

  view(tree: TreeRow): TreeBudget {
    const limit = this.limits.treeMaxTokens > 0 ? this.limits.treeMaxTokens + tree.tokensAdded : null;
    return { limit, added: tree.tokensAdded, used: tree.tokens, state: limit === null ? "open" : tree.stoppedAt !== null ? "stopped" : tree.warnedAt !== null ? "warned" : "open" };
  }

  /**
   * Call after every usage update, after the user raises the cap, and on every sweep for a tree with a mark (the configured cap may
   * have changed across a restart). `quiet`: the caller tells the root session itself.
   */
  sync(treeId: SessionId, options: { quiet?: boolean } = {}): TreeRow {
    const tree = this.ledger.getTree(treeId);
    const cap = this.limits.treeMaxTokens;
    const allowed = cap + tree.tokensAdded;
    const over = cap > 0 && tree.tokens >= allowed;
    const near = cap > 0 && tree.tokens >= allowed * this.limits.budgetWarnRatio;
    if (over === (tree.stoppedAt !== null) && near === (tree.warnedAt !== null)) return tree;

    const root = this.ledger.getSession(treeId);
    const live = root !== null && root.closedAt === null ? root : null;
    if (over && tree.stoppedAt === null) {
      // A tree that jumps straight past the warning threshold still gets the `warned` mark: after a raise, a tree just raised is not
      // warned "near the cap".
      this.ledger.transaction(() => {
        this.ledger.markTree(treeId, "warned");
        this.ledger.markTree(treeId, "stopped");
      });
      // Stopping agents touches the host, so it belongs to the pump: `hold` runs in the next full pass.
      this.deps.fullPump();
    } else if (!over && tree.stoppedAt !== null) {
      this.ledger.unmarkTree(treeId, "stopped");
      if (!near) this.ledger.unmarkTree(treeId, "warned");
      const now = this.ledger.getTree(treeId);
      if (live && !options.quiet) this.tellRoot(live, budgetRaisedMessage({ added: null, spent: spent(this.view(now)), was: "stopped", now: "open" }));
      this.deps.callHuman();
      return now;
    } else if (near && tree.warnedAt === null) {
      this.ledger.markTree(treeId, "warned");
      if (live) this.tellRoot(live, budgetWarningMessage({ root: live.handle ?? live.id, spent: spent(this.view(this.ledger.getTree(treeId))) }));
    } else if (!near && tree.warnedAt !== null) {
      this.ledger.unmarkTree(treeId, "warned");
    }
    this.deps.callHuman();
    return this.ledger.getTree(treeId);
  }

  /**
   * Runs on every full pass, not only when the cap is hit: a crash halfway, an agent the host could not stop, or an agent created
   * just as the tree stopped are all handled next time.
   */
  async hold(): Promise<void> {
    for (const flagged of this.ledger.flaggedTrees()) {
      const tree = this.sync(flagged.id);
      if (tree.stoppedAt === null) continue;
      const detail = `Stopped by tropero: ${this.ledger.getSession(tree.id)?.handle ?? tree.id} and its agents have used ${spent(this.view(tree))}.`;
      for (const child of this.ledger.childrenOf(tree.id)) {
        if (!this.ledger.openRequestOf(child)) continue;
        // The user raised the cap while the previous agent was being stopped: the rest keep running.
        if (this.ledger.getTree(tree.id).stoppedAt === null) break;
        await this.deps.guarded(async () => {
          const report = await this.deps.stopTree(child, { status: "canceled", reason: "tree_budget_exceeded", detail, inline: false, whole: true });
          if (report.stopped.length > 0) this.ledger.countTree(tree.id, "budgetStops", report.stopped.length);
        });
      }
    }
  }

  requireOpen(caller: SessionRow, operation: string): void {
    if (this.limits.treeMaxTokens <= 0) return;
    const tree = this.ledger.getTree(caller.treeId);
    if (tree.stoppedAt === null) return;
    const root = this.ledger.getSession(caller.treeId)?.handle ?? caller.treeId;
    throw new TroperoError({
      category: "agent_busy",
      operation,
      message: `${root} and its agents have used ${spent(this.view(tree))}, so no agent can be started or continued.`,
      nextAction:
        caller.role === "agent"
          ? "tropero is stopping every agent in this tree, you included. End your turn."
          : `Only the user can raise the limit, with "tropero budget ${root} --add <tokens>". Tell the user what is left to do.`,
    });
  }

  item(root: SessionRow, tree: TreeRow): InboxItem {
    const handle = root.handle ?? root.id;
    const stopped = tree.stoppedAt !== null;
    const since = tree.stoppedAt ?? tree.warnedAt ?? this.clock.now();
    return {
      kind: "budget",
      key: `budget:${tree.id}:${stopped ? "stopped" : "warned"}`,
      subject: stopped ? "stopped" : "warned",
      session: handle,
      tree: handle,
      owner: null,
      title: "",
      what: stopped ? `The tree of ${handle} has reached its token limit` : `The tree of ${handle} is close to its token limit`,
      text: `${handle} and its agents have used ${spent(this.view(tree))}.`,
      done: stopped
        ? `tropero stops every agent in the tree. ${handle} itself keeps running, but cannot start or continue agents until you raise the limit.`
        : `Told ${handle}. Nothing is stopped yet; at the limit every agent in the tree is stopped.`,
      next: [`tropero budget ${handle} --add <tokens>`, `tropero stats ${handle}`],
      since,
      waitingMs: this.clock.now() - since,
      needsYou: true,
      act: null,
    };
  }

  private tellRoot(root: SessionRow, body: string): void {
    this.ledger.enqueueMessage({ recipientId: root.id, kind: BUDGET_KIND, body, behavior: "queue", refId: null });
    this.deps.touch(root.id);
  }

  private requireRoot(handle: string, operation: string): SessionRow {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    return root;
  }
}

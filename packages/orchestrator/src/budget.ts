import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import type { Ledger, SessionRow, TreeRow } from "@tropero/ledger";
import { formatTokens, spent } from "./format.ts";
import { budgetRaisedMessage, budgetWarningMessage } from "./messages.ts";
import type { InboxItem, OrchestratorLimits, StopReport, SystemEnd, TreeBudget } from "./types.ts";

/** Loại tin trong hộp thư đi: tropero báo phiên gốc về trần token của cây. */
export const BUDGET_KIND = "budget";

/** Thứ phần trần token cần ở lớp điều phối: dừng một cây con, và các móc của vòng xử lý. */
export interface TreeBudgetDeps {
  ledger: Ledger;
  limits: OrchestratorLimits;
  clock: Clock;
  /** Hàng chờ của người vừa đổi: gọi người về mục mới, quên nhịp gọi của mục đã rời. */
  callHuman(): void;
  /** Phiên này có tin mới chờ gửi. */
  touch(id: SessionId): void;
  /** Xin một vòng xử lý đầy đủ sớm: có cây vừa chạm trần. */
  fullPump(): void;
  stopTree(rootId: SessionId, end: SystemEnd): Promise<StopReport>;
  /** Chạy một bước mà lỗi của nó không làm hỏng các bước sau. */
  guarded(step: () => Promise<void>): Promise<void>;
}

/** Trần token của cây (D35): mức dùng, các mốc "gần chạm" và "đã dừng", việc giữ một cây đã chạm trần ở trạng thái dừng. */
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

  /** Mức dùng và trần của cây chứa `handle`. */
  ofTree(handle: string): { root: string; budget: TreeBudget } {
    const root = this.requireRoot(handle, "orchestrator.budgetOfTree");
    return { root: root.handle ?? root.id, budget: this.view(this.ledger.getTree(root.id)) };
  }

  /**
   * Người cho cây chứa `session` thêm token. Cây đang bị dừng mà trần mới cao hơn mức đã dùng thì giao được tiếp;
   * các agent đã bị dừng không tự chạy lại: phiên gốc quyết tiếp tục agent nào bằng `resume_agent`.
   */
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
    // Phiên gốc chỉ biết tới trần khi đã được báo gần chạm hoặc đã bị từ chối: chưa từng thì việc nới không liên quan tới nó.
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
   * Đưa các mốc của một cây về đúng với mức dùng và trần hiện tại, và báo khi một mốc đổi. Gọi sau mỗi lần cộng usage,
   * sau khi người nới trần, và ở mỗi vòng quét cho cây đang mang mốc (trần trong cấu hình có thể đã đổi qua một lần khởi động lại).
   * `quiet`: người gọi tự báo cho phiên gốc.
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
      // Cây nhảy thẳng qua ngưỡng cảnh báo thì mốc `warned` vẫn được ghi: nới trần xong không báo "gần chạm" cho một cây vừa được nới.
      this.ledger.transaction(() => {
        this.ledger.markTree(treeId, "warned");
        this.ledger.markTree(treeId, "stopped");
      });
      // Việc dừng agent chạm host nên thuộc về vòng xử lý: `hold` ở vòng đầy đủ kế tiếp.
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
    // Hàng chờ của người vừa đổi: mục mới được gọi ngay, mục đã rời thì nhịp gọi của nó bị quên.
    this.deps.callHuman();
    return this.ledger.getTree(treeId);
  }

  /**
   * Giữ các cây đã chạm trần ở trạng thái dừng: mọi agent còn mở trong cây bị dừng với mã `tree_budget_exceeded`.
   * Chạy ở mỗi vòng đầy đủ chứ không chỉ lúc chạm trần: tiến trình chết giữa chừng, một agent không dừng được trên host,
   * hay một agent được tạo xong đúng lúc cây dừng, đều được xử lý ở vòng sau.
   */
  async hold(): Promise<void> {
    for (const flagged of this.ledger.flaggedTrees()) {
      const tree = this.sync(flagged.id);
      if (tree.stoppedAt === null) continue;
      const detail = `Stopped by tropero: ${this.ledger.getSession(tree.id)?.handle ?? tree.id} and its agents have used ${spent(this.view(tree))}.`;
      for (const child of this.ledger.childrenOf(tree.id)) {
        if (!this.ledger.openRequestOf(child)) continue;
        // Người dùng vừa nới trần trong lúc agent trước đang được dừng: các agent còn lại chạy tiếp.
        if (this.ledger.getTree(tree.id).stoppedAt === null) break;
        await this.deps.guarded(async () => {
          const report = await this.deps.stopTree(child, { status: "canceled", reason: "tree_budget_exceeded", detail, inline: false, whole: true });
          if (report.stopped.length > 0) this.ledger.countTree(tree.id, "budgetStops", report.stopped.length);
        });
      }
    }
  }

  /** Cây đã chạm trần thì không ai trong cây khởi động hay tiếp tục được agent nào. */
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

  /** Một tin của tropero gửi thẳng cho phiên gốc, ngoài tin gom kết quả. Vòng xử lý kế tiếp gửi nó đi. */
  private tellRoot(root: SessionRow, body: string): void {
    this.ledger.enqueueMessage({ recipientId: root.id, kind: BUDGET_KIND, body, behavior: "queue", refId: null });
    this.deps.touch(root.id);
  }

  /** Phiên gốc của cây chứa phiên mang tên `handle`. */
  private requireRoot(handle: string, operation: string): SessionRow {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    return root;
  }
}

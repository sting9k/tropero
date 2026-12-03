import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import { dayOf, type Ledger, type SessionRow } from "@tropero/ledger";
import { formatTokens } from "./format.ts";
import { dayReopenedMessage, describeAge } from "./messages.ts";
import type { DayBudgetView, InboxItem, OrchestratorLimits } from "./types.ts";

/** Loại tin trong hộp thư đi: tropero báo một ghế rằng việc mới lại nhận được. */
export const DAY_BUDGET_KIND = "day_budget";

/** Nửa đêm kế tiếp theo giờ máy: lúc trần ngày đếm lại từ 0. */
function nextMidnight(ms: number): number {
  const at = new Date(ms);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime();
}

/**
 * Trần token theo ngày của cả môi trường (D107). Trần của cây không chặn được số cây; trần này chặn tổng. Chạm trần thì không cửa
 * nào nhận việc mới cho tới nửa đêm hoặc tới khi người cho thêm; việc đang chạy không bị dừng, vì mỗi việc và mỗi cây đã có trần riêng.
 */
export class DayBudget {
  private readonly deps: {
    ledger: Ledger;
    limits: OrchestratorLimits;
    clock: Clock;
    callHuman(): void;
    touch(id: SessionId): void;
    /** Phần các agent đang làm còn có thể dùng thêm theo trần của chính chúng; `null`: không trần nào chặn. */
    exposure(): number | null;
  };

  constructor(deps: DayBudget["deps"]) {
    this.deps = deps;
  }

  view(): DayBudgetView {
    const now = this.deps.clock.now();
    const row = this.deps.ledger.usageDay(dayOf(now));
    const cap = this.deps.limits.environmentTokensPerDay;
    const state = cap <= 0 ? "open" : row.closedAt !== null ? "closed" : row.warnedAt !== null ? "warned" : "open";
    return { day: row.day, limit: cap > 0 ? cap + row.added : null, added: row.added, used: row.tokens, state, reopensAt: nextMidnight(now), exposure: this.deps.exposure() };
  }

  /**
   * Đưa các mốc của hôm nay về đúng với mức dùng và trần hiện tại. Gọi sau mỗi lần cộng usage, sau khi người cho thêm, ở mỗi vòng
   * quét (ngày có thể vừa đổi) và trước mỗi lần xét cửa. Cửa đang mở mà còn ghế từng bị từ chối thì các ghế đó được báo.
   */
  sync(): void {
    const { ledger, limits } = this.deps;
    const day = dayOf(this.deps.clock.now());
    const row = ledger.usageDay(day);
    const cap = limits.environmentTokensPerDay;
    const allowed = cap + row.added;
    const over = cap > 0 && row.tokens >= allowed;
    const near = cap > 0 && row.tokens >= allowed * limits.budgetWarnRatio;
    const changed = over !== (row.closedAt !== null) || near !== (row.warnedAt !== null);
    if (changed) {
      ledger.transaction(() => {
        if (near !== (row.warnedAt !== null)) ledger.markDay(day, "warned", near);
        if (over !== (row.closedAt !== null)) ledger.markDay(day, "closed", over);
      });
    }
    if (!over) this.reopen(day);
    // Hàng chờ của người vừa đổi: mục mới được gọi ngay, mục đã rời thì nhịp gọi của nó bị quên.
    if (changed) this.deps.callHuman();
  }

  /** Báo các ghế đã bị từ chối rằng việc mới lại nhận được: mỗi ghế một tin, một lần. */
  private reopen(today: string): void {
    const { ledger } = this.deps;
    const told = ledger.transaction(() => {
      const open = ledger.takeBudgetRefusals().filter((refusal) => ledger.getSession(refusal.sessionId)?.closedAt === null);
      for (const refusal of open) {
        ledger.enqueueMessage({ recipientId: refusal.sessionId, kind: DAY_BUDGET_KIND, body: dayReopenedMessage({ newDay: refusal.day !== today }), behavior: "queue", refId: null });
      }
      return open.map((refusal) => refusal.sessionId);
    });
    for (const id of told) this.deps.touch(id);
  }

  /** Ví dụ `All sessions together have used 101M of the 100M tokens allowed for today`. */
  private spent(view: DayBudgetView): string {
    return `All sessions together have used ${formatTokens(view.used)} of the ${formatTokens(view.limit ?? 0)} tokens allowed for today`;
  }

  private until(view: DayBudgetView): string {
    return `midnight (in ${describeAge(view.reopensAt - this.deps.clock.now())})`;
  }

  /**
   * Cửa nhận việc: chạm trần ngày thì không agent nào được khởi động hay tiếp tục, không việc nào được giao, không ghế nào được mở.
   * `caller`: phiên xin; `null` khi chính người gõ lệnh. Ghế gốc của phiên bị từ chối được ghi lại để báo khi cửa mở.
   */
  requireOpen(caller: SessionRow | null, operation: string, reader: "user" | "session" = "user"): void {
    this.sync();
    const view = this.view();
    if (view.state !== "closed") return;
    if (caller) this.deps.ledger.noteBudgetRefusal(caller.treeId, view.day);
    const more = 'tropero budget --environment --add <tokens>';
    throw new TroperoError({
      category: "agent_busy",
      operation,
      message: `${this.spent(view)}, so no new work is taken until ${this.until(view)}.`,
      nextAction: !caller
        ? reader === "user"
          ? `Wait until then, or allow more for today with "${more}".`
          : `Carry on without tropero tools. Only the user can allow more for today, with "${more}": tell them if this work needs other agents.`
        : caller.role === "agent"
          ? "Carry on with your own task without starting or continuing agents, and say in your report what you could not hand on."
          : `Work already running goes on, and its results still reach you. Only the user can allow more for today, with "${more}": tell them what is waiting. tropero tells you when work is taken again.`,
      details: { code: "environment_budget", reopensAt: view.reopensAt },
    });
  }

  /** Người cho hôm nay thêm token. Cửa đang đóng mà trần mới cao hơn mức đã dùng thì mở lại. */
  add(tokens: number): DayBudgetView {
    const operation = "orchestrator.addEnvironmentBudget";
    if (!Number.isSafeInteger(tokens) || tokens <= 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "The number of tokens to add must be a whole number above 0.", nextAction: "For example: tropero budget --environment --add 20M" });
    }
    if (this.deps.limits.environmentTokensPerDay <= 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: "This environment has no daily token limit (limits.environmentTokensPerDay is 0), so there is nothing to add to.",
        nextAction: 'Set one with "tropero config set limits.environmentTokensPerDay <tokens>" and restart the daemon.',
      });
    }
    this.deps.ledger.addDayTokens(dayOf(this.deps.clock.now()), tokens);
    this.sync();
    return this.view();
  }

  /** Mục của hàng chờ khi hôm nay đã gần chạm hoặc đã chạm trần. */
  items(): InboxItem[] {
    const view = this.view();
    if (view.state === "open") return [];
    const closed = view.state === "closed";
    const row = this.deps.ledger.usageDay(view.day);
    const since = (closed ? row.closedAt : row.warnedAt) ?? this.deps.clock.now();
    const running =
      view.exposure === null ? "Agents already at work have no token limit of their own." : view.exposure === 0 ? "No agent is at work." : `Agents already at work may still use up to ${formatTokens(view.exposure)} more.`;
    return [
      {
        kind: "budget",
        key: `environment:${view.day}:${view.state}`,
        subject: closed ? "environment_closed" : "environment_warned",
        session: "environment",
        tree: "environment",
        owner: null,
        title: "",
        what: closed ? "The daily token limit of this environment is reached" : "This environment is close to its daily token limit",
        text: `${this.spent(view)} (${view.day}). ${running}`,
        done: closed
          ? `No new work is taken until ${this.until(view)}: no agent is started or continued, no work is given to a Lead, no Lead, Manager or Chief is opened. Work already running goes on and its results are delivered.`
          : `Nothing is refused yet. At the limit no new work is taken until ${this.until(view)}; work already running goes on.`,
        next: ["tropero budget --environment --add <tokens>", "tropero budget --environment"],
        since,
        waitingMs: this.deps.clock.now() - since,
        needsYou: true,
        act: null,
      },
    ];
  }
}

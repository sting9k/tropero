import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import type { ApprovalRow, Ledger, SessionRow } from "@tropero/ledger";
import type { Approvals, DecideInput } from "./approvals.ts";
import type { Intents } from "./intent.ts";
import { describeAge, plural, requestOutcomeMessage, type RequestOutcome } from "./messages.ts";
import type { Decision, InboxItem, OrchestratorLimits } from "./types.ts";

export const REQUEST_OUTCOME_KIND = "request_outcome";
const HOUR = 60 * 60_000;

/** Kết cục của việc đã được duyệt. `outcome`: một dòng cho sổ cái và cho người. `report`: điều phiên đã xin đọc. */
export interface Performed {
  ok: boolean;
  outcome: string;
  report: string;
}

/**
 * Một loại việc mà một phiên xin người duyệt (D103). Việc phải làm nằm sẵn trong mục (`payload`), nên người duyệt đúng thứ sẽ
 * được làm, và việc được làm nốt sau khi tiến trình chết.
 */
export interface RequestKind<P> {
  /** Việc được xin, một cụm danh động từ. Ví dụ: `creating a new Git repository at /work/shop`. */
  what(payload: P): string;
  /**
   * Loại mà tropero tự đặt mục, không phiên nào xin (một sự kiện từ ngoài, D115): ai đứng tên mục, ví dụ `The trigger "issues"`,
   * và điều xảy ra khi mục hết hạn, ví dụ `the event is dropped`.
   */
  unasked?(payload: P): { by: string; onLapse: string };
  /**
   * Làm việc người đã duyệt. Có thể được gọi lại sau một lần tiến trình chết: tự xét phần nào đã xong (`approval.progress`).
   * Việc không làm được mà gọi được tên thì trả về `ok: false`. `signal` bật khi tiến trình tắt.
   */
  perform(approval: ApprovalRow, payload: P, signal: AbortSignal): Promise<Performed>;
}

/**
 * Các việc một phiên xin người duyệt: lời xin dựa trên lời người, có hạn, không lặp lại sau khi bị từ chối, và kết cục nào cũng
 * được báo về phiên đã xin bằng một tin. Mục nằm trong hàng chờ chung (`Approvals`); chỉ lệnh của người quyết được.
 */
export class Requests {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    approvals: Approvals;
    intents: Intents;
    /** Ném lời từ chối khi phiên xin đã bị đóng hoặc bị người dừng; đọc lại từ sổ cái. */
    requireStanding(caller: SessionRow, operation: string): void;
    /** Người chờ kết cục ở dòng lệnh lâu nhất chừng này; việc dài hơn thì chạy tiếp ở nền. */
    approveWaitMs: number;
    callHuman(): void;
    touch(id: SessionId): void;
    onError(error: unknown): void;
  };
  private readonly kinds = new Map<string, RequestKind<unknown>>();
  /** Việc đã được duyệt đang chạy trong tiến trình này. */
  private readonly running = new Map<number, Promise<Performed | null>>();
  /** Bật khi tiến trình tắt: việc đang chạy dừng lại và để phần còn lại cho lần khởi động sau. */
  private readonly closing = new AbortController();

  constructor(deps: Requests["deps"]) {
    this.deps = deps;
  }

  register<P>(kind: string, handler: RequestKind<P>): void {
    this.kinds.set(kind, handler as RequestKind<unknown>);
    this.deps.approvals.register(kind, { item: (approval) => this.item(approval), decide: (approval, input) => this.decide(approval, input) });
  }

  private handleOf(id: SessionId | null): string {
    return (id && this.deps.ledger.getSession(id)?.handle) || "a session that is gone";
  }

  /** Mục do tropero tự đặt: ai đứng tên nó. `null`: mục do một phiên xin. */
  private unasked(approval: ApprovalRow): { by: string; onLapse: string } | null {
    return approval.askedBy === null ? (this.kinds.get(approval.kind)?.unasked?.(approval.payload) ?? null) : null;
  }

  private whatOf(approval: ApprovalRow): string {
    return this.kinds.get(approval.kind)?.what(approval.payload) ?? approval.kind;
  }

  /** Phiên đã xin, nếu còn mở: kết cục chỉ gửi được cho nó. */
  private asker(approval: ApprovalRow): SessionRow | null {
    const seat = approval.askedBy ? this.deps.ledger.getSession(approval.askedBy) : null;
    return seat && seat.closedAt === null ? seat : null;
  }

  /**
   * Một phiên xin người duyệt một việc. `subject`: dạng chuẩn của mọi tham số, nên xin lại y hệt là cùng một mục. `build` dựng
   * nội dung của mục, và chỉ chạy khi lời xin được nhận: thứ nó hỏi (một máy chủ, chẳng hạn) không bị hỏi cho một lời xin bị từ chối.
   * Nó nhận tín hiệu bật khi tiến trình tắt, để lệnh đang chạy dở dừng và dọn thứ nó tạo. Trả về câu trả lời của tool.
   */
  async ask<P>(caller: SessionRow, spec: { kind: string; tool: string; subject: string }, build: (signal: AbortSignal) => Promise<{ project: string | null; body: string; payload: P }>): Promise<string> {
    const { ledger, clock, limits, intents } = this.deps;
    const store = ledger.work;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation: `tool.${spec.tool}`, message, nextAction });
    // Lời xin của một model phải dựa trên lời người (D103, như D70).
    const intent = await intents.capture(caller, null, null, { always: true });
    if (!intent) throw refuse("The user has not asked you for anything yet. Approval is asked only for something the user's request needs.", "Wait until the user tells you what they want.");
    const admit = () => {
      // Phiên xin bị đóng hay bị dừng trong một quãng chờ: mục của nó sẽ nằm chờ người mà không ai nhận kết cục.
      this.deps.requireStanding(caller, `tool.${spec.tool}`);
      const last = store.latestApprovalFor(spec.kind, spec.subject);
      const ago = last ? `${describeAge(clock.now() - (last.decidedAt ?? last.createdAt))} ago` : "";
      // Mục còn mở bao giờ cũng của chính phiên này: mục của một phiên đã đóng bị rút cùng nó (`drop`).
      if (last?.state === "open") {
        throw refuse(`You asked for exactly this ${ago} (item ${last.id}), and it is still waiting for the user.`, "Do not ask again: tropero keeps reminding the user, and tells you the outcome in a message.");
      }
      // Việc đã duyệt thì chạy tới cùng dù phiên xin nó đã đóng: Chief kế nhiệm không xin lại trong lúc đó.
      const mine = last?.askedBy === caller.id;
      if (last?.state === "approved" && last.finishedAt === null) {
        throw refuse(
          `The user approved exactly this ${ago} (item ${last.id}${mine ? "" : `, which ${this.handleOf(last.askedBy)} asked for`}), and tropero is doing it now.`,
          mine ? "Wait for the message with the outcome." : "Do not ask for it again. No message about it comes to you: look at what is there once it is done.",
        );
      }
      // Lời từ chối là lời mới nhất của người về việc này với phiên đã nghe nó: chỉ lời người nói với phiên đó sau đấy mới mở lại
      // được. Một Chief kế nhiệm chưa bị từ chối điều gì, và bản ghi lời của nó không so được với bản của Chief trước.
      if (last?.state === "denied" && mine && !intents.spokeAfter(intent, intents.heard(last.intentId === null ? null : ledger.getIntent(last.intentId)))) {
        throw refuse(
          `The user refused exactly this ${ago} (item ${last.id}), and has told you nothing since.`,
          "Ask for it again only after the user tells you something new about it, and do not reach the same end another way.",
        );
      }
      const open = store.openApprovalsBy(caller.id);
      if (open.length >= limits.approvalMaxOpen) {
        throw refuse(
          `${plural(open.length, "thing", "things")} you asked for ${open.length === 1 ? "is" : "are"} waiting for the user's approval (${open.map((entry) => `item ${entry.id}`).join(", ")}), and the limit is ${limits.approvalMaxOpen}.`,
          "Wait until the user has decided one of them. Until then, carry on with what does not depend on them.",
        );
      }
    };
    admit();
    const built = await build(this.closing.signal);
    // Xét lại sau lần chờ: hai lời xin cùng lúc không cùng lọt qua.
    admit();
    const approval = this.deps.approvals.put({
      kind: spec.kind,
      project: built.project,
      subject: spec.subject,
      askedBy: caller.id,
      body: built.body,
      confirm: null,
      intentId: intent.id,
      payload: built.payload,
      expiresAt: clock.now() + limits.approvalExpireHours * HOUR,
    });
    return `Asked: item ${approval.id} waits for the user, who decides with "tropero approve ${approval.id}" or "tropero deny ${approval.id} <why>"; tell them so if they are reading this session. The outcome reaches you as a message, also when ${limits.approvalExpireHours}h pass without a decision. Do not ask again and do not reach the same end another way. Carry on with what does not depend on it, or end your turn.`;
  }

  private item(approval: ApprovalRow): InboxItem {
    const unasked = this.unasked(approval);
    const by = unasked?.by ?? this.handleOf(approval.askedBy);
    const now = this.deps.clock.now();
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      subject: approval.kind,
      session: by,
      tree: by,
      owner: null,
      title: "",
      what: `${by} asks for your approval: ${this.whatOf(approval)}`,
      text: approval.body,
      done: `Nothing was done, and nothing is until you approve.${approval.expiresAt === null ? "" : ` Without a decision the request lapses in ${describeAge(approval.expiresAt - now)}, and ${unasked?.onLapse ?? `${by} is told`}.`}`,
      // Mục không phiên nào xin thì không ai nhận lý do từ chối.
      next: [`tropero approve ${approval.id}`, unasked ? `tropero deny ${approval.id}` : `tropero deny ${approval.id} "<why>"`],
      since: approval.createdAt,
      waitingMs: now - approval.createdAt,
      needsYou: true,
      act: { kind: "decide", id: approval.id, confirm: approval.confirm },
    };
  }

  /** Các việc một ghế đã xin mà người chưa quyết, cho bản bàn giao của nó. */
  openOf(seatId: SessionId): { id: number; what: string; ageMs: number }[] {
    const now = this.deps.clock.now();
    return this.deps.ledger.work
      .openApprovalsBy(seatId)
      .filter((approval) => this.kinds.has(approval.kind))
      .map((approval) => ({ id: approval.id, what: this.whatOf(approval), ageMs: now - approval.createdAt }));
  }

  /** Gửi kết cục cho phiên đã xin. Gọi trong giao dịch ghi kết cục đó. */
  private tell(approval: ApprovalRow, outcome: RequestOutcome): SessionRow | null {
    const seat = this.asker(approval);
    if (!seat) return null;
    const body = requestOutcomeMessage({ id: approval.id, what: this.whatOf(approval), hours: this.deps.limits.approvalExpireHours, ...outcome });
    this.deps.ledger.enqueueMessage({ recipientId: seat.id, kind: REQUEST_OUTCOME_KIND, body, behavior: "queue", refId: null });
    return seat;
  }

  private alreadyDecided(id: number): TroperoError {
    return new TroperoError({ category: "invalid_request", operation: "orchestrator.decide", message: `Item ${id} was decided a moment ago.`, nextAction: 'Run "tropero inbox" to see what is still waiting.' });
  }

  private async decide(approval: ApprovalRow, input: DecideInput): Promise<Decision> {
    const { ledger, intents } = this.deps;
    const store = ledger.work;
    const what = this.whatOf(approval);
    const askedBy = this.unasked(approval) ? null : this.handleOf(approval.askedBy);
    const decision = { kind: "request" as const, request: approval.kind, id: approval.id, what, askedBy };
    if (!input.approve) {
      const reason = input.note?.trim() || null;
      const seat = this.asker(approval);
      // Lời người đã nói trong phiên đứng trước lời từ chối trong bản ghi.
      if (seat) await intents.capture(seat, null, null, { always: true }).catch(() => null);
      const told = ledger.transaction(() => {
        if (!store.decideApproval(approval.id, "denied", "user", reason)) throw this.alreadyDecided(approval.id);
        if (!seat) return null;
        // Lý do là lời của người với phiên đó: nó vào bản ghi lời, và đi cùng mọi việc phiên đó giao về sau.
        if (reason) intents.append(seat.id, { text: reason, via: `a refusal of what ${seat.handle ?? seat.id} asked to do` });
        store.rebaseApproval(approval.id, ledger.latestIntent(seat.id)?.id ?? null);
        return this.tell(approval, { outcome: "denied", detail: reason });
      });
      if (told) this.deps.touch(told.id);
      this.deps.callHuman();
      return { ...decision, approved: false, state: "denied", outcome: null };
    }
    if (!store.decideApproval(approval.id, "approved", "user")) throw this.alreadyDecided(approval.id);
    this.deps.callHuman();
    const run = this.carryOut(store.getApproval(approval.id) as ApprovalRow);
    // Lệnh duyệt chờ kết cục một lúc rồi trả về. Tiến trình đang tắt thì nó trả về ngay: một đồng hồ còn chờ sẽ giữ tiến trình sống.
    let wake!: () => void;
    const waited = new Promise<"waiting">((resolve) => (wake = () => resolve("waiting")));
    const timer = setTimeout(wake, this.deps.approveWaitMs);
    this.closing.signal.addEventListener("abort", wake, { once: true });
    const performed = await Promise.race([run, waited]);
    clearTimeout(timer);
    this.closing.signal.removeEventListener("abort", wake);
    if (performed === "waiting" || performed === null) return { ...decision, approved: true, state: "running", outcome: null };
    return { ...decision, approved: true, state: performed.ok ? "done" : "failed", outcome: performed.outcome };
  }

  /** Làm việc đã được duyệt, ghi kết cục và báo phiên đã xin. `null`: tiến trình đang tắt, lần khởi động sau làm nốt. */
  private carryOut(approval: ApprovalRow): Promise<Performed | null> {
    const kind = this.kinds.get(approval.kind) as RequestKind<unknown>;
    const run = (async () => {
      let performed: Performed;
      try {
        performed = await kind.perform(approval, approval.payload, this.closing.signal);
      } catch (error) {
        if (this.closing.signal.aborted) return null;
        this.deps.onError(error);
        const why = error instanceof Error ? error.message : String(error);
        performed = { ok: false, outcome: `The error: ${why}`, report: why };
      }
      if (!performed.ok && this.closing.signal.aborted) return null;
      const told = this.deps.ledger.transaction(() => {
        if (!this.deps.ledger.work.finishApproval(approval.id, performed.outcome)) return null;
        return this.tell(approval, { outcome: performed.ok ? "done" : "failed", detail: performed.report });
      });
      if (told) this.deps.touch(told.id);
      return performed;
    })().finally(() => this.running.delete(approval.id));
    this.running.set(approval.id, run);
    return run;
  }

  /** Lúc khởi động: việc người đã duyệt mà tiến trình trước chưa làm xong được làm nốt. */
  recover(): void {
    for (const approval of this.deps.ledger.work.unfinishedApprovals()) {
      if (this.kinds.has(approval.kind) && !this.running.has(approval.id)) void this.carryOut(approval);
    }
  }

  /** Mục quá hạn mà người chưa quyết: không gì được làm, và phiên đã xin được báo. */
  sweep(): void {
    const { ledger } = this.deps;
    const told = ledger.transaction(() => ledger.work.expireApprovals().flatMap((approval) => (this.kinds.has(approval.kind) ? (this.tell(approval, { outcome: "expired" }) ?? []) : [])));
    for (const seat of told) this.deps.touch(seat.id);
    if (told.length > 0) this.deps.callHuman();
  }

  /** Ghế bị đóng: việc nó xin mà người chưa quyết không còn ai chờ. Gọi trong giao dịch đóng ghế. */
  drop(seatId: SessionId): void {
    const store = this.deps.ledger.work;
    for (const approval of store.openApprovalsBy(seatId)) {
      if (this.kinds.has(approval.kind)) store.decideApproval(approval.id, "canceled", "tropero", "the session that asked was closed");
    }
  }

  get busy(): boolean {
    return this.running.size > 0;
  }

  get counts(): Record<string, number> {
    return { requestsRunning: this.running.size };
  }

  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running.values()]);
  }

  stop(): void {
    this.closing.abort();
  }
}

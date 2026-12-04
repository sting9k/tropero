import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import type { ApprovalRow, Ledger, SessionRow } from "@tropero/ledger";
import type { Approvals, DecideInput } from "./approvals.ts";
import type { Intents } from "./intent.ts";
import { describeAge, plural, requestOutcomeMessage, type RequestOutcome } from "./messages.ts";
import type { Decision, InboxItem, OrchestratorLimits } from "./types.ts";

export const REQUEST_OUTCOME_KIND = "request_outcome";
const HOUR = 60 * 60_000;

export interface Performed {
  ok: boolean;
  outcome: string;
  report: string;
}

/**
 * A kind of work a session asks the user to approve (D103). The work sits in the item (`payload`), so the user approves exactly
 * what will be done, and it can be finished after a crash.
 */
export interface RequestKind<P> {
  /** A gerund phrase, e.g. `creating a new Git repository at /work/shop`. */
  what(payload: P): string;
  /**
   * For items tropero puts itself, with no session asking (an outside event, D115): who the item is from, e.g. `The trigger
   * "issues"`, and what happens when it lapses, e.g. `the event is dropped`.
   */
  unasked?(payload: P): { by: string; onLapse: string };
  /**
   * May be called again after a crash: check what is already done (`approval.progress`). A failure that can be named returns `ok:
   * false`. `signal` fires on shutdown.
   */
  perform(approval: ApprovalRow, payload: P, signal: AbortSignal): Promise<Performed>;
}

/**
 * Work a session asks the user to approve: the request rests on the user's words, expires, is not repeated after a refusal, and
 * every outcome is sent back to the asking session. Items sit in the shared queue (`Approvals`); only the user's commands decide.
 */
export class Requests {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    approvals: Approvals;
    intents: Intents;
    requireStanding(caller: SessionRow, operation: string): void;
    approveWaitMs: number;
    callHuman(): void;
    touch(id: SessionId): void;
    onError(error: unknown): void;
  };
  private readonly kinds = new Map<string, RequestKind<unknown>>();
  private readonly running = new Map<number, Promise<Performed | null>>();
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

  private unasked(approval: ApprovalRow): { by: string; onLapse: string } | null {
    return approval.askedBy === null ? (this.kinds.get(approval.kind)?.unasked?.(approval.payload) ?? null) : null;
  }

  private whatOf(approval: ApprovalRow): string {
    return this.kinds.get(approval.kind)?.what(approval.payload) ?? approval.kind;
  }

  private asker(approval: ApprovalRow): SessionRow | null {
    const seat = approval.askedBy ? this.deps.ledger.getSession(approval.askedBy) : null;
    return seat && seat.closedAt === null ? seat : null;
  }

  /**
   * `subject` is the canonical form of every parameter, so an identical request is the same item. `build` builds the item's content
   * and runs only when the request is accepted: what it asks (a server, say) is never asked for a refused request. It gets a signal
   * that fires on shutdown, so a half-run command stops and cleans up. Returns the tool's reply.
   */
  async ask<P>(caller: SessionRow, spec: { kind: string; tool: string; subject: string }, build: (signal: AbortSignal) => Promise<{ project: string | null; body: string; payload: P }>): Promise<string> {
    const { ledger, clock, limits, intents } = this.deps;
    const store = ledger.work;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation: `tool.${spec.tool}`, message, nextAction });
    // A model's request must rest on the user's words (D103, as D70).
    const intent = await intents.capture(caller, null, null, { always: true });
    if (!intent) throw refuse("The user has not asked you for anything yet. Approval is asked only for something the user's request needs.", "Wait until the user tells you what they want.");
    const admit = () => {
      // The asking session was closed or stopped during a wait: its item would wait for the user with nobody to receive the outcome.
      this.deps.requireStanding(caller, `tool.${spec.tool}`);
      const last = store.latestApprovalFor(spec.kind, spec.subject);
      const ago = last ? `${describeAge(clock.now() - (last.decidedAt ?? last.createdAt))} ago` : "";
      // An open item is always this session's own: a closed session's items are withdrawn with it (`drop`).
      if (last?.state === "open") {
        throw refuse(`You asked for exactly this ${ago} (item ${last.id}), and it is still waiting for the user.`, "Do not ask again: tropero keeps reminding the user, and tells you the outcome in a message.");
      }
      // Approved work runs to the end even if its session closed: a successor Chief does not ask again meanwhile.
      const mine = last?.askedBy === caller.id;
      if (last?.state === "approved" && last.finishedAt === null) {
        throw refuse(
          `The user approved exactly this ${ago} (item ${last.id}${mine ? "" : `, which ${this.handleOf(last.askedBy)} asked for`}), and tropero is doing it now.`,
          mine ? "Wait for the message with the outcome." : "Do not ask for it again. No message about it comes to you: look at what is there once it is done.",
        );
      }
      // A refusal is the user's latest word on this work to the session that heard it: only words the user says to that session
      // afterwards reopen it. A successor Chief was refused nothing, and its record of the user's words cannot be compared with its
      // predecessor's.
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
    // Check again after the wait: two requests at once cannot both get through.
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
      // An item no session asked for: nobody receives a refusal reason.
      next: [`tropero approve ${approval.id}`, unasked ? `tropero deny ${approval.id}` : `tropero deny ${approval.id} "<why>"`],
      since: approval.createdAt,
      waitingMs: now - approval.createdAt,
      needsYou: true,
      act: { kind: "decide", id: approval.id, confirm: approval.confirm },
    };
  }

  openOf(seatId: SessionId): { id: number; what: string; ageMs: number }[] {
    const now = this.deps.clock.now();
    return this.deps.ledger.work
      .openApprovalsBy(seatId)
      .filter((approval) => this.kinds.has(approval.kind))
      .map((approval) => ({ id: approval.id, what: this.whatOf(approval), ageMs: now - approval.createdAt }));
  }

  /** Called in the transaction that records the outcome. */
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
      // Words the user said in the session come before the refusal in the record.
      if (seat) await intents.capture(seat, null, null, { always: true }).catch(() => null);
      const told = ledger.transaction(() => {
        if (!store.decideApproval(approval.id, "denied", "user", reason)) throw this.alreadyDecided(approval.id);
        if (!seat) return null;
        // The reason is the user's words to that session: it goes into the record and travels with every task the session assigns later.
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
    // The approve command waits a while for the outcome, then returns. On shutdown it returns at once: a pending timer would keep the
    // process alive.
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

  recover(): void {
    for (const approval of this.deps.ledger.work.unfinishedApprovals()) {
      if (this.kinds.has(approval.kind) && !this.running.has(approval.id)) void this.carryOut(approval);
    }
  }

  sweep(): void {
    const { ledger } = this.deps;
    const told = ledger.transaction(() => ledger.work.expireApprovals().flatMap((approval) => (this.kinds.has(approval.kind) ? (this.tell(approval, { outcome: "expired" }) ?? []) : [])));
    for (const seat of told) this.deps.touch(seat.id);
    if (told.length > 0) this.deps.callHuman();
  }

  /** Called in the transaction that closes the seat. */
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

import { TroperoError, type SessionId } from "@tropero/core";
import type { ApprovalRow, Ledger } from "@tropero/ledger";
import type { Decision, InboxItem } from "./types.ts";

export interface DecideInput {
  id: number;
  approve: boolean;
  confirm?: string | null;
  yes?: boolean;
  note?: string | null;
}

export interface ApprovalHandler {
  item(approval: ApprovalRow): InboxItem;
  /** The handler writes the item's state itself and re-checks everything right before acting (D95). */
  decide(approval: ApprovalRow, input: DecideInput): Promise<Decision>;
}

/**
 * The approval queue (D73, D103): one place to put items and one place to decide, for every kind. Only the user's commands reach
 * `decide`: no session tool calls it.
 */
export class Approvals {
  private readonly handlers = new Map<string, ApprovalHandler>();
  private readonly deps: { ledger: Ledger; callHuman(): void; lapse(): void };

  constructor(deps: Approvals["deps"]) {
    this.deps = deps;
  }

  register(kind: string, handler: ApprovalHandler): void {
    this.handlers.set(kind, handler);
  }

  /**
   * An item is about exactly one content and never changes once written (D95). When the content changes, the old item is withdrawn
   * and a new one with a new number is put, so an approve typed against the old content hits nothing. `alongside` is written in the
   * same transaction as the item.
   */
  put(
    input: { kind: string; project: string | null; subject: string; askedBy: SessionId | null; body: string; confirm: string | null; intentId?: number | null; payload?: unknown; expiresAt?: number | null },
    alongside: () => void = () => {},
  ): ApprovalRow {
    const store = this.deps.ledger.work;
    const approval = this.deps.ledger.transaction(() => {
      alongside();
      const waiting = store.openApprovalFor(input.kind, input.subject);
      if (waiting && waiting.body !== input.body) store.decideApproval(waiting.id, "canceled", "tropero", "what was asked has changed");
      return store.askApproval(input);
    });
    this.deps.callHuman();
    return approval;
  }

  items(): InboxItem[] {
    return this.deps.ledger.work.openApprovals().flatMap((approval) => this.handlers.get(approval.kind)?.item(approval) ?? []);
  }

  async decide(input: DecideInput): Promise<Decision> {
    const operation = "orchestrator.decide";
    // Expire due items here too, not only in the sweep: the sweep may not have run yet (just started, host disconnected).
    this.deps.lapse();
    const found = this.deps.ledger.work.getApproval(input.id);
    if (!found) {
      throw new TroperoError({ category: "target_not_found", operation, message: `Nothing numbered ${input.id} is waiting for your approval.`, nextAction: 'Run "tropero inbox" to see what is waiting.' });
    }
    if (found.state !== "open") {
      // Approved work may still be running after approve returns: asking for the item's number again is how the user sees the outcome.
      const outcome = found.state !== "approved" || found.payload === null ? "" : found.finishedAt === null ? ", and tropero is still doing it" : `: ${found.outcome}`;
      throw new TroperoError({ category: "invalid_request", operation, message: `Item ${input.id} was already ${found.state}${outcome}${outcome.endsWith(".") ? "" : "."}`, nextAction: 'Run "tropero inbox" to see what is still waiting.' });
    }
    const handler = this.handlers.get(found.kind);
    if (!handler) throw new TroperoError({ category: "internal_failure", operation, message: `Item ${input.id} is of a kind this version of tropero cannot decide: ${found.kind}.` });
    return handler.decide(found, input);
  }
}

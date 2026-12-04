import type { Clock, MessageId, SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import { isSeat, type Ledger, type RenewReason, type SeatRole, type SessionRow } from "@tropero/ledger";
import type { Outbox } from "@tropero/runtime";
import { formatTokens, isRunning } from "./format.ts";
import { SYSTEM_PREFIX, redeliveryMessage } from "./messages.ts";
import type { InboxItem, OrchestratorLimits } from "./types.ts";

/** A message redelivered to a root session (D40); `refId` is the original's id. This kind is never redelivered. */
export const REDELIVERY_KIND = "redelivery";
const MESSAGE_MARKS = /<tropero-message id="([^"]+)"\/>/g;

export interface RootHealthDeps {
  host: HostAdapter;
  ledger: Ledger;
  outbox: Outbox;
  limits: OrchestratorLimits;
  clock: Clock;
  transcriptLimit: number;
  callHuman(): void;
}

/**
 * Root session health (D40, D50, D51): when the host cuts a turn, the message being read is redelivered once; when the session is
 * gone from the host, turns keep failing, or the context is too large, the user is advised to renew it. tropero never replaces a
 * Lead's session itself.
 */
export class RootHealth {
  private readonly deps: RootHealthDeps;
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly outbox: Outbox;
  private readonly limits: OrchestratorLimits;
  private readonly clock: Clock;
  private readonly transcriptLimit: number;
  /** Lost on restart; then `mend` reads the last turn from the transcript. */
  private readonly cutTurns = new Map<SessionId, string>();
  private mending: SessionId | null = null;
  redeliveries = 0;

  constructor(deps: RootHealthDeps) {
    this.deps = deps;
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.outbox = deps.outbox;
    this.limits = deps.limits;
    this.clock = deps.clock;
    this.transcriptLimit = deps.transcriptLimit;
  }

  noteCut(id: SessionId, turnId: string): void {
    this.cutTurns.set(id, turnId);
  }

  forget(id: SessionId): void {
    this.cutTurns.delete(id);
  }

  prune(): void {
    for (const id of this.cutTurns.keys()) if (this.ledger.getSession(id)?.closedAt !== null) this.cutTurns.delete(id);
  }

  get cutTurnCount(): number {
    return this.cutTurns.size;
  }

  /**
   * A message sent now would open a new turn, and the cut turn could no longer be found to redeliver what the seat was reading: the
   * outbox holds messages until `mend` is done.
   */
  awaitsMending(recipient: SessionRow): boolean {
    const cut = isSeat(recipient.role) && (recipient.attention === "turn_lost" || recipient.attention === "turn_failed");
    return cut && this.mending !== recipient.id;
  }

  /**
   * Renewing for a large context is derived state (D50): set while the root's context is at or above `retireContextTokens`, gone
   * when it drops below or the session is renewed. Heavier reasons (`failing`, `gone`) are set by `mend` and are not overwritten by
   * this one.
   */
  adviseRenew(root: SessionRow, contextTokens: number): void {
    if (root.renewReason !== null && root.renewReason !== "large") return;
    const large = contextTokens >= this.limits.retireContextTokens;
    if (large !== (root.renewReason === "large")) this.advise(root.id, large ? "large" : null);
  }

  /** The user is told only when a new reason appears. */
  advise(id: SessionId, reason: RenewReason | null): void {
    if (this.ledger.adviseRenew(id, reason)) this.deps.callHuman();
  }

  /**
   * Checks a flagged root session, or one reported gone from the host (D40, D51). For a cut turn, each tropero message that went
   * into it is queued again, once in the message's life. The opening tropero wrote for the seat (the Chief's opening, the brief, the
   * handover) counts as a message: if the turn that read it was cut, the seat was never told anything. If the cut turn was reading a
   * redelivery, or the host session is gone, the user is advised to renew. The flag is always cleared here; the advice's reason is
   * what stays.
   */
  async mend(id: SessionId): Promise<void> {
    const root = this.ledger.getSession(id);
    if (!root || root.closedAt !== null) return;
    const live = await this.host.getSession(root.hostSessionId);
    if (!live) {
      this.ledger.clearAttention(root.id);
      this.cutTurns.delete(root.id);
      return this.advise(root.id, "gone");
    }
    if (root.renewReason === "gone") this.ledger.adviseRenew(root.id, null);
    const known = this.cutTurns.get(root.id);
    this.cutTurns.delete(root.id);
    if (root.attention === null) return;
    if (root.attention !== "turn_failed" && root.attention !== "turn_lost") {
      // The turn ended while tropero was not listening, or the session is back on the host: nothing to redeliver.
      return this.ledger.clearAttention(root.id);
    }

    // Find the cut turn before the outbox sends anything more: a redelivery opens a new turn, and the last turn would no longer be the
    // cut one.
    const transcript = await this.host.readTranscript(root.hostSessionId, { limit: this.transcriptLimit });
    let cut = known ? transcript.filter((entry) => entry.turnId === known) : [];
    // The cut turn could not be pinned down: it is the last turn, unless the session is running a newer one.
    if (cut.length === 0 && !isRunning(live.status)) cut = await this.host.readLastTurn(root.hostSessionId);
    // The opening does not go through the outbox, so it carries no message mark: it is the first entry of the transcript, written by
    // tropero.
    const first = transcript.length < this.transcriptLimit ? transcript[0] : undefined;
    const unmarked = first?.role === "user" && first.text.startsWith(SYSTEM_PREFIX) && first.text.search(MESSAGE_MARKS) < 0;
    const opening = first && unmarked && cut.some((entry) => entry.role === "user" && entry.text === first.text) ? first.text : null;
    // Then the outbox: a message that went into no turn is sent again by the outbox itself, with the same id. Only messages it counts
    // as delivered belong to this step.
    this.mending = root.id;
    await this.outbox.flush(root.id).finally(() => (this.mending = null));
    const ids = new Set(cut.filter((entry) => entry.role === "user").flatMap((entry) => [...entry.text.matchAll(MESSAGE_MARKS)].map((match) => match[1] as MessageId)));
    const read = [...ids].flatMap((messageId) => this.ledger.getMessage(messageId) ?? []).filter((message) => message.recipientId === root.id && message.state === "confirmed");
    this.ledger.transaction(() => {
      for (const message of read) {
        // A redelivery, a message whose body was pruned, or one already redelivered once: do not send again.
        if (message.kind === REDELIVERY_KIND || message.body === "" || this.ledger.messagesByRef(message.id).some((other) => other.kind === REDELIVERY_KIND)) continue;
        this.ledger.enqueueMessage({ recipientId: root.id, kind: REDELIVERY_KIND, body: redeliveryMessage({ role: root.role as SeatRole, error: root.attentionNote, body: message.body }), behavior: "queue", refId: message.id });
        this.redeliveries++;
      }
      // The flag is cleared in this same transaction, so a cut turn is handled once: the opening is never queued twice.
      if (opening !== null) {
        this.ledger.enqueueMessage({ recipientId: root.id, kind: REDELIVERY_KIND, body: redeliveryMessage({ role: root.role as SeatRole, error: root.attentionNote, body: opening }), behavior: "queue" });
        this.redeliveries++;
      }
      this.ledger.clearAttention(root.id);
    });
    if (read.some((message) => message.kind === REDELIVERY_KIND)) this.advise(root.id, "failing");
  }

  item(root: SessionRow): InboxItem {
    const handle = root.handle ?? root.id;
    const since = root.renewAdvisedAt ?? this.clock.now();
    const why = root.renewReason ?? "large";
    // What stays when the seat cannot get messages: a Lead has agents at work; a supervising seat only has the mail sent to it.
    const kept = root.role === "lead" ? `The agents of ${handle} keep working and their results are kept` : `What is addressed to ${handle} is kept`;
    const keptReports = root.role === "lead" ? `The agents of ${handle} keep working and what they report is kept` : `What is addressed to ${handle} is kept`;
    // A message held because of the cap (D67). If there is none, the seat is held because the host refused a message to it for good.
    const stalled = this.ledger.unconfirmedMessages(root.id).some((message) => message.attempts - message.attemptsBase >= this.limits.deliveryMaxAttempts);
    const words = {
      large: {
        what: `The session of ${handle} has grown very large`,
        text: `${handle} holds ${formatTokens(this.limits.retireContextTokens)} tokens of context or more. A session this large tends to lose track of what it was told early on, and every turn of it costs more.`,
        done: `Nothing, and ${handle} was not told: tropero never replaces a session on its own. ${root.role === "lead" ? `${handle} and its agents keep` : `${handle} keeps`} working.`,
      },
      failing: {
        what: `The turns of ${handle} keep failing on the agent host`,
        text: `The agent host cut short a turn in which ${handle} was reading a message from tropero, and then the turn in which it read that message again. ${handle} may not have acted on it.`,
        done: `Delivered the message a second time, and will not deliver it a third. ${kept}. This item goes away once ${handle} completes a turn.`,
      },
      gone: {
        what: `The session of ${handle} is gone from the agent host`,
        text: `tropero can no longer find the session of ${handle} on the agent host, so nothing can be delivered to it.`,
        done: `tropero can deliver nothing to it. ${kept}; a fresh session starts from ${root.role === "lead" ? "them" : "it"}.`,
      },
      undeliverable: {
        what: `${handle} is not taking tropero's updates`,
        text: stalled
          ? `tropero sent ${handle} the same update ${this.limits.deliveryMaxAttempts} times, and no turn of ${handle} ever read it. Its session is still on the agent host, but does not take what tropero queues for it.`
          : `The agent host refused an update tropero sent to ${handle}. Its session is still on the agent host.`,
        done: `Stopped sending to it. ${keptReports}. If you talk to ${handle} in the Paseo app and it completes a turn, this item goes away and what was kept is delivered then; otherwise give it a fresh session.`,
      },
    }[why];
    return {
      kind: "renew",
      key: `renew:${root.id}:${why}`,
      subject: why,
      session: handle,
      tree: handle,
      owner: null,
      title: "",
      ...words,
      next: [`tropero renew ${handle}`],
      since,
      waitingMs: this.clock.now() - since,
      needsYou: true,
      act: null,
    };
  }

  ailing(full: boolean, targets: ReadonlySet<SessionId>): SessionId[] {
    const flagged = this.ledger.sessionsNeedingAttention().filter((row) => isSeat(row.role) && (full || targets.has(row.id)));
    const gone = full ? this.ledger.renewAdvised().filter((row) => row.renewReason === "gone") : [];
    return [...new Set([...flagged, ...gone].map((row) => row.id))];
  }
}

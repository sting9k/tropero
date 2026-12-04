import { isTroperoError, messageMarker, systemClock, wrapMessage, type Clock, type MessageId, type SessionId } from "@tropero/core";
import { neverSent, wasProcessed, type HostAdapter, type HostSession, type TranscriptEntry } from "@tropero/host";
import type { Ledger, NewMessage, OutboxRow, SessionRow } from "@tropero/ledger";

export interface OutboxDeps {
  host: HostAdapter;
  ledger: Ledger;
  clock?: Clock;
  deliverTimeoutMs?: number;
  transcriptLimit?: number;
  deepTranscriptLimit?: number;
  resendGraceMs?: number;
  confirmGraceMs?: number;
}

export interface FlushReport {
  confirmed: MessageId[];
  resent: MessageId[];
  failed: Array<{ id: MessageId; reason: string }>;
  deferred: Array<{ id: MessageId; reason: string }>;
  stalled: MessageId[];
}

type RecipientView = { session: HostSession | null; transcript: TranscriptEntry[] };

/**
 * The outbox: the ledger is the record, the host's queue is only the channel (D6).
 *
 * 1. A receipt is a user entry that holds the message's marker **and has entered a turn**: it has a `turnId`, or agent output
 *    follows it (after a host restart every old `turnId` is gone). An entry with `turnId: null` at the end of the transcript is not yet a receipt.
 * 2. Each send uses a new id on the host side: `msg_1.1`, `msg_1.2`… After a restart the host ignores an old id.
 * 3. A message is sent again only when the recipient runs no turn and the grace time is over.
 *    The grace doubles after each send, up to 10 minutes, so a broken recipient is not flooded.
 * 4. Sends are capped (D62): after `maxDeliveries` sends without a receipt tropero stops sending.
 *    A send that never left the process (no connection), a wait after a turn, and a held message do not count.
 *    For an agent the message fails. For a seat it stays (D67): a seat that reads late is still recognised by that message's marker,
 *    and the count starts again from `attemptsBase` when the seat finishes a turn or moves to a new host session.
 */
const MAX_RESEND_GRACE_MS = 10 * 60_000;

export class Outbox {
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly clock: Clock;
  private readonly deliverTimeoutMs: number;
  private readonly transcriptLimit: number;
  private readonly deepTranscriptLimit: number;
  private readonly resendGraceMs: number;
  private readonly confirmGraceMs: number;
  private heldWhy: (recipient: SessionRow, message: OutboxRow) => string | null = () => null;
  private maxDeliveries = 5;

  constructor(deps: OutboxDeps) {
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.clock = deps.clock ?? systemClock;
    this.deliverTimeoutMs = deps.deliverTimeoutMs ?? 10_000;
    this.transcriptLimit = deps.transcriptLimit ?? 200;
    this.deepTranscriptLimit = deps.deepTranscriptLimit ?? 2_000;
    this.resendGraceMs = deps.resendGraceMs ?? 15_000;
    this.confirmGraceMs = deps.confirmGraceMs ?? 120_000;
  }

  /**
   * Sets the hold rule: while `why` returns a reason (for example `"recipient is moving to a new host session"`), that message of that
   * recipient stays untouched: not sent, not confirmed, not failed, until `why` returns `null`. The rule lives here because the outbox
   * resends before the orchestrator has looked at the session (D55).
   */
  holdWhile(why: (recipient: SessionRow, message: OutboxRow) => string | null): void {
    this.heldWhy = why;
  }

  capDeliveries(max: number): void {
    this.maxDeliveries = max;
  }

  /** A send error is not thrown; the message waits for `flush`. */
  async send(input: NewMessage): Promise<MessageId> {
    const row = this.ledger.enqueueMessage(input);
    await this.attempt(row);
    return row.id;
  }

  /**
   * First send of a message already written to the ledger. A message sent before is skipped; sending again belongs to `flush`.
   * `"failed"`: the host refused this message for good, and it has been marked failed.
   */
  async deliverPending(id: MessageId): Promise<"sent" | "deferred" | "failed" | null> {
    const row = this.ledger.getMessage(id);
    return row && row.state === "pending" && row.attempts === 0 ? this.attempt(row) : null;
  }

  /** Only `queue` messages are sent again by themselves. */
  async flush(recipientId?: SessionId): Promise<FlushReport> {
    const report: FlushReport = { confirmed: [], resent: [], failed: [], deferred: [], stalled: [] };
    const views = new Map<SessionId, RecipientView | Error>();

    for (const message of this.ledger.unconfirmedMessages(recipientId)) {
      const session = this.ledger.getSession(message.recipientId);
      if (!session || session.closedAt !== null) {
        this.fail(message, "recipient is closed", report);
        continue;
      }
      const held = this.heldWhy(session, message);
      if (held !== null) {
        report.deferred.push({ id: message.id, reason: held });
        continue;
      }
      if (!this.host.isConnected()) {
        report.deferred.push({ id: message.id, reason: "host is disconnected" });
        continue;
      }
      if (!views.has(session.id)) {
        views.set(
          session.id,
          await (async (): Promise<RecipientView> => {
            const live = await this.host.getSession(session.hostSessionId);
            if (!live) return { session: null, transcript: [] };
            return { session: live, transcript: await this.host.readTranscript(session.hostSessionId, { limit: this.transcriptLimit }) };
          })().catch((error: unknown) => error as Error),
        );
      }
      const view = views.get(session.id) as RecipientView | Error;
      if (view instanceof Error) {
        if (isTroperoError(view) && view.category === "target_not_found") this.gone(message, session, report);
        else report.deferred.push({ id: message.id, reason: view.message });
        continue;
      }
      if (!view.session) {
        this.gone(message, session, report);
        continue;
      }

      const marker = messageMarker(message.id);
      if (view.transcript.some((entry, index) => entry.text.includes(marker) && wasProcessed(view.transcript, index))) {
        this.ledger.confirmDelivery(message.id, "transcript");
        report.confirmed.push(message.id);
        continue;
      }

      // Sends that count towards the cap and the grace: those since the recipient came back to life or moved to a new host session.
      const tries = message.attempts - message.attemptsBase;
      if (message.attempts > 0) {
        if (message.behavior !== "queue") {
          // Not sent again: a repeated interrupt would cancel the new turn too. But the host needs a moment to write the message to the transcript.
          // A send that failed after it left the process (it timed out) gets the same moment: the host may have taken it.
          if (this.clock.now() - (message.lastAttemptAt ?? 0) < this.confirmGraceMs) {
            report.deferred.push({ id: message.id, reason: `${message.behavior} sent; waiting for it to show up in the transcript` });
            continue;
          }
          this.fail(message, `${message.behavior} could not be confirmed; not resending`, report);
          continue;
        }
        const sent = message.state === "sent";
        if (sent && (view.session.status === "running" || view.session.status === "initializing")) {
          report.deferred.push({ id: message.id, reason: "waiting behind the recipient's current turn" });
          continue;
        }
        // A send that failed after leaving the process also waits out the grace: the message may have arrived, and a failing host is not flooded.
        const grace = Math.min(this.resendGraceMs * 2 ** Math.max(0, tries - 1), MAX_RESEND_GRACE_MS);
        if (tries > 0 && this.clock.now() - (message.lastAttemptAt ?? 0) < grace) {
          report.deferred.push({ id: message.id, reason: sent ? "sent recently; still within the resend grace period" : `the last delivery failed (${message.lastError ?? "unknown error"}); waiting before the next one` });
          continue;
        }
        if (sent) {
          // About to send again. The recipient may have run a very long turn while tropero was down, pushing the marker out of the usual window:
          // read deeper once, so a message already handled is not delivered twice.
          if (view.transcript.length >= this.transcriptLimit) {
            try {
              const deep = await this.host.readTranscript(session.hostSessionId, { limit: this.deepTranscriptLimit });
              if (deep.some((entry, index) => entry.text.includes(marker) && wasProcessed(deep, index))) {
                this.ledger.confirmDelivery(message.id, "transcript");
                report.confirmed.push(message.id);
                continue;
              }
            } catch (error) {
              report.deferred.push({ id: message.id, reason: error instanceof Error ? error.message : String(error) });
              continue;
            }
          }
        }
      }

      if (tries >= this.maxDeliveries) {
        if (session.role === "agent") this.fail(message, `no receipt after ${tries} deliveries`, report);
        else report.stalled.push(message.id);
        continue;
      }
      const outcome = await this.attempt(message);
      const reason = () => this.ledger.getMessage(message.id)?.lastError ?? "unknown error";
      if (outcome === "failed") report.failed.push({ id: message.id, reason: reason() });
      else if (outcome === "deferred") report.deferred.push({ id: message.id, reason: reason() });
      else report.resent.push(message.id);
    }
    return report;
  }

  private fail(message: OutboxRow, reason: string, report: FlushReport): void {
    this.ledger.failMessage(message.id, reason);
    report.failed.push({ id: message.id, reason });
  }

  /**
   * The recipient is gone from the host. For an agent the message fails: its task is about to be ended. For a root session it waits:
   * the user gives it a new session (D51), or the host finds the session again, and the message arrives then.
   */
  private gone(message: OutboxRow, session: SessionRow, report: FlushReport): void {
    const reason = "recipient is gone from the host";
    if (session.role === "agent") this.fail(message, reason, report);
    else report.deferred.push({ id: message.id, reason });
  }

  private async attempt(message: OutboxRow): Promise<"sent" | "deferred" | "failed"> {
    const session = this.ledger.getSession(message.recipientId);
    if (!session || session.closedAt !== null) {
      this.ledger.failMessage(message.id, "recipient is closed");
      return "failed";
    }
    if (this.heldWhy(session, message) !== null) return "deferred";
    try {
      await this.host.deliver(
        session.hostSessionId,
        { messageId: `${message.id}.${message.attempts + 1}`, text: wrapMessage(message.id, message.body), behavior: message.behavior },
        { timeoutMs: this.deliverTimeoutMs },
      );
      this.ledger.recordAttempt(message.id);
      return "sent";
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (isTroperoError(error) && error.category === "target_not_found" && session.role !== "agent") {
        // A root session gone from the host: the message waits for a new host session, as in `flush`.
        this.ledger.noteDeliveryError(message.id, reason);
        return "deferred";
      }
      if (isTroperoError(error) && (error.category === "target_not_found" || error.category === "invalid_request")) {
        this.ledger.failMessage(message.id, reason);
        return "failed";
      }
      // It never left this process (no connection): it does not count as a send, so even `steer` and `interrupt`
      // are tried again after reconnecting, with no risk of a double delivery.
      if (neverSent(error)) {
        this.ledger.noteDeliveryError(message.id, reason);
        return "deferred";
      }
      this.ledger.recordAttempt(message.id, { error: reason });
      return "deferred";
    }
  }
}

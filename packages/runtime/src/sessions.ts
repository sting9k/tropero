import { TroperoError, isTroperoError, toTroperoError, type HostSessionId, type OperationId, type SessionId } from "@tropero/core";
import type { HostAdapter, HostSession, SessionSpec } from "@tropero/host";
import type { Ledger, LeadMode, SessionKind, SessionRole, SessionRow } from "@tropero/ledger";

/** The label on a host session by which it is found again when tropero dies while creating it. */
export const OPERATION_LABEL = "tropero.op";
export const CREATE_SESSION = "create_session";
export const RENEW_SESSION = "renew_session";

/**
 * Intents this very process is in the middle of. The reconciler skips them: a reconnect while a session is being created
 * is not a process that died midway, and the host session just created is not an orphan.
 */
const inFlight = new Set<OperationId>();
export const isInFlight = (id: OperationId): boolean => inFlight.has(id);

/**
 * Sessions being created on a host, and failed turns of host sessions the ledger does not know yet. A host can report a failed
 * first turn (no quota, no login) before the create call has even returned: the event arrives before the session row and is not
 * replayed. When the row is written it takes the flag of that failed turn, so `landed` must run inside the transaction that
 * writes the row. With no session being created the table is empty.
 */
interface Arrivals {
  pending: number;
  failed: Map<HostSessionId, string>;
}
const arrivals = new WeakMap<HostAdapter, Arrivals>();
function arriving(host: HostAdapter): { landed(ledger: Ledger, row: SessionId, hostSession: HostSessionId): void; done(): void } {
  const now = arrivals.get(host) ?? { pending: 0, failed: new Map<HostSessionId, string>() };
  arrivals.set(host, now);
  now.pending++;
  return {
    landed: (ledger, row, hostSession) => {
      const error = now.failed.get(hostSession);
      if (error === undefined) return;
      ledger.setTurnState(row, "idle");
      ledger.flagAttention(row, "turn_failed", error);
    },
    done: () => {
      if (--now.pending === 0) now.failed.clear();
    },
  };
}

export interface TrackedSessionMeta {
  role: SessionRole;
  kind?: SessionKind;
  definition?: string | null;
  ownerId?: SessionId;
  id?: SessionId;
  handle?: string | null;
  project?: string | null;
  mode?: LeadMode | null;
  definitionHash?: string | null;
  recovery?: "adopt" | "discard";
  onCommit?: (row: SessionRow, live: HostSession) => void;
}

/** The intent written before the host is touched; enough to rebuild the session's record. */
export interface CreateSessionIntent {
  host: string;
  provider: string;
  cwd: string;
  role: SessionRole;
  kind: SessionKind;
  definition: string | null;
  ownerId: SessionId | null;
  sessionId?: SessionId;
  handle?: string | null;
  project?: string | null;
  mode?: LeadMode | null;
  definitionHash?: string | null;
  recovery?: "adopt" | "discard";
}

/**
 * Three steps, in this order, so a crash at any point can be recovered: write the intent → create on the host →
 * write the session and its ownership in one transaction. `onCommit` runs in that transaction; if it throws, the session is stopped.
 */
export async function createTrackedSession(
  deps: { host: HostAdapter; ledger: Ledger },
  spec: SessionSpec,
  meta: TrackedSessionMeta,
): Promise<SessionRow> {
  const { host, ledger } = deps;
  const intent: CreateSessionIntent = {
    host: host.info().host,
    provider: spec.provider,
    cwd: spec.cwd,
    role: meta.role,
    kind: meta.kind ?? "ordinary",
    definition: meta.definition ?? null,
    ownerId: meta.ownerId ?? null,
    ...(meta.id ? { sessionId: meta.id } : {}),
    ...(meta.handle ? { handle: meta.handle } : {}),
    ...(meta.project ? { project: meta.project } : {}),
    ...(meta.mode ? { mode: meta.mode } : {}),
    ...(meta.definitionHash ? { definitionHash: meta.definitionHash } : {}),
    ...(meta.recovery ? { recovery: meta.recovery } : {}),
  };
  const operation = ledger.beginOperation(CREATE_SESSION, intent);
  inFlight.add(operation.id);
  const arrival = arriving(host);
  try {
    const rollBack = (error: unknown) => {
      ledger.transaction(() => {
        ledger.settleOperation(operation.id, "rolled_back", error instanceof Error ? error.message : String(error));
        if (meta.id) ledger.revokeTokens(meta.id);
      });
    };
    let hostSession;
    try {
      hostSession = await host.createSession({ ...spec, labels: { ...(spec.labels ?? {}), [OPERATION_LABEL]: operation.id } });
    } catch (error) {
      rollBack(error);
      throw toTroperoError(error, "runtime.createTrackedSession");
    }
    try {
      return ledger.transaction(() => {
        const row = insertFromIntent(ledger, intent, hostSession.id);
        ledger.recordObservation(row.id, hostSession.status);
        arrival.landed(ledger, row.id, hostSession.id);
        meta.onCommit?.(row, hostSession);
        ledger.settleOperation(operation.id, "committed", row.id);
        return ledger.getSession(row.id) as SessionRow;
      });
    } catch (error) {
      // The session exists on the host but could not be written to the ledger: stop it so no orphan is left.
      const failure = toTroperoError(error, "runtime.createTrackedSession");
      let rolledBack = false;
      try {
        await host.terminate(hostSession.id);
        rollBack(error);
        rolledBack = true;
      } catch {
        // The intent stays open; the reconciler will deal with this session.
      }
      throw new TroperoError({
        category: failure.category,
        operation: failure.operation,
        message: failure.message,
        rollbackOccurred: rolledBack,
        ...(failure.nextAction ? { nextAction: failure.nextAction } : {}),
        cause: error,
      });
    }
  } finally {
    inFlight.delete(operation.id);
    arrival.done();
  }
}

/** Call inside a transaction. */
export function insertFromIntent(ledger: Ledger, intent: CreateSessionIntent, hostSessionId: HostSessionId): SessionRow {
  const row = ledger.insertSession({
    ...intent,
    hostSessionId,
    ...(intent.sessionId ? { id: intent.sessionId } : {}),
    handle: intent.handle ?? null,
  });
  if (intent.ownerId) ledger.addOwnership(intent.ownerId, row.id);
  return row;
}

/** Only the hash of the new token is recorded. */
export interface RenewSessionIntent {
  host: string;
  sessionId: SessionId;
  from: HostSessionId;
  mode: LeadMode | null;
  definitionHash: string | null;
  tokenHash: string | null;
}

/**
 * Moves an open session to a new host session (D50): write the intent → create the new host session → one transaction moves the session → stop the old host session.
 * An error before the move changes nothing. Moved but the old one not yet stopped: the intent stays open, and the reconciler stops it later.
 * `refusal` and `onMove` run inside the move transaction. A refusal there leaves the session where it was, stops the new host
 * session, and is thrown.
 */
export async function renewTrackedSession(
  deps: { host: HostAdapter; ledger: Ledger },
  row: SessionRow,
  spec: SessionSpec,
  meta: Pick<RenewSessionIntent, "mode" | "definitionHash" | "tokenHash"> & { onMove?: (live: HostSession) => void; refusal?: () => TroperoError | null },
): Promise<SessionRow> {
  const { host, ledger } = deps;
  const intent: RenewSessionIntent = { host: row.host, sessionId: row.id, from: row.hostSessionId, mode: meta.mode, definitionHash: meta.definitionHash, tokenHash: meta.tokenHash };
  const operation = ledger.beginOperation(RENEW_SESSION, intent);
  inFlight.add(operation.id);
  const arrival = arriving(host);
  try {
    let hostSession;
    try {
      hostSession = await host.createSession({ ...spec, labels: { ...(spec.labels ?? {}), [OPERATION_LABEL]: operation.id } });
    } catch (error) {
      await settleRenewal(deps, operation.id, intent, null);
      throw toTroperoError(error, "runtime.renewTrackedSession");
    }
    let refused: TroperoError | null = null;
    const moved = ledger.transaction(() => {
      refused = meta.refusal?.() ?? null;
      if (refused) return false;
      const done = ledger.renewSession(row.id, { from: intent.from, to: hostSession.id, mode: intent.mode, definitionHash: intent.definitionHash, keepTokenHash: intent.tokenHash });
      if (done) {
        ledger.recordObservation(row.id, hostSession.status);
        arrival.landed(ledger, row.id, hostSession.id);
        meta.onMove?.(hostSession);
      }
      return done;
    });
    try {
      await settleRenewal(deps, operation.id, intent, hostSession.id);
    } catch (error) {
      // A spare host session (old or new) could not be stopped yet: the intent stays open, and the reconciler will stop it.
      if (!moved) throw toTroperoError(error, "runtime.renewTrackedSession");
    }
    if (!moved) {
      throw refused ?? new TroperoError({ category: "target_not_found", operation: "runtime.renewTrackedSession", message: "The session was closed while its new host session was being created.", rollbackOccurred: true });
    }
    return ledger.getSession(row.id) as SessionRow;
  } finally {
    inFlight.delete(operation.id);
    arrival.done();
  }
}

async function unlessGone(step: Promise<void>): Promise<void> {
  try {
    await step;
  } catch (error) {
    if (!(isTroperoError(error) && error.category === "target_not_found")) throw error;
  }
}

/**
 * Finishes a renewal intent, right after the work or after the process died midway. If the session has moved to the new host
 * session, its children are detached from the old one and the old one is stopped; if not, the new one (`created`, if the host made it)
 * is stopped and its token revoked. Returns whether the session moved. Throws when the spare host session could not be stopped: the intent stays open for another try.
 */
export async function settleRenewal(deps: { host: HostAdapter; ledger: Ledger }, operationId: OperationId, intent: RenewSessionIntent, created: HostSessionId | null): Promise<boolean> {
  const { host, ledger } = deps;
  const moved = (ledger.getSession(intent.sessionId)?.hostSessionId ?? intent.from) !== intent.from;
  const leftover = moved ? intent.from : created;
  if (moved) {
    // A host that stops a session also stops the sessions opened under it (D54): the old session's agents are detached first, or they die with it.
    for (const live of await host.listSessions()) {
      if (live.parentId === intent.from) await unlessGone(host.detach(live.id));
    }
  }
  if (leftover) await unlessGone(host.terminate(leftover));
  ledger.transaction(() => {
    ledger.settleOperation(operationId, moved ? "committed" : "rolled_back", moved ? intent.sessionId : "the session was not moved to a new host session");
    if (!moved && intent.tokenHash) ledger.revokeToken(intent.tokenHash);
  });
  return moved;
}

/** Closed in the ledger first, so the tracker does not take the stop for a lost turn. */
export async function terminateTrackedSession(deps: { host: HostAdapter; ledger: Ledger }, id: SessionId): Promise<void> {
  const row = deps.ledger.getSession(id);
  if (!row) return;
  deps.ledger.transaction(() => {
    deps.ledger.closeSession(id);
    deps.ledger.closeOwnership(id);
  });
  await deps.host.terminate(row.hostSessionId);
}

export function attachTracker(host: HostAdapter, ledger: Ledger): () => void {
  const hostName = host.info().host;
  return host.subscribe((event) => {
    if (event.type === "session") {
      const row = ledger.findSessionByHost(hostName, event.session.id);
      if (!row || row.closedAt !== null) return;
      const status = event.session.status;
      ledger.transaction(() => {
        ledger.recordObservation(row.id, status);
        // `running` → `closed` with no turn event: Claude when the daemon restarts.
        if (row.turnState === "running" && status === "closed") {
          ledger.setTurnState(row.id, "idle");
          ledger.flagAttention(row.id, "turn_lost", "session closed without a turn-ended event");
        }
      });
    } else if (event.type === "turn_ended") {
      const row = ledger.findSessionByHost(hostName, event.sessionId);
      const outcome = event.outcome;
      if (!row) {
        const arrival = arrivals.get(host);
        if (outcome.kind === "failed" && arrival && arrival.pending > 0) arrival.failed.set(event.sessionId, outcome.error);
        return;
      }
      if (row.closedAt !== null) return;
      ledger.transaction(() => {
        ledger.setTurnState(row.id, "idle");
        // Pi reports `failed` when the daemon restarts.
        if (outcome.kind === "failed") ledger.flagAttention(row.id, "turn_failed", outcome.error);
      });
    }
  });
}

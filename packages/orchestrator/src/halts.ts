import { TroperoError, isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { ApprovalRow, Ledger, OperationRow, ResultRow, SeatRole, SessionRow } from "@tropero/ledger";
import { SEAT_TITLE, describeAge, haltNotice, plural, quoteAgentText, staffHaltedMessage, staffResumedMessage } from "./messages.ts";
import type { Performed, RequestKind } from "./requests.ts";
import { staffOf, supervisorOf } from "./supervision.ts";
import type { HaltNode, HaltReport, ResumeReport, StopReport } from "./types.ts";

/** An operation kind in the ledger: a stop in progress. One still open at start is finished then. */
export const HALT = "halt_seats";
export const HALT_NOTICE_KIND = "halt_notice";
export const STAFF_HALT_KIND = "staff_halt";
export const STAFF_RESUME_KIND = "staff_resume";
export const STOP_KIND = "stop_hierarchy";
const STOPPED = ["stopped", "owner_ended"] as const;
/** A seat still opening when the stop arrives is stopped on a later round. */
const ROUNDS = 3;

/**
 * The scope of a stop (D102). `target`: a seat and every seat under it. `staff`: every seat under the Chief. `all`: every seat.
 */
export type HaltScope = { scope: "target"; seat: SessionId } | { scope: "staff" } | { scope: "all" };

export interface StopPayload {
  scope: HaltScope["scope"];
  seat: SessionId | null;
  handle: string | null;
  reason: string;
}

export const scopeOf = (payload: Pick<StopPayload, "scope" | "seat">): HaltScope => (payload.scope === "target" ? { scope: "target", seat: payload.seat as SessionId } : { scope: payload.scope });

const handleOf = (seat: SessionRow) => seat.handle ?? seat.id;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function describeScope(payload: Pick<StopPayload, "scope" | "handle">): string {
  if (payload.scope === "target") return `${payload.handle} and every session under it`;
  return payload.scope === "staff" ? "every session under the Chief" : "every session, the Chief included";
}

export function describeHalt(report: HaltReport, forUser: boolean): string {
  const fresh = report.nodes.filter((node) => node.state === "halted").length;
  const running = report.nodes.flatMap((node) => node.running);
  const head =
    report.nodes.length === 0
      ? "No session is open, so none was halted."
      : fresh === 0
      ? "Nothing new was halted: every session in that scope was halted already."
      : `Halted ${plural(fresh, "session", "sessions")}: nothing in ${fresh === 1 ? "it" : "them"} runs until ${forUser ? 'you run "tropero resume <name>", or "tropero resume --all"' : `the user resumes ${fresh === 1 ? "it" : "them"}, and only the user can`}. Nothing was deleted.`;
  const line = (node: HaltNode) => {
    const parts = [node.state === "halted" ? "halted" : "was already halted"];
    if (node.turnKept !== null) parts.push(`the agent host would not cancel the turn it was in (${node.turnKept}), but its tools are refused`);
    if (node.stopped.length > 0) parts.push(`stopped ${plural(node.stopped.length, "agent", "agents")} (${node.stopped.join(", ")})`);
    if (node.running.length > 0) parts.push(`still running, because the agent host would not stop ${node.running.length === 1 ? "it" : "them"}: ${node.running.join(", ")}`);
    return `- ${node.handle} (${SEAT_TITLE[node.role]}): ${parts.join("; ")}`;
  };
  const again = running.length === 0 ? [] : [forUser ? 'Some agents are still running. To stop them, halt again in a moment: "tropero halt <name>" for one session and those under it, or "tropero halt --all".' : 'Some agents are still running: tell the user, who stops them by halting again, with "tropero halt <name>" or "tropero halt --all".'];
  return [head, ...report.nodes.map(line), ...again].join("\n");
}

/** Written to `operations` before touching the host. */
type HaltIntent = { seats: SessionId[]; asker: SessionId | null; operation: string };

/**
 * Stops seats and lets them run again (D102). A stopped seat carries `haltedAt` in the ledger: the tool-call door, the outbox, the
 * submission queue and the result sweep all check it, so nothing in the seat's tree runs until the user clears it. Nothing is
 * deleted.
 */
export class Halts {
  private readonly deps: {
    host: HostAdapter;
    ledger: Ledger;
    clock: Clock;
    stopAgents(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>>;
    stopGates(seats: readonly SessionRow[]): void;
    refOf(result: ResultRow): string;
    touch(id: SessionId): void;
    wake(): void;
    onError(error: unknown): void;
  };
  /** Stops running in this process: the pump does not finish them a second time. */
  private readonly active = new Set<string>();
  private recovering: Promise<void> | null = null;

  constructor(deps: Halts["deps"]) {
    this.deps = deps;
  }

  haltOf(session: Pick<SessionRow, "id" | "role" | "treeId">): SessionRow | null {
    const root = this.deps.ledger.getSession(session.role === "agent" ? session.treeId : session.id);
    return root && root.haltedAt !== null && root.closedAt === null ? root : null;
  }

  refusal(session: SessionRow, operation: string): TroperoError | null {
    const halted = this.haltOf(session);
    if (!halted) return null;
    const who = halted.id === session.id ? "this session" : `${handleOf(halted)}, the session you work for`;
    return new TroperoError({
      category: "not_authorized",
      operation,
      message: `The user halted ${who} ${describeAge(this.deps.clock.now() - (halted.haltedAt as number))} ago: no tool of tropero runs here until the user resumes it.`,
      nextAction: `End your turn now. Only the user can resume it, with "tropero resume ${handleOf(halted)}": tell them that if they wrote to you. Nothing was deleted, and what is sent here meanwhile is kept.`,
      details: { code: "halted" },
    });
  }

  seatsIn(scope: HaltScope): SessionRow[] {
    const open = this.deps.ledger.openSeats();
    const under = (seat: SessionRow): SessionRow[] => staffOf(seat, open).flatMap((staff) => [staff, ...under(staff)]);
    if (scope.scope === "target") {
      const top = open.find((seat) => seat.id === scope.seat);
      return top ? [top, ...under(top)] : [];
    }
    const tops = open.filter((seat) => supervisorOf(seat, open) === null);
    if (scope.scope === "all") return tops.flatMap((top) => [top, ...under(top)]);
    return tops.filter((top) => top.role === "chief").flatMap((chief) => under(chief));
  }

  /**
   * Each round: mark the seats and write the intent in one transaction, then cancel every session's running turn and every gate
   * command (fast: no more tokens flow from here), then stop each seat's agents for good, children before parents. `since`: seats
   * stopped from this moment count as stopped by this call. `asker`: the asking seat, which gets the report another way.
   */
  async halt(scope: HaltScope, by: { since: number; asker: SessionId | null; operation: string }): Promise<HaltReport> {
    const { ledger } = this.deps;
    // Stopping everything also stops what is not open yet (D119): no trigger opens a seat until the user lets everything run again.
    if (scope.scope === "all") ledger.setConfig(HALT_ALL_KEY, String(by.since));
    const seen = new Map<SessionId, { seat: SessionRow; turnKept: string | null; running: string[] }>();
    for (let round = 0; round < ROUNDS; round++) {
      const seats = this.seatsIn(scope).filter((seat) => !seen.has(seat.id));
      if (seats.length === 0) break;
      const ids = seats.map((seat) => seat.id);
      const intent = ledger.transaction(() => {
        ledger.haltSessions(ids);
        return ledger.beginOperation(HALT, { seats: ids, asker: by.asker, operation: by.operation });
      });
      const carried = await this.carry(intent);
      for (const seat of seats) seen.set(seat.id, { seat, turnKept: carried.turnKept.get(seat.id) ?? null, running: carried.running.get(seat.id) ?? [] });
    }
    const nodes = [...seen.values()].flatMap(({ seat, turnKept, running }): HaltNode[] => {
      const now = ledger.getSession(seat.id);
      // The seat was closed during the stop: nothing left to report about it.
      if (!now || now.closedAt !== null || now.haltedAt === null) return [];
      const stopped = ledger.resultsEndedIn(seat.id, STOPPED, now.haltedAt).map((result) => handleOf(ledger.getSession(result.sessionId) as SessionRow));
      return [{ handle: handleOf(seat), role: seat.role as SeatRole, state: now.haltedAt >= by.since ? "halted" : "already_halted", turnKept, stopped, running }];
    });
    return { nodes };
  }

  /** Running it again is harmless: cancelled turns and stopped agents are skipped. */
  private async carry(intent: OperationRow): Promise<{ turnKept: Map<SessionId, string>; running: Map<SessionId, string[]> }> {
    const { ledger, host } = this.deps;
    const payload = intent.payload as HaltIntent;
    const turnKept = new Map<SessionId, string>();
    const running = new Map<SessionId, string[]>();
    this.active.add(intent.id);
    try {
      // A seat closed meanwhile has nothing left to stop, and the steps below skip it. A seat cannot have run again: the intent is still
      // open.
      const seats = payload.seats.flatMap((id) => ledger.getSession(id) ?? []);
      this.deps.stopGates(seats);
      const cancel = async (session: SessionRow) => {
        try {
          await host.cancelTurn(session.hostSessionId);
        } catch (error) {
          // The host session is gone: no turn to cancel. The report only reads the seat's entry; agents still running are reported by the
          // stop below.
          if (!(isTroperoError(error) && error.category === "target_not_found")) turnKept.set(session.id, messageOf(error));
        }
      };
      await Promise.all(seats.flatMap((seat) => ledger.openSessionsOfTree(seat.id)).map(cancel));
      for (const seat of seats) {
        try {
          const reports = await this.deps.stopAgents(seat, "Stopped because the user halted the session it worked for.", payload.operation);
          const left = reports.flatMap(({ report }) => [...report.failed.map((failure) => failure.handle), ...report.kept]);
          if (left.length > 0) running.set(seat.id, left);
        } catch (error) {
          this.deps.onError(error);
          running.set(seat.id, ledger.childrenOf(seat.id).flatMap((child) => (ledger.openRequestOf(child) ? [handleOf(ledger.getSession(child) as SessionRow)] : [])));
        }
      }
      // One transaction: either the intent is closed and every seat has its message, or nothing is, and the next start does it again.
      const told = ledger.transaction(() => {
        ledger.settleOperation(intent.id, "committed", turnKept.size + running.size > 0 ? "partial" : "halted");
        return this.tell(seats, running, payload.asker);
      });
      for (const id of told) this.deps.touch(id);
      return { turnKept, running };
    } finally {
      this.active.delete(intent.id);
    }
  }

  /**
   * Writes a message to each seat just stopped (it sits in the outbox, held like every message to that seat, until the user lets it
   * run again), and to the running supervisors of the seats at the top of the scope. Called in the transaction that closes the
   * intent.
   */
  private tell(seats: SessionRow[], running: Map<SessionId, string[]>, asker: SessionId | null): SessionId[] {
    const { ledger } = this.deps;
    const inScope = new Set(seats.map((seat) => seat.id));
    const open = ledger.openSeats();
    const told: SessionId[] = [];
    const byBoss = new Map<SessionId, SessionRow[]>();
    for (const stale of seats) {
      const seat = ledger.getSession(stale.id) as SessionRow;
      if (seat.haltedAt === null || seat.closedAt !== null) continue;
      // The message lists the seat's own agents: the nested agents' part is already attached to their owner's result.
      const stopped = ledger
        .resultsEndedIn(seat.id, STOPPED, seat.haltedAt)
        .filter((result) => ledger.getRequest(result.requestId)?.ownerId === seat.id)
        .map((result) => ({ agent: handleOf(ledger.getSession(result.sessionId) as SessionRow), ref: this.deps.refOf(result) }));
      const body = haltNotice({ at: seat.haltedAt, stopped, running: running.get(seat.id) ?? [] });
      // The seat was already stopped and a message still waits for it: one is enough, rewritten so it tells what remains after the
      // latest stop.
      const waiting = ledger.messagesTo(seat.id, HALT_NOTICE_KIND, seat.haltedAt).at(-1);
      if (waiting) {
        ledger.rewriteMessage(waiting.id, body);
        continue;
      }
      ledger.enqueueMessage({ recipientId: seat.id, kind: HALT_NOTICE_KIND, body, behavior: "queue", refId: null });
      const boss = supervisorOf(seat, open);
      // A supervisor inside the scope is already marked: `open` is read after the marks are written.
      if (boss && boss.haltedAt === null && boss.id !== asker) byBoss.set(boss.id, [...(byBoss.get(boss.id) ?? []), seat]);
    }
    for (const [boss, staff] of byBoss) {
      ledger.enqueueMessage({ recipientId: boss, kind: STAFF_HALT_KIND, body: staffHaltedMessage({ staff: staff.map(handleOf), below: this.below(staff, inScope) }), behavior: "queue", refId: null });
      told.push(boss);
    }
    return told;
  }

  private below(tops: SessionRow[], among: ReadonlySet<SessionId>): number {
    return tops.reduce((count, top) => count + this.seatsIn({ scope: "target", seat: top.id }).filter((seat) => seat.id !== top.id && among.has(seat.id)).length, 0);
  }

  /**
   * On every full sweep, including the first after start: a stop the previous process left half done is finished, and no node is
   * missed. Runs in the background, because stopping agents queues behind the pump: a pump waiting on it would wait forever.
   */
  recover(): void {
    const left = this.deps.ledger.openOperations().filter((intent) => intent.kind === HALT && !this.active.has(intent.id));
    if (left.length === 0 || this.recovering) return;
    this.recovering = (async () => {
      for (const intent of left) await this.carry(intent);
    })()
      .catch((error: unknown) => this.deps.onError(error))
      .finally(() => (this.recovering = null));
  }

  get busy(): boolean {
    return this.recovering !== null;
  }

  get counts(): Record<string, number> {
    return { haltsActive: this.active.size };
  }

  async settled(): Promise<void> {
    while (this.recovering) await this.recovering;
  }

  /**
   * Only the user's commands reach here. The messages written at the stop, and everything held since, reach the seat right after the
   * mark is cleared.
   */
  resume(target: { seat: SessionId } | { all: true }, operation: string): ResumeReport {
    const { ledger } = this.deps;
    const refuse = (message: string, nextAction: string, category: "invalid_request" | "agent_busy" = "invalid_request") => new TroperoError({ category, operation, message, nextAction });
    const seats = ("all" in target ? this.seatsIn({ scope: "all" }) : this.seatsIn({ scope: "target", seat: target.seat })).filter((seat) => seat.haltedAt !== null);
    // The stop-all mark is cleared only when this command really lets things run: a refused command must not let triggers start on
    // their own.
    const mark = "all" in target && haltedAll(ledger);
    if (seats.length === 0) {
      // Every stopped seat was closed or resumed one by one: only the stop-all mark is left to clear.
      if (mark) {
        ledger.setConfig(HALT_ALL_KEY, "");
        return { resumed: [] };
      }
      const halted = ledger.haltedSeats().map(handleOf);
      const top = "seat" in target ? ledger.getSession(target.seat) : null;
      throw refuse(
        top ? `${handleOf(top)} is not halted, and no session under it is.` : "No session is halted.",
        halted.length > 0 ? `Halted now: ${halted.join(", ")}.` : '"tropero status" shows every session.',
      );
    }
    // A stop still under way, including one the previous process left: the seats' messages are not written yet, so they cannot run
    // again yet.
    const underWay = new Set(ledger.openOperations().flatMap((intent) => (intent.kind === HALT ? (intent.payload as HaltIntent).seats : [])));
    const busy = seats.filter((seat) => underWay.has(seat.id));
    if (busy.length > 0) throw refuse(`${busy.map(handleOf).join(", ")} ${busy.length === 1 ? "is" : "are"} still being halted.`, "Run this again in a moment.", "agent_busy");
    ledger.transaction(() => {
      if (mark) ledger.setConfig(HALT_ALL_KEY, "");
      const open = ledger.openSeats();
      const resumed = new Set(ledger.resumeSessions(seats.map((seat) => seat.id)));
      const byBoss = new Map<SessionId, SessionRow[]>();
      for (const seat of seats) {
        const boss = supervisorOf(seat, open);
        // A supervisor that was running when the seat stopped read, or asked for, that stop, so it must learn the stop is over: it is
        // running, or it was stopped itself after the seat (`open` is read before the mark is cleared, so seats of the same batch still
        // carry it). A message to a supervisor still stopped is held like all its messages and arrives after the one saying it was
        // stopped.
        if (boss && (boss.haltedAt === null || boss.haltedAt > (seat.haltedAt as number))) byBoss.set(boss.id, [...(byBoss.get(boss.id) ?? []), seat]);
      }
      for (const [boss, staff] of byBoss) {
        ledger.enqueueMessage({ recipientId: boss, kind: STAFF_RESUME_KIND, body: staffResumedMessage({ staff: staff.map(handleOf), below: this.below(staff, resumed) }), behavior: "queue", refId: null });
      }
    });
    // A full sweep: the message written at the stop, then everything held since, reach each seat; submissions and candidate groups are
    // judged again.
    this.deps.wake();
    return { resumed: seats.map(handleOf) };
  }
}

/** Set by the latest `halt --all` not yet cleared by `resume --all` (D119). */
const HALT_ALL_KEY = "halt.all";
export const haltedAll = (ledger: Ledger): boolean => (ledger.getConfig(HALT_ALL_KEY) ?? "") !== "";

/** The scope as tropero reads it now, and the asking seat's reason, marked as its words. */
export function describeStopRequest(by: string, payload: StopPayload, seats: Array<{ seat: SessionRow; agents: number }>): string {
  const line = ({ seat, agents }: { seat: SessionRow; agents: number }) =>
    `  - ${handleOf(seat)} (${SEAT_TITLE[seat.role as SeatRole]}) in ${seat.cwd}${seat.haltedAt !== null ? ": halted already" : seat.role === "lead" ? `: ${agents === 0 ? "no agent at work" : `${plural(agents, "agent", "agents")} at work`}` : ""}`;
  return [
    `${by} asks to halt ${describeScope(payload)}.`,
    `- In that scope now:\n${seats.map(line).join("\n")}`,
    "- You approve the scope, not this list: whatever is in it when you approve is halted, a session opened since then included.",
    '- Halting cancels the turns that are running, stops the agents of those sessions and the gate commands running for them. Nothing is deleted. A halted session runs again only when you run "tropero resume".',
    `The reason ${by} gave, in its own words:\n${quoteAgentText(payload.reason.trim())}`,
  ].join("\n");
}

export class StopRequests implements RequestKind<StopPayload> {
  private readonly deps: { halts: Halts; clock: Clock };

  constructor(deps: StopRequests["deps"]) {
    this.deps = deps;
  }

  what(payload: StopPayload): string {
    return `halting ${describeScope(payload)}`;
  }

  async perform(approval: ApprovalRow, payload: StopPayload): Promise<Performed> {
    const report = await this.deps.halts.halt(scopeOf(payload), { since: approval.decidedAt ?? this.deps.clock.now(), asker: approval.askedBy, operation: `tool.${STOP_KIND}` });
    if (report.nodes.length === 0) {
      const why = "Nothing was halted: no open session is in that scope any more.";
      return { ok: false, outcome: why, report: why };
    }
    return { ok: true, outcome: describeHalt(report, true), report: describeHalt(report, false) };
  }
}

import { asSessionId, type SessionId } from "@tropero/core";
import type { Sql } from "./work.ts";

type Row = Record<string, unknown>;

export type TriggerState = "taken" | "asked" | "acted" | "held";

export interface TriggerDeliveryRow {
  id: number;
  source: string;
  delivery: string;
  day: string;
  event: unknown;
  rule: string;
  state: TriggerState;
  reason: string | null;
  seatId: SessionId | null;
  opened: boolean;
  receivedAt: number;
  settledAt: number | null;
}

export interface TriggerMark {
  source: string;
  seatId: SessionId | null;
  rule: string | null;
  day: string | null;
  dayProject: string | null;
  tokensBase: number;
}

export interface TriggerHeldGroup {
  source: string;
  reason: string;
  count: number;
  first: number;
  last: number;
  latest: TriggerDeliveryRow[];
}

const toDelivery = (row: Row): TriggerDeliveryRow => ({
  id: row.id as number,
  source: row.source as string,
  delivery: row.delivery as string,
  day: row.day as string,
  event: JSON.parse(row.event as string),
  rule: row.rule as string,
  state: row.state as TriggerState,
  reason: (row.reason as string | null) ?? null,
  seatId: row.seat_id == null ? null : asSessionId(row.seat_id as string),
  opened: row.opened === 1,
  receivedAt: row.received_at as number,
  settledAt: (row.settled_at as number | null) ?? null,
});

/** The source's secret is never stored here. */
export class TriggerStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  find(source: string, delivery: string): TriggerDeliveryRow | null {
    const row = this.sql.get("SELECT * FROM trigger_deliveries WHERE source = ? AND delivery = ?", source, delivery);
    return row ? toDelivery(row) : null;
  }

  get(id: number): TriggerDeliveryRow | null {
    const row = this.sql.get("SELECT * FROM trigger_deliveries WHERE id = ?", id);
    return row ? toDelivery(row) : null;
  }

  /** The same body under another delivery id: a replay of the same signed bytes. */
  twin(source: string, digest: string, delivery: string): TriggerDeliveryRow | null {
    const row = this.sql.get("SELECT * FROM trigger_deliveries WHERE source = ? AND digest = ? AND delivery <> ? ORDER BY id LIMIT 1", source, digest, delivery);
    return row ? toDelivery(row) : null;
  }

  /**
   * An existing row is replaced by a new one with a new id. Callers do that only for a delivery never acted on (held, or its approval expired)
   * that the sender just sent again, so ids order deliveries by their latest arrival.
   */
  accept(input: { source: string; delivery: string; digest: string; day: string; event: unknown; rule: string; state: "taken" | "asked" | "held"; reason?: string | null }): TriggerDeliveryRow {
    const now = this.sql.now();
    return this.sql.transaction(() => {
      this.sql.run("DELETE FROM trigger_deliveries WHERE source = ? AND delivery = ?", input.source, input.delivery);
      this.sql.run(
        "INSERT INTO trigger_deliveries (source, delivery, digest, day, event, rule, state, reason, received_at, settled_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        input.source,
        input.delivery,
        input.digest,
        input.day,
        JSON.stringify(input.event),
        input.rule,
        input.state,
        input.reason ?? null,
        now,
        input.state === "held" ? now : null,
      );
      return this.find(input.source, input.delivery) as TriggerDeliveryRow;
    });
  }

  /** What the daily cap counts: deliveries past the gate and not held. */
  countOn(source: string, day: string): number {
    return (this.sql.get("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND day = ? AND state <> 'held'", source, day)?.n as number | undefined) ?? 0;
  }

  actedOn(source: string, day: string): number {
    return (this.sql.get("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND acted_day = ? AND state = 'acted'", source, day)?.n as number | undefined) ?? 0;
  }

  /** `false`: it already has an outcome (another run just finished first). */
  settle(id: number, end: { state: "acted"; seatId: SessionId; opened: boolean; day: string } | { state: "held"; reason: string }): boolean {
    const now = this.sql.now();
    if (end.state === "held") return this.sql.run("UPDATE trigger_deliveries SET state = 'held', reason = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.reason, now, id) === 1;
    return (
      this.sql.run("UPDATE trigger_deliveries SET state = 'acted', seat_id = ?, opened = ?, acted_day = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.seatId, end.opened ? 1 : 0, end.day, now, id) === 1
    );
  }

  /** Deliveries recorded but not acted on: work for the next start after the process died midway. */
  waiting(): TriggerDeliveryRow[] {
    return this.sql.all("SELECT * FROM trigger_deliveries WHERE state = 'taken' ORDER BY id").map(toDelivery);
  }

  /**
   * The receiving seat just closed. Deliveries that reached it as a message (`kind`, `ref_id` = delivery id) with no receipt, or refused
   * for good by the host, become held with `reason`: nothing shows anyone read them. `opening`: the seat did nothing at all, so the delivery
   * that opened it was not read either. Each row gets a new id, as in `accept`; the arrival time stays.
   */
  giveBack(seatId: SessionId, kind: string, reason: string, opening: boolean): TriggerDeliveryRow[] {
    const now = this.sql.now();
    return this.sql.transaction(() => {
      const unread = this.sql
        .all(
          "SELECT d.*, d.digest AS digest FROM trigger_deliveries d WHERE d.seat_id = ?1 AND d.state = 'acted' AND (" +
            "EXISTS (SELECT 1 FROM outbox o WHERE o.ref_id = CAST(d.id AS TEXT) AND o.kind = ?2 AND o.recipient_id = d.seat_id AND o.state IN ('pending', 'sent', 'failed')) " +
            "OR (?3 = 1 AND d.opened = 1)) ORDER BY d.id",
          seatId,
          kind,
          opening ? 1 : 0,
        )
        .map((row) => ({ row: toDelivery(row), digest: (row.digest as string | null) ?? null }));
      return unread.map(({ row, digest }) => {
        this.sql.run("DELETE FROM trigger_deliveries WHERE id = ?", row.id);
        this.sql.run(
          "INSERT INTO trigger_deliveries (source, delivery, digest, day, event, rule, state, reason, received_at, settled_at) VALUES (?, ?, ?, ?, ?, ?, 'held', ?, ?, ?)",
          row.source,
          row.delivery,
          digest,
          row.day,
          JSON.stringify(row.event),
          row.rule,
          reason,
          row.receivedAt,
          now,
        );
        return this.find(row.source, row.delivery) as TriggerDeliveryRow;
      });
    });
  }

  opened(seatId: SessionId): boolean {
    return this.sql.get("SELECT 1 AS n FROM trigger_deliveries WHERE seat_id = ? AND state = 'acted' AND opened = 1 LIMIT 1", seatId) !== undefined;
  }

  givenTo(seatId: SessionId, since: number, limit: number): TriggerDeliveryRow[] {
    return this.sql.all("SELECT * FROM trigger_deliveries WHERE seat_id = ? AND state = 'acted' AND settled_at >= ? ORDER BY id DESC LIMIT ?", seatId, since, limit).map(toDelivery);
  }

  /** Grouped by source and reason. A later arrival does not remove them: each hold is an event nobody acted on. */
  held(since: number, latest = 3): TriggerHeldGroup[] {
    return this.sql
      .all("SELECT source, reason, COUNT(*) AS n, MIN(received_at) AS first, MAX(received_at) AS last FROM trigger_deliveries WHERE state = 'held' AND settled_at >= ? GROUP BY source, reason ORDER BY first, source, reason", since)
      .map((row) => ({
        source: row.source as string,
        reason: (row.reason as string | null) ?? "unknown",
        count: row.n as number,
        first: row.first as number,
        last: row.last as number,
        latest: this.sql
          .all("SELECT * FROM trigger_deliveries WHERE state = 'held' AND settled_at >= ? AND source = ? AND reason IS ? ORDER BY id DESC LIMIT ?", since, row.source as string, row.reason as string | null, latest)
          .map(toDelivery),
      }));
  }

  tally(source: string, day: string): Record<TriggerState, number> {
    const tally: Record<TriggerState, number> = { taken: 0, asked: 0, acted: 0, held: 0 };
    for (const row of this.sql.all("SELECT state, COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND day = ? GROUP BY state", source, day)) tally[row.state as TriggerState] = row.n as number;
    return tally;
  }

  mark(source: string): TriggerMark | null {
    const row = this.sql.get("SELECT * FROM trigger_sources WHERE source = ?", source);
    if (!row) return null;
    return {
      source,
      seatId: row.seat_id == null ? null : asSessionId(row.seat_id as string),
      rule: (row.rule as string | null) ?? null,
      day: (row.day as string | null) ?? null,
      dayProject: (row.day_project as string | null) ?? null,
      tokensBase: row.tokens_base as number,
    };
  }

  noteHeard(source: string, seatId: SessionId, rule: string): void {
    this.sql.run("INSERT INTO trigger_sources (source, seat_id, rule) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET seat_id = excluded.seat_id, rule = excluded.rule", source, seatId, rule);
  }

  noteDay(source: string, day: string, project: string, tokensBase: number): void {
    this.sql.run(
      "INSERT INTO trigger_sources (source, day, day_project, tokens_base) VALUES (?, ?, ?, ?) ON CONFLICT(source) DO UPDATE SET day = excluded.day, day_project = excluded.day_project, tokens_base = excluded.tokens_base",
      source,
      day,
      project,
      tokensBase,
    );
  }

  /** After this the same delivery id counts as a new delivery. */
  prune(before: number): number {
    return this.sql.run("DELETE FROM trigger_deliveries WHERE received_at < ? AND state <> 'taken'", before);
  }

  counts(): { deliveries: number; waiting: number } {
    const count = (sql: string) => (this.sql.get(sql)?.n as number | undefined) ?? 0;
    return { deliveries: count("SELECT COUNT(*) AS n FROM trigger_deliveries"), waiting: count("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE state = 'taken'") };
  }
}

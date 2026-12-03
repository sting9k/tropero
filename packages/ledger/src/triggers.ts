import { asSessionId, type SessionId } from "@tropero/core";
import type { Sql } from "./work.ts";

type Row = Record<string, unknown>;

/**
 * Một lần giao của một nguồn trigger (D114) sau khi qua cổng. `taken`: đã ghi, chưa làm gì. `asked`: đang là một mục chờ người
 * duyệt (mục đó nằm trong `approvals`, cùng `subject`). `acted`: đã tới một Manager. `held`: không làm gì, kèm lý do.
 */
export type TriggerState = "taken" | "asked" | "acted" | "held";

export interface TriggerDeliveryRow {
  id: number;
  source: string;
  /** Id của lần giao do bên gửi đặt; cùng id tới lại là cùng một lần giao. */
  delivery: string;
  /** Ngày theo giờ máy lúc nhận, ví dụ `2026-12-04`: trần mỗi ngày của nguồn đếm theo cột này. */
  day: string;
  /** Sự kiện đã rút gọn, đã phân tích từ JSON. */
  event: unknown;
  /** Dấu của khai báo nguồn lúc nhận: khai báo đã đổi thì lần giao này không được làm theo khai báo mới. */
  rule: string;
  state: TriggerState;
  /** Với `held`: mã lý do, ví dụ `per_day`. */
  reason: string | null;
  /** Manager đã nhận sự kiện, và sự kiện này có mở ghế đó không. */
  seatId: SessionId | null;
  opened: boolean;
  receivedAt: number;
  settledAt: number | null;
}

/** Điều sổ cái nhớ về một nguồn: ghế đã nghe lời dặn của nó, và mốc token của dự án ở lần kích hoạt đầu trong ngày. */
export interface TriggerMark {
  source: string;
  seatId: SessionId | null;
  rule: string | null;
  day: string | null;
  tokensBase: number;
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

/** Trigger từ ngoài trong sổ cái (G11): các lần giao đã qua cổng và điều đã làm với chúng. Bí mật của nguồn không nằm ở đây. */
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

  /**
   * Ghi một lần giao vừa qua cổng. Lần giao đã có dòng thì dòng đó được thay bằng một dòng mới, mang id mới: người gọi chỉ làm thế
   * với một lần giao chưa từng được làm (đang bị giữ, hoặc mục duyệt của nó đã hết hạn) mà bên gửi vừa gửi lại. Id vì thế xếp các
   * lần giao theo lần nhận gần nhất.
   */
  accept(input: { source: string; delivery: string; day: string; event: unknown; rule: string; state: "taken" | "asked" | "held"; reason?: string | null }): TriggerDeliveryRow {
    const now = this.sql.now();
    return this.sql.transaction(() => {
      this.sql.run("DELETE FROM trigger_deliveries WHERE source = ? AND delivery = ?", input.source, input.delivery);
      this.sql.run(
        "INSERT INTO trigger_deliveries (source, delivery, day, event, rule, state, reason, received_at, settled_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        input.source,
        input.delivery,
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

  /** Số lần giao của một nguồn đã qua cổng trong một ngày và không bị giữ: thứ trần mỗi ngày đếm. */
  countOn(source: string, day: string): number {
    return (this.sql.get("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND day = ? AND state <> 'held'", source, day)?.n as number | undefined) ?? 0;
  }

  /** Ghi kết cục của một lần giao còn chờ. `false`: nó đã có kết cục (một lần làm khác vừa xong trước). */
  settle(id: number, end: { state: "acted"; seatId: SessionId; opened: boolean } | { state: "held"; reason: string }): boolean {
    const now = this.sql.now();
    if (end.state === "held") return this.sql.run("UPDATE trigger_deliveries SET state = 'held', reason = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.reason, now, id) === 1;
    return this.sql.run("UPDATE trigger_deliveries SET state = 'acted', seat_id = ?, opened = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.seatId, end.opened ? 1 : 0, now, id) === 1;
  }

  /** Các lần giao đã ghi mà chưa làm gì, cũ trước: việc của lần khởi động sau khi tiến trình chết giữa chừng. */
  waiting(): TriggerDeliveryRow[] {
    return this.sql.all("SELECT * FROM trigger_deliveries WHERE state = 'taken' ORDER BY id").map(toDelivery);
  }

  /**
   * Ghế nhận vừa bị đóng. Các lần giao đã tới nó như một tin (loại `kind`, `ref_id` là id của lần giao) mà tin đó chưa có biên
   * nhận trở thành bị giữ với lý do `reason`: không có dấu hiệu nào là ai đã đọc chúng. Mỗi dòng nhận id mới, như ở `accept`,
   * nên nó đứng sau mọi lần giao nguồn đã làm và người thấy nó trong hàng chờ; giờ nhận giữ nguyên.
   */
  giveBack(seatId: SessionId, kind: string, reason: string): TriggerDeliveryRow[] {
    const now = this.sql.now();
    return this.sql.transaction(() => {
      const unread = this.sql
        .all(
          "SELECT d.* FROM trigger_deliveries d JOIN outbox o ON o.ref_id = CAST(d.id AS TEXT) AND o.kind = ? AND o.recipient_id = d.seat_id " +
            "WHERE d.seat_id = ? AND d.state = 'acted' AND o.state IN ('pending', 'sent') ORDER BY d.id",
          kind,
          seatId,
        )
        .map(toDelivery);
      return unread.map((row) => {
        this.sql.run("DELETE FROM trigger_deliveries WHERE id = ?", row.id);
        this.sql.run(
          "INSERT INTO trigger_deliveries (source, delivery, day, event, rule, state, reason, received_at, settled_at) VALUES (?, ?, ?, ?, ?, 'held', ?, ?, ?)",
          row.source,
          row.delivery,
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

  /**
   * Các lần giao bị giữ từ `since` (tính theo lúc bị giữ), gom theo nguồn và lý do. Chỉ kể các lần đứng sau lần cuối cùng không
   * bị giữ của nguồn đó: một sự kiện được nhận sau đó nghĩa là điều đã chặn không còn.
   */
  held(since: number): Array<{ source: string; reason: string; count: number; first: number; last: number }> {
    return this.sql
      .all(
        "SELECT d.source AS source, d.reason AS reason, COUNT(*) AS n, MIN(d.received_at) AS first, MAX(d.received_at) AS last FROM trigger_deliveries d " +
          "WHERE d.state = 'held' AND d.settled_at >= ? AND d.id > (SELECT COALESCE(MAX(x.id), 0) FROM trigger_deliveries x WHERE x.source = d.source AND x.state <> 'held') " +
          "GROUP BY d.source, d.reason ORDER BY first",
        since,
      )
      .map((row) => ({ source: row.source as string, reason: (row.reason as string | null) ?? "unknown", count: row.n as number, first: row.first as number, last: row.last as number }));
  }

  /** Số lần giao của một nguồn trong một ngày, theo trạng thái. */
  tally(source: string, day: string): Record<TriggerState, number> {
    const tally: Record<TriggerState, number> = { taken: 0, asked: 0, acted: 0, held: 0 };
    for (const row of this.sql.all("SELECT state, COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND day = ? GROUP BY state", source, day)) tally[row.state as TriggerState] = row.n as number;
    return tally;
  }

  mark(source: string): TriggerMark | null {
    const row = this.sql.get("SELECT * FROM trigger_sources WHERE source = ?", source);
    if (!row) return null;
    return { source, seatId: row.seat_id == null ? null : asSessionId(row.seat_id as string), rule: (row.rule as string | null) ?? null, day: (row.day as string | null) ?? null, tokensBase: row.tokens_base as number };
  }

  /** Ghế này đã nghe lời dặn của nguồn, đúng bản mang dấu `rule`. */
  noteHeard(source: string, seatId: SessionId, rule: string): void {
    this.sql.run("INSERT INTO trigger_sources (source, seat_id, rule) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET seat_id = excluded.seat_id, rule = excluded.rule", source, seatId, rule);
  }

  /** Mốc của một ngày mới: token dự án của nguồn đã dùng tính tới lần kích hoạt đầu trong ngày. */
  noteDay(source: string, day: string, tokensBase: number): void {
    this.sql.run("INSERT INTO trigger_sources (source, day, tokens_base) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET day = excluded.day, tokens_base = excluded.tokens_base", source, day, tokensBase);
  }

  /** Xoá các lần giao đã có kết cục và nhận trước `before`. Sau đó cùng id tới lại được coi là một lần giao mới. */
  prune(before: number): number {
    return this.sql.run("DELETE FROM trigger_deliveries WHERE received_at < ? AND state <> 'taken'", before);
  }

  counts(): { deliveries: number; waiting: number } {
    const count = (sql: string) => (this.sql.get(sql)?.n as number | undefined) ?? 0;
    return { deliveries: count("SELECT COUNT(*) AS n FROM trigger_deliveries"), waiting: count("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE state = 'taken'") };
  }
}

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
  /** Dự án mà mốc của `day` được chụp. */
  dayProject: string | null;
  tokensBase: number;
}

/** Các lần giao bị giữ của một nguồn vì cùng một lý do. `latest`: vài lần gần nhất, mới trước. */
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

  /** Lần giao của nguồn này mang đúng thân này dưới một id khác: một bản chép lại của cùng các byte đã ký. */
  twin(source: string, digest: string, delivery: string): TriggerDeliveryRow | null {
    const row = this.sql.get("SELECT * FROM trigger_deliveries WHERE source = ? AND digest = ? AND delivery <> ? ORDER BY id LIMIT 1", source, digest, delivery);
    return row ? toDelivery(row) : null;
  }

  /**
   * Ghi một lần giao vừa qua cổng. Lần giao đã có dòng thì dòng đó được thay bằng một dòng mới, mang id mới: người gọi chỉ làm thế
   * với một lần giao chưa từng được làm (đang bị giữ, hoặc mục duyệt của nó đã hết hạn) mà bên gửi vừa gửi lại. Id vì thế xếp các
   * lần giao theo lần nhận gần nhất.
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

  /** Số lần giao của một nguồn đã qua cổng trong một ngày và không bị giữ: thứ trần mỗi ngày đếm. */
  countOn(source: string, day: string): number {
    return (this.sql.get("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND day = ? AND state <> 'held'", source, day)?.n as number | undefined) ?? 0;
  }

  /** Số lần giao của một nguồn đã được chuyển cho một Manager trong một ngày, tính theo ngày chuyển. */
  actedOn(source: string, day: string): number {
    return (this.sql.get("SELECT COUNT(*) AS n FROM trigger_deliveries WHERE source = ? AND acted_day = ? AND state = 'acted'", source, day)?.n as number | undefined) ?? 0;
  }

  /** Ghi kết cục của một lần giao còn chờ. `day`: ngày nó được chuyển. `false`: nó đã có kết cục (một lần làm khác vừa xong trước). */
  settle(id: number, end: { state: "acted"; seatId: SessionId; opened: boolean; day: string } | { state: "held"; reason: string }): boolean {
    const now = this.sql.now();
    if (end.state === "held") return this.sql.run("UPDATE trigger_deliveries SET state = 'held', reason = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.reason, now, id) === 1;
    return (
      this.sql.run("UPDATE trigger_deliveries SET state = 'acted', seat_id = ?, opened = ?, acted_day = ?, settled_at = ? WHERE id = ? AND state IN ('taken', 'asked')", end.seatId, end.opened ? 1 : 0, end.day, now, id) === 1
    );
  }

  /** Các lần giao đã ghi mà chưa làm gì, cũ trước: việc của lần khởi động sau khi tiến trình chết giữa chừng. */
  waiting(): TriggerDeliveryRow[] {
    return this.sql.all("SELECT * FROM trigger_deliveries WHERE state = 'taken' ORDER BY id").map(toDelivery);
  }

  /**
   * Ghế nhận vừa bị đóng. Các lần giao đã tới nó như một tin (loại `kind`, `ref_id` là id của lần giao) mà tin đó chưa có biên
   * nhận, hoặc host đã từ chối hẳn, trở thành bị giữ với lý do `reason`: không có dấu hiệu nào là ai đã đọc chúng. `opening`: ghế
   * chưa làm gì cả, nên lần giao đã mở nó cũng chưa được đọc. Mỗi dòng nhận id mới, như ở `accept`; giờ nhận giữ nguyên.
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

  /** Ghế này được mở bởi một lần giao còn tính là đã chuyển cho nó. */
  opened(seatId: SessionId): boolean {
    return this.sql.get("SELECT 1 AS n FROM trigger_deliveries WHERE seat_id = ? AND state = 'acted' AND opened = 1 LIMIT 1", seatId) !== undefined;
  }

  /** Các lần giao đã chuyển cho một ghế từ `since`, mới trước: thứ bản bàn giao của ghế đó kể lại. */
  givenTo(seatId: SessionId, since: number, limit: number): TriggerDeliveryRow[] {
    return this.sql.all("SELECT * FROM trigger_deliveries WHERE seat_id = ? AND state = 'acted' AND settled_at >= ? ORDER BY id DESC LIMIT ?", seatId, since, limit).map(toDelivery);
  }

  /**
   * Các lần giao bị giữ từ `since` (tính theo lúc bị giữ), gom theo nguồn và lý do. Một lần giao được nhận sau đó không xoá chúng
   * khỏi đây: mỗi lần bị giữ là một sự kiện không ai làm.
   */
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

  /** Số lần giao của một nguồn trong một ngày, theo trạng thái. */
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

  /** Ghế này đã nghe lời dặn của nguồn, đúng bản mang dấu `rule`. */
  noteHeard(source: string, seatId: SessionId, rule: string): void {
    this.sql.run("INSERT INTO trigger_sources (source, seat_id, rule) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET seat_id = excluded.seat_id, rule = excluded.rule", source, seatId, rule);
  }

  /** Mốc của một ngày mới, hoặc của một dự án mới trong ngày: token dự án đó đã dùng tính tới lần kích hoạt đầu. */
  noteDay(source: string, day: string, project: string, tokensBase: number): void {
    this.sql.run(
      "INSERT INTO trigger_sources (source, day, day_project, tokens_base) VALUES (?, ?, ?, ?) ON CONFLICT(source) DO UPDATE SET day = excluded.day, day_project = excluded.day_project, tokens_base = excluded.tokens_base",
      source,
      day,
      project,
      tokensBase,
    );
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

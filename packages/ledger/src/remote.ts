import type { SessionId } from "@tropero/core";
import type { Sql } from "./work.ts";

type Row = Record<string, unknown>;

/** Một tropero khác, sau một host khác (D111). `server`: `serverId` của host đó. */
export interface RemoteHostRow {
  server: string;
  /** Sổ cái của tropero đang giữ hộp thư ở host đó. `null`: chưa thấy tropero nào ở đó. */
  ledger: string | null;
  /** Tên để gọi nó: tên người đặt lúc đăng ký ở máy này, không có thì tên nó tự xưng. */
  label: string;
  /** Máy này gọi sang được host đó. Không thì mọi bản ghi giữa hai bên nằm trong hộp thư của máy này, và bên kia tới lấy. */
  routed: boolean;
  /** Workspace hộp thư ở host đó, nhớ lại để không phải liệt kê mỗi vòng. */
  mailbox: string | null;
  /** Nhịp đếm gần nhất nó công bố, và lúc (theo đồng hồ máy này) nhịp đó đổi lần cuối. */
  beat: number | null;
  heardAt: number | null;
}

/** Một ghế ở máy khác mà máy này đã thấy trong một danh bạ (D113). Dòng không bị xoá: thư cũ còn trỏ tới nó. */
export interface RemoteSeatRow {
  id: number;
  server: string;
  ledger: string;
  /** Id của ghế trong sổ cái của nó. */
  seat: string;
  handle: string;
  role: string;
  /** Ghế đó có tool để viết cho peer, tức là trả lời được. */
  writes: boolean;
  /** Còn trong danh bạ gần nhất của tropero đó. */
  listed: boolean;
}

/** `peer`: một thư của một ghế. `unread`: lời báo rằng một thư từ máy kia đã không được ai đọc trước khi ghế nhận bị đóng (D108). */
export type RemoteKind = "peer" | "unread";
export type RemoteAnswer = "accepted" | "refused";

/** Một thứ máy này gửi sang máy khác (D112). `id` là số trong id của bản ghi trên đường. */
export interface RemoteOutRow {
  id: number;
  kind: RemoteKind;
  toSeat: number;
  /** `peer`: thư đi. `unread`: thư đã tới từ máy kia mà không ai đọc. */
  mailId: number;
  /** Bản ghi liền trước của cùng ghế gửi tới cùng ghế nhận, chưa xong lúc bản ghi này được viết: bên nhận lấy theo thứ tự đó. */
  afterId: number | null;
  state: "queued" | RemoteAnswer;
  reason: string | null;
  createdAt: number;
  /** Lúc ghế gửi được báo rằng thư vẫn chưa tới. */
  noticedAt: number | null;
  settledAt: number | null;
}

/** Một bản ghi máy này đã nhận từ máy khác, và câu trả lời đã cho. Không bao giờ bị xoá: bản ghi tới lại thì nhận đúng câu trả lời cũ. */
export interface RemoteInRow {
  origin: string;
  originId: number;
  hash: string;
  state: RemoteAnswer;
  reason: string | null;
  mailId: number | null;
  at: number;
}

const toHost = (row: Row): RemoteHostRow => ({
  server: row.server as string,
  ledger: (row.ledger as string | null) ?? null,
  label: row.label as string,
  routed: row.routed === 1,
  mailbox: (row.mailbox as string | null) ?? null,
  beat: (row.beat as number | null) ?? null,
  heardAt: (row.heard_at as number | null) ?? null,
});

const toSeat = (row: Row): RemoteSeatRow => ({
  id: row.id as number,
  server: row.server as string,
  ledger: row.ledger as string,
  seat: row.seat as string,
  handle: row.handle as string,
  role: row.role as string,
  writes: row.writes === 1,
  listed: row.listed === 1,
});

const toOut = (row: Row): RemoteOutRow => ({
  id: row.id as number,
  kind: row.kind as RemoteKind,
  toSeat: row.to_seat as number,
  mailId: row.mail_id as number,
  afterId: (row.after_id as number | null) ?? null,
  state: row.state as RemoteOutRow["state"],
  reason: (row.reason as string | null) ?? null,
  createdAt: row.created_at as number,
  noticedAt: (row.noticed_at as number | null) ?? null,
  settledAt: (row.settled_at as number | null) ?? null,
});

const toIn = (row: Row): RemoteInRow => ({
  origin: row.origin as string,
  originId: row.origin_id as number,
  hash: row.hash as string,
  state: row.state as RemoteAnswer,
  reason: (row.reason as string | null) ?? null,
  mailId: (row.mail_id as number | null) ?? null,
  at: row.at as number,
});

/** Thư liên máy trong sổ cái (G11): tropero ở máy khác, ghế của chúng, thứ đang gửi đi và thứ đã nhận. */
export class RemoteStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  // --- Tropero ở máy khác ---

  hosts(): RemoteHostRow[] {
    return this.sql.all("SELECT * FROM remote_hosts ORDER BY server").map(toHost);
  }

  host(server: string): RemoteHostRow | null {
    const row = this.sql.get("SELECT * FROM remote_hosts WHERE server = ?", server);
    return row ? toHost(row) : null;
  }

  /**
   * Ghi điều vừa thấy về một host. `heardAt` chỉ tiến khi nhịp đếm hay sổ cái của nó đổi: một danh bạ đứng yên là một tropero
   * không còn chạy, dù host của nó vẫn trả lời.
   */
  sawHost(seen: { server: string; label: string; routed: boolean; ledger: string | null; mailbox: string | null; beat: number | null }): RemoteHostRow {
    return this.sql.transaction(() => {
      const known = this.host(seen.server);
      const alive = seen.ledger !== null && (known === null || known.ledger !== seen.ledger || known.beat !== seen.beat);
      this.sql.run(
        "INSERT INTO remote_hosts (server, ledger, label, routed, mailbox, beat, heard_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) " +
          "ON CONFLICT(server) DO UPDATE SET ledger = ?2, label = ?3, routed = ?4, mailbox = ?5, beat = ?6, heard_at = ?7",
        seen.server,
        seen.ledger,
        seen.label,
        seen.routed ? 1 : 0,
        seen.mailbox,
        seen.beat,
        alive ? this.sql.now() : (known?.heardAt ?? null),
      );
      return this.host(seen.server) as RemoteHostRow;
    });
  }

  // --- Ghế ở máy khác ---

  /**
   * Danh bạ mới nhất của tropero ở một host thay danh bạ cũ: ghế không còn trong đó thôi được kể. Dòng của nó ở lại chừng nào còn
   * một thư hay một bản ghi gửi đi trỏ tới; không thì bị xoá, để danh bạ đổi liên tục không làm sổ cái lớn mãi.
   */
  syncSeats(server: string, ledger: string, seats: ReadonlyArray<{ seat: string; handle: string; role: string; writes: boolean }>): void {
    this.sql.transaction(() => {
      this.sql.run("UPDATE remote_seats SET listed = 0 WHERE server = ? AND listed = 1", server);
      for (const entry of seats) {
        this.sql.run(
          "INSERT INTO remote_seats (server, ledger, seat, handle, role, writes, listed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1) " +
            "ON CONFLICT(ledger, seat) DO UPDATE SET server = ?1, handle = ?4, role = ?5, writes = ?6, listed = 1",
          server,
          ledger,
          entry.seat,
          entry.handle,
          entry.role,
          entry.writes ? 1 : 0,
        );
      }
      this.sql.run(
        "DELETE FROM remote_seats WHERE server = ?1 AND listed = 0 " +
          "AND NOT EXISTS (SELECT 1 FROM mail m WHERE m.remote_sender = remote_seats.id) AND NOT EXISTS (SELECT 1 FROM mail m WHERE m.remote_recipient = remote_seats.id) " +
          "AND NOT EXISTS (SELECT 1 FROM remote_outbox o WHERE o.to_seat = remote_seats.id)",
        server,
      );
    });
  }

  /** Quên một host không còn ghế nào được nhớ. `false`: còn dòng ghế trỏ về nó, nên tên của nó còn được cần. */
  forgetHost(server: string): boolean {
    return this.sql.run("DELETE FROM remote_hosts WHERE server = ?1 AND NOT EXISTS (SELECT 1 FROM remote_seats s WHERE s.server = ?1)", server) === 1;
  }

  seat(id: number): RemoteSeatRow | null {
    const row = this.sql.get("SELECT * FROM remote_seats WHERE id = ?", id);
    return row ? toSeat(row) : null;
  }

  seatOf(ledger: string, seat: string): RemoteSeatRow | null {
    const row = this.sql.get("SELECT * FROM remote_seats WHERE ledger = ? AND seat = ?", ledger, seat);
    return row ? toSeat(row) : null;
  }

  /** Ghế của một vai đang có trong danh bạ của các máy khác, theo host rồi theo tên. */
  listedSeats(role: string): RemoteSeatRow[] {
    return this.sql.all("SELECT * FROM remote_seats WHERE listed = 1 AND role = ? ORDER BY server, handle", role).map(toSeat);
  }

  /**
   * Một ghế vừa thấy qua một bản ghi mà không có trong danh bạ: ghi lại để thư của nó có người gửi. Không đổi `listed`, và không
   * đổi tên hay vai của một ghế đang trong danh bạ: danh bạ là nguồn của hai thứ đó.
   */
  metSeat(entry: { server: string; ledger: string; seat: string; handle: string; role: string }): RemoteSeatRow {
    this.sql.run(
      "INSERT INTO remote_seats (server, ledger, seat, handle, role, writes, listed) VALUES (?1, ?2, ?3, ?4, ?5, 1, 0) ON CONFLICT(ledger, seat) DO UPDATE SET server = ?1, handle = ?4, role = ?5 WHERE listed = 0",
      entry.server,
      entry.ledger,
      entry.seat,
      entry.handle,
      entry.role,
    );
    return this.seatOf(entry.ledger, entry.seat) as RemoteSeatRow;
  }

  // --- Gửi đi ---

  /** Xếp một bản ghi gửi sang máy khác. `sender`: ghế gửi của một thư, để nối nó sau thư liền trước của chính ghế đó tới cùng nơi. */
  queue(entry: { kind: RemoteKind; toSeat: number; mailId: number; sender: SessionId | null }): RemoteOutRow {
    return this.sql.transaction(() => {
      const before =
        entry.sender === null
          ? undefined
          : this.sql.get(
              "SELECT o.id FROM remote_outbox o JOIN mail m ON m.id = o.mail_id WHERE o.to_seat = ? AND o.state = 'queued' AND o.kind = 'peer' AND m.sender_id = ? ORDER BY o.id DESC LIMIT 1",
              entry.toSeat,
              entry.sender,
            );
      const id = this.sql.insert(
        "INSERT INTO remote_outbox (kind, to_seat, mail_id, after_id, state, created_at) VALUES (?, ?, ?, ?, 'queued', ?)",
        entry.kind,
        entry.toSeat,
        entry.mailId,
        (before?.id as number | undefined) ?? null,
        this.sql.now(),
      );
      return this.out(id) as RemoteOutRow;
    });
  }

  out(id: number): RemoteOutRow | null {
    const row = this.sql.get("SELECT * FROM remote_outbox WHERE id = ?", id);
    return row ? toOut(row) : null;
  }

  /** Dòng gửi đi mang một thư của một ghế ở đây. */
  outOf(mailId: number): RemoteOutRow | null {
    const row = this.sql.get("SELECT * FROM remote_outbox WHERE mail_id = ? AND kind = 'peer'", mailId);
    return row ? toOut(row) : null;
  }

  /** Mọi bản ghi chưa có câu trả lời, cũ trước. */
  queued(): RemoteOutRow[] {
    return this.sql.all("SELECT * FROM remote_outbox WHERE state = 'queued' ORDER BY id").map(toOut);
  }

  /** Thư của một ghế đang chờ câu trả lời của một ghế ở máy khác, cũ trước. */
  queuedFrom(sender: SessionId, toSeat: number): Array<{ id: number; body: string }> {
    return this.sql
      .all("SELECT o.id, m.body FROM remote_outbox o JOIN mail m ON m.id = o.mail_id WHERE o.to_seat = ? AND o.state = 'queued' AND o.kind = 'peer' AND m.sender_id = ? ORDER BY o.id", toSeat, sender)
      .map((row) => ({ id: row.id as number, body: row.body as string }));
  }

  /** Ghi câu trả lời của máy kia. `false`: bản ghi đã có câu trả lời từ trước, không gì đổi. */
  settle(id: number, state: RemoteAnswer, reason: string | null): boolean {
    return this.sql.run("UPDATE remote_outbox SET state = ?, reason = ?, settled_at = ? WHERE id = ? AND state = 'queued'", state, reason, this.sql.now(), id) === 1;
  }

  /** Thư đã chờ từ trước `before` mà ghế gửi chưa được báo. */
  overdue(before: number): RemoteOutRow[] {
    return this.sql.all("SELECT * FROM remote_outbox WHERE state = 'queued' AND kind = 'peer' AND noticed_at IS NULL AND created_at < ? ORDER BY id", before).map(toOut);
  }

  noticed(id: number): void {
    this.sql.run("UPDATE remote_outbox SET noticed_at = ? WHERE id = ? AND noticed_at IS NULL", this.sql.now(), id);
  }

  // --- Nhận về ---

  received(origin: string, originId: number): RemoteInRow | null {
    const row = this.sql.get("SELECT * FROM remote_inbox WHERE origin = ? AND origin_id = ?", origin, originId);
    return row ? toIn(row) : null;
  }

  receive(entry: { origin: string; originId: number; hash: string; state: RemoteAnswer; reason: string | null; mailId: number | null }): RemoteInRow {
    this.sql.run(
      "INSERT INTO remote_inbox (origin, origin_id, hash, state, reason, mail_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      entry.origin,
      entry.originId,
      entry.hash,
      entry.state,
      entry.reason,
      entry.mailId,
      this.sql.now(),
    );
    return this.received(entry.origin, entry.originId) as RemoteInRow;
  }

  /** Câu trả lời cho một bản ghi vừa phải viết lại vào hộp thư: quãng giữ nó ở đó tính lại từ bây giờ. */
  answeredAgain(origin: string, originId: number): void {
    this.sql.run("UPDATE remote_inbox SET at = ? WHERE origin = ? AND origin_id = ?", this.sql.now(), origin, originId);
  }

  /** Bản ghi gốc (của máy kia) đã mang một thư tới đây. */
  originOf(mailId: number): RemoteInRow | null {
    const row = this.sql.get("SELECT * FROM remote_inbox WHERE mail_id = ?", mailId);
    return row ? toIn(row) : null;
  }

  /** Mỗi host: số ghế đang trong danh bạ của nó, và số bản ghi máy này gửi nó mà chưa có câu trả lời. */
  tally(): Map<string, { seats: number; queued: number }> {
    const tally = new Map<string, { seats: number; queued: number }>();
    const at = (server: string) => tally.get(server) ?? (tally.set(server, { seats: 0, queued: 0 }).get(server) as { seats: number; queued: number });
    for (const row of this.sql.all("SELECT server, COUNT(*) AS n FROM remote_seats WHERE listed = 1 GROUP BY server")) at(row.server as string).seats = row.n as number;
    for (const row of this.sql.all("SELECT s.server AS server, COUNT(*) AS n FROM remote_outbox o JOIN remote_seats s ON s.id = o.to_seat WHERE o.state = 'queued' GROUP BY s.server")) at(row.server as string).queued = row.n as number;
    return tally;
  }

  counts(): { hosts: number; seats: number; queued: number; received: number } {
    const count = (sql: string) => (this.sql.get(sql)?.n as number | undefined) ?? 0;
    return {
      hosts: count("SELECT COUNT(*) AS n FROM remote_hosts"),
      seats: count("SELECT COUNT(*) AS n FROM remote_seats"),
      queued: count("SELECT COUNT(*) AS n FROM remote_outbox WHERE state = 'queued'"),
      received: count("SELECT COUNT(*) AS n FROM remote_inbox"),
    };
  }
}

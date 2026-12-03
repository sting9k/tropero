import { asSessionId, type HostSessionId, type SessionId } from "@tropero/core";
import type { Sql } from "./work.ts";

/**
 * Một phiên host người tự mở mà tropero đã gắn tool (D121). `sessionId` là id tropero giữ chỗ cho nó: token của phiên trỏ vào id đó,
 * còn dòng `sessions` chỉ có từ lời gọi tool đầu tiên (D122). `generation` tăng mỗi lần id giữ chỗ được thay, vì ghế cũ đã đóng hoặc
 * đã sang một phiên host khác: token của một đời không bao giờ mở được ghế của đời khác.
 */
export interface AttachedRow {
  host: string;
  hostSessionId: HostSessionId;
  sessionId: SessionId;
  generation: number;
  /** Provider như host gọi lúc mở phiên, ví dụ `claude`. Provider và model đầy đủ được đọc từ host lúc nhận phiên về. */
  provider: string;
  cwd: string;
  /** Lần mở gần nhất của phiên host này. */
  attachedAt: number;
}

type Row = Record<string, unknown>;

const toAttached = (row: Row): AttachedRow => ({
  host: row.host as string,
  hostSessionId: row.host_session_id as HostSessionId,
  sessionId: asSessionId(row.session_id as string),
  generation: row.generation as number,
  provider: row.provider as string,
  cwd: row.cwd as string,
  attachedAt: row.attached_at as number,
});

/** Các phiên mở tay đã được gắn tool (G12). */
export class AttachedStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  of(host: string, hostSessionId: HostSessionId): AttachedRow | null {
    const row = this.sql.get("SELECT * FROM attached_sessions WHERE host = ? AND host_session_id = ?", host, hostSessionId);
    return row ? toAttached(row) : null;
  }

  /** Phiên mở tay đang giữ chỗ id này. */
  bySession(sessionId: SessionId): AttachedRow | null {
    const row = this.sql.get("SELECT * FROM attached_sessions WHERE session_id = ?", sessionId);
    return row ? toAttached(row) : null;
  }

  /** Ghi một lần mở: dòng mới, hoặc dòng cũ với id giữ chỗ, thư mục và mốc thời gian của lần này. */
  put(input: Omit<AttachedRow, "attachedAt">): AttachedRow {
    this.sql.run(
      "INSERT INTO attached_sessions (host, host_session_id, session_id, generation, provider, cwd, attached_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(host, host_session_id) DO UPDATE SET session_id = excluded.session_id, generation = excluded.generation, provider = excluded.provider, cwd = excluded.cwd, attached_at = excluded.attached_at",
      input.host,
      input.hostSessionId,
      input.sessionId,
      input.generation,
      input.provider,
      input.cwd,
      this.sql.now(),
    );
    return this.of(input.host, input.hostSessionId) as AttachedRow;
  }

  /**
   * Bỏ các phiên mở tay chưa từng gọi tool nào của tropero và không được mở lại từ `before`, cùng token của chúng. Phiên đã thành
   * ghế thì dòng của nó ở lại: nó cho biết ghế đó đến từ đâu. Trả về số dòng đã bỏ.
   */
  prune(before: number): number {
    return this.sql.transaction(() => {
      const stale = "SELECT session_id FROM attached_sessions WHERE attached_at < ?1 AND session_id NOT IN (SELECT id FROM sessions)";
      this.sql.run(`DELETE FROM tokens WHERE session_id IN (${stale})`, before);
      return this.sql.run("DELETE FROM attached_sessions WHERE attached_at < ?1 AND session_id NOT IN (SELECT id FROM sessions)", before);
    });
  }
}

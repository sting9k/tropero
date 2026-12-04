import { asSessionId, type HostSessionId, type SessionId } from "@tropero/core";
import type { Sql } from "./work.ts";

/**
 * A host session the person opened that tropero gave tools to (D121). `sessionId` is the id reserved for it: the session's token points there,
 * and the `sessions` row exists only from the first tool call (D122). `generation` grows each time the reserved id is replaced because the old
 * seat closed or moved to another host session: a token of one generation never opens the seat of another.
 */
export interface AttachedRow {
  host: string;
  hostSessionId: HostSessionId;
  sessionId: SessionId;
  generation: number;
  provider: string;
  cwd: string;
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

export class AttachedStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  of(host: string, hostSessionId: HostSessionId): AttachedRow | null {
    const row = this.sql.get("SELECT * FROM attached_sessions WHERE host = ? AND host_session_id = ?", host, hostSessionId);
    return row ? toAttached(row) : null;
  }

  bySession(sessionId: SessionId): AttachedRow | null {
    const row = this.sql.get("SELECT * FROM attached_sessions WHERE session_id = ?", sessionId);
    return row ? toAttached(row) : null;
  }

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
   * Removes hand-opened sessions that never called a tropero tool and were not opened again since `before`, with their tokens.
   * A session that became a seat keeps its row: it tells where the seat came from.
   */
  prune(before: number): number {
    return this.sql.transaction(() => {
      const stale = "SELECT session_id FROM attached_sessions WHERE attached_at < ?1 AND session_id NOT IN (SELECT id FROM sessions)";
      this.sql.run(`DELETE FROM tokens WHERE session_id IN (${stale})`, before);
      return this.sql.run("DELETE FROM attached_sessions WHERE attached_at < ?1 AND session_id NOT IN (SELECT id FROM sessions)", before);
    });
  }
}

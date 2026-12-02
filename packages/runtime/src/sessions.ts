import { TroperoError, toTroperoError, type HostSessionId, type SessionId } from "@tropero/core";
import type { HostAdapter, SessionSpec } from "@tropero/host";
import type { Ledger, LeadMode, SessionKind, SessionRole, SessionRow } from "@tropero/ledger";

/** Nhãn trên phiên host để tìm lại nó khi tropero chết giữa lúc tạo phiên. */
export const OPERATION_LABEL = "tropero.op";
export const CREATE_SESSION = "create_session";

export interface TrackedSessionMeta {
  role: SessionRole;
  kind?: SessionKind;
  definition?: string | null;
  ownerId?: SessionId;
  /** Id cấp trước, ví dụ để cấp token cho phiên trước khi nó tồn tại. */
  id?: SessionId;
  handle?: string | null;
  mode?: LeadMode | null;
  definitionHash?: string | null;
  /**
   * Khi tropero chết giữa lúc tạo phiên và bộ đối soát tìm thấy phiên trên host:
   * `adopt` (mặc định) nhận phiên về; `discard` dừng nó, vì người gọi chưa từng được báo thành công.
   */
  recovery?: "adopt" | "discard";
  /** Chạy trong cùng giao dịch ghi phiên, ví dụ để ghi yêu cầu giao việc. Ném lỗi thì phiên bị dừng. */
  onCommit?: (row: SessionRow) => void;
}

/** Ý định ghi trước khi chạm vào host; đủ để dựng lại bản ghi phiên. */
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
  mode?: LeadMode | null;
  definitionHash?: string | null;
  recovery?: "adopt" | "discard";
}

/** Tạo phiên theo ba bước: ghi ý định → tạo trên host → ghi phiên và quan hệ sở hữu trong một giao dịch. */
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
    ...(meta.mode ? { mode: meta.mode } : {}),
    ...(meta.definitionHash ? { definitionHash: meta.definitionHash } : {}),
    ...(meta.recovery ? { recovery: meta.recovery } : {}),
  };
  const operation = ledger.beginOperation(CREATE_SESSION, intent);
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
      meta.onCommit?.(row);
      ledger.settleOperation(operation.id, "committed", row.id);
      return ledger.getSession(row.id) as SessionRow;
    });
  } catch (error) {
    // Phiên đã có trên host nhưng không ghi được vào sổ cái: dừng nó để không để lại phiên mồ côi.
    const failure = toTroperoError(error, "runtime.createTrackedSession");
    let rolledBack = false;
    try {
      await host.terminate(hostSession.id);
      rollBack(error);
      rolledBack = true;
    } catch {
      // Ý định còn mở; bộ đối soát sẽ xử lý phiên này.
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
}

/** Ghi phiên và quan hệ sở hữu từ một ý định. Gọi trong giao dịch. */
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

/** Dừng hẳn một phiên. Đóng trong sổ cái trước, để bộ theo dõi không hiểu nhầm thành mất lượt. */
export async function terminateTrackedSession(deps: { host: HostAdapter; ledger: Ledger }, id: SessionId): Promise<void> {
  const row = deps.ledger.getSession(id);
  if (!row) return;
  deps.ledger.transaction(() => {
    deps.ledger.closeSession(id);
    deps.ledger.closeOwnership(id);
  });
  await deps.host.terminate(row.hostSessionId);
}

/** Nối sự kiện của host vào sổ cái. */
export function attachTracker(host: HostAdapter, ledger: Ledger): () => void {
  const hostName = host.info().host;
  return host.subscribe((event) => {
    if (event.type === "session") {
      const row = ledger.findSessionByHost(hostName, event.session.id);
      if (!row || row.closedAt !== null) return;
      const status = event.session.status;
      ledger.transaction(() => {
        ledger.recordObservation(row.id, status);
        // `running` → `closed` không kèm sự kiện lượt: Claude khi daemon khởi động lại.
        if (row.turnState === "running" && status === "closed") {
          ledger.setTurnState(row.id, "idle");
          ledger.flagAttention(row.id, "turn_lost", "session closed without a turn-ended event");
        }
      });
    } else if (event.type === "turn_ended") {
      const row = ledger.findSessionByHost(hostName, event.sessionId);
      if (!row || row.closedAt !== null) return;
      const outcome = event.outcome;
      ledger.transaction(() => {
        ledger.setTurnState(row.id, "idle");
        // Pi báo `failed` khi daemon khởi động lại.
        if (outcome.kind === "failed") ledger.flagAttention(row.id, "turn_failed", outcome.error);
      });
    }
  });
}

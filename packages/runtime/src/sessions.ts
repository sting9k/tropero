import { TroperoError, isTroperoError, toTroperoError, type HostSessionId, type OperationId, type SessionId } from "@tropero/core";
import type { HostAdapter, HostSession, SessionSpec } from "@tropero/host";
import type { Ledger, LeadMode, SessionKind, SessionRole, SessionRow } from "@tropero/ledger";

/** Nhãn trên phiên host để tìm lại nó khi tropero chết giữa lúc tạo phiên. */
export const OPERATION_LABEL = "tropero.op";
export const CREATE_SESSION = "create_session";
export const RENEW_SESSION = "renew_session";

/**
 * Ý định mà chính tiến trình này đang thực hiện dở. Bộ đối soát bỏ qua chúng: một lần nối lại host giữa lúc tạo phiên
 * không phải là tiến trình chết giữa chừng, và phiên host vừa tạo không phải phiên mồ côi.
 */
const inFlight = new Set<OperationId>();
export const isInFlight = (id: OperationId): boolean => inFlight.has(id);

/**
 * Phiên đang được tạo trên một host, và lượt hỏng của những phiên host mà sổ cái chưa biết trong quãng đó. Host báo lượt mở hỏng
 * (hết quota, mất đăng nhập) có khi trước cả lúc lời gọi tạo phiên trả về: sự kiện tới trước dòng phiên, và không được phát lại.
 * Dòng phiên ghi xong thì nhận cờ của lượt hỏng đó. Không phiên nào còn đang tạo thì bảng trống.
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
    /** Chạy trong giao dịch ghi phiên. */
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
  /** Id cấp trước, ví dụ để cấp token cho phiên trước khi nó tồn tại. */
  id?: SessionId;
  handle?: string | null;
  /** Dự án của một ghế (D57). */
  project?: string | null;
  mode?: LeadMode | null;
  definitionHash?: string | null;
  /**
   * Khi tropero chết giữa lúc tạo phiên và bộ đối soát tìm thấy phiên trên host:
   * `adopt` (mặc định) nhận phiên về; `discard` dừng nó, vì người gọi chưa từng được báo thành công.
   */
  recovery?: "adopt" | "discard";
  /** Chạy trong cùng giao dịch ghi phiên, ví dụ để ghi yêu cầu giao việc. Ném lỗi thì phiên bị dừng. `live`: phiên host vừa tạo. */
  onCommit?: (row: SessionRow, live: HostSession) => void;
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
  project?: string | null;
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
  } finally {
    inFlight.delete(operation.id);
    arrival.done();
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

/** Ý định đổi phiên host của một phiên đang mở. Chỉ dấu băm của token mới được ghi lại. */
export interface RenewSessionIntent {
  host: string;
  sessionId: SessionId;
  /** Phiên host mà phiên đang trỏ vào lúc ghi ý định. */
  from: HostSessionId;
  mode: LeadMode | null;
  definitionHash: string | null;
  tokenHash: string | null;
}

/**
 * Đổi phiên host của một phiên đang mở (D50): ghi ý định → tạo phiên host mới → một giao dịch chuyển phiên sang nó → dừng phiên host cũ.
 * Lỗi trước bước chuyển thì không có gì đổi. Đã chuyển mà chưa dừng được phiên cũ thì ý định còn mở, và bộ đối soát dừng nó sau.
 */
export async function renewTrackedSession(
  deps: { host: HostAdapter; ledger: Ledger },
  row: SessionRow,
  spec: SessionSpec,
  /**
   * `onMove`: chạy trong cùng giao dịch chuyển phiên; `live`: phiên host mới. `refusal`: hỏi trong chính giao dịch đó, ngay trước
   * khi chuyển; trả về một lỗi thì phiên không được chuyển, phiên host mới bị dừng, và lỗi đó được ném.
   */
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
      // Phiên host thừa (cũ hoặc mới) chưa dừng được: ý định còn mở, bộ đối soát sẽ dừng nó.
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

/** Phiên đã không còn trên host thì việc cần làm với nó coi như xong. */
async function unlessGone(step: Promise<void>): Promise<void> {
  try {
    await step;
  } catch (error) {
    if (!(isTroperoError(error) && error.category === "target_not_found")) throw error;
  }
}

/**
 * Kết thúc một ý định đổi phiên, lúc vừa làm xong hoặc sau khi tiến trình chết giữa chừng. Phiên đã chuyển sang phiên host mới
 * thì cắt các phiên con khỏi phiên cũ rồi dừng phiên cũ; chưa chuyển thì dừng phiên mới (`created`, nếu host đã tạo) và thu hồi token của nó.
 * Trả về phiên đã chuyển hay chưa. Ném lỗi khi phiên host thừa chưa dừng được: ý định còn mở để thử lại.
 */
export async function settleRenewal(deps: { host: HostAdapter; ledger: Ledger }, operationId: OperationId, intent: RenewSessionIntent, created: HostSessionId | null): Promise<boolean> {
  const { host, ledger } = deps;
  const moved = (ledger.getSession(intent.sessionId)?.hostSessionId ?? intent.from) !== intent.from;
  const leftover = moved ? intent.from : created;
  if (moved) {
    // Host dừng một phiên thì dừng luôn các phiên mở dưới nó (D54): agent của phiên cũ phải được cắt ra trước, kẻo chết theo.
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
      const outcome = event.outcome;
      if (!row) {
        const arrival = arrivals.get(host);
        if (outcome.kind === "failed" && arrival && arrival.pending > 0) arrival.failed.set(event.sessionId, outcome.error);
        return;
      }
      if (row.closedAt !== null) return;
      ledger.transaction(() => {
        ledger.setTurnState(row.id, "idle");
        // Pi báo `failed` khi daemon khởi động lại.
        if (outcome.kind === "failed") ledger.flagAttention(row.id, "turn_failed", outcome.error);
      });
    }
  });
}

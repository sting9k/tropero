import { isTroperoError, type HostSessionId, type OperationId, type SessionId } from "@tropero/core";
import type { HostAdapter, HostSession } from "@tropero/host";
import type { Ledger } from "@tropero/ledger";
import type { FlushReport, Outbox } from "./outbox.ts";
import { CREATE_SESSION, OPERATION_LABEL, RENEW_SESSION, insertFromIntent, isInFlight, settleRenewal, type CreateSessionIntent, type RenewSessionIntent } from "./sessions.ts";

export interface ReconcileReport {
  /** `false`: host đang mất kết nối, không có gì được đối soát. */
  ran: boolean;
  /**
   * `discarded`: phiên tìm thấy trên host nhưng bị dừng, vì người gọi chưa từng được báo thành công.
   * Ý định đổi phiên: `adopted` là phiên đã chuyển sang phiên host mới (phiên cũ bị dừng), `rolledBack` là chưa chuyển (phiên mới bị dừng).
   */
  operations: { adopted: OperationId[]; rolledBack: OperationId[]; discarded: OperationId[]; unresolved: OperationId[] };
  sessions: {
    /** Đang chạy một lượt, giờ `closed` mà không có sự kiện kết thúc. */
    lost: SessionId[];
    /** Lượt kết thúc lúc tropero không nghe. */
    endedUnobserved: SessionId[];
    /** Có trong sổ cái nhưng không còn trên host. */
    missing: SessionId[];
    checked: number;
  };
  /** Phiên trên host mang nhãn của tropero nhưng không có trong sổ cái. */
  unknownHostSessions: HostSessionId[];
  outbox: FlushReport;
}

const emptyFlush = (): FlushReport => ({ confirmed: [], resent: [], failed: [], deferred: [], stalled: [] });

/** Đưa sổ cái về khớp với host. Chạy lúc khởi động và sau mỗi lần nối lại. */
export class Reconciler {
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly outbox: Outbox;

  constructor(deps: { host: HostAdapter; ledger: Ledger; outbox: Outbox }) {
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.outbox = deps.outbox;
  }

  async run(): Promise<ReconcileReport> {
    const report: ReconcileReport = {
      ran: false,
      operations: { adopted: [], rolledBack: [], discarded: [], unresolved: [] },
      sessions: { lost: [], endedUnobserved: [], missing: [], checked: 0 },
      unknownHostSessions: [],
      outbox: emptyFlush(),
    };
    if (!this.host.isConnected()) return report;

    let hostSessions: HostSession[];
    try {
      hostSessions = await this.host.listSessions();
    } catch (error) {
      if (isTroperoError(error) && error.category === "host_unavailable") return report;
      throw error;
    }
    report.ran = true;
    const hostName = this.host.info().host;

    await this.recoverOperations(hostSessions, report);
    await this.checkSessions(hostName, report);

    for (const hostSession of hostSessions) {
      if (hostSession.labels[OPERATION_LABEL] && !this.ledger.findSessionByHost(hostName, hostSession.id)) {
        report.unknownHostSessions.push(hostSession.id);
      }
    }
    report.outbox = await this.outbox.flush();
    return report;
  }

  /** Ý định tạo phiên còn dở: thấy phiên trên host thì nhận về (hoặc dừng, tuỳ `recovery`), không thấy thì huỷ. */
  private async recoverOperations(hostSessions: HostSession[], report: ReconcileReport): Promise<void> {
    for (const operation of this.ledger.openOperations()) {
      if (isInFlight(operation.id)) continue;
      const labelled = hostSessions.find((candidate) => candidate.labels[OPERATION_LABEL] === operation.id);
      if (operation.kind === RENEW_SESSION) {
        try {
          const moved = await settleRenewal({ host: this.host, ledger: this.ledger }, operation.id, operation.payload as RenewSessionIntent, labelled?.id ?? null);
          (moved ? report.operations.adopted : report.operations.rolledBack).push(operation.id);
        } catch {
          report.operations.unresolved.push(operation.id);
        }
        continue;
      }
      if (operation.kind !== CREATE_SESSION) {
        report.operations.unresolved.push(operation.id);
        continue;
      }
      const intent = operation.payload as CreateSessionIntent;
      const hostSession = labelled;
      const rollBack = (outcome: string) =>
        this.ledger.transaction(() => {
          this.ledger.settleOperation(operation.id, "rolled_back", outcome);
          if (intent.sessionId) this.ledger.revokeTokens(intent.sessionId);
        });
      if (!hostSession) {
        rollBack("no matching session on the host");
        report.operations.rolledBack.push(operation.id);
        continue;
      }
      if (intent.recovery === "discard" && !this.ledger.findSessionByHost(intent.host, hostSession.id)) {
        try {
          await this.host.terminate(hostSession.id);
        } catch {
          report.operations.unresolved.push(operation.id);
          continue;
        }
        rollBack("session discarded: its creation was never acknowledged");
        report.operations.discarded.push(operation.id);
        continue;
      }
      this.ledger.transaction(() => {
        const existing = this.ledger.findSessionByHost(intent.host, hostSession.id);
        const row = existing ?? insertFromIntent(this.ledger, intent, hostSession.id);
        this.ledger.recordObservation(row.id, hostSession.status);
        this.ledger.settleOperation(operation.id, "committed", row.id);
      });
      report.operations.adopted.push(operation.id);
    }
  }

  private async checkSessions(hostName: string, report: ReconcileReport): Promise<void> {
    for (const row of this.ledger.listOpenSessions()) {
      if (row.host !== hostName) continue;
      let hostSession: HostSession | null;
      try {
        hostSession = await this.host.getSession(row.hostSessionId);
      } catch (error) {
        if (isTroperoError(error) && error.category === "host_unavailable") continue;
        throw error;
      }
      report.sessions.checked++;
      const wasRunning = row.turnState === "running";
      if (!hostSession) {
        this.ledger.transaction(() => {
          this.ledger.recordObservation(row.id, "absent");
          this.ledger.setTurnState(row.id, "idle");
          this.ledger.flagAttention(row.id, "session_missing", wasRunning ? "session vanished during a turn" : "session is gone from the host");
        });
        report.sessions.missing.push(row.id);
        continue;
      }
      const status = hostSession.status;
      this.ledger.transaction(() => {
        this.ledger.recordObservation(row.id, status);
        if (!wasRunning || status === "running" || status === "initializing") return;
        this.ledger.setTurnState(row.id, "idle");
        if (status === "closed") {
          this.ledger.flagAttention(row.id, "turn_lost", "session closed without a turn-ended event");
          report.sessions.lost.push(row.id);
        } else {
          this.ledger.flagAttention(row.id, "turn_ended_unobserved", "the turn ended while tropero was not listening");
          report.sessions.endedUnobserved.push(row.id);
        }
      });
    }
  }
}

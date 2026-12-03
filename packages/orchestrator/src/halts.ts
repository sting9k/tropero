import { TroperoError, isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { ApprovalRow, Ledger, OperationRow, ResultRow, SeatRole, SessionRow } from "@tropero/ledger";
import { SEAT_TITLE, describeAge, haltNotice, plural, quoteAgentText, staffHaltedMessage, staffResumedMessage } from "./messages.ts";
import type { Performed, RequestKind } from "./requests.ts";
import { staffOf, supervisorOf } from "./supervision.ts";
import type { HaltNode, HaltReport, ResumeReport, StopReport } from "./types.ts";

/** Loại thao tác trong sổ cái: một lần dừng đang được làm. Còn mở lúc khởi động thì được làm nốt. */
export const HALT = "halt_seats";
export const HALT_NOTICE_KIND = "halt_notice";
export const STAFF_HALT_KIND = "staff_halt";
export const STAFF_RESUME_KIND = "staff_resume";
export const STOP_KIND = "stop_hierarchy";
/** Lý do ghi trong kết quả của một agent bị dừng (như `tropero stop`), và của các agent nó đã giao, bị dừng theo nó. */
const STOPPED = ["stopped", "owner_ended"] as const;
/** Số lượt quét lại phạm vi: một ghế đang mở dở lúc lệnh dừng tới thì bị dừng ở lượt sau. */
const ROUNDS = 3;

/** Phạm vi của một lần dừng (D102). `target`: một ghế và mọi ghế dưới nó. `staff`: mọi ghế dưới Chief. `all`: mọi ghế. */
export type HaltScope = { scope: "target"; seat: SessionId } | { scope: "staff" } | { scope: "all" };

/** Việc một Chief xin: phạm vi, tên ghế đích lúc xin, và lý do của nó, nguyên văn. */
export interface StopPayload {
  scope: HaltScope["scope"];
  seat: SessionId | null;
  handle: string | null;
  reason: string;
}

/** Phạm vi mà một lời xin nói tới. */
export const scopeOf = (payload: Pick<StopPayload, "scope" | "seat">): HaltScope => (payload.scope === "target" ? { scope: "target", seat: payload.seat as SessionId } : { scope: payload.scope });

const handleOf = (seat: SessionRow) => seat.handle ?? seat.id;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Phạm vi, như một cụm danh từ. Ví dụ: `manager-1 and every session under it`. */
export function describeScope(payload: Pick<StopPayload, "scope" | "handle">): string {
  if (payload.scope === "target") return `${payload.handle} and every session under it`;
  return payload.scope === "staff" ? "every session under the Chief" : "every session, the Chief included";
}

/** Báo cáo của một lần dừng, mỗi ghế một dòng. `forUser`: người gõ lệnh đọc; nếu không thì là ghế đã xin. */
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

/** Ý định của một lần dừng, ghi trong `operations` trước khi chạm host. */
type HaltIntent = { seats: SessionId[]; asker: SessionId | null; operation: string };

/**
 * Dừng và cho chạy lại các ghế (D102). Một ghế bị dừng mang mốc `haltedAt` trong sổ cái: cửa nhận lời gọi tool, hộp thư đi, hàng
 * xét lần nộp và vòng xét kết quả đều hỏi mốc đó, nên không gì trong cây của ghế chạy cho tới khi người gỡ nó. Không gì bị xoá.
 */
export class Halts {
  private readonly deps: {
    host: HostAdapter;
    ledger: Ledger;
    clock: Clock;
    /** Dừng hẳn từng agent đang làm của một ghế, cùng cây con của nó. */
    stopAgents(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>>;
    /** Dừng các lệnh cổng đang chạy cho cây của những ghế này. */
    stopGates(seats: readonly SessionRow[]): void;
    refOf(result: ResultRow): string;
    touch(id: SessionId): void;
    /** Xếp một vòng quét đầy đủ: thứ được giữ cho các ghế vừa chạy lại đi tiếp. */
    wake(): void;
    onError(error: unknown): void;
  };
  /** Thao tác dừng đang chạy trong tiến trình này: vòng xử lý không làm nốt chúng lần nữa. */
  private readonly active = new Set<string>();
  /** Lượt làm nốt đang chạy ở nền. */
  private recovering: Promise<void> | null = null;

  constructor(deps: Halts["deps"]) {
    this.deps = deps;
  }

  /** Ghế gốc đang bị dừng của cây chứa phiên này; `null`: cây chạy bình thường. Đọc lại từ sổ cái ở mỗi lần hỏi. */
  haltOf(session: Pick<SessionRow, "id" | "role" | "treeId">): SessionRow | null {
    const root = this.deps.ledger.getSession(session.role === "agent" ? session.treeId : session.id);
    return root && root.haltedAt !== null && root.closedAt === null ? root : null;
  }

  /** Lời từ chối cho một lời gọi tool từ một cây đang bị dừng, hoặc `null`. */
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

  /** Các ghế đang mở trong một phạm vi, cấp trên trước cấp dưới. */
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
   * Dừng mọi ghế trong phạm vi. Mỗi lượt: ghi mốc cho các ghế và ghi ý định trong cùng một giao dịch, rồi huỷ lượt đang chạy
   * của mọi phiên và mọi lệnh cổng (nhanh: từ đây không token nào chảy nữa), rồi dừng hẳn agent của từng ghế, con trước cha.
   * `since`: ghế bị dừng từ mốc này trở đi được tính là do lần này dừng. `asker`: ghế đã xin, nó nhận báo cáo theo đường khác.
   */
  async halt(scope: HaltScope, by: { since: number; asker: SessionId | null; operation: string }): Promise<HaltReport> {
    const { ledger } = this.deps;
    // Dừng tất cả cũng dừng thứ chưa mở (D119): từ đây không trigger nào tự mở ghế, cho tới khi người cho chạy lại tất cả.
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
      // Ghế vừa bị đóng trong lúc dừng: không còn gì để báo về nó.
      if (!now || now.closedAt !== null || now.haltedAt === null) return [];
      const stopped = ledger.resultsEndedIn(seat.id, STOPPED, now.haltedAt).map((result) => handleOf(ledger.getSession(result.sessionId) as SessionRow));
      return [{ handle: handleOf(seat), role: seat.role as SeatRole, state: now.haltedAt >= by.since ? "halted" : "already_halted", turnKept, stopped, running }];
    });
    return { nodes };
  }

  /** Làm phần chạm host của một lần dừng đã ghi ý định. Chạy lại nhiều lần là vô hại: lượt đã huỷ và agent đã dừng thì bỏ qua. */
  private async carry(intent: OperationRow): Promise<{ turnKept: Map<SessionId, string>; running: Map<SessionId, string[]> }> {
    const { ledger, host } = this.deps;
    const payload = intent.payload as HaltIntent;
    const turnKept = new Map<SessionId, string>();
    const running = new Map<SessionId, string[]>();
    this.active.add(intent.id);
    try {
      // Ghế vừa bị đóng thì không còn gì để dừng, và các bước dưới đây tự bỏ qua nó. Ghế không thể đã chạy lại: ý định còn mở.
      const seats = payload.seats.flatMap((id) => ledger.getSession(id) ?? []);
      this.deps.stopGates(seats);
      const cancel = async (session: SessionRow) => {
        try {
          await host.cancelTurn(session.hostSessionId);
        } catch (error) {
          // Phiên host không còn: không có lượt nào để huỷ. Báo cáo chỉ đọc mục của ghế; agent còn chạy thì bước dừng hẳn bên dưới báo.
          if (!(isTroperoError(error) && error.category === "target_not_found")) turnKept.set(session.id, messageOf(error));
        }
      };
      await Promise.all(seats.flatMap((seat) => ledger.sessionsOfTree(seat.id).filter((session) => session.closedAt === null)).map(cancel));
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
      // Một giao dịch: hoặc ý định đã khép và mọi ghế đã có tin, hoặc chưa gì cả và lần khởi động sau làm lại.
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
   * Viết tin cho từng ghế vừa bị dừng (nó nằm trong hộp thư đi, bị giữ như mọi tin của ghế đó, tới khi người cho chạy lại), và
   * cho cấp trên còn chạy của các ghế đứng đầu phạm vi. Gọi trong giao dịch khép ý định. Trả về các ghế vừa được viết cho.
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
      // Tin kể các agent của chính ghế: phần của agent lồng bên dưới đã được gắn vào kết quả của chủ nó.
      const stopped = ledger
        .resultsEndedIn(seat.id, STOPPED, seat.haltedAt)
        .filter((result) => ledger.getRequest(result.requestId)?.ownerId === seat.id)
        .map((result) => ({ agent: handleOf(ledger.getSession(result.sessionId) as SessionRow), ref: this.deps.refOf(result) }));
      const body = haltNotice({ at: seat.haltedAt, stopped, running: running.get(seat.id) ?? [] });
      // Ghế đã bị dừng từ trước và tin còn chờ nó: một tin là đủ, viết lại để nó kể đúng điều còn lại sau lần dừng mới nhất.
      const waiting = ledger.messagesTo(seat.id, HALT_NOTICE_KIND, seat.haltedAt).at(-1);
      if (waiting) {
        ledger.rewriteMessage(waiting.id, body);
        continue;
      }
      ledger.enqueueMessage({ recipientId: seat.id, kind: HALT_NOTICE_KIND, body, behavior: "queue", refId: null });
      const boss = supervisorOf(seat, open);
      // Cấp trên nằm trong phạm vi thì đã mang mốc dừng: `open` được đọc sau khi mốc được ghi.
      if (boss && boss.haltedAt === null && boss.id !== asker) byBoss.set(boss.id, [...(byBoss.get(boss.id) ?? []), seat]);
    }
    for (const [boss, staff] of byBoss) {
      ledger.enqueueMessage({ recipientId: boss, kind: STAFF_HALT_KIND, body: staffHaltedMessage({ staff: staff.map(handleOf), below: this.below(staff, inScope) }), behavior: "queue", refId: null });
      told.push(boss);
    }
    return told;
  }

  /** Số ghế trong `among` nằm dưới các ghế `tops`. */
  private below(tops: SessionRow[], among: ReadonlySet<SessionId>): number {
    return tops.reduce((count, top) => count + this.seatsIn({ scope: "target", seat: top.id }).filter((seat) => seat.id !== top.id && among.has(seat.id)).length, 0);
  }

  /**
   * Ở mỗi vòng quét đầy đủ, kể cả vòng đầu sau khi khởi động: lần dừng mà tiến trình trước bỏ dở được làm nốt, không nút nào bị bỏ
   * sót. Chạy ở nền, vì việc dừng agent tự xếp hàng sau vòng xử lý: vòng xử lý mà đứng chờ nó thì cả hai chờ nhau mãi.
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
   * Cho chạy lại: một ghế cùng mọi ghế đang bị dừng dưới nó, hoặc mọi ghế đang bị dừng. Chỉ lệnh của người gọi tới đây. Tin đã
   * viết lúc dừng và mọi thứ được giữ từ đó tới ghế ngay sau khi mốc được gỡ.
   */
  resume(target: { seat: SessionId } | { all: true }, operation: string): ResumeReport {
    const { ledger } = this.deps;
    const refuse = (message: string, nextAction: string, category: "invalid_request" | "agent_busy" = "invalid_request") => new TroperoError({ category, operation, message, nextAction });
    const seats = ("all" in target ? this.seatsIn({ scope: "all" }) : this.seatsIn({ scope: "target", seat: target.seat })).filter((seat) => seat.haltedAt !== null);
    // Mốc của lần dừng tất cả chỉ được gỡ khi lệnh này thật sự cho chạy lại: một lệnh bị từ chối không được để trigger tự chạy.
    const mark = "all" in target && haltedAll(ledger);
    if (seats.length === 0) {
      // Mọi ghế bị dừng đã được đóng hoặc cho chạy lại từng cái: chỉ còn mốc của lần dừng tất cả để gỡ.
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
    // Lần dừng còn dở, kể cả lần mà tiến trình trước bỏ lại: tin của các ghế chưa được viết, nên chưa cho chạy lại được.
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
        // Cấp trên còn chạy lúc ghế bị dừng thì đã đọc, hoặc đã tự xin, lần dừng đó, nên phải biết lần dừng đã hết: nó đang chạy,
        // hoặc chính nó bị dừng sau ghế (`open` được đọc trước khi mốc được gỡ, nên ghế cùng đợt còn mang mốc). Tin cho một cấp
        // trên còn bị dừng được giữ như mọi tin của nó, và tới sau tin nói nó đã bị dừng.
        if (boss && (boss.haltedAt === null || boss.haltedAt > (seat.haltedAt as number))) byBoss.set(boss.id, [...(byBoss.get(boss.id) ?? []), seat]);
      }
      for (const [boss, staff] of byBoss) {
        ledger.enqueueMessage({ recipientId: boss, kind: STAFF_RESUME_KIND, body: staffResumedMessage({ staff: staff.map(handleOf), below: this.below(staff, resumed) }), behavior: "queue", refId: null });
      }
    });
    // Một vòng quét đầy đủ: tin viết lúc dừng, rồi mọi thứ được giữ từ đó, tới từng ghế; lần nộp và nhóm ứng viên được xét tiếp.
    this.deps.wake();
    return { resumed: seats.map(handleOf) };
  }
}

/** Mốc trong sổ cái của lần `halt --all` gần nhất chưa được gỡ bằng `resume --all` (D119). */
const HALT_ALL_KEY = "halt.all";
export const haltedAll = (ledger: Ledger): boolean => (ledger.getConfig(HALT_ALL_KEY) ?? "") !== "";

/** Nội dung của mục duyệt cho một lời xin dừng: phạm vi lúc này, do tropero đọc, và lý do của ghế xin, ghi rõ là lời của nó. */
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

/** Loại mục duyệt `stop_hierarchy`: một Chief xin dừng, người duyệt một phạm vi, tropero dừng mọi thứ trong phạm vi lúc đó. */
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

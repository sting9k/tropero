import { TroperoError, type SessionId } from "@tropero/core";
import type { ApprovalRow, Ledger } from "@tropero/ledger";
import type { Decision, InboxItem } from "./types.ts";

export interface DecideInput {
  id: number;
  approve: boolean;
  confirm?: string | null;
  yes?: boolean;
  /** Lời người gõ kèm một lời từ chối (`tropero deny 4 "<why>"`). */
  note?: string | null;
}

/** Một loại việc chỉ người quyết được: cách nó hiện ra trong hàng chờ, và điều xảy ra khi người quyết. */
export interface ApprovalHandler {
  item(approval: ApprovalRow): InboxItem;
  /** Quyết định của người về một mục đang mở. Loại tự ghi trạng thái của mục, và xét lại mọi thứ ngay trước khi làm (D95). */
  decide(approval: ApprovalRow, input: DecideInput): Promise<Decision>;
}

/**
 * Hàng chờ duyệt (D73, D103): một chỗ đặt mục, một chỗ quyết, cho mọi loại. Chỉ lệnh của người tới được `decide`: không tool nào
 * của một phiên gọi nó.
 */
export class Approvals {
  private readonly handlers = new Map<string, ApprovalHandler>();
  /** `lapse`: chuyển các mục đã quá hạn sang `expired` và báo bên xin; gọi trước mỗi quyết định, để một mục quá hạn không được duyệt. */
  private readonly deps: { ledger: Ledger; callHuman(): void; lapse(): void };

  constructor(deps: Approvals["deps"]) {
    this.deps = deps;
  }

  register(kind: string, handler: ApprovalHandler): void {
    this.handlers.set(kind, handler);
  }

  /**
   * Đặt một mục chờ người duyệt và gọi người. Một mục nói về đúng một nội dung và không đổi sau khi viết (D95): nội dung đã khác
   * thì mục cũ bị rút và một mục mới, mang số mới, được đặt, nên lệnh duyệt gõ theo nội dung cũ không còn trúng gì.
   * `alongside`: điều bên xin ghi trong cùng giao dịch với mục.
   */
  put(
    input: { kind: string; project: string | null; subject: string; askedBy: SessionId | null; body: string; confirm: string | null; intentId?: number | null; payload?: unknown; expiresAt?: number | null },
    alongside: () => void = () => {},
  ): ApprovalRow {
    const store = this.deps.ledger.work;
    const approval = this.deps.ledger.transaction(() => {
      alongside();
      const waiting = store.openApprovalFor(input.kind, input.subject);
      if (waiting && waiting.body !== input.body) store.decideApproval(waiting.id, "canceled", "tropero", "what was asked has changed");
      return store.askApproval(input);
    });
    this.deps.callHuman();
    return approval;
  }

  /** Các mục đang chờ, dưới dạng mục của `tropero inbox`. */
  items(): InboxItem[] {
    return this.deps.ledger.work.openApprovals().flatMap((approval) => this.handlers.get(approval.kind)?.item(approval) ?? []);
  }

  async decide(input: DecideInput): Promise<Decision> {
    const operation = "orchestrator.decide";
    // Hạn của một mục không chờ vòng quét: vòng đó có thể chưa chạy (vừa khởi động, host đang mất kết nối).
    this.deps.lapse();
    const found = this.deps.ledger.work.getApproval(input.id);
    if (!found) {
      throw new TroperoError({ category: "target_not_found", operation, message: `Nothing numbered ${input.id} is waiting for your approval.`, nextAction: 'Run "tropero inbox" to see what is waiting.' });
    }
    if (found.state !== "open") {
      // Việc đã duyệt có thể còn đang chạy sau khi lệnh duyệt trả về: hỏi lại số của mục là cách người xem kết cục.
      const outcome = found.state !== "approved" || found.payload === null ? "" : found.finishedAt === null ? ", and tropero is still doing it" : `: ${found.outcome}`;
      throw new TroperoError({ category: "invalid_request", operation, message: `Item ${input.id} was already ${found.state}${outcome}${outcome.endsWith(".") ? "" : "."}`, nextAction: 'Run "tropero inbox" to see what is still waiting.' });
    }
    const handler = this.handlers.get(found.kind);
    if (!handler) throw new TroperoError({ category: "internal_failure", operation, message: `Item ${input.id} is of a kind this version of tropero cannot decide: ${found.kind}.` });
    return handler.decide(found, input);
  }
}

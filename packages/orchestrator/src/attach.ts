import { createHmac } from "node:crypto";
import { TroperoError, newSessionId, type HostSessionId, type SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { AttachedRow, Ledger, SessionRow } from "@tropero/ledger";
import { attachedPrompt } from "./messages.ts";

/** Một phiên vừa được mở trên host mà không qua tropero. `provider`: tên host gọi, ví dụ `claude`. */
export interface AttachInput {
  session: string;
  provider: string;
  cwd: string;
}

/** Gắn tool cho phiên đó bằng gì, hoặc vì sao không gắn. `why` là cho log và kiểm thử: không ai chờ câu này. */
export type AttachReply = { attach: true; url: string; token: string; prompt: string } | { attach: false; why: string };

/**
 * Phiên người tự mở trong app của host (D121, D122). Lúc mở, nó được gắn tool của tropero và chưa là gì trong sổ cái ngoài một
 * dòng giữ chỗ. Lời gọi tool đầu tiên nhận nó về thành một Lead, và từ đó nó như mọi Lead khác.
 */
export class Attachments {
  private readonly deps: {
    host: HostAdapter;
    ledger: Ledger;
    mcpUrl: string | null;
    /** Provider mà phiên mở tay được gắn tool, theo tên host gọi. Rỗng: không gắn cho phiên nào. */
    providers: readonly string[];
    /** Khoá để suy ra token của phiên mở tay. Nó nằm ngoài sổ cái: đọc được sổ cái không cho ai một token nào. */
    secret: string;
    /** Điều ngăn tropero nhận thêm một phiên lúc này (ngày đã hết trần, người đã dừng mọi phiên): ném lỗi nói điều đó. */
    admit(operation: string): void;
    /** Dự án của một thư mục, và dấu cấu hình của một Lead mở tay ở đó. */
    describe(cwd: string): { project: string; definitionHash: string };
    adopted(seat: SessionRow): void;
  };
  /** Lần nhận về đang chạy của từng phiên: hai lời gọi tool đầu tiên tới sát nhau cùng chờ một lần. */
  private readonly adopting = new Map<SessionId, Promise<SessionRow>>();
  /** Phiên vừa thành Lead mà chưa được báo tên của nó. */
  private readonly unnamed = new Set<SessionId>();

  constructor(deps: Attachments["deps"]) {
    this.deps = deps;
  }

  /**
   * Token của một phiên mở tay: suy ra từ id của nó, nên lần mở nào của cùng phiên cũng nhận đúng một chuỗi, và host không coi
   * cấu hình của phiên là đã đổi. Sổ cái chỉ giữ dấu băm của nó, như mọi token.
   */
  private tokenOf(row: AttachedRow): string {
    return `trp_${createHmac("sha256", this.deps.secret).update(`${row.host}\n${row.hostSessionId}\n${row.generation}`).digest("base64url")}`;
  }

  /** Có gắn tool cho phiên vừa mở này không, và gắn bằng gì (D121). Không chạm host: lần mở phiên của người đang chờ câu trả lời. */
  attach(input: AttachInput): AttachReply {
    const { host, ledger, mcpUrl, providers } = this.deps;
    const provider = input.provider.split("/")[0] ?? "";
    if (mcpUrl === null) return { attach: false, why: "tropero serves no tools" };
    if (!providers.includes(provider)) return { attach: false, why: `attach.providers does not list ${provider}` };
    // Provider không nhận MCP thì host từ chối cả lần mở phiên.
    if (!host.capabilities(provider).mcpServers) return { attach: false, why: `${provider} takes no tools on this host` };
    const hostName = host.info().host;
    const hostSessionId = input.session as HostSessionId;
    const before = ledger.attached.of(hostName, hostSessionId);
    const known = ledger.findSessionByHost(hostName, hostSessionId);
    // Phiên tropero tự mở đã mang tool của nó. Phiên của một ghế đã đóng thì không quay lại: người đã cho ghế đó nghỉ.
    if (known && known.id !== before?.sessionId) return { attach: false, why: "tropero opened this session" };
    if (known && known.closedAt !== null) return { attach: false, why: `${known.handle ?? "its seat"} is closed` };
    // Ghế của lần gắn trước đã sang một phiên host khác (`tropero renew`): phiên này bắt đầu lại, với id và token của một đời mới.
    const moved = before !== null && known === null && ledger.getSession(before.sessionId) !== null;
    // Token của đời trước không cần thu hồi ở đây: lần đổi phiên đã bỏ mọi token của ghế.
    const row = ledger.transaction(() => {
      const row = ledger.attached.put({
        host: hostName,
        hostSessionId,
        sessionId: before && !moved ? before.sessionId : newSessionId(),
        generation: before ? before.generation + (moved ? 1 : 0) : 1,
        provider,
        cwd: input.cwd,
      });
      ledger.bindToken(this.tokenOf(row), row.sessionId);
      return row;
    });
    return { attach: true, url: mcpUrl, token: this.tokenOf(row), prompt: attachedPrompt() };
  }

  /** Phiên mở tay đang giữ id này mà chưa thành ghế. */
  pending(caller: SessionId): AttachedRow | null {
    const { ledger } = this.deps;
    const row = ledger.attached.bySession(caller);
    return row && ledger.getSession(caller) === null ? row : null;
  }

  /** Nhận một phiên mở tay về thành một Lead ở lời gọi tool đầu tiên của nó (D122). */
  adopt(pending: AttachedRow): Promise<SessionRow> {
    const running = this.adopting.get(pending.sessionId);
    if (running) return running;
    const work = this.adoptOnce(pending).finally(() => this.adopting.delete(pending.sessionId));
    this.adopting.set(pending.sessionId, work);
    return work;
  }

  private async adoptOnce(pending: AttachedRow): Promise<SessionRow> {
    const operation = "attach.adopt";
    const { host, ledger } = this.deps;
    this.deps.admit(operation);
    const live = await host.getSession(pending.hostSessionId);
    if (!live || live.archived) {
      throw new TroperoError({ category: "target_not_found", operation, message: "The agent host no longer has this session, so tropero cannot make it a Lead.", nextAction: "Carry on without tropero tools." });
    }
    const { project, definitionHash } = this.deps.describe(live.cwd);
    // Trong lúc chờ host, người có thể đã dừng mọi phiên, hoặc ngày đã chạm trần.
    this.deps.admit(operation);
    const seat = ledger.transaction(() => {
      // Trong lúc chờ host, dòng giữ chỗ có thể đã bị dọn (`prune`), và token của nó đi theo.
      if (ledger.attached.bySession(pending.sessionId) === null) {
        throw new TroperoError({ category: "not_authorized", operation, message: "tropero no longer holds this session: it went unused for longer than finished work is kept.", nextAction: "Carry on without tropero tools. They work again once the user opens this session again in the Paseo app." });
      }
      const row = ledger.insertSession({
        id: pending.sessionId,
        host: pending.host,
        hostSessionId: pending.hostSessionId,
        provider: live.provider,
        role: "lead",
        cwd: live.cwd,
        handle: `lead-${ledger.nextSequence("handle:lead")}`,
        mode: "flexible",
        definitionHash,
        project,
      });
      ledger.recordObservation(row.id, live.status);
      // Provider chỉ báo tổng của phiên: token người đã dùng trước lúc này không tính vào cây của Lead.
      if (live.usage && host.capabilities(row.provider).usage === "session") {
        ledger.setUsageMark(row.id, { tokens: (live.usage.inputTokens ?? 0) + (live.usage.outputTokens ?? 0), cacheTokens: live.usage.cachedInputTokens ?? 0 });
      }
      // Workspace của phiên này là của người: tropero không đặt tên cho nó (D99 chỉ nói về workspace tropero mở).
      ledger.noteWorkspace(row.id, null);
      return ledger.getSession(row.id) as SessionRow;
    });
    this.unnamed.add(seat.id);
    this.deps.adopted(seat);
    return seat;
  }

  /** Câu báo cho một phiên rằng nó vừa thành Lead và mang tên gì. Mỗi phiên nghe một lần, kèm kết quả của lời gọi đã làm điều đó. */
  greeting(seat: SessionRow): string | null {
    if (!this.unnamed.delete(seat.id)) return null;
    return `This session is now ${seat.handle}, a Lead in tropero. The user finds it under that name in "tropero status".`;
  }

  /** Ghế đã đóng: nó không còn chờ nghe tên. */
  closed(seat: SessionId): void {
    this.unnamed.delete(seat);
  }

  /** Số mục đang giữ trong bộ nhớ. */
  get counts(): { adopting: number; unnamedLeads: number } {
    return { adopting: this.adopting.size, unnamedLeads: this.unnamed.size };
  }

  /** Ghế này còn đang ở phiên mà người tự mở, tức ở một workspace của người. */
  handOpened(seat: SessionRow): boolean {
    return this.deps.ledger.attached.bySession(seat.id)?.hostSessionId === seat.hostSessionId;
  }

  /** Bỏ các phiên mở tay chưa từng gọi tool và không được mở lại từ `before`. Phiên như vậy mà còn chạy thì mất tool tới lần mở kế tiếp. */
  prune(before: number): number {
    return this.deps.ledger.attached.prune(before);
  }
}

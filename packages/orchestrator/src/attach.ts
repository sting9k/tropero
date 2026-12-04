import { createHmac } from "node:crypto";
import { TroperoError, newSessionId, type HostSessionId, type SessionId } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { AttachedRow, Ledger, SessionRow } from "@tropero/ledger";
import { attachedPrompt } from "./messages.ts";

export interface AttachInput {
  session: string;
  provider: string;
  cwd: string;
}

export type AttachReply = { attach: true; url: string; token: string; prompt: string } | { attach: false; why: string };

/**
 * A session the user opened in the host's app (D121, D122). At open it gets tropero's tools and is nothing in the ledger but a
 * placeholder row. Its first tool call adopts it as a Lead; from then on it is like any other Lead.
 */
export class Attachments {
  private readonly deps: {
    host: HostAdapter;
    ledger: Ledger;
    mcpUrl: string | null;
    providers: readonly string[];
    /** Outside the ledger: reading the ledger gives nobody a token. */
    secret: string;
    admit(operation: string): void;
    describe(cwd: string): { project: string; definitionHash: string };
    adopted(seat: SessionRow): void;
  };
  /** Two first tool calls arriving close together wait on the same adoption. */
  private readonly adopting = new Map<SessionId, Promise<SessionRow>>();
  private readonly unnamed = new Set<SessionId>();

  constructor(deps: Attachments["deps"]) {
    this.deps = deps;
  }

  /**
   * Derived from the session id, so every open of the same session gets the same string and the host does not see the session's
   * config as changed. The ledger keeps only its hash, like every token.
   */
  private tokenOf(row: AttachedRow): string {
    return `trp_${createHmac("sha256", this.deps.secret).update(`${row.host}\n${row.hostSessionId}\n${row.generation}`).digest("base64url")}`;
  }

  /** Does not touch the host: the user's session open is waiting for this answer. */
  attach(input: AttachInput): AttachReply {
    const { host, ledger, mcpUrl, providers } = this.deps;
    const provider = input.provider.split("/")[0] ?? "";
    if (mcpUrl === null) return { attach: false, why: "tropero serves no tools" };
    if (!providers.includes(provider)) return { attach: false, why: `attach.providers does not list ${provider}` };
    // A provider without MCP: the host would refuse the whole session open.
    if (!host.capabilities(provider).mcpServers) return { attach: false, why: `${provider} takes no tools on this host` };
    const hostName = host.info().host;
    const hostSessionId = input.session as HostSessionId;
    const before = ledger.attached.of(hostName, hostSessionId);
    const known = ledger.findSessionByHost(hostName, hostSessionId);
    // Sessions tropero opened already carry its tools. A closed seat's session does not come back: the user retired that seat.
    if (known && known.id !== before?.sessionId) return { attach: false, why: "tropero opened this session" };
    if (known && known.closedAt !== null) return { attach: false, why: `${known.handle ?? "its seat"} is closed` };
    // The seat of the earlier attach moved to another host session (`tropero renew`): this session starts over, with the id and token
    // of a new life.
    const moved = before !== null && known === null && ledger.getSession(before.sessionId) !== null;
    // The earlier life's token needs no revoking here: the renew already dropped every token of the seat.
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

  pending(caller: SessionId): AttachedRow | null {
    const { ledger } = this.deps;
    const row = ledger.attached.bySession(caller);
    return row && ledger.getSession(caller) === null ? row : null;
  }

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
    // While waiting for the host the user may have stopped every session, or the day may have hit its cap.
    this.deps.admit(operation);
    const seat = ledger.transaction(() => {
      // While waiting for the host the placeholder row may have been pruned, and its token with it.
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
      // The provider only reports session totals: tokens used before now do not count toward the Lead's tree.
      if (live.usage && host.capabilities(row.provider).usage === "session") {
        ledger.setUsageMark(row.id, { tokens: (live.usage.inputTokens ?? 0) + (live.usage.outputTokens ?? 0), cacheTokens: live.usage.cachedInputTokens ?? 0 });
      }
      // This session's workspace belongs to the user: tropero does not name it (D99 only covers workspaces tropero opens).
      ledger.noteWorkspace(row.id, null);
      return ledger.getSession(row.id) as SessionRow;
    });
    this.unnamed.add(seat.id);
    this.deps.adopted(seat);
    return seat;
  }

  /** Each session hears it once, with the result of the call that made it a Lead. */
  greeting(seat: SessionRow): string | null {
    if (!this.unnamed.delete(seat.id)) return null;
    return `This session is now ${seat.handle}, a Lead in tropero. The user finds it under that name in "tropero status".`;
  }

  closed(seat: SessionId): void {
    this.unnamed.delete(seat);
  }

  get counts(): { adopting: number; unnamedLeads: number } {
    return { adopting: this.adopting.size, unnamedLeads: this.unnamed.size };
  }

  handOpened(seat: SessionRow): boolean {
    return this.deps.ledger.attached.bySession(seat.id)?.hostSessionId === seat.hostSessionId;
  }

  /** A session like that which is still running loses its tools until it is opened again. */
  prune(before: number): number {
    return this.deps.ledger.attached.prune(before);
  }
}

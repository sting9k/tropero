import { TroperoError, type Clock, type SessionId, type ToolDefinition } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { Ledger, NoticeRow, RequestRow, SeatRole, SessionRole, SessionRow } from "@tropero/ledger";
import type { TreeBudgets } from "./budget.ts";
import { plural, type NoticeView } from "./messages.ts";
import type { RootHealth } from "./root-health.ts";
import { staffOf, supervisorOf } from "./supervision.ts";
import type { AgentState, AgentView, DayBudgetView, EnvironmentProject, InboxItem, TreeNodeView, TreeView } from "./types.ts";

export interface ViewDeps {
  host: HostAdapter;
  ledger: Ledger;
  clock: Clock;
  budgets: TreeBudgets;
  roots: RootHealth;
  hasTools(provider: string): boolean;
  toolsFor(id: SessionId): ToolDefinition[];
  approvals(): InboxItem[];
  asks(): InboxItem[];
  day(): InboxItem[];
  triggers(): InboxItem[];
}

/**
 * Seats by project (D58): the Chief first; then each project by its earliest seat, Manager before its Leads. Open order is kept
 * within each group.
 */
function byProject(roots: SessionRow[]): SessionRow[] {
  const rank = (seat: SessionRow) => (seat.role === "chief" ? 0 : seat.role === "manager" ? 1 : 2);
  const projects = [...new Set(roots.filter((seat) => seat.role !== "chief").map((seat) => seat.project))];
  const group = (seat: SessionRow) => (seat.role === "chief" ? -1 : projects.indexOf(seat.project));
  return roots.map((seat, index) => ({ seat, index })).sort((a, b) => group(a.seat) - group(b.seat) || rank(a.seat) - rank(b.seat) || a.index - b.index).map((entry) => entry.seat);
}

/**
 * What the user can do with every session at once (D128): the plugin shows a button only for what is listed here.
 * For example, after `tropero halt --all` with a daily limit set: `["resume_all", "raise_day"]`.
 */
export function overviewActs(trees: TreeView[], stoppedAll: boolean, day: DayBudgetView): string[] {
  const seats = trees.flatMap((tree) => (tree.nodes[0] && tree.nodes[0].state !== "closed" ? [tree.nodes[0]] : []));
  const halted = seats.filter((seat) => seat.state === "halted").length;
  return [
    ...(stoppedAll && halted === seats.length ? [] : ["halt_all"]),
    ...(trees.some((tree) => tree.role === "chief" && tree.staff.length > 0) ? ["halt_staff"] : []),
    ...(stoppedAll || halted > 0 ? ["resume_all"] : []),
    ...(day.limit !== null ? ["raise_day"] : []),
  ];
}

/**
 * What the user can do with one project (D128): any of `trust`, `untrust`, `lead`, `manager`, `chief`, `types` (read its agent
 * types). A project has one Manager and there is one Chief, so those are listed only while the place is free. For example a trusted
 * repository with a Manager, while a Chief is open: `["untrust", "lead", "types"]`.
 */
export function projectActs(project: Pick<EnvironmentProject, "kind" | "trusted" | "seats">, chief: boolean): string[] {
  if (project.kind === "missing") return [];
  return [project.trusted ? "untrust" : "trust", "lead", ...(project.seats.some((seat) => seat.role === "manager") ? [] : ["manager"]), ...(chief ? [] : ["chief"]), "types"];
}

export class Views {
  private readonly deps: ViewDeps;
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly clock: Clock;

  constructor(deps: ViewDeps) {
    this.deps = deps;
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.clock = deps.clock;
  }

  listAgents(callerId: SessionId): AgentView[] {
    const connected = this.host.isConnected();
    const now = this.clock.now();
    const views: AgentView[] = [];
    for (const childId of this.ledger.childrenOf(callerId)) {
      const child = this.ledger.getSession(childId);
      const request = this.ledger.latestRequestFor(childId);
      if (!child || child.closedAt !== null || !request) continue;
      const question = this.ledger.openQuestion(childId);
      views.push({
        handle: child.handle ?? child.id,
        definition: child.definition,
        provider: child.provider,
        title: request.title ?? "",
        state: this.stateOf(child, request, question, connected),
        ageMs: now - (question?.createdAt ?? request.taskAt),
        ...(question ? { question: question.body } : {}),
        ...(request.state !== "accepted" && this.ledger.work.contestOfRequest(request.id)?.state === "open" ? { compared: true as const } : {}),
      });
    }
    return views;
  }

  private stateOf(agent: SessionRow, request: RequestRow, question: NoticeRow | null, connected: boolean): AgentState {
    if (request.state !== "accepted") return "settling";
    if (question) return "blocked";
    if (agent.attention === "turn_lost" || agent.attention === "session_missing") return "lost";
    if (!connected) return "unknown";
    return this.openAgents(agent.id).length > 0 ? "waiting" : "working";
  }

  openAgents(ownerId: SessionId): Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> {
    const open: Array<{ id: SessionId; handle: string; title: string; blocked: boolean }> = [];
    for (const childId of this.ledger.childrenOf(ownerId)) {
      const request = this.ledger.openRequestOf(childId);
      if (!request) continue;
      open.push({
        id: childId,
        handle: this.ledger.getSession(childId)?.handle ?? childId,
        title: request.title ?? "",
        blocked: this.ledger.openQuestion(childId) !== null,
      });
    }
    return open;
  }

  trees(options: { root?: string; closed?: boolean } = {}): TreeView[] {
    let roots: SessionRow[];
    if (options.root === undefined) {
      // A tree with any open session is printed, even when its root session is closed.
      const ids = new Set(this.ledger.listOpenSessions().map((session) => session.treeId));
      roots = byProject([...ids].flatMap((id) => this.ledger.getSession(id) ?? []));
    } else {
      const named = this.ledger.findSessionByHandle(options.root);
      const root = named && this.ledger.getSession(named.treeId);
      if (!root) {
        throw new TroperoError({ category: "invalid_request", operation: "orchestrator.trees", message: `No session is called "${options.root}".`, nextAction: 'Run "tropero status" to see the sessions.' });
      }
      roots = [root];
    }
    const connected = this.host.isConnected();
    const now = this.clock.now();
    const seats = this.ledger.openSeats();
    const alerts = new Map<SessionId, string[]>();
    for (const item of this.ledger.openLadder()) if (item.kind === "alert") alerts.set(item.sessionId, [...(alerts.get(item.sessionId) ?? []), item.subject ?? "alert"]);

    return roots.map((root) => {
      const shown = (options.closed ? this.ledger.sessionsOfTree(root.id) : this.ledger.openSessionsOfTree(root.id)).filter((session) => session.id !== root.id);
      const ids = new Set<SessionId>([root.id, ...shown.map((session) => session.id)]);
      const children = new Map<SessionId, SessionRow[]>();
      for (const session of shown) {
        // When the owner is closed and not printed, this session hangs under the nearest printed ancestor: a running agent never
        // disappears from the tree.
        let owner = this.ledger.everOwnerOf(session.id);
        while (owner && !ids.has(owner)) owner = this.ledger.everOwnerOf(owner);
        children.set(owner ?? root.id, [...(children.get(owner ?? root.id) ?? []), session]);
      }
      const nodes: TreeNodeView[] = [];
      const visit = (session: SessionRow, depth: number): void => {
        const open = session.closedAt === null;
        const request = session.role === "agent" ? this.ledger.latestRequestFor(session.id) : null;
        const question = open ? this.ledger.openQuestion(session.id) : null;
        nodes.push({
          handle: session.handle ?? session.id,
          role: session.role,
          definition: session.definition,
          provider: session.provider,
          depth,
          owner: session.id === root.id ? null : (this.ledger.getSession(this.ledger.everOwnerOf(session.id) ?? root.id)?.handle ?? null),
          // A seat the user stopped (D102): the host state says nothing, since nothing in its tree runs.
          state: !open ? "closed" : request ? this.stateOf(session, request, question, connected) : session.haltedAt !== null ? "halted" : (session.attention ?? session.observedStatus ?? "unknown"),
          title: request?.title ?? null,
          ageMs: open && request ? now - request.taskAt : null,
          turns: session.turns,
          tokens: session.tokens,
          cacheTokens: session.cacheTokens,
          writes: open && request?.state === "accepted" ? (request.brief?.writes ?? null) : null,
          question: question?.body ?? null,
          alerts: alerts.get(session.id) ?? [],
          hostSessionId: session.hostSessionId,
          definitionHash: session.definitionHash,
          toolTokens: !open ? null : this.deps.hasTools(session.provider) ? Math.ceil(JSON.stringify(this.deps.toolsFor(session.id)).length / 4) : 0,
          acts: !open ? [] : session.id === root.id ? this.seatActs(session, budget.limit !== null) : this.ledger.openRequestOf(session.id) === null ? [] : [...(request?.state === "accepted" ? ["steer"] : []), "stop"],
        });
        for (const child of children.get(session.id) ?? []) visit(child, depth + 1);
      };
      const tree = this.ledger.getTree(root.id);
      const budget = this.deps.budgets.view(tree);
      visit(root, 0);
      const { turns, tokens, cacheTokens, nudges, rejections, alerts: alerted, budgetStops, reanchors } = tree;
      const seated = root.closedAt === null;
      return {
        root: root.handle ?? root.id,
        role: root.role as SeatRole,
        project: root.project,
        supervisor: seated ? (supervisorOf(root, seats)?.handle ?? null) : null,
        staff: seated ? staffOf(root, seats).map((seat) => seat.handle ?? seat.id) : [],
        mode: root.mode,
        generation: root.generation,
        cwd: root.cwd,
        nodes,
        total: { turns, tokens, cacheTokens },
        budget,
        counters: { nudges, rejections, alerts: alerted, budgetStops, reanchors },
      };
    });
  }

  /** A halted seat can only be resumed or closed: renewing it is refused until then (D102). */
  private seatActs(seat: SessionRow, limited: boolean): string[] {
    if (seat.haltedAt !== null) return ["resume", "close"];
    return ["renew", "halt", ...(this.openAgents(seat.id).length > 0 ? ["stop_agents"] : []), ...(limited ? ["raise"] : []), "close"];
  }

  /**
   * The user's queue (D39): open questions and alerts, trees near or at their token cap, and approval items (D73). Items that need
   * the user (`needsYou`) first, oldest first; items still with an agent's owner after them.
   */
  inbox(): InboxItem[] {
    const items: InboxItem[] = [];
    for (const tree of this.ledger.flaggedTrees()) {
      const root = this.ledger.getSession(tree.id);
      // With the root session closed nobody can assign more: that tree's cap is no longer a decision to make.
      if (root && root.closedAt === null) items.push(this.deps.budgets.item(root, tree));
    }
    for (const root of this.ledger.renewAdvised()) items.push(this.deps.roots.item(root));
    for (const item of this.ledger.openLadder()) items.push(this.ladderItem(item));
    items.push(...this.deps.day(), ...this.deps.approvals(), ...this.deps.asks(), ...this.deps.triggers());
    return items.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || a.since - b.since);
  }

  ladderItem(item: NoticeRow): InboxItem {
    const session = this.ledger.getSession(item.sessionId);
    const handle = session?.handle ?? item.sessionId;
    const owner = this.ledger.getSession(item.ownerId)?.handle ?? null;
    const asked = item.kind !== "alert";
    const needsYou = item.humanAt !== null;
    const told = `Delivered to ${owner ?? "its owner"}${item.reminders > 0 ? ` and repeated ${plural(item.reminders, "time", "times")}` : ""}`;
    const stop = `tropero stop ${handle}`;
    return {
      kind: asked ? "question" : "alert",
      key: `notice:${item.id}`,
      subject: item.subject,
      session: handle,
      tree: (session && this.ledger.getSession(session.treeId)?.handle) ?? handle,
      owner,
      title: this.ledger.getRequest(item.requestId)?.title ?? "",
      what: asked ? `${handle} is waiting for an answer${owner ? ` from ${owner}` : ""}` : `An alert about ${handle} (${item.subject ?? "alert"}) is open`,
      text: item.body,
      done: needsYou
        ? `${told}; nobody ${asked ? "answered" : "acted on it"}, and no level is left below you.`
        : `${told}${item.escalations > 0 ? ", then raised above it" : ""}. It reaches you only if nobody below deals with it.`,
      // An alert tropero wrote: it cannot be answered, only looked at and handled.
      next: asked ? [`tropero answer ${handle} "<your answer>"`, stop] : [...(owner ? [`tropero call ${owner} inspect_agent '{"agent":"${handle}"}'`] : []), stop],
      since: item.createdAt,
      waitingMs: this.clock.now() - item.createdAt,
      needsYou,
      act: asked ? { kind: "answer", agent: handle } : null,
    };
  }

  notice(notice: NoticeRow, recipientId: SessionId): NoticeView {
    const session = this.ledger.getSession(notice.sessionId);
    const view: NoticeView = {
      kind: notice.kind,
      handle: session?.handle ?? notice.sessionId,
      definition: session?.definition ?? null,
      title: this.ledger.getRequest(notice.requestId)?.title ?? "",
      body: notice.body,
      ...(notice.subject ? { subject: notice.subject } : {}),
    };
    if ((notice.kind === "question" || notice.kind === "alert") && notice.reminders > 0) return { ...view, reminders: notice.reminders, waitingMs: this.clock.now() - notice.createdAt };
    if (notice.kind !== "escalation") return view;
    // The recipient only controls its direct agents: find that agent on the path up from the agent in question.
    const open = notice.subject ? this.ledger.openAlert(notice.sessionId, notice.subject) : this.ledger.openQuestion(notice.sessionId);
    let via = this.ledger.ownerOf(notice.sessionId);
    while (via && this.ledger.ownerOf(via) !== recipientId) via = this.ledger.ownerOf(via);
    return {
      ...view,
      waitingMs: this.clock.now() - (open?.createdAt ?? notice.createdAt),
      owner: this.ledger.getSession(this.ledger.ownerOf(notice.sessionId) ?? notice.sessionId)?.handle ?? "its owner",
      via: via ? (this.ledger.getSession(via)?.handle ?? via) : "",
    };
  }
}

import { TroperoError, type Clock, type SessionId, type ToolDefinition } from "@tropero/core";
import type { HostAdapter } from "@tropero/host";
import type { Ledger, NoticeRow, RequestRow, SeatRole, SessionRole, SessionRow } from "@tropero/ledger";
import type { TreeBudgets } from "./budget.ts";
import { plural, type NoticeView } from "./messages.ts";
import type { RootHealth } from "./root-health.ts";
import { staffOf, supervisorOf } from "./supervision.ts";
import type { AgentState, AgentView, InboxItem, TreeNodeView, TreeView } from "./types.ts";

export interface ViewDeps {
  host: HostAdapter;
  ledger: Ledger;
  clock: Clock;
  budgets: TreeBudgets;
  roots: RootHealth;
  hasTools(provider: string): boolean;
  toolsFor(id: SessionId): ToolDefinition[];
  /** Các mục đang chờ người duyệt (D73). */
  approvals(): InboxItem[];
  /** Câu hỏi các ghế giám sát đang chờ người trả lời (D104). */
  asks(): InboxItem[];
  /** Mục của trần token theo ngày, khi hôm nay đã gần chạm hoặc đã chạm (D107). */
  day(): InboxItem[];
  /** Sự kiện từ ngoài mà một nguồn trigger đã không làm gì (D115). */
  triggers(): InboxItem[];
}

/**
 * Xếp các ghế theo dự án (D58): Chief trước; rồi từng dự án theo ghế mở sớm nhất của nó, Manager đứng trước các Lead.
 * Thứ tự mở được giữ trong từng nhóm.
 */
function byProject(roots: SessionRow[]): SessionRow[] {
  const rank = (seat: SessionRow) => (seat.role === "chief" ? 0 : seat.role === "manager" ? 1 : 2);
  const projects = [...new Set(roots.filter((seat) => seat.role !== "chief").map((seat) => seat.project))];
  const group = (seat: SessionRow) => (seat.role === "chief" ? -1 : projects.indexOf(seat.project));
  return roots.map((seat, index) => ({ seat, index })).sort((a, b) => group(a.seat) - group(b.seat) || rank(a.seat) - rank(b.seat) || a.index - b.index).map((entry) => entry.seat);
}

/** Các khung nhìn chỉ đọc trên sổ cái: agent của một chủ, cây cho người đứng ngoài, và hàng chờ của người dùng. */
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

  /** Các agent đang làm việc cho `callerId`, đang chờ trả lời, hoặc đang chờ giao kết quả. */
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

  /** Agent của một chủ còn nhiệm vụ đang mở. `blocked`: đang chờ chủ trả lời. */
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

  /**
   * Khung nhìn của người đứng ngoài: mỗi cây một mục, từng phiên kèm trạng thái, việc đang làm và mức đã dùng.
   * `root`: chỉ cây chứa phiên mang tên này (kể cả cây đã đóng). `closed`: kể cả các phiên đã đóng, cho thống kê.
   */
  trees(options: { root?: string; closed?: boolean } = {}): TreeView[] {
    let roots: SessionRow[];
    if (options.root === undefined) {
      // Cây nào còn một phiên mở thì được in, kể cả khi phiên gốc của nó đã đóng.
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
        // Chủ đã đóng và không được in thì phiên này treo dưới tổ tiên gần nhất còn in: một agent đang chạy không bao giờ biến mất khỏi cây.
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
          // Ghế bị người dừng (D102): trạng thái trên host không nói gì, vì không gì trong cây của nó chạy.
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
        });
        for (const child of children.get(session.id) ?? []) visit(child, depth + 1);
      };
      visit(root, 0);
      const tree = this.ledger.getTree(root.id);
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
        budget: this.deps.budgets.view(tree),
        counters: { nudges, rejections, alerts: alerted, budgetStops, reanchors },
      };
    });
  }

  /**
   * Hàng chờ của người (D39): mọi câu hỏi và cảnh báo đang mở, các cây gần chạm hoặc đã chạm trần token, và các mục chờ duyệt (D73).
   * Mục cần người (`needsYou`) đứng trước, cũ trước; mục còn nằm ở chủ của agent đứng sau.
   */
  inbox(): InboxItem[] {
    const items: InboxItem[] = [];
    for (const tree of this.ledger.flaggedTrees()) {
      const root = this.ledger.getSession(tree.id);
      // Phiên gốc đã đóng thì không còn ai để giao thêm: trần của cây đó không còn là việc phải quyết.
      if (root && root.closedAt === null) items.push(this.deps.budgets.item(root, tree));
    }
    for (const root of this.ledger.renewAdvised()) items.push(this.deps.roots.item(root));
    for (const item of this.ledger.openLadder()) items.push(this.ladderItem(item));
    items.push(...this.deps.day(), ...this.deps.approvals(), ...this.deps.asks(), ...this.deps.triggers());
    return items.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || a.since - b.since);
  }

  /** Một câu hỏi hoặc một cảnh báo đang mở, dưới dạng một mục của hàng chờ. */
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
      // Cảnh báo do tropero viết: không trả lời được, chỉ xem agent rồi xử lý.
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
    // Người nhận chỉ điều khiển được agent trực tiếp của mình: tìm agent đó trên đường từ agent được nói tới đi lên.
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

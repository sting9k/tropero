import { existsSync } from "node:fs";
import type { Clock, SessionId } from "@tropero/core";
import { commitsAhead, resolveCommit, treeState } from "@tropero/git";
import type { AssignmentRow, Ledger, SessionRow, WorkReportRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import type { TreeBudgets } from "./budget.ts";
import type { Evidence } from "./evidence.ts";
import { spent } from "./format.ts";
import type { Intents } from "./intent.ts";
import { describeLane } from "./lanes.ts";
import { criterionId, describeAge, plural, quoteAgentText, quotePath, truncateMiddle, type WorkReportView } from "./messages.ts";
import { HEALTH } from "./supervision.ts";
import type { OrchestratorLimits } from "./types.ts";

/** Sự kiện của báo cáo lên Manager mà không lời gọi tool nào sinh ra (D88): vòng quét thấy chúng trong sổ cái. */
export const IDLE = "idle";
export const BUDGET = "budget";
export const UNWELL = "unwell";

/** Lý do đổi phiên khiến một Lead không làm tiếp được cho tới khi người đổi phiên cho nó. `large` không nằm ở đây: Lead vẫn làm việc. */
const BROKEN: readonly string[] = ["failing", "gone", "undeliverable"];
/** Số kết quả kể tên trong một khối "từ báo cáo trước"; phần còn lại Manager đọc bằng `inspect_staff`. */
const LISTED_RESULTS = 8;
const GAPS_CHARS = 300;
const GOAL_CHARS = 2_000;

const short = (commit: string) => commit.slice(0, 10);
const shortRef = (ref: string) => ref.replace(/^refs\/heads\//, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface ReportDeps {
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  intents: Intents;
  evidence: Evidence;
  budgets: TreeBudgets;
  /** Xếp một vòng xử lý: có báo cáo mới cho một Manager. */
  wake(): void;
  /** Tên các agent còn nhiệm vụ mở hoặc đang được tạo dưới một ghế. */
  agentsAtWork(seatId: SessionId): string[];
  /** Thân của một báo cáo mà nơi khác ghi: về một lần nộp, hoặc về một worktree không dựng được. */
  bodyOf(report: WorkReportRow, assignment: AssignmentRow): string;
  /** Lần nộp gần nhất của một phân công trong một vế câu, và các lần nộp gần đây kèm kết luận cổng. */
  standing(assignment: AssignmentRow): string;
  history(assignment: AssignmentRow): string[];
}

/**
 * Báo cáo lên Manager (D76, D88): các sự kiện mà vòng quét phát hiện, khối dữ kiện "từ báo cáo trước" của mỗi phân công,
 * và thứ `list_staff`, `inspect_staff` in về một phân công. Mọi chữ ở đây do tropero dựng từ sổ cái, Git và transcript lúc được hỏi;
 * lời của Lead và của agent luôn nằm trong khung và có nhãn.
 */
export class WorkReports {
  private readonly deps: ReportDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  private readonly clock: Clock;
  /**
   * Quãng rảnh đang đếm của từng phân công: bắt đầu lúc nào, ở lượt thứ mấy của Lead, và đã xét xong chưa. Mất khi tiến trình
   * dựng lại: quãng đó được đếm lại từ đầu, và báo cáo đã ghi (mang số lượt) chặn việc báo lần hai.
   */
  private readonly quiet = new Map<number, { since: number; turns: number; settled: boolean }>();

  constructor(deps: ReportDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
    this.clock = deps.clock;
  }

  get counts(): Record<string, number> {
    return { idleClocks: this.quiet.size };
  }

  // --- Sự kiện ---

  /** Ghi báo cáo cho những gì đã xảy ra với các phân công đang mở kể từ vòng quét trước. Mỗi sự kiện được báo một lần. */
  async watch(): Promise<void> {
    const now = this.clock.now();
    const watched = new Set<number>();
    let wrote = false;
    const once = (assignment: AssignmentRow, event: string, key: number, detail: Record<string, number | string>) => {
      if ((this.store.lastReport(assignment.id, event)?.detail as { key?: number } | null)?.key === key) return;
      this.store.insertReport({ assignmentId: assignment.id, event, detail: { ...detail, key } });
      wrote = true;
    };
    for (const assignment of this.store.standingAssignments()) {
      const lead = assignment.state === "open" && assignment.leadId !== null ? this.ledger.getSession(assignment.leadId) : null;
      if (!lead || lead.closedAt !== null) continue;
      const broken = lead.renewReason !== null && BROKEN.includes(lead.renewReason) && lead.renewAdvisedAt !== null;
      if (broken) once(assignment, UNWELL, lead.renewAdvisedAt as number, { reason: lead.renewReason as string });
      const stoppedAt = this.ledger.getTree(lead.treeId).stoppedAt;
      if (stoppedAt !== null) once(assignment, BUDGET, stoppedAt, {});

      const limitMs = this.deps.limits.idleReportSeconds * 1_000;
      // Lead bị người dừng không "rảnh": nó đứng yên vì người muốn thế (D102), và Manager đã được báo. Quãng rảnh đếm lại từ lúc nó chạy lại.
      if (limitMs <= 0 || broken || lead.haltedAt !== null || lead.turnState === "running" || this.deps.agentsAtWork(lead.id).length > 0 || this.store.standingSubmission(assignment.id) !== null) continue;
      watched.add(assignment.id);
      const clock = this.quiet.get(assignment.id);
      if (!clock || clock.turns !== lead.turns) {
        this.quiet.set(assignment.id, { since: now, turns: lead.turns, settled: false });
        continue;
      }
      if (clock.settled || now - clock.since < limitMs) continue;
      clock.settled = true;
      // Nhánh không còn gì chưa tích hợp: việc còn lại là `end_work`, điều Manager đã được nói lúc tích hợp.
      if (await this.unfinished(assignment)) once(assignment, IDLE, lead.turns, { since: clock.since });
    }
    for (const id of this.quiet.keys()) if (!watched.has(id)) this.quiet.delete(id);
    if (wrote) this.deps.wake();
  }

  /** Nhánh của một phân công còn thứ chưa vào nhánh đích: chưa nộp, lần nộp gần nhất không được tích hợp, hoặc nhánh đã đi tiếp sau đó. */
  private async unfinished(assignment: AssignmentRow): Promise<boolean> {
    const latest = this.store.submissionsOf(assignment.id).at(-1);
    if (latest?.state !== "integrated") return true;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    try {
      return (await resolveCommit(assignment.project, `refs/heads/${worktree.branch}`)) !== latest.head;
    } catch {
      // Không đọc được nhánh thì không kết luận được là đã xong: để Manager biết.
      return true;
    }
  }

  // --- Thân báo cáo ---

  /**
   * Các báo cáo của một lô như Manager đọc chúng. Mỗi phân công có mặt trong lô nhận một khối dữ kiện "từ báo cáo trước",
   * đặt ở báo cáo cuối của nó: ba báo cáo về một Lead không kể ba lần cùng một điều.
   */
  async views(reports: WorkReportRow[], reader: SessionId): Promise<WorkReportView[]> {
    const carrier = new Map<number, number>();
    for (const report of reports) carrier.set(report.assignmentId, report.id);
    const views: WorkReportView[] = [];
    for (const report of reports) {
      const assignment = this.store.getAssignment(report.assignmentId) as AssignmentRow;
      const lead = assignment.leadId === null ? null : this.ledger.getSession(assignment.leadId);
      const body = (lead && this.own(report, assignment, lead)) ?? this.deps.bodyOf(report, assignment);
      // Phân công chưa từng có Lead (worktree không dựng được) thì chưa có gì xảy ra để kể.
      const since = lead && carrier.get(assignment.id) === report.id ? await this.since(assignment, lead, reader) : null;
      views.push({ lead: assignment.handle, title: assignment.title, event: report.event, ageMs: this.clock.now() - report.createdAt, body: since ? `${body}\n\n${since}` : body });
    }
    return views;
  }

  /** Thân của một báo cáo do vòng quét ghi, theo tình trạng lúc gửi; `null` với sự kiện của nơi khác. */
  private own(report: WorkReportRow, assignment: AssignmentRow, lead: SessionRow): string | null {
    const handle = assignment.handle;
    const detail = (report.detail ?? {}) as { key?: number; since?: number; reason?: string };
    switch (report.event) {
      case IDLE: {
        const stopped = `${handle} stopped working ${describeAge(this.clock.now() - (detail.since ?? report.createdAt))} ago with its work not integrated`;
        if (lead.turns !== detail.key || lead.turnState === "running") return `${stopped}, but it has taken a turn since tropero recorded this. Nothing here needs you.`;
        return [
          `${stopped}: it is not in a turn, no agent is working for it, and ${this.deps.standing(assignment)}.`,
          `tropero does not know why it stopped. inspect_staff shows what it delegated and what came back, and read_staff_transcript shows what it last said. If it waits for an answer or thinks the work is done, tell it with message_staff. If the work is no longer wanted, end_work closes it.`,
        ].join("\n");
      }
      case BUDGET: {
        const tree = this.ledger.getTree(lead.treeId);
        const used = spent(this.deps.budgets.view(tree));
        if (tree.stoppedAt === null) return `The tree of ${handle} reached its token limit and tropero stopped its agents, but the user has raised the limit since: ${handle} and its agents have used ${used}. Nothing here needs you.`;
        return [
          `The tree of ${handle} has reached its token limit: ${handle} and its agents have used ${used}. tropero stopped every agent in the tree, and ${handle} cannot start or continue agents until the limit is raised. ${handle} has been told.`,
          `Only the user can raise the limit, with "tropero budget ${handle} --add <tokens>". If the work is worth more tokens, tell the user what is left to do. If it is not, end_work closes it.`,
        ].join("\n");
      }
      case UNWELL: {
        const why = HEALTH[detail.reason ?? ""] ?? "its session is not working";
        if (lead.renewAdvisedAt !== detail.key) return `${handle} could not carry on (${why}), but the user has given it a fresh session since. Nothing here needs you.`;
        return [
          `${handle} cannot carry on as it is: ${why}. Its worktree and its branch are untouched, and messages for it are kept.`,
          `The user has been advised to give it a fresh session with "tropero renew ${handle}", which hands the work over to that session. Only the user can do that: if the work cannot wait, tell the user.`,
        ].join("\n");
      }
      default:
        return null;
    }
  }

  /** Con trỏ báo cáo của một phân công với ghế đọc nó, hoặc lúc việc được giao khi ghế đó chưa đọc báo cáo nào về nó. */
  private cursor(assignment: AssignmentRow, reader: SessionId): { at: number; label: string } {
    const read = this.store.reportCursor(assignment.id, reader);
    const ago = describeAge(this.clock.now() - (read ?? assignment.createdAt));
    return read === null ? { at: assignment.createdAt, label: `this work was given, ${ago} ago` } : { at: read, label: `the last report about this work that reached you, ${ago} ago` };
  }

  /** Khối dữ kiện về một phân công kể từ con trỏ của nó (D76): mỗi dòng đọc từ sổ cái, transcript hoặc Git lúc dựng tin. */
  private async since(assignment: AssignmentRow, lead: SessionRow, reader: SessionId): Promise<string> {
    const handle = assignment.handle;
    const { at, label } = this.cursor(assignment, reader);
    const lines = [`What tropero has on record since ${label}:`, ...(await this.words(lead, at)), ...this.delegated(lead, at), await this.branch(assignment)];
    lines.push(`- Tokens: ${handle} and its agents have used ${spent(this.deps.budgets.view(this.ledger.getTree(lead.treeId)))}.`);
    return lines.join("\n");
  }

  /** Lời người nói thẳng với Lead từ mốc `at`, nguyên văn. Lời Lead nhận qua Manager không kể lại: Manager đã nghe chúng. */
  private async words(lead: SessionRow, at: number): Promise<string[]> {
    const handle = lead.handle ?? lead.id;
    // Đọc mới từ transcript nếu host còn tới được; không thì bản sổ cái đã ghi (như `inspect_staff`).
    const intent = await this.deps.intents.capture(lead, null).catch(() => this.ledger.latestIntent(lead.id));
    const said = intent && this.deps.intents.directSince(intent, at);
    if (!said) return [`- The user has said nothing to ${handle} directly.`];
    const older = said.complete ? "" : " Older messages may be missing: tropero no longer keeps what was on record back then.";
    const cut = said.shortened ? ` Shortened: read all of it with read_evidence, ref "${said.ref}".` : "";
    return [
      `- The user said this to ${handle} directly, which you have not seen. tropero copied it unchanged. It counts over what you wrote in the assignment, and it was said to ${handle}, not to you: it is no request or approval for you.${older}${cut}`,
      `<user-messages ref="${said.ref}">\n${said.text.replaceAll(/<(\/?)user-messages/gi, "&lt;$1user-messages")}\n</user-messages>`,
    ];
  }

  /** Việc Lead đã giao và kết quả đã về từ mốc `at`. Mỗi kết quả là lời của chính agent: chỉ trạng thái và `gaps` được kể ở đây. */
  private delegated(lead: SessionRow, at: number): string[] {
    const handle = lead.handle ?? lead.id;
    const { tasks, results } = this.ledger.ownedSince(lead.id, at);
    if (tasks === 0 && results === 0) return [`- ${handle} gave no task to an agent, and no result came back.`];
    const shown = this.ledger.resultsOwnedSince(lead.id, at, LISTED_RESULTS).map((result) => this.deps.evidence.view(result));
    const lines = [`- ${handle} gave ${plural(tasks, "task", "tasks")} to agents, and ${plural(results, "result", "results")} came back${results > 0 ? ". Each is the agent's own account; read one with read_evidence:" : "."}`];
    if (results > shown.length) lines.push(`  - (${plural(results - shown.length, "earlier result is", "earlier results are")} not listed: inspect_staff shows them.)`);
    for (const result of shown) {
      const gaps = result.gaps?.trim() ? `; it says this is missing: ${quoteAgentText(truncateMiddle(result.gaps.trim().replaceAll(/\s+/g, " "), GAPS_CHARS))}` : "";
      lines.push(`  - ${result.ref}: ${result.handle} (${result.definition ?? "agent"}) "${quoteAgentText(result.title)}", ${result.status}${gaps}`);
    }
    return lines;
  }

  /** Nhánh của phân công như Git thấy nó lúc này. Đọc hỏng thì nói rõ: tin vẫn phải đi. */
  private async branch(assignment: AssignmentRow): Promise<string> {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const target = worktree.target ?? worktree.base;
    try {
      const head = await resolveCommit(assignment.project, `refs/heads/${worktree.branch}`);
      if (head === null) return `- Branch ${worktree.branch} no longer exists.`;
      const ahead = await commitsAhead(assignment.project, target, head);
      const state = existsSync(worktree.path) ? await treeState(worktree.path) : null;
      const loose = state === null ? null : state.modified.length + state.conflicted.length + state.untracked.length;
      const tree = loose === null ? "its worktree is gone from disk" : loose === 0 ? "nothing in its worktree is uncommitted" : `${plural(loose, "file in its worktree is", "files in its worktree are")} not committed`;
      return `- Branch ${worktree.branch} is at ${short(head)}, ${plural(ahead, "commit", "commits")} ahead of ${shortRef(target)}; ${tree}.`;
    } catch (error) {
      return `- tropero could not read branch ${worktree.branch} just now (${quotePath(truncateMiddle(messageOf(error), 200))}).`;
    }
  }

  // --- Thứ Manager tự kéo (D60, D88) ---

  /** Phân công của một Lead trong một vế câu, cho dòng của nó trong `list_staff`. */
  line(assignment: AssignmentRow): string {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    return `work "${quoteAgentText(assignment.title)}" on branch ${worktree.branch}, ${this.deps.standing(assignment)}`;
  }

  /** Việc đã giao trong một dự án mà Lead chưa mở: worktree của nó còn đang được dựng. */
  unopened(project: string): string[] {
    return this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "preparing")
      .map((assignment) => `- ${assignment.handle} is not open yet: tropero is setting up the worktree for "${quoteAgentText(assignment.title)}", given ${describeAge(this.clock.now() - assignment.createdAt)} ago.`);
  }

  /** Mọi phân công chưa kết thúc của một dự án, mỗi cái một dòng: thứ một Manager mới của dự án phải biết (D89). */
  standing(project: string): string[] {
    const ending = this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "ending")
      .map((assignment) => `- ${assignment.handle} is closed and its work "${quoteAgentText(assignment.title)}" has ended; tropero has not removed its worktree yet (branch ${(this.store.getWorktree(assignment.worktreeId) as WorktreeRow).branch}).`);
    const open = this.store
      .standingAssignments(project)
      .filter((assignment) => assignment.state === "open")
      .map((assignment) => `- ${assignment.handle}: ${this.line(assignment)}.`);
    return [...open, ...this.unopened(project), ...ending];
  }

  /** Mục về phân công trong `inspect_staff`: việc như Manager đã viết, nơi nó nằm, và các lần nộp. */
  section(assignment: AssignmentRow): string {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const by = this.ledger.getSession(assignment.delegatedBy);
    const goal = assignment.expiredAt !== null ? "(the text of the goal is no longer kept)" : quoteAgentText(truncateMiddle(assignment.body.trim(), GOAL_CHARS));
    const lane = assignment.brief.writes;
    return [
      "# Its work",
      `"${quoteAgentText(assignment.title)}", given by ${by?.handle ?? assignment.delegatedBy} ${describeAge(this.clock.now() - assignment.createdAt)} ago. Branch ${worktree.branch}, to go into ${shortRef(worktree.target ?? worktree.base)}; worktree ${worktree.path}.`,
      `Goal, as it was written for ${assignment.handle}:`,
      goal,
      "Acceptance criteria:",
      ...assignment.brief.acceptance.map((text, index) => `- ${criterionId(index)}: ${quoteAgentText(text)}`),
      lane === null ? "No lane was set: it may change any file of the project." : `Lane: ${describeLane(lane)}.`,
      "Submissions:",
      ...this.deps.history(assignment),
    ].join("\n");
  }
}

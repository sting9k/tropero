import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { TroperoError, isTroperoError, type Clock, type RequestId, type SessionId, type ToolDefinition } from "@tropero/core";
import { addWorktree, blockers, canonicalPath, currentBranch, inspectRemoval, removeWorktree, repoFacts, resolveCommit, withPrefix, type RemovalFindings } from "@tropero/git";
import type { ApprovalRow, AssignmentRow, Claims, CriterionClaim, LeadMode, Ledger, SessionRow, WorkReportRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import { NO_DECLARATION, declarationAt, runCommand, type Declared, type ProjectDeclaration } from "@tropero/project";
import type { ApprovalHandler, Approvals, DecideInput } from "./approvals.ts";
import type { TreeBudgets } from "./budget.ts";
import type { Evidence } from "./evidence.ts";
import type { Intents, Said } from "./intent.ts";
import { Contests } from "./contests.ts";
import { GateLine } from "./gates.ts";
import { haltedAll } from "./halts.ts";
import { Isolation } from "./isolation.ts";
import { normalizeLane } from "./lanes.ts";
import { assignmentBrief, plural, quoteAgentText, quotePath, truncateMiddle, workStopMessage, type AssignmentView, type WorkReportView } from "./messages.ts";
import { WorkReports } from "./reports.ts";
import { INTEGRATE, Submissions } from "./submissions.ts";
import { delegateWorkTool } from "./tools.ts";
import type { CloseReport, Decision, InboxItem, Integration, OrchestratorLimits, ProjectWorkView, Retirement, StopReport, Submitted, WorkEnd, WorkOptions } from "./types.ts";

/** `kind` của tin báo một Lead rằng việc của nó vừa bị ghế giám sát dừng. */
export const WORK_STOP_KIND = "work_stop";
/** Loại mục chờ duyệt: gỡ một worktree còn thứ sẽ mất (D72, D73). */
export const REMOVE_WORKTREE = "remove_worktree";
/** Sự kiện của báo cáo lên Manager (D76): worktree không dựng được, nên việc chưa bắt đầu. */
export const NOT_STARTED = "not_started";

/** Thử gỡ lại một worktree chưa gỡ được (còn phiên mở, Git báo lỗi) sau chừng này; worktree đang chờ người thì xét lại thưa hơn. */
const RETRY_MS = 60_000;
const RECHECK_MS = 10 * 60_000;
/** Số dòng "sẽ mất" nhiều nhất trong một mục chờ duyệt; phần còn lại chỉ được đếm. */
const LOSING_LINES = 40;
const SLUG_CHARS = 32;

const subjectOf = (worktree: WorktreeRow) => `worktree:${worktree.id}`;
const shortRef = (ref: string) => ref.replace(/^refs\/heads\//, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Ví dụ `"Retry the login, twice!"` → `retry-the-login-twice`. Rỗng khi tên không có chữ cái hay chữ số ASCII nào. */
const slug = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, SLUG_CHARS)
    .replace(/-+$/, "");

export interface WorkDeps {
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  intents: Intents;
  evidence: Evidence;
  budgets: TreeBudgets;
  /** `null`: tầng Manager đang tắt. Phân công đã có vẫn xem được, đóng được và gỡ được; không phân công mới nào được giao. */
  options: WorkOptions | null;
  /** Xếp một vòng xử lý: có báo cáo mới cho một Manager, hoặc một tin mới cho một Lead. */
  wake(): void;
  /** Xếp một vòng xử lý cho một phiên: có tin mới cho nó trong hộp thư đi. */
  touch(id: SessionId): void;
  approvals: Approvals;
  onError(error: unknown): void;
  /** Ném lỗi khi một Lead với provider và chế độ này không mở được trên host. */
  checkLead(input: { provider: string; mode: LeadMode; cwd: string; project: string }): void;
  /** Ném lỗi khi cả môi trường đã chạm trần token của hôm nay (D107). */
  requireDay(caller: SessionRow, operation: string): void;
  /** Dự án đã được người tin chưa (D80). */
  trusted(project: string): boolean;
  /** Provider và chế độ của Lead mà tropero mở thay một ghế giám sát đứng ở `caller` (D83). */
  leadFor(caller: SessionRow): { provider: string; mode: LeadMode };
  /** Mở ghế Lead của một phân công. `onCommit` chạy trong giao dịch ghi phiên; nó ném lỗi thì phiên host bị dừng. */
  openLead(input: { handle: string; provider: string; mode: LeadMode; cwd: string; project: string; title: string; prompt: string; onCommit(row: SessionRow): void }): Promise<SessionRow>;
  /** Đóng một ghế theo đường của `tropero close`. `onClose` chạy trong cùng giao dịch đóng phiên. */
  closeLead(seat: SessionRow, by: SessionId | null, onClose: () => void): Promise<CloseReport>;
  /** Tên các agent còn nhiệm vụ mở hoặc đang được tạo dưới một ghế. */
  agentsAtWork(seatId: SessionId): string[];
  /** Dừng mọi agent đang có nhiệm vụ mở của một ghế, cùng cây con của chúng. */
  stopAgents(seat: SessionRow, detail: string, operation: string): Promise<Array<{ agent: string; report: StopReport }>>;
  /** Các chỗ một bộ lời khai không khớp với tiêu chí của một phân công. */
  claimProblems(callerId: SessionId, acceptance: string[], criteria: CriterionClaim[]): string[];
  /** Số ứng viên nhiều nhất của một lần `delegate_agent`; 1: tắt (D79). */
  candidates: number;
  /** Phiên gốc của cây chứa một phiên. */
  rootOf(id: SessionId): SessionRow | null;
  /** Báo cho chủ của một nhiệm vụ một điều tropero thấy về nó. */
  alert(requestId: RequestId, body: string): void;
}

/** Kết quả của `delegate_work`: thứ đã được ghi vào sổ cái trước khi worktree có trên đĩa. */
export interface Delegated {
  handle: string;
  title: string;
  branch: string;
  target: string;
  base: string;
  /** Lệnh `setup` của dự án sẽ chạy trong worktree trước khi Lead mở. */
  setup: boolean;
}

/**
 * Việc một Manager giao cho các Lead (G9): phân công, worktree của nó, và đường gỡ worktree có phép chứng minh.
 * Việc nộp và tích hợp nhánh của một phân công nằm ở `Submissions`; lớp này là cửa duy nhất tới nó.
 *
 * Vòng đời một phân công: `preparing` (worktree đang được tạo, `setup` đang chạy) → `open` (Lead đang làm) → `ending`
 * (ghế đã đóng, worktree chờ gỡ) → `ended`; hoặc `preparing` → `failed` khi worktree không dựng được.
 * Quyền của một Manager trên một phân công là "cùng dự án" (D69), không phải "đã giao nó": Manager đổi người hay Manager mới
 * mở sau vẫn kết thúc được việc người trước giao.
 *
 * Mọi bước ghi sổ cái trước khi chạm Git và chạy lại được: tiến trình chết ở đâu thì `recover` và `advance` làm tiếp từ đó.
 */
/** `cwd` nằm trong thư mục worktree của nhà tropero `dir`. */
export async function inWorktrees(dir: string, cwd: string): Promise<boolean> {
  const inside = path.relative(path.join(await canonicalPath(dir), "worktrees"), cwd);
  return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
}

export class Work {
  private readonly deps: WorkDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  private readonly clock: Clock;
  private readonly limits: OrchestratorLimits;
  private readonly options: WorkOptions | null;
  /** Phân công đang được chuẩn bị trong tiến trình này. Mất khi khởi động lại: `recover` dọn phần dở. */
  private readonly preparing = new Map<number, Promise<void>>();
  /** Lệnh `setup` đang chạy cho một phân công, kèm ghế đã giao nó: lệnh dừng của người cắt lệnh đó (D102). */
  private readonly settingUp = new Map<number, { giver: SessionId; cut: AbortController }>();
  /** Worktree chưa gỡ được: lúc sớm nhất được thử lại, và lý do của lần gần nhất. */
  private readonly retries = new Map<number, { at: number; why: string }>();
  /** Bật khi tiến trình tắt: lệnh `setup` đang chạy bị dừng, và phân công dở dang để lại cho lần khởi động sau dọn. */
  private readonly closing = new AbortController();
  /** Worktree đang được xét hoặc gỡ: lệnh của người, tool của Manager và vòng quét không cùng chạy Git trên một thư mục. */
  private readonly settling = new Map<number, Promise<Retirement>>();
  /** Việc gỡ mà vòng quét đã mở và chưa xong, theo worktree. */
  private readonly sweeping = new Map<number, Promise<void>>();
  /**
   * Đuôi hàng chờ xét và gỡ worktree của từng repo. Hai lần gỡ trong một repo chạy lần lượt: việc xét worktree của một agent đọc
   * nhánh và ref lưu của chủ nó, thứ mà lần gỡ worktree của chủ đang xoá và ghi; và hai lệnh Git cùng sửa sổ worktree đọc phải
   * trạng thái dở của nhau. Việc tạo worktree không xếp hàng ở đây: một lần gỡ thư mục lớn mất hàng phút.
   */
  private readonly removals = new Map<string, Promise<void>>();
  private readonly gates: GateLine;
  private readonly submissions: Submissions;
  private readonly reports: WorkReports;
  /** Worktree riêng của agent (D78): tạo và đo ở đó, gỡ ở đây. */
  readonly isolation: Isolation;
  /** Nhóm ứng viên cho cùng một việc (D79, D91). */
  readonly contests: Contests;

  constructor(deps: WorkDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
    this.clock = deps.clock;
    this.limits = deps.limits;
    this.options = deps.options;
    // Hai loại mục duyệt của tầng này (D73): gỡ một worktree còn thứ chỉ có ở đó, và một lần tích hợp cần người.
    const removal: ApprovalHandler = { item: (approval) => this.item(approval), decide: (approval, input) => this.decide(approval, input) };
    deps.approvals.register(REMOVE_WORKTREE, removal);
    deps.approvals.register(INTEGRATE, { item: (approval) => this.submissions.item(approval), decide: (approval, input) => this.submissions.decide(approval, input) });
    this.gates = new GateLine({ store: deps.ledger.work, dir: deps.options?.dir ?? null, root: (project) => this.root(project) });
    this.submissions = new Submissions({
      ledger: deps.ledger,
      clock: deps.clock,
      limits: deps.limits,
      dir: deps.options?.dir ?? null,
      closing: this.closing.signal,
      wake: deps.wake,
      touch: deps.touch,
      approvals: deps.approvals,
      onError: deps.onError,
      declared: (project, commit) => this.declared(project, commit),
      trusted: deps.trusted,
      gates: this.gates,
      claimProblems: deps.claimProblems,
    });
    this.reports = new WorkReports({
      ledger: deps.ledger,
      clock: deps.clock,
      limits: deps.limits,
      intents: deps.intents,
      evidence: deps.evidence,
      budgets: deps.budgets,
      wake: deps.wake,
      agentsAtWork: deps.agentsAtWork,
      bodyOf: (report, assignment) => this.reportBody(report, assignment),
      standing: (assignment) => this.submissions.standing(assignment),
      history: (assignment) => this.submissions.history(assignment),
    });
    this.isolation = new Isolation({
      ledger: deps.ledger,
      dir: deps.options?.dir ?? null,
      root: (project) => this.root(project),
      freeName: (project, root, wanted) => this.freeName(project, root, wanted),
      declaredFor: (worktree) => this.declaredFor(worktree),
      discard: (worktree) => void this.settle(worktree, null).catch(deps.onError),
    });
    this.contests = new Contests({
      ledger: deps.ledger,
      isolation: this.isolation,
      evidence: deps.evidence,
      gates: this.gates,
      max: deps.options === null ? 1 : deps.candidates,
      closing: this.closing.signal,
      declared: (project, commit) => this.declared(project, commit),
      targetTip: (owner) => this.targetTip(owner),
      touch: deps.touch,
      alert: deps.alert,
      onError: deps.onError,
    });
  }

  /** Đầu nhánh đích của phân công mà cây của một phiên đang làm; `null`: cây đó không mang phân công nào, hoặc nhánh đích đã mất. */
  private async targetTip(owner: SessionRow): Promise<string | null> {
    const root = this.deps.rootOf(owner.id);
    const assignment = root ? this.assignmentOf(root) : null;
    const target = assignment ? (this.store.getWorktree(assignment.worktreeId)?.target ?? null) : null;
    return target === null || assignment === null ? null : resolveCommit(assignment.project, target);
  }

  /**
   * Manager này giao việc được không: dự án của nó là một repo Git. Khoá dự án của một repo là thư mục Git chung (D57), nên hai
   * lần `stat` là đủ, không phải chạy Git ở mỗi lần hỏi danh sách tool.
   */
  gives(seat: Pick<SessionRow, "role" | "project">): boolean {
    if (this.options === null || seat.role !== "manager" || seat.project === null) return false;
    return existsSync(path.join(seat.project, "HEAD")) && existsSync(path.join(seat.project, "objects"));
  }

  /** Lead này mang một phân công, nên nộp được nhánh của nó. */
  carries(seat: Pick<SessionRow, "role"> & { managed: boolean }): boolean {
    return this.options !== null && seat.role === "lead" && seat.managed;
  }

  /** `delegate_work` như Manager thấy nó: mô tả mang trần phân công của dự án. */
  get delegateWork(): ToolDefinition {
    return delegateWorkTool(this.limits.maxOpenAssignments);
  }

  /**
   * Tiến trình sắp tắt: dừng lệnh `setup` và cổng đang chạy. Phân công đang được chuẩn bị ở lại `preparing` và lần nộp đang xét
   * ở lại `checking`; `recover` của lần chạy sau dọn cả hai.
   */
  stop(): void {
    this.closing.abort();
  }

  /** Các ghế này vừa bị dừng hoặc bị đóng: lệnh của người đang chạy cho chúng (cổng của một lần nộp, của một nhóm ứng viên) dừng ngay. */
  release(seats: readonly SessionId[]): void {
    const set = new Set(seats);
    this.submissions.release(set);
    this.contests.release(set);
    // Việc của một ghế đã đóng vẫn được dựng tiếp; chỉ ghế bị dừng mới không được có gì chạy cho nó.
    for (const { giver, cut } of this.settingUp.values()) if (set.has(giver) && this.ledger.getSession(giver)?.haltedAt != null) cut.abort();
  }

  /** Số mục trong các bảng trong bộ nhớ, cho số đo nội bộ. */
  get counts(): Record<string, number> {
    const { queues, holds } = this.submissions.counts;
    return { preparingWork: this.preparing.size, setupCommands: this.settingUp.size, settlingWorktrees: this.settling.size, removalQueues: this.removals.size, worktreeRetries: this.retries.size, submissionQueues: queues, submissionHolds: holds, gateLines: this.gates.waiting, ...this.contests.counts, ...this.reports.counts };
  }

  /** Còn việc đang chạy ở nền: một phân công đang được chuẩn bị, một lần nộp đang được xét hay đưa vào nhánh đích, hoặc một nhóm ứng viên đang được xét. */
  get busy(): boolean {
    return this.preparing.size > 0 || this.sweeping.size > 0 || this.settling.size > 0 || this.submissions.busy || this.contests.busy;
  }

  /** Chờ mọi việc đang chạy ở nền xong hoặc hỏng hẳn. */
  async settled(): Promise<void> {
    while (this.busy) {
      await Promise.all([...this.preparing.values(), ...this.sweeping.values(), ...[...this.settling.values()].map((run) => run.catch(() => undefined))]);
      await this.submissions.settled();
      await this.contests.settled();
    }
  }

  // --- Giao việc (D69, D70) ---

  /**
   * Ghi một phân công và trả về ngay; worktree được tạo và Lead được mở ở nền. Bị từ chối khi người chưa nói gì với Manager:
   * lời của người là thứ duy nhất một phân công được phép phục vụ. `typed`: người tự giao từ dòng lệnh, và đây là lời họ gõ.
   */
  async delegate(caller: SessionRow, input: { title: string; goal: string; acceptance: string[]; constraints: string[]; writes: string[] | null }, typed: Said | null = null): Promise<Delegated> {
    const operation = "tool.delegate_work";
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const options = this.options;
    if (options === null) throw new TroperoError({ category: "not_authorized", operation, message: "Delegating work is turned off on this machine.", nextAction: 'Tell the user; "tropero status" says why.' });
    const facts = await repoFacts(caller.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so there is no branch a Lead could work on.", "Tell the user: work can be delegated only inside a Git repository.");
    const project = facts.commonDir;
    this.requireRoom(project, operation);
    this.deps.requireDay(caller, operation);
    const branch = await currentBranch(caller.cwd);
    if (branch === null) {
      throw refuse("Your working directory is not on a branch (detached HEAD), so there is no branch for the finished work to go into.", "Tell the user to check out the branch the work should go into.");
    }
    const target = `refs/heads/${branch}`;
    const base = await resolveCommit(project, target);
    if (base === null) throw refuse(`The branch ${branch} has no commits yet, so a Lead has nothing to start from.`, "Tell the user to make a first commit.");
    const writes = input.writes === null ? null : normalizeLane(input.writes, operation);
    const { provider, mode } = this.deps.leadFor(caller);
    this.deps.checkLead({ provider, mode, cwd: caller.cwd, project });
    const declaration = await this.declared(project, base);
    if (!declaration.ok) {
      throw refuse(
        `The project file .tropero/project.json on ${branch} cannot be used:\n${declaration.problems.map((problem) => `- ${problem}`).join("\n")}`,
        "Only the user changes that file. Tell the user what is wrong with it; delegate again once it is fixed on that branch.",
      );
    }

    // Lời của người được chép sau mọi phép kiểm khác: lời gõ ở dòng lệnh chỉ vào bản ghi khi việc thật sự được giao.
    const intent = await this.deps.intents.capture(caller, null, typed, { always: true });
    if (!intent) {
      throw refuse("The user has not asked you for anything yet. Work is delegated only to carry out something the user asked for.", "Wait until the user tells you what they want.");
    }
    const handle = `lead-${this.ledger.nextSequence("handle:lead")}`;
    const words = slug(input.title);
    const root = await this.root(project);
    const name = await this.freeName(project, root, words === "" ? handle : `${handle}-${words}`);
    const directory = path.join(root, name);
    // Từ đây tới lúc phân công nằm trong sổ cái không còn `await`: hai lời giao sát nhau không cùng lọt qua trần.
    const assignment = this.ledger.transaction(() => {
      this.requireRoom(project, operation);
      const worktree = this.store.insertWorktree({ project, name, path: directory, branch: `tropero/${name}`, base, target });
      return this.store.insertAssignment({
        project,
        worktreeId: worktree.id,
        handle,
        delegatedBy: caller.id,
        delegatedGeneration: caller.generation,
        provider,
        mode,
        cwd: withPrefix(directory, facts.prefix),
        title: input.title,
        body: input.goal,
        brief: { acceptance: input.acceptance, constraints: input.constraints, writes },
        intentId: intent.id,
      });
    });
    const run = this.prepare(assignment.id, declaration.declaration, options.dir).finally(() => this.preparing.delete(assignment.id));
    this.preparing.set(assignment.id, run);
    return { handle, title: input.title, branch: `tropero/${name}`, target: branch, base, setup: declaration.declaration.worktree.setup !== null };
  }

  /** Ném lỗi khi dự án đã đủ số phân công đang mở (D82). */
  private requireRoom(project: string, operation: string): void {
    const standing = this.store.standingAssignments(project);
    if (standing.length < this.limits.maxOpenAssignments) return;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `This project already has ${plural(standing.length, "piece", "pieces")} of work open, the most allowed at once: ${standing.map((entry) => `${entry.handle} ("${entry.title}")`).join(", ")}.`,
      nextAction: "End one with end_work once its branch is integrated or the user no longer wants it, then delegate again. Only the user can raise the limit.",
    });
  }

  /** Điều người khai cho dự án ở một commit (D74). Dự án chưa được tin thì file không được đọc: không lệnh nào trong đó chạy. */
  private async declared(project: string, commit: string): Promise<Declared> {
    return this.deps.trusted(project) ? declarationAt(project, commit) : { ok: true, declaration: NO_DECLARATION, declared: false };
  }

  /** Thư mục chứa mọi worktree của một dự án. Đường dẫn thật: Git, host và sổ cái phải gọi nó bằng cùng một tên. */
  private async root(project: string): Promise<string> {
    const named = slug(path.basename(project) === ".git" ? path.basename(path.dirname(project)) : path.basename(project)) || "project";
    return path.join(await canonicalPath((this.options as WorkOptions).dir), "worktrees", `${named}-${createHash("sha256").update(project).digest("hex").slice(0, 8)}`);
  }

  /** Thư mục này nằm trong một worktree tropero tạo cho một việc: nó bị gỡ khi việc đó xong, nên không ghế nào được mở ở đó. */
  async owns(cwd: string): Promise<boolean> {
    return this.options !== null && (await inWorktrees(this.options.dir, cwd));
  }

  /** Tên worktree chưa ai dùng: sổ cái này, nhánh, ref lưu và thư mục đều chưa có nó. Một nhà tropero khác trên cùng repo có thể đã lấy cùng số. */
  private async freeName(project: string, root: string, wanted: string): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const name = attempt === 1 ? wanted : `${wanted}-${attempt}`;
      const taken =
        this.store.worktreeNameTaken(project, name) ||
        existsSync(path.join(root, name)) ||
        (await resolveCommit(project, `refs/heads/tropero/${name}`)) !== null ||
        (await resolveCommit(project, `refs/tropero/kept/${name}`)) !== null;
      if (!taken) return name;
    }
  }

  /** Tạo worktree, chạy `setup`, mở Lead. Không bao giờ ném lỗi: hỏng ở bước nào thì phân công thành `failed` và Manager được báo. */
  private async prepare(id: number, declaration: ProjectDeclaration, dir: string): Promise<void> {
    const assignment = this.store.getAssignment(id) as AssignmentRow;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const stopping = this.closing.signal;
    try {
      await addWorktree(worktree.project, { path: worktree.path, branch: worktree.branch, base: worktree.base, reason: `tropero: work of ${assignment.handle}` });
      if (stopping.aborted) return;
      if (!existsSync(assignment.cwd)) {
        throw new Error(`the directory ${path.relative(worktree.path, assignment.cwd)} does not exist on ${shortRef(worktree.target ?? worktree.base)} at ${worktree.base.slice(0, 10)}: commit it first`);
      }
      // Manager đã giao việc này bị người dừng trong lúc worktree được dựng (D102): không ghế nào mở ra dưới một ghế đang bị dừng.
      const unlessHalted = () => {
        const giver = this.ledger.getSession(assignment.delegatedBy);
        if (giver && giver.closedAt === null && giver.haltedAt !== null) throw new Error(`the user halted ${giver.handle ?? giver.id} before ${assignment.handle} was opened. Give the work again if it is still wanted`);
        // Ghế giao việc đã đóng thì không còn mốc dừng nào để xét: người vừa dừng mọi phiên thì ghế mới này cũng không mở (D119).
        if ((!giver || giver.closedAt !== null) && haltedAll(this.ledger)) throw new Error(`the user halted every session before ${assignment.handle} was opened. Give the work again if it is still wanted`);
      };
      const setup = declaration.worktree.setup;
      if (setup !== null) {
        const logPath = path.join(dir, "logs", "setup", `${worktree.name}.log`);
        const cut = new AbortController();
        this.settingUp.set(id, { giver: assignment.delegatedBy, cut });
        const outcome = await runCommand({ command: setup, cwd: worktree.path, timeoutMs: declaration.worktree.setupTimeoutSeconds * 1_000, logPath, signal: AbortSignal.any([stopping, cut.signal]) }).finally(() =>
          this.settingUp.delete(id),
        );
        if (stopping.aborted) return;
        // Lệnh bị cắt vì người dừng ghế đã giao việc: nói đúng lý do đó, không phải "lệnh setup hỏng".
        if (cut.signal.aborted) unlessHalted();
        if (outcome.verdict !== "pass") {
          const how = outcome.verdict === "timed_out" ? `did not finish within ${declaration.worktree.setupTimeoutSeconds} seconds` : outcome.verdict === "error" ? "could not be started" : `ended with exit code ${outcome.exitCode}`;
          throw new Error(`the project's setup command (worktree.setup in .tropero/project.json) ${how}. The end of its output:\n${truncateMiddle(outcome.excerpt, 1_500)}\nThe full output is in ${logPath}`);
        }
      }
      const intent = assignment.intentId === null ? null : this.ledger.getIntent(assignment.intentId);
      if (!intent) throw new Error("the record of what the user said is gone from the ledger");
      // Hỏi lại trong giao dịch ghi ghế: lệnh dừng có thể tới trong lúc phiên host của Lead đang được tạo.
      unlessHalted();
      await this.deps.openLead({
        handle: assignment.handle,
        provider: assignment.provider,
        mode: assignment.mode,
        cwd: assignment.cwd,
        project: assignment.project,
        title: `${assignment.handle}: ${assignment.title}`,
        // Người tắt việc chép lời (`intentMaxChars` bằng 0) thì lời giao không mang lời người; luật "người phải đã nói" vẫn đã được kiểm.
        prompt: assignmentBrief({ handle: assignment.handle, intent: this.limits.intentMaxChars > 0 ? this.deps.intents.viewPassed(intent) : null, work: this.view(assignment, worktree) }),
        onCommit: (row) => {
          unlessHalted();
          this.deps.intents.seed(row.id, intent);
          this.store.readyWorktree(worktree.id, row.id);
          if (!this.store.openAssignment(id, row.id)) throw new Error(`the work of ${assignment.handle} is no longer being prepared`);
        },
      });
    } catch (error) {
      if (stopping.aborted) return;
      await this.abandon(assignment, isTroperoError(error) && error.nextAction ? `${error.message} ${error.nextAction}` : messageOf(error)).catch((failure: unknown) => this.deps.onError(failure));
    }
  }

  /** Một phân công không bắt đầu được: ghi lý do, báo Manager của dự án, và gỡ phần worktree đã dựng theo đúng đường gỡ thường. */
  private async abandon(assignment: AssignmentRow, reason: string): Promise<void> {
    const failed = this.ledger.transaction(() => {
      if (!this.store.moveAssignment(assignment.id, ["preparing"], "failed", reason)) return false;
      this.store.insertReport({ assignmentId: assignment.id, event: NOT_STARTED, detail: { reason } });
      return true;
    });
    if (!failed) return;
    this.deps.wake();
    const worktree = this.store.getWorktree(assignment.worktreeId);
    if (worktree) await this.settle(worktree, null);
  }

  /**
   * Lúc khởi động: phân công còn `preparing` là của một tiến trình đã chết giữa chừng. Lead của nó chưa từng được mở trong sổ cái
   * (phiên host tạo dở thì bộ đối soát dừng), nên việc được ghi là chưa bắt đầu.
   */
  async recover(): Promise<void> {
    this.submissions.recover();
    for (const assignment of this.store.standingAssignments()) {
      if (assignment.state === "preparing" && !this.preparing.has(assignment.id)) await this.abandon(assignment, "tropero was stopped while it was setting up the worktree for this work");
    }
  }

  /**
   * Vòng quét: worktree mà chủ của nó đã xong (phân công `ending` hoặc `failed`) được gỡ khi phép chứng minh đạt. Thứ chưa gỡ được
   * thì thử lại thưa: còn phiên mở hay Git lỗi sau một phút, đang chờ người sau mười phút (người có thể đã tự dọn file).
   */
  async advance(): Promise<void> {
    const now = this.clock.now();
    // Trước mọi việc gỡ: kết quả của agent cách ly được đo khi worktree của nó còn đó.
    await this.isolation.measure();
    for (const worktree of this.store.standingWorktrees()) {
      const retry = this.retries.get(worktree.id);
      if ((retry && now < retry.at) || this.sweeping.has(worktree.id)) continue;
      const assignment = this.store.assignmentOfWorktree(worktree.id);
      // Gỡ một thư mục lớn có thể mất hàng phút: việc đó chạy ở nền, để vòng xử lý không đứng chờ Git mà giữ tin của mọi phiên.
      if (!assignment) this.inBackground(worktree.id, this.retireAgentWorktree(worktree));
      else if ((assignment.state === "ending" || assignment.state === "failed") && !this.preparing.has(assignment.id)) this.inBackground(worktree.id, this.settle(worktree, null));
    }
    for (const id of this.retries.keys()) if (!["preparing", "ready"].includes(this.store.getWorktree(id)?.state ?? "")) this.retries.delete(id);
    this.submissions.advance();
    this.contests.advance(this.clock.now());
    await this.reports.watch();
  }

  /** Một việc gỡ do vòng quét mở, chạy ở nền; `settled` chờ nó, và vòng quét không mở việc thứ hai trên cùng worktree. */
  private inBackground(id: number, run: Promise<unknown>): void {
    const tracked = run
      .catch((error: unknown) => {
        this.retries.set(id, { at: this.clock.now() + RETRY_MS, why: messageOf(error) });
        if (!this.closing.signal.aborted) this.deps.onError(error);
      })
      .then(() => undefined)
      .finally(() => this.sweeping.delete(id));
    this.sweeping.set(id, tracked);
  }

  /**
   * Log của lệnh dựng và của cổng sống lâu bằng phần thân của việc chúng xét (D64): file cũ hơn thế bị xoá, để thư mục log có
   * trần. Trả số file đã xoá.
   */
  async pruneLogs(olderThanMs: number): Promise<number> {
    const dir = this.deps.options?.dir;
    if (!dir) return 0;
    const files = await readdir(path.join(dir, "logs"), { recursive: true, withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith(".log")) continue;
      const file = path.join(entry.parentPath, entry.name);
      // File vừa bị thứ khác xoá thì không còn gì để làm.
      const written = await stat(file).then((found) => found.mtimeMs, () => null);
      if (written === null || this.clock.now() - written <= olderThanMs) continue;
      await unlink(file).then(() => (removed += 1), () => undefined);
    }
    return removed;
  }

  /**
   * Worktree của một agent cách ly (D78, D90) được gỡ khi agent đã xong và không ai còn cần thư mục đó: nhánh của nó đã nằm
   * trong nhánh của chủ, hoặc chủ đã đóng. Chủ còn mở mà nhánh chưa ghép thì thư mục ở lại: chủ còn có thể ghép, hoặc cho
   * agent làm tiếp. Worktree không có phiên nào là phần dở của một lần tạo bị cắt ngang.
   */
  private async retireAgentWorktree(worktree: WorktreeRow): Promise<void> {
    if (this.isolation.isCreating(worktree.id)) return;
    const agent = worktree.sessionId === null ? null : this.ledger.getSession(worktree.sessionId);
    if (agent) {
      if (agent.closedAt === null) return;
      // Cây của nó đang bị người dừng (D102): không gì bị gỡ cho tới khi người cho nó chạy lại.
      const root = this.deps.rootOf(agent.id);
      if (root && root.closedAt === null && root.haltedAt !== null) return void this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why: `${root.handle ?? root.id} is halted` });
      const ownerId = this.ledger.latestRequestFor(agent.id)?.ownerId ?? null;
      const owner = ownerId === null ? null : this.ledger.getSession(ownerId);
      if (owner && owner.closedAt === null) {
        try {
          // Ứng viên không có trong bảng, hoặc chủ đã ghép một bản khác của nhóm: không ai còn chờ nhánh này (D91).
          // Chưa ghép thì soi lại thưa: chỉ chủ đổi được điều đó, và mỗi lần soi là vài lệnh Git trên mỗi worktree đang đứng.
          if (!(await this.contests.released(agent.id, worktree)) && (await this.inspect(worktree)).unmerged) return void this.retries.set(worktree.id, { at: this.clock.now() + RECHECK_MS, why: "its branch is not in its owner's branch yet" });
        } catch (error) {
          return void this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why: messageOf(error) });
        }
      }
    }
    await this.settle(worktree, null);
  }

  // --- Nộp và tích hợp (D75) ---

  /** Một Lead nộp nhánh của phân công nó đang mang. */
  submit(lead: SessionRow, claims: Claims): Promise<Submitted> {
    const assignment = this.assignmentOf(lead);
    if (!assignment || assignment.state !== "open") {
      throw new TroperoError({ category: "invalid_request", operation: "tool.submit_work", message: "You carry no open assignment, so there is no branch to submit.", nextAction: "End your turn." });
    }
    return this.submissions.submit(lead, assignment, this.store.getWorktree(assignment.worktreeId) as WorktreeRow, claims);
  }

  /** Quyết định đưa lần nộp đang chờ của một Lead vào nhánh đích: của Manager của dự án, hoặc của người gõ thay nó. */
  async integrate(caller: SessionRow, input: { staff: string; head: string; byUser: boolean }): Promise<Integration> {
    const operation = "tool.integrate_branch";
    const assignment = this.requireWork(caller, input.staff, operation);
    this.requireRunning(this.requireOpen(assignment, operation, "integrate"), operation);
    const landing = await this.submissions.integrate(input.byUser ? "the user" : (caller.handle ?? caller.id), assignment, input);
    return { handle: assignment.handle, title: assignment.title, branch: (this.store.getWorktree(assignment.worktreeId) as WorktreeRow).branch, landing };
  }

  // --- Dừng và kết thúc (D77) ---

  /** Phân công mang tên Lead này trong dự án của người gọi. Tên lạ và việc của dự án khác bị từ chối kèm danh sách việc đang mở. */
  private requireWork(caller: SessionRow, name: string, operation: string): AssignmentRow {
    const assignment = this.store.assignmentNamed(name);
    if (assignment && caller.project !== null && assignment.project === caller.project) return assignment;
    const standing = caller.project === null ? [] : this.store.standingAssignments(caller.project);
    throw new TroperoError({
      category: "target_not_found",
      operation,
      message: `"${name}" is not a Lead that was given work in this project.`,
      nextAction: standing.length > 0 ? `Work open in this project: ${standing.map((entry) => `${entry.handle} ("${entry.title}")`).join(", ")}.` : "No work is open in this project.",
    });
  }

  private requireOpen(assignment: AssignmentRow, operation: string, verb: string): SessionRow {
    const refuse = (category: "invalid_request" | "agent_busy", message: string, nextAction: string) => new TroperoError({ category, operation, message, nextAction });
    if (assignment.state === "preparing") {
      throw refuse("agent_busy", `${assignment.handle} has not opened yet: tropero is still setting up its worktree.`, `There is nothing to ${verb} yet. Call again when list_staff shows ${assignment.handle} as open.`);
    }
    const lead = assignment.state === "open" && assignment.leadId ? this.ledger.getSession(assignment.leadId) : null;
    if (!lead || lead.closedAt !== null) {
      throw refuse("invalid_request", assignment.state === "failed" ? `The work of ${assignment.handle} never started.` : `The work of ${assignment.handle} has already ended.`, "There is nothing more to do about it.");
    }
    return lead;
  }

  /** Việc của một Lead mà người đã dừng (D102) không đi tiếp bằng tay một phiên khác: chỉ người cho nó chạy lại. */
  private requireRunning(lead: SessionRow, operation: string): void {
    if (lead.haltedAt === null) return;
    const handle = lead.handle ?? lead.id;
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `The user halted ${handle}: nothing of its work moves until the user resumes it.`,
      nextAction: `Only the user can resume it. If its work should go on, or should end, tell the user.`,
      details: { code: "halted" },
    });
  }

  /**
   * Dừng việc của một Lead (D77): mọi agent trong cây của nó bị dừng, lượt đang chạy của nó bị huỷ, và nó được báo ai dừng, vì sao.
   * Phân công, worktree và nhánh giữ nguyên.
   */
  async stopLead(caller: SessionRow, input: { staff: string; reason: string | null; byUser: boolean }): Promise<{ handle: string; stopped: string[]; failed: string[] }> {
    const operation = "tool.stop_lead";
    const assignment = this.requireWork(caller, input.staff, operation);
    const lead = this.requireOpen(assignment, operation, "stop");
    // Lead đã bị người dừng thì không còn gì để dừng, và tin dừng (nó cắt lượt đang chạy) sẽ cắt đúng lượt Lead đọc tin của người khi chạy lại.
    this.requireRunning(lead, operation);
    const manager = caller.handle ?? caller.id;
    const by = input.byUser ? `The user, in place of \`${manager}\`,` : `\`${manager}\`, the Manager of this project,`;
    const reports = await this.deps.stopAgents(lead, `Stopped by ${input.byUser ? `the user, in place of ${manager}` : `${manager}, the Manager of this project`}${input.reason ? `: ${input.reason}` : "."}`, operation);
    const failed = reports.flatMap(({ report }) => [...report.failed.map((failure) => failure.handle), ...report.kept]);
    // `interrupt`: tin này huỷ lượt đang chạy của Lead rồi mở một lượt để nó đọc. Nằm trong hộp thư đi, nên chết giữa chừng vẫn tới.
    this.ledger.enqueueMessage({
      recipientId: lead.id,
      kind: WORK_STOP_KIND,
      body: workStopMessage({
        by,
        manager,
        reason: input.reason,
        stopped: reports.filter(({ agent, report }) => report.stopped.includes(agent)).map(({ agent, report }) => ({ agent, ref: report.ref })),
        running: failed,
      }),
      behavior: "interrupt",
    });
    this.deps.wake();
    return { handle: assignment.handle, stopped: reports.flatMap(({ report }) => report.stopped), failed };
  }

  /** Kết thúc một phân công theo lời Manager của dự án (D77). */
  endWork(caller: SessionRow, input: { staff: string }): Promise<WorkEnd> {
    const operation = "tool.end_work";
    const assignment = this.requireWork(caller, input.staff, operation);
    if (assignment.state === "ending") return this.resume(assignment, caller.id);
    const lead = this.requireOpen(assignment, operation, "end");
    this.requireRunning(lead, operation);
    const working = this.deps.agentsAtWork(lead.id);
    if (working.length > 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${assignment.handle} still has ${plural(working.length, "agent", "agents")} at work: ${working.join(", ")}.`,
        nextAction: `Stop them with stop_lead first, or wait for ${assignment.handle} to finish. Then call end_work again.`,
      });
    }
    return this.end(assignment, lead, caller.id).then(({ work }) => work);
  }

  /** Phân công mà một ghế Lead đang mang; `null` với Lead thường. */
  assignmentOf(seat: SessionRow): AssignmentRow | null {
    return seat.kind === "managed" ? this.store.assignmentOf(seat.id) : null;
  }

  /**
   * Đóng ghế của một phân công rồi gỡ worktree của nó. `tropero close` trên một Managed Lead và `end_work` cùng đi qua đây:
   * không có trạng thái "ghế đã đóng mà phân công còn mở".
   */
  async end(assignment: AssignmentRow, lead: SessionRow, askedBy: SessionId | null): Promise<{ closed: CloseReport; work: WorkEnd }> {
    const closed = await this.deps.closeLead(lead, askedBy, () => {
      this.store.moveAssignment(assignment.id, ["open"], "ending");
      this.submissions.abandon(assignment);
    });
    return { closed, work: await this.resume(assignment, askedBy) };
  }

  /** Làm tiếp việc gỡ worktree của một phân công đã đóng ghế, và kể nó đang ở đâu. */
  private async resume(assignment: AssignmentRow, askedBy: SessionId | null): Promise<WorkEnd> {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    return { handle: assignment.handle, title: assignment.title, branch: worktree.branch, target: worktree.target === null ? null : shortRef(worktree.target), path: worktree.path, outcome: await this.settle(worktree, askedBy) };
  }

  // --- Gỡ worktree (D72) ---

  /**
   * Gỡ một worktree nếu không mất gì; còn thứ sẽ mất thì thành một mục chờ người duyệt. Chạy lại bao nhiêu lần cũng được:
   * worktree đã rời tay tropero thì chỉ kể lại kết cục.
   */
  private settle(worktree: WorktreeRow, askedBy: SessionId | null): Promise<Retirement> {
    return this.settling.get(worktree.id) ?? this.alone(worktree.id, () => this.settleNow(worktree.id, askedBy));
  }

  /** Worktree này đang được xét hoặc gỡ ngay lúc này. */
  isRetiring(worktreeId: number): boolean {
    return this.settling.has(worktreeId);
  }

  /** Chạy một việc xét và gỡ khi mọi việc như thế đã xếp trước nó trong cùng repo đã xong. */
  private inTurn<T>(project: string, run: () => Promise<T>): Promise<T> {
    const result = (this.removals.get(project) ?? Promise.resolve()).then(run);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.removals.set(project, tail);
    void tail.then(() => {
      if (this.removals.get(project) === tail) this.removals.delete(project);
    });
    return result;
  }

  /** Chạy một việc trên một worktree khi không việc nào khác đang chạy trên nó. Người gọi đã kiểm `settling` ngay trước, không `await` ở giữa. */
  private alone(id: number, run: () => Promise<Retirement>): Promise<Retirement> {
    const next = run().finally(() => this.settling.delete(id));
    this.settling.set(id, next);
    return next;
  }

  private async settleNow(id: number, askedBy: SessionId | null): Promise<Retirement> {
    const worktree = this.store.getWorktree(id) as WorktreeRow;
    if (worktree.state === "removed") return { state: "removed", keptRef: worktree.keptRef };
    if (worktree.state === "kept") return { state: "kept" };
    const later = (outcome: Extract<Retirement, { state: "busy" | "failed" }>, why: string): Retirement => {
      this.retries.set(worktree.id, { at: this.clock.now() + RETRY_MS, why });
      return outcome;
    };
    // Điều thứ nhất của phép chứng minh: không phiên nào còn mở trong thư mục.
    const busy = () => {
      const sessions = this.occupants(worktree);
      return sessions.length === 0 ? null : later({ state: "busy", sessions }, `sessions are still open in it: ${sessions.join(", ")}`);
    };
    const occupied = busy();
    if (occupied) return occupied;
    try {
      return await this.inTurn(worktree.project, async () => {
        const findings = await this.inspect(worktree);
        // Một agent được cho làm tiếp trong lúc việc này chờ tới lượt hay Git đang xét thư mục: nó lại có người ở.
        const reoccupied = busy();
        if (reoccupied) return reoccupied;
        const losing = blockers(findings);
        const waiting = this.store.openApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
        if (losing.length === 0) {
          // Người đã tự dọn những thứ mục chờ duyệt liệt kê: không còn gì để hỏi.
          if (waiting) this.store.decideApproval(waiting.id, "canceled", "tropero", "nothing was left to lose");
          return await this.remove(worktree, findings, false);
        }
        const body = this.describeLoss(worktree, findings, losing);
        // Người đã duyệt đúng danh sách này rồi tropero chết trước khi gỡ: quyết định đó còn hiệu lực, không hỏi lại.
        const last = waiting ?? this.store.latestApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
        if (last?.state === "approved" && last.body === body) return await this.remove(worktree, findings, true);
        const approval = this.ask(worktree, body, askedBy ?? waiting?.askedBy ?? null);
        this.retries.set(worktree.id, { at: this.clock.now() + RECHECK_MS, why: "waiting for the user" });
        return { state: "approval", approval: approval.id, losing };
      });
    } catch (error) {
      return later({ state: "failed", reason: messageOf(error) }, messageOf(error));
    }
  }

  /** Các phiên còn mở trong thư mục của một worktree. */
  private occupants(worktree: WorktreeRow): string[] {
    return this.ledger
      .listOpenSessions()
      .filter((session) => session.cwd === worktree.path || session.cwd.startsWith(`${worktree.path}${path.sep}`))
      .map((session) => session.handle ?? session.id);
  }

  /** Hỏi người về việc gỡ một worktree. Thứ sẽ mất đã đổi thì mục cũ bị rút và một mục mới được đặt (`Approvals.put`). */
  private ask(worktree: WorktreeRow, body: string, askedBy: SessionId | null): ApprovalRow {
    return this.deps.approvals.put({ kind: REMOVE_WORKTREE, project: worktree.project, subject: subjectOf(worktree), askedBy, body, confirm: worktree.branch });
  }

  /** Agent của một worktree vừa được cho làm tiếp: thư mục lại có người ở, nên không còn gì để hỏi người. Chạy trong giao dịch mở lại phiên. */
  reoccupied(worktree: WorktreeRow): void {
    const waiting = this.store.openApprovalFor(REMOVE_WORKTREE, subjectOf(worktree));
    if (waiting) this.store.decideApproval(waiting.id, "canceled", "tropero", "its agent was continued in it");
    this.retries.delete(worktree.id);
  }

  /**
   * Hai chỗ mà việc gỡ một worktree dựa vào (D72, D74). `declaredAt`: commit để đọc khai báo của người, là đầu nhánh đích của
   * người. Worktree của một agent mọc từ nhánh của chủ nó, và nhánh đó có thể lại là nhánh của một worktree khác, do model viết:
   * đi ngược tới nhánh không phải của tropero. `mergedInto`: nơi gần nhất còn đó mà việc trên nhánh phải đã nằm trong; nhánh của
   * chủ đã bị gỡ thì là ref lưu của nó, không có thì là nơi chính nhánh đó đổ về.
   */
  private async grounds(worktree: WorktreeRow): Promise<{ declaredAt: string | null; mergedInto: string | null }> {
    let mergedInto: string | null = null;
    for (let at = worktree; ; ) {
      // Chủ không đứng trên nhánh nào: commit riêng của worktree là thứ nằm sau commit nó mọc ra.
      if (at.target === null) return { declaredAt: at.base, mergedInto: mergedInto ?? at.base };
      const tip = await resolveCommit(at.project, at.target);
      const above = this.store.worktreeOnBranch(at.project, shortRef(at.target));
      mergedInto ??= tip ?? (above?.keptRef ? await resolveCommit(at.project, above.keptRef) : null);
      if (!above) return { declaredAt: tip, mergedInto };
      at = above;
    }
  }

  /** Khai báo của người cho một worktree, đọc ở đầu nhánh đích của người; `null`: nhánh đó không còn. */
  async declaredFor(worktree: WorktreeRow): Promise<Declared | null> {
    const { declaredAt } = await this.grounds(worktree);
    return declaredAt === null ? null : this.declared(worktree.project, declaredAt);
  }

  private async inspect(worktree: WorktreeRow): Promise<RemovalFindings> {
    // Danh sách "dựng lại được" đọc ở nhánh đích của người lúc này, như mọi thứ người khai (D74).
    const { declaredAt, mergedInto } = await this.grounds(worktree);
    const declared = declaredAt === null ? null : await this.declared(worktree.project, declaredAt);
    return inspectRemoval(worktree.project, { path: worktree.path, branch: worktree.branch, target: mergedInto, rebuildable: declared?.ok ? declared.declaration.worktree.rebuildable : [] });
  }

  /** Gỡ thư mục và nhánh; commit chưa nằm trong nhánh đích được giữ dưới một ref trước đã. `force`: người đã duyệt việc bỏ file. */
  private async remove(worktree: WorktreeRow, findings: RemovalFindings, force: boolean): Promise<Retirement> {
    const keep = `refs/tropero/kept/${worktree.name}`;
    // HEAD lạc khỏi nhánh của worktree: thứ được giữ là commit đang mở, còn nhánh thì để nguyên vì đầu của nó chưa được xét.
    const kept = await removeWorktree(worktree.project, { path: worktree.path, branch: worktree.branch, head: findings.head, keepRef: findings.head !== null && findings.unmerged ? keep : null, deleteBranch: findings.strayHead === null, force });
    // Nhánh đã mất: một lần gỡ trước đã đi tới đó rồi chết trước khi ghi sổ cái. Ref lưu nó để lại, nếu có, vẫn là nơi commit nằm.
    const keptRef = kept ?? (findings.head === null && (await resolveCommit(worktree.project, keep)) !== null ? keep : null);
    this.ledger.transaction(() => {
      this.store.retireWorktree(worktree.id, "removed", { keptRef });
      const assignment = this.store.assignmentOfWorktree(worktree.id);
      if (assignment) this.store.moveAssignment(assignment.id, ["ending"], "ended", keptRef ? `commits kept at ${keptRef}` : null);
    });
    this.retries.delete(worktree.id);
    return { state: "removed", keptRef };
  }

  /** Nội dung của một mục chờ duyệt: dựng từ thứ Git báo, không từ lời của agent nào. */
  private describeLoss(worktree: WorktreeRow, findings: RemovalFindings, losing: string[]): string {
    const assignment = this.store.assignmentOfWorktree(worktree.id);
    const whose = assignment ? `tropero ended the work of ${assignment.handle} ("${assignment.title}")` : `The agent ${worktree.name} has finished, and tropero`;
    const shown = losing.slice(0, LOSING_LINES).map((line) => `- ${quotePath(line)}`);
    if (losing.length > shown.length) shown.push(`- … and ${losing.length - shown.length} more`);
    const commits =
      findings.head !== null && findings.unmerged
        ? `Commits of branch ${worktree.branch} that are not in ${worktree.target === null ? "any other branch" : shortRef(worktree.target)} are not at stake: on approval tropero first keeps them under refs/tropero/kept/${worktree.name}.`
        : "";
    return [
      `${whose} ${assignment ? "and " : ""}wants to remove its worktree at ${worktree.path}. These things exist only there and would be deleted with it:`,
      ...shown,
      commits,
      "Approve: the worktree and these files are deleted. Deny: the worktree and its branch stay as they are, and tropero does not touch them again.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  // --- Hàng chờ duyệt (D73) ---

  private worktreeOf(approval: ApprovalRow): WorktreeRow | null {
    const id = Number(approval.subject.split(":")[1]);
    return approval.kind === REMOVE_WORKTREE && Number.isInteger(id) ? this.store.getWorktree(id) : null;
  }

  private item(approval: ApprovalRow): InboxItem {
    const worktree = this.worktreeOf(approval);
    const assignment = worktree ? this.store.assignmentOfWorktree(worktree.id) : null;
    const who = assignment?.handle ?? worktree?.name ?? approval.subject;
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      subject: approval.kind,
      session: who,
      tree: who,
      owner: null,
      title: assignment?.title ?? "",
      what: `Removing the worktree of ${who} would delete files that exist nowhere else`,
      text: approval.body,
      done: `${assignment ? `Closed ${who} and left its worktree in place` : `${who} has finished, and its worktree was left in place`}. tropero removes nothing there until you decide.`,
      next: [`tropero approve ${approval.id}${approval.confirm ? ` ${approval.confirm}` : ""}`, `tropero deny ${approval.id}`],
      since: approval.createdAt,
      waitingMs: this.clock.now() - approval.createdAt,
      needsYou: true,
      act: { kind: "decide", id: approval.id, confirm: approval.confirm },
    };
  }

  /**
   * Quyết định của người về việc gỡ một worktree. Duyệt một việc làm mất dữ liệu phải gõ lại tên nhánh (`confirm`), hoặc `yes`
   * cho kịch bản.
   */
  private async decide(found: ApprovalRow, input: DecideInput): Promise<Decision> {
    const operation = "orchestrator.decide";
    const refuse = (category: "invalid_request" | "target_not_found", message: string, nextAction: string) => new TroperoError({ category, operation, message, nextAction });
    const subject = this.worktreeOf(found);
    // Vòng quét đang xét đúng worktree này: chờ nó xong, vì nó có thể vừa gỡ được mà không cần ai duyệt.
    while (subject && this.settling.has(subject.id)) await this.settling.get(subject.id)?.catch(() => undefined);
    const approval = this.store.getApproval(found.id) as ApprovalRow;
    const settled = () => refuse("invalid_request", `Item ${input.id} was already ${this.store.getApproval(input.id)?.state ?? "decided"}.`, 'Run "tropero inbox" to see what is still waiting.');
    if (approval.state !== "open") throw settled();
    const worktree = this.worktreeOf(approval);
    if (!worktree) throw new TroperoError({ category: "internal_failure", operation, message: `Item ${input.id} is of a kind this version of tropero cannot decide: ${approval.kind}.` });
    if (input.approve && approval.confirm !== null && input.yes !== true && input.confirm !== approval.confirm) {
      throw refuse("invalid_request", `Approving item ${input.id} deletes files that exist nowhere else. Repeat the branch name to confirm.`, `tropero approve ${input.id} ${approval.confirm}`);
    }
    const what = `the worktree at ${worktree.path}`;
    if (!input.approve) {
      if (!this.store.decideApproval(approval.id, "denied", "user")) throw settled();
      this.ledger.transaction(() => {
        this.store.retireWorktree(worktree.id, "kept", { note: "the user chose to keep it" });
        const assignment = this.store.assignmentOfWorktree(worktree.id);
        if (assignment) this.store.moveAssignment(assignment.id, ["ending"], "ended", "worktree kept");
      });
      this.retries.delete(worktree.id);
      return { kind: "remove_worktree", id: approval.id, approved: false, what, outcome: { state: "kept" } };
    }
    return { kind: "remove_worktree", id: approval.id, approved: true, what, outcome: await this.alone(worktree.id, () => this.inTurn(worktree.project, () => this.removeApproved(approval, worktree, what))) };
  }

  /**
   * Gỡ một worktree mà người vừa duyệt, tới lượt nó trong hàng gỡ của repo. Mọi thứ được xét lại ngay trước khi gỡ: thư mục lại có phiên mở thì mục bị rút; thứ sẽ
   * mất khác với thứ mục đã liệt kê thì mục bị thay bằng một mục mới và không gì bị xoá.
   */
  private async removeApproved(approval: ApprovalRow, worktree: WorktreeRow, what: string): Promise<Retirement> {
    const operation = "orchestrator.decide";
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const failed = (error: unknown, nextAction: string) => new TroperoError({ category: "internal_failure", operation, message: `Git could not remove ${what}: ${messageOf(error)}`, nextAction, cause: error });
    const withdrawn = () => {
      const sessions = this.occupants(worktree);
      if (sessions.length === 0) return null;
      this.reoccupied(worktree);
      return refuse(
        `Item ${approval.id} is withdrawn: ${sessions.join(", ")} ${sessions.length === 1 ? "is" : "are"} working in that worktree again. Nothing was deleted.`,
        "tropero asks again if the worktree still holds files that exist nowhere else when that work has ended.",
      );
    };
    const occupied = withdrawn();
    if (occupied) throw occupied;
    let findings: RemovalFindings;
    try {
      findings = await this.inspect(worktree);
    } catch (error) {
      throw failed(error, `Nothing was deleted, and item ${approval.id} is still waiting.`);
    }
    const reoccupied = withdrawn();
    if (reoccupied) throw reoccupied;
    const losing = blockers(findings);
    if (losing.length > 0) {
      const body = this.describeLoss(worktree, findings, losing);
      if (body !== approval.body) {
        const now = this.ask(worktree, body, approval.askedBy);
        throw refuse(`What removing ${what} would delete has changed since item ${approval.id} was written, so that item is withdrawn. Nothing was deleted.`, `Item ${now.id} of "tropero inbox" lists what is there now.`);
      }
    }
    if (!this.store.decideApproval(approval.id, "approved", "user")) throw refuse(`Item ${approval.id} was already ${this.store.getApproval(approval.id)?.state ?? "decided"}.`, 'Run "tropero inbox" to see what is still waiting.');
    try {
      return await this.remove(worktree, findings, true);
    } catch (error) {
      // Thư mục đã đi mà Git hỏng ở bước sau (xoá nhánh): quyết định của người đã có hiệu lực, vòng quét làm nốt phần còn lại.
      if (!existsSync(worktree.path)) throw failed(error, "The directory and the files in it were deleted. tropero finishes the rest on its own; nothing more is needed from you.");
      // Quyết định chưa có hiệu lực nào: mục trở lại hàng chờ, kèm lý do.
      this.store.reopenApproval(approval.id, messageOf(error));
      throw failed(error, `Nothing was deleted, and item ${approval.id} is waiting again.`);
    }
  }

  // --- Thứ các nơi khác cần nhìn ---

  /** Một phân công như Lead của nó thấy: cho lời mở, và cho bản bàn giao khi Lead đổi phiên. */
  view(assignment: AssignmentRow, worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow): AssignmentView {
    return {
      from: this.ledger.getSession(assignment.delegatedBy)?.handle ?? "the Manager",
      title: assignment.title,
      goal: assignment.body,
      acceptance: assignment.brief.acceptance,
      constraints: assignment.brief.constraints,
      writes: assignment.brief.writes,
      cwd: assignment.cwd,
      branch: worktree.branch,
      target: worktree.target === null ? worktree.base.slice(0, 10) : shortRef(worktree.target),
      base: worktree.base,
    };
  }

  /** Lần nộp gần nhất của một phân công, viết cho phiên mới của Lead mang nó. */
  submitted(assignment: AssignmentRow): string {
    return this.submissions.forLead(assignment);
  }

  /** Báo cáo chưa giao của một dự án, cũ trước (D76). */
  pendingReports(project: string, limit: number): WorkReportRow[] {
    return this.store.undeliveredReports(project).slice(0, limit);
  }

  /** Các báo cáo của một lô như Manager đọc chúng: thân do tropero dựng từ sổ cái, Git và transcript lúc gửi (D76, D88). */
  reportViews(reports: WorkReportRow[], reader: SessionId): Promise<WorkReportView[]> {
    return this.reports.views(reports, reader);
  }

  /** Thân của một báo cáo về worktree không dựng được hoặc về một lần nộp. */
  private reportBody(report: WorkReportRow, assignment: AssignmentRow): string {
    if (report.event !== NOT_STARTED) return this.submissions.reportBody(report, assignment) ?? `(${report.event})`;
    const detail = (report.detail ?? {}) as { reason?: string };
    return `tropero could not set up the worktree for this work, so ${assignment.handle} was never opened and nothing of the project was changed. The cause:\n${quoteAgentText(detail.reason ?? "(not recorded)")}`;
  }

  /** Việc đã giao của từng dự án, cho người đứng ngoài: phân công chưa kết thúc, và hàng các lần nộp tropero chưa xét xong. */
  overview(): ProjectWorkView[] {
    const now = this.clock.now();
    const projects = new Map<string, { view: ProjectWorkView; queued: Array<{ id: number; lead: string }> }>();
    for (const assignment of this.store.standingAssignments()) {
      const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
      const latest = this.store.submissionsOf(assignment.id).at(-1) ?? null;
      const entry = projects.get(assignment.project) ?? { view: { project: assignment.project, work: [], queue: [] }, queued: [] };
      projects.set(assignment.project, entry);
      entry.view.work.push({
        lead: assignment.handle,
        title: assignment.title,
        state: assignment.state as ProjectWorkView["work"][number]["state"],
        branch: worktree.branch,
        target: shortRef(worktree.target ?? worktree.base),
        path: worktree.path,
        ageMs: now - assignment.createdAt,
        submission: latest ? { head: latest.head, state: latest.state, reason: latest.reason } : null,
        standing: `${this.submissions.standing(assignment, false)}${assignment.state === "ending" && this.retries.has(worktree.id) ? `; its worktree is still there: ${quotePath(truncateMiddle(this.retries.get(worktree.id)?.why ?? "", 200))}` : ""}`,
      });
      if (latest && (latest.state === "queued" || latest.state === "checking")) entry.queued.push({ id: latest.id, lead: assignment.handle });
    }
    return [...projects.values()].map(({ view, queued }) => ({ ...view, queue: queued.sort((a, b) => a.id - b.id).map((entry) => entry.lead) }));
  }

  // --- Thứ cấp trên của một Lead đọc về việc của nó (D88) ---

  /** Phân công của một Lead trong một vế câu; `null` với Lead không mang phân công. */
  staffLine(seat: SessionRow): string | null {
    const assignment = this.assignmentOf(seat);
    return assignment ? this.reports.line(assignment) : null;
  }

  /** Mục về phân công của một Lead trong `inspect_staff`; `null` với Lead không mang phân công. */
  staffSection(seat: SessionRow): string | null {
    const assignment = this.assignmentOf(seat);
    return assignment ? this.reports.section(assignment) : null;
  }

  /** Việc đã giao trong một dự án mà Lead chưa mở. */
  unopened(project: string): string[] {
    return this.reports.unopened(project);
  }

  /** Việc đang đứng của một dự án (D89): từng phân công chưa kết thúc, và từng mục của dự án đang chờ người duyệt. Mỗi mục một dòng. */
  standing(project: string): string[] {
    const waiting = this.store
      .openApprovals()
      .filter((approval) => approval.project === project)
      .map((approval) => `- Waiting for the user, as item ${approval.id} of "tropero inbox": ${this.item(approval).what}.`);
    return [...this.reports.standing(project), ...waiting];
  }
}

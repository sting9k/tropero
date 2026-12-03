import path from "node:path";
import { TroperoError, type Clock, type SessionId } from "@tropero/core";
import { advanceBranch, buildCandidate, changedPaths, currentBranch, diffStat, isAncestor, mergeBase, resolveCommit, treeState, underPrefix } from "@tropero/git";
import type { ApprovalRow, AssignmentRow, Claims, CriterionClaim, GateRunRow, Ledger, ReturnReason, SessionRow, SubmissionRow, WorkReportRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import { DECLARATION_DIR, type Declared } from "@tropero/project";
import { SETUP_GATE, gateSteps, type GateLine } from "./gates.ts";
import { laneOutside } from "./lanes.ts";
import { criterionId, describeAge, gateVerdict, listPaths, plural, quoteAgentText, quotePath, renderClaims, submissionIntegrated, submissionReturned, truncateMiddle, type GateFailure, type ReturnView } from "./messages.ts";
import type { Approvals, DecideInput } from "./approvals.ts";
import type { Decision, InboxItem, Landing, OrchestratorLimits, Submitted } from "./types.ts";

/** Loại mục chờ duyệt: một lần tích hợp cần người (D73, D75). */
export const INTEGRATE = "integrate";
/** `kind` của tin báo một Lead về kết cục của lần nộp. */
export const WORK_RETURN_KIND = "work_return";
export const WORK_INTEGRATED_KIND = "work_integrated";
/** Sự kiện của báo cáo lên Manager (D76) do hàng đợi này sinh ra. */
export const READY = "ready";
export const INTEGRATED = "integrated";
export const DECISION_VOID = "decision_void";
export const RETURNED_OFTEN = "returned_often";
export const BLOCKED = "blocked";

/** Git báo lỗi: thử lại sau chừng này. Chờ người hoặc chờ thứ chỉ người sửa được: xét lại thưa hơn. */
const RETRY_MS = 60_000;
const RECHECK_MS = 10 * 60_000;
/** Số lần một lần nộp được xử lý trong một lượt chạy hàng đợi trước khi phải nghỉ: một vòng lặp do lỗi không chiếm tiến trình. */
const STEPS_PER_RUN = 3;
/** Xét một lần nộp hỏng chừng này lần liền (Git, đĩa) thì không còn là chập chờn: Manager được báo. */
const STUMBLES_TOLD = 3;
const LISTED_FILES = 40;
/** Số tên file của một lần nộp được kể cho người quyết. */
const LISTED_CHANGED = 20;
const LISTED_SUBMISSIONS = 5;

const short = (commit: string | null) => (commit ?? "").slice(0, 10);
const shortRef = (ref: string) => ref.replace(/^refs\/heads\//, "");
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const seconds = (ms: number) => `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/**
 * Dữ kiện của một lần nộp đã qua bước xét, do tropero đo từ Git và từ mã thoát của các lệnh: thứ Manager và người đọc khi quyết.
 * Nằm trong `submissions.detail` từ lúc lần nộp sang `waiting`.
 */
interface Checked {
  /** Tổ tiên chung của nhánh và nhánh đích: phần chênh được đo từ đây. */
  base: string;
  /** Ứng viên là commit merge do tropero dựng, không phải chính đầu nhánh. */
  merged: boolean;
  files: number;
  insertions: number;
  deletions: number;
  /** Tên các file đã đổi, nhiều nhất `LISTED_CHANGED` cái đầu. */
  changed?: string[];
  /** Số cổng người khai ở nhánh đích lúc xét, kể cả lệnh dựng; 0: không lệnh nào của người đã chạy. */
  gates: number;
  /** Người đã `tropero trust` dự án. Chưa thì file khai báo không được đọc, và không lệnh nào trong đó chạy (D80). */
  trusted: boolean;
  /** Vì sao lần tích hợp này cần cả người duyệt, viết thành vế câu; `null`: quyết định của Manager là đủ. */
  human: string | null;
  /** File dưới `.tropero/` mà nhánh đổi. */
  declared: string[];
  /** Người đã duyệt. Đi theo lần nộp khi nó được xét lại vì nhánh đích đổi: người duyệt việc đưa đúng commit này vào. */
  approved: boolean;
  /** Đang chờ gì trên đường vào nhánh đích: người duyệt, hay checkout của người sạch lại. */
  hold: "user" | "checkout" | null;
  /** Thư mục của người đã được tiến cùng nhánh đích. */
  checkout?: string | null;
}

/** Dữ kiện của một lần bị trả về, nằm trong `submissions.detail`: đủ để dựng lại tin đã gửi Lead. */
interface Returned {
  files?: string[];
  now?: string | null;
  gate?: GateFailure & { merged: boolean };
}

export interface SubmissionDeps {
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  /** Thư mục của tropero trên máy này; `null`: tầng Manager đang tắt, không lần nộp nào được nhận hay xét. */
  dir: string | null;
  /** Bật khi tiến trình tắt: cổng đang chạy bị dừng, và lần nộp đang xét dở quay lại hàng đợi. */
  closing: AbortSignal;
  /** Xếp một vòng xử lý: có báo cáo mới cho một Manager. */
  wake(): void;
  /** Xếp một vòng xử lý cho một phiên: có tin mới cho nó trong hộp thư đi. */
  touch(id: SessionId): void;
  approvals: Approvals;
  onError(error: unknown): void;
  /** Điều người khai cho dự án ở một commit; dự án chưa được tin thì là các mặc định (D74, D80). */
  declared(project: string, commit: string): Promise<Declared>;
  trusted(project: string): boolean;
  /** Hàng chạy cổng của các dự án, dùng chung với các nhóm ứng viên. */
  gates: GateLine;
  /** Các chỗ một bộ lời khai không khớp với tiêu chí của phân công. */
  claimProblems(callerId: SessionId, acceptance: string[], criteria: CriterionClaim[]): string[];
}

/**
 * Hàng đợi nộp và tích hợp của các dự án (D75). Lead nộp một đầu nhánh; tropero xét nó (làn, ứng viên trên nhánh đích, cổng của
 * người trên đúng ứng viên đó); Manager quyết; tropero ghi ref và chứng minh bằng quan hệ tổ tiên.
 *
 * Mỗi dự án xét từng lần nộp một, vì các cổng dùng chung một worktree. Việc ghi ref của một dự án cũng đi từng cái một.
 * Mọi bước đổi trạng thái trong sổ cái bằng phép "so rồi đổi": Lead nộp bản mới, phân công kết thúc hay tiến trình chết giữa chừng
 * thì bước đang chạy dở tự bỏ, và lần chạy sau làm tiếp từ thứ sổ cái ghi.
 */
export class Submissions {
  private readonly deps: SubmissionDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  private readonly clock: Clock;
  /** Dự án đang có một lượt chạy hàng đợi. */
  private readonly draining = new Map<string, Promise<void>>();
  /** Việc ghi ref đang chạy hoặc đang chờ của từng dự án, nối đuôi nhau. */
  private readonly lines = new Map<string, Promise<unknown>>();
  /** Lần nộp đang được xét của từng dự án, và cách dừng các lệnh đang chạy cho nó. */
  private readonly checks = new Map<string, { id: number; abort: AbortController }>();
  /** Lần nộp chưa làm tiếp được: lúc sớm nhất được xét lại. Vô cực: chờ người quyết. */
  private readonly holds = new Map<number, number>();
  /** Số lần liền việc xét một lần nộp hỏng giữa chừng. */
  private readonly stumbles = new Map<number, number>();

  constructor(deps: SubmissionDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
    this.clock = deps.clock;
  }

  /** Còn việc đang chạy ở nền. */
  get busy(): boolean {
    return this.draining.size > 0 || this.lines.size > 0;
  }

  /** Số mục trong các bảng trong bộ nhớ, cho số đo nội bộ. */
  get counts(): { queues: number; holds: number } {
    return { queues: this.draining.size + this.lines.size + this.checks.size, holds: this.holds.size };
  }

  async settled(): Promise<void> {
    while (this.busy) await Promise.all([...this.draining.values(), ...this.lines.values()]);
  }

  /** Lúc khởi động: lần nộp đang xét dở là của một tiến trình đã chết. Nó được xét lại từ đầu; các lần chạy cổng cũ ở lại làm lịch sử. */
  recover(): void {
    this.store.requeueChecking();
  }

  /** Vòng quét: cho hàng đợi của mọi dự án còn việc chạy tiếp, và bỏ mốc chờ của những lần nộp đã có kết cục. */
  advance(): void {
    for (const id of this.holds.keys()) {
      const state = this.store.getSubmission(id)?.state;
      if (state !== "queued" && state !== "integrating") this.holds.delete(id);
    }
    for (const id of this.stumbles.keys()) if (this.store.getSubmission(id)?.state !== "queued") this.stumbles.delete(id);
    for (const project of this.store.projectsWithPendingSubmissions()) this.kick(project);
  }

  // --- Nộp ---

  /**
   * Nhận một lần nộp của Lead mang phân công. Bị từ chối khi lời khai không khớp tiêu chí, khi thư mục còn thứ chưa commit, và
   * khi nhánh không có gì mới so với nhánh đích. Trả về ngay; việc xét chạy ở nền và kết cục tới Lead bằng tin.
   */
  async submit(lead: SessionRow, assignment: AssignmentRow, worktree: WorktreeRow, claims: Claims): Promise<Submitted> {
    const operation = "tool.submit_work";
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const integrating = () => {
      const standing = this.store.standingSubmission(assignment.id);
      if (standing?.state === "integrating") {
        throw refuse(`Your submission of ${short(standing.head)} has been accepted and tropero is integrating it.`, "End your turn. A [tropero] message tells you the outcome; submit again only if it says the branch was sent back.");
      }
    };
    integrating();
    const problems = this.deps.claimProblems(lead.id, assignment.brief.acceptance, claims.criteria);
    if (problems.length > 0) {
      throw refuse(`Your submission does not answer the criteria of your assignment:\n${problems.map((problem) => `- ${problem}`).join("\n")}`, "Correct these and call submit_work again.");
    }
    const project = assignment.project;
    const target = worktree.target as string;
    const branch = await currentBranch(worktree.path);
    if (branch !== worktree.branch) {
      throw refuse(
        `Your worktree is ${branch === null ? "not on a branch (detached HEAD)" : `on branch ${branch}`}, not on ${worktree.branch}, the branch of your assignment.`,
        `Put the work on ${worktree.branch} (git switch ${worktree.branch}), then call submit_work again.`,
      );
    }
    const state = await treeState(worktree.path);
    const loose = [...state.conflicted.map((file) => `${file} (in conflict)`), ...state.modified.map((file) => `${file} (changed, not committed)`), ...state.untracked.map((file) => `${file} (not tracked)`)];
    if (loose.length > 0) {
      const shown = loose.slice(0, LISTED_FILES).map((line) => `- ${line}`);
      if (loose.length > shown.length) shown.push(`- … and ${loose.length - shown.length} more`);
      throw refuse(
        `${plural(loose.length, "file in your worktree is", "files in your worktree are")} not committed, and only what is committed on ${worktree.branch} can be integrated:\n${shown.join("\n")}`,
        "Commit what belongs to the work and delete what does not (git status shows both), then call submit_work again. If agents of yours are still working, wait for their results first.",
      );
    }
    const head = await resolveCommit(project, `refs/heads/${worktree.branch}`);
    if (head === null) throw new TroperoError({ category: "internal_failure", operation, message: `Branch ${worktree.branch} has no commit Git can read.` });
    const tip = await resolveCommit(project, target);
    if (tip !== null && (await isAncestor(project, head, tip))) {
      throw refuse(`Branch ${worktree.branch} has no commit that is not already in ${shortRef(target)}, so there is nothing to submit.`, "Commit the work on your branch first.");
    }
    const declared = tip === null ? null : await this.deps.declared(project, tip);

    // Sau các lần chờ Git: phân công có thể vừa kết thúc, và một quyết định có thể vừa tới.
    if (this.store.getAssignment(assignment.id)?.state !== "open") throw refuse("Your assignment has ended, so nothing more can be submitted for it.", "End your turn.");
    integrating();
    const { submission, withdrawn } = this.store.submit({ assignmentId: assignment.id, head, claims });
    for (const earlier of withdrawn) this.forget(project, earlier.id);
    this.kick(project);
    return {
      handle: assignment.handle,
      branch: worktree.branch,
      target: shortRef(target),
      head: submission.head,
      lane: assignment.brief.writes,
      gates: declared === null || !declared.ok ? null : gateSteps(declared.declaration).map((gate) => gate.name),
      replaced: withdrawn.length > 0,
    };
  }

  /** Bỏ mọi thứ trong bộ nhớ về một lần nộp vừa bị rút, và dừng các lệnh đang chạy cho nó. */
  private forget(project: string, id: number): void {
    this.holds.delete(id);
    const running = this.checks.get(project);
    if (running?.id === id) running.abort.abort();
  }

  /** Phân công kết thúc (gọi trong giao dịch đóng ghế): lần nộp còn trong hàng đợi bị rút, và mục chờ duyệt của nó bị huỷ. */
  abandon(assignment: AssignmentRow): void {
    const standing = this.store.standingSubmission(assignment.id);
    if (!standing) return;
    this.store.withdrawSubmissions(assignment.id, "the work ended");
    this.cancelApproval(standing.id, "the work ended");
    this.forget(assignment.project, standing.id);
  }

  // --- Hàng đợi của một dự án ---

  /** Cho hàng đợi của một dự án chạy, nếu nó chưa chạy. */
  private kick(project: string): void {
    if (this.deps.dir === null || this.deps.closing.aborted || this.draining.has(project)) return;
    const run = this.drain(project)
      .catch((error: unknown) => this.deps.onError(error))
      .finally(() => {
        this.draining.delete(project);
        // Một lần nộp tới đúng lúc lượt này vừa thấy hàng trống: chạy thêm một lượt cho nó.
        if (this.next(project) !== undefined) this.kick(project);
      });
    this.draining.set(project, run);
  }

  /** Lần nộp cũ nhất của dự án mà tropero làm tiếp được ngay lúc này. */
  private next(project: string): SubmissionRow | undefined {
    if (this.deps.closing.aborted) return undefined;
    const now = this.clock.now();
    return this.store.pendingSubmissions(project).find((submission) => (this.holds.get(submission.id) ?? 0) <= now && !this.halted(submission.assignmentId));
  }

  /** Lead của phân công này đang bị người dừng (D102): lần nộp của nó nằm yên tới khi nó chạy lại. */
  private halted(assignmentId: number): boolean {
    const leadId = this.store.getAssignment(assignmentId)?.leadId ?? null;
    return leadId !== null && this.ledger.getSession(leadId)?.haltedAt != null;
  }

  /** Các Lead này vừa bị dừng: lệnh đang chạy cho lần nộp của chúng dừng ngay, và lần nộp về lại hàng đợi. */
  release(leads: ReadonlySet<SessionId>): void {
    for (const running of this.checks.values()) {
      const submission = this.store.getSubmission(running.id);
      const leadId = submission ? (this.store.getAssignment(submission.assignmentId)?.leadId ?? null) : null;
      if (leadId !== null && leads.has(leadId)) running.abort.abort();
    }
  }

  private async drain(project: string): Promise<void> {
    const steps = new Map<number, number>();
    for (let next = this.next(project); next !== undefined; next = this.next(project)) {
      const taken = (steps.get(next.id) ?? 0) + 1;
      steps.set(next.id, taken);
      if (taken > STEPS_PER_RUN) {
        this.holds.set(next.id, this.clock.now() + RETRY_MS);
        continue;
      }
      if (next.state === "queued") await this.check(next.id);
      else {
        const id = next.id;
        await this.inLine(project, () => this.land(id, true));
      }
    }
  }

  /** Chạy một việc ghi ref của dự án sau mọi việc ghi ref đã xếp trước nó. */
  private inLine<T>(project: string, run: () => Promise<T>): Promise<T> {
    const next = (this.lines.get(project) ?? Promise.resolve()).then(run, run);
    const tail: Promise<unknown> = next
      .catch(() => undefined)
      .finally(() => {
        if (this.lines.get(project) === tail) this.lines.delete(project);
      });
    this.lines.set(project, tail);
    return next;
  }

  // --- Xét một lần nộp ---

  private async check(id: number): Promise<void> {
    if (!this.store.moveSubmission(id, ["queued"], "checking")) return;
    const submission = this.store.getSubmission(id) as SubmissionRow;
    const assignment = this.store.getAssignment(submission.assignmentId) as AssignmentRow;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const running = { id, abort: new AbortController() };
    const stop = () => running.abort.abort();
    this.checks.set(assignment.project, running);
    this.deps.closing.addEventListener("abort", stop, { once: true });
    try {
      await this.examine(submission, assignment, worktree, running.abort.signal);
      this.stumbles.delete(id);
    } catch (error) {
      // Git hỏng hay đĩa đầy: lần nộp quay lại hàng đợi, và được xét lại sau.
      this.holds.set(id, this.clock.now() + RETRY_MS);
      if (this.deps.closing.aborted) return;
      this.deps.onError(error);
      const stumbles = (this.stumbles.get(id) ?? 0) + 1;
      this.stumbles.set(id, stumbles);
      // Hỏng mãi cùng một chỗ thì chỉ người sửa được: Manager được báo một lần cho mỗi lý do, và lần nộp vẫn được xét lại.
      if (stumbles >= STUMBLES_TOLD) this.park(this.store.getSubmission(id) as SubmissionRow, `tropero could not run its checks (${truncateMiddle(messageOf(error), 300)})`);
    } finally {
      this.deps.closing.removeEventListener("abort", stop);
      this.checks.delete(assignment.project);
      // Bị ngắt vì nhánh đích vừa đổi, hoặc hỏng: về lại hàng đợi. Lần nộp đã có kết cục thì ở yên.
      // Tiến trình đang tắt thì không ghi gì nữa: `recover` của lần chạy sau đưa nó về hàng đợi.
      if (!this.deps.closing.aborted) this.store.moveSubmission(id, ["checking"], "queued");
    }
  }

  private async examine(submission: SubmissionRow, assignment: AssignmentRow, worktree: WorktreeRow, signal: AbortSignal): Promise<void> {
    const { id, head } = submission;
    const project = assignment.project;
    const target = worktree.target as string;
    // Sau mỗi lần chờ Git hay chờ một lệnh: lần nộp còn là của lượt xét này thì mới được ghi gì vào sổ cái.
    const mine = () => !signal.aborted && this.store.getSubmission(id)?.state === "checking";

    const tip = await resolveCommit(project, target);
    const now = await resolveCommit(project, `refs/heads/${worktree.branch}`);
    // Cổng, chế độ ghép và ai duyệt: đọc ở đầu nhánh đích, không bao giờ ở nhánh được nộp (D74).
    const declared = tip === null ? null : await this.deps.declared(project, tip);
    if (!mine()) return;
    if (tip === null || declared === null) return this.park(submission, `the target branch ${shortRef(target)} no longer exists in the repository`);
    if (now !== head) return this.sendBack(submission, "checking", "branch_moved", { now });
    if (!declared.ok) return this.park(submission, `the project file .tropero/project.json on ${shortRef(target)} cannot be used (${declared.problems.join("; ")})`);
    const declaration = declared.declaration;

    const base = (await mergeBase(project, tip, head)) ?? worktree.base;
    const changed = [...new Set((await changedPaths(project, base, head)).map((entry) => entry.path))];
    if (!mine()) return;
    const lane = assignment.brief.writes;
    if (lane !== null) {
      // Làn tính từ thư mục làm việc của Lead; Git tính từ gốc repo.
      const inside = path.relative(worktree.path, assignment.cwd).split(path.sep).join("/");
      const prefix = inside === "" ? "" : `${inside}/`;
      const outside = changed.filter((file) => {
        const local = underPrefix(file, prefix);
        return local === null || laneOutside([local], lane) !== null;
      });
      if (outside.length > 0) return this.sendBack(submission, "checking", "out_of_lane", { files: outside });
    }

    const candidate = await buildCandidate(project, {
      target: tip,
      head,
      mode: declaration.integration.mode,
      message: `Merge branch '${worktree.branch}' into ${shortRef(target)}\n\n${assignment.title} (${assignment.handle}); merged by tropero.`,
    });
    if (!mine()) return;
    if (candidate.kind === "base_moved") return this.sendBack(submission, "checking", "base_moved", { files: candidate.conflicts }, { targetAt: tip });
    if (candidate.kind === "conflict") return this.sendBack(submission, "checking", "conflict", { files: candidate.files }, { targetAt: tip });

    const steps = gateSteps(declaration);
    const failure = await this.deps.gates.run({ project, commit: candidate.commit, steps, label: `submission-${id}`, of: { submissionId: id, requestId: null }, signal });
    if (!mine()) return;
    if (failure) return this.sendBack(submission, "checking", "gate_failed", { gate: { ...failure, merged: candidate.merged } }, { targetAt: tip, candidate: candidate.commit });

    const stat = await diffStat(project, base, head);
    if (!mine()) return;
    const declaredFiles = changed.filter((file) => file.startsWith(DECLARATION_DIR));
    const before = submission.detail as Partial<Checked> | null;
    const checked: Checked = {
      base,
      merged: candidate.merged,
      ...stat,
      changed: changed.slice(0, LISTED_CHANGED),
      gates: steps.length,
      trusted: this.deps.trusted(project),
      human:
        declaration.integration.approval === "human"
          ? "this project asks for your approval of every integration"
          : declaredFiles.length > 0
            ? "the branch changes files under .tropero/, which hold your own settings for this project"
            : null,
      declared: declaredFiles,
      approved: before?.approved === true,
      hold: null,
    };
    // Đã có quyết định từ trước (nhánh đích đổi sau khi Manager quyết): quyết định là về đúng commit này, nên không hỏi lại.
    const decided = submission.decidedBy !== null;
    const moved = this.ledger.transaction(() => {
      if (!this.store.moveSubmission(id, ["checking"], decided ? "integrating" : "waiting", { targetAt: tip, candidate: candidate.commit, detail: checked })) return false;
      this.store.clearReturns(assignment.id);
      if (!decided) this.store.insertReport({ assignmentId: assignment.id, event: READY, detail: { submission: id } });
      return true;
    });
    if (moved) this.deps.wake();
  }

  /**
   * Một lần nộp chưa xét được vì một thứ chỉ người sửa được (nhánh đích mất, file khai báo hỏng): nó ở lại hàng đợi, được xét lại
   * thưa, và Manager được báo một lần cho mỗi lý do.
   */
  private park(submission: SubmissionRow, why: string): void {
    const told = (submission.detail as { waiting?: string } | null)?.waiting === why;
    this.holds.set(submission.id, this.clock.now() + RECHECK_MS);
    const parked = this.ledger.transaction(() => {
      if (!this.store.moveSubmission(submission.id, ["checking"], "queued", { detail: { ...(submission.detail as object | null), waiting: why } })) return false;
      if (!told) this.store.insertReport({ assignmentId: submission.assignmentId, event: BLOCKED, detail: { submission: submission.id, why } });
      return true;
    });
    if (parked && !told) this.deps.wake();
  }

  /** Ghế Manager mà một Lead đang trả lời: Manager đang mở của dự án, không có thì là ghế đã giao việc. */
  private managerOf(assignment: AssignmentRow): string {
    const open = this.ledger.openSeats().find((seat) => seat.role === "manager" && seat.project === assignment.project);
    return open?.handle ?? this.ledger.getSession(assignment.delegatedBy)?.handle ?? "the Manager";
  }

  private returnView(submission: SubmissionRow, assignment: AssignmentRow, worktree: WorktreeRow, reason: ReturnReason, facts: Returned, targetAt: string | null): ReturnView {
    return {
      manager: this.managerOf(assignment),
      branch: worktree.branch,
      target: shortRef(worktree.target as string),
      head: submission.head,
      reason,
      files: facts.files ?? [],
      lane: assignment.brief.writes,
      targetAt,
      now: facts.now ?? null,
      decided: submission.decidedBy !== null,
      gate: facts.gate ?? null,
    };
  }

  /**
   * Trả một lần nộp về Lead của nó: ghi lý do và dữ kiện, đếm thêm một lần bị trả, và báo Lead bằng một tin mở lượt.
   * Manager chỉ được báo khi quyết định của chính nó vừa mất hiệu lực, hoặc khi nhánh bị trả quá nhiều lần liền (D75).
   */
  private sendBack(submission: SubmissionRow, from: "checking" | "integrating", reason: ReturnReason, facts: Returned, built: { targetAt?: string; candidate?: string } = {}): void {
    const assignment = this.store.getAssignment(submission.assignmentId) as AssignmentRow;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const lead = assignment.leadId === null ? null : this.ledger.getSession(assignment.leadId);
    const sent = this.ledger.transaction(() => {
      if (!this.store.moveSubmission(submission.id, [from], "returned", { reason, detail: facts, ...built })) return false;
      const returns = this.store.noteReturn(assignment.id);
      this.cancelApproval(submission.id, "the submission was sent back");
      if (lead && lead.closedAt === null) {
        const view = this.returnView(submission, assignment, worktree, reason, facts, built.targetAt ?? submission.targetAt);
        this.ledger.enqueueMessage({ recipientId: lead.id, kind: WORK_RETURN_KIND, body: submissionReturned(view), behavior: "queue" });
      }
      if (submission.decidedBy !== null) this.store.insertReport({ assignmentId: assignment.id, event: DECISION_VOID, detail: { submission: submission.id } });
      else if (returns % this.deps.limits.submitMaxReturns === 0) this.store.insertReport({ assignmentId: assignment.id, event: RETURNED_OFTEN, detail: { submission: submission.id, returns } });
      return true;
    });
    this.holds.delete(submission.id);
    if (!sent) return;
    if (lead) this.deps.touch(lead.id);
    this.deps.wake();
  }

  // --- Quyết định và việc ghi ref ---

  /**
   * Quyết định của Manager (hoặc của người, thay nó) cho một lần nộp đang chờ. `head` phải là commit của đúng lần nộp đó:
   * một quyết định về bản đã cũ bị từ chối. Trả về khi ref đã ghi xong, hoặc khi biết vì sao chưa ghi được.
   */
  async integrate(by: string, assignment: AssignmentRow, input: { head: string; byUser: boolean }): Promise<Landing> {
    const operation = "tool.integrate_branch";
    const handle = assignment.handle;
    const refuse = (category: "invalid_request" | "agent_busy", message: string, nextAction: string) => new TroperoError({ category, operation, message, nextAction });
    const submission = this.store.standingSubmission(assignment.id);
    if (!submission) {
      const last = this.store.submissionsOf(assignment.id).at(-1);
      const fate = !last
        ? `${handle} has not submitted anything yet.`
        : `${handle} has no submission waiting for a decision: its latest one (${short(last.head)}) ${last.state === "integrated" ? "is already integrated" : last.state === "returned" ? `was sent back to it (${last.reason})` : "was withdrawn"}.`;
      throw refuse("invalid_request", fate, `A work report arrives when ${handle} has a submission that passed tropero's checks. There is nothing to decide until then.`);
    }
    if (submission.state === "queued" || submission.state === "checking") {
      throw refuse("agent_busy", `tropero is still checking the submission of ${handle} (${short(submission.head)}).`, "Decide when the work report about it arrives. If it does not pass, it goes back to the Lead and there is nothing to decide.");
    }
    if (submission.state === "integrating") {
      throw refuse("invalid_request", `The submission of ${handle} (${short(submission.head)}) has already been decided by ${submission.decidedBy}, and tropero is integrating it.`, "A work report tells you the outcome. There is nothing more to decide.");
    }
    const given = input.head.trim().toLowerCase();
    if (!/^[0-9a-f]{7,40}$/.test(given) || !submission.head.startsWith(given)) {
      throw refuse(
        "invalid_request",
        `"${truncateMiddle(input.head.trim(), 60)}" is not the commit of the submission that is waiting. ${handle} submitted ${submission.head}, and a decision is about one exact commit.`,
        `Read the latest work report about ${handle}, which is about that commit, and decide on it only after checking it.`,
      );
    }
    // Người tự gõ quyết định này ở dòng lệnh, với đúng commit: đó đã là lời duyệt của họ.
    const detail = input.byUser ? { detail: { ...(submission.detail as Checked), approved: true } } : {};
    if (!this.store.moveSubmission(submission.id, ["waiting"], "integrating", { decidedBy: by, ...detail })) {
      throw refuse("invalid_request", `The submission of ${handle} changed while you were deciding.`, "Call list_staff to see where it stands.");
    }
    return this.inLine(assignment.project, () => this.land(submission.id, false));
  }

  /**
   * Đưa một lần nộp đã có quyết định vào nhánh đích (D75). Gọi lại bao nhiêu lần cũng được: mỗi lần làm tiếp từ thứ Git và sổ cái
   * cho thấy. `report`: người đã quyết không đang chờ lời gọi này, nên Manager được báo kết cục bằng một báo cáo.
   */
  private async land(id: number, report: boolean): Promise<Landing> {
    const submission = this.store.getSubmission(id);
    if (!submission || submission.state !== "integrating") return { state: "returned", reason: submission?.reason ?? "withdrawn" };
    const assignment = this.store.getAssignment(submission.assignmentId) as AssignmentRow;
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const project = assignment.project;
    const targetRef = worktree.target as string;
    const target = shortRef(targetRef);
    const checked = submission.detail as Checked;
    const candidate = submission.candidate as string;
    try {
      const now = await resolveCommit(project, `refs/heads/${worktree.branch}`);
      if (this.deps.closing.aborted) return { state: "failed", reason: "tropero is stopping" };
      // Người dừng Lead trong lúc lần nộp chờ tới lượt ghi ref hay Git đang đọc nhánh (D102): nhánh đích không đổi sau một lệnh
      // dừng. Lần nộp ở lại `integrating`, và vòng quét làm tiếp từ đây khi Lead chạy lại. Từ đây tới lệnh ghi ref không còn quãng chờ nào.
      if (this.halted(assignment.id)) return { state: "halted", target };
      if (now !== submission.head) {
        this.sendBack(submission, "integrating", "branch_moved", { now });
        return { state: "returned", reason: "branch_moved" };
      }
      if (checked.human !== null && !checked.approved) {
        const approval = this.ask(submission, checked, "user", this.describeApproval(submission, assignment, worktree, checked));
        return { state: "approval", approval: approval.id, why: "user", target };
      }
      const advance = await advanceBranch(project, { branch: target, from: submission.targetAt as string, to: candidate, reason: `tropero: integrate ${worktree.branch} (${assignment.handle})` });
      // Tiến trình đang tắt: ref có thể đã ghi xong. Lần chạy sau thấy nhánh đích đã chứa ứng viên và chỉ còn ghi lại vào sổ cái.
      if (this.deps.closing.aborted) return { state: "failed", reason: "tropero is stopping" };
      if (advance.kind === "dirty_checkout") {
        const approval = this.ask(submission, checked, "checkout", this.describeDirty(submission, assignment, advance));
        return { state: "approval", approval: approval.id, why: "checkout", target };
      }
      if (advance.kind === "moved") {
        // Nhánh đích đã chứa ứng viên: tiến trình trước ghi ref xong rồi chết trước khi ghi sổ cái. Việc đã xong, chỉ còn ghi lại.
        const done = advance.now !== null && (await isAncestor(project, candidate, advance.now));
        if (!done) {
          this.ledger.transaction(() => {
            if (this.store.moveSubmission(id, ["integrating"], "queued", { detail: { ...checked, hold: null } })) this.cancelApproval(id, "the target branch moved; tropero is checking the submission again");
          });
          this.holds.delete(id);
          this.kick(project);
          return { state: "rechecking", target };
        }
      }
      // Phép chứng minh (D75): đầu nhánh đã nộp là tổ tiên của nhánh đích như nó đang là.
      if (!(await isAncestor(project, submission.head, targetRef))) throw new Error(`${target} was moved, but ${short(submission.head)} is not an ancestor of it`);
      if (this.deps.closing.aborted) return { state: "failed", reason: "tropero is stopping" };
      const checkout = advance.kind === "advanced" ? advance.checkout : null;
      const lead = assignment.leadId === null ? null : this.ledger.getSession(assignment.leadId);
      this.ledger.transaction(() => {
        // Phân công kết thúc đúng lúc ref vừa ghi xong: sự thật là commit đã vào nhánh đích.
        if (!this.store.moveSubmission(id, ["integrating", "withdrawn"], "integrated", { reason: null, integratedAs: candidate, detail: { ...checked, hold: null, checkout } })) return;
        this.cancelApproval(id, "integrated");
        if (lead && lead.closedAt === null) {
          const body = submissionIntegrated({ manager: this.managerOf(assignment), by: submission.decidedBy === "the user" ? "The user" : `\`${submission.decidedBy}\``, target, head: submission.head, targetAt: submission.targetAt as string, commit: candidate, merged: checked.merged });
          this.ledger.enqueueMessage({ recipientId: lead.id, kind: WORK_INTEGRATED_KIND, body, behavior: "queue" });
        }
        if (report) this.store.insertReport({ assignmentId: assignment.id, event: INTEGRATED, detail: { submission: id } });
      });
      this.holds.delete(id);
      // Ứng viên của lần nộp đang xét dở trong dự án này được dựng trên nhánh đích cũ: nó được xét lại từ đầu.
      this.checks.get(project)?.abort.abort();
      if (lead) this.deps.touch(lead.id);
      this.deps.wake();
      return { state: "integrated", target, head: submission.head, commit: candidate, merged: checked.merged, checkout };
    } catch (error) {
      this.holds.set(id, this.clock.now() + RETRY_MS);
      if (!this.deps.closing.aborted) this.deps.onError(error);
      return { state: "failed", reason: messageOf(error) };
    }
  }

  // --- Mục chờ người duyệt (D73) ---

  /** Hỏi người về một lần tích hợp; một lần nộp có nhiều nhất một mục đang mở. */
  private ask(submission: SubmissionRow, checked: Checked, why: "user" | "checkout", body: string): ApprovalRow {
    // Chờ người duyệt thì không có gì để xét lại; chờ checkout sạch thì xét lại thưa, vì người có thể tự dọn.
    this.holds.set(submission.id, why === "user" ? Number.POSITIVE_INFINITY : this.clock.now() + RECHECK_MS);
    return this.deps.approvals.put(
      { kind: INTEGRATE, project: this.store.getAssignment(submission.assignmentId)?.project ?? null, subject: `submission:${submission.id}`, askedBy: null, body, confirm: null },
      () => this.store.noteSubmission(submission.id, { ...checked, hold: why }),
    );
  }

  private cancelApproval(submissionId: number, why: string): void {
    const open = this.store.openApprovalFor(INTEGRATE, `submission:${submissionId}`);
    if (open) this.store.decideApproval(open.id, "canceled", "tropero", why);
  }

  private submissionOf(approval: ApprovalRow): SubmissionRow | null {
    const id = Number(approval.subject.split(":")[1]);
    return approval.kind === INTEGRATE && Number.isInteger(id) ? this.store.getSubmission(id) : null;
  }

  /** Các cổng đã chạy cho một lần nộp, mỗi cổng một dòng với kết luận của nó. */
  private gateLines(submission: SubmissionRow, checked: Checked, yours: boolean): string[] {
    const runs = this.gateRuns(submission);
    if (runs.length > 0) return runs;
    if (checked.gates > 0) return ["(the record of the gate runs is no longer kept)"];
    const none = `no command of ${yours ? "yours" : "the user's"} has run on this work`;
    return [checked.trusted ? `This project declares no gates: ${none}.` : `${yours ? "You have" : "The user has"} not trusted this project ("tropero trust"), so tropero did not read its .tropero/project.json: ${none}.`];
  }

  /** Kết luận của từng lệnh đã chạy trên ứng viên của một lần nộp: lần thử cuối của mỗi lệnh. Rỗng khi không lệnh nào chạy trên nó. */
  private gateRuns(submission: SubmissionRow): string[] {
    const last = new Map<string, GateRunRow>();
    for (const run of this.store.gateRunsOf(submission.id)) if (run.commit === submission.candidate) last.set(run.gate, run);
    return [...last.values()].map((run) => {
      const name = run.gate === SETUP_GATE ? "the project's setup command" : run.gate;
      const verdict =
        run.verdict === "pass"
          ? "pass"
          : run.verdict === "flaky"
            ? `pass on attempt ${run.attempt}, after failing before (flaky)`
            : `FAILED: ${gateVerdict({ verdict: run.verdict, exitCode: run.exitCode, timeoutSeconds: Math.round(run.durationMs / 1_000) })}`;
      return `- ${name}: ${verdict} (${seconds(run.durationMs)})${run.required ? "" : "; not required"}`;
    });
  }

  /** Điều tropero đã đo về một lần nộp, cho Manager và cho người: ứng viên, phần chênh, làn, cổng. */
  private measured(submission: SubmissionRow, assignment: AssignmentRow, worktree: WorktreeRow, checked: Checked, yours: boolean): string[] {
    const target = shortRef(worktree.target as string);
    const lane = assignment.brief.writes;
    return [
      `- The commit that would become the head of ${target}: ${submission.candidate}, ${checked.merged ? `a merge commit tropero built from ${worktree.branch} at ${short(submission.head)} and ${target} at ${short(submission.targetAt)}` : `the head of ${worktree.branch} itself (${target} is at ${short(submission.targetAt)} and has not moved since the branch last took it in)`}.`,
      `- Changed since ${short(checked.base)}: ${plural(checked.files, "file", "files")} (+${checked.insertions} −${checked.deletions})${checked.changed?.length ? `: ${listPaths(checked.changed, checked.files)}` : ""}. ${lane === null ? "No lane was set for this work" : `All of it is inside its lane (${lane.map(quotePath).join(", ")})`}.`,
      `- Gates, run on that commit:`,
      ...this.gateLines(submission, checked, yours).map((line) => (line.startsWith("- ") ? `  ${line}` : `  - ${line}`)),
    ];
  }

  private describeApproval(submission: SubmissionRow, assignment: AssignmentRow, worktree: WorktreeRow, checked: Checked): string {
    const target = shortRef(worktree.target as string);
    return [
      `${submission.decidedBy} decided to integrate the work of ${assignment.handle} ("${assignment.title}") into ${target}, and ${checked.human}.`,
      "What tropero measured:",
      ...this.measured(submission, assignment, worktree, checked, true),
      ...(checked.declared.length > 0 ? ["Files under .tropero/ that it changes:", ...checked.declared.slice(0, LISTED_FILES).map((file) => `- ${quotePath(file)}`)] : []),
      `See the whole change with: git --git-dir=${assignment.project} diff ${submission.targetAt} ${submission.candidate}`,
      // Điều người duyệt là commit của Lead, như quyết định của Manager (D75, D94): nhánh đích đổi thì chính commit đó được xét lại.
      `Approve: tropero integrates ${worktree.branch} at ${short(submission.head)} into ${target}; as ${target} stands now, that moves it to the commit above. If ${target} moves first, tropero checks the same commit of ${worktree.branch} again on the new ${target} and integrates it once the checks pass, without asking you again. Deny: nothing is integrated, and ${assignment.handle} is told that you declined.`,
    ].join("\n");
  }

  private describeDirty(submission: SubmissionRow, assignment: AssignmentRow, advance: { path: string; changes: string[] }): string {
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const target = shortRef(worktree.target as string);
    const shown = advance.changes.slice(0, LISTED_FILES).map((file) => `- ${quotePath(file)}`);
    if (advance.changes.length > shown.length) shown.push(`- … and ${advance.changes.length - shown.length} more`);
    return [
      `The work of ${assignment.handle} ("${assignment.title}") passed tropero's checks and ${submission.decidedBy} decided to integrate it into ${target}. But ${target} is checked out at ${advance.path}${shown.length > 0 ? " with changes that are not committed:" : ", and Git would not fast-forward that checkout (the branch may be open in more than one directory)."}`,
      ...shown,
      `tropero never moves a branch under files someone is working on. Commit those changes or put them aside (git stash): tropero then fast-forwards that checkout to ${short(submission.candidate)} on its own within ten minutes, or at once when you approve.`,
      `Deny: nothing is integrated, and ${assignment.handle} is told that you declined.`,
    ].join("\n");
  }

  /** Một mục chờ duyệt về tích hợp, dưới dạng mục của `tropero inbox`. */
  item(approval: ApprovalRow): InboxItem {
    const submission = this.submissionOf(approval);
    const assignment = submission ? this.store.getAssignment(submission.assignmentId) : null;
    const worktree = assignment ? this.store.getWorktree(assignment.worktreeId) : null;
    const who = assignment?.handle ?? approval.subject;
    const target = worktree?.target ? shortRef(worktree.target) : "the target branch";
    const dirty = (submission?.detail as Checked | null)?.hold === "checkout";
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      subject: approval.kind,
      session: who,
      tree: who,
      owner: null,
      title: assignment?.title ?? "",
      what: dirty ? `The work of ${who} cannot go into ${target} while your checkout of ${target} has changes that are not committed` : `The work of ${who} is ready to go into ${target} and needs your approval`,
      text: approval.body,
      done: `Checked the work and recorded the decision to integrate it. ${target} has not moved${dirty ? ", and your files are as you left them" : ""}.`,
      next: [`tropero approve ${approval.id}`, `tropero deny ${approval.id}`],
      since: approval.createdAt,
      waitingMs: this.clock.now() - approval.createdAt,
      needsYou: true,
      act: { kind: "decide", id: approval.id, confirm: approval.confirm },
    };
  }

  /** Quyết định của người về một lần tích hợp đang chờ họ. Từ chối thì lần nộp về lại Lead với lý do `declined`. */
  async decide(approval: ApprovalRow, { approve }: DecideInput): Promise<Decision> {
    const operation = "orchestrator.decide";
    const gone = () => new TroperoError({ category: "invalid_request", operation, message: `Item ${approval.id} is no longer waiting: the submission it was about has moved on.`, nextAction: 'Run "tropero inbox" to see what is still waiting.' });
    const first = this.submissionOf(approval);
    const assignment = first ? this.store.getAssignment(first.assignmentId) : null;
    if (!first || !assignment) throw gone();
    // Một việc ghi ref của dự án đang chạy: chờ nó xong, vì nó có thể vừa đưa đúng lần nộp này vào.
    await this.lines.get(assignment.project);
    const submission = this.store.getSubmission(first.id) as SubmissionRow;
    if (submission.state !== "integrating" || this.store.getApproval(approval.id)?.state !== "open") throw gone();
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const what = `the integration of ${worktree.branch} into ${shortRef(worktree.target as string)}`;
    const work = { handle: assignment.handle, branch: worktree.branch };
    // Quyết định và hiệu lực của nó vào sổ cái cùng lúc: chết ngay sau đây thì người không bị hỏi lại.
    const checked = submission.detail as Checked;
    const decided = this.ledger.transaction(() => {
      if (!this.store.decideApproval(approval.id, approve ? "approved" : "denied", "user")) return false;
      if (approve) this.store.noteSubmission(submission.id, { ...checked, approved: checked.approved || checked.hold === "user", hold: null });
      else this.sendBack(submission, "integrating", "declined", {});
      return true;
    });
    if (!decided) throw gone();
    if (!approve) return { kind: "integrate", id: approval.id, approved: false, what, work, landing: { state: "returned", reason: "declined" } };
    this.holds.delete(submission.id);
    return { kind: "integrate", id: approval.id, approved: true, what, work, landing: await this.inLine(assignment.project, () => this.land(submission.id, true)) };
  }

  // --- Báo cáo lên Manager (D76) ---

  /** Lần nộp gần nhất của một phân công nói trong một vế câu. `toManager`: người đọc là Manager (`list_staff`), không phải người đứng ngoài. */
  standing(assignment: AssignmentRow, toManager = true): string {
    const latest = this.store.submissionsOf(assignment.id).at(-1);
    if (!latest) return "nothing submitted yet";
    const what = `submission ${short(latest.head)}`;
    switch (latest.state) {
      case "queued":
      case "checking":
        return `${what} being checked by tropero`;
      case "waiting":
        return `${what} passed tropero's checks and waits for ${toManager ? "your" : "the Manager's"} decision`;
      case "integrating":
        return this.holds.get(latest.id) === Number.POSITIVE_INFINITY ? `${what} waits for ${toManager ? "the user's" : "your"} approval` : `${what} being integrated`;
      case "integrated":
        return `${what} integrated`;
      case "returned":
        return `${what} sent back to it (${latest.reason})`;
      default:
        return `${what} withdrawn (${latest.reason})`;
    }
  }

  /** Lần nộp gần nhất của một phân công, nói với phiên mới của Lead mang nó: phiên trước đã nộp, phiên này chưa thấy gì. */
  forLead(assignment: AssignmentRow): string {
    const latest = this.store.submissionsOf(assignment.id).at(-1);
    if (!latest) return "Nothing has been submitted yet.";
    const what = `The earlier session submitted ${short(latest.head)}`;
    const manager = this.managerOf(assignment);
    switch (latest.state) {
      case "queued":
      case "checking":
        return `${what}, and tropero is checking it: add no commits to the branch until its outcome arrives.`;
      case "waiting":
        return `${what}. It passed tropero's checks and waits for the decision of ${manager}: add no commits to the branch unless ${manager} asks for a change.`;
      case "integrating":
        return `${what}. It passed tropero's checks and the decision to integrate it has been made: add no commits to the branch until its outcome arrives.`;
      case "integrated":
        return `${what}, and it was integrated as ${short(latest.integratedAs)}. Do not start further work on your own.`;
      case "returned":
        return `${what}, and it was sent back (${latest.reason}). The earlier session was told what to fix; when the branch does not show it, submit again and tropero says it again.`;
      default:
        return `${what}, and it was withdrawn (${latest.reason}).`;
    }
  }

  /** Các lần nộp gần đây của một phân công, cũ trước, và kết luận cổng của lần mới nhất đã được xét: cho `inspect_staff`. */
  history(assignment: AssignmentRow): string[] {
    const all = this.store.submissionsOf(assignment.id);
    if (all.length === 0) return [`${assignment.handle} has submitted nothing yet.`];
    const now = this.deps.clock.now();
    const lines = all.slice(-LISTED_SUBMISSIONS).map((submission) => {
      const state =
        submission.state === "returned" || submission.state === "withdrawn"
          ? `${submission.state} (${submission.reason})`
          : submission.state === "waiting"
            ? "passed tropero's checks, waits for a decision"
            : submission.state === "integrated"
              ? `integrated as ${short(submission.integratedAs)}`
              : submission.state;
      return `- ${submission.head}, submitted ${describeAge(now - submission.createdAt)} ago: ${state}`;
    });
    const earlier = all.length > LISTED_SUBMISSIONS ? [`${plural(all.length - LISTED_SUBMISSIONS, "earlier submission is", "earlier submissions are")} not listed.`] : [];
    const checked = all.findLast((submission) => this.gateRuns(submission).length > 0);
    const gates = checked
      ? [`What the user's commands said about ${short(checked.head)}, run on the commit ${short(checked.candidate)}:`, ...this.gateRuns(checked)]
      : ["No command of the user's has run on a submission of this work."];
    return [...earlier, ...lines, ...gates];
  }

  /** Thân của một báo cáo do hàng đợi này sinh ra, dựng từ sổ cái lúc gửi; `null` với sự kiện của nơi khác. */
  reportBody(report: WorkReportRow, assignment: AssignmentRow): string | null {
    const detail = (report.detail ?? {}) as { submission?: number; returns?: number; why?: string };
    const submission = detail.submission === undefined ? null : this.store.getSubmission(detail.submission);
    if (![READY, INTEGRATED, DECISION_VOID, RETURNED_OFTEN, BLOCKED].includes(report.event)) return null;
    if (!submission) return "(the submission this report was about is no longer on record)";
    const worktree = this.store.getWorktree(assignment.worktreeId) as WorktreeRow;
    const handle = assignment.handle;
    const target = shortRef(worktree.target as string);
    const sentBack = () => {
      const facts = (submission.detail ?? {}) as Returned;
      const gate = facts.gate ? ` (${facts.gate.name === SETUP_GATE ? "the project's setup command" : `gate ${facts.gate.name}`}: ${gateVerdict(facts.gate)})` : "";
      return `${submission.reason}${gate}`;
    };
    switch (report.event) {
      case READY: {
        if (submission.state !== "waiting") {
          const since =
            submission.state === "withdrawn"
              ? submission.reason === "superseded"
                ? `${handle} has submitted again since, and a report about the new submission follows when it has passed`
                : "the work has ended since"
              : submission.state === "integrated"
                ? "it has been integrated since"
                : submission.state === "integrating"
                  ? `${submission.decidedBy} has decided it since`
                  : `it has gone back to ${handle} since (${sentBack()})`;
          return `${handle} submitted ${short(submission.head)} and it passed tropero's checks, but it is no longer waiting for your decision: ${since}.`;
        }
        const checked = submission.detail as Checked;
        const criteria = assignment.brief.acceptance.map((text, index) => {
          const claim = submission.claims.criteria.find((entry) => entry.id === criterionId(index));
          return { id: criterionId(index), text, status: claim?.status ?? "not_checked", evidence: claim?.evidence ?? "" };
        });
        return [
          `${handle} submitted branch ${worktree.branch} at ${submission.head} to go into ${target}. It passed tropero's checks and waits for your decision.`,
          "What tropero measured:",
          ...this.measured(submission, assignment, worktree, checked, false),
          ...(checked.human === null ? [] : [`This integration also needs the user's approval (${checked.human.replace("your approval", "the user's approval").replace("your own settings", "the user's own settings")}): when you decide to integrate, tropero asks the user before it moves ${target}.`]),
          "",
          `What ${handle} says, which tropero has not checked:`,
          renderClaims(criteria, submission.claims.gaps, this.deps.limits.evidenceMaxChars).trimEnd(),
          "",
          `Compare what the user asked for, and each criterion, with the evidence before you decide: the files as submitted are in ${worktree.path}; inspect_staff shows what ${handle} delegated and what came back, and read_evidence opens a result. To integrate, call integrate_branch with staff "${handle}" and head "${submission.head}". If the work is not what the user asked for, do not integrate it: tell ${handle} what is missing with message_staff.`,
        ].join("\n");
      }
      case INTEGRATED:
        return submission.state === "integrated"
          ? `The submission of ${handle} that ${submission.decidedBy} decided to integrate is now in ${target}: ${target} is at ${short(submission.integratedAs)}, and tropero checked that ${short(submission.head)} is an ancestor of it. ${handle} has been told. Its assignment is still open: call end_work when there is nothing more for it to do.`
          : `(the submission of ${handle} is ${submission.state})`;
      case DECISION_VOID:
        return submission.reason === "declined"
          ? `The submission of ${handle} (${short(submission.head)}) was not integrated: the user declined it, and gave tropero no reason. ${handle} has been told to wait until it hears what to change. Ask the user what they want changed, if they have not said.`
          : `The submission of ${handle} (${short(submission.head)}) that ${submission.decidedBy} decided to integrate was not integrated: before tropero could move ${target}, things changed, and the submission went back to ${handle} (${sentBack()}). ${handle} has been told what to fix and will submit again; a new report follows when that submission has passed.`;
      case RETURNED_OFTEN:
        return `tropero has sent the branch of ${handle} back ${plural(detail.returns ?? 0, "time", "times")} in a row without a submission passing its checks. The latest reason: ${sentBack()}. ${handle} is told what to fix each time, so it may be stuck. inspect_staff shows what it is doing. If the work cannot be done as it was assigned, stop it with stop_lead and tell the user why.`;
      default:
        return `tropero cannot check the submission of ${handle} (${short(submission.head)}): ${quoteAgentText(detail.why ?? "(not recorded)")}. Only the user can repair that: tell the user. tropero looks again every ten minutes and checks the submission as soon as it can.`;
    }
  }
}

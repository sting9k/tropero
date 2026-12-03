import { randomInt } from "node:crypto";
import { TroperoError, type RequestId, type SessionId } from "@tropero/core";
import { diffStat, isAncestor, repoFacts, resolveCommit, treeOf } from "@tropero/git";
import type { ContestEntryRow, ContestRow, GateRunRow, Ledger, ResultRow, SessionRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import { passed, type Declared } from "@tropero/project";
import type { Evidence } from "./evidence.ts";
import { SETUP_GATE, gateSteps, type GateLine } from "./gates.ts";
import type { Isolation } from "./isolation.ts";
import type { ContestView } from "./messages.ts";

/** Git báo lỗi lúc xét: thử lại sau chừng này, và thôi sau chừng này lần. */
const RETRY_MS = 60_000;
const JUDGE_ATTEMPTS = 3;
const LABELS = "ABC";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Thứ một lời giao có `candidates` cần biết trước khi mở agent nào: đọc Git một lần, cho cả nhóm. */
export interface ContestTerms {
  project: string;
  /** Commit mọi ứng viên mọc ra. */
  base: string;
  /** Commit mà cổng của nhóm được đọc ở đó (D91). */
  gatesAt: string;
  /** Tên các lệnh sẽ chạy trên mỗi ứng viên, theo thứ tự. */
  gates: string[];
}

export interface ContestDeps {
  ledger: Ledger;
  isolation: Isolation;
  evidence: Evidence;
  gates: GateLine;
  /** Số ứng viên nhiều nhất của một lần giao; 1: tắt (D79). */
  max: number;
  /** Bật khi tiến trình tắt: cổng đang chạy bị dừng, và nhóm đang xét dở được xét lại ở lần chạy sau. */
  closing: AbortSignal;
  declared(project: string, commit: string): Promise<Declared>;
  /** Đầu nhánh đích của phân công mà cây của phiên này đang làm; `null`: cây không mang phân công nào. */
  targetTip(owner: SessionRow): Promise<string | null>;
  /** Xếp một vòng xử lý cho một phiên: bảng của nó đã sẵn. */
  touch(id: SessionId): void;
  /** Báo cho chủ một điều về các ứng viên của nó, gắn với nhiệm vụ của một ứng viên. */
  alert(requestId: RequestId, body: string): void;
  onError(error: unknown): void;
}

/**
 * Nhóm ứng viên cho cùng một việc (D79, D91). Một lời giao có `candidates` mở N agent thường, mỗi agent một worktree từ cùng một
 * commit. Kết quả của chúng được giữ lại cho tới khi cả nhóm xong; rồi tropero chạy cổng của người trên từng tree khác nhau và
 * giao cho chủ một bảng dựng từ Git và từ mã thoát của cổng. Chủ chọn bằng cách ghép một nhánh; lớp này đọc điều đó từ Git.
 */
export class Contests {
  private readonly deps: ContestDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  /** Nhóm mà lời gọi mở nó còn đang tạo ứng viên: vòng quét chưa xét. */
  private readonly launching = new Set<number>();
  /** Nhóm đang được xét, và cách dừng các lệnh đang chạy cho nó. */
  private readonly judging = new Map<number, { run: Promise<void>; abort: AbortController }>();
  /** Nhóm mà lần xét gần nhất hỏng: số lần đã hỏng, và lúc sớm nhất được xét lại. */
  private readonly retries = new Map<number, { failed: number; at: number }>();

  constructor(deps: ContestDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
  }

  /** Số ứng viên nhiều nhất mà `delegate_agent` nhận; dưới 2: tham số không có trong lược đồ. */
  get max(): number {
    return this.deps.max;
  }

  get busy(): boolean {
    return this.judging.size > 0;
  }

  /** Số mục trong các bảng trong bộ nhớ, cho số đo nội bộ. */
  get counts(): Record<string, number> {
    return { contestsLaunching: this.launching.size, contestsJudging: this.judging.size, contestRetries: this.retries.size };
  }

  async settled(): Promise<void> {
    while (this.busy) await Promise.all([...this.judging.values()].map((group) => group.run));
  }

  // --- Mở một nhóm ---

  /**
   * Kiểm một lời giao có `candidates` trước khi giữ chỗ cho agent nào. Bị từ chối khi người chưa bật, khi thư mục không nằm trong
   * repo Git, và khi dự án không có cổng bắt buộc nào: không có cổng thì không có gì ngoài lời kể của agent để so các ứng viên.
   */
  async terms(owner: SessionRow, count: number, operation: string): Promise<ContestTerms> {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const single = 'Leave out "candidates" to start one agent.';
    // Nhân chi phí lên là quyết định của phiên trả lời người (D93): agent tầng giữa không mở nhóm ứng viên.
    if (owner.role === "agent") throw refuse("Only a Lead can start several candidates for one task.", single);
    if (this.deps.max < 2) throw refuse("Starting several candidates for one task is turned off.", `${single} The user turns it on with: tropero config set delegate.candidates 3`);
    if (!Number.isInteger(count) || count < 2 || count > this.deps.max) throw refuse(`"candidates" must be a whole number from 2 to ${this.deps.max}.`, single);
    const facts = await repoFacts(owner.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so candidates cannot each get a worktree of their own.", single);
    const base = await resolveCommit(owner.cwd, "HEAD");
    if (base === null) throw refuse("Your directory has no commit yet, so candidates have nothing to start from.", single);
    const project = facts.commonDir;
    const gatesAt = (await this.deps.targetTip(owner)) ?? base;
    const declared = await this.deps.declared(project, gatesAt);
    if (!declared.ok) throw refuse(`The project file .tropero/project.json at commit ${gatesAt.slice(0, 10)} cannot be used (${declared.problems.join("; ")}), so there are no gates to compare candidates by.`, `${single} Tell the user about the file.`);
    if (!declared.declaration.gates.some((gate) => gate.required)) {
      throw refuse(
        "This project has no required gate, so tropero has nothing to compare candidates by except their own accounts.",
        `${single} A gate is a command the user declares in .tropero/project.json of a project they have trusted with "tropero trust"; tell the user if several candidates are worth that.`,
      );
    }
    return { project, base, gatesAt, gates: gateSteps(declared.declaration).map((gate) => gate.name) };
  }

  /** Ghi một nhóm sắp có ứng viên. Người gọi phải gọi `launched` khi đã thử mở xong mọi ứng viên. */
  open(owner: SessionRow, terms: ContestTerms, title: string, asked: number): ContestRow {
    const contest = this.store.insertContest({ ownerId: owner.id, project: terms.project, title, base: terms.base, gatesAt: terms.gatesAt, asked });
    this.launching.add(contest.id);
    return contest;
  }

  /** Lời gọi mở nhóm đã thử xong mọi ứng viên. Không ứng viên nào mở được thì nhóm bị bỏ. */
  launched(contest: ContestRow): void {
    this.launching.delete(contest.id);
    if (this.store.contestEntries(contest.id).length === 0) this.store.voidContest(contest.id);
  }

  /** Ứng viên của một nhóm chưa có kết luận: đổi việc của nó thì không còn gì để so. `null`: không phải. */
  openContestOf(agentId: SessionId): ContestRow | null {
    const entry = this.store.contestEntryOfSession(agentId);
    const contest = entry ? this.store.getContest(entry.contestId) : null;
    return contest?.state === "open" ? contest : null;
  }

  // --- Xét ---

  /** Vòng quét: nhóm nào đã đủ kết quả thì được xét; nhóm mất chủ hoặc không có ứng viên thì bị bỏ. */
  advance(now: number): void {
    for (const contest of this.store.openContests()) {
      if (this.launching.has(contest.id) || this.judging.has(contest.id)) continue;
      const entries = this.store.contestEntries(contest.id);
      const owner = this.ledger.getSession(contest.ownerId);
      if (!owner || owner.closedAt !== null || entries.length === 0) {
        this.drop(contest);
        continue;
      }
      // Chủ đang bị dừng (D102): không lệnh nào chạy cho nó, và nhóm được xét khi người cho nó chạy lại.
      if (owner.haltedAt !== null) continue;
      if ((this.retries.get(contest.id)?.at ?? 0) > now || this.deps.closing.aborted) continue;
      if (entries.some((entry) => this.ledger.resultForRequest(entry.requestId) === null)) continue;
      const abort = new AbortController();
      const run = this.judge(contest, entries, AbortSignal.any([this.deps.closing, abort.signal]))
        .then(() => void this.retries.delete(contest.id))
        // Bị ngắt giữa chừng không phải là một lần xét hỏng.
        .catch((error: unknown) => (abort.signal.aborted ? undefined : this.failed(contest, entries, error, now)))
        .finally(() => this.judging.delete(contest.id));
      this.judging.set(contest.id, { run, abort });
    }
  }

  /** Chủ bị dừng hoặc bị đóng: lệnh cổng đang chạy cho các nhóm của nó dừng ngay, không chờ hết lệnh. */
  release(owners: ReadonlySet<SessionId>): void {
    for (const [id, group] of this.judging) {
      const contest = this.store.getContest(id);
      if (contest && owners.has(contest.ownerId)) group.abort.abort();
    }
  }

  /** Bỏ một nhóm: kết quả của các ứng viên từ đây đi như kết quả thường. */
  private drop(contest: ContestRow): void {
    this.retries.delete(contest.id);
    if (this.store.voidContest(contest.id)) this.deps.touch(contest.ownerId);
  }

  private failed(contest: ContestRow, entries: ContestEntryRow[], error: unknown, now: number): void {
    if (this.deps.closing.aborted) return;
    this.deps.onError(error);
    const failed = (this.retries.get(contest.id)?.failed ?? 0) + 1;
    if (failed < JUDGE_ATTEMPTS) return void this.retries.set(contest.id, { failed, at: now + RETRY_MS });
    // Git hay đĩa hỏng mãi: chủ không được chờ vô hạn. Nó nhận từng kết quả như thường, và được nói vì sao không có bảng.
    const first = entries[0] as ContestEntryRow;
    this.deps.alert(first.requestId, `tropero could not compare the candidates for "${contest.title}" (${messageOf(error)}), so no gate verdicts are attached. Their results follow as ordinary results: compare the branches yourself.`);
    this.drop(contest);
  }

  private async judge(contest: ContestRow, entries: ContestEntryRow[], signal: AbortSignal): Promise<void> {
    const { project } = contest;
    // Sau mỗi lần chờ Git hay chờ một lệnh: nhóm còn mở và chủ còn chạy thì mới được ghi gì vào sổ cái.
    const mine = () => {
      const owner = this.ledger.getSession(contest.ownerId);
      return !signal.aborted && this.store.getContest(contest.id)?.state === "open" && owner?.closedAt === null;
    };
    await this.deps.isolation.measure();
    // Dự án bị thôi tin từ lúc giao: không lệnh nào của nó chạy nữa (D80), và bảng nói rõ là không cổng nào đã chạy.
    const declared = await this.deps.declared(project, contest.gatesAt);
    const steps = declared.ok ? gateSteps(declared.declaration) : [];
    // Thứ tự xét là thứ tự xáo: nhãn A/B/C không theo thứ tự các agent được mở.
    const order = [...entries];
    for (let index = order.length - 1; index > 0; index -= 1) {
      const other = randomInt(index + 1);
      [order[index], order[other]] = [order[other] as ContestEntryRow, order[index] as ContestEntryRow];
    }
    const byTree = new Map<string, { requestId: RequestId; passed: boolean; label: string | null }>();
    const judged: Array<Pick<ContestEntryRow, "requestId" | "label" | "outcome" | "detail">> = [];
    let listed = 0;
    for (const entry of order) {
      const result = this.ledger.resultForRequest(entry.requestId);
      const work = result?.work ?? null;
      const out = (outcome: "no_result" | "unread" | "no_commit") => void judged.push({ requestId: entry.requestId, label: null, outcome, detail: {} });
      if (!result || (result.status !== "completed" && result.status !== "partial")) out("no_result");
      else if (!work || work.error !== null || work.head === null) out("unread");
      else if (work.commits === 0) out("no_commit");
      else {
        const tree = await treeOf(project, work.head);
        const stat = await diffStat(project, work.from ?? work.base, work.head);
        let seen = byTree.get(tree);
        const twin = seen !== undefined;
        if (!seen) {
          // Một lần chạy cho mỗi tree: hai commit cùng tree cho cùng một thư mục làm việc.
          const failure = await this.deps.gates.run({ project, commit: work.head, steps, label: `candidate-${entry.requestId}`, of: { submissionId: null, requestId: entry.requestId }, signal });
          if (!mine()) return;
          seen = { requestId: entry.requestId, passed: failure === null, label: failure === null ? (LABELS[listed++] as string) : null };
          byTree.set(tree, seen);
        }
        judged.push({
          requestId: entry.requestId,
          label: seen.label,
          outcome: !seen.passed ? "gate_failed" : twin ? "same_as" : "listed",
          detail: { head: work.head, tree, files: stat.files, insertions: stat.insertions, deletions: stat.deletions, ranAs: seen.requestId },
        });
      }
    }
    if (!mine()) return;
    if (this.store.judgeContest(contest.id, judged)) this.deps.touch(contest.ownerId);
  }

  // --- Giao ---

  /**
   * Chia các kết quả chưa giao của một chủ: kết quả thường, và kết quả của các nhóm đã có kết luận (mỗi nhóm đi thành một bảng).
   * Kết quả của nhóm chưa có kết luận không nằm ở phần nào: chúng được giữ lại.
   */
  sort(results: ResultRow[]): { plain: ResultRow[]; judged: Array<{ contest: ContestRow; results: ResultRow[] }> } {
    const plain: ResultRow[] = [];
    const judged = new Map<number, { contest: ContestRow; results: ResultRow[] }>();
    for (const result of results) {
      const contest = this.store.contestOfRequest(result.requestId);
      if (!contest || contest.state === "void") plain.push(result);
      else if (contest.state === "judged") {
        const group = judged.get(contest.id) ?? { contest, results: [] };
        group.results.push(result);
        judged.set(contest.id, group);
      }
    }
    return { plain, judged: [...judged.values()] };
  }

  /** Bảng của một nhóm đã có kết luận, dựng từ sổ cái: giao lại bao nhiêu lần cũng là đúng bảng đó. */
  view(contest: ContestRow): ContestView {
    const entries = this.store.contestEntries(contest.id).map((entry) => {
      const result = this.ledger.resultForRequest(entry.requestId) as ResultRow;
      return { entry, result: this.deps.evidence.view(result) };
    });
    const handleOf = (requestId: RequestId) => entries.find((other) => other.entry.requestId === requestId)?.result.handle ?? requestId;
    /** Kết luận của từng cổng trên một ứng viên: dòng cuối của mỗi cổng là kết luận của nó, kể cả sau một lần xét lại. */
    const verdicts = (requestId: RequestId) => {
      const last = new Map<string, { name: string; required: boolean; verdict: GateRunRow["verdict"]; exitCode: number | null; logPath: string }>();
      for (const run of this.store.gateRunsOfRequest(requestId)) {
        last.delete(run.gate);
        last.set(run.gate, { name: run.gate === SETUP_GATE ? "setup" : run.gate, required: run.required, verdict: run.verdict, exitCode: run.exitCode, logPath: run.logPath });
      }
      return [...last.values()];
    };
    const view: ContestView = { title: contest.title, asked: contest.asked, started: entries.length, base: contest.base, listed: [], left: [] };
    for (const { entry, result } of entries) {
      const ranAs = entry.detail.ranAs ?? entry.requestId;
      if (entry.outcome === "listed" && result.work) {
        view.listed.push({
          label: entry.label as string,
          handle: result.handle,
          ref: result.ref,
          status: result.status,
          branch: result.work.branch,
          commits: result.work.commits,
          files: entry.detail.files ?? 0,
          insertions: entry.detail.insertions ?? 0,
          deletions: entry.detail.deletions ?? 0,
          changed: result.work.changed,
          changedCount: result.work.changedCount,
          outside: result.work.outside,
          outsideCount: result.work.outsideCount,
          lane: result.work.lane,
          gates: verdicts(entry.requestId).map(({ name, required, verdict }) => ({ name, required, verdict })),
          criteria: (result.criteria ?? []).map((claim) => ({ id: claim.id, status: claim.status })),
        });
      } else if (entry.outcome === "same_as") {
        view.left.push({ handle: result.handle, why: `committed exactly the same content as candidate ${entry.label}, so it is not listed twice` });
      } else if (entry.outcome === "gate_failed") {
        const gate = verdicts(ranAs).find((run) => run.required && !passed(run.verdict));
        const what = !gate ? "failed a required gate" : gate.verdict === "timed_out" ? `ran out of time in the required gate "${gate.name}"` : gate.verdict === "error" ? `could not be run through the required gate "${gate.name}"` : `failed the required gate "${gate.name}"${gate.exitCode === null ? "" : ` (exit code ${gate.exitCode})`}`;
        // Đầu ra của lệnh là thứ duy nhất nói vì sao; chủ đọc nó ở file, bảng thì không chép lại.
        const how = gate ? `${what}; the command's output is in ${gate.logPath}` : what;
        view.left.push({ handle: result.handle, why: ranAs === entry.requestId ? how : `committed exactly the same content as ${handleOf(ranAs)}, which ${how}` });
      } else if (entry.outcome === "no_commit") {
        view.left.push({ handle: result.handle, why: "committed nothing on its branch" });
      } else if (entry.outcome === "unread") {
        view.left.push({ handle: result.handle, why: `left a branch tropero could not read${result.work?.error ? ` (${result.work.error})` : ""}` });
      } else {
        view.left.push({ handle: result.handle, why: `ended as ${result.status}${result.reason ? ` (${result.reason})` : ""}, with no finished work to compare` });
      }
    }
    view.listed.sort((a, b) => a.label.localeCompare(b.label));
    return view;
  }

  // --- Gỡ ---

  /**
   * Worktree của một ứng viên mà không ai còn cần, dù nhánh của nó chưa nằm trong nhánh của chủ: nó không có trong bảng, hoặc chủ
   * đã ghép một bản khác của nhóm (D91). Commit của nó vẫn được giữ ở ref lưu lúc gỡ (D72).
   */
  async released(agentId: SessionId, worktree: WorktreeRow): Promise<boolean> {
    const entry = this.store.contestEntryOfSession(agentId);
    if (!entry || entry.outcome === null) return false;
    if (entry.outcome !== "listed") return true;
    const tip = worktree.target === null ? null : await resolveCommit(worktree.project, worktree.target);
    if (tip === null) return false;
    for (const other of this.store.contestEntries(entry.contestId)) {
      if (other.requestId !== entry.requestId && other.outcome === "listed" && other.detail.head && (await isAncestor(worktree.project, other.detail.head, tip))) return true;
    }
    return false;
  }
}

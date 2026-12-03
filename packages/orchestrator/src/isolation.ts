import { existsSync } from "node:fs";
import path from "node:path";
import { TroperoError, isTroperoError, type SessionId } from "@tropero/core";
import { addWorktree, changedPaths, commitsAhead, currentBranch, mergeBase, repoFacts, resolveCommit, treeState, underPrefix, withPrefix } from "@tropero/git";
import type { Ledger, ResultWork, SessionRow, WorkStore, WorktreeRow } from "@tropero/ledger";
import type { Declared } from "@tropero/project";
import { laneOutside } from "./lanes.ts";

/** Số đường dẫn nhiều nhất trong mỗi danh sách của một số đo; phần còn lại chỉ được đếm. */
const LISTED_PATHS = 20;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Nơi một agent cách ly làm việc, lúc nó sắp được mở. */
export interface Place {
  worktree: WorktreeRow;
  /** Thư mục làm việc của agent: cùng vị trí trong repo với thư mục của chủ. */
  cwd: string;
  /** Lệnh dựng môi trường người khai cho dự án; `null`: không có, hoặc dự án chưa được tin. Agent tự chạy khi cần (D90). */
  setup: string | null;
  /** Số thay đổi chưa commit trong thư mục của chủ lúc giao: chúng không có trong worktree của agent. */
  ownerDirty: number;
}

export interface IsolationDeps {
  ledger: Ledger;
  /** Thư mục của tropero trên máy này; `null`: tầng worktree đang tắt. */
  dir: string | null;
  /** Thư mục chứa mọi worktree của một dự án. */
  root(project: string): Promise<string>;
  /** Tên worktree chưa ai dùng trong dự án. */
  freeName(project: string, root: string, wanted: string): Promise<string>;
  /** Khai báo của người cho một worktree, đọc ở đầu nhánh đích của người chứ không ở nhánh của chủ agent (D74); `null`: nhánh đó không còn. */
  declaredFor(worktree: WorktreeRow): Promise<Declared | null>;
  /** Gỡ một worktree vừa tạo mà không dùng tới, theo đường gỡ thường. */
  /** Gỡ ở nền một worktree chưa ai dùng; không chờ, và không ném lỗi. */
  discard(worktree: WorktreeRow): void;
}

/**
 * Worktree riêng của agent (D78, D90): tạo lúc giao việc, đo nhánh lúc giao kết quả. Việc gỡ đi chung đường với worktree của
 * phân công, ở `Work`.
 *
 * Làn của một agent cách ly được đo trên những gì đã commit vào nhánh của nó; thứ chưa commit không nằm trên nhánh và được
 * kể riêng. Đường dẫn trong số đo tính từ thư mục làm việc của agent, cùng toạ độ với làn.
 */
export class Isolation {
  private readonly deps: IsolationDeps;
  private readonly ledger: Ledger;
  private readonly store: WorkStore;
  /** Worktree đang được tạo trong tiến trình này: vòng quét không coi chúng là phần dở của một tiến trình đã chết. */
  private readonly creating = new Set<number>();

  constructor(deps: IsolationDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.store = deps.ledger.work;
  }

  /**
   * Thư mục này có nằm trong một repo Git không, xét bằng vài lần `stat`: đủ để quyết tham số `isolation` có mặt trong lược đồ
   * hay không mà không chạy Git ở mỗi lần hỏi danh sách tool. Lời gọi thật vẫn hỏi Git.
   */
  offered(cwd: string): boolean {
    if (this.deps.dir === null) return false;
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      if (existsSync(path.join(dir, ".git"))) return true;
      if (path.dirname(dir) === dir) return false;
    }
  }

  isCreating(worktreeId: number): boolean {
    return this.creating.has(worktreeId);
  }

  /**
   * Tạo worktree cho một agent sắp mở: mọc từ commit chủ đang đứng, trên nhánh `tropero/<tên agent>`. Ném `invalid_request`
   * khi không tạo được; thư mục, nhánh và dòng sổ cái đã tạo dở được gỡ ở nền. `at`: commit đã đọc sẵn, để các ứng viên của
   * một nhóm mọc từ cùng một chỗ dù chủ có commit thêm giữa chừng (D91).
   */
  async create(owner: SessionRow, handle: string, operation: string, at: string | null = null): Promise<Place> {
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
    const without = 'Leave out "isolation" to start the agent in your own directory, or tell the user.';
    if (this.deps.dir === null) throw refuse("Worktrees are turned off on this machine, so an agent cannot get one of its own.", without);
    const facts = await repoFacts(owner.cwd);
    if (!facts) throw refuse("Your working directory is not inside a Git repository, so an agent cannot get a worktree of its own.", without);
    const base = at ?? (await resolveCommit(owner.cwd, "HEAD"));
    if (base === null) throw refuse("Your directory has no commit yet, so a worktree has nothing to start from.", without);
    const branch = await currentBranch(owner.cwd);
    const project = facts.commonDir;
    const root = await this.deps.root(project);
    const name = await this.deps.freeName(project, root, handle);
    const worktree = this.store.insertWorktree({ project, name, path: path.join(root, name), branch: `tropero/${name}`, base, target: branch === null ? null : `refs/heads/${branch}` });
    this.creating.add(worktree.id);
    try {
      await addWorktree(project, { path: worktree.path, branch: worktree.branch, base, reason: `tropero: worktree of ${handle}` });
      const cwd = withPrefix(worktree.path, facts.prefix);
      if (!existsSync(cwd)) throw new Error(`your directory ${facts.prefix} is not in the commit ${base.slice(0, 10)} your checkout is at: commit it first`);
      const declared = await this.deps.declaredFor(worktree);
      const mine = await treeState(facts.toplevel);
      return { worktree, cwd, setup: declared?.ok ? declared.declaration.worktree.setup : null, ownerDirty: mine.modified.length + mine.conflicted.length + mine.untracked.length };
    } catch (error) {
      this.drop(worktree);
      throw isTroperoError(error) ? error : refuse(`tropero could not create a worktree for the agent: ${messageOf(error)}.`, without);
    }
  }

  /** Phiên của agent đã nằm trong sổ cái: worktree thuộc về nó. Chạy trong giao dịch ghi phiên. */
  bind(place: Place, sessionId: SessionId): void {
    this.store.readyWorktree(place.worktree.id, sessionId);
  }

  /** Việc mở agent đã xong, thành hay hỏng. Hỏng thì worktree vừa tạo được gỡ: chưa ai làm gì trong đó. */
  opened(place: Place, session: SessionRow | null): void {
    if (session === null) this.drop(place.worktree);
    else this.creating.delete(place.worktree.id);
  }

  /**
   * Gỡ ở nền, tới lượt nó trong hàng gỡ của repo. Người gọi không chờ: lần gỡ xếp trước nó có thể mất hàng phút, và lời gọi
   * `delegate_agent` đã hỏng, cùng lệnh dừng đang chờ nó, không có gì để chờ ở đó.
   */
  private drop(worktree: WorktreeRow): void {
    this.creating.delete(worktree.id);
    this.deps.discard(worktree);
  }

  /** Worktree riêng mà một agent đang làm việc trong đó; `null`: agent dùng chung thư mục với chủ, hoặc worktree đã bị gỡ. */
  placeOf(sessionId: SessionId): WorktreeRow | null {
    const worktree = this.store.worktreeOf(sessionId);
    return worktree && worktree.state === "ready" && this.store.assignmentOfWorktree(worktree.id) === null ? worktree : null;
  }

  /** Worktree riêng của một agent, kể cả khi đã bị gỡ. */
  everOf(sessionId: SessionId): WorktreeRow | null {
    const worktree = this.store.worktreeOf(sessionId);
    return worktree && this.store.assignmentOfWorktree(worktree.id) === null ? worktree : null;
  }

  /**
   * Thứ còn trong worktree của một agent mà chưa nằm trên nhánh: thay đổi chưa commit và file chưa theo dõi, dạng
   * `"modified: src/a.ts"`. Rỗng: không có gì, hoặc agent không có worktree riêng.
   */
  async loose(sessionId: SessionId): Promise<string[]> {
    const worktree = this.placeOf(sessionId);
    return worktree ? loose(await treeState(worktree.path)) : [];
  }

  /** Đo mọi kết quả chưa được đo của các agent có worktree riêng. Không ném lỗi: không đo được thì số đo nói vì sao. */
  async measure(): Promise<void> {
    for (const entry of this.store.unmeasuredResults()) {
      const worktree = this.everOf(entry.sessionId);
      if (worktree) this.store.setResultWork(entry.id, await this.read(entry.id, entry.sessionId, worktree));
    }
  }

  private async read(resultId: string, sessionId: SessionId, worktree: WorktreeRow): Promise<ResultWork> {
    const session = this.ledger.getSession(sessionId);
    const cwd = session?.cwd ?? worktree.path;
    const work: ResultWork = { branch: worktree.branch, path: cwd, base: worktree.base, head: null, commits: 0, changed: [], changedCount: 0, outside: [], outsideCount: 0, uncommitted: [], uncommittedCount: 0, error: null };
    try {
      if (worktree.state !== "ready") throw new Error("its worktree was removed before tropero read its branch");
      const head = await resolveCommit(worktree.project, `refs/heads/${worktree.branch}`);
      if (head === null) throw new Error(`the branch ${worktree.branch} no longer exists`);
      work.head = head;
      // Agent có thể đã ghép nhánh của chủ vào nhánh mình: phần của riêng nó tính từ tổ tiên chung, không từ lúc mọc.
      const tip = worktree.target === null ? null : await resolveCommit(worktree.project, worktree.target);
      const from = (tip === null ? null : await mergeBase(worktree.project, tip, head)) ?? worktree.base;
      work.from = from;
      work.commits = await commitsAhead(worktree.project, from, head);
      const inside = path.relative(worktree.path, cwd).split(path.sep).join("/");
      const prefix = inside === "" ? "" : `${inside}/`;
      const result = this.ledger.getResult(resultId);
      const lane = (result ? this.ledger.getRequest(result.requestId)?.brief?.writes : null) ?? null;
      const changed: string[] = [];
      const outside: string[] = [];
      for (const file of new Set((await changedPaths(worktree.project, from, head)).map((entry) => entry.path))) {
        const local = underPrefix(file, prefix);
        const shown = local ?? path.posix.relative(inside, file);
        changed.push(shown);
        if (local === null || lane === null || laneOutside([local], lane) !== null) outside.push(shown);
      }
      [work.changed, work.changedCount] = [changed.slice(0, LISTED_PATHS), changed.length];
      [work.outside, work.outsideCount] = [outside.slice(0, LISTED_PATHS), outside.length];
      if (existsSync(worktree.path)) {
        const left = loose(await treeState(worktree.path));
        [work.uncommitted, work.uncommittedCount] = [left.slice(0, LISTED_PATHS), left.length];
      }
    } catch (error) {
      work.error = messageOf(error);
    }
    return work;
  }
}

function loose(state: { modified: string[]; conflicted: string[]; untracked: string[] }): string[] {
  return [...state.modified.map((file) => `changed, not committed: ${file}`), ...state.conflicted.map((file) => `in conflict: ${file}`), ...state.untracked.map((file) => `not tracked: ${file}`)];
}

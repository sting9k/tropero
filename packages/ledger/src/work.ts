import type { SQLInputValue } from "node:sqlite";
import { TroperoError, asMessageId, asSessionId, type MessageId, type RequestId, type SessionId } from "@tropero/core";
import type { Brief, Claims, LeadMode, ResultWork } from "./ledger.ts";

type Row = Record<string, unknown>;

/** Phần của sổ cái mà một kho con cần: chạy SQL trong cùng kết nối, cùng giao dịch và cùng đồng hồ với `Ledger`. */
export interface Sql {
  run(sql: string, ...params: SQLInputValue[]): number;
  /** Chạy một lệnh `INSERT` và trả `rowid` của dòng vừa thêm. */
  insert(sql: string, ...params: SQLInputValue[]): number;
  get(sql: string, ...params: SQLInputValue[]): Row | undefined;
  all(sql: string, ...params: SQLInputValue[]): Row[];
  transaction<T>(fn: () => T): T;
  now(): number;
}

export type WorktreeState = "preparing" | "ready" | "removed" | "kept";

/** Một worktree do tropero tạo (D71). Ví dụ: `{ name: "lead-3-retry-login", branch: "tropero/lead-3-retry-login", target: "refs/heads/main", … }`. */
export interface WorktreeRow {
  id: number;
  project: string;
  name: string;
  path: string;
  /** Tên ngắn của nhánh, ví dụ `tropero/lead-3-retry-login`. */
  branch: string;
  /** Commit mà nhánh mọc từ đó. */
  base: string;
  /** Ref mà việc trên nhánh phải nằm trong đó thì gỡ mới không mất gì; `null`: không có nơi nào như thế. */
  target: string | null;
  /** Phiên làm việc trong worktree: Lead của một phân công, hoặc một agent cách ly. `null` khi phiên chưa mở. */
  sessionId: SessionId | null;
  state: WorktreeState;
  /** Ref giữ các commit chưa tích hợp của một worktree đã gỡ. */
  keptRef: string | null;
  note: string | null;
  createdAt: number;
  removedAt: number | null;
}

export type AssignmentState = "preparing" | "open" | "ending" | "ended" | "failed";
/** Các trạng thái mà một phân công còn chiếm chỗ của dự án. */
export const STANDING_ASSIGNMENTS: readonly AssignmentState[] = ["preparing", "open", "ending"];

/** Một phân công (D69): việc một Manager giao cho một Lead làm trong worktree riêng. */
export interface AssignmentRow {
  id: number;
  project: string;
  worktreeId: number;
  /** Tên của Lead, ví dụ `lead-3`: cấp lúc giao, trước khi phiên của nó mở. */
  handle: string;
  leadId: SessionId | null;
  /** Ghế Manager đã giao, và phiên host thứ mấy của ghế đó: để truy vết, không để kiểm quyền. */
  delegatedBy: SessionId;
  delegatedGeneration: number;
  provider: string;
  mode: LeadMode;
  /** Thư mục làm việc của Lead bên trong worktree. */
  cwd: string;
  title: string;
  /** Mục tiêu như Manager viết. Rỗng khi đã hết hạn lưu. */
  body: string;
  brief: Brief;
  /** Bản ghi lời của người với ghế Manager lúc giao (D70). */
  intentId: number | null;
  state: AssignmentState;
  note: string | null;
  /** Số lần nộp bị trả về liền nhau. */
  returns: number;
  createdAt: number;
  openedAt: number | null;
  endedAt: number | null;
  expiredAt: number | null;
}

export type ApprovalState = "open" | "approved" | "denied" | "canceled" | "expired";

/** Một mục chờ người duyệt (D73). Ví dụ: `{ id: 4, kind: "remove_worktree", subject: "worktree:12", confirm: "tropero/lead-3-retry-login", … }`. */
export interface ApprovalRow {
  id: number;
  kind: string;
  project: string | null;
  subject: string;
  askedBy: SessionId | null;
  body: string;
  /** Chữ người phải gõ lại khi duyệt một việc làm mất dữ liệu. */
  confirm: string | null;
  /** Bản ghi lời người mà phiên xin đang mang lúc xin (D103); `null` với mục do tropero tự đặt. */
  intentId: number | null;
  /** Đúng thứ sẽ được làm khi người duyệt, đã phân tích từ JSON; `null` với loại đọc lại mọi thứ từ sổ cái lúc duyệt. */
  payload: unknown;
  state: ApprovalState;
  decidedBy: string | null;
  note: string | null;
  createdAt: number;
  /** Mục do một phiên xin: quá mốc này mà chưa ai quyết thì hết hạn (D103). */
  expiresAt: number | null;
  decidedAt: number | null;
  /** Việc người đã duyệt làm xong lúc nào, và kết cục một dòng. */
  finishedAt: number | null;
  outcome: string | null;
  /** Việc đã được duyệt đang làm tới đâu, do loại mục tự ghi; `null` khi chưa bắt đầu hoặc loại không cần. */
  progress: unknown;
}

export type SubmissionState = "queued" | "checking" | "waiting" | "returned" | "integrating" | "integrated" | "withdrawn";
/** Các trạng thái mà một lần nộp còn nằm trong hàng đợi của dự án. Mỗi phân công có nhiều nhất một lần nộp như thế. */
export const STANDING_SUBMISSIONS: readonly SubmissionState[] = ["queued", "checking", "waiting", "integrating"];
/** Lý do một lần nộp bị trả về Lead (D75, D87): một tập đóng, để Lead và Manager đọc cùng một nghĩa. */
export const RETURN_REASONS = ["out_of_lane", "base_moved", "conflict", "gate_failed", "branch_moved", "declined"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

/** Một lần nộp (D75). Ví dụ: `{ head: "4f2a…", targetAt: "9c1e…", candidate: "4f2a…", state: "waiting", … }`. */
export interface SubmissionRow {
  id: number;
  assignmentId: number;
  /** Đầu nhánh mà Lead nộp. */
  head: string;
  /** Đầu nhánh đích lúc ứng viên được dựng; `null` khi chưa xét. */
  targetAt: string | null;
  /** Commit sẽ thành đầu nhánh đích: chính `head`, hoặc commit merge do tropero dựng. */
  candidate: string | null;
  /** Lời khai của Lead theo từng tiêu chí. Rỗng khi đã hết hạn lưu. */
  claims: Claims;
  state: SubmissionState;
  /** `returned`: một trong `RETURN_REASONS`. `withdrawn`: vì sao, ví dụ `superseded`. */
  reason: string | null;
  /** Dữ kiện riêng của kết cục hoặc của việc đang chờ, do lớp điều phối đọc. */
  detail: unknown;
  /** Ai đã quyết cho tích hợp: tên ghế Manager, hoặc `the user`. Còn giữ khi lần nộp quay lại hàng đợi vì nhánh đích đã đổi. */
  decidedBy: string | null;
  /** Commit đã thành đầu nhánh đích. */
  integratedAs: string | null;
  createdAt: number;
  checkedAt: number | null;
  decidedAt: number | null;
  settledAt: number | null;
}

/** Một lần thử của một cổng trên một commit (D74). */
export interface GateRunRow {
  id: number;
  project: string;
  /** Lần chạy là của một lần nộp, hoặc của một ứng viên (`requestId`). */
  submissionId: number | null;
  requestId: RequestId | null;
  gate: string;
  gateHash: string;
  required: boolean;
  commit: string;
  attempt: number;
  exitCode: number | null;
  verdict: "pass" | "fail" | "timed_out" | "error" | "flaky";
  durationMs: number;
  /** Đoạn đầu và đoạn cuối của đầu ra. Rỗng khi đã hết hạn lưu. */
  excerpt: string;
  logPath: string;
  createdAt: number;
}

/** Một nhóm ứng viên cho cùng một việc (D79, D91): N agent, mỗi agent một worktree, cùng một lời giao. */
export interface ContestRow {
  id: number;
  ownerId: SessionId;
  project: string;
  title: string;
  /** Commit mọi ứng viên mọc ra. */
  base: string;
  /** Commit mà cổng của nhóm được đọc ở đó. */
  gatesAt: string;
  /** Số ứng viên chủ đã xin; số đã mở là số mục của nhóm. */
  asked: number;
  state: "open" | "judged" | "void";
  createdAt: number;
  judgedAt: number | null;
}

/**
 * Kết cục của một ứng viên sau lần xét. `listed`: có trong bảng. `same_as`: cùng tree với một bản được liệt kê.
 * `gate_failed`: trượt một cổng bắt buộc. `no_result`: không có báo cáo dùng được. `no_commit`: nhánh không có commit nào của nó.
 * `unread`: tropero không đọc được nhánh.
 */
export type ContestOutcome = "listed" | "same_as" | "gate_failed" | "no_result" | "no_commit" | "unread";

export interface ContestEntryDetail {
  head?: string;
  tree?: string;
  files?: number;
  insertions?: number;
  deletions?: number;
  /** Nhiệm vụ của ứng viên mà cổng đã chạy trên đầu nhánh của nó: chính nó, hoặc bản cùng tree với nó. */
  ranAs?: RequestId;
}

export interface ContestEntryRow {
  contestId: number;
  requestId: RequestId;
  /** Nhãn trong bảng (`A`, `B`, `C`). Bản trùng mang nhãn của bản nó trùng; bản bị loại không có nhãn. */
  label: string | null;
  /** `null`: chưa xét. */
  outcome: ContestOutcome | null;
  detail: ContestEntryDetail;
}

/** Một việc cần Manager quyết về một phân công (D76). */
export interface WorkReportRow {
  id: number;
  assignmentId: number;
  event: string;
  detail: unknown;
  messageId: MessageId | null;
  createdAt: number;
}

const WORKTREE_COLUMNS = "id, project, name, path, branch, base, target, session_id, state, kept_ref, note, created_at, removed_at";
const ASSIGNMENT_COLUMNS =
  "id, project, worktree_id, handle, lead_id, delegated_by, delegated_generation, provider, mode, cwd, title, body, brief, intent_id, state, note, returns, created_at, opened_at, ended_at, expired_at";
const APPROVAL_COLUMNS = "id, kind, project, subject, asked_by, intent_id, body, confirm, payload, state, decided_by, note, created_at, expires_at, decided_at, finished_at, outcome, progress";
const REPORT_COLUMNS = "id, assignment_id, event, detail, message_id, created_at";
const SUBMISSION_COLUMNS = "id, assignment_id, head, target_at, candidate, claims, state, reason, detail, decided_by, integrated_as, created_at, checked_at, decided_at, settled_at";
const GATE_RUN_COLUMNS = "id, project, submission_id, request_id, gate, gate_hash, required, commit_sha, attempt, exit_code, verdict, duration_ms, excerpt, log_path, created_at";
/** Lời khai của một lần nộp đã hết hạn lưu. */
const NO_CLAIMS = JSON.stringify({ criteria: [], gaps: "" } satisfies Claims);

const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
const count = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const session = (value: unknown) => (value === null || value === undefined ? null : asSessionId(String(value)));

function toWorktree(row: Row): WorktreeRow {
  return {
    id: Number(row.id),
    project: String(row.project),
    name: String(row.name),
    path: String(row.path),
    branch: String(row.branch),
    base: String(row.base),
    target: text(row.target),
    sessionId: session(row.session_id),
    state: row.state as WorktreeState,
    keptRef: text(row.kept_ref),
    note: text(row.note),
    createdAt: Number(row.created_at),
    removedAt: count(row.removed_at),
  };
}

function toAssignment(row: Row): AssignmentRow {
  return {
    id: Number(row.id),
    project: String(row.project),
    worktreeId: Number(row.worktree_id),
    handle: String(row.handle),
    leadId: session(row.lead_id),
    delegatedBy: asSessionId(String(row.delegated_by)),
    delegatedGeneration: Number(row.delegated_generation),
    provider: String(row.provider),
    mode: row.mode as LeadMode,
    cwd: String(row.cwd),
    title: String(row.title),
    body: String(row.body),
    brief: JSON.parse(String(row.brief)) as Brief,
    intentId: count(row.intent_id),
    state: row.state as AssignmentState,
    note: text(row.note),
    returns: Number(row.returns),
    createdAt: Number(row.created_at),
    openedAt: count(row.opened_at),
    endedAt: count(row.ended_at),
    expiredAt: count(row.expired_at),
  };
}

function toApproval(row: Row): ApprovalRow {
  return {
    id: Number(row.id),
    kind: String(row.kind),
    project: text(row.project),
    subject: String(row.subject),
    askedBy: session(row.asked_by),
    body: String(row.body),
    confirm: text(row.confirm),
    intentId: count(row.intent_id),
    payload: row.payload === null ? null : JSON.parse(String(row.payload)),
    state: row.state as ApprovalState,
    decidedBy: text(row.decided_by),
    note: text(row.note),
    createdAt: Number(row.created_at),
    expiresAt: count(row.expires_at),
    decidedAt: count(row.decided_at),
    finishedAt: count(row.finished_at),
    outcome: text(row.outcome),
    progress: row.progress === null ? null : JSON.parse(String(row.progress)),
  };
}

function toReport(row: Row): WorkReportRow {
  return {
    id: Number(row.id),
    assignmentId: Number(row.assignment_id),
    event: String(row.event),
    detail: row.detail === null || row.detail === undefined ? null : (JSON.parse(String(row.detail)) as unknown),
    messageId: row.message_id === null || row.message_id === undefined ? null : asMessageId(String(row.message_id)),
    createdAt: Number(row.created_at),
  };
}

function toSubmission(row: Row): SubmissionRow {
  return {
    id: Number(row.id),
    assignmentId: Number(row.assignment_id),
    head: String(row.head),
    targetAt: text(row.target_at),
    candidate: text(row.candidate),
    claims: JSON.parse(String(row.claims)) as Claims,
    state: row.state as SubmissionState,
    reason: text(row.reason),
    detail: row.detail === null || row.detail === undefined ? null : (JSON.parse(String(row.detail)) as unknown),
    decidedBy: text(row.decided_by),
    integratedAs: text(row.integrated_as),
    createdAt: Number(row.created_at),
    checkedAt: count(row.checked_at),
    decidedAt: count(row.decided_at),
    settledAt: count(row.settled_at),
  };
}

function toGateRun(row: Row): GateRunRow {
  return {
    id: Number(row.id),
    project: String(row.project),
    submissionId: count(row.submission_id),
    requestId: text(row.request_id) as RequestId | null,
    gate: String(row.gate),
    gateHash: String(row.gate_hash),
    required: Number(row.required) === 1,
    commit: String(row.commit_sha),
    attempt: Number(row.attempt),
    exitCode: count(row.exit_code),
    verdict: row.verdict as GateRunRow["verdict"],
    durationMs: Number(row.duration_ms),
    excerpt: String(row.excerpt),
    logPath: String(row.log_path),
    createdAt: Number(row.created_at),
  };
}

const CONTEST_COLUMNS = "id, owner_id, project, title, base, gates_at, asked, state, created_at, judged_at";

function toContest(row: Row): ContestRow {
  return {
    id: Number(row.id),
    ownerId: asSessionId(String(row.owner_id)),
    project: String(row.project),
    title: String(row.title),
    base: String(row.base),
    gatesAt: String(row.gates_at),
    asked: Number(row.asked),
    state: row.state as ContestRow["state"],
    createdAt: Number(row.created_at),
    judgedAt: count(row.judged_at),
  };
}

function toContestEntry(row: Row): ContestEntryRow {
  return {
    contestId: Number(row.contest_id),
    requestId: String(row.request_id) as RequestId,
    label: text(row.label),
    outcome: text(row.outcome) as ContestOutcome | null,
    detail: row.detail === null || row.detail === undefined ? {} : (JSON.parse(String(row.detail)) as ContestEntryDetail),
  };
}

const quoted = (states: readonly string[]) => states.map((state) => `'${state}'`).join(", ");
const STANDING = quoted(STANDING_ASSIGNMENTS);
const IN_QUEUE = quoted(STANDING_SUBMISSIONS);
const qualified = (columns: string, alias: string) => columns.split(", ").map((column) => `${alias}.${column}`).join(", ");

/**
 * Sổ của việc Manager giao (G9): worktree, phân công, mục chờ duyệt, báo cáo lên Manager. Một phần của `Ledger`
 * (`ledger.work`), dùng chung kết nối và giao dịch với nó; tách file để mỗi nhóm bảng có một nơi đọc.
 */
export class WorkStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  // --- Worktree (D71) ---

  /** Ghi một worktree sắp được tạo. Gọi trước khi chạm Git: chết giữa chừng thì dòng này nói cần dọn gì. */
  insertWorktree(input: { project: string; name: string; path: string; branch: string; base: string; target: string | null }): WorktreeRow {
    const id = this.sql.insert(
      "INSERT INTO worktrees (project, name, path, branch, base, target, state, created_at) VALUES (?, ?, ?, ?, ?, ?, 'preparing', ?)",
      input.project,
      input.name,
      input.path,
      input.branch,
      input.base,
      input.target,
      this.sql.now(),
    );
    return this.getWorktree(id) as WorktreeRow;
  }

  getWorktree(id: number): WorktreeRow | null {
    const row = this.sql.get(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE id = ?`, id);
    return row ? toWorktree(row) : null;
  }

  /** Tên này đã từng được dùng trong dự án chưa: tên và nhánh không bao giờ dùng lại. */
  worktreeNameTaken(project: string, name: string): boolean {
    return this.sql.get("SELECT 1 FROM worktrees WHERE project = ? AND name = ?", project, name) !== undefined;
  }

  /** Worktree mang nhánh này, còn đứng hay đã gỡ: tên nhánh không bao giờ dùng lại, nên nhiều nhất có một. */
  worktreeOnBranch(project: string, branch: string): WorktreeRow | null {
    const row = this.sql.get(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE project = ? AND branch = ?`, project, branch);
    return row ? toWorktree(row) : null;
  }

  /** Worktree mà một phiên đang làm việc trong đó. */
  worktreeOf(sessionId: SessionId): WorktreeRow | null {
    const row = this.sql.get(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE session_id = ?`, sessionId);
    return row ? toWorktree(row) : null;
  }

  /** Worktree còn đứng trên đĩa theo sổ cái (`preparing` hoặc `ready`), cũ trước. */
  standingWorktrees(project?: string): WorktreeRow[] {
    const rows = project === undefined
      ? this.sql.all(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE state IN ('preparing', 'ready') ORDER BY id`)
      : this.sql.all(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE state IN ('preparing', 'ready') AND project = ? ORDER BY id`, project);
    return rows.map(toWorktree);
  }

  /** Thư mục đã sẵn và phiên của nó đã mở. */
  readyWorktree(id: number, sessionId: SessionId): void {
    this.sql.run("UPDATE worktrees SET state = 'ready', session_id = ? WHERE id = ? AND state = 'preparing'", sessionId, id);
  }

  /** Kết quả chưa được đo của các phiên có worktree riêng (D90), cũ trước. */
  unmeasuredResults(): Array<{ id: string; sessionId: SessionId }> {
    return this.sql
      .all("SELECT r.id, r.session_id FROM results r JOIN worktrees w ON w.session_id = r.session_id WHERE r.work IS NULL ORDER BY r.result_index")
      .map((row) => ({ id: row.id as string, sessionId: asSessionId(row.session_id as string) }));
  }

  /** Ghi số đo trên nhánh vào một kết quả, một lần: kết quả đã có số đo thì giữ nguyên. */
  setResultWork(resultId: string, work: ResultWork): void {
    this.sql.run("UPDATE results SET work = ? WHERE id = ? AND work IS NULL", JSON.stringify(work), resultId);
  }

  /** Worktree rời khỏi tay tropero: đã gỡ (`removed`, kèm ref lưu nếu có), hoặc người không cho gỡ (`kept`). */
  retireWorktree(id: number, state: "removed" | "kept", detail: { keptRef?: string | null; note?: string | null } = {}): void {
    this.sql.run(
      "UPDATE worktrees SET state = ?, kept_ref = ?, note = ?, removed_at = ? WHERE id = ? AND state IN ('preparing', 'ready')",
      state,
      detail.keptRef ?? null,
      detail.note ?? null,
      this.sql.now(),
      id,
    );
  }

  // --- Phân công (D69) ---

  insertAssignment(input: {
    project: string;
    worktreeId: number;
    handle: string;
    delegatedBy: SessionId;
    delegatedGeneration: number;
    provider: string;
    mode: LeadMode;
    cwd: string;
    title: string;
    body: string;
    brief: Brief;
    intentId: number | null;
  }): AssignmentRow {
    const id = this.sql.insert(
      "INSERT INTO assignments (project, worktree_id, handle, delegated_by, delegated_generation, provider, mode, cwd, title, body, brief, intent_id, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'preparing', ?)",
      input.project,
      input.worktreeId,
      input.handle,
      input.delegatedBy,
      input.delegatedGeneration,
      input.provider,
      input.mode,
      input.cwd,
      input.title,
      input.body,
      JSON.stringify(input.brief),
      input.intentId,
      this.sql.now(),
    );
    return this.getAssignment(id) as AssignmentRow;
  }

  getAssignment(id: number): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE id = ?`, id);
    return row ? toAssignment(row) : null;
  }

  /** Phân công mang tên Lead này, ở bất kỳ trạng thái nào. */
  assignmentNamed(handle: string): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE handle = ?`, handle);
    return row ? toAssignment(row) : null;
  }

  /** Phân công mà một Lead đang hoặc đã mang. */
  assignmentOf(leadId: SessionId): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE lead_id = ?`, leadId);
    return row ? toAssignment(row) : null;
  }

  assignmentOfWorktree(worktreeId: number): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE worktree_id = ?`, worktreeId);
    return row ? toAssignment(row) : null;
  }

  /** Phân công còn chiếm chỗ (`preparing`, `open`, `ending`), cũ trước; bỏ `project` thì của mọi dự án. */
  standingAssignments(project?: string): AssignmentRow[] {
    const rows = project === undefined
      ? this.sql.all(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE state IN (${STANDING}) ORDER BY id`)
      : this.sql.all(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE state IN (${STANDING}) AND project = ? ORDER BY id`, project);
    return rows.map(toAssignment);
  }

  /** Phiên của Lead đã mở: phân công bắt đầu. Trả `false` khi phân công không còn ở `preparing`. */
  openAssignment(id: number, leadId: SessionId): boolean {
    return this.sql.run("UPDATE assignments SET state = 'open', lead_id = ?, opened_at = ? WHERE id = ? AND state = 'preparing'", leadId, this.sql.now(), id) === 1;
  }

  /**
   * Chuyển trạng thái một phân công, chỉ khi nó đang ở một trong các trạng thái `from`. `ended` và `failed` là điểm cuối.
   * Trả `false` khi phân công đã ở trạng thái khác: người gọi khác đã đi trước.
   */
  moveAssignment(id: number, from: readonly AssignmentState[], to: AssignmentState, note: string | null = null): boolean {
    const final = to === "ended" || to === "failed";
    return (
      this.sql.run(
        `UPDATE assignments SET state = ?1, note = COALESCE(?2, note), ended_at = CASE WHEN ?3 = 1 THEN ?4 ELSE ended_at END WHERE id = ?5 AND state IN (${quoted(from)})`,
        to,
        note,
        final ? 1 : 0,
        this.sql.now(),
        id,
      ) === 1
    );
  }

  // --- Nộp và tích hợp (D75) ---

  /**
   * Ghi một lần nộp vào hàng đợi của dự án. Lần nộp trước của cùng phân công mà chưa có kết cục (đang chờ xét, đang xét, hoặc
   * đã qua cổng và chờ quyết) bị rút: Lead nộp lại nghĩa là bản cũ không còn là thứ nó muốn tích hợp. Trả cả các lần bị rút.
   */
  submit(input: { assignmentId: number; head: string; claims: Claims }): { submission: SubmissionRow; withdrawn: SubmissionRow[] } {
    return this.sql.transaction(() => {
      const withdrawn = this.sql
        .all(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE assignment_id = ? AND state IN ('queued', 'checking', 'waiting') ORDER BY id`, input.assignmentId)
        .map(toSubmission);
      for (const earlier of withdrawn) this.moveSubmission(earlier.id, ["queued", "checking", "waiting"], "withdrawn", { reason: "superseded" });
      const id = this.sql.insert(
        "INSERT INTO submissions (assignment_id, head, claims, state, created_at) VALUES (?, ?, ?, 'queued', ?)",
        input.assignmentId,
        input.head,
        JSON.stringify(input.claims),
        this.sql.now(),
      );
      return { submission: this.getSubmission(id) as SubmissionRow, withdrawn };
    });
  }

  getSubmission(id: number): SubmissionRow | null {
    const row = this.sql.get(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE id = ?`, id);
    return row ? toSubmission(row) : null;
  }

  /** Lần nộp còn trong hàng đợi của một phân công; `null` khi không có. */
  standingSubmission(assignmentId: number): SubmissionRow | null {
    const row = this.sql.get(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE assignment_id = ? AND state IN (${IN_QUEUE}) ORDER BY id DESC LIMIT 1`, assignmentId);
    return row ? toSubmission(row) : null;
  }

  /** Mọi lần nộp của một phân công, cũ trước. */
  submissionsOf(assignmentId: number): SubmissionRow[] {
    return this.sql.all(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE assignment_id = ? ORDER BY id`, assignmentId).map(toSubmission);
  }

  /**
   * Lần nộp của một dự án mà tropero còn nợ việc: `queued` (chưa xét) và `integrating` (đã có quyết định, ref chưa ghi), cũ trước.
   * `waiting` không nằm ở đây: nó chờ một quyết định, không chờ tropero.
   */
  pendingSubmissions(project: string): SubmissionRow[] {
    return this.sql
      .all(`SELECT ${qualified(SUBMISSION_COLUMNS, "s")} FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE a.project = ? AND s.state IN ('queued', 'integrating') ORDER BY s.id`, project)
      .map(toSubmission);
  }

  /** Các dự án có lần nộp mà tropero còn nợ việc. */
  projectsWithPendingSubmissions(): string[] {
    return this.sql.all("SELECT DISTINCT a.project FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE s.state IN ('queued', 'integrating')").map((row) => String(row.project));
  }

  /**
   * Chuyển trạng thái một lần nộp, chỉ khi nó đang ở một trong các trạng thái `from`; `patch` ghi các cột đi kèm.
   * Trả `false` khi nó đã ở trạng thái khác: Lead vừa nộp bản mới, hoặc phân công vừa kết thúc.
   */
  moveSubmission(
    id: number,
    from: readonly SubmissionState[],
    to: SubmissionState,
    patch: { reason?: string | null; detail?: unknown; targetAt?: string | null; candidate?: string | null; decidedBy?: string | null; integratedAs?: string | null } = {},
  ): boolean {
    const now = this.sql.now();
    const sets = ["state = ?"];
    const params: SQLInputValue[] = [to];
    const set = (column: string, value: SQLInputValue) => {
      sets.push(`${column} = ?`);
      params.push(value);
    };
    if (patch.reason !== undefined) set("reason", patch.reason);
    if (patch.detail !== undefined) set("detail", patch.detail === null ? null : JSON.stringify(patch.detail));
    if (patch.targetAt !== undefined) set("target_at", patch.targetAt);
    if (patch.candidate !== undefined) set("candidate", patch.candidate);
    if (patch.decidedBy !== undefined) set("decided_by", patch.decidedBy);
    if (patch.integratedAs !== undefined) set("integrated_as", patch.integratedAs);
    if (to === "waiting" || to === "returned") set("checked_at", now);
    if (to === "integrating") set("decided_at", now);
    if (to === "returned" || to === "integrated" || to === "withdrawn") set("settled_at", now);
    return this.sql.run(`UPDATE submissions SET ${sets.join(", ")} WHERE id = ? AND state IN (${quoted(from)})`, ...params, id) === 1;
  }

  /** Ghi thêm dữ kiện vào một lần nộp mà không đổi trạng thái của nó, ví dụ lý do nó đang phải chờ. */
  noteSubmission(id: number, detail: unknown): void {
    this.sql.run("UPDATE submissions SET detail = ? WHERE id = ?", detail === null ? null : JSON.stringify(detail), id);
  }

  /** Lúc khởi động: lần nộp đang xét dở là của một tiến trình đã chết; nó quay lại hàng đợi và được xét lại từ đầu. */
  requeueChecking(): number {
    return this.sql.run("UPDATE submissions SET state = 'queued' WHERE state = 'checking'");
  }

  /** Rút mọi lần nộp còn trong hàng đợi của một phân công, khi phân công kết thúc. */
  withdrawSubmissions(assignmentId: number, reason: string): void {
    this.sql.run(`UPDATE submissions SET state = 'withdrawn', reason = ?, settled_at = ? WHERE assignment_id = ? AND state IN (${IN_QUEUE})`, reason, this.sql.now(), assignmentId);
  }

  /** Thêm một lần bị trả về liền nhau của một phân công; trả số mới. */
  noteReturn(assignmentId: number): number {
    this.sql.run("UPDATE assignments SET returns = returns + 1 WHERE id = ?", assignmentId);
    return Number(this.sql.get("SELECT returns FROM assignments WHERE id = ?", assignmentId)?.returns ?? 0);
  }

  /** Một lần nộp đã qua cổng: chuỗi bị trả về liền nhau dừng ở đây. */
  clearReturns(assignmentId: number): void {
    this.sql.run("UPDATE assignments SET returns = 0 WHERE id = ? AND returns <> 0", assignmentId);
  }

  // --- Cổng (D74) ---

  insertGateRun(input: {
    project: string;
    submissionId: number | null;
    requestId: RequestId | null;
    gate: string;
    gateHash: string;
    required: boolean;
    commit: string;
    attempt: number;
    exitCode: number | null;
    verdict: GateRunRow["verdict"];
    durationMs: number;
    excerpt: string;
    logPath: string;
  }): void {
    this.sql.run(
      "INSERT INTO gate_runs (project, submission_id, request_id, gate, gate_hash, required, commit_sha, attempt, exit_code, verdict, duration_ms, excerpt, log_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      input.project,
      input.submissionId,
      input.requestId,
      input.gate,
      input.gateHash,
      input.required ? 1 : 0,
      input.commit,
      input.attempt,
      input.exitCode,
      input.verdict,
      Math.round(input.durationMs),
      input.excerpt,
      input.logPath,
      this.sql.now(),
    );
  }

  /** Mọi lần thử của các cổng đã chạy cho một lần nộp, theo thứ tự chạy. Dòng của lần thử cuối của một cổng mang kết luận của cổng đó. */
  gateRunsOf(submissionId: number): GateRunRow[] {
    return this.sql.all(`SELECT ${GATE_RUN_COLUMNS} FROM gate_runs WHERE submission_id = ? ORDER BY id`, submissionId).map(toGateRun);
  }

  /** Mọi lần thử của các cổng đã chạy trên đầu nhánh của một ứng viên, theo thứ tự chạy. Xét lại sau khi tropero chết thì có thêm dòng. */
  gateRunsOfRequest(requestId: RequestId): GateRunRow[] {
    return this.sql.all(`SELECT ${GATE_RUN_COLUMNS} FROM gate_runs WHERE request_id = ? ORDER BY id`, requestId).map(toGateRun);
  }

  // --- Nhóm ứng viên (D79, D91) ---

  insertContest(input: { ownerId: SessionId; project: string; title: string; base: string; gatesAt: string; asked: number }): ContestRow {
    const id = this.sql.insert(
      "INSERT INTO contests (owner_id, project, title, base, gates_at, asked, state, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)",
      input.ownerId,
      input.project,
      input.title,
      input.base,
      input.gatesAt,
      input.asked,
      this.sql.now(),
    );
    return this.getContest(id) as ContestRow;
  }

  /** Một ứng viên đã mở: nhiệm vụ của nó thuộc nhóm này. */
  addContestEntry(contestId: number, requestId: RequestId): void {
    this.sql.run("INSERT INTO contest_entries (request_id, contest_id) VALUES (?, ?)", requestId, contestId);
  }

  getContest(id: number): ContestRow | null {
    const row = this.sql.get(`SELECT ${CONTEST_COLUMNS} FROM contests WHERE id = ?`, id);
    return row ? toContest(row) : null;
  }

  /** Các nhóm chưa có kết luận, cũ trước. */
  openContests(): ContestRow[] {
    return this.sql.all(`SELECT ${CONTEST_COLUMNS} FROM contests WHERE state = 'open' ORDER BY id`).map(toContest);
  }

  /** Các ứng viên của một nhóm, theo thứ tự được mở. */
  contestEntries(contestId: number): ContestEntryRow[] {
    return this.sql.all("SELECT request_id, contest_id, label, outcome, detail FROM contest_entries WHERE contest_id = ? ORDER BY rowid", contestId).map(toContestEntry);
  }

  /** Mục của một agent trong nhóm nó là ứng viên; `null`: agent thường. */
  contestEntryOfSession(sessionId: SessionId): ContestEntryRow | null {
    const row = this.sql.get("SELECT e.request_id, e.contest_id, e.label, e.outcome, e.detail FROM contest_entries e JOIN requests q ON q.id = e.request_id WHERE q.target_id = ?", sessionId);
    return row ? toContestEntry(row) : null;
  }

  /** Nhóm mà một nhiệm vụ là ứng viên của nó; `null`: nhiệm vụ thường. */
  contestOfRequest(requestId: RequestId): ContestRow | null {
    const row = this.sql.get(`SELECT ${CONTEST_COLUMNS.split(", ").map((column) => `c.${column}`).join(", ")} FROM contests c JOIN contest_entries e ON e.contest_id = c.id WHERE e.request_id = ?`, requestId);
    return row ? toContest(row) : null;
  }

  /** Ghi kết luận của một lần xét, một lần: nhóm đã có kết luận hoặc đã bị bỏ thì không gì đổi, và hàm trả `false`. */
  judgeContest(id: number, entries: ReadonlyArray<Pick<ContestEntryRow, "requestId" | "label" | "outcome" | "detail">>): boolean {
    return this.sql.transaction(() => {
      if (this.sql.run("UPDATE contests SET state = 'judged', judged_at = ? WHERE id = ? AND state = 'open'", this.sql.now(), id) === 0) return false;
      for (const entry of entries) {
        this.sql.run("UPDATE contest_entries SET label = ?, outcome = ?, detail = ? WHERE contest_id = ? AND request_id = ?", entry.label, entry.outcome, JSON.stringify(entry.detail), id, entry.requestId);
      }
      return true;
    });
  }

  /** Bỏ một nhóm chưa có kết luận: chủ đã đóng, hoặc không ứng viên nào mở được. */
  voidContest(id: number): boolean {
    return this.sql.run("UPDATE contests SET state = 'void' WHERE id = ? AND state = 'open'", id) > 0;
  }

  /** Bỏ phần văn bản của các lần nộp và lần chạy cổng của một phân công đã hết hạn lưu (D64); dòng và kết luận ở lại. */
  expireSubmissions(assignmentId: number): void {
    this.sql.run("UPDATE gate_runs SET excerpt = '' WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id = ?)", assignmentId);
    this.sql.run("UPDATE submissions SET claims = ?, detail = NULL WHERE assignment_id = ?", NO_CLAIMS, assignmentId);
  }

  // --- Hàng chờ duyệt (D73) ---

  /**
   * Thêm một mục chờ người duyệt. Mỗi thứ (`kind` và `subject`) có nhiều nhất một mục đang mở, và một mục không đổi sau khi viết
   * (D95): xin lại thì nhận lại đúng mục cũ. Nội dung đã khác thì bên xin rút mục cũ trước.
   */
  askApproval(input: { kind: string; project: string | null; subject: string; askedBy: SessionId | null; body: string; confirm: string | null; intentId?: number | null; payload?: unknown; expiresAt?: number | null }): ApprovalRow {
    return this.sql.transaction(() => {
      const open = this.openApprovalFor(input.kind, input.subject);
      if (open) return open;
      const id = this.sql.insert(
        "INSERT INTO approvals (kind, project, subject, asked_by, intent_id, body, confirm, payload, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
        input.kind,
        input.project,
        input.subject,
        input.askedBy,
        input.intentId ?? null,
        input.body,
        input.confirm,
        input.payload === undefined || input.payload === null ? null : JSON.stringify(input.payload),
        this.sql.now(),
        input.expiresAt ?? null,
      );
      return this.getApproval(id) as ApprovalRow;
    });
  }

  getApproval(id: number): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE id = ?`, id);
    return row ? toApproval(row) : null;
  }

  /** Mục gần nhất về một thứ, ở bất kỳ trạng thái nào. */
  latestApprovalFor(kind: string, subject: string): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE kind = ? AND subject = ? ORDER BY id DESC LIMIT 1`, kind, subject);
    return row ? toApproval(row) : null;
  }

  /** Mục đang chờ, cũ trước. */
  openApprovals(): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' ORDER BY id`).map(toApproval);
  }

  openApprovalFor(kind: string, subject: string): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE kind = ? AND subject = ? AND state = 'open'`, kind, subject);
    return row ? toApproval(row) : null;
  }

  /** Ghi quyết định cho một mục đang mở. Trả `false` khi mục đã được quyết: hai lệnh duyệt chạy sát nhau thì chỉ một lệnh thắng. */
  decideApproval(id: number, state: Exclude<ApprovalState, "open">, by: string, note: string | null = null): boolean {
    return this.sql.run("UPDATE approvals SET state = ?, decided_by = ?, note = ?, decided_at = ? WHERE id = ? AND state = 'open'", state, by, note, this.sql.now(), id) === 1;
  }

  /** Trả một mục về `open` khi việc người đã duyệt không làm được: quyết định chưa có hiệu lực nào. */
  reopenApproval(id: number, note: string): void {
    this.sql.run("UPDATE approvals SET state = 'open', decided_by = NULL, decided_at = NULL, note = ? WHERE id = ? AND state = 'approved'", note, id);
  }

  /** Các mục đang mở đã quá hạn: chuyển sang `expired` và trả về. Không gì được làm cho một mục hết hạn. */
  expireApprovals(): ApprovalRow[] {
    return this.sql.transaction(() => {
      const now = this.sql.now();
      const due = this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id`, now).map(toApproval);
      for (const approval of due) this.sql.run("UPDATE approvals SET state = 'expired', decided_by = 'tropero', decided_at = ? WHERE id = ? AND state = 'open'", now, approval.id);
      return due.map((approval) => this.getApproval(approval.id) as ApprovalRow);
    });
  }

  /**
   * Bỏ lời xin của các mục đã có kết cục trước `before` (D64): mục, quyết định, lý do và kết cục ở lại. Mục còn mở giữ lời xin dù cũ
   * tới đâu, và mục đã duyệt mà việc chưa xong cũng vậy: nó có thể trở lại hàng chờ với đúng lời đó. Việc chưa xong là: kết cục
   * chưa được ghi, hoặc worktree mà mục nói tới (`subject` dạng `worktree:<id>`) còn đứng. Lần gỡ đã duyệt được nhận ra bằng chính
   * lời xin đó khi tropero làm nốt sau một lần chết.
   */
  expireApprovalText(before: number, limit: number): number {
    return this.sql.run(
      "UPDATE approvals SET body = '' WHERE id IN (SELECT id FROM approvals WHERE state <> 'open' AND body <> '' AND decided_at < ?1 " +
        "AND NOT (state = 'approved' AND payload IS NOT NULL AND finished_at IS NULL) " +
        "AND NOT (state = 'approved' AND subject IN (SELECT 'worktree:' || id FROM worktrees WHERE state IN ('preparing', 'ready'))) ORDER BY decided_at LIMIT ?2)",
      before,
      limit,
    );
  }

  /** Việc người đã duyệt đã làm xong. Trả `false` khi đã ghi rồi: làm nốt sau một lần chết không ghi kết cục hai lần. */
  finishApproval(id: number, outcome: string): boolean {
    return this.sql.run("UPDATE approvals SET finished_at = ?, outcome = ? WHERE id = ? AND state = 'approved' AND finished_at IS NULL", this.sql.now(), outcome, id) === 1;
  }

  /** Việc đã được duyệt đang làm tới đâu, do loại mục tự ghi: lần khởi động sau đọc lại để làm nốt và dọn phần dở. */
  noteApprovalProgress(id: number, progress: unknown): void {
    this.sql.run("UPDATE approvals SET progress = ? WHERE id = ? AND state = 'approved' AND finished_at IS NULL", JSON.stringify(progress), id);
  }

  /**
   * Lời từ chối của người là lời mới nhất của họ (D103): mục bị từ chối ghi lại bản ghi lời của phiên xin tại lúc đó, nên phiên
   * chỉ xin lại được cùng việc khi người đã nói thêm điều gì sau lời từ chối.
   */
  rebaseApproval(id: number, intentId: number | null): void {
    this.sql.run("UPDATE approvals SET intent_id = ? WHERE id = ?", intentId, id);
  }

  /** Các mục đang mở do một phiên xin, cũ trước. */
  openApprovalsBy(askedBy: SessionId): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' AND asked_by = ? ORDER BY id`, askedBy).map(toApproval);
  }

  /** Mục mang sẵn việc phải làm (`payload`) mà người đã duyệt nhưng việc chưa xong: tropero chết giữa chừng. Cũ trước. */
  unfinishedApprovals(): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'approved' AND finished_at IS NULL AND payload IS NOT NULL ORDER BY id`).map(toApproval);
  }

  // --- Báo cáo lên Manager (D76) ---

  insertReport(input: { assignmentId: number; event: string; detail?: unknown }): WorkReportRow {
    const id = this.sql.insert(
      "INSERT INTO work_reports (assignment_id, event, detail, created_at) VALUES (?, ?, ?, ?)",
      input.assignmentId,
      input.event,
      input.detail === undefined || input.detail === null ? null : JSON.stringify(input.detail),
      this.sql.now(),
    );
    return toReport(this.sql.get(`SELECT ${REPORT_COLUMNS} FROM work_reports WHERE id = ?`, id) as Row);
  }

  /** Báo cáo chưa xếp vào tin nào của một dự án, cũ trước. */
  undeliveredReports(project: string): WorkReportRow[] {
    return this.sql
      .all(
        `SELECT ${qualified(REPORT_COLUMNS, "r")} FROM work_reports r JOIN assignments a ON a.id = r.assignment_id WHERE r.message_id IS NULL AND a.project = ? ORDER BY r.id`,
        project,
      )
      .map(toReport);
  }

  /** Các dự án có báo cáo chưa xếp vào tin nào. */
  projectsWithUndeliveredReports(): string[] {
    return this.sql.all("SELECT DISTINCT a.project FROM work_reports r JOIN assignments a ON a.id = r.assignment_id WHERE r.message_id IS NULL").map((row) => String(row.project));
  }

  /** Có báo cáo cùng sự kiện của phân công này mà Manager chưa đọc không: chưa xếp vào tin nào, hoặc tin mang nó chưa có biên nhận. */
  reportWaiting(assignmentId: number, event: string): boolean {
    return (
      this.sql.get(
        "SELECT 1 FROM work_reports r LEFT JOIN outbox o ON o.id = r.message_id WHERE r.assignment_id = ? AND r.event = ? AND (r.message_id IS NULL OR o.state IN ('pending', 'sent'))",
        assignmentId,
        event,
      ) !== undefined
    );
  }

  /** Báo cáo gần nhất về một sự kiện của một phân công, đã giao hay chưa. */
  lastReport(assignmentId: number, event: string): WorkReportRow | null {
    const row = this.sql.get(`SELECT ${REPORT_COLUMNS} FROM work_reports WHERE assignment_id = ? AND event = ? ORDER BY id DESC LIMIT 1`, assignmentId, event);
    return row ? toReport(row) : null;
  }

  assignReports(ids: number[], messageId: MessageId): void {
    this.sql.transaction(() => {
      for (const id of ids) {
        if (this.sql.run("UPDATE work_reports SET message_id = ? WHERE id = ? AND message_id IS NULL", messageId, id) !== 1) {
          throw new TroperoError({ category: "internal_failure", operation: "ledger.assignReports", message: `Work report ${id} is already assigned to a message.` });
        }
      }
    });
  }

  /**
   * Con trỏ báo cáo của một phân công với một ghế Manager (D76, D89): lúc dựng tin gần nhất mang báo cáo của nó mà ghế đó đã đọc.
   * Suy ra từ biên nhận chứ không lưu, nên tin hỏng thì con trỏ đứng yên. `null`: ghế đó chưa đọc báo cáo nào về phân công này,
   * kể cả khi Manager trước của dự án đã đọc.
   */
  reportCursor(assignmentId: number, readerId: SessionId): number | null {
    const row = this.sql.get(
      "SELECT MAX(o.created_at) AS at FROM work_reports r JOIN outbox o ON o.id = r.message_id WHERE r.assignment_id = ? AND o.recipient_id = ? AND o.state = 'confirmed'",
      assignmentId,
      readerId,
    );
    return count(row?.at);
  }
}

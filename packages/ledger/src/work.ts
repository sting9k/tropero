import type { SQLInputValue } from "node:sqlite";
import { TroperoError, asMessageId, asSessionId, type MessageId, type SessionId } from "@tropero/core";
import type { Brief, LeadMode } from "./ledger.ts";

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

export type ApprovalState = "open" | "approved" | "denied" | "canceled";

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
  state: ApprovalState;
  decidedBy: string | null;
  note: string | null;
  createdAt: number;
  /** Lần gần nhất người được báo về mục này. */
  toldAt: number | null;
  decidedAt: number | null;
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
const APPROVAL_COLUMNS = "id, kind, project, subject, asked_by, body, confirm, state, decided_by, note, created_at, told_at, decided_at";
const REPORT_COLUMNS = "id, assignment_id, event, detail, message_id, created_at";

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
    state: row.state as ApprovalState,
    decidedBy: text(row.decided_by),
    note: text(row.note),
    createdAt: Number(row.created_at),
    toldAt: count(row.told_at),
    decidedAt: count(row.decided_at),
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

const STANDING = STANDING_ASSIGNMENTS.map((state) => `'${state}'`).join(", ");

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
        `UPDATE assignments SET state = ?1, note = COALESCE(?2, note), ended_at = CASE WHEN ?3 = 1 THEN ?4 ELSE ended_at END WHERE id = ?5 AND state IN (${from.map((state) => `'${state}'`).join(", ")})`,
        to,
        note,
        final ? 1 : 0,
        this.sql.now(),
        id,
      ) === 1
    );
  }

  // --- Hàng chờ duyệt (D73) ---

  /**
   * Thêm một mục chờ người duyệt. Mỗi thứ (`kind` và `subject`) có nhiều nhất một mục đang mở: xin lại thì nhận lại mục cũ,
   * với nội dung mới nhất.
   */
  askApproval(input: { kind: string; project: string | null; subject: string; askedBy: SessionId | null; body: string; confirm: string | null }): ApprovalRow {
    return this.sql.transaction(() => {
      const open = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE kind = ? AND subject = ? AND state = 'open'`, input.kind, input.subject);
      if (open) {
        this.sql.run("UPDATE approvals SET body = ?, confirm = ? WHERE id = ?", input.body, input.confirm, Number(open.id));
        return this.getApproval(Number(open.id)) as ApprovalRow;
      }
      const id = this.sql.insert(
        "INSERT INTO approvals (kind, project, subject, asked_by, body, confirm, state, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)",
        input.kind,
        input.project,
        input.subject,
        input.askedBy,
        input.body,
        input.confirm,
        this.sql.now(),
      );
      return this.getApproval(id) as ApprovalRow;
    });
  }

  getApproval(id: number): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE id = ?`, id);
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

  noteApprovalTold(id: number): void {
    this.sql.run("UPDATE approvals SET told_at = ? WHERE id = ?", this.sql.now(), id);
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
        `SELECT ${REPORT_COLUMNS.split(", ").map((column) => `r.${column}`).join(", ")} FROM work_reports r JOIN assignments a ON a.id = r.assignment_id WHERE r.message_id IS NULL AND a.project = ? ORDER BY r.id`,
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
   * Con trỏ báo cáo của một phân công (D76): lúc dựng tin gần nhất mang báo cáo của nó mà Manager đã đọc. Suy ra từ biên nhận
   * chứ không lưu, nên tin hỏng thì con trỏ đứng yên. `null`: Manager chưa đọc báo cáo nào về phân công này.
   */
  reportCursor(assignmentId: number): number | null {
    const row = this.sql.get(
      "SELECT MAX(o.created_at) AS at FROM work_reports r JOIN outbox o ON o.id = r.message_id WHERE r.assignment_id = ? AND o.state = 'confirmed'",
      assignmentId,
    );
    return count(row?.at);
  }
}

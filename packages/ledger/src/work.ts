import type { SQLInputValue } from "node:sqlite";
import { TroperoError, asMessageId, asSessionId, type MessageId, type RequestId, type SessionId } from "@tropero/core";
import type { Brief, Claims, LeadMode, ResultWork } from "./ledger.ts";

type Row = Record<string, unknown>;

/** What a sub-store needs from the ledger: the same connection, transaction and clock as `Ledger`. */
export interface Sql {
  run(sql: string, ...params: SQLInputValue[]): number;
  insert(sql: string, ...params: SQLInputValue[]): number;
  get(sql: string, ...params: SQLInputValue[]): Row | undefined;
  all(sql: string, ...params: SQLInputValue[]): Row[];
  transaction<T>(fn: () => T): T;
  now(): number;
}

export type WorktreeState = "preparing" | "ready" | "removed" | "kept";

export interface WorktreeRow {
  id: number;
  project: string;
  name: string;
  path: string;
  branch: string;
  base: string;
  target: string | null;
  sessionId: SessionId | null;
  state: WorktreeState;
  keptRef: string | null;
  note: string | null;
  createdAt: number;
  removedAt: number | null;
}

export type AssignmentState = "preparing" | "open" | "ending" | "ended" | "failed";
export const STANDING_ASSIGNMENTS: readonly AssignmentState[] = ["preparing", "open", "ending"];

export interface AssignmentRow {
  id: number;
  project: string;
  worktreeId: number;
  handle: string;
  leadId: SessionId | null;
  delegatedBy: SessionId;
  delegatedGeneration: number;
  provider: string;
  mode: LeadMode;
  cwd: string;
  title: string;
  body: string;
  brief: Brief;
  intentId: number | null;
  state: AssignmentState;
  note: string | null;
  returns: number;
  createdAt: number;
  openedAt: number | null;
  endedAt: number | null;
  expiredAt: number | null;
}

export type ApprovalState = "open" | "approved" | "denied" | "canceled" | "expired";

export interface ApprovalRow {
  id: number;
  kind: string;
  project: string | null;
  subject: string;
  askedBy: SessionId | null;
  body: string;
  confirm: string | null;
  intentId: number | null;
  payload: unknown;
  state: ApprovalState;
  decidedBy: string | null;
  note: string | null;
  createdAt: number;
  expiresAt: number | null;
  decidedAt: number | null;
  finishedAt: number | null;
  outcome: string | null;
  progress: unknown;
}

export type SubmissionState = "queued" | "checking" | "waiting" | "returned" | "integrating" | "integrated" | "withdrawn";
/** At most one standing submission per assignment. */
export const STANDING_SUBMISSIONS: readonly SubmissionState[] = ["queued", "checking", "waiting", "integrating"];
export const RETURN_REASONS = ["out_of_lane", "base_moved", "conflict", "gate_failed", "branch_moved", "declined"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export interface SubmissionRow {
  id: number;
  assignmentId: number;
  head: string;
  targetAt: string | null;
  candidate: string | null;
  claims: Claims;
  state: SubmissionState;
  reason: string | null;
  detail: unknown;
  decidedBy: string | null;
  integratedAs: string | null;
  createdAt: number;
  checkedAt: number | null;
  decidedAt: number | null;
  settledAt: number | null;
}

export interface GateRunRow {
  id: number;
  project: string;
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
  excerpt: string;
  logPath: string;
  createdAt: number;
}

export interface ContestRow {
  id: number;
  ownerId: SessionId;
  project: string;
  title: string;
  base: string;
  gatesAt: string;
  asked: number;
  state: "open" | "judged" | "void";
  createdAt: number;
  judgedAt: number | null;
}

export type ContestOutcome = "listed" | "same_as" | "gate_failed" | "no_result" | "no_commit" | "unread";

export interface ContestEntryDetail {
  head?: string;
  tree?: string;
  files?: number;
  insertions?: number;
  deletions?: number;
  ranAs?: RequestId;
}

export interface ContestEntryRow {
  contestId: number;
  requestId: RequestId;
  label: string | null;
  outcome: ContestOutcome | null;
  detail: ContestEntryDetail;
}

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

/** Part of `Ledger` (`ledger.work`), sharing its connection and transactions. */
export class WorkStore {
  private readonly sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }


  /** Called before Git is touched: after a crash the row says what to clean up. */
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

  /** Names and branches are never used again in a project. */
  worktreeNameTaken(project: string, name: string): boolean {
    return this.sql.get("SELECT 1 FROM worktrees WHERE project = ? AND name = ?", project, name) !== undefined;
  }

  worktreeOnBranch(project: string, branch: string): WorktreeRow | null {
    const row = this.sql.get(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE project = ? AND branch = ?`, project, branch);
    return row ? toWorktree(row) : null;
  }

  worktreeOf(sessionId: SessionId): WorktreeRow | null {
    const row = this.sql.get(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE session_id = ?`, sessionId);
    return row ? toWorktree(row) : null;
  }

  standingWorktrees(project?: string): WorktreeRow[] {
    const rows = project === undefined
      ? this.sql.all(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE state IN ('preparing', 'ready') ORDER BY id`)
      : this.sql.all(`SELECT ${WORKTREE_COLUMNS} FROM worktrees WHERE state IN ('preparing', 'ready') AND project = ? ORDER BY id`, project);
    return rows.map(toWorktree);
  }

  readyWorktree(id: number, sessionId: SessionId): void {
    this.sql.run("UPDATE worktrees SET state = 'ready', session_id = ? WHERE id = ? AND state = 'preparing'", sessionId, id);
  }

  unmeasuredResults(): Array<{ id: string; sessionId: SessionId }> {
    return this.sql
      .all("SELECT r.id, r.session_id FROM results r JOIN worktrees w ON w.session_id = r.session_id WHERE r.work IS NULL ORDER BY r.result_index")
      .map((row) => ({ id: row.id as string, sessionId: asSessionId(row.session_id as string) }));
  }

  setResultWork(resultId: string, work: ResultWork): void {
    this.sql.run("UPDATE results SET work = ? WHERE id = ? AND work IS NULL", JSON.stringify(work), resultId);
  }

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

  assignmentNamed(handle: string): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE handle = ?`, handle);
    return row ? toAssignment(row) : null;
  }

  assignmentOf(leadId: SessionId): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE lead_id = ?`, leadId);
    return row ? toAssignment(row) : null;
  }

  assignmentOfWorktree(worktreeId: number): AssignmentRow | null {
    const row = this.sql.get(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE worktree_id = ?`, worktreeId);
    return row ? toAssignment(row) : null;
  }

  standingAssignments(project?: string): AssignmentRow[] {
    const rows = project === undefined
      ? this.sql.all(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE state IN (${STANDING}) ORDER BY id`)
      : this.sql.all(`SELECT ${ASSIGNMENT_COLUMNS} FROM assignments WHERE state IN (${STANDING}) AND project = ? ORDER BY id`, project);
    return rows.map(toAssignment);
  }

  openAssignment(id: number, leadId: SessionId): boolean {
    return this.sql.run("UPDATE assignments SET state = 'open', lead_id = ?, opened_at = ? WHERE id = ? AND state = 'preparing'", leadId, this.sql.now(), id) === 1;
  }

  /**
   * Only from one of the states `from`; `ended` and `failed` are final.
   * `false`: the assignment is in another state, another caller went first.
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


  /**
   * An earlier submission of the same assignment with no outcome yet (waiting to be checked, being checked, or passed and waiting for a decision)
   * is withdrawn: submitting again means the old one is no longer what the Lead wants integrated.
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

  standingSubmission(assignmentId: number): SubmissionRow | null {
    const row = this.sql.get(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE assignment_id = ? AND state IN (${IN_QUEUE}) ORDER BY id DESC LIMIT 1`, assignmentId);
    return row ? toSubmission(row) : null;
  }

  submissionsOf(assignmentId: number): SubmissionRow[] {
    return this.sql.all(`SELECT ${SUBMISSION_COLUMNS} FROM submissions WHERE assignment_id = ? ORDER BY id`, assignmentId).map(toSubmission);
  }

  /** `waiting` is not here: it waits for a decision, not for tropero. */
  pendingSubmissions(project: string): SubmissionRow[] {
    return this.sql
      .all(`SELECT ${qualified(SUBMISSION_COLUMNS, "s")} FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE a.project = ? AND s.state IN ('queued', 'integrating') ORDER BY s.id`, project)
      .map(toSubmission);
  }

  projectsWithPendingSubmissions(): string[] {
    return this.sql.all("SELECT DISTINCT a.project FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE s.state IN ('queued', 'integrating')").map((row) => String(row.project));
  }

  /** Only from one of the states `from`. `false`: the Lead just submitted again, or the assignment just ended. */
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

  noteSubmission(id: number, detail: unknown): void {
    this.sql.run("UPDATE submissions SET detail = ? WHERE id = ?", detail === null ? null : JSON.stringify(detail), id);
  }

  /** At start: a submission being checked belongs to a process that died; it goes back to the queue and is checked again from the start. */
  requeueChecking(): number {
    return this.sql.run("UPDATE submissions SET state = 'queued' WHERE state = 'checking'");
  }

  withdrawSubmissions(assignmentId: number, reason: string): void {
    this.sql.run(`UPDATE submissions SET state = 'withdrawn', reason = ?, settled_at = ? WHERE assignment_id = ? AND state IN (${IN_QUEUE})`, reason, this.sql.now(), assignmentId);
  }

  noteReturn(assignmentId: number): number {
    this.sql.run("UPDATE assignments SET returns = returns + 1 WHERE id = ?", assignmentId);
    return Number(this.sql.get("SELECT returns FROM assignments WHERE id = ?", assignmentId)?.returns ?? 0);
  }

  clearReturns(assignmentId: number): void {
    this.sql.run("UPDATE assignments SET returns = 0 WHERE id = ? AND returns <> 0", assignmentId);
  }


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

  /** The row of a gate's last try carries that gate's verdict. */
  gateRunsOf(submissionId: number): GateRunRow[] {
    return this.sql.all(`SELECT ${GATE_RUN_COLUMNS} FROM gate_runs WHERE submission_id = ? ORDER BY id`, submissionId).map(toGateRun);
  }

  gateRunsOfRequest(requestId: RequestId): GateRunRow[] {
    return this.sql.all(`SELECT ${GATE_RUN_COLUMNS} FROM gate_runs WHERE request_id = ? ORDER BY id`, requestId).map(toGateRun);
  }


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

  addContestEntry(contestId: number, requestId: RequestId): void {
    this.sql.run("INSERT INTO contest_entries (request_id, contest_id) VALUES (?, ?)", requestId, contestId);
  }

  getContest(id: number): ContestRow | null {
    const row = this.sql.get(`SELECT ${CONTEST_COLUMNS} FROM contests WHERE id = ?`, id);
    return row ? toContest(row) : null;
  }

  openContests(): ContestRow[] {
    return this.sql.all(`SELECT ${CONTEST_COLUMNS} FROM contests WHERE state = 'open' ORDER BY id`).map(toContest);
  }

  contestEntries(contestId: number): ContestEntryRow[] {
    return this.sql.all("SELECT request_id, contest_id, label, outcome, detail FROM contest_entries WHERE contest_id = ? ORDER BY rowid", contestId).map(toContestEntry);
  }

  contestEntryOfSession(sessionId: SessionId): ContestEntryRow | null {
    const row = this.sql.get("SELECT e.request_id, e.contest_id, e.label, e.outcome, e.detail FROM contest_entries e JOIN requests q ON q.id = e.request_id WHERE q.target_id = ?", sessionId);
    return row ? toContestEntry(row) : null;
  }

  contestOfRequest(requestId: RequestId): ContestRow | null {
    const row = this.sql.get(`SELECT ${CONTEST_COLUMNS.split(", ").map((column) => `c.${column}`).join(", ")} FROM contests c JOIN contest_entries e ON e.contest_id = c.id WHERE e.request_id = ?`, requestId);
    return row ? toContest(row) : null;
  }

  /** Once: a contest already judged or voided does not change, and this returns `false`. */
  judgeContest(id: number, entries: ReadonlyArray<Pick<ContestEntryRow, "requestId" | "label" | "outcome" | "detail">>): boolean {
    return this.sql.transaction(() => {
      if (this.sql.run("UPDATE contests SET state = 'judged', judged_at = ? WHERE id = ? AND state = 'open'", this.sql.now(), id) === 0) return false;
      for (const entry of entries) {
        this.sql.run("UPDATE contest_entries SET label = ?, outcome = ?, detail = ? WHERE contest_id = ? AND request_id = ?", entry.label, entry.outcome, JSON.stringify(entry.detail), id, entry.requestId);
      }
      return true;
    });
  }

  voidContest(id: number): boolean {
    return this.sql.run("UPDATE contests SET state = 'void' WHERE id = ? AND state = 'open'", id) > 0;
  }

  expireSubmissions(assignmentId: number): void {
    this.sql.run("UPDATE gate_runs SET excerpt = '' WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id = ?)", assignmentId);
    this.sql.run("UPDATE submissions SET claims = ?, detail = NULL WHERE assignment_id = ?", NO_CLAIMS, assignmentId);
  }


  /**
   * At most one open item per `kind` and `subject`, and an item never changes once written (D95): asking again returns the same item.
   * If the content changed, the asker withdraws the old item first.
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

  latestApprovalFor(kind: string, subject: string): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE kind = ? AND subject = ? ORDER BY id DESC LIMIT 1`, kind, subject);
    return row ? toApproval(row) : null;
  }

  openApprovals(): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' ORDER BY id`).map(toApproval);
  }

  openApprovalFor(kind: string, subject: string): ApprovalRow | null {
    const row = this.sql.get(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE kind = ? AND subject = ? AND state = 'open'`, kind, subject);
    return row ? toApproval(row) : null;
  }

  /** `false`: already decided. Of two approvals at the same moment only one wins. */
  decideApproval(id: number, state: Exclude<ApprovalState, "open">, by: string, note: string | null = null): boolean {
    return this.sql.run("UPDATE approvals SET state = ?, decided_by = ?, note = ?, decided_at = ? WHERE id = ? AND state = 'open'", state, by, note, this.sql.now(), id) === 1;
  }

  /** The approved work could not be done: the decision never took effect. */
  reopenApproval(id: number, note: string): void {
    this.sql.run("UPDATE approvals SET state = 'open', decided_by = NULL, decided_at = NULL, note = ? WHERE id = ? AND state = 'approved'", note, id);
  }

  /** Nothing is done for an expired item. */
  expireApprovals(): ApprovalRow[] {
    return this.sql.transaction(() => {
      const now = this.sql.now();
      const due = this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id`, now).map(toApproval);
      for (const approval of due) this.sql.run("UPDATE approvals SET state = 'expired', decided_by = 'tropero', decided_at = ? WHERE id = ? AND state = 'open'", now, approval.id);
      return due.map((approval) => this.getApproval(approval.id) as ApprovalRow);
    });
  }

  /**
   * D64: items with an outcome before `before` lose their request text; item, decision, reason and outcome stay. An open item keeps its text
   * however old, and so does an approved one whose work is unfinished: it may go back to the queue with exactly that text. Unfinished means no
   * outcome recorded, or the worktree it names (`subject` `worktree:<id>`) still stands. After a crash an approved removal is recognised by that text.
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

  /** `false`: already recorded, so finishing after a crash does not record the outcome twice. */
  finishApproval(id: number, outcome: string): boolean {
    return this.sql.run("UPDATE approvals SET finished_at = ?, outcome = ? WHERE id = ? AND state = 'approved' AND finished_at IS NULL", this.sql.now(), outcome, id) === 1;
  }

  /** Written by the item's kind: the next start reads it to finish the work and clean up what was half done. */
  noteApprovalProgress(id: number, progress: unknown): void {
    this.sql.run("UPDATE approvals SET progress = ? WHERE id = ? AND state = 'approved' AND finished_at IS NULL", JSON.stringify(progress), id);
  }

  /**
   * A refusal is the person's latest word (D103): the item records the asking session's intent at that moment, so the session can ask
   * for the same thing again only after the person has said something since.
   */
  rebaseApproval(id: number, intentId: number | null): void {
    this.sql.run("UPDATE approvals SET intent_id = ? WHERE id = ?", intentId, id);
  }

  openApprovalsBy(askedBy: SessionId): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'open' AND asked_by = ? ORDER BY id`, askedBy).map(toApproval);
  }

  /** Approved items carrying a `payload` whose work is unfinished: tropero died midway. */
  unfinishedApprovals(): ApprovalRow[] {
    return this.sql.all(`SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE state = 'approved' AND finished_at IS NULL AND payload IS NOT NULL ORDER BY id`).map(toApproval);
  }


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

  undeliveredReports(project: string): WorkReportRow[] {
    return this.sql
      .all(
        `SELECT ${qualified(REPORT_COLUMNS, "r")} FROM work_reports r JOIN assignments a ON a.id = r.assignment_id WHERE r.message_id IS NULL AND a.project = ? ORDER BY r.id`,
        project,
      )
      .map(toReport);
  }

  projectsWithUndeliveredReports(): string[] {
    return this.sql.all("SELECT DISTINCT a.project FROM work_reports r JOIN assignments a ON a.id = r.assignment_id WHERE r.message_id IS NULL").map((row) => String(row.project));
  }

  reportWaiting(assignmentId: number, event: string): boolean {
    return (
      this.sql.get(
        "SELECT 1 FROM work_reports r LEFT JOIN outbox o ON o.id = r.message_id WHERE r.assignment_id = ? AND r.event = ? AND (r.message_id IS NULL OR o.state IN ('pending', 'sent'))",
        assignmentId,
        event,
      ) !== undefined
    );
  }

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
   * D76, D89: when the newest message carrying this assignment's reports that this Manager seat has read was built. Derived from receipts,
   * not stored, so a failed message does not move it. `null`: this seat has read none, even if the project's previous Manager had.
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

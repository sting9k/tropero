/** One upgrade step per entry; only ever append. The version is stored in `PRAGMA user_version`. */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE sessions (
    id              TEXT PRIMARY KEY,
    host            TEXT NOT NULL,
    host_session_id TEXT NOT NULL,
    provider        TEXT NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('agent', 'lead', 'manager', 'chief')),
    kind            TEXT NOT NULL DEFAULT 'ordinary' CHECK (kind IN ('ordinary', 'managed')),
    definition      TEXT,
    cwd             TEXT NOT NULL,
    created_at      INTEGER NOT NULL,
    closed_at       INTEGER,
    observed_status TEXT NOT NULL DEFAULT 'unknown',
    observed_at     INTEGER,
    turn_state      TEXT NOT NULL DEFAULT 'idle' CHECK (turn_state IN ('idle', 'running')),
    attention       TEXT CHECK (attention IN ('turn_lost', 'turn_failed', 'turn_ended_unobserved', 'session_missing')),
    attention_note  TEXT,
    attention_at    INTEGER,
    UNIQUE (host, host_session_id)
  ) STRICT;

  CREATE TABLE ownership_edges (
    child_id   TEXT PRIMARY KEY REFERENCES sessions(id),
    owner_id   TEXT NOT NULL REFERENCES sessions(id),
    created_at INTEGER NOT NULL,
    closed_at  INTEGER,
    CHECK (child_id <> owner_id)
  ) STRICT;
  CREATE INDEX ownership_by_owner ON ownership_edges(owner_id);

  CREATE TABLE requests (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('task', 'steer', 'interrupt', 'reply')),
    owner_id   TEXT NOT NULL REFERENCES sessions(id),
    target_id  TEXT NOT NULL REFERENCES sessions(id),
    body       TEXT NOT NULL,
    state      TEXT NOT NULL CHECK (state IN ('accepted', 'settled', 'abandoned')),
    created_at INTEGER NOT NULL,
    settled_at INTEGER
  ) STRICT;

  CREATE TABLE results (
    id           TEXT PRIMARY KEY,
    request_id   TEXT NOT NULL UNIQUE REFERENCES requests(id),
    session_id   TEXT NOT NULL REFERENCES sessions(id),
    result_index INTEGER NOT NULL UNIQUE,
    status       TEXT NOT NULL CHECK (status IN ('completed', 'failed', 'canceled')),
    body         TEXT NOT NULL,
    created_at   INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE outbox (
    id              TEXT PRIMARY KEY,
    recipient_id    TEXT NOT NULL REFERENCES sessions(id),
    kind            TEXT NOT NULL,
    body            TEXT NOT NULL,
    behavior        TEXT NOT NULL CHECK (behavior IN ('queue', 'steer', 'interrupt')),
    state           TEXT NOT NULL CHECK (state IN ('pending', 'sent', 'confirmed', 'failed')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    ref_id          TEXT,
    created_at      INTEGER NOT NULL,
    last_attempt_at INTEGER,
    last_error      TEXT
  ) STRICT;
  CREATE INDEX outbox_unconfirmed ON outbox(state, created_at) WHERE state IN ('pending', 'sent');

  CREATE TABLE receipts (
    message_id   TEXT PRIMARY KEY REFERENCES outbox(id),
    recipient_id TEXT NOT NULL REFERENCES sessions(id),
    confirmed_at INTEGER NOT NULL,
    evidence     TEXT NOT NULL
  ) STRICT;

  CREATE TABLE operations (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    state      TEXT NOT NULL CHECK (state IN ('started', 'committed', 'rolled_back')),
    payload    TEXT NOT NULL,
    outcome    TEXT,
    created_at INTEGER NOT NULL,
    settled_at INTEGER
  ) STRICT;
  CREATE INDEX operations_open ON operations(created_at) WHERE state = 'started';

  CREATE TABLE leases (
    key         TEXT PRIMARY KEY,
    holder      TEXT NOT NULL,
    acquired_at INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  `,
  `
  ALTER TABLE sessions ADD COLUMN handle TEXT;
  CREATE UNIQUE INDEX sessions_handle ON sessions(handle) WHERE handle IS NOT NULL;

  ALTER TABLE requests ADD COLUMN title TEXT;
  CREATE INDEX requests_open ON requests(target_id) WHERE state = 'accepted';

  ALTER TABLE results ADD COLUMN detail TEXT;
  ALTER TABLE results ADD COLUMN message_id TEXT REFERENCES outbox(id);
  CREATE INDEX results_undelivered ON results(created_at) WHERE message_id IS NULL;

  -- No foreign key to sessions: the token is issued before the session has a row.
  CREATE TABLE tokens (
    hash       TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  ) STRICT;
  CREATE INDEX tokens_by_session ON tokens(session_id);

  CREATE TABLE sequences (
    name  TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  ) STRICT;
  `,
  `
  -- Reported straight to the owner in the tool call (e.g. stop_agent): it goes into no message.
  ALTER TABLE results ADD COLUMN inline INTEGER NOT NULL DEFAULT 0;

  -- Agent to owner: questions (waiting for an answer) and notes (one way).
  CREATE TABLE notices (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('question', 'note')),
    session_id TEXT NOT NULL REFERENCES sessions(id),
    owner_id   TEXT NOT NULL REFERENCES sessions(id),
    request_id TEXT NOT NULL REFERENCES requests(id),
    body       TEXT NOT NULL,
    state      TEXT NOT NULL CHECK (state IN ('open', 'answered', 'canceled', 'posted')),
    answer     TEXT,
    message_id TEXT REFERENCES outbox(id),
    created_at INTEGER NOT NULL,
    closed_at  INTEGER
  ) STRICT;
  CREATE INDEX notices_undelivered ON notices(owner_id, created_at) WHERE message_id IS NULL;
  CREATE INDEX notices_open ON notices(session_id) WHERE state = 'open';
  CREATE INDEX notices_by_request ON notices(request_id);

  CREATE INDEX outbox_by_ref ON outbox(ref_id) WHERE ref_id IS NOT NULL;
  `,
  `
  -- Indexes for queries run on every pump round, so their cost does not grow with closed sessions.
  CREATE INDEX sessions_open ON sessions(created_at) WHERE closed_at IS NULL;
  CREATE INDEX results_by_session ON results(session_id, result_index);
  CREATE INDEX requests_by_target ON requests(target_id, created_at);
  DROP INDEX results_undelivered;
  CREATE INDEX results_undelivered ON results(result_index) WHERE message_id IS NULL AND inline = 0;
  CREATE INDEX outbox_by_recipient ON outbox(recipient_id, created_at) WHERE state IN ('pending', 'sent');
  CREATE INDEX outbox_prunable ON outbox(created_at) WHERE state IN ('confirmed', 'failed') AND body <> '';
  CREATE INDEX operations_settled ON operations(settled_at) WHERE state <> 'started';
  CREATE INDEX tokens_revoked ON tokens(revoked_at) WHERE revoked_at IS NOT NULL;

  -- How a task ends. 'message': the turn's last message. 'tool': the agent calls report_result with the ticket.
  ALTER TABLE requests ADD COLUMN report_mode TEXT NOT NULL DEFAULT 'message' CHECK (report_mode IN ('message', 'tool'));
  -- Ticket of the current delegation; a new task gets a new ticket, and a report carrying an old one is refused.
  ALTER TABLE requests ADD COLUMN ticket TEXT;
  ALTER TABLE requests ADD COLUMN report_status TEXT CHECK (report_status IN ('completed', 'failed'));
  ALTER TABLE requests ADD COLUMN report_body TEXT;
  ALTER TABLE requests ADD COLUMN report_at INTEGER;
  ALTER TABLE requests ADD COLUMN nudges INTEGER NOT NULL DEFAULT 0;

  -- 'escalation': told to the owner's supervisor. 'answered': the user answered for the owner.
  CREATE TABLE notices_v2 (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('question', 'note', 'escalation', 'answered')),
    session_id   TEXT NOT NULL REFERENCES sessions(id),
    owner_id     TEXT NOT NULL REFERENCES sessions(id),
    request_id   TEXT NOT NULL REFERENCES requests(id),
    body         TEXT NOT NULL,
    state        TEXT NOT NULL CHECK (state IN ('open', 'answered', 'canceled', 'posted')),
    answer       TEXT,
    message_id   TEXT REFERENCES outbox(id),
    created_at   INTEGER NOT NULL,
    closed_at    INTEGER,
    reminders    INTEGER NOT NULL DEFAULT 0,
    reminded_at  INTEGER,
    escalations  INTEGER NOT NULL DEFAULT 0,
    escalated_at INTEGER,
    human_at     INTEGER,
    answered_by  TEXT CHECK (answered_by IN ('owner', 'human'))
  ) STRICT;
  INSERT INTO notices_v2 (id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at)
    SELECT id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at FROM notices;
  DROP TABLE notices;
  ALTER TABLE notices_v2 RENAME TO notices;
  CREATE INDEX notices_undelivered ON notices(owner_id, created_at) WHERE message_id IS NULL;
  CREATE INDEX notices_open ON notices(session_id) WHERE state = 'open';
  CREATE INDEX notices_by_request ON notices(request_id);
  `,
  `
  -- What a delegation attaches: a file (absolute path) or another agent's result (result id).
  CREATE TABLE attachments (
    request_id TEXT NOT NULL REFERENCES requests(id),
    position   INTEGER NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('file', 'result')),
    target     TEXT NOT NULL,
    PRIMARY KEY (request_id, position)
  ) STRICT;
  CREATE INDEX attachments_by_result ON attachments(target) WHERE kind = 'result';

  -- Results an agent chose to attach to its report.
  CREATE TABLE handoffs (
    request_id TEXT NOT NULL REFERENCES requests(id),
    position   INTEGER NOT NULL,
    result_id  TEXT NOT NULL REFERENCES results(id),
    PRIMARY KEY (request_id, position)
  ) STRICT;
  CREATE INDEX handoffs_by_result ON handoffs(result_id);

  ALTER TABLE sessions ADD COLUMN generation INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE results ADD COLUMN context_tokens INTEGER;
  `,
  // A long-lived Lead has very many closed children; finding the open ones must not scan them all.
  `
  DROP INDEX ownership_by_owner;
  CREATE INDEX ownership_by_owner ON ownership_edges(owner_id, created_at) WHERE closed_at IS NULL;
  `,
  // Three tables are rebuilt because SQLite cannot change a CHECK constraint in place; `migrate` turns foreign keys off meanwhile.
  `
  -- The user's words to a tree's root session, verbatim. Never edited.
  CREATE TABLE intents (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    body       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX intents_by_session ON intents(session_id, id);

  CREATE TABLE requests_v2 (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('task', 'steer', 'interrupt', 'reply')),
    owner_id    TEXT NOT NULL REFERENCES sessions(id),
    target_id   TEXT NOT NULL REFERENCES sessions(id),
    title       TEXT,
    body        TEXT NOT NULL,
    state       TEXT NOT NULL CHECK (state IN ('accepted', 'settled', 'abandoned')),
    created_at  INTEGER NOT NULL,
    settled_at  INTEGER,
    report_mode TEXT NOT NULL DEFAULT 'message' CHECK (report_mode IN ('message', 'tool')),
    ticket      TEXT,
    -- JSON report the agent sent, held until its turn ends, e.g.
    -- {"status":"partial","body":"…","criteria":[…],"gaps":"…"}.
    report      TEXT,
    report_at   INTEGER,
    nudges      INTEGER NOT NULL DEFAULT 0,
    brief       TEXT,
    intent_id   INTEGER REFERENCES intents(id),
    -- Ended turns, and tokens of this task (input plus output, not cache reads).
    turns       INTEGER NOT NULL DEFAULT 0,
    tokens      INTEGER NOT NULL DEFAULT 0,
    -- Cache reads, kept apart: not counted against caps, but most of the real cost.
    cache_tokens INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO requests_v2 (id, kind, owner_id, target_id, title, body, state, created_at, settled_at, report_mode, ticket, report, report_at, nudges)
    SELECT id, kind, owner_id, target_id, title, body, state, created_at, settled_at, report_mode, ticket,
      CASE WHEN report_status IS NULL THEN NULL ELSE json_object(
        'status', CASE report_status WHEN 'failed' THEN 'not_done' ELSE report_status END,
        'body', COALESCE(report_body, ''), 'criteria', json('[]'), 'gaps', '') END,
      report_at, nudges FROM requests;
  DROP TABLE requests;
  ALTER TABLE requests_v2 RENAME TO requests;
  CREATE INDEX requests_open ON requests(target_id) WHERE state = 'accepted';
  CREATE INDEX requests_by_target ON requests(target_id, created_at);
  CREATE INDEX requests_by_owner ON requests(owner_id, created_at);

  CREATE TABLE results_v2 (
    id             TEXT PRIMARY KEY,
    request_id     TEXT NOT NULL UNIQUE REFERENCES requests(id),
    session_id     TEXT NOT NULL REFERENCES sessions(id),
    result_index   INTEGER NOT NULL UNIQUE,
    -- 'completed', 'partial', 'not_done': the agent's own report. 'failed', 'canceled': written by the system.
    status         TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'not_done', 'failed', 'canceled')),
    body           TEXT NOT NULL,
    detail         TEXT,
    message_id     TEXT REFERENCES outbox(id),
    inline         INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    context_tokens INTEGER,
    reason         TEXT,
    claims         TEXT
  ) STRICT;
  -- Before this version, "the owner stopped the agent" was recognised as canceled plus inline.
  INSERT INTO results_v2 (id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens, reason)
    SELECT id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens,
      CASE WHEN status = 'canceled' AND inline = 1 THEN 'stopped' END FROM results;
  DROP TABLE results;
  ALTER TABLE results_v2 RENAME TO results;
  CREATE INDEX results_by_session ON results(session_id, result_index);
  CREATE INDEX results_undelivered ON results(result_index) WHERE message_id IS NULL AND inline = 0;

  -- 'alert': a warning tropero writes about an agent. subject is its code, ref the dedup key.
  CREATE TABLE notices_v3 (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('question', 'note', 'escalation', 'answered', 'alert')),
    session_id   TEXT NOT NULL REFERENCES sessions(id),
    owner_id     TEXT NOT NULL REFERENCES sessions(id),
    request_id   TEXT NOT NULL REFERENCES requests(id),
    body         TEXT NOT NULL,
    state        TEXT NOT NULL CHECK (state IN ('open', 'answered', 'canceled', 'posted')),
    answer       TEXT,
    message_id   TEXT REFERENCES outbox(id),
    created_at   INTEGER NOT NULL,
    closed_at    INTEGER,
    reminders    INTEGER NOT NULL DEFAULT 0,
    reminded_at  INTEGER,
    escalations  INTEGER NOT NULL DEFAULT 0,
    escalated_at INTEGER,
    human_at     INTEGER,
    answered_by  TEXT CHECK (answered_by IN ('owner', 'human')),
    subject      TEXT,
    ref          TEXT
  ) STRICT;
  INSERT INTO notices_v3 (id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at, reminders, reminded_at, escalations, escalated_at, human_at, answered_by)
    SELECT id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at, reminders, reminded_at, escalations, escalated_at, human_at, answered_by FROM notices;
  DROP TABLE notices;
  ALTER TABLE notices_v3 RENAME TO notices;
  CREATE INDEX notices_undelivered ON notices(owner_id, created_at) WHERE message_id IS NULL;
  CREATE INDEX notices_open ON notices(session_id) WHERE state = 'open';
  CREATE INDEX notices_by_request ON notices(request_id);
  CREATE INDEX notices_by_ref ON notices(ref) WHERE ref IS NOT NULL;

  -- Latest whole-session token total the host reported (input, output and cache reads); for providers that only report
  -- session totals.
  ALTER TABLE sessions ADD COLUMN usage_mark INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN cache_mark INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX outbox_by_kind ON outbox(recipient_id, kind, created_at);
  `,
  `
  -- When the current task began: created_at, or the latest task change. A task's caps count from here.
  ALTER TABLE requests ADD COLUMN task_at INTEGER NOT NULL DEFAULT 0;
  UPDATE requests SET task_at = created_at;
  -- Time the agent really worked: not counting waits for its owner, machine sleep, or tropero being off.
  ALTER TABLE requests ADD COLUMN active_ms INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE requests ADD COLUMN active_at INTEGER;
  `,
  `
  -- A session's tree is the root session it serves. Only agents inherit their owner's tree; every other role roots its
  -- own.
  ALTER TABLE sessions ADD COLUMN tree_id TEXT;
  -- Through a temp table with a primary key, joined top-down. The existing owner index only covers open edges, so this
  -- step builds a full one and drops it: a ledger of over 100k sessions still opens in seconds.
  CREATE INDEX ownership_all_owners ON ownership_edges(owner_id);
  CREATE TEMP TABLE tree_of (id TEXT PRIMARY KEY, root TEXT NOT NULL);
  INSERT OR IGNORE INTO tree_of
  WITH RECURSIVE up(id, root) AS (
    SELECT s.id, s.id FROM sessions s WHERE s.role <> 'agent' OR s.id NOT IN (SELECT child_id FROM ownership_edges)
    UNION ALL
    SELECT e.child_id, up.root FROM up CROSS JOIN ownership_edges e ON e.owner_id = up.id CROSS JOIN sessions c ON c.id = e.child_id WHERE c.role = 'agent'
  )
  SELECT id, root FROM up;
  UPDATE sessions SET tree_id = (SELECT root FROM tree_of WHERE tree_of.id = sessions.id);
  DROP TABLE tree_of;
  DROP INDEX ownership_all_owners;
  UPDATE sessions SET tree_id = id WHERE tree_id IS NULL;
  CREATE INDEX sessions_by_tree ON sessions(tree_id, created_at);
  -- Turns and tokens over a session's whole life, roots included. The counters on requests are per task and reset on a
  -- task change.
  ALTER TABLE sessions ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN cache_tokens INTEGER NOT NULL DEFAULT 0;
  UPDATE sessions SET
    turns = (SELECT COALESCE(SUM(turns), 0) FROM requests WHERE target_id = sessions.id),
    tokens = (SELECT COALESCE(SUM(tokens), 0) FROM requests WHERE target_id = sessions.id),
    cache_tokens = (SELECT COALESCE(SUM(cache_tokens), 0) FROM requests WHERE target_id = sessions.id);
  ALTER TABLE sessions ADD COLUMN mode TEXT;
  ALTER TABLE sessions ADD COLUMN renew_advised_at INTEGER;
  -- A tree's totals, added in the same transaction as the session's counters: the tree cap is checked on every turn
  -- without rescanning the tree.
  CREATE TABLE trees (
    id            TEXT PRIMARY KEY REFERENCES sessions(id),
    turns         INTEGER NOT NULL DEFAULT 0,
    tokens        INTEGER NOT NULL DEFAULT 0,
    cache_tokens  INTEGER NOT NULL DEFAULT 0,
    tokens_added  INTEGER NOT NULL DEFAULT 0,
    -- When the tree was warned near its cap, and stopped at it. Raising the cap past what is used resets the matching
    -- mark to NULL.
    warned_at     INTEGER,
    stopped_at    INTEGER,
    nudges        INTEGER NOT NULL DEFAULT 0,
    rejections    INTEGER NOT NULL DEFAULT 0,
    alerts        INTEGER NOT NULL DEFAULT 0,
    budget_stops  INTEGER NOT NULL DEFAULT 0,
    reanchors     INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO trees (id, turns, tokens, cache_tokens)
    SELECT tree_id, SUM(turns), SUM(tokens), SUM(cache_tokens) FROM sessions GROUP BY tree_id;
  ALTER TABLE sessions ADD COLUMN definition_hash TEXT;
  -- 'operator': tells the owner the user did something for it from the command line.
  CREATE TABLE notices_v4 (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('question', 'note', 'escalation', 'answered', 'alert', 'operator')),
    session_id   TEXT NOT NULL REFERENCES sessions(id),
    owner_id     TEXT NOT NULL REFERENCES sessions(id),
    request_id   TEXT NOT NULL REFERENCES requests(id),
    body         TEXT NOT NULL,
    state        TEXT NOT NULL CHECK (state IN ('open', 'answered', 'canceled', 'posted')),
    answer       TEXT,
    message_id   TEXT REFERENCES outbox(id),
    created_at   INTEGER NOT NULL,
    closed_at    INTEGER,
    reminders    INTEGER NOT NULL DEFAULT 0,
    reminded_at  INTEGER,
    escalations  INTEGER NOT NULL DEFAULT 0,
    escalated_at INTEGER,
    human_at     INTEGER,
    answered_by  TEXT CHECK (answered_by IN ('owner', 'human')),
    subject      TEXT,
    ref          TEXT
  ) STRICT;
  INSERT INTO notices_v4 SELECT id, kind, session_id, owner_id, request_id, body, state, answer, message_id, created_at, closed_at, reminders, reminded_at, escalations, escalated_at, human_at, answered_by, subject, ref FROM notices;
  DROP TABLE notices;
  ALTER TABLE notices_v4 RENAME TO notices;
  CREATE INDEX notices_undelivered ON notices(owner_id, created_at) WHERE message_id IS NULL;
  CREATE INDEX notices_open ON notices(session_id) WHERE state = 'open';
  CREATE INDEX notices_by_request ON notices(request_id);
  CREATE INDEX notices_by_ref ON notices(ref) WHERE ref IS NOT NULL;
  `,
  `
  -- Why the user was advised to renew this root (D50, D51). NULL exactly when renew_advised_at is NULL.
  ALTER TABLE sessions ADD COLUMN renew_reason TEXT CHECK (renew_reason IN ('large', 'failing', 'gone'));
  UPDATE sessions SET renew_reason = 'large' WHERE renew_advised_at IS NOT NULL;
  `,
  `
  -- Adds reason 'undeliverable': the seat took no message after the allowed attempts. A column's CHECK cannot be changed
  -- in place.
  ALTER TABLE sessions ADD COLUMN renew_reason_v2 TEXT CHECK (renew_reason_v2 IN ('large', 'failing', 'gone', 'undeliverable'));
  UPDATE sessions SET renew_reason_v2 = renew_reason;
  ALTER TABLE sessions DROP COLUMN renew_reason;
  ALTER TABLE sessions RENAME COLUMN renew_reason_v2 TO renew_reason;
  CREATE INDEX results_by_message ON results(message_id) WHERE message_id IS NOT NULL;
  CREATE INDEX notices_by_message ON notices(message_id) WHERE message_id IS NOT NULL;
  `,
  `
  ALTER TABLE sessions ADD COLUMN project TEXT;
  CREATE INDEX sessions_open_seats ON sessions(created_at) WHERE role != 'agent' AND closed_at IS NULL;
  -- At most one open Manager seat per project, and one open Chief seat per ledger.
  CREATE UNIQUE INDEX one_manager_per_project ON sessions(project) WHERE role = 'manager' AND closed_at IS NULL;
  CREATE UNIQUE INDEX one_chief ON sessions(role) WHERE role = 'chief' AND closed_at IS NULL;
  `,
  `
  -- Mail is an item like a result or a note: an outbox message carries it to the receiving seat. relation: what the
  -- sender is to the recipient.
  CREATE TABLE mail (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id         TEXT NOT NULL REFERENCES sessions(id),
    sender_generation INTEGER NOT NULL,
    recipient_id      TEXT NOT NULL REFERENCES sessions(id),
    relation          TEXT NOT NULL CHECK (relation IN ('supervisor', 'staff', 'peer')),
    body              TEXT NOT NULL,
    message_id        TEXT REFERENCES outbox(id),
    created_at        INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX mail_undelivered ON mail(recipient_id) WHERE message_id IS NULL;
  CREATE INDEX mail_by_message ON mail(message_id) WHERE message_id IS NOT NULL;
  CREATE INDEX mail_by_recipient ON mail(recipient_id, created_at);
  CREATE INDEX mail_by_sender ON mail(sender_id, created_at);
  `,
  `
  -- When the body was dropped. On requests this mark also covers the task's result and notes: they expire together.
  ALTER TABLE requests ADD COLUMN expired_at INTEGER;
  ALTER TABLE mail ADD COLUMN expired_at INTEGER;
  ALTER TABLE intents ADD COLUMN expired_at INTEGER;
  -- Indexes for the hourly sweep: they only hold rows that still have a body, so they shrink as work expires.
  CREATE INDEX requests_unexpired ON requests(settled_at) WHERE expired_at IS NULL AND state <> 'accepted';
  CREATE INDEX mail_unexpired ON mail(created_at) WHERE expired_at IS NULL;
  CREATE INDEX intents_unexpired ON intents(created_at) WHERE expired_at IS NULL;
  CREATE INDEX requests_by_intent ON requests(intent_id) WHERE expired_at IS NULL;
  `,
  `
  -- Each time a seat changes host session: the session that stopped holding it, which holder it was, and when. The
  -- current holder is in sessions.
  CREATE TABLE past_holders (
    session_id      TEXT NOT NULL REFERENCES sessions(id),
    generation      INTEGER NOT NULL,
    host_session_id TEXT NOT NULL,
    ended_at        INTEGER NOT NULL,
    PRIMARY KEY (session_id, generation)
  ) STRICT;
  `,
  `
  -- Tools the MCP gate returned on the latest list for this token, as a JSON array. NULL: never listed, or not recorded
  -- yet.
  ALTER TABLE tokens ADD COLUMN listed TEXT;
  -- Attempts already made when the recipient came back or changed host session: cap and grace count attempts -
  -- attempts_base.
  ALTER TABLE outbox ADD COLUMN attempts_base INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- A worktree tropero created (D71): for an assignment, or for an isolated agent (D78). Names and branches are never
  -- reused. target: the ref the branch's work must be in for removal to lose nothing; NULL: no such place. state:
  -- preparing (row written before touching Git), ready, removed (folder gone; kept_ref holds unintegrated commits), kept
  -- (the user refused removal).
  CREATE TABLE worktrees (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project    TEXT NOT NULL,
    name       TEXT NOT NULL,
    path       TEXT NOT NULL UNIQUE,
    branch     TEXT NOT NULL,
    base       TEXT NOT NULL,
    target     TEXT,
    session_id TEXT UNIQUE REFERENCES sessions(id),
    state      TEXT NOT NULL CHECK (state IN ('preparing', 'ready', 'removed', 'kept')),
    kept_ref   TEXT,
    note       TEXT,
    created_at INTEGER NOT NULL,
    removed_at INTEGER,
    UNIQUE (project, name)
  ) STRICT;
  CREATE INDEX worktrees_standing ON worktrees(project) WHERE state IN ('preparing', 'ready');

  -- An assignment (D69): work a Manager gives a Lead in its own worktree. It belongs to the project, not to the Manager
  -- session that gave it: it stays when the Manager is renewed or retires. handle: the Lead's name, issued at
  -- assignment, before its session opens. state: preparing (worktree being built), open, ending (Lead seat closed,
  -- worktree waiting for removal approval), ended, failed (could not be built).
  CREATE TABLE assignments (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    project              TEXT NOT NULL,
    worktree_id          INTEGER NOT NULL UNIQUE REFERENCES worktrees(id),
    handle               TEXT NOT NULL UNIQUE,
    lead_id              TEXT UNIQUE REFERENCES sessions(id),
    delegated_by         TEXT NOT NULL REFERENCES sessions(id),
    delegated_generation INTEGER NOT NULL,
    provider             TEXT NOT NULL,
    mode                 TEXT NOT NULL,
    cwd                  TEXT NOT NULL,
    title                TEXT NOT NULL,
    body                 TEXT NOT NULL,
    brief                TEXT NOT NULL,
    intent_id            INTEGER REFERENCES intents(id),
    state                TEXT NOT NULL CHECK (state IN ('preparing', 'open', 'ending', 'ended', 'failed')),
    note                 TEXT,
    returns              INTEGER NOT NULL DEFAULT 0,
    created_at           INTEGER NOT NULL,
    opened_at            INTEGER,
    ended_at             INTEGER,
    expired_at           INTEGER
  ) STRICT;
  CREATE INDEX assignments_standing ON assignments(project) WHERE state IN ('preparing', 'open', 'ending');
  CREATE INDEX assignments_unexpired ON assignments(ended_at) WHERE expired_at IS NULL AND ended_at IS NOT NULL;
  CREATE INDEX assignments_by_intent ON assignments(intent_id) WHERE expired_at IS NULL;

  -- A submission (D75): the branch head H the Lead submitted, the candidate C built on the target branch at T, and its
  -- place in the project's queue. state: queued, checking (building the candidate, running gates), waiting (gates
  -- passed, awaiting a decision), returned (sent back to the Lead; reason says why), integrating (decided, ref not yet
  -- written), integrated, withdrawn (the Lead submitted a newer one, or the assignment ended).
  CREATE TABLE submissions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id),
    head          TEXT NOT NULL,
    target_at     TEXT,
    candidate     TEXT,
    claims        TEXT NOT NULL,
    state         TEXT NOT NULL CHECK (state IN ('queued', 'checking', 'waiting', 'returned', 'integrating', 'integrated', 'withdrawn')),
    reason        TEXT,
    detail        TEXT,
    decided_by    TEXT,
    integrated_as TEXT,
    created_at    INTEGER NOT NULL,
    checked_at    INTEGER,
    decided_at    INTEGER,
    settled_at    INTEGER
  ) STRICT;
  CREATE INDEX submissions_by_assignment ON submissions(assignment_id, id);
  CREATE INDEX submissions_in_queue ON submissions(id) WHERE state IN ('queued', 'checking', 'waiting', 'integrating');

  -- One gate run on one commit (D74), one row per attempt; the last attempt's row carries the gate's verdict. Run for a
  -- submission, or for a candidate agent's branch (D79).
  CREATE TABLE gate_runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    project       TEXT NOT NULL,
    submission_id INTEGER REFERENCES submissions(id),
    request_id    TEXT REFERENCES requests(id),
    gate          TEXT NOT NULL,
    gate_hash     TEXT NOT NULL,
    required      INTEGER NOT NULL,
    commit_sha    TEXT NOT NULL,
    attempt       INTEGER NOT NULL,
    exit_code     INTEGER,
    verdict       TEXT NOT NULL CHECK (verdict IN ('pass', 'fail', 'timed_out', 'error', 'flaky')),
    duration_ms   INTEGER NOT NULL,
    excerpt       TEXT NOT NULL,
    log_path      TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX gate_runs_by_submission ON gate_runs(submission_id) WHERE submission_id IS NOT NULL;
  CREATE INDEX gate_runs_by_request ON gate_runs(request_id) WHERE request_id IS NOT NULL;
  CREATE INDEX gate_runs_by_commit ON gate_runs(project, commit_sha);

  -- An item waiting for the user's approval (D73). kind is checked in code, so new kinds need no table rebuild. subject:
  -- what is decided, e.g. worktree:12 or submission:7. body: text for the user, built by tropero from facts. confirm:
  -- what the user must type back to approve a data-losing action. No agent tool can decide an item.
  CREATE TABLE approvals (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL,
    project     TEXT,
    subject     TEXT NOT NULL,
    asked_by    TEXT REFERENCES sessions(id),
    body        TEXT NOT NULL,
    confirm     TEXT,
    state       TEXT NOT NULL CHECK (state IN ('open', 'approved', 'denied', 'canceled')),
    decided_by  TEXT,
    note        TEXT,
    created_at  INTEGER NOT NULL,
    told_at     INTEGER,
    decided_at  INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX approvals_open ON approvals(kind, subject) WHERE state = 'open';

  -- Something a Manager must decide about an assignment (D76). The recipient is not stored: it is the project's Manager
  -- at delivery, so the report waits while the project has no Manager. The text is built from the ledger at delivery;
  -- detail holds the event's own facts.
  CREATE TABLE work_reports (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id),
    event         TEXT NOT NULL,
    detail        TEXT,
    message_id    TEXT REFERENCES outbox(id),
    created_at    INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX work_reports_undelivered ON work_reports(assignment_id) WHERE message_id IS NULL;
  CREATE INDEX work_reports_by_message ON work_reports(message_id) WHERE message_id IS NOT NULL;
  `,
  `
  ALTER TABLE results ADD COLUMN work TEXT;
  `,
  `
  CREATE TABLE contests (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   TEXT NOT NULL REFERENCES sessions(id),
    project    TEXT NOT NULL,
    title      TEXT NOT NULL,
    base       TEXT NOT NULL,
    gates_at   TEXT NOT NULL,
    asked      INTEGER NOT NULL,
    -- open: candidates still working or being checked. judged: verdict recorded. void: the owner closed before a
    -- verdict.
    state      TEXT NOT NULL CHECK (state IN ('open', 'judged', 'void')),
    created_at INTEGER NOT NULL,
    judged_at  INTEGER
  ) STRICT;
  CREATE INDEX contests_open ON contests(id) WHERE state = 'open';

  CREATE TABLE contest_entries (
    request_id TEXT PRIMARY KEY REFERENCES requests(id),
    contest_id INTEGER NOT NULL REFERENCES contests(id),
    label      TEXT,
    outcome    TEXT CHECK (outcome IN ('listed', 'same_as', 'gate_failed', 'no_result', 'no_commit', 'unread')),
    detail     TEXT
  ) STRICT;
  CREATE INDEX contest_entries_by_contest ON contest_entries(contest_id);
  `,
  // The table is rebuilt because SQLite cannot change a CHECK constraint in place.
  `
  CREATE TABLE approvals_v20 (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL,
    project     TEXT,
    subject     TEXT NOT NULL,
    asked_by    TEXT REFERENCES sessions(id),
    -- The user-words record the requesting session carried when it asked. After a refusal it can ask again only once
    -- that record has new words.
    intent_id   INTEGER REFERENCES intents(id),
    body        TEXT NOT NULL,
    confirm     TEXT,
    -- JSON: exactly what will be done on approval. NULL for kinds that read everything from the ledger at approval.
    payload     TEXT,
    state       TEXT NOT NULL CHECK (state IN ('open', 'approved', 'denied', 'canceled', 'expired')),
    decided_by  TEXT,
    note        TEXT,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER,
    decided_at  INTEGER,
    -- When approved work finished, and its one-line outcome. Approved but still NULL: not finished; the next start
    -- completes it.
    finished_at INTEGER,
    outcome     TEXT
  ) STRICT;
  INSERT INTO approvals_v20 (id, kind, project, subject, asked_by, body, confirm, state, decided_by, note, created_at, decided_at)
    SELECT id, kind, project, subject, asked_by, body, confirm, state, decided_by, note, created_at, decided_at FROM approvals;
  -- An item's number is never reused, even after old items are cleared: the new table continues from the highest number
  -- the old one issued.
  DELETE FROM sqlite_sequence WHERE name = 'approvals_v20';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'approvals_v20', seq FROM sqlite_sequence WHERE name = 'approvals';

  -- How many times each thing waiting for the user (an item of 'tropero inbox') has been called out, and when last. The
  -- row is deleted when the item leaves the queue.
  CREATE TABLE human_calls (
    item     TEXT PRIMARY KEY,
    count    INTEGER NOT NULL,
    first_at INTEGER NOT NULL,
    last_at  INTEGER NOT NULL
  ) STRICT;
  INSERT INTO human_calls (item, count, first_at, last_at)
    SELECT 'approval:' || id, 1, told_at, told_at FROM approvals WHERE state = 'open' AND told_at IS NOT NULL;

  DROP TABLE approvals;
  ALTER TABLE approvals_v20 RENAME TO approvals;
  CREATE UNIQUE INDEX approvals_open ON approvals(kind, subject) WHERE state = 'open';
  CREATE INDEX approvals_expiring ON approvals(expires_at) WHERE state = 'open' AND expires_at IS NOT NULL;
  `,
  `
  -- One row per open question. Closing deletes the row: the answer is the user's words, in the seat's words record.
  CREATE TABLE asks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    question   TEXT NOT NULL,
    -- How many user messages the seat's words record had when it asked: a message said straight to the seat after that
    -- closes the question.
    heard      INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX asks_session ON asks(session_id);
  `,
  `
  -- Input plus output tokens of every session per machine-local day ('YYYY-MM-DD'), added in the same transaction as the
  -- session's usage.
  CREATE TABLE usage_days (
    day       TEXT PRIMARY KEY,
    tokens    INTEGER NOT NULL DEFAULT 0,
    added     INTEGER NOT NULL DEFAULT 0,
    warned_at INTEGER,
    closed_at INTEGER
  ) STRICT;
  -- Root seats refused new work by the day cap: told once when it reopens, then the row is deleted.
  CREATE TABLE budget_refusals (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    day        TEXT NOT NULL
  ) STRICT;
  `,
  `
  -- One row per seat whose workspace tropero has learned. workspace_id NULL: the host has none for it.
  CREATE TABLE seat_workspaces (
    session_id   TEXT PRIMARY KEY REFERENCES sessions(id),
    workspace_id TEXT,
    -- 1: tropero still owes this workspace a rename (the seat just opened, moved to another workspace, or closed).
    owes         INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX seat_workspaces_owed ON seat_workspaces(session_id) WHERE owes = 1;
  `,
  `
  -- One row per seat a Chief opened: who opened it, and that seat's part verbatim as the Chief wrote it. The user's
  -- words that went with it are in intents; this row keeps the rest of the opening, so the seat's later host sessions
  -- still have it.
  CREATE TABLE seat_origins (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    opened_by  TEXT NOT NULL REFERENCES sessions(id),
    part       TEXT NOT NULL
  ) STRICT;
  `,
  `
  -- JSON each item kind writes while doing approved work, so the next start knows which parts are done and cleans up the
  -- rest.
  ALTER TABLE approvals ADD COLUMN progress TEXT;
  `,
  `
  -- When the user stopped this seat; NULL: running normally. Only the user's resume clears it.
  ALTER TABLE sessions ADD COLUMN halted_at INTEGER;
  CREATE INDEX sessions_halted ON sessions(halted_at) WHERE halted_at IS NOT NULL AND closed_at IS NULL;
  `,
  // The mail table is rebuilt because SQLite cannot drop NOT NULL in place.
  `
  -- Another tropero, behind another host. routed 1: this machine can call that host; 0: that host comes to this
  -- machine's mailbox.
  CREATE TABLE remote_hosts (
    server   TEXT PRIMARY KEY,
    ledger   TEXT,
    label    TEXT NOT NULL,
    routed   INTEGER NOT NULL,
    mailbox  TEXT,
    beat     INTEGER,
    -- When its beat last changed, by this machine's clock.
    heard_at INTEGER
  ) STRICT;
  -- A seat on another machine seen in a directory. A row that mail still points at is not deleted.
  CREATE TABLE remote_seats (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    server TEXT NOT NULL,
    ledger TEXT NOT NULL,
    seat   TEXT NOT NULL,
    handle TEXT NOT NULL,
    role   TEXT NOT NULL,
    writes INTEGER NOT NULL,
    listed INTEGER NOT NULL,
    UNIQUE (ledger, seat)
  ) STRICT;
  CREATE INDEX remote_seats_listed ON remote_seats(role) WHERE listed = 1;

  -- A mail's sender or recipient may be a seat on another machine; at least one end is a seat of this ledger.
  CREATE TABLE mail_v27 (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id         TEXT REFERENCES sessions(id),
    sender_generation INTEGER NOT NULL,
    recipient_id      TEXT REFERENCES sessions(id),
    relation          TEXT NOT NULL CHECK (relation IN ('supervisor', 'staff', 'peer')),
    body              TEXT NOT NULL,
    message_id        TEXT REFERENCES outbox(id),
    created_at        INTEGER NOT NULL,
    expired_at        INTEGER,
    remote_sender     INTEGER REFERENCES remote_seats(id),
    remote_recipient  INTEGER REFERENCES remote_seats(id),
    -- Sent time by the sending machine's clock, for mail from another machine. Only for printing: never compared with
    -- this machine's clock.
    sent_at           INTEGER,
    CHECK ((sender_id IS NULL) <> (remote_sender IS NULL)),
    CHECK ((recipient_id IS NULL) <> (remote_recipient IS NULL)),
    CHECK (sender_id IS NOT NULL OR recipient_id IS NOT NULL)
  ) STRICT;
  INSERT INTO mail_v27 (id, sender_id, sender_generation, recipient_id, relation, body, message_id, created_at, expired_at)
    SELECT id, sender_id, sender_generation, recipient_id, relation, body, message_id, created_at, expired_at FROM mail;
  DELETE FROM sqlite_sequence WHERE name = 'mail_v27';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'mail_v27', seq FROM sqlite_sequence WHERE name = 'mail';
  DROP TABLE mail;
  ALTER TABLE mail_v27 RENAME TO mail;
  -- Mail sent to another machine is never put in a message here: it is outside the index of mail still to deliver.
  CREATE INDEX mail_undelivered ON mail(recipient_id) WHERE message_id IS NULL AND recipient_id IS NOT NULL;
  CREATE INDEX mail_by_message ON mail(message_id) WHERE message_id IS NOT NULL;
  CREATE INDEX mail_by_recipient ON mail(recipient_id, created_at);
  CREATE INDEX mail_by_sender ON mail(sender_id, created_at);
  CREATE INDEX mail_unexpired ON mail(created_at) WHERE expired_at IS NULL;

  -- What this machine sends to other machines. id is the number in the record's id in transit, so it is never reused.
  CREATE TABLE remote_outbox (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL CHECK (kind IN ('peer', 'unread')),
    to_seat    INTEGER NOT NULL REFERENCES remote_seats(id),
    mail_id    INTEGER NOT NULL REFERENCES mail(id),
    after_id   INTEGER REFERENCES remote_outbox(id),
    state      TEXT NOT NULL CHECK (state IN ('queued', 'accepted', 'refused')),
    reason     TEXT,
    created_at INTEGER NOT NULL,
    noticed_at INTEGER,
    settled_at INTEGER
  ) STRICT;
  CREATE INDEX remote_outbox_queued ON remote_outbox(to_seat) WHERE state = 'queued';
  CREATE INDEX remote_outbox_by_mail ON remote_outbox(mail_id);
  -- Every record ever received from another machine and the answer given. Rows are never deleted.
  CREATE TABLE remote_inbox (
    origin    TEXT NOT NULL,
    origin_id INTEGER NOT NULL,
    hash      TEXT NOT NULL,
    state     TEXT NOT NULL CHECK (state IN ('accepted', 'refused')),
    reason    TEXT,
    mail_id   INTEGER REFERENCES mail(id),
    at        INTEGER NOT NULL,
    PRIMARY KEY (origin, origin_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX remote_inbox_by_mail ON remote_inbox(mail_id) WHERE mail_id IS NOT NULL;
  `,
  `
  -- A source's delivery after it passed the gate. (source, delivery) is the dedup key: the same id arriving again is not
  -- acted on twice.
  CREATE TABLE trigger_deliveries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source      TEXT NOT NULL,
    delivery    TEXT NOT NULL,
    -- Machine-local day at receipt.
    day         TEXT NOT NULL,
    -- JSON: the trimmed event (kind, author, title, cut body, path). The raw delivery body is not kept.
    event       TEXT NOT NULL,
    rule        TEXT NOT NULL,
    state       TEXT NOT NULL CHECK (state IN ('taken', 'asked', 'acted', 'held')),
    reason      TEXT,
    seat_id     TEXT REFERENCES sessions(id),
    opened      INTEGER NOT NULL DEFAULT 0,
    received_at INTEGER NOT NULL,
    settled_at  INTEGER,
    UNIQUE (source, delivery)
  ) STRICT;
  CREATE INDEX trigger_deliveries_by_day ON trigger_deliveries(source, day);
  CREATE INDEX trigger_deliveries_taken ON trigger_deliveries(id) WHERE state = 'taken';
  CREATE INDEX trigger_deliveries_by_time ON trigger_deliveries(received_at);
  -- What the ledger remembers about a source. The declaration and secret live in the user's file, not here.
  CREATE TABLE trigger_sources (
    source      TEXT PRIMARY KEY,
    seat_id     TEXT REFERENCES sessions(id),
    rule        TEXT,
    -- Project tokens the source had used up to its first trigger of this day.
    day         TEXT,
    tokens_base INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  `,
  `
  CREATE INDEX mail_by_remote_sender ON mail(remote_sender) WHERE remote_sender IS NOT NULL;
  CREATE INDEX mail_by_remote_recipient ON mail(remote_recipient) WHERE remote_recipient IS NOT NULL;
  CREATE INDEX remote_outbox_by_seat ON remote_outbox(to_seat, state);
  CREATE INDEX approvals_by_subject ON approvals(kind, subject);
  -- Hash of exactly the signed bytes: the same body arriving under another id is a copy, not a new event.
  ALTER TABLE trigger_deliveries ADD COLUMN digest TEXT;
  -- The day the delivery was handed to a Manager: the source's daily cap counts handovers by this column.
  ALTER TABLE trigger_deliveries ADD COLUMN acted_day TEXT;
  CREATE INDEX trigger_deliveries_by_digest ON trigger_deliveries(source, digest) WHERE digest IS NOT NULL;
  CREATE INDEX trigger_deliveries_held ON trigger_deliveries(settled_at) WHERE state = 'held';
  CREATE INDEX trigger_deliveries_by_seat ON trigger_deliveries(seat_id) WHERE seat_id IS NOT NULL;
  CREATE INDEX trigger_deliveries_acted ON trigger_deliveries(source, acted_day) WHERE state = 'acted';
  -- The project the day's token mark was taken in: if the source moves project mid-day, the mark is taken again.
  ALTER TABLE trigger_sources ADD COLUMN day_project TEXT;
  `,
  `
  -- A host session tropero did not create but attached tools to. Its session row only exists from its first tool call.
  CREATE TABLE attached_sessions (
    host            TEXT NOT NULL,
    host_session_id TEXT NOT NULL,
    -- The placeholder id tropero holds: the session's token points at it. Not a foreign key, since the session row may
    -- not exist yet.
    session_id      TEXT NOT NULL UNIQUE,
    -- Generation of the placeholder id: goes up when the old seat closed or moved to another host session.
    generation      INTEGER NOT NULL,
    provider        TEXT NOT NULL,
    cwd             TEXT NOT NULL,
    attached_at     INTEGER NOT NULL,
    PRIMARY KEY (host, host_session_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX attached_sessions_by_time ON attached_sessions(attached_at);
  `,
  `
  CREATE INDEX approvals_with_text ON approvals(decided_at) WHERE state <> 'open' AND body <> '';
  `,
  // The key that derives hand-opened sessions' tokens leaves the ledger (D126); tokens derived from it go too, and such a session gets a new token at its next open.
  `
  DELETE FROM tokens WHERE session_id IN (SELECT session_id FROM attached_sessions);
  DELETE FROM config WHERE key = 'attach.secret';
  `,
];

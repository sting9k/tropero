/** Mỗi phần tử là một bước nâng cấp; chỉ thêm vào cuối. Phiên bản lưu trong `PRAGMA user_version`. */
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
  // 2: uỷ quyền và giao kết quả (G3).
  `
  ALTER TABLE sessions ADD COLUMN handle TEXT;
  CREATE UNIQUE INDEX sessions_handle ON sessions(handle) WHERE handle IS NOT NULL;

  ALTER TABLE requests ADD COLUMN title TEXT;
  CREATE INDEX requests_open ON requests(target_id) WHERE state = 'accepted';

  ALTER TABLE results ADD COLUMN detail TEXT;
  ALTER TABLE results ADD COLUMN message_id TEXT REFERENCES outbox(id);
  CREATE INDEX results_undelivered ON results(created_at) WHERE message_id IS NULL;

  -- Không có khoá ngoại tới sessions: token được cấp trước khi phiên có bản ghi.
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
  // 3: điều khiển và hỏi–đáp với chủ (G4).
  `
  -- Kết quả đã báo thẳng cho chủ trong lời gọi tool (ví dụ stop_agent): không đi vào tin nào.
  ALTER TABLE results ADD COLUMN inline INTEGER NOT NULL DEFAULT 0;

  -- Tin từ agent gửi lên chủ: câu hỏi (chờ trả lời) và ghi chú (một chiều).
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
  // 4: chạy lâu, tín hiệu hoàn tất, thang leo câu hỏi (2026-12-03).
  `
  -- Chỉ mục cho các truy vấn chạy ở mỗi vòng xử lý, để chi phí không tăng theo số phiên đã đóng.
  CREATE INDEX sessions_open ON sessions(created_at) WHERE closed_at IS NULL;
  CREATE INDEX results_by_session ON results(session_id, result_index);
  CREATE INDEX requests_by_target ON requests(target_id, created_at);
  DROP INDEX results_undelivered;
  CREATE INDEX results_undelivered ON results(result_index) WHERE message_id IS NULL AND inline = 0;
  CREATE INDEX outbox_by_recipient ON outbox(recipient_id, created_at) WHERE state IN ('pending', 'sent');
  CREATE INDEX outbox_prunable ON outbox(created_at) WHERE state IN ('confirmed', 'failed') AND body <> '';
  CREATE INDEX operations_settled ON operations(settled_at) WHERE state <> 'started';
  CREATE INDEX tokens_revoked ON tokens(revoked_at) WHERE revoked_at IS NOT NULL;

  -- Cách một nhiệm vụ kết thúc. 'message': tin cuối của lượt. 'tool': agent gọi report_result kèm ticket.
  ALTER TABLE requests ADD COLUMN report_mode TEXT NOT NULL DEFAULT 'message' CHECK (report_mode IN ('message', 'tool'));
  -- Ticket của lần giao hiện tại; đổi việc thì cấp ticket mới, báo cáo mang ticket cũ bị từ chối.
  ALTER TABLE requests ADD COLUMN ticket TEXT;
  ALTER TABLE requests ADD COLUMN report_status TEXT CHECK (report_status IN ('completed', 'failed'));
  ALTER TABLE requests ADD COLUMN report_body TEXT;
  ALTER TABLE requests ADD COLUMN report_at INTEGER;
  -- Số lần agent đã bị nhắc vì kết thúc lượt mà không báo cáo.
  ALTER TABLE requests ADD COLUMN nudges INTEGER NOT NULL DEFAULT 0;

  -- Dựng lại notices: thêm loại 'escalation' (báo cấp trên của chủ) và 'answered' (người dùng đã trả lời thay chủ),
  -- cùng các cột theo dõi việc nhắc và leo thang của một câu hỏi.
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
  // 5: bằng chứng và tiếp tục (G5).
  `
  -- Thứ đính kèm một lần giao việc: file (đường dẫn tuyệt đối) hoặc kết quả của agent khác (id kết quả).
  CREATE TABLE attachments (
    request_id TEXT NOT NULL REFERENCES requests(id),
    position   INTEGER NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('file', 'result')),
    target     TEXT NOT NULL,
    PRIMARY KEY (request_id, position)
  ) STRICT;
  CREATE INDEX attachments_by_result ON attachments(target) WHERE kind = 'result';

  -- Các kết quả một agent chọn gửi kèm báo cáo của nó.
  CREATE TABLE handoffs (
    request_id TEXT NOT NULL REFERENCES requests(id),
    position   INTEGER NOT NULL,
    result_id  TEXT NOT NULL REFERENCES results(id),
    PRIMARY KEY (request_id, position)
  ) STRICT;
  CREATE INDEX handoffs_by_result ON handoffs(result_id);

  -- Mỗi lần một phiên đã đóng được tiếp tục (resume_agent) thì thế hệ tăng một.
  ALTER TABLE sessions ADD COLUMN generation INTEGER NOT NULL DEFAULT 1;
  -- Kích thước context của agent lúc xong, nếu host cho biết.
  ALTER TABLE results ADD COLUMN context_tokens INTEGER;
  `,
  // 6: một Lead sống lâu có rất nhiều con đã đóng; tìm con còn mở không được quét hết chúng.
  `
  DROP INDEX ownership_by_owner;
  CREATE INDEX ownership_by_owner ON ownership_edges(owner_id, created_at) WHERE closed_at IS NULL;
  `,
  // 7: lời giao có tiêu chí, báo cáo theo tiêu chí, ý định gốc, cảnh báo, ngân sách (G6).
  // Ba bảng được dựng lại vì SQLite không sửa được ràng buộc CHECK tại chỗ; `migrate` tắt khoá ngoại trong lúc chạy.
  `
  -- Lời của người gửi cho phiên gốc của một cây, chép nguyên văn. Không bao giờ sửa.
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
    -- JSON: báo cáo agent đã gửi, chờ lượt kết thúc. Ví dụ {"status":"partial","body":"…","criteria":[…],"gaps":"…"}.
    report      TEXT,
    report_at   INTEGER,
    nudges      INTEGER NOT NULL DEFAULT 0,
    -- JSON: {"acceptance":[…],"constraints":[…],"writes":[…]|null}.
    brief       TEXT,
    intent_id   INTEGER REFERENCES intents(id),
    -- Số lượt đã kết thúc và số token (vào cộng ra, không tính cache đọc) của nhiệm vụ này.
    turns       INTEGER NOT NULL DEFAULT 0,
    tokens      INTEGER NOT NULL DEFAULT 0,
    -- Token đọc từ cache, ghi riêng: không tính vào trần nhưng là phần lớn chi phí thật.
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
    -- 'completed', 'partial', 'not_done': agent tự báo. 'failed', 'canceled': hệ thống ghi.
    status         TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'not_done', 'failed', 'canceled')),
    body           TEXT NOT NULL,
    detail         TEXT,
    message_id     TEXT REFERENCES outbox(id),
    inline         INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    context_tokens INTEGER,
    -- Mã lý do của kết quả do hệ thống ghi, ví dụ 'never_started'.
    reason         TEXT,
    -- JSON: {"criteria":[…],"gaps":"…"} agent đã khai.
    claims         TEXT
  ) STRICT;
  -- Trước bản này, "chủ tự dừng agent" được nhận ra bằng canceled cộng inline.
  INSERT INTO results_v2 (id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens, reason)
    SELECT id, request_id, session_id, result_index, status, body, detail, message_id, inline, created_at, context_tokens,
      CASE WHEN status = 'canceled' AND inline = 1 THEN 'stopped' END FROM results;
  DROP TABLE results;
  ALTER TABLE results_v2 RENAME TO results;
  CREATE INDEX results_by_session ON results(session_id, result_index);
  CREATE INDEX results_undelivered ON results(result_index) WHERE message_id IS NULL AND inline = 0;

  -- Thêm loại 'alert': cảnh báo do tropero viết về một agent. subject là mã, ref là khoá khử trùng.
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

  -- Tổng token (vào cộng ra, và cache đọc) gần nhất mà host báo cho cả phiên; dùng với provider chỉ báo tổng phiên.
  ALTER TABLE sessions ADD COLUMN usage_mark INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN cache_mark INTEGER NOT NULL DEFAULT 0;
  -- Tìm các tin đã gửi cho một phiên theo loại, ví dụ mọi tin updates của một agent tầng giữa.
  CREATE INDEX outbox_by_kind ON outbox(recipient_id, kind, created_at);
  `,
  // 8: mốc của nhiệm vụ hiện tại, và thời gian hoạt động cộng dồn theo từng bước ngắn.
  `
  -- Lúc nhiệm vụ hiện tại bắt đầu: bằng created_at, hoặc lần đổi việc gần nhất. Trần của một nhiệm vụ tính từ đây.
  ALTER TABLE requests ADD COLUMN task_at INTEGER NOT NULL DEFAULT 0;
  UPDATE requests SET task_at = created_at;
  -- Thời gian agent thật sự làm việc: không kể lúc chờ chủ trả lời, lúc máy ngủ hay lúc tropero tắt.
  ALTER TABLE requests ADD COLUMN active_ms INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE requests ADD COLUMN active_at INTEGER;
  `,
  // 9: mức dùng theo phiên và theo cây, chế độ của Lead, việc người làm từ dòng lệnh (G7).
  `
  -- Cây của một phiên là phiên gốc mà nó phục vụ. Chỉ agent thừa kế cây của chủ; mọi vai khác là gốc của cây riêng.
  ALTER TABLE sessions ADD COLUMN tree_id TEXT;
  -- Qua một bảng tạm có khoá chính, và nối theo thứ tự đi xuống cây. Chỉ mục theo chủ đang có chỉ gồm cạnh còn mở,
  -- nên bước này dựng một chỉ mục đủ rồi bỏ: sổ cái hơn trăm nghìn phiên vẫn mở trong vài giây.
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
  -- Lượt và token của cả đời một phiên, kể cả phiên gốc. Bộ đếm trên requests là của một nhiệm vụ và về 0 khi đổi việc.
  ALTER TABLE sessions ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN cache_tokens INTEGER NOT NULL DEFAULT 0;
  UPDATE sessions SET
    turns = (SELECT COALESCE(SUM(turns), 0) FROM requests WHERE target_id = sessions.id),
    tokens = (SELECT COALESCE(SUM(tokens), 0) FROM requests WHERE target_id = sessions.id),
    cache_tokens = (SELECT COALESCE(SUM(cache_tokens), 0) FROM requests WHERE target_id = sessions.id);
  -- Chế độ của phiên gốc: 'flexible' hoặc 'orchestrate'. NULL với agent.
  ALTER TABLE sessions ADD COLUMN mode TEXT;
  -- Lúc người được khuyên mở phiên kế nhiệm cho phiên gốc này vì context của nó đã lớn. Về NULL khi đã đổi phiên.
  ALTER TABLE sessions ADD COLUMN renew_advised_at INTEGER;
  -- Tổng của một cây, cộng trong cùng giao dịch với bộ đếm của phiên: trần của cây được xét ở mọi lượt, không quét lại cây.
  CREATE TABLE trees (
    id            TEXT PRIMARY KEY REFERENCES sessions(id),
    turns         INTEGER NOT NULL DEFAULT 0,
    tokens        INTEGER NOT NULL DEFAULT 0,
    cache_tokens  INTEGER NOT NULL DEFAULT 0,
    -- Token người cho thêm; trần của cây là trần trong cấu hình cộng số này.
    tokens_added  INTEGER NOT NULL DEFAULT 0,
    -- Lúc báo cây gần chạm trần, và lúc cây bị dừng vì chạm trần. Trần được nới quá mức dùng thì mốc tương ứng về NULL.
    warned_at     INTEGER,
    stopped_at    INTEGER,
    -- Bộ đếm hành vi: lần nhắc báo cáo, báo cáo bị từ chối, cảnh báo, lần dừng vì trần, lần gửi lại lời giao.
    nudges        INTEGER NOT NULL DEFAULT 0,
    rejections    INTEGER NOT NULL DEFAULT 0,
    alerts        INTEGER NOT NULL DEFAULT 0,
    budget_stops  INTEGER NOT NULL DEFAULT 0,
    reanchors     INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO trees (id, turns, tokens, cache_tokens)
    SELECT tree_id, SUM(turns), SUM(tokens), SUM(cache_tokens) FROM sessions GROUP BY tree_id;
  -- Dấu băm của cấu hình phiên lúc mở (system prompt, nhóm tool, tool của tropero): để so "định nghĩa cũ và mới" bằng số.
  ALTER TABLE sessions ADD COLUMN definition_hash TEXT;
  -- Thêm loại 'operator': báo cho chủ một việc người đã làm thay nó từ dòng lệnh.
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
  -- Vì sao người được khuyên đổi phiên gốc này (D50, D51). NULL đúng lúc renew_advised_at là NULL.
  ALTER TABLE sessions ADD COLUMN renew_reason TEXT CHECK (renew_reason IN ('large', 'failing', 'gone'));
  UPDATE sessions SET renew_reason = 'large' WHERE renew_advised_at IS NOT NULL;
  `,
  // 11: hộp thư đi có trần (D62).
  `
  -- Thêm lý do 'undeliverable': ghế không nhận được tin sau đủ số lần gửi. CHECK của một cột không sửa được tại chỗ.
  ALTER TABLE sessions ADD COLUMN renew_reason_v2 TEXT CHECK (renew_reason_v2 IN ('large', 'failing', 'gone', 'undeliverable'));
  UPDATE sessions SET renew_reason_v2 = renew_reason;
  ALTER TABLE sessions DROP COLUMN renew_reason;
  ALTER TABLE sessions RENAME COLUMN renew_reason_v2 TO renew_reason;
  -- Tin đã gắn cho một kết quả hay một ghi chú: để nhả chúng khi tin hỏng.
  CREATE INDEX results_by_message ON results(message_id) WHERE message_id IS NOT NULL;
  CREATE INDEX notices_by_message ON notices(message_id) WHERE message_id IS NOT NULL;
  `,
  // 12: ghế điều phối và dự án (D56, D57).
  `
  ALTER TABLE sessions ADD COLUMN project TEXT;
  CREATE INDEX sessions_open_seats ON sessions(created_at) WHERE role != 'agent' AND closed_at IS NULL;
  -- Mỗi dự án nhiều nhất một ghế Manager đang mở; mỗi sổ cái nhiều nhất một ghế Chief đang mở.
  CREATE UNIQUE INDEX one_manager_per_project ON sessions(project) WHERE role = 'manager' AND closed_at IS NULL;
  CREATE UNIQUE INDEX one_chief ON sessions(role) WHERE role = 'chief' AND closed_at IS NULL;
  `,
  // 13: thư giữa các ghế (D59).
  `
  -- Một thư là một mục như kết quả và ghi chú: tin trong outbox mang nó tới ghế nhận. relation: người gửi là gì với người nhận.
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
  // 14: phần thân hết hạn lưu (D64).
  `
  -- Lúc phần thân bị bỏ. Trên requests, mốc này tính cho cả kết quả và các ghi chú của nhiệm vụ: chúng hết hạn cùng nhau.
  ALTER TABLE requests ADD COLUMN expired_at INTEGER;
  ALTER TABLE mail ADD COLUMN expired_at INTEGER;
  ALTER TABLE intents ADD COLUMN expired_at INTEGER;
  -- Ba chỉ mục cho lượt quét hằng giờ: chỉ chứa thứ còn phần thân, nên nhỏ dần theo việc đã hết hạn.
  CREATE INDEX requests_unexpired ON requests(settled_at) WHERE expired_at IS NULL AND state <> 'accepted';
  CREATE INDEX mail_unexpired ON mail(created_at) WHERE expired_at IS NULL;
  CREATE INDEX intents_unexpired ON intents(created_at) WHERE expired_at IS NULL;
  -- Bản ghi lời còn được nhiệm vụ nào chưa hết hạn trỏ tới không.
  CREATE INDEX requests_by_intent ON requests(intent_id) WHERE expired_at IS NULL;
  `,
  // 15: người giữ cũ của một ghế, cho chuỗi truy vết (D65).
  `
  -- Mỗi lần ghế đổi phiên host: phiên vừa thôi giữ ghế, là người giữ thứ mấy, và thôi lúc nào. Người đang giữ nằm ở sessions.
  CREATE TABLE past_holders (
    session_id      TEXT NOT NULL REFERENCES sessions(id),
    generation      INTEGER NOT NULL,
    host_session_id TEXT NOT NULL,
    ended_at        INTEGER NOT NULL,
    PRIMARY KEY (session_id, generation)
  ) STRICT;
  `,
  // 16: danh sách tool một phiên đã lấy (D66), và mốc đếm lại trần gửi (D67).
  `
  -- Tên các tool cổng MCP đã trả cho lần hỏi gần nhất mang token này, dạng mảng JSON. NULL: chưa hỏi lần nào, hoặc chưa được ghi.
  ALTER TABLE tokens ADD COLUMN listed TEXT;
  -- Số lần gửi đã có lúc người nhận sống lại hoặc đổi phiên host: trần và ân hạn tính trên attempts - attempts_base.
  ALTER TABLE outbox ADD COLUMN attempts_base INTEGER NOT NULL DEFAULT 0;
  `,
  // 17: worktree, phân công, lần nộp và cổng, hàng chờ duyệt, báo cáo lên Manager (D69–D76).
  `
  -- Một worktree do tropero tạo (D71): của một phân công, hoặc của một agent làm việc cách ly (D78). Tên và nhánh không bao giờ dùng lại.
  -- target: ref mà việc trên nhánh phải nằm trong đó thì gỡ mới không mất gì; NULL: không có nơi nào như thế.
  -- state: preparing (dòng ghi trước khi chạm Git), ready, removed (thư mục đã gỡ; kept_ref giữ commit chưa tích hợp), kept (người không cho gỡ).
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

  -- Một phân công (D69): việc một Manager giao cho một Lead làm trong worktree riêng. Phân công thuộc về dự án, không thuộc về
  -- phiên Manager đã giao: Manager đổi người hay nghỉ thì nó ở lại. handle: tên của Lead, cấp lúc giao, trước khi phiên của nó mở.
  -- state: preparing (worktree đang được dựng), open, ending (ghế Lead đã đóng, worktree chờ người duyệt việc gỡ), ended, failed (không dựng được).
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

  -- Một lần nộp (D75): đầu nhánh H mà Lead nộp, ứng viên C dựng trên nhánh đích ở T, và nó đang ở đâu trong hàng đợi của dự án.
  -- state: queued, checking (đang dựng ứng viên và chạy cổng), waiting (cổng đạt, chờ quyết), returned (trả về Lead, reason nói vì sao),
  -- integrating (đã có quyết định, ref chưa ghi xong), integrated, withdrawn (Lead nộp bản mới hơn, hoặc phân công kết thúc).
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

  -- Một lần chạy một cổng trên một commit (D74), mỗi lần thử một dòng; dòng của lần thử cuối mang kết luận của cổng.
  -- Chạy cho một lần nộp, hoặc cho nhánh của một agent ứng viên (D79).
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

  -- Một mục chờ người duyệt (D73). kind do mã kiểm, để các G sau thêm loại mà không dựng lại bảng. subject: thứ được quyết,
  -- ví dụ worktree:12 hay submission:7. body: nội dung để người đọc, do tropero dựng từ sự thật. confirm: chữ người phải gõ lại
  -- khi duyệt một việc làm mất dữ liệu. Không tool nào của agent quyết được một mục.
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

  -- Một việc cần Manager quyết về một phân công (D76). Người nhận không lưu: đó là Manager của dự án lúc giao tin,
  -- nên báo cáo nằm chờ khi dự án chưa có Manager. Nội dung được dựng từ sổ cái lúc giao tin; detail giữ dữ kiện riêng của sự kiện.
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
  // 18: số đo trên nhánh của một agent làm việc trong worktree riêng (D78, D90).
  `
  -- Thứ tropero đọc được trên nhánh của agent lúc giao kết quả, dạng JSON. NULL: agent không có worktree riêng, hoặc chưa được đo.
  ALTER TABLE results ADD COLUMN work TEXT;
  `,
  // 19: nhóm ứng viên cho cùng một việc (D79, D91).
  `
  CREATE TABLE contests (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   TEXT NOT NULL REFERENCES sessions(id),
    project    TEXT NOT NULL,
    title      TEXT NOT NULL,
    -- Commit mọi ứng viên mọc ra, và commit mà cổng của nhóm được đọc ở đó.
    base       TEXT NOT NULL,
    gates_at   TEXT NOT NULL,
    -- Số ứng viên chủ đã xin; số đã mở là số dòng contest_entries.
    asked      INTEGER NOT NULL,
    -- open: còn ứng viên đang làm, hoặc đang được xét. judged: kết luận đã ghi. void: chủ đã đóng trước khi có kết luận.
    state      TEXT NOT NULL CHECK (state IN ('open', 'judged', 'void')),
    created_at INTEGER NOT NULL,
    judged_at  INTEGER
  ) STRICT;
  CREATE INDEX contests_open ON contests(id) WHERE state = 'open';

  CREATE TABLE contest_entries (
    request_id TEXT PRIMARY KEY REFERENCES requests(id),
    contest_id INTEGER NOT NULL REFERENCES contests(id),
    -- Nhãn trong bảng giao cho chủ (A, B, C); chỉ bản được liệt kê có nhãn.
    label      TEXT,
    -- NULL: chưa xét.
    outcome    TEXT CHECK (outcome IN ('listed', 'same_as', 'gate_failed', 'no_result', 'no_commit', 'unread')),
    -- JSON: đầu nhánh, tree, diffstat, bản đại diện của một bản trùng.
    detail     TEXT
  ) STRICT;
  CREATE INDEX contest_entries_by_contest ON contest_entries(contest_id);
  `,
  // 20: luồng duyệt chung (D103): thứ sẽ được làm nằm trong mục, mục do một phiên xin thì hết hạn, và lời gọi người thưa dần.
  // Bảng được dựng lại vì SQLite không sửa được ràng buộc CHECK tại chỗ.
  `
  CREATE TABLE approvals_v20 (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT NOT NULL,
    project     TEXT,
    subject     TEXT NOT NULL,
    asked_by    TEXT REFERENCES sessions(id),
    -- Bản ghi lời người mà phiên xin đang mang lúc xin. Bị từ chối rồi thì chỉ xin lại được khi bản ghi đó đã có thêm lời.
    intent_id   INTEGER REFERENCES intents(id),
    body        TEXT NOT NULL,
    confirm     TEXT,
    -- JSON: đúng thứ sẽ được làm khi người duyệt. NULL với loại đọc lại mọi thứ từ sổ cái lúc duyệt.
    payload     TEXT,
    state       TEXT NOT NULL CHECK (state IN ('open', 'approved', 'denied', 'canceled', 'expired')),
    decided_by  TEXT,
    note        TEXT,
    created_at  INTEGER NOT NULL,
    -- Mục do một phiên xin thì hết hạn. NULL: chờ tới khi người quyết.
    expires_at  INTEGER,
    decided_at  INTEGER,
    -- Việc người đã duyệt làm xong lúc nào, và kết cục một dòng. Đã duyệt mà còn NULL: chưa làm xong, lần khởi động sau làm nốt.
    finished_at INTEGER,
    outcome     TEXT
  ) STRICT;
  INSERT INTO approvals_v20 (id, kind, project, subject, asked_by, body, confirm, state, decided_by, note, created_at, decided_at)
    SELECT id, kind, project, subject, asked_by, body, confirm, state, decided_by, note, created_at, decided_at FROM approvals;
  -- Số của một mục không bao giờ được dùng lại, kể cả khi các mục cũ đã bị dọn: bảng mới đếm tiếp từ số lớn nhất bảng cũ từng cấp.
  DELETE FROM sqlite_sequence WHERE name = 'approvals_v20';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'approvals_v20', seq FROM sqlite_sequence WHERE name = 'approvals';

  -- Mỗi thứ đang chờ người (một mục của "tropero inbox") đã được gọi mấy lần, lần cuối lúc nào. Mục rời hàng chờ thì dòng bị xoá.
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
  // 21: câu hỏi một ghế giám sát gửi người (D104).
  `
  -- Một dòng là một câu hỏi đang mở. Đóng thì dòng bị xoá: câu trả lời là lời của người, nằm trong bản ghi lời của ghế.
  CREATE TABLE asks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    question   TEXT NOT NULL,
    -- Số lời của người mà bản ghi lời của ghế đã đếm lúc hỏi: một lời người nói thẳng với ghế sau đó đóng câu hỏi.
    heard      INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX asks_session ON asks(session_id);
  `,
  // 22: trần token theo ngày của cả môi trường (D107).
  `
  -- Token vào cộng ra của mọi phiên trong một ngày theo giờ máy ('YYYY-MM-DD'), cộng trong cùng giao dịch với usage của phiên.
  CREATE TABLE usage_days (
    day       TEXT PRIMARY KEY,
    tokens    INTEGER NOT NULL DEFAULT 0,
    -- Người cho thêm vào trần của riêng ngày này.
    added     INTEGER NOT NULL DEFAULT 0,
    warned_at INTEGER,
    -- Lúc cửa nhận việc đóng vì chạm trần. NULL: đang mở.
    closed_at INTEGER
  ) STRICT;
  -- Ghế gốc đã bị từ chối việc mới vì trần ngày: được báo một lần khi cửa mở lại, rồi dòng bị xoá.
  CREATE TABLE budget_refusals (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    day        TEXT NOT NULL
  ) STRICT;
  `,
  // 23: workspace của host mà mỗi ghế đang ở (D99).
  `
  -- Một dòng cho mỗi ghế mà tropero đã hỏi được workspace. workspace_id NULL: host không có workspace nào cho nó.
  CREATE TABLE seat_workspaces (
    session_id   TEXT PRIMARY KEY REFERENCES sessions(id),
    workspace_id TEXT,
    -- 1: tropero còn nợ workspace này một lần đặt tên (ghế vừa mở, vừa sang workspace khác, hoặc vừa đóng).
    owes         INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX seat_workspaces_owed ON seat_workspaces(session_id) WHERE owes = 1;
  `,
  // 24: ghế do Chief mở (D100).
  `
  -- Một dòng cho mỗi ghế mà một Chief đã mở: ai mở, và phần việc của ghế đó, nguyên văn như Chief viết lúc mở.
  -- Lời của người đi cùng nằm ở bảng intents; dòng này giữ phần còn lại của lời mở, để phiên host sau của ghế vẫn có nó.
  CREATE TABLE seat_origins (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    opened_by  TEXT NOT NULL REFERENCES sessions(id),
    part       TEXT NOT NULL
  ) STRICT;
  `,
  // 25: việc người đã duyệt được làm tới đâu (D103).
  `
  -- JSON do loại mục tự ghi trong lúc làm việc đã được duyệt, để lần khởi động sau biết phần nào đã xong và dọn phần dở.
  ALTER TABLE approvals ADD COLUMN progress TEXT;
  `,
  // 26: ghế bị dừng theo lệnh người (D102).
  `
  -- Lúc người dừng ghế này; NULL: ghế chạy bình thường. Chỉ lệnh cho chạy lại của người gỡ được.
  ALTER TABLE sessions ADD COLUMN halted_at INTEGER;
  CREATE INDEX sessions_halted ON sessions(halted_at) WHERE halted_at IS NOT NULL AND closed_at IS NULL;
  `,
  // 27: thư liên máy (D111–D113). Bảng mail được dựng lại vì SQLite không gỡ được NOT NULL tại chỗ.
  `
  -- Một tropero khác, sau một host khác. routed 1: máy này gọi sang được host đó; 0: nó tự tới hộp thư của máy này.
  CREATE TABLE remote_hosts (
    server   TEXT PRIMARY KEY,
    ledger   TEXT,
    label    TEXT NOT NULL,
    routed   INTEGER NOT NULL,
    mailbox  TEXT,
    beat     INTEGER,
    -- Lúc nhịp đếm của nó đổi lần cuối, theo đồng hồ của máy này.
    heard_at INTEGER
  ) STRICT;
  -- Ghế ở máy khác từng thấy trong một danh bạ. Dòng còn thư trỏ tới thì không bị xoá.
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

  -- Người gửi hoặc người nhận của một thư có thể là một ghế ở máy khác; ít nhất một đầu là ghế của sổ cái này.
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
    -- Giờ gửi theo đồng hồ của máy gửi, với thư từ máy khác. Chỉ để in ra: không so với đồng hồ của máy này.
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
  -- Thư gửi đi máy khác không bao giờ được xếp vào tin nào ở đây: nó không thuộc chỉ mục của thư còn phải giao.
  CREATE INDEX mail_undelivered ON mail(recipient_id) WHERE message_id IS NULL AND recipient_id IS NOT NULL;
  CREATE INDEX mail_by_message ON mail(message_id) WHERE message_id IS NOT NULL;
  CREATE INDEX mail_by_recipient ON mail(recipient_id, created_at);
  CREATE INDEX mail_by_sender ON mail(sender_id, created_at);
  CREATE INDEX mail_unexpired ON mail(created_at) WHERE expired_at IS NULL;

  -- Thứ máy này gửi sang máy khác. id là số trong id của bản ghi trên đường, nên không bao giờ được dùng lại.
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
  -- Mọi bản ghi từng nhận từ máy khác và câu trả lời đã cho. Dòng không bao giờ bị xoá.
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
  // 28: trigger từ ngoài (D114, D115).
  `
  -- Một lần giao của một nguồn sau khi qua cổng. (source, delivery) là khoá khử trùng: cùng id tới lại không được làm lần hai.
  CREATE TABLE trigger_deliveries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source      TEXT NOT NULL,
    delivery    TEXT NOT NULL,
    -- Ngày theo giờ máy lúc nhận: trần mỗi ngày của nguồn đếm theo cột này.
    day         TEXT NOT NULL,
    -- JSON: sự kiện đã rút gọn (loại, tác giả, tiêu đề, thân đã cắt, đường dẫn). Thân thô của lần giao không được giữ.
    event       TEXT NOT NULL,
    -- Dấu của khai báo nguồn lúc nhận.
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
  -- Điều sổ cái nhớ về một nguồn. Khai báo và bí mật của nguồn nằm trong file của người, không ở đây.
  CREATE TABLE trigger_sources (
    source      TEXT PRIMARY KEY,
    -- Ghế đã nghe lời dặn của nguồn, và dấu của bản lời dặn nó đã nghe.
    seat_id     TEXT REFERENCES sessions(id),
    rule        TEXT,
    -- Token dự án của nguồn đã dùng tính tới lần kích hoạt đầu của ngày này.
    day         TEXT,
    tokens_base INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  `,
  // 29: sau lượt review của G11 (D117–D119): dọn ghế ở máy khác không còn ai trỏ tới, khử trùng lần giao theo thân, trần theo ngày chuyển.
  `
  CREATE INDEX mail_by_remote_sender ON mail(remote_sender) WHERE remote_sender IS NOT NULL;
  CREATE INDEX mail_by_remote_recipient ON mail(remote_recipient) WHERE remote_recipient IS NOT NULL;
  CREATE INDEX remote_outbox_by_seat ON remote_outbox(to_seat, state);
  CREATE INDEX approvals_by_subject ON approvals(kind, subject);
  -- Băm của đúng các byte đã ký: cùng thân tới dưới một id khác là một bản chép lại, không phải một sự kiện mới.
  ALTER TABLE trigger_deliveries ADD COLUMN digest TEXT;
  -- Ngày lần giao được chuyển cho một Manager: trần mỗi ngày đếm lần chuyển theo cột này.
  ALTER TABLE trigger_deliveries ADD COLUMN acted_day TEXT;
  CREATE INDEX trigger_deliveries_by_digest ON trigger_deliveries(source, digest) WHERE digest IS NOT NULL;
  CREATE INDEX trigger_deliveries_held ON trigger_deliveries(settled_at) WHERE state = 'held';
  CREATE INDEX trigger_deliveries_by_seat ON trigger_deliveries(seat_id) WHERE seat_id IS NOT NULL;
  CREATE INDEX trigger_deliveries_acted ON trigger_deliveries(source, acted_day) WHERE state = 'acted';
  -- Dự án mà mốc token của ngày được chụp: nguồn đổi dự án giữa ngày thì mốc được chụp lại.
  ALTER TABLE trigger_sources ADD COLUMN day_project TEXT;
  `,
  // 30: phiên người tự mở trên host được gắn tool (D121, D122).
  `
  -- Một phiên host mà tropero không tạo nhưng đã gắn tool cho. Dòng phiên của nó chỉ có từ lời gọi tool đầu tiên.
  CREATE TABLE attached_sessions (
    host            TEXT NOT NULL,
    host_session_id TEXT NOT NULL,
    -- Id tropero giữ chỗ: token của phiên trỏ vào id này. Không là khoá ngoại, vì dòng phiên có thể chưa có.
    session_id      TEXT NOT NULL UNIQUE,
    -- Đời của id giữ chỗ: tăng khi ghế cũ đã đóng hoặc đã sang phiên host khác.
    generation      INTEGER NOT NULL,
    provider        TEXT NOT NULL,
    cwd             TEXT NOT NULL,
    attached_at     INTEGER NOT NULL,
    PRIMARY KEY (host, host_session_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX attached_sessions_by_time ON attached_sessions(attached_at);
  `,
  // 31: lời xin của mục duyệt đã có kết cục cũng hết hạn lưu (D64).
  `
  CREATE INDEX approvals_with_text ON approvals(decided_at) WHERE state <> 'open' AND body <> '';
  `,
  // 32: khoá suy ra token của phiên mở tay rời sổ cái (D126). Token suy từ khoá cũ đi theo; phiên nhận token mới ở lần mở kế tiếp.
  `
  DELETE FROM tokens WHERE session_id IN (SELECT session_id FROM attached_sessions);
  DELETE FROM config WHERE key = 'attach.secret';
  `,
];

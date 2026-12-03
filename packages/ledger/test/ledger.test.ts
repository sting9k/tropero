import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { asHostSessionId, asMessageId, asSessionId, type Clock } from "@tropero/core";
import { Ledger, MIGRATIONS, type NewSession } from "@tropero/ledger";

const lead = (n: number): NewSession => ({
  host: "fake",
  hostSessionId: asHostSessionId(`h${n}`),
  provider: "fake/model",
  role: "lead",
  cwd: "/tmp",
});

function tempDb(): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tropero-ledger-"));
  return { file: path.join(dir, "ledger.sqlite"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("ledger", () => {
  it("migrates the schema once and keeps data across reopen", () => {
    const { file, cleanup } = tempDb();
    try {
      const first = Ledger.open(file);
      assert.equal(first.schemaVersion(), MIGRATIONS.length);
      const session = first.insertSession(lead(1));
      first.close();
      const second = Ledger.open(file);
      assert.equal(second.schemaVersion(), MIGRATIONS.length);
      assert.equal(second.getSession(session.id)?.hostSessionId, "h1");
      assert.deepEqual(second.check(), []);
      second.close();
    } finally {
      cleanup();
    }
  });

  it("stays usable after a commit fails", () => {
    const ledger = Ledger.open(":memory:");
    // Giả lập đĩa đầy đúng lúc COMMIT; không có cách nào gây ra lỗi này qua giao diện công khai.
    const db = (ledger as unknown as { db: { exec(sql: string): void } }).db;
    const exec = db.exec.bind(db);
    let failNext = true;
    db.exec = (sql) => {
      if (sql === "COMMIT" && failNext) {
        failNext = false;
        throw new Error("database or disk is full");
      }
      exec(sql);
    };
    assert.throws(() => ledger.transaction(() => ledger.setConfig("a", "1")), /disk is full/);
    assert.equal(ledger.getConfig("a"), null, "the failed transaction left nothing behind");
    ledger.transaction(() => ledger.setConfig("b", "2"));
    assert.equal(ledger.getConfig("b"), "2");
    ledger.close();
  });

  it("rolls back the whole transaction on error, including nested ones", () => {
    const ledger = Ledger.open(":memory:");
    assert.throws(() =>
      ledger.transaction(() => {
        ledger.insertSession(lead(1));
        throw new Error("failed midway");
      }),
    );
    assert.equal(ledger.listOpenSessions().length, 0);

    ledger.transaction(() => {
      ledger.insertSession(lead(2));
      assert.throws(() =>
        ledger.transaction(() => {
          ledger.insertSession(lead(3));
          throw new Error("only the inner part fails");
        }),
      );
    });
    assert.deepEqual(ledger.listOpenSessions().map((s) => s.hostSessionId), ["h2"]);
    ledger.close();
  });

  it("rejects an async callback inside a transaction", () => {
    const ledger = Ledger.open(":memory:");
    assert.throws(() => ledger.transaction(() => Promise.resolve(1)), /synchronous/);
    assert.equal(ledger.listOpenSessions().length, 0);
    ledger.close();
  });

  it("allows one owner per child and enforces foreign keys", () => {
    const ledger = Ledger.open(":memory:");
    const owner = ledger.insertSession(lead(1));
    const other = ledger.insertSession(lead(2));
    const child = ledger.insertSession({ ...lead(3), role: "agent" });
    ledger.addOwnership(owner.id, child.id);
    assert.equal(ledger.ownerOf(child.id), owner.id);
    assert.deepEqual(ledger.childrenOf(owner.id), [child.id]);
    assert.throws(() => ledger.addOwnership(other.id, child.id), /UNIQUE|PRIMARY/i);
    assert.throws(() => ledger.addOwnership(owner.id, owner.id), /CHECK/i);
    assert.throws(
      () => ledger.enqueueMessage({ recipientId: "ses_missing" as never, kind: "task", body: "x", behavior: "queue" }),
      /FOREIGN KEY/i,
    );
    ledger.closeOwnership(child.id);
    assert.equal(ledger.ownerOf(child.id), null);
    ledger.close();
  });

  it("outbox: a message is rewritten only while no attempt was made to send it", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    const message = ledger.enqueueMessage({ recipientId: session.id, kind: "halt_notice", body: "first", behavior: "queue" });
    assert.deepEqual([ledger.rewriteMessage(message.id, "second"), ledger.getMessage(message.id)?.body], [true, "second"]);
    // Một lần thử đã có: bản đó có thể đã tới người nhận, nên không được đổi nữa.
    ledger.recordAttempt(message.id, { error: "host_unavailable" });
    assert.deepEqual([ledger.rewriteMessage(message.id, "third"), ledger.getMessage(message.id)?.body], [false, "second"]);
    ledger.close();
  });

  it("outbox: send, retry, confirm once", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    const message = ledger.enqueueMessage({ recipientId: session.id, kind: "result", body: "done", behavior: "queue" });
    assert.equal(message.state, "pending");

    ledger.recordAttempt(message.id, { error: "host_unavailable" });
    assert.equal(ledger.getMessage(message.id)?.state, "pending", "a failed attempt must not change the state");
    assert.equal(ledger.getMessage(message.id)?.attempts, 1);

    ledger.recordAttempt(message.id);
    assert.equal(ledger.getMessage(message.id)?.state, "sent");
    assert.deepEqual(ledger.unconfirmedMessages().map((m) => m.id), [message.id]);

    ledger.confirmDelivery(message.id, "transcript");
    ledger.confirmDelivery(message.id, "transcript again");
    assert.equal(ledger.getMessage(message.id)?.state, "confirmed");
    assert.deepEqual(ledger.unconfirmedMessages(), []);

    ledger.recordAttempt(message.id);
    assert.equal(ledger.getMessage(message.id)?.attempts, 2, "a confirmed message must not record further attempts");
    assert.deepEqual(ledger.check(), []);
    ledger.close();
  });

  it("observation: seeing running marks a turn in progress", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    assert.equal(session.turnState, "idle");
    ledger.recordObservation(session.id, "running");
    assert.equal(ledger.getSession(session.id)?.turnState, "running");
    ledger.recordObservation(session.id, "closed");
    assert.equal(ledger.getSession(session.id)?.turnState, "running", "only a turn-ended event or reconciliation ends a turn");
    assert.equal(ledger.getSession(session.id)?.observedStatus, "closed");
    ledger.setTurnState(session.id, "idle");
    assert.equal(ledger.getSession(session.id)?.turnState, "idle");
    ledger.close();
  });

  it("an attention flag survives new observations and must be cleared explicitly", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    ledger.flagAttention(session.id, "turn_lost", "host restarted");
    ledger.flagAttention(session.id, "turn_failed", "a newer problem");
    ledger.recordObservation(session.id, "running");
    const flagged = ledger.getSession(session.id);
    assert.equal(flagged?.attention, "turn_lost", "the older flag is kept");
    assert.equal(flagged?.attentionNote, "host restarted");
    assert.deepEqual(ledger.sessionsNeedingAttention().map((s) => s.id), [session.id]);
    ledger.clearAttention(session.id);
    assert.equal(ledger.getSession(session.id)?.attention, null);
    assert.deepEqual(ledger.sessionsNeedingAttention(), []);
    ledger.close();
  });

  it("lease: exclusive, renewable by its holder, released on expiry", () => {
    let now = 1_000;
    const clock: Clock = { now: () => now };
    const ledger = Ledger.open(":memory:", { clock });
    assert.equal(ledger.acquireLease("manager:/repo", "a", 100), true);
    assert.equal(ledger.acquireLease("manager:/repo", "b", 100), false);
    now += 50;
    assert.equal(ledger.acquireLease("manager:/repo", "a", 100), true, "the holder can renew");
    now += 80;
    assert.equal(ledger.leaseHolder("manager:/repo"), "a");
    now += 30;
    assert.equal(ledger.leaseHolder("manager:/repo"), null);
    assert.equal(ledger.acquireLease("manager:/repo", "b", 100), true);
    assert.equal(ledger.releaseLease("manager:/repo", "a"), false);
    assert.equal(ledger.releaseLease("manager:/repo", "b"), true);
    ledger.close();
  });

  it("config and multi-step operations", () => {
    const ledger = Ledger.open(":memory:");
    assert.equal(ledger.getConfig("maxAgentDepth"), null);
    ledger.setConfig("maxAgentDepth", "2");
    ledger.setConfig("maxAgentDepth", "3");
    assert.equal(ledger.getConfig("maxAgentDepth"), "3");

    const op = ledger.beginOperation("create_session", { marker: "abc" });
    assert.deepEqual(ledger.openOperations().map((o) => o.id), [op.id]);
    assert.deepEqual(ledger.openOperations()[0]?.payload, { marker: "abc" });
    ledger.settleOperation(op.id, "committed", "ses_1");
    assert.deepEqual(ledger.openOperations(), []);
    ledger.close();
  });

  it("upgrades a ledger created by an older build without losing data", () => {
    const db = tempDb();
    try {
      // Dựng sổ cái ở đúng phiên bản 1 bằng tay, như bản dựng trước G3 để lại.
      const old = new DatabaseSync(db.file);
      old.exec(MIGRATIONS[0] as string);
      old.exec("PRAGMA user_version = 1");
      old.exec("INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at) VALUES ('ses_old', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1)");
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const session = ledger.getSession(asSessionId("ses_old"));
      assert.equal(session?.handle, null);
      assert.equal(ledger.nextSequence("handle:scout"), 1);
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      db.cleanup();
    }
  });

  it("upgrades a ledger with work in flight: open tasks keep the final-message rule and open questions stay open", () => {
    const db = tempDb();
    try {
      // Sổ cái ở phiên bản 3 (bản dựng G4), có một nhiệm vụ đang chạy và một câu hỏi đang chờ trả lời.
      const old = new DatabaseSync(db.file);
      for (const migration of MIGRATIONS.slice(0, 3)) old.exec(migration);
      old.exec("PRAGMA user_version = 3");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle) VALUES
          ('ses_lead', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1, 'lead-1'),
          ('ses_scout', 'fake', 'h2', 'fake/model', 'agent', '/tmp', 2, 'scout-1');
        INSERT INTO requests (id, kind, owner_id, target_id, body, state, created_at, title) VALUES ('req_1', 'task', 'ses_lead', 'ses_scout', 'Look around', 'accepted', 3, 'Look');
        INSERT INTO notices (id, kind, session_id, owner_id, request_id, body, state, created_at) VALUES ('ntc_1', 'question', 'ses_scout', 'ses_lead', 'req_1', 'Which one?', 'open', 4);
      `);
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const [request] = ledger.openRequests(asSessionId("ses_scout"));
      // Agent của bản cũ không được dặn gọi `report_result`: không được nhắc hay đánh trượt nó vì điều đó.
      assert.deepEqual([request?.reportMode, request?.ticket, request?.report, request?.nudges], ["message", null, null, 0]);
      const question = ledger.openQuestion(asSessionId("ses_scout"));
      assert.deepEqual([question?.body, question?.reminders, question?.escalations, question?.humanAt], ["Which one?", 0, 0, null]);
      assert.equal(ledger.getSession(asSessionId("ses_scout"))?.generation, 1);
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      db.cleanup();
    }
  });

  it("upgrades a ledger from before acceptance criteria: a report already filed, a stop by the owner and a failure keep their meaning", () => {
    const db = tempDb();
    try {
      // Sổ cái ở phiên bản 6 (bản dựng G5): một agent đã gọi report_result với "failed" và chưa hết lượt, một agent bị chủ dừng, một agent hỏng.
      const old = new DatabaseSync(db.file);
      for (const migration of MIGRATIONS.slice(0, 6)) old.exec(migration);
      old.exec("PRAGMA user_version = 6");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle) VALUES
          ('ses_lead', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1, 'lead-1'),
          ('ses_a', 'fake', 'h2', 'fake/model', 'agent', '/tmp', 2, 'scout-1'),
          ('ses_b', 'fake', 'h3', 'fake/model', 'agent', '/tmp', 2, 'scout-2'),
          ('ses_c', 'fake', 'h4', 'fake/model', 'agent', '/tmp', 2, 'scout-3');
        INSERT INTO requests (id, kind, owner_id, target_id, body, state, created_at, title, report_mode, ticket, report_status, report_body, report_at, nudges) VALUES
          ('req_a', 'task', 'ses_lead', 'ses_a', 'Look around', 'accepted', 3, 'Look', 'tool', 'tk-aaaaaa', 'failed', 'The premise is wrong.', 5, 1),
          ('req_b', 'task', 'ses_lead', 'ses_b', 'Look more', 'settled', 3, 'More', 'tool', 'tk-bbbbbb', NULL, NULL, NULL, 0),
          ('req_c', 'task', 'ses_lead', 'ses_c', 'Look again', 'settled', 3, 'Again', 'tool', 'tk-cccccc', NULL, NULL, NULL, 0);
        INSERT INTO results (id, request_id, session_id, result_index, status, body, detail, inline, created_at) VALUES
          ('res_b', 'req_b', 'ses_b', 1, 'canceled', '', 'Stopped by lead-1.', 1, 6),
          ('res_c', 'req_c', 'ses_c', 2, 'failed', 'half an answer', 'agent process exited', 0, 7);
      `);
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const open = ledger.openRequestOf(asSessionId("ses_a"));
      // "failed" là lời của agent ở bản cũ; từ bản này trạng thái đó chỉ hệ thống ghi, còn agent nói "not_done".
      assert.deepEqual(open?.report, { status: "not_done", body: "The premise is wrong.", criteria: [], gaps: "", at: 5 });
      assert.deepEqual([open?.ticket, open?.nudges, open?.brief, open?.intentId, open?.turns, open?.tokens], ["tk-aaaaaa", 1, null, null, 0, 0]);
      // Nhiệm vụ đang chạy lúc nâng cấp: mốc của nó là lúc nó được giao, và thời gian làm việc bắt đầu đếm từ 0.
      assert.deepEqual([open?.taskAt, open?.activeMs], [3, 0]);
      assert.deepEqual(
        [asSessionId("ses_b"), asSessionId("ses_c")].map((id) => ledger.resultsOf(id).map((result) => [result.status, result.reason, result.body, result.claims])),
        [[["canceled", "stopped", "", null]], [["failed", null, "half an answer", null]]],
      );
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      db.cleanup();
    }
  });

  it("upgrades a ledger from before per-tree accounting: each agent lands in its lead's tree with what its tasks used, and alerts keep every field", () => {
    const db = tempDb();
    try {
      // Sổ cái ở phiên bản 8 (bản dựng G6): một cây ba tầng đã dùng token, và một Lead khác chưa dùng gì.
      const old = new DatabaseSync(db.file);
      for (const migration of MIGRATIONS.slice(0, 8)) old.exec(migration);
      old.exec("PRAGMA user_version = 8");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle) VALUES
          ('ses_lead', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1, 'lead-1'),
          ('ses_relay', 'fake', 'h2', 'fake/model', 'agent', '/tmp', 2, 'relay-1'),
          ('ses_worker', 'fake', 'h3', 'fake/model', 'agent', '/tmp', 3, 'worker-1'),
          ('ses_other', 'fake', 'h4', 'fake/model', 'lead', '/tmp', 4, 'lead-2');
        INSERT INTO ownership_edges (child_id, owner_id, created_at) VALUES ('ses_relay', 'ses_lead', 2), ('ses_worker', 'ses_relay', 3);
        INSERT INTO requests (id, kind, owner_id, target_id, body, state, created_at, title, turns, tokens, cache_tokens) VALUES
          ('req_r', 'task', 'ses_lead', 'ses_relay', 'Relay', 'accepted', 5, 'Relay', 3, 100, 10),
          ('req_w1', 'task', 'ses_relay', 'ses_worker', 'First', 'settled', 6, 'First', 1, 7, 0),
          ('req_w2', 'task', 'ses_relay', 'ses_worker', 'Second', 'accepted', 7, 'Second', 2, 50, 5);
        INSERT INTO notices (id, kind, session_id, owner_id, request_id, body, state, created_at, subject, ref) VALUES
          ('ntc_1', 'alert', 'ses_worker', 'ses_relay', 'req_w2', 'worker-1 has made no progress.', 'posted', 8, 'stalled', 'health:ses_worker');
      `);
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const session = (id: string) => ledger.getSession(asSessionId(id));
      assert.deepEqual(["ses_lead", "ses_relay", "ses_worker", "ses_other"].map((id) => session(id)?.treeId), ["ses_lead", "ses_lead", "ses_lead", "ses_other"]);
      assert.deepEqual([session("ses_worker")?.turns, session("ses_worker")?.tokens, session("ses_worker")?.cacheTokens], [3, 57, 5]);
      const tree = ledger.getTree(asSessionId("ses_lead"));
      assert.deepEqual([tree.turns, tree.tokens, tree.cacheTokens, tree.tokensAdded, tree.stoppedAt], [6, 157, 15, 0, null]);
      assert.equal(ledger.getTree(asSessionId("ses_other")).tokens, 0);
      const alert = ledger.getNotice("ntc_1");
      assert.deepEqual([alert?.kind, alert?.subject, alert?.ref, alert?.state, alert?.body], ["alert", "stalled", "health:ses_worker", "posted", "worker-1 has made no progress."]);
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      db.cleanup();
    }
  });

  it("upgrades a ledger from before supervising seats: a Lead advised to renew keeps the advice, its message at the delivery cap keeps its count until the Lead is renewed, and what its session listed is unknown", () => {
    const db = tempDb();
    try {
      // Sổ cái ở phiên bản 10 (bản dựng G7): một Lead được khuyên đổi phiên, còn một tin đã gửi năm lần chưa có biên nhận.
      const old = new DatabaseSync(db.file);
      for (const migration of MIGRATIONS.slice(0, 10)) old.exec(migration);
      old.exec("PRAGMA user_version = 10");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle, tree_id, renew_advised_at, renew_reason) VALUES
          ('ses_lead', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1, 'lead-1', 'ses_lead', 9, 'large');
        INSERT INTO tokens (hash, session_id, created_at) VALUES ('hash-of-the-token', 'ses_lead', 1);
        INSERT INTO outbox (id, recipient_id, kind, body, behavior, state, attempts, created_at, last_attempt_at) VALUES
          ('msg_1', 'ses_lead', 'update', 'A result.', 'queue', 'sent', 5, 5, 8);
      `);
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const lead = asSessionId("ses_lead");
      const session = ledger.getSession(lead);
      assert.deepEqual([session?.renewAdvisedAt, session?.renewReason, session?.project], [9, "large", null]);
      const message = () => ledger.getMessage(asMessageId("msg_1"));
      assert.deepEqual([message()?.state, message()?.attempts, message()?.attemptsBase], ["sent", 5, 0]);
      assert.equal(ledger.listedBy(lead), null);
      assert.deepEqual(ledger.check(), []);

      // Phiên thay nó chưa nhận lần gửi nào: tin trở lại hàng chờ và trần đếm lại từ đây, còn số lần đã gửi vẫn nguyên.
      assert.equal(ledger.renewSession(lead, { from: asHostSessionId("h1"), to: asHostSessionId("h2"), mode: null, definitionHash: null, keepTokenHash: null }), true);
      assert.deepEqual([message()?.state, message()?.attempts, message()?.attemptsBase, message()?.lastAttemptAt], ["pending", 5, 5, null]);
      assert.deepEqual(ledger.check(), []);
      ledger.close();
    } finally {
      db.cleanup();
    }
  });

  it("upgrades a ledger from before mail between machines: every message keeps its ends, a message not yet read is still to be delivered, the next message gets a number never used before, and the ledger has one identity from then on", () => {
    const db = tempDb();
    try {
      // Sổ cái ở phiên bản 26 (bản dựng G10): một thư đã đọc, một thư chưa giao, và thư số 9 đã bị xoá sau khi được đánh số.
      const old = new DatabaseSync(db.file);
      for (const migration of MIGRATIONS.slice(0, 26)) old.exec(migration);
      old.exec("PRAGMA user_version = 26");
      old.exec(`
        INSERT INTO sessions (id, host, host_session_id, provider, role, cwd, created_at, handle, tree_id) VALUES
          ('ses_one', 'fake', 'h1', 'fake/model', 'lead', '/tmp', 1, 'lead-1', 'ses_one'),
          ('ses_two', 'fake', 'h2', 'fake/model', 'lead', '/tmp', 1, 'lead-2', 'ses_two');
        INSERT INTO outbox (id, recipient_id, kind, body, behavior, state, attempts, created_at) VALUES ('msg_1', 'ses_two', 'update', 'One message.', 'queue', 'confirmed', 1, 5);
        INSERT INTO receipts (message_id, recipient_id, confirmed_at, evidence) VALUES ('msg_1', 'ses_two', 6, 'transcript');
        INSERT INTO mail (id, sender_id, sender_generation, recipient_id, relation, body, message_id, created_at) VALUES
          (1, 'ses_one', 1, 'ses_two', 'peer', 'Read already.', 'msg_1', 5),
          (2, 'ses_two', 1, 'ses_one', 'peer', 'Not delivered yet.', NULL, 7),
          (9, 'ses_two', 1, 'ses_one', 'peer', 'Removed.', NULL, 8);
        DELETE FROM mail WHERE id = 9;
      `);
      old.close();

      const ledger = Ledger.open(db.file);
      assert.equal(ledger.schemaVersion(), MIGRATIONS.length);
      const [one, two] = [asSessionId("ses_one"), asSessionId("ses_two")];
      assert.deepEqual(
        ledger.recentMailOf(one, 10).map(({ id, senderId, recipientId, remoteSender, remoteRecipient, sentAt, body, messageId }) => ({ id, senderId, recipientId, remoteSender, remoteRecipient, sentAt, body, messageId })),
        [
          { id: 1, senderId: one, recipientId: two, remoteSender: null, remoteRecipient: null, sentAt: null, body: "Read already.", messageId: "msg_1" },
          { id: 2, senderId: two, recipientId: one, remoteSender: null, remoteRecipient: null, sentAt: null, body: "Not delivered yet.", messageId: null },
        ],
      );
      assert.deepEqual(ledger.ownersWithUndeliveredMail(), [one]);
      assert.deepEqual(ledger.unreceivedMail(one).map((mail) => mail.id), [2]);
      assert.equal(ledger.insertMail({ senderId: one, senderGeneration: 1, recipientId: two, relation: "peer", body: "After the upgrade." }).id, 10);
      assert.deepEqual(ledger.check(), []);
      const identity = ledger.identity();
      assert.match(identity, /^[0-9a-f]{16}$/);
      ledger.close();

      const again = Ledger.open(db.file);
      assert.equal(again.identity(), identity);
      again.close();
    } finally {
      db.cleanup();
    }
  });

  it("usage is counted per task, per session and per tree, and a lead's own turns count toward its tree", () => {
    const ledger = Ledger.open(":memory:");
    const agent = (n: number): NewSession => ({ ...lead(n), role: "agent" });
    const manager = ledger.insertSession({ ...lead(1), role: "manager" });
    const root = ledger.insertSession(lead(2));
    const relay = ledger.insertSession(agent(3));
    const worker = ledger.insertSession(agent(4));
    ledger.addOwnership(manager.id, root.id);
    ledger.addOwnership(root.id, relay.id);
    ledger.addOwnership(relay.id, worker.id);
    // Một Lead do Manager quản vẫn là gốc của cây riêng: trần và thống kê tính theo từng Lead.
    assert.deepEqual([root, relay, worker].map((session) => ledger.getSession(session.id)?.treeId), [root.id, root.id, root.id]);
    assert.equal(ledger.getSession(manager.id)?.treeId, manager.id);

    const task = (ownerId: typeof root.id, targetId: typeof root.id) => ledger.insertRequest({ kind: "task", ownerId, targetId, body: "Work" });
    const relayed = task(root.id, relay.id);
    const first = task(relay.id, worker.id);
    ledger.addUsage(root.id, null, { turns: 1, tokens: 10, cacheTokens: 4 });
    ledger.addUsage(relay.id, relayed.id, { turns: 2, tokens: 100 });
    ledger.addUsage(worker.id, first.id, { turns: 1, tokens: 30, cacheTokens: 1 });
    const second = task(relay.id, worker.id);
    ledger.addUsage(worker.id, second.id, { tokens: 5 });
    ledger.addUsage(manager.id, null, { turns: 1, tokens: 1_000 });

    const used = (row: { turns: number; tokens: number; cacheTokens: number } | null | undefined) => [row?.turns, row?.tokens, row?.cacheTokens];
    assert.deepEqual([first, second].map((request) => used(ledger.getRequest(request.id))), [[1, 30, 1], [0, 5, 0]], "a new task starts from zero");
    assert.deepEqual(used(ledger.getSession(worker.id)), [1, 35, 1], "the session keeps the total of all its tasks");
    assert.deepEqual(used(ledger.getSession(root.id)), [1, 10, 4]);
    assert.deepEqual(used(ledger.getTree(root.id)), [4, 145, 5]);
    assert.deepEqual(used(ledger.getTree(manager.id)), [1, 1_000, 0], "what the manager used is not charged to the lead below it");
    assert.deepEqual(ledger.sessionsOfTree(root.id).map((session) => session.id), [root.id, relay.id, worker.id]);
    assert.deepEqual(ledger.check(), []);
    ledger.close();
  });

  it("tokens: resolve to their session until the session closes", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    const token = ledger.issueToken(session.id);
    assert.match(token, /^trp_[A-Za-z0-9_-]{43}$/);
    assert.equal(ledger.resolveToken(token), session.id);
    assert.equal(ledger.resolveToken("trp_unknown"), null);
    assert.notEqual(ledger.issueToken(session.id), token);
    ledger.closeSession(session.id);
    assert.equal(ledger.resolveToken(token), null);
  });

  it("tokens: what a session listed with its token is kept when it asked before its own row was written", () => {
    const ledger = Ledger.open(":memory:");
    // Client của một phiên nối vào và hỏi danh sách tool ngay khi tiến trình của nó chạy: trước khi lời gọi tạo phiên trả về.
    const id = asSessionId("ses_early");
    const token = ledger.issueToken(id);
    ledger.noteListed(token, ["delegate_agent", "list_agents"]);
    ledger.insertSession({ ...lead(1), id });
    assert.deepEqual(ledger.listedBy(id), ["delegate_agent", "list_agents"]);
    ledger.close();
  });

  it("tokens: the token of an earlier holder is gone for good once the session moved to a new host session, even when the session is closed and reopened", () => {
    const ledger = Ledger.open(":memory:");
    const session = ledger.insertSession(lead(1));
    const earlier = ledger.issueToken(session.id);
    const current = ledger.issueToken(session.id);
    assert.ok(ledger.renewSession(session.id, { from: asHostSessionId("h1"), to: asHostSessionId("h2"), mode: null, definitionHash: null, keepTokenHash: ledger.tokenHash(current) }));
    assert.deepEqual([ledger.resolveToken(earlier), ledger.resolveToken(current)], [null, session.id]);
    ledger.closeSession(session.id);
    assert.ok(ledger.reopenSession(session.id));
    assert.deepEqual([ledger.resolveToken(earlier), ledger.resolveToken(current)], [null, session.id]);
  });

  it("handles are unique and sequences never repeat", () => {
    const ledger = Ledger.open(":memory:");
    assert.deepEqual([ledger.nextSequence("a"), ledger.nextSequence("a"), ledger.nextSequence("b"), ledger.nextSequence("a")], [1, 2, 1, 3]);
    const first = ledger.insertSession({ ...lead(1), handle: "lead-1" });
    assert.equal(ledger.findSessionByHandle("lead-1")?.id, first.id);
    assert.throws(() => ledger.insertSession({ ...lead(2), handle: "lead-1" }), /UNIQUE/);
    assert.equal(ledger.insertSession(lead(3)).handle, null);
    assert.equal(ledger.insertSession(lead(4)).handle, null, "sessions without a handle do not collide");
  });

  it("results: one per request, numbered globally, each carried by exactly one message", () => {
    const ledger = Ledger.open(":memory:");
    const owner = ledger.insertSession(lead(1));
    const agents = [2, 3].map((n) => ledger.insertSession({ ...lead(n), role: "agent" }));
    const requests = agents.map((agent, i) => ledger.insertRequest({ kind: "task", ownerId: owner.id, targetId: agent.id, title: `Task ${i}`, body: "do it" }));
    assert.deepEqual(ledger.openRequests().map((r) => r.id), requests.map((r) => r.id));
    assert.equal(ledger.latestRequestFor(agents[0]!.id)?.title, "Task 0");

    const first = ledger.recordResult({ requestId: requests[0]!.id, status: "completed", body: "done" });
    assert.equal(first?.index, 1);
    assert.equal(ledger.getRequest(requests[0]!.id)?.state, "settled");
    assert.equal(ledger.recordResult({ requestId: requests[0]!.id, status: "failed", body: "twice" }), null, "a settled request takes no second result");
    const second = ledger.recordResult({ requestId: requests[1]!.id, status: "failed", body: "", detail: "429" });
    assert.equal(second?.index, 2);
    assert.equal(second?.detail, "429");
    assert.deepEqual(ledger.openRequests(), []);
    assert.deepEqual(ledger.ownersWithUndeliveredResults(), [owner.id]);
    assert.deepEqual(ledger.undeliveredResults(owner.id).map((r) => r.index), [1, 2]);
    assert.deepEqual(ledger.sessionsReadyForCleanup(), [], "undelivered results keep their sessions");

    const message = ledger.enqueueMessage({ recipientId: owner.id, kind: "results", body: "both", behavior: "queue" });
    ledger.assignResults([first!.id, second!.id], message.id);
    assert.deepEqual(ledger.undeliveredResults(owner.id), []);
    assert.throws(() => ledger.assignResults([first!.id], message.id), /already assigned/);
    assert.deepEqual(ledger.sessionsReadyForCleanup(), [], "an unconfirmed message keeps the sessions");
    ledger.confirmDelivery(message.id, "transcript");
    assert.deepEqual(ledger.sessionsReadyForCleanup().map((s) => s.id), agents.map((a) => a.id));
    assert.deepEqual(ledger.check(), []);
  });

  it("a process killed mid-transaction leaves no partial records", () => {
    const { file, cleanup } = tempDb();
    try {
      const child = fileURLToPath(new URL("./crash-child.ts", import.meta.url));
      const result = spawnSync(process.execPath, [child, file], { encoding: "utf8" });
      assert.equal(result.signal, "SIGKILL", `the child must die from SIGKILL: ${result.stderr}`);

      const ledger = Ledger.open(file);
      assert.deepEqual(ledger.check(), []);
      assert.equal(ledger.listOpenSessions().length, 0, "a session written in the aborted transaction must not exist");
      assert.equal(ledger.unconfirmedMessages().length, 0, "a message written in the aborted transaction must not exist");
      const open = ledger.openOperations();
      assert.equal(open.length, 1, "the intent committed before the crash must remain for reconciliation");
      assert.equal(open[0]?.kind, "create_session");
      ledger.close();
    } finally {
      cleanup();
    }
  });
});

describe("a message that fails", () => {
  it("gives back the results, notes and mail it carried while its recipient is open, and keeps them once the recipient is closed", () => {
    const ledger = Ledger.open(":memory:");
    const owner = ledger.insertSession(lead(1));
    const agent = ledger.insertSession({ ...lead(2), role: "agent" });
    const request = ledger.insertRequest({ kind: "task", ownerId: owner.id, targetId: agent.id, title: "Task", body: "do it" });
    const note = ledger.insertNotice({ kind: "note", sessionId: agent.id, ownerId: owner.id, requestId: request.id, body: "The schema changed." });
    const result = ledger.recordResult({ requestId: request.id, status: "completed", body: "done" });
    assert.ok(result);
    const manager = ledger.insertSession({ ...lead(3), role: "manager" });
    const mail = ledger.insertMail({ senderId: manager.id, senderGeneration: 1, recipientId: owner.id, relation: "supervisor", body: "Two Leads are editing the schema." });
    const carry = () => {
      const message = ledger.enqueueMessage({ recipientId: owner.id, kind: "updates", body: "one note, one result, one message", behavior: "queue" });
      ledger.assignNotices([note.id], message.id);
      ledger.assignResults([result.id], message.id);
      ledger.assignMail([mail.id], message.id);
      return message;
    };

    const first = carry();
    ledger.failMessage(first.id, "no receipt after 5 deliveries");
    assert.deepEqual(ledger.undeliveredResults(owner.id).map((row) => row.id), [result.id]);
    assert.deepEqual(ledger.undeliveredNotices(owner.id).map((row) => row.id), [note.id]);
    assert.deepEqual(ledger.undeliveredMail(owner.id).map((row) => row.id), [mail.id]);

    // Người nhận đã đóng: không còn ai để giao lại.
    const second = carry();
    ledger.closeSession(owner.id);
    ledger.failMessage(second.id, "recipient is closed");
    assert.deepEqual(ledger.undeliveredResults(owner.id), []);
    assert.deepEqual(ledger.undeliveredNotices(owner.id), []);
    assert.deepEqual(ledger.undeliveredMail(owner.id), []);
    assert.deepEqual(ledger.check(), []);
  });
});

describe("mail between seats", () => {
  it("counts as unread until the message that carries it has a receipt, and travels in one message only", () => {
    let now = 1_000;
    const ledger = Ledger.open(":memory:", { clock: { now: () => now } });
    const one = ledger.insertSession(lead(1));
    const manager = ledger.insertSession({ ...lead(2), role: "manager" });
    const up = ledger.insertMail({ senderId: one.id, senderGeneration: 3, recipientId: manager.id, relation: "staff", body: "The user moved the deadline." });
    now += 60_000;
    const down = ledger.insertMail({ senderId: manager.id, senderGeneration: 1, recipientId: one.id, relation: "supervisor", body: "Noted for the other Leads." });
    assert.deepEqual([up.senderGeneration, up.relation, up.messageId, up.createdAt], [3, "staff", null, 1_000]);
    assert.deepEqual(ledger.ownersWithUndeliveredMail().sort(), [one.id, manager.id].sort());

    const message = ledger.enqueueMessage({ recipientId: manager.id, kind: "updates", body: "one message", behavior: "queue" });
    ledger.assignMail([up.id], message.id);
    assert.throws(() => ledger.assignMail([up.id], message.id), /already assigned/);
    assert.deepEqual(ledger.undeliveredMail(manager.id), []);
    assert.deepEqual(ledger.unreceivedMail(manager.id).map((row) => row.id), [up.id], "on its way is not read");
    ledger.recordAttempt(message.id);
    assert.deepEqual(ledger.unreceivedMail(manager.id).map((row) => row.id), [up.id]);
    ledger.confirmDelivery(message.id, "transcript");
    assert.deepEqual(ledger.unreceivedMail(manager.id), []);
    assert.deepEqual(ledger.unreceivedMail(one.id).map((row) => row.id), [down.id], "what waits for the other seat is untouched");

    assert.deepEqual([ledger.countMailSentSince(one.id, 1_000), ledger.countMailSentSince(one.id, 1_001), ledger.countMailSentSince(manager.id, 0)], [1, 0, 1]);
    assert.deepEqual(ledger.recentMailOf(one.id, 10).map((row) => row.id), [up.id, down.id], "both directions, oldest first");
    assert.deepEqual(ledger.recentMailOf(one.id, 1).map((row) => row.id), [down.id], "the latest are kept");
    assert.equal(ledger.counts().mail, 2);
    assert.deepEqual(ledger.check(), []);
  });
});

describe("text past its retention", () => {
  const DAY = 24 * 60 * 60_000;
  const KEEP = 90 * DAY;

  /** Một sổ cái với một Lead, và cách tạo một nhiệm vụ đã xong của một agent mới. */
  function office() {
    const time = { now: 1_000 };
    const ledger = Ledger.open(":memory:", { clock: { now: () => time.now } });
    const owner = ledger.insertSession(lead(1));
    let hosts = 1;
    const start = (title: string, ownerId = owner.id) => {
      const agent = ledger.insertSession({ ...lead(++hosts), role: "agent" });
      return ledger.insertRequest({ kind: "task", ownerId, targetId: agent.id, title, body: `Do ${title}.`, brief: { acceptance: ["It builds."], constraints: ["Do not push."], writes: ["src"] } });
    };
    const report = (requestId: ReturnType<typeof start>["id"]) => {
      const result = ledger.recordResult({ requestId, status: "completed", body: "It builds now.", claims: { criteria: [{ id: "A1", status: "met", evidence: "npm run build: ok" }], gaps: "" } });
      assert.ok(result);
      return result;
    };
    const receive = (recipientId: typeof owner.id, items: { results?: string[]; notices?: string[]; mail?: number[] }) => {
      const message = ledger.enqueueMessage({ recipientId, kind: "updates", body: "updates", behavior: "queue" });
      ledger.assignResults(items.results ?? [], message.id);
      ledger.assignNotices(items.notices ?? [], message.id);
      ledger.assignMail(items.mail ?? [], message.id);
      ledger.recordAttempt(message.id);
      ledger.confirmDelivery(message.id, "transcript");
    };
    const expired = (requestId: ReturnType<typeof start>["id"]) => ledger.getRequest(requestId)?.expiredAt ?? null;
    return { time, ledger, owner, start, report, receive, expired };
  }

  it("a finished task loses its text and keeps its record: title, criteria, status, claims and counters", () => {
    const { time, ledger, owner, start, report, receive, expired } = office();
    const done = start("the build");
    const question = ledger.insertNotice({ kind: "question", sessionId: done.targetId, ownerId: owner.id, requestId: done.id, body: "Tabs or spaces?" });
    receive(owner.id, { notices: [question.id] });
    ledger.answerQuestion(question.id, "Spaces.");
    const note = ledger.insertNotice({ kind: "note", sessionId: done.targetId, ownerId: owner.id, requestId: done.id, body: "The schema changed." });
    ledger.addUsage(done.targetId, done.id, { turns: 3, tokens: 1_200 });
    ledger.setReport(done.id, { status: "completed", body: "It builds now.", criteria: [], gaps: "" });
    const result = report(done.id);
    receive(owner.id, { results: [result.id], notices: [note.id] });
    const young = start("the docs");
    time.now += KEEP;
    receive(owner.id, { results: [report(young.id).id] });
    const open = start("the release");

    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 0, intents: 0, assignments: 0, approvals: 0, more: false }, "exactly at the limit is not past it");
    time.now += 1;
    assert.deepEqual(ledger.expire(KEEP), { tasks: 1, mail: 0, intents: 0, assignments: 0, approvals: 0, more: false });

    const kept = ledger.getRequest(done.id);
    assert.deepEqual(
      [kept?.body, kept?.report, kept?.expiredAt, kept?.title, kept?.state, kept?.brief, kept?.turns, kept?.tokens],
      ["", null, time.now, "the build", "settled", { acceptance: ["It builds."], constraints: ["Do not push."], writes: ["src"] }, 3, 1_200],
    );
    const after = ledger.getResult(result.id);
    assert.deepEqual([after?.body, after?.status, after?.index, after?.claims], ["", "completed", result.index, { criteria: [{ id: "A1", status: "met", evidence: "npm run build: ok" }], gaps: "" }]);
    assert.deepEqual(
      [question.id, note.id].map((id) => ledger.getNotice(id)).map((row) => [row?.body, row?.answer, row?.state]),
      [["", "", "answered"], ["", null, "posted"]],
    );
    assert.deepEqual([expired(young.id), ledger.getRequest(young.id)?.body, expired(open.id), ledger.getRequest(open.id)?.body], [null, "Do the docs.", null, "Do the release."]);

    // Một nhiệm vụ còn mở không hết hạn dù đã rất cũ; xong rồi thì quãng giữ tính từ lúc xong.
    time.now += 10 * KEEP;
    assert.equal(ledger.expire(KEEP).tasks, 1, "the docs task");
    assert.equal(expired(open.id), null);
    receive(owner.id, { results: [report(open.id).id] });
    assert.equal(ledger.expire(KEEP).tasks, 0);
    assert.deepEqual(ledger.check(), []);
  });

  it("the text stays while its owner has yet to receive it, and while unexpired work still points to it", () => {
    const { time, ledger, owner, start, report, receive, expired } = office();
    // Kết quả chưa tới được chủ còn mở (ghế chờ được đổi phiên): còn nguyên cho tới khi có biên nhận.
    const held = start("held for the owner");
    const heldResult = report(held.id);
    // Ghi chú chưa tới chủ cũng giữ cả nhiệm vụ lại.
    const noted = start("with a note on its way");
    const note = ledger.insertNotice({ kind: "note", sessionId: noted.targetId, ownerId: owner.id, requestId: noted.id, body: "Heads up." });
    receive(owner.id, { results: [report(noted.id).id] });
    // Kết quả đã báo thẳng trong một lời gọi tool: không có tin nào để chờ.
    const inline = start("answered in the tool call");
    assert.ok(ledger.recordResult({ requestId: inline.id, status: "canceled", body: "stopped", inline: true, reason: "stopped" }));
    // Chủ đã đóng: không còn ai để nhận.
    const parent = start("a parent that is gone");
    const orphan = start("for a closed owner", parent.targetId);
    report(orphan.id);
    receive(owner.id, { results: [report(parent.id).id] });
    ledger.closeSession(parent.targetId);

    time.now += KEEP + 1;
    assert.equal(ledger.expire(KEEP).tasks, 3);
    assert.deepEqual([held, noted, inline, parent, orphan].map((row) => expired(row.id) !== null), [false, false, true, true, true]);
    assert.equal(ledger.getResult(heldResult.id)?.body, "It builds now.");
    receive(owner.id, { results: [heldResult.id], notices: [note.id] });
    assert.equal(ledger.expire(KEEP).tasks, 2);

    // Bằng chứng sống lâu bằng thứ dẫn chiếu tới nó: đính kèm vào một lời giao, hoặc gửi kèm một báo cáo.
    const source = start("the survey");
    const sourceResult = report(source.id);
    const inner = start("the inner check");
    const innerResult = report(inner.id);
    receive(owner.id, { results: [sourceResult.id, innerResult.id] });
    time.now += KEEP + 1;
    const user = start("the work that reads the survey");
    ledger.setAttachments(user.id, [{ kind: "file", target: "/tmp/notes.md" }, { kind: "result", target: sourceResult.id }]);
    ledger.setHandoff(user.id, [innerResult.id]);
    assert.equal(ledger.expire(KEEP).tasks, 0, "an open task still points to both");
    receive(owner.id, { results: [report(user.id).id] });
    time.now += KEEP;
    assert.equal(ledger.expire(KEEP).tasks, 0, "the task that points to them has ended but is not past the limit");
    assert.equal(ledger.getResult(sourceResult.id)?.body, "It builds now.");
    time.now += 1;
    assert.equal(ledger.expire(KEEP).tasks, 1, "first the task that points to them");
    assert.deepEqual([expired(user.id) !== null, expired(source.id), expired(inner.id)], [true, null, null]);
    assert.equal(ledger.expire(KEEP).tasks, 2, "then what it pointed to");
    assert.deepEqual(ledger.check(), []);
  });

  it("a message between seats loses its text once it was read, or once the seat it was for is closed", () => {
    const { time, ledger, owner, receive } = office();
    const manager = ledger.insertSession({ ...lead(50), role: "manager" });
    const write = (body: string, recipientId = manager.id) =>
      ledger.insertMail({ senderId: recipientId === manager.id ? owner.id : manager.id, senderGeneration: 1, recipientId, relation: recipientId === manager.id ? "staff" : "supervisor", body });
    const read = write("The user moved the deadline.");
    receive(manager.id, { mail: [read.id] });
    const waiting = write("And the scope.");
    const down = write("Noted.", owner.id);
    time.now += KEEP + 1;
    const recent = write("Anything new?", owner.id);

    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 1, intents: 0, assignments: 0, approvals: 0, more: false });
    const rows = () => ledger.unreceivedMail(manager.id).concat(ledger.unreceivedMail(owner.id)).map((row) => [row.id, row.body, row.expiredAt]);
    assert.deepEqual(rows(), [[waiting.id, "And the scope.", null], [down.id, "Noted.", null], [recent.id, "Anything new?", null]], "unread mail for an open seat is kept, however old");
    // Bản bàn giao chỉ kể thư còn chữ.
    assert.deepEqual(ledger.recentMailOf(manager.id, 10).map((row) => row.id), [waiting.id, down.id, recent.id]);

    ledger.closeSession(manager.id);
    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 1, intents: 0, assignments: 0, approvals: 0, more: false }, "nobody is left to read what waited for the closed seat");
    assert.deepEqual(ledger.recentMailOf(owner.id, 10).map((row) => [row.id, row.expiredAt]), [[down.id, null], [recent.id, null]]);
    assert.equal(ledger.counts().mail, 4, "no row is deleted");
    assert.deepEqual(ledger.check(), []);
  });

  it("the user's words: an earlier record goes once no unexpired task points to it, the latest record of an open session never does", () => {
    const { time, ledger, owner, start, report, receive } = office();
    const said = (messages: string[]) => ledger.recordIntent(owner.id, JSON.stringify({ messages, dropped: 0 }));
    const first = said(["Fix the build."]);
    const task = start("the build");
    assert.ok(ledger.retaskRequest(task.id, { title: "the build", body: "Do the build.", intentId: first.id }));
    const unused = said(["Fix the build.", "Use spaces."]);
    const latest = said(["Fix the build.", "Use spaces.", "And write tests."]);
    time.now += KEEP + 1;

    assert.deepEqual(ledger.expire(KEEP), { tasks: 0, mail: 0, intents: 1, assignments: 0, approvals: 0, more: false });
    const bodies = () => [first, unused, latest].map((row) => ledger.getIntent(row.id)).map((row) => [row?.body, row?.expiredAt === null]);
    assert.deepEqual(bodies(), [
      ['{"messages":["Fix the build."],"dropped":0}', true],
      ['{"messages":[],"dropped":0}', false],
      ['{"messages":["Fix the build.","Use spaces.","And write tests."],"dropped":0}', true],
    ]);

    receive(owner.id, { results: [report(task.id).id] });
    time.now += KEEP + 1;
    assert.deepEqual(ledger.expire(KEEP), { tasks: 1, mail: 0, intents: 1, assignments: 0, approvals: 0, more: false }, "the record goes together with the last task that pointed to it");
    assert.equal(ledger.getIntent(latest.id)?.expiredAt, null);
    assert.equal(ledger.latestIntent(owner.id)?.id, latest.id);

    // Phiên gốc đã đóng: bản mới nhất của nó cũng hết hạn, tính từ lúc đóng.
    ledger.closeSession(owner.id);
    time.now += KEEP;
    assert.equal(ledger.expire(KEEP).intents, 0);
    time.now += 1;
    assert.equal(ledger.expire(KEEP).intents, 1);
    assert.equal(ledger.getIntent(latest.id)?.body, '{"messages":[],"dropped":0}');
    assert.equal(ledger.counts().intents, 3);
    assert.deepEqual(ledger.check(), []);
  });

  it("a backlog is worked off a bounded number at a time, oldest first, and says when more is left", () => {
    const { time, ledger, owner, start, report, receive, expired } = office();
    const tasks = [1, 2, 3, 4, 5].map((n) => {
      time.now += 1_000;
      const request = start(`task ${n}`);
      receive(owner.id, { results: [report(request.id).id] });
      return request;
    });
    time.now += KEEP + 1;
    assert.deepEqual(ledger.expire(KEEP, 2), { tasks: 2, mail: 0, intents: 0, assignments: 0, approvals: 0, more: true });
    assert.deepEqual(tasks.map((row) => expired(row.id) !== null), [true, true, false, false, false]);
    assert.deepEqual(ledger.expire(KEEP, 2), { tasks: 2, mail: 0, intents: 0, assignments: 0, approvals: 0, more: true });
    assert.deepEqual(ledger.expire(KEEP, 2), { tasks: 1, mail: 0, intents: 0, assignments: 0, approvals: 0, more: false });
  });
});

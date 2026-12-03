import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TroperoError, isTroperoError, messageMarker, newSessionId, sleep, type Clock } from "@tropero/core";
import { FakeHost, assistantText } from "@tropero/host";
import { Ledger } from "@tropero/ledger";
import { CREATE_SESSION, OPERATION_LABEL, RENEW_SESSION, Runtime, createTrackedSession, renewTrackedSession, terminateTrackedSession, type CreateSessionIntent, type RenewSessionIntent } from "@tropero/runtime";

const reply = (word: string) => `Reply with exactly ${word} and nothing else.`;
const busy = (word: string, ms = 300) => `[[sleep:${ms}]] ${reply(word)}`;

async function setup(
  options: ConstructorParameters<typeof FakeHost>[0] = {},
  outbox: { clock?: Clock; resendGraceMs?: number; confirmGraceMs?: number; transcriptLimit?: number } = {},
) {
  const host = new FakeHost(options);
  await host.connect();
  const ledger = Ledger.open(":memory:", outbox.clock ? { clock: outbox.clock } : {});
  const runtime = new Runtime({ host, ledger, outbox: { deliverTimeoutMs: 500, resendGraceMs: 0, ...outbox } });
  await runtime.start();
  const spec = { provider: "fake/model", cwd: "/tmp" };
  return { host, ledger, runtime, spec, deps: { host, ledger } };
}

async function until(probe: () => boolean | Promise<boolean>, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for: ${what}`);
    await sleep(10);
  }
}

describe("tracked session creation", () => {
  it("records the session, its ownership edge and settles the intent together", async () => {
    const { ledger, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    const agent = await createTrackedSession(deps, { ...spec, parentId: lead.hostSessionId }, { role: "agent", ownerId: lead.id, definition: "scout" });
    assert.equal(ledger.ownerOf(agent.id), lead.id);
    assert.equal(agent.definition, "scout");
    assert.deepEqual(ledger.openOperations(), []);
    assert.deepEqual(ledger.check(), []);
  });

  it("rolls the intent back and leaves no session when the host refuses", async () => {
    const { ledger, deps, spec } = await setup({ capabilities: { preapproveMcpTools: false } });
    await assert.rejects(
      createTrackedSession(deps, { ...spec, preapprovedTools: [{ server: "tropero", tool: "x" }] }, { role: "lead" }),
      (error: unknown) => isTroperoError(error) && error.category === "host_unsupported",
    );
    assert.equal(ledger.listOpenSessions().length, 0);
    assert.deepEqual(ledger.openOperations(), []);
  });

  it("crash after the host created the session but before the ledger write: reconciliation adopts it", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const owner = await createTrackedSession(deps, spec, { role: "lead" });
    const intent: CreateSessionIntent = { host: "fake", provider: spec.provider, cwd: spec.cwd, role: "agent", kind: "ordinary", definition: "scout", ownerId: owner.id };
    const operation = ledger.beginOperation(CREATE_SESSION, intent);
    const orphan = await host.createSession({ ...spec, labels: { [OPERATION_LABEL]: operation.id } });
    // Tiến trình "chết" ở đây: không có bước ghi phiên vào sổ cái.

    const report = await runtime.reconcile();
    assert.deepEqual(report.operations.adopted, [operation.id]);
    const adopted = ledger.findSessionByHost("fake", orphan.id);
    assert.ok(adopted, "the session must be written to the ledger");
    assert.equal(ledger.ownerOf(adopted.id), owner.id);
    assert.deepEqual(ledger.openOperations(), []);
    assert.deepEqual((await runtime.reconcile()).unknownHostSessions, []);
  });

  it("crash during a creation nobody was told about: reconciliation stops the session instead of adopting it", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const owner = await createTrackedSession(deps, spec, { role: "lead" });
    const sessionId = newSessionId();
    const token = ledger.issueToken(sessionId);
    const intent: CreateSessionIntent = { host: "fake", provider: spec.provider, cwd: spec.cwd, role: "agent", kind: "ordinary", definition: "scout", ownerId: owner.id, sessionId, handle: "scout-1", recovery: "discard" };
    const operation = ledger.beginOperation(CREATE_SESSION, intent);
    const orphan = await host.createSession({ ...spec, prompt: busy("NEVER", 5_000), labels: { [OPERATION_LABEL]: operation.id } });

    const report = await runtime.reconcile();
    assert.deepEqual(report.operations.discarded, [operation.id]);
    assert.deepEqual(report.operations.adopted, []);
    assert.equal((await host.getSession(orphan.id))?.archived, true, "the orphan is stopped on the host");
    assert.equal(ledger.findSessionByHost("fake", orphan.id), null);
    assert.equal(ledger.resolveToken(token), null, "its token is revoked");
    assert.deepEqual(ledger.openOperations(), []);
  });

  it("stops the new session when the ledger write fails after the host created it", async () => {
    const { host, ledger, deps, spec } = await setup();
    await assert.rejects(
      createTrackedSession(deps, spec, {
        role: "lead",
        onCommit: () => {
          throw new Error("disk full");
        },
      }),
      (error: unknown) => isTroperoError(error) && error.rollbackOccurred && /disk full/.test(error.message),
    );
    assert.equal(ledger.listOpenSessions().length, 0);
    assert.deepEqual(ledger.openOperations(), []);
    assert.deepEqual(await host.listSessions(), [], "no session is left running on the host");
  });

  it("creates a session under a pre-allocated id and handle", async () => {
    const { ledger, deps, spec } = await setup();
    const id = newSessionId();
    const token = ledger.issueToken(id);
    const row = await createTrackedSession(deps, spec, { role: "lead", id, handle: "lead-7" });
    assert.equal(row.id, id);
    assert.equal(row.handle, "lead-7");
    assert.equal(ledger.resolveToken(token), id);
  });

  it("crash before the host created the session: reconciliation rolls the intent back", async () => {
    const { ledger, runtime, spec } = await setup();
    const operation = ledger.beginOperation(CREATE_SESSION, { host: "fake", provider: spec.provider, cwd: spec.cwd, role: "lead", kind: "ordinary", definition: null, ownerId: null });
    const report = await runtime.reconcile();
    assert.deepEqual(report.operations.rolledBack, [operation.id]);
    assert.equal(ledger.listOpenSessions().length, 0);
    assert.deepEqual(ledger.openOperations(), []);
  });
});

describe("moving a session to a new host session", () => {
  /** Một Lead có token, và những gì một lần đổi phiên cần: token mới và ý định tương ứng. */
  async function leadWithToken() {
    const s = await setup();
    const id = newSessionId();
    const oldToken = s.ledger.issueToken(id);
    const lead = await createTrackedSession(s.deps, s.spec, { role: "lead", id, handle: "lead-1", mode: "flexible" });
    const newToken = s.ledger.issueToken(id);
    const meta = { mode: "orchestrate" as const, definitionHash: "h2", tokenHash: s.ledger.tokenHash(newToken) };
    const intent: RenewSessionIntent = { host: "fake", sessionId: id, from: lead.hostSessionId, ...meta };
    return { ...s, lead, oldToken, newToken, meta, intent };
  }
  const openOnHost = async (host: FakeHost) => (await host.listSessions()).map((session) => session.id);

  it("keeps the session and its name, stops the old host session, and lets only the new token in", async () => {
    const { host, ledger, deps, spec, lead, oldToken, newToken, meta } = await leadWithToken();
    ledger.setUsageMark(lead.id, { tokens: 900, cacheTokens: 90 });
    ledger.adviseRenew(lead.id, "large");

    const renewed = await renewTrackedSession(deps, lead, { ...spec, prompt: reply("READY") }, meta);
    assert.equal(renewed.id, lead.id);
    assert.equal(renewed.handle, "lead-1");
    assert.notEqual(renewed.hostSessionId, lead.hostSessionId);
    assert.deepEqual(
      { generation: renewed.generation, mode: renewed.mode, definitionHash: renewed.definitionHash, usageMark: renewed.usageMark, renewReason: renewed.renewReason, renewAdvisedAt: renewed.renewAdvisedAt },
      { generation: lead.generation + 1, mode: "orchestrate", definitionHash: "h2", usageMark: 0, renewReason: null, renewAdvisedAt: null },
    );
    assert.deepEqual(await openOnHost(host), [renewed.hostSessionId]);
    assert.equal(ledger.resolveToken(oldToken), null, "the old host session can no longer call tools");
    assert.equal(ledger.resolveToken(newToken), lead.id);
    assert.deepEqual(ledger.openOperations(), []);
    assert.deepEqual(ledger.check(), []);
    // Sự kiện của phiên host mới vào đúng phiên này.
    await until(() => ledger.getSession(lead.id)?.observedStatus === "idle", "the first turn of the new host session to end");
  });

  it("changes nothing when the host refuses the new session", async () => {
    const { host, ledger, deps, spec, lead, oldToken, newToken, meta } = await leadWithToken();
    const create = host.createSession.bind(host);
    host.createSession = async () => {
      throw new TroperoError({ category: "host_unavailable", operation: "host.createSession", message: "The host is overloaded." });
    };
    await assert.rejects(renewTrackedSession(deps, lead, spec, meta), /The host is overloaded\./);
    host.createSession = create;

    assert.deepEqual(await openOnHost(host), [lead.hostSessionId]);
    assert.deepEqual(ledger.getSession(lead.id), lead);
    assert.equal(ledger.resolveToken(oldToken), lead.id);
    assert.equal(ledger.resolveToken(newToken), null);
    assert.deepEqual(ledger.openOperations(), []);
  });

  it("crash before the move: reconciliation stops the new host session and the session stays where it was", async () => {
    const { host, ledger, runtime, spec, lead, oldToken, newToken, intent } = await leadWithToken();
    const operation = ledger.beginOperation(RENEW_SESSION, intent);
    const orphan = await host.createSession({ ...spec, labels: { [OPERATION_LABEL]: operation.id } });

    const report = await runtime.reconcile();
    assert.deepEqual(report.operations.rolledBack, [operation.id]);
    assert.deepEqual(await openOnHost(host), [lead.hostSessionId], `${orphan.id} is stopped`);
    assert.equal(ledger.getSession(lead.id)?.hostSessionId, lead.hostSessionId);
    assert.equal(ledger.getSession(lead.id)?.generation, lead.generation);
    assert.equal(ledger.resolveToken(oldToken), lead.id);
    assert.equal(ledger.resolveToken(newToken), null);
    assert.deepEqual(ledger.openOperations(), []);
  });

  it("crash after the move: reconciliation stops the old host session, and not the sessions started under it", async () => {
    const { host, ledger, runtime, deps, spec, lead, intent } = await leadWithToken();
    const child = await createTrackedSession(deps, { ...spec, parentId: lead.hostSessionId, prompt: "[[sleep:5000]] Reply with exactly BUSY." }, { role: "agent", ownerId: lead.id });
    const operation = ledger.beginOperation(RENEW_SESSION, intent);
    const next = await host.createSession({ ...spec, labels: { [OPERATION_LABEL]: operation.id } });
    assert.equal(ledger.renewSession(lead.id, { from: lead.hostSessionId, to: next.id, mode: intent.mode, definitionHash: intent.definitionHash, keepTokenHash: intent.tokenHash }), true);

    // Chưa cắt được phiên con thì phiên cũ chưa bị dừng: dừng nó lúc này là dừng luôn phiên con.
    const detach = host.detach.bind(host);
    host.detach = async () => {
      throw new TroperoError({ category: "host_unavailable", operation: "host.detach", message: "The host is restarting." });
    };
    await runtime.reconcile();
    assert.deepEqual((await openOnHost(host)).sort(), [lead.hostSessionId, child.hostSessionId, next.id].sort());
    assert.equal(ledger.openOperations().length, 1, "the renewal is still to be finished");
    host.detach = detach;

    const report = await runtime.reconcile();
    assert.deepEqual(report.operations.adopted, [operation.id]);
    assert.deepEqual((await openOnHost(host)).sort(), [child.hostSessionId, next.id].sort());
    assert.equal((await host.getSession(child.hostSessionId))?.status, "running");
    assert.equal(ledger.getSession(lead.id)?.hostSessionId, next.id);
    assert.deepEqual(ledger.openOperations(), []);
  });

  it("leaves a session alone that is still being created when the host connection comes back", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    // Host đã tạo phiên nhưng lời đáp chưa về tới tropero: đúng lúc đó bộ đối soát chạy.
    const create = host.createSession.bind(host);
    let arrive!: () => void;
    const answer = new Promise<void>((resolve) => (arrive = resolve));
    host.createSession = async (sessionSpec) => {
      const created = await create(sessionSpec);
      await answer;
      return created;
    };
    const pending = createTrackedSession(deps, spec, { role: "agent", ownerId: lead.id, recovery: "discard" });
    await until(async () => (await host.listSessions()).length === 2, "the host to create the agent");
    const report = await runtime.reconcile();
    arrive();
    const agent = await pending;

    assert.deepEqual(report.operations, { adopted: [], rolledBack: [], discarded: [], unresolved: [] });
    assert.deepEqual(await openOnHost(host), [lead.hostSessionId, agent.hostSessionId]);
    assert.deepEqual(ledger.openOperations(), []);
  });
});

describe("reconciliation with the host", () => {
  it("host events update the observed status and the end of a turn", async () => {
    const { ledger, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("DONE", 60) }, { role: "lead" });
    assert.equal(ledger.getSession(lead.id)?.turnState, "running");
    await until(() => ledger.getSession(lead.id)?.turnState === "idle", "the turn to end");
    assert.equal(ledger.getSession(lead.id)?.observedStatus, "idle");
  });

  it("host restart mid-turn: reconciles on its own, flags the lost turn, ledger matches the inventory", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const idle = await createTrackedSession(deps, { ...spec, prompt: reply("READY") }, { role: "lead" });
    await host.waitForTurn(idle.hostSessionId, 1_000);
    const working = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "agent", ownerId: idle.id });
    assert.equal(ledger.getSession(working.id)?.turnState, "running");

    await host.simulateRestart();
    await runtime.settled();

    assert.equal(ledger.getSession(working.id)?.attention, "turn_lost");
    assert.equal(ledger.getSession(working.id)?.turnState, "idle");
    assert.equal(ledger.getSession(idle.id)?.attention, null);
    assert.deepEqual(ledger.sessionsNeedingAttention().map((s) => s.id), [working.id]);
    for (const row of ledger.listOpenSessions()) {
      assert.equal(row.observedStatus, (await host.getSession(row.hostSessionId))?.status, `session ${row.id} must match the host`);
    }
    assert.deepEqual(ledger.check(), []);
  });

  it("host reports a failed turn on restart (Pi behavior): flags turn_failed", async () => {
    const { host, ledger, runtime, deps, spec } = await setup({ restartReportsFailure: true });
    const working = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    await host.simulateRestart();
    await runtime.settled();
    assert.equal(ledger.getSession(working.id)?.attention, "turn_failed");
    assert.equal(ledger.getSession(working.id)?.turnState, "idle");
  });

  it("an attention flag survives the session running a new turn", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const working = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    await host.simulateRestart();
    await runtime.settled();
    await host.deliver(working.hostSessionId, { messageId: "after-restart", text: reply("AGAIN"), behavior: "queue" });
    await host.waitForTurn(working.hostSessionId, 1_000);
    assert.equal(ledger.getSession(working.id)?.attention, "turn_lost", "a new turn must not erase the trace of the lost one");
  });

  it("deliberately terminating a running session is not recorded as a lost turn", async () => {
    const { host, ledger, deps, spec } = await setup();
    const owner = await createTrackedSession(deps, spec, { role: "lead" });
    const working = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "agent", ownerId: owner.id });
    await terminateTrackedSession(deps, working.id);
    assert.equal(ledger.getSession(working.id)?.attention, null);
    assert.notEqual(ledger.getSession(working.id)?.closedAt, null);
    assert.equal(ledger.ownerOf(working.id), null);
    assert.equal((await host.getSession(working.hostSessionId))?.archived, true);
  });

  it("a turn that ended while disconnected is recorded as turn_ended_unobserved", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("DONE", 80) }, { role: "lead" });
    runtime.stop(); // ngừng nghe sự kiện, như khi tropero không chạy
    await host.waitForTurn(lead.hostSessionId, 1_000);
    assert.equal(ledger.getSession(lead.id)?.turnState, "running");
    const report = await runtime.reconcile();
    assert.deepEqual(report.sessions.endedUnobserved, [lead.id]);
    assert.equal(ledger.getSession(lead.id)?.attention, "turn_ended_unobserved");
    assert.match(assistantText(await host.readLastTurn(lead.hostSessionId)), /DONE/);
  });

  it("a session deleted from the host is reported missing", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    host.simulateDeletion(lead.hostSessionId);
    const report = await runtime.reconcile();
    assert.deepEqual(report.sessions.missing, [lead.id]);
    assert.equal(ledger.getSession(lead.id)?.attention, "session_missing");
    assert.equal(ledger.getSession(lead.id)?.observedStatus, "absent");
  });

  it("while disconnected, nothing is reconciled and the ledger is left alone", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    host.simulateDisconnect();
    const report = await runtime.reconcile();
    assert.equal(report.ran, false);
    assert.equal(ledger.getSession(lead.id)?.observedStatus, "idle");
  });
});

describe("outbox", () => {
  it("confirms a message only when its marker is in the recipient's transcript", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("GOTIT"), behavior: "queue" });
    assert.equal(ledger.getMessage(id)?.state, "sent");
    await host.waitForTurn(lead.hostSessionId, 1_000);
    const report = await runtime.outbox.flush();
    assert.deepEqual(report.confirmed, [id]);
    assert.equal(ledger.getMessage(id)?.state, "confirmed");
    assert.deepEqual(ledger.check(), []);
  });

  it("resends a queued message lost in a host restart, and it arrives exactly once", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("AFTERRESTART"), behavior: "queue" });
    assert.equal(ledger.getMessage(id)?.state, "sent", "the host accepted the message into its queue");

    await host.simulateRestart(); // hàng đợi của host mất, tin chưa từng vào transcript
    await runtime.settled(); // đối soát tự chạy khi nối lại và gửi lại tin
    await host.waitForTurn(lead.hostSessionId, 1_000);
    await runtime.outbox.flush();

    assert.equal(ledger.getMessage(id)?.state, "confirmed");
    assert.equal(ledger.getMessage(id)?.attempts, 2);
    const transcript = await host.readTranscript(lead.hostSessionId);
    assert.equal(transcript.filter((e) => e.role === "user" && e.text.includes(messageMarker(id))).length, 1);
    assert.match(assistantText(transcript), /AFTERRESTART/);
  });

  it("does not resend a message whose receipt has scrolled out of the usual window", async () => {
    const { host, ledger, runtime, deps, spec } = await setup({}, { transcriptLimit: 4 });
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("GOTIT"), behavior: "queue" });
    await host.waitForTurn(lead.hostSessionId, 1_000);
    // Người nhận chạy tiếp nhiều lượt trước khi tropero kịp ghi biên nhận, ví dụ lúc tropero tắt.
    for (let turn = 0; turn < 4; turn++) {
      await host.deliver(lead.hostSessionId, { messageId: `user-${turn}`, text: reply("MORE"), behavior: "queue" });
      await host.waitForTurn(lead.hostSessionId, 1_000);
    }
    assert.ok(!(await host.readTranscript(lead.hostSessionId, { limit: 4 })).some((entry) => entry.text.includes(messageMarker(id))));

    const report = await runtime.outbox.flush();
    assert.deepEqual([report.confirmed, report.resent], [[id], []]);
    assert.equal(ledger.getMessage(id)?.attempts, 1);
    const transcript = await host.readTranscript(lead.hostSessionId, { limit: 100 });
    assert.equal(transcript.filter((entry) => entry.role === "user" && entry.text.includes(messageMarker(id))).length, 1);
  });

  it("an orphan entry without a turnId does not count as a receipt (Pi behavior)", async () => {
    const { host, ledger, runtime, deps, spec } = await setup({ queueSurvivesRestart: true });
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("AFTERRESTART"), behavior: "queue" });

    await host.simulateRestart();
    await runtime.settled();
    await host.waitForTurn(lead.hostSessionId, 1_000);
    await runtime.outbox.flush();

    assert.equal(ledger.getMessage(id)?.state, "confirmed");
    const marked = (await host.readTranscript(lead.hostSessionId)).filter((e) => e.role === "user" && e.text.includes(messageMarker(id)));
    assert.equal(marked.length, 2, "the orphan and the resent copy");
    assert.equal(marked.filter((e) => e.turnId !== null).length, 1, "the agent processes exactly one copy");
  });

  it("resending the same messageId after a host restart is silently dropped", async () => {
    const { host, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    const delivery = { messageId: "same-id", text: reply("LOSTFOREVER"), behavior: "queue" as const };
    await host.deliver(lead.hostSessionId, delivery);
    await host.simulateRestart();
    assert.deepEqual(await host.deliver(lead.hostSessionId, delivery), { accepted: true });
    await sleep(60);
    assert.ok(!(await host.readTranscript(lead.hostSessionId)).some((e) => e.text.includes("LOSTFOREVER")));
  });

  it("waits while the recipient is still running instead of sending a duplicate", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("FIRST", 150) }, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("SECOND"), behavior: "queue" });
    const early = await runtime.outbox.flush();
    assert.deepEqual(early.deferred.map((d) => d.id), [id]);
    assert.equal(ledger.getMessage(id)?.attempts, 1);

    await until(async () => assistantText(await host.readTranscript(lead.hostSessionId)).includes("SECOND"), "the reply to the queued message");
    assert.deepEqual((await runtime.outbox.flush()).confirmed, [id]);
    const marked = (await host.readTranscript(lead.hostSessionId)).filter((e) => e.text.includes(messageMarker(id)));
    assert.equal(marked.length, 1);
    assert.equal(ledger.getMessage(id)?.attempts, 1);
  });

  it("waits out the grace period before treating a message as lost", async () => {
    let now = 1_000_000;
    const clock: Clock = { now: () => now };
    const { host, ledger, runtime, deps, spec } = await setup({}, { clock, resendGraceMs: 15_000 });
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("NEVER", 5_000) }, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("PATIENT"), behavior: "queue" });
    await host.simulateRestart();
    await runtime.settled();
    assert.equal(ledger.getMessage(id)?.attempts, 1, "no resend before the grace period is over");

    now += 15_001;
    assert.deepEqual((await runtime.outbox.flush()).resent, [id]);
    await host.waitForTurn(lead.hostSessionId, 1_000);
    assert.deepEqual((await runtime.outbox.flush()).confirmed, [id]);
  });

  it("keeps a message sent while disconnected and sends it on reconnect", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    host.simulateDisconnect();
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "task", body: reply("LATER"), behavior: "queue" });
    assert.equal(ledger.getMessage(id)?.state, "pending");
    assert.deepEqual((await runtime.outbox.flush()).deferred.map((d) => d.id), [id]);

    host.simulateReconnect();
    await runtime.settled();
    await host.waitForTurn(lead.hostSessionId, 1_000);
    await runtime.outbox.flush();
    assert.equal(ledger.getMessage(id)?.state, "confirmed");
  });

  it("sends a steer that never left this process once the host is back, exactly once", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("BASE", 300) }, { role: "lead" });
    host.simulateDisconnect();
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "steer", body: "append the word LATE", behavior: "steer" });
    assert.equal(ledger.getMessage(id)?.attempts, 0, "a call that was blocked before reaching the host is not an attempt");
    assert.equal(ledger.getMessage(id)?.lastError, "The fake host is disconnected.");
    host.simulateReconnect();
    await runtime.settled();
    await runtime.outbox.flush(lead.id);
    await until(async () => ledger.getMessage(id)?.state === "confirmed" || (await runtime.outbox.flush(lead.id)).confirmed.includes(id), "the steer is confirmed");
    assert.equal(ledger.getMessage(id)?.attempts, 1);
    assert.equal((await host.waitForTurn(lead.hostSessionId, 3_000)).lastMessage, "BASE LATE");
  });

  it("gives a sent interrupt time to show up before failing it, and never sends it twice", async () => {
    let skew = 0;
    const clock = { now: () => Date.now() + skew };
    const { host, ledger, runtime, deps, spec } = await setup({}, { clock, confirmGraceMs: 60_000 });
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("OLD", 5_000) }, { role: "lead" });
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "interrupt", body: busy("NEW", 5_000), behavior: "interrupt" });
    // Host khởi động lại giữa lượt: tin đã gửi nhưng không còn dấu vết nào cho biết agent đã nhận.
    await host.simulateRestart();
    await runtime.settled();
    const first = await runtime.outbox.flush(lead.id);
    assert.deepEqual(first.deferred.map((entry) => entry.reason), ["interrupt sent; waiting for it to show up in the transcript"]);
    assert.equal(ledger.getMessage(id)?.state, "sent");

    skew += 61_000;
    const second = await runtime.outbox.flush(lead.id);
    assert.deepEqual(second.failed, [{ id, reason: "interrupt could not be confirmed; not resending" }]);
    assert.equal(ledger.getMessage(id)?.attempts, 1);
    assert.equal((await host.readTranscript(lead.hostSessionId)).filter((entry) => entry.text.includes("NEW")).length, 1);
  });

  it("does not fail an interrupt whose send timed out while the host was still taking it: it is confirmed when it shows up", async () => {
    const { host, ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, { ...spec, prompt: busy("OLD", 5_000) }, { role: "lead" });
    // Lệnh gửi hết hạn chờ ở phía này; host nhận tin đó muộn hơn một chút.
    const deliver = host.deliver.bind(host);
    let late: (() => Promise<unknown>) | null = null;
    host.deliver = async (id, delivery) => {
      late = () => deliver(id, delivery);
      throw new TroperoError({ category: "delivery_timeout", operation: "host.deliver", message: "The agent host did not answer in time." });
    };
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "interrupt", body: busy("NEW", 5_000), behavior: "interrupt" });
    host.deliver = deliver;
    assert.equal(ledger.getMessage(id)?.attempts, 1);

    const first = await runtime.outbox.flush(lead.id);
    assert.deepEqual([first.failed, first.deferred.map((entry) => entry.id)], [[], [id]]);
    await (late as unknown as () => Promise<unknown>)();
    await until(async () => (await runtime.outbox.flush(lead.id)).confirmed.includes(id) || ledger.getMessage(id)?.state === "confirmed", "the interrupt is confirmed");
    assert.equal(ledger.getMessage(id)?.attempts, 1);
    assert.equal((await host.readTranscript(lead.hostSessionId)).filter((entry) => entry.text.includes("NEW")).length, 1);
  });

  it("fails a message whose recipient is closed", async () => {
    const { ledger, runtime, deps, spec } = await setup();
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    ledger.closeSession(lead.id);
    const id = await runtime.outbox.send({ recipientId: lead.id, kind: "task", body: "x", behavior: "queue" });
    assert.equal(ledger.getMessage(id)?.state, "failed");
  });
});

describe("a queued message that no delivery ever gets a receipt for", () => {
  it("is sent the allowed number of times, is given its last grace period, and then fails", async () => {
    let now = 1_000_000;
    const clock: Clock = { now: () => now };
    const { host, ledger, runtime, deps, spec } = await setup({}, { clock, resendGraceMs: 1_000 });
    runtime.outbox.capDeliveries(3);
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    const agent = await createTrackedSession(deps, { ...spec, parentId: lead.hostSessionId }, { role: "agent", ownerId: lead.id, definition: "scout" });
    // Host nhận tin rồi làm rơi: phiên vẫn rảnh, và không lượt nào đọc tin.
    host.deliver = async () => ({ accepted: true });
    const id = await runtime.outbox.send({ recipientId: agent.id, kind: "result", body: reply("LOST"), behavior: "queue" });

    now += 1_001;
    assert.deepEqual((await runtime.outbox.flush()).resent, [id]);
    now += 2_001;
    assert.deepEqual((await runtime.outbox.flush()).resent, [id]);
    now += 3_999;
    assert.deepEqual((await runtime.outbox.flush()).failed, [], "the third delivery still has its grace period");
    now += 2;
    assert.deepEqual((await runtime.outbox.flush()).failed, [{ id, reason: "no receipt after 3 deliveries" }]);
    assert.deepEqual([ledger.getMessage(id)?.state, ledger.getMessage(id)?.attempts], ["failed", 3]);
    assert.deepEqual((await runtime.outbox.flush()).resent, [], "a failed message is not sent again");
  });

  it("is kept when it is for a Lead: tropero stops sending it, recognises it if a later turn read it after all, and sends it on once the Lead is allowed more deliveries", async () => {
    let now = 1_000_000;
    const clock: Clock = { now: () => now };
    const { host, ledger, runtime, deps, spec } = await setup({}, { clock, resendGraceMs: 1_000 });
    runtime.outbox.capDeliveries(2);
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    // Host nhận từng bản nhưng phiên chưa đọc bản nào: chúng nằm trong hàng đợi của host.
    const deliver = host.deliver.bind(host);
    const queued: Array<() => Promise<unknown>> = [];
    const sentAs: string[] = [];
    host.deliver = async (to, delivery) => {
      sentAs.push(delivery.messageId);
      queued.push(() => deliver(to, delivery));
      return { accepted: true };
    };
    const late = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("LATE"), behavior: "queue" });
    now += 1_001;
    assert.deepEqual((await runtime.outbox.flush()).resent, [late]);
    now += 2_001;
    assert.deepEqual((await runtime.outbox.flush()).stalled, [late]);
    assert.deepEqual([ledger.getMessage(late)?.state, ledger.getMessage(late)?.attempts], ["sent", 2], "the message keeps its id and is not failed");
    now += 60_000;
    assert.deepEqual((await runtime.outbox.flush()).resent, [], "and it is not sent a third time");

    // Phiên đọc muộn: một lượt xử lý bản đã xếp hàng. Tin được nhận ra bằng chính dấu của nó.
    await (queued[0] as () => Promise<unknown>)();
    await host.waitForTurn(lead.hostSessionId, 2_000);
    assert.deepEqual((await runtime.outbox.flush()).confirmed, [late]);

    // Tin thứ hai không bao giờ được đọc: nằm yên ở trần, rồi đi tiếp khi ghế được đếm lại, với id phía host chưa từng dùng.
    const lost = await runtime.outbox.send({ recipientId: lead.id, kind: "result", body: reply("LOST"), behavior: "queue" });
    now += 1_001;
    await runtime.outbox.flush();
    now += 2_001;
    assert.deepEqual((await runtime.outbox.flush()).stalled, [lost]);
    ledger.regrantDeliveries(lead.id);
    assert.deepEqual((await runtime.outbox.flush()).resent, [lost]);
    assert.deepEqual(sentAs.filter((id) => id.startsWith(lost)), [`${lost}.1`, `${lost}.2`, `${lost}.3`]);
    assert.deepEqual((await runtime.outbox.flush()).stalled, [], "the new deliveries have their own grace period");
  });
});

describe("a delivery that fails after it may have reached the host", () => {
  it("is tried again only after the grace period, and counts towards the allowed deliveries", async () => {
    let now = 1_000_000;
    const clock: Clock = { now: () => now };
    const { host, runtime, deps, spec } = await setup({}, { clock, resendGraceMs: 1_000 });
    runtime.outbox.capDeliveries(2);
    const lead = await createTrackedSession(deps, spec, { role: "lead" });
    const agent = await createTrackedSession(deps, { ...spec, parentId: lead.hostSessionId }, { role: "agent", ownerId: lead.id, definition: "scout" });
    let calls = 0;
    host.deliver = async () => {
      calls++;
      throw new TroperoError({ category: "host_unavailable", operation: "host.deliver", message: "The host answered too late." });
    };
    const id = await runtime.outbox.send({ recipientId: agent.id, kind: "result", body: reply("LATE"), behavior: "queue" });

    assert.deepEqual((await runtime.outbox.flush()).deferred, [{ id, reason: "the last delivery failed (The host answered too late.); waiting before the next one" }]);
    assert.equal(calls, 1, "a failing host is not asked again at once");
    now += 1_001;
    await runtime.outbox.flush();
    assert.equal(calls, 2);
    now += 2_001;
    assert.deepEqual((await runtime.outbox.flush()).failed, [{ id, reason: "no receipt after 2 deliveries" }]);
    assert.equal(calls, 2);
  });
});

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { asHostSessionId, isTroperoError, sleep, type HostSessionId } from "@tropero/core";
import { assistantText, type HostAdapter, type HostEvent, type SessionSpec, type TranscriptEntry } from "./adapter.ts";

export interface BusyTurn {
  prompt: string;
  /** Xong khi lượt chắc chắn đang ở giữa chừng. */
  started(): Promise<void>;
}

/** Phần khác nhau giữa các host khi chạy cùng một bộ hợp đồng. */
export interface ContractHarness {
  host: HostAdapter;
  provider: string;
  cwd: string;
  turnTimeoutMs: number;
  /** Khoảng lặng để khẳng định "không có gì xảy ra". */
  quietMs: number;
  replyPrompt(word: string): string;
  steerPrompt(word: string): string;
  /** Cấu hình phiên cần thêm để tạo lượt chạy lâu, và cách tạo lượt đó. */
  busySession(): { spec: Partial<SessionSpec>; busy(word: string): BusyTurn };
  /** Một thư mục khác `cwd`, ví dụ một worktree của cùng repo. `null`: bỏ qua ca phiên con ở thư mục riêng. */
  otherCwd: string | null;
  /** `null`: bỏ qua ca khởi động lại. */
  restartHost: (() => Promise<void>) | null;
  /**
   * Một host mà `host` đã đăng ký, nhìn từ chính nó: `host` gọi sang nó bằng `serverId` của nó. `null`: bỏ qua ca hai host.
   */
  peer: HostAdapter | null;
  /** Một thư mục chưa có workspace nào, mới ở mỗi lần gọi. */
  freshDirectory(): string;
  dispose(): Promise<void>;
}

export interface ContractOptions {
  skip?: string | false;
}

let messageCounter = 0;
const nextMessageId = (): string => `contract-${process.pid}-${Date.now().toString(36)}-${++messageCounter}`;

function record(host: HostAdapter) {
  const events: HostEvent[] = [];
  const off = host.subscribe((event) => events.push(event));
  return {
    events,
    off,
    turnEnds: (id: HostSessionId) =>
      events.filter((e): e is Extract<HostEvent, { type: "turn_ended" }> => e.type === "turn_ended" && e.sessionId === id),
  };
}

/** Thăm dò tới khi `probe` trả giá trị thật. Lỗi `host_unavailable` coi là "chưa". */
async function until<T>(probe: () => Promise<T | null | false | undefined>, timeoutMs: number, what: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      if (!(isTroperoError(error) && error.category === "host_unavailable")) throw error;
      lastError = error;
    }
    if (Date.now() >= deadline) {
      assert.fail(`Timed out after ${timeoutMs} ms waiting for: ${what}${lastError ? ` (last error: ${String(lastError)})` : ""}`);
    }
    await sleep(100);
  }
}

const userEntries = (entries: TranscriptEntry[], needle: string) =>
  entries.filter((entry) => entry.role === "user" && entry.text.includes(needle));

/** Bộ hợp đồng cho mọi HostAdapter. Mỗi ca khoá một hành vi đã đo ở giai đoạn 0. */
export function defineHostContract(name: string, setup: () => Promise<ContractHarness>, options: ContractOptions = {}): void {
  describe(`HostAdapter contract: ${name}`, { skip: options.skip ?? false }, () => {
    let h: ContractHarness;
    const created: HostSessionId[] = [];

    before(async () => {
      h = await setup();
    });

    after(async () => {
      for (const id of created) await h.host.terminate(id).catch(() => {});
      await h.dispose();
    });

    const create = async (spec: Partial<SessionSpec> = {}) => {
      const session = await h.host.createSession({ provider: h.provider, cwd: h.cwd, labels: { "tropero.test": "contract" }, ...spec });
      created.push(session.id);
      return session;
    };

    const replied = (id: HostSessionId, word: string) =>
      until(
        async () => {
          const transcript = await h.host.readTranscript(id);
          return assistantText(transcript).includes(word) ? transcript : null;
        },
        h.turnTimeoutMs,
        `reply ${word}`,
      );

    it("creates a session, runs the first turn and reads the reply back", async () => {
      const session = await create({ prompt: h.replyPrompt("PONG") });
      const wait = await h.host.waitForTurn(session.id, h.turnTimeoutMs);
      assert.equal(wait.status, "idle");
      assert.match(wait.lastMessage ?? "", /PONG/);
      assert.match(assistantText(await h.host.readLastTurn(session.id)), /PONG/);
      const fresh = await h.host.getSession(session.id);
      assert.equal(fresh?.status, "idle");
      assert.equal(fresh?.archived, false);
      assert.ok((await h.host.listSessions()).some((s) => s.id === session.id));
    });

    it("returns null for a session that does not exist", async () => {
      assert.equal(await h.host.getSession(asHostSessionId("00000000-0000-4000-8000-000000000000")), null);
    });

    it("lists the models a provider can run, the one in use among them", async () => {
      const [family = "", ...rest] = h.provider.split("/");
      const model = rest.join("/");
      const models = await h.host.listModels(family);
      assert.ok(
        models.some((candidate) => candidate.id === model || candidate.aliases.includes(model)),
        `${model} is not among: ${models.map((candidate) => candidate.id).join(", ")}`,
      );
    });

    it("links a child to its parent and does not wake the parent when the child finishes", async () => {
      const parent = await create({ prompt: h.replyPrompt("PARENT") });
      await h.host.waitForTurn(parent.id, h.turnTimeoutMs);
      const child = await create({ parentId: parent.id, prompt: h.replyPrompt("CHILD") });
      assert.equal((await h.host.waitForTurn(child.id, h.turnTimeoutMs)).status, "idle");
      const fresh = await h.host.getSession(child.id);
      assert.equal(fresh?.parentId, parent.id);
      assert.equal(fresh?.workspaceId, (await h.host.getSession(parent.id))?.workspaceId);
      await sleep(h.quietMs);
      const transcript = await h.host.readTranscript(parent.id);
      assert.equal(transcript.filter((entry) => entry.role === "user").length, 1, "the parent must not receive any extra message");
    });

    it("creates a root session inside an existing workspace when asked, also after the sessions in it were stopped, and refuses a workspace it cannot use", async () => {
      const first = await create({ prompt: h.replyPrompt("FIRST") });
      await h.host.waitForTurn(first.id, h.turnTimeoutMs);
      const workspaceId = first.workspaceId as string;
      assert.ok(workspaceId, "a root session has a workspace");

      const second = await create({ workspaceId, prompt: h.replyPrompt("SECOND") });
      assert.equal((await h.host.waitForTurn(second.id, h.turnTimeoutMs)).status, "idle");
      const fresh = await h.host.getSession(second.id);
      assert.deepEqual([fresh?.workspaceId, fresh?.parentId, fresh?.cwd], [workspaceId, null, first.cwd]);

      await h.host.terminate(first.id);
      await h.host.terminate(second.id);
      const third = await create({ workspaceId, prompt: h.replyPrompt("THIRD") });
      assert.equal((await h.host.waitForTurn(third.id, h.turnTimeoutMs)).status, "idle");
      assert.equal((await h.host.getSession(third.id))?.workspaceId, workspaceId);

      await assert.rejects(create({ workspaceId: "ws_does_not_exist", prompt: h.replyPrompt("NEVER") }), (error: unknown) => isTroperoError(error) && error.category === "target_not_found");
      await assert.rejects(create({ workspaceId, parentId: third.id }), (error: unknown) => isTroperoError(error) && error.category === "invalid_request");
    });

    it("renames a workspace and lists it under its new name, with its directory", async () => {
      const session = await create({ prompt: h.replyPrompt("NAMED") });
      await h.host.waitForTurn(session.id, h.turnTimeoutMs);
      const title = `contract · ${nextMessageId()}`;
      await h.host.renameWorkspace(session.workspaceId as string, title);
      const listed = (await h.host.listWorkspaces()).filter((workspace) => workspace.id === session.workspaceId);
      assert.deepEqual(
        listed.map((workspace) => [workspace.title, workspace.directory]),
        [[title, session.cwd]],
      );
      const project = listed[0]?.project;
      assert.ok(project?.id && project.name && project.root && project.kind && listed[0]?.kind, "the workspace says which project it belongs to");
      assert.deepEqual(
        (await h.host.listProjects()).filter((candidate) => candidate.id === project.id),
        [project],
        "the project is listed, as the workspace describes it",
      );
      await assert.rejects(h.host.renameWorkspace("ws_does_not_exist", "Nothing"), (error: unknown) => isTroperoError(error) && error.category === "target_not_found");
    });

    it("opens a workspace that has no session at a directory, and gives that same workspace when asked again", async () => {
      const directory = h.freshDirectory();
      const opened = await h.host.openWorkspace(directory, "contract · notes");
      assert.deepEqual([opened.directory, opened.notes], [directory, {}]);
      await h.host.patchWorkspace(opened.id, { "contract.kept": 1 });
      assert.deepEqual(await h.host.openWorkspace(directory, "contract · notes"), { id: opened.id, directory, notes: { "contract.kept": 1 } });
      assert.deepEqual(
        (await h.host.listWorkspaces()).filter((workspace) => workspace.id === opened.id).map((workspace) => [workspace.title, workspace.directory]),
        [["contract · notes", directory]],
      );
      assert.ok(!(await h.host.listSessions()).some((session) => session.workspaceId === opened.id), "no session was started for it");
    });

    it("keeps notes on a workspace key by key: a patch replaces the keys it names, removes those it sets to null, and leaves the rest", async () => {
      const { id, directory } = await h.host.openWorkspace(h.freshDirectory(), "contract · notes");
      const key = `contract.${nextMessageId()}`;
      await h.host.patchWorkspace(id, { [key]: { n: 1, list: ["a"] }, "contract.other": "kept", "contract.gone": true });
      // Hai lời vá cùng lúc trên hai khoá khác nhau: không bên nào mất gì.
      await Promise.all([h.host.patchWorkspace(id, { [key]: { n: 2 }, "contract.gone": null }), h.host.patchWorkspace(id, { "contract.also": [1, 2] })]);
      const notes = { [key]: { n: 2 }, "contract.other": "kept", "contract.also": [1, 2] };
      assert.deepEqual(await h.host.readWorkspace(id), { id, directory, notes });
      assert.deepEqual(await h.host.findWorkspaces(key), [{ id, directory, notes }]);
      assert.deepEqual(await h.host.findWorkspaces(`${key}.absent`), []);
      assert.equal(await h.host.readWorkspace("ws_does_not_exist"), null);
      await assert.rejects(h.host.patchWorkspace("ws_does_not_exist", { [key]: 1 }), (error: unknown) => isTroperoError(error) && error.category === "target_not_found");
    });

    it("says which host it is, and reads and patches a workspace of a host it has registered", async (t) => {
      const own = await h.host.directory();
      assert.match(own.self.serverId, /\S/);
      assert.deepEqual(await h.host.directory(), own, "it is the same host when asked again");
      await assert.rejects(h.host.readWorkspace("ws_any", "srv_not_registered"), (error: unknown) => isTroperoError(error) && error.category === "target_not_found");
      if (!h.peer) return t.skip("the harness has no second host");
      const there = (await h.peer.directory()).self.serverId;
      assert.notEqual(there, own.self.serverId);
      assert.deepEqual(own.hosts.filter((host) => host.serverId === there).map((host) => host.online), [true]);
      assert.ok(!(await h.peer.directory()).hosts.some((host) => host.serverId === own.self.serverId), "the other host has no way back");

      const { id, directory } = await h.peer.openWorkspace(h.freshDirectory(), "contract · notes");
      const key = `contract.${nextMessageId()}`;
      await h.peer.patchWorkspace(id, { [key]: "written there" });
      await h.host.patchWorkspace(id, { [`${key}.across`]: { from: "here" } }, there);
      const notes = { [key]: "written there", [`${key}.across`]: { from: "here" } };
      assert.deepEqual(await h.host.readWorkspace(id, there), { id, directory, notes });
      assert.deepEqual(await h.peer.readWorkspace(id), { id, directory, notes }, "the other host sees what was written across");
      assert.deepEqual(await h.host.findWorkspaces(`${key}.across`, there), [{ id, directory, notes }]);
      assert.equal(await h.host.readWorkspace(id), null, "a workspace of the other host is not one of this host");
      assert.equal(await h.host.readWorkspace("ws_does_not_exist", there), null);
    });

    it("runs a child in the directory it was given when its parent works in another one, and keeps the link to the parent", async (t) => {
      if (!h.otherCwd) return t.skip("the harness has no second directory");
      const parent = await create({ prompt: h.replyPrompt("PARENT") });
      await h.host.waitForTurn(parent.id, h.turnTimeoutMs);
      const child = await create({ parentId: parent.id, cwd: h.otherCwd, prompt: h.replyPrompt("APART") });
      assert.equal((await h.host.waitForTurn(child.id, h.turnTimeoutMs)).status, "idle");
      const fresh = await h.host.getSession(child.id);
      assert.deepEqual([fresh?.cwd, fresh?.parentId], [h.otherCwd, parent.id]);
      assert.equal((await h.host.listSessions()).find((session) => session.id === child.id)?.cwd, h.otherCwd);
    });

    it("progress mark: the same while nothing happens, different once the agent has done more", async () => {
      const session = await create({ prompt: h.replyPrompt("ONE") });
      await h.host.waitForTurn(session.id, h.turnTimeoutMs);
      await replied(session.id, "ONE");
      await sleep(h.quietMs);
      const first = await h.host.progressMark(session.id);
      assert.notEqual(first, null);
      assert.equal(await h.host.progressMark(session.id), first);
      await h.host.deliver(session.id, { messageId: `mark-${session.id}`, text: h.replyPrompt("TWO"), behavior: "queue" });
      await replied(session.id, "TWO");
      assert.notEqual(await h.host.progressMark(session.id), first);
    });

    it("queue does not cut the running turn, and a repeated messageId is delivered once", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const rec = record(h.host);
      try {
        const first = busy("FIRSTDONE");
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: first.prompt, behavior: "queue" });
        await first.started();
        const messageId = nextMessageId();
        const text = h.replyPrompt("ALPHA");
        await h.host.deliver(session.id, { messageId, text, behavior: "queue" }, { timeoutMs: 5_000 });
        // Lệnh gửi lại có thể treo tới khi tin gốc được giao, nên chỉ chờ ngắn.
        await h.host.deliver(session.id, { messageId, text, behavior: "queue" }, { timeoutMs: 1_500 });
        const transcript = await replied(session.id, "ALPHA");
        const reply = assistantText(transcript);
        assert.ok(reply.includes("FIRSTDONE"), "the first turn must run to completion");
        assert.ok(reply.indexOf("FIRSTDONE") < reply.indexOf("ALPHA"), "the queued message must arrive after the first turn");
        assert.equal(rec.turnEnds(session.id).filter((e) => e.outcome.kind === "canceled").length, 0);
        assert.equal(userEntries(transcript, "ALPHA").length, 1, "a repeated messageId must be delivered once");
      } finally {
        rec.off();
      }
    });

    it("steer joins the running turn without canceling it", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const rec = record(h.host);
      try {
        const turn = busy("SECONDDONE");
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
        await turn.started();
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.steerPrompt("STEERED"), behavior: "steer" });
        await until(async () => rec.turnEnds(session.id).length > 0, h.turnTimeoutMs, "a turn_ended event");
        assert.deepEqual(rec.turnEnds(session.id).map((e) => e.outcome.kind), ["completed"]);
        const reply = assistantText(await h.host.readLastTurn(session.id));
        assert.match(reply, /SECONDDONE/);
        assert.match(reply, /STEERED/);
      } finally {
        rec.off();
      }
    });

    it("interrupt cancels the running turn and starts a new one", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const rec = record(h.host);
      try {
        const turn = busy("NEVERREACHED");
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
        await turn.started();
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("INTERRUPTED"), behavior: "interrupt" });
        const transcript = await replied(session.id, "INTERRUPTED");
        assert.ok(rec.turnEnds(session.id).some((e) => e.outcome.kind === "canceled"), "a canceled turn_ended event is required");
        assert.ok(!assistantText(transcript).includes("NEVERREACHED"), "the interrupted turn must not complete");
      } finally {
        rec.off();
      }
    });

    // Lệnh dừng của người (D102) dựa vào điều này: huỷ lượt xong thì không gì tự chạy tiếp, kể cả tin đang xếp hàng trên host.
    it("a message queued behind a cancelled turn starts no turn by itself: it is read with the next message, before it", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const turn = busy("NEVERREACHED");
      await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
      await turn.started();
      await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("QUEUEDONE"), behavior: "queue" });
      await h.host.cancelTurn(session.id);
      await until(async () => (await h.host.getSession(session.id))?.status === "idle", 30_000, "the session to become idle");
      await sleep(h.quietMs);
      assert.equal((await h.host.getSession(session.id))?.status, "idle");
      assert.ok(!assistantText(await h.host.readTranscript(session.id)).includes("QUEUEDONE"), "the queued message must not run on its own");

      await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("LATER"), behavior: "queue" });
      // Model trả lời câu nào trong hai câu là việc của model; điều được ghim là thứ tự hai tin trong transcript.
      const users = async () => (await h.host.readTranscript(session.id)).filter((entry) => entry.role === "user").map((entry) => (/QUEUEDONE|LATER/.exec(entry.text) ?? ["other"])[0]);
      await until(async () => (await users()).includes("LATER"), h.turnTimeoutMs, "the next message to be read");
      assert.deepEqual((await users()).slice(-2), ["QUEUEDONE", "LATER"]);
      await h.host.waitForTurn(session.id, h.turnTimeoutMs);
    });

    it("cancelTurn cancels the turn but keeps the session usable", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const rec = record(h.host);
      try {
        const turn = busy("NEVERREACHED");
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
        await turn.started();
        await h.host.cancelTurn(session.id);
        await until(async () => rec.turnEnds(session.id).some((e) => e.outcome.kind === "canceled"), 30_000, "a canceled turn_ended event");
        await until(async () => (await h.host.getSession(session.id))?.status === "idle", 30_000, "the session to become idle");
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("ALIVE"), behavior: "queue" });
        await replied(session.id, "ALIVE");
      } finally {
        rec.off();
      }
    });

    it("terminate stops a running session and removes it from the list", async () => {
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const turn = busy("NEVERREACHED");
      await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
      await turn.started();
      await h.host.terminate(session.id);
      const fresh = await until(
        async () => {
          const s = await h.host.getSession(session.id);
          return s && s.archived && s.status === "closed" ? s : null;
        },
        30_000,
        "the session to become closed and archived",
      );
      assert.equal(fresh.archived, true);
      assert.ok(!(await h.host.listSessions()).some((s) => s.id === session.id));
    });

    it("terminate also stops the sessions started under it, except one that was detached first", async () => {
      const { spec, busy } = h.busySession();
      const parent = await create({ prompt: h.replyPrompt("PARENT") });
      await h.host.waitForTurn(parent.id, h.turnTimeoutMs);
      const [bound, freed] = [await create({ ...spec, parentId: parent.id }), await create({ ...spec, parentId: parent.id })];
      const turns = [busy("NEVERREACHED"), busy("FREED")];
      for (const [i, child] of [bound, freed].entries()) {
        await h.host.deliver(child.id, { messageId: nextMessageId(), text: turns[i]?.prompt as string, behavior: "queue" });
        await turns[i]?.started();
      }

      await h.host.detach(freed.id);
      assert.equal((await h.host.getSession(freed.id))?.parentId, null);
      await h.host.terminate(parent.id);
      await until(async () => (await h.host.getSession(bound.id))?.archived === true, 30_000, "the child still linked to the parent to be stopped with it");
      assert.equal((await h.host.getSession(freed.id))?.archived, false, "the detached child is left alone");
      await replied(freed.id, "FREED");
    });

    it("a terminated session comes back when it receives a message, with its history intact", async () => {
      const session = await create({ prompt: h.replyPrompt("FIRSTLIFE") });
      await h.host.waitForTurn(session.id, h.turnTimeoutMs);
      await h.host.terminate(session.id);
      await until(async () => (await h.host.getSession(session.id))?.archived === true, 30_000, "the session to be archived");

      await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("SECONDLIFE"), behavior: "queue" });
      const transcript = await replied(session.id, "SECONDLIFE");
      assert.match(assistantText(transcript), /FIRSTLIFE/, "the earlier turn is still in the transcript");
      const fresh = await until(
        async () => {
          const s = await h.host.getSession(session.id);
          return s && !s.archived && s.status === "idle" ? s : null;
        },
        h.turnTimeoutMs,
        "the session to be open and idle again",
      );
      assert.equal(fresh.archived, false);
      assert.ok((await h.host.listSessions()).some((s) => s.id === session.id), "it is listed again");
    });

    it("host restart: the running turn is never reported completed, and the session resumes", async (t) => {
      if (!h.restartHost) return t.skip("the harness cannot restart the host");
      const { spec, busy } = h.busySession();
      const session = await create(spec);
      const turn = busy("NEVERREACHED");
      await h.host.deliver(session.id, { messageId: nextMessageId(), text: turn.prompt, behavior: "queue" });
      await turn.started();
      const rec = record(h.host);
      try {
        await h.restartHost();
        await until(async () => h.host.isConnected(), 60_000, "the connection to come back");
        const fresh = await until(async () => h.host.getSession(session.id), 60_000, "the session to be readable again");
        assert.equal(fresh.status, "closed");
        // Claude không phát sự kiện nào; Pi báo `failed`. Điều cấm là báo `completed`.
        assert.ok(!rec.turnEnds(session.id).some((e) => e.outcome.kind === "completed"), "a killed turn must not be reported completed");
        const connection = rec.events.filter((e) => e.type === "connection").map((e) => e.state);
        assert.deepEqual(connection.slice(0, 2), ["disconnected", "connected"]);
        await h.host.deliver(session.id, { messageId: nextMessageId(), text: h.replyPrompt("BACKAGAIN"), behavior: "queue" });
        const transcript = await replied(session.id, "BACKAGAIN");
        assert.ok(!assistantText(transcript).includes("NEVERREACHED"));
      } finally {
        rec.off();
      }
    });
  });
}

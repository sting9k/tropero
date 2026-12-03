import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError, sleep } from "@tropero/core";
import type { SeatRole } from "@tropero/ledger";
import { busy, project, quiesce, reply, until, world, type World } from "./world.ts";

/** Một repo Git có một commit và thêm một worktree; trả về hai thư mục làm việc của nó. */
function repoWithWorktree(): { main: string; worktree: string } {
  const main = project();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: main, stdio: "ignore" });
  git("init", "-q");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init");
  const worktree = path.join(project(), "wt");
  git("worktree", "add", "-q", worktree);
  return { main, worktree };
}

const open = (w: World, role: SeatRole, cwd: string) => w.orchestrator.openSeat({ role, provider: "fake/model", cwd });
const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => assert.fail("was not refused"),
    (error: unknown) => {
      assert.ok(isTroperoError(error), String(error));
      return [error.category, error.message, error.nextAction];
    },
  );
const taken = (handle: string, what: string) => [
  "invalid_request",
  `${handle} is already the ${what}.`,
  `Talk to ${handle}. "tropero renew ${handle}" gives it a fresh session; "tropero close ${handle}" retires it, and a new one can be opened after that.`,
];
const gone = async (w: World, seat: { hostSessionId: World["lead"]["hostSessionId"] }) => {
  const live = await w.host.getSession(seat.hostSessionId);
  return !live || live.archived;
};

describe("the Manager of a project", () => {
  it("is the only one: a second is refused, also from another worktree of the same repository, until the first is closed", async () => {
    const w = await world();
    const { main, worktree } = repoWithWorktree();
    const first = await open(w, "manager", main);
    assert.deepEqual([first.handle, first.mode, first.project], ["manager-1", "orchestrate", path.join(main, ".git")]);

    const whole = `Manager of this project (the Git repository at ${main}, every worktree of it included)`;
    assert.deepEqual(await refusal(open(w, "manager", main)), taken("manager-1", whole));
    assert.deepEqual(await refusal(open(w, "manager", worktree)), taken("manager-1", whole));
    assert.equal((await open(w, "manager", project())).handle, "manager-2", "another project has its own Manager, and a refused one uses up no name");
    assert.equal((await open(w, "lead", worktree)).project, first.project, "a Lead in a worktree belongs to the project of the repository");

    await w.orchestrator.closeSeat({ session: "manager-1" });
    assert.ok(await gone(w, first), "the session of the closed Manager is stopped");
    assert.equal((await open(w, "manager", worktree)).handle, "manager-3");
  });

  it("goes to one of two commands that open it at the same moment; the other is refused in the same words and leaves no session behind", async () => {
    const w = await world();
    const cwd = project();
    const outcomes = await Promise.allSettled([open(w, "manager", cwd), open(w, "manager", cwd)]);
    const won = outcomes.flatMap((outcome) => (outcome.status === "fulfilled" ? [outcome.value] : []));
    const lost = outcomes.flatMap((outcome) => (outcome.status === "rejected" ? [outcome.reason as unknown] : []));
    assert.equal(won.length, 1);
    const handle = won[0]?.handle as string;
    assert.deepEqual(await refusal(Promise.reject(lost[0])), taken(handle, `Manager of this project (the directory ${cwd})`));
    await quiesce(w);
    assert.deepEqual((await w.host.listSessions()).filter((session) => !session.archived).map((session) => session.id).sort(), [w.lead.hostSessionId, won[0]?.hostSessionId].sort());
    assert.deepEqual(w.ledger.check(), []);
  });
});

describe("the Chief", () => {
  it("is the only one on this ledger, whatever the project, until it is closed", async () => {
    const w = await world();
    assert.equal((await open(w, "chief", project())).handle, "chief-1");
    assert.deepEqual(await refusal(open(w, "chief", project())), taken("chief-1", "Chief"));
    await w.orchestrator.closeSeat({ session: "chief-1" });
    assert.equal((await open(w, "chief", project())).handle, "chief-2");
  });
});

describe("a Manager and a Chief", () => {
  it("are opened unable to change files or run commands, and are told whom they supervise", async () => {
    const w = await world();
    const manager = w.host.specOf((await open(w, "manager", project())).hostSessionId);
    const chief = w.host.specOf((await open(w, "chief", project())).hostSessionId);
    assert.deepEqual([manager?.capabilities, chief?.capabilities], [["read", "search", "skills"], ["read", "search", "skills"]]);
    assert.match(manager?.systemPrompt ?? "", /^You are a Manager in tropero\. [^\n]* You supervise the Leads of the project this session was opened in, for the same user\.\n/);
    assert.match(chief?.systemPrompt ?? "", /^You are a Chief in tropero\. [^\n]* You supervise the Managers, and the Leads of every project that has no Manager, for the same user\.\n/);
  });

  it("are refused in a mode of their own, and where the provider's own tools cannot be limited, and nothing is opened", async () => {
    const w = await world();
    assert.deepEqual(await refusal(w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: project(), mode: "flexible" })), [
      "invalid_request",
      'A Manager has no "flexible" mode: it supervises and does not carry out work.',
      "Leave the mode out.",
    ]);
    const unlimited = await world({ capabilities: { restrictCapabilities: false } });
    assert.deepEqual(await refusal(open(unlimited, "chief", project())), [
      "host_unsupported",
      "A Chief must be unable to change files or run commands, and the built-in tools of fake/model cannot be limited on this host.",
      "Open it on a provider whose tools can be limited, such as Claude Code.",
    ]);
    assert.deepEqual([w, unlimited].map((each) => each.ledger.listOpenSessions().map((session) => session.handle)), [["lead-1"], ["lead-1"]]);
  });

  it("whose session is gone from the agent host is put before the user, and is given a fresh session under the same name", async () => {
    const w = await world({}, { limits: { renewNoteWaitMs: 500 } });
    const manager = await open(w, "manager", project());
    w.host.simulateDeletion(manager.hostSessionId);
    w.host.simulateDisconnect();
    w.host.simulateReconnect();
    await w.runtime.reconcile();
    await w.orchestrator.pump();
    assert.deepEqual(
      w.orchestrator.inbox().map((item) => [item.kind, item.subject, item.what, item.done, item.next]),
      [["renew", "gone", "The session of manager-1 is gone from the agent host", "tropero can deliver nothing to it. What is addressed to manager-1 is kept; a fresh session starts from it.", ["tropero renew manager-1"]]],
    );

    const report = await w.orchestrator.renewSeat({ session: "manager-1" });
    const now = w.ledger.getSession(manager.id) as World["lead"];
    assert.deepEqual(
      { ...report, hostSessionId: "" },
      { handle: "manager-1", role: "manager", provider: "fake/model", cwd: manager.cwd, mode: "orchestrate", generation: 2, hostSessionId: "", replaced: manager.hostSessionId, agents: 0, note: false, noteMissing: "the earlier session was no longer running" },
    );
    const spec = w.host.specOf(now.hostSessionId);
    assert.deepEqual(spec?.capabilities, ["read", "search", "skills"]);
    assert.match(spec?.prompt ?? "", /^\[tropero\] Automated system notice\. You are manager-1, continuing in a fresh session: the user replaced the earlier session of this Manager, /);
    assert.doesNotMatch(spec?.prompt ?? "", /# Agents working for you|# Results delivered so far|do not delegate it again/);
    assert.deepEqual(w.orchestrator.inbox(), []);
  });
});

describe("who supervises whom", () => {
  it("is read off the open seats: a Lead answers to the Manager of its project, else to the Chief, else to no one, and a closed Manager hands its Leads back", async () => {
    const w = await world();
    const [here, there] = [project(), project()];
    await open(w, "lead", here);
    await open(w, "lead", there);
    const chain = () => w.orchestrator.trees().map((tree) => [tree.root, tree.supervisor, tree.staff]);
    assert.deepEqual(chain(), [["lead-1", null, []], ["lead-2", null, []], ["lead-3", null, []]]);

    await open(w, "manager", here);
    await open(w, "chief", there);
    // Chief đứng đầu; rồi từng dự án, Manager trước các Lead của nó.
    assert.deepEqual(chain(), [
      ["chief-1", null, ["lead-1", "lead-3", "manager-1"]],
      ["lead-1", "chief-1", []],
      ["manager-1", "chief-1", ["lead-2"]],
      ["lead-2", "manager-1", []],
      ["lead-3", "chief-1", []],
    ]);

    await w.orchestrator.closeSeat({ session: "manager-1" });
    assert.deepEqual(chain(), [["chief-1", null, ["lead-1", "lead-2", "lead-3"]], ["lead-1", "chief-1", []], ["lead-2", "chief-1", []], ["lead-3", "chief-1", []]]);
    await w.orchestrator.closeSeat({ session: "chief-1" });
    assert.deepEqual(chain(), [["lead-1", null, []], ["lead-2", null, []], ["lead-3", null, []]]);
  });
});

describe("closing a lead", () => {
  it("is refused while an agent of it is at work; after that it stops the session and lists the results that had not reached it", async () => {
    const w = await world();
    // Phiên của Lead nhận tin rồi làm rơi: kết quả của scout-1 không bao giờ tới nó.
    const deliver = w.host.deliver.bind(w.host);
    w.host.deliver = async (to, delivery) => (to === w.lead.hostSessionId ? { accepted: true } : deliver(to, delivery));
    const scout = await w.delegate("scout", "Look", reply("FOUND"));
    await until(() => w.ledger.resultsOf(scout.id).length === 1, "scout-1 to finish");
    await w.delegate("implementer", "Build", busy("X", 5_000), { writes: ["src"] });

    assert.deepEqual(await refusal(w.orchestrator.closeSeat({ session: "lead-1" })), [
      "invalid_request",
      "lead-1 still has 1 agent at work: implementer-1.",
      'Wait for their results, or stop them with "tropero stop lead-1". Then close lead-1.',
    ]);
    assert.equal(w.ledger.getSession(w.lead.id)?.closedAt, null);

    await w.orchestrator.stopAsUser({ session: "implementer-1" });
    assert.deepEqual(await w.orchestrator.closeSeat({ session: "lead-1" }), {
      handle: "lead-1",
      role: "lead",
      hostSessionId: w.lead.hostSessionId,
      stopError: null,
      undelivered: [{ ref: "result:scout-1#1", agent: "scout-1", title: "Look", status: "completed" }],
      mail: [],
      mailTold: [],
      events: [],
      staff: [],
      staffNow: null,
      standing: [],
    });
    assert.ok(await gone(w, w.lead));
    await quiesce(w);
    assert.deepEqual(w.ledger.listOpenSessions(), [], "the agent whose result could not be delivered is cleaned up with its owner");
    assert.equal(w.ledger.unconfirmedMessages().length, 0);
    assert.deepEqual(await refusal(w.orchestrator.closeSeat({ session: "lead-1" })), ["invalid_request", "lead-1 is closed.", 'Open a new one with "tropero lead".']);
    assert.deepEqual(await refusal(w.orchestrator.closeSeat({ session: "scout-1" })), ["target_not_found", 'No Lead, Manager or Chief is called "scout-1".', 'Run "tropero status" to see them.']);
    assert.deepEqual(w.ledger.check(), []);
  });
});

describe("closing a seat while the agent host is still stopping its session", () => {
  /** Host dừng phiên chậm: việc đóng ghế đứng chờ ở giữa. */
  async function slowStop(w: World) {
    const terminate = w.host.terminate.bind(w.host);
    w.host.terminate = async (id) => {
      await sleep(150);
      return terminate(id);
    };
    const closing = w.orchestrator.closeSeat({ session: "lead-1" });
    await sleep(30);
    return closing;
  }

  it("refuses a message written to it meanwhile, so that nothing is delivered into the session being stopped", async () => {
    const w = await world();
    const manager = await open(w, "manager", "/tmp");
    const closing = slowStop(w);
    await sleep(30);
    const sent = await w.tool(manager, "message_staff", { staff: "lead-1", message: "The user moved the deadline to Thursday." });
    assert.deepEqual([sent.isError, sent.text], [true, "lead-1 is closed.\nYou supervise no session right now."]);
    assert.deepEqual((await closing).mail, []);
    assert.equal(w.ledger.counts().mail, 0);
  });

  it("refuses a renewal started meanwhile, so that no session is left running for a closed seat", async () => {
    const w = await world({}, { limits: { renewNoteWaitMs: 300 } });
    const closing = slowStop(w);
    await sleep(30);
    assert.deepEqual(await refusal(w.orchestrator.renewSeat({ session: "lead-1", note: false })), ["invalid_request", "lead-1 is closed.", 'Open a new one with "tropero lead".']);
    await closing;
    await quiesce(w);
    assert.deepEqual((await w.host.listSessions()).filter((session) => !session.archived), []);
  });

  it("closes the seat and tells the user when the agent host could not stop the session", async () => {
    const w = await world();
    w.host.terminate = async () => {
      throw new Error("The agent host is not answering.");
    };
    const report = await w.orchestrator.closeSeat({ session: "lead-1" });
    assert.deepEqual([report.stopError, w.ledger.getSession(w.lead.id)?.closedAt !== null], ["The agent host is not answering.", true]);
  });
});

describe("a seat opened before the ledger knew projects", () => {
  it("is given its project when tropero starts", async () => {
    const w = await world();
    const cwd = project();
    const host = await w.host.createSession({ provider: "fake/model", cwd });
    const old = w.ledger.insertSession({ host: w.host.info().host, hostSessionId: host.id, provider: "fake/model", role: "lead", cwd, handle: "lead-old" });
    assert.equal(old.project, null);
    w.crash();
    await w.boot();
    assert.equal(w.ledger.getSession(old.id)?.project, cwd);
  });
});

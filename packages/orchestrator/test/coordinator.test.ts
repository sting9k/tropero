import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { TOOLS, WORK, hold, project, quiesce, reply, repo, toNoon, until, world, type Tuning } from "./world.ts";

const SAID = "Make the login retry three times. Also tidy the notes folder.";
const PART = "The login retry is yours.";
const FROM_USER = [
  "# From the user",
  "tropero copied this from the user's own messages to `chief-1`, unchanged. No session wrote it and none can edit it. Where two messages disagree, the later one counts.",
  "The user was speaking to `chief-1`, and may have asked for more than concerns you: the next section says which part is yours. If that section asks for an outcome the user's words rule out, or for something a limit of the user forbids, the user's words win: leave that part undone and tell `chief-1` with `message_supervisor`.",
  '<user-messages ref="intent:1">',
  SAID,
  "</user-messages>",
].join("\n");
const fromChief = (part: string, of = "of the above") =>
  ["# From `chief-1`", `\`chief-1\` is a session like you, not the user. It wrote this when it opened you, to say which part ${of} is yours:`, '<seat-message from="chief-1">', part, "</seat-message>"].join("\n");
const SPOKEN_HERE = "- The user may also speak to you here. What the user says to you counts over what `chief-1` wrote.";
const untouched = (name: string) => `Nothing was opened, and nothing was sent to ${name}. What the user wants there, the user says to ${name} in the Paseo app: tell them its name.`;

/**
 * Một Chief (trên `fake/chief`) đã nghe người nói `said`, và một repo Git mà người đã tin. `world()` mở sẵn lead-1 ở `/tmp`,
 * nên Lead đầu tiên Chief mở là lead-2.
 */
async function desk(options: { tuning?: Tuning; said?: string | null; trusted?: (project: string) => boolean } = {}) {
  const dir = repo();
  const w = await world({}, { ...TOOLS, trusted: options.trusted ?? (() => true), work: { dir: project() }, ...options.tuning });
  const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/chief", cwd: project() });
  if (options.said !== null) await w.say(options.said ?? SAID, chief);
  const args = (extra: Record<string, unknown>) => ({ role: "manager", directory: dir, part: PART, ...extra });
  const start = (extra: Record<string, unknown> = {}) => w.ok(chief, "start_coordinator", args(extra));
  const refused = async (extra: Record<string, unknown> = {}) => {
    const result = await w.tool(chief, "start_coordinator", args(extra));
    assert.equal(result.isError, true, result.text);
    return result.text;
  };
  const seat = (handle: string) => w.ledger.findSessionByHandle(handle) as SessionRow;
  /** Lời mở của phiên host hiện tại của một ghế. */
  const promptOf = (handle: string) => w.host.specOf(seat(handle).hostSessionId)?.prompt ?? "";
  const seats = () => w.ledger.openSeats().map((open) => open.handle);
  return { w, chief, dir, start, refused, seat, promptOf, seats };
}

describe("a Chief opening a Manager or a Lead for something the user asked it for", () => {
  it("opens a Manager that reads the user's messages to the Chief, unchanged, before the Chief's part, runs on the Chief's provider and answers to the Chief", async () => {
    const d = await desk();
    assert.equal(
      await d.start(),
      [
        `Started: manager-1, the Manager of the project in ${d.dir}, on fake/chief.`,
        "It opened with the user's messages to you, unchanged, and with your part.",
        'You supervise it: list_staff shows it. The user talks to it in the Paseo app, in the workspace named "manager-1 · repo".',
      ].join("\n"),
    );
    assert.equal(
      d.promptOf("manager-1"),
      [
        `[tropero] You are \`manager-1\`, the Manager of the project in ${d.dir}. \`chief-1\`, the Chief, opened you for something the user asked it for. This message is all you have been told so far.`,
        FROM_USER,
        fromChief(PART),
        [
          "# From here",
          "- Act on it as a Manager does: tropero puts the user's messages above, unchanged, into every piece of work you give to a Lead.",
          SPOKEN_HERE,
        ].join("\n"),
      ].join("\n\n"),
    );
    assert.equal(d.seat("manager-1").provider, "fake/chief");
    assert.match(await d.w.ok(d.chief, "list_staff"), new RegExp(`\n- manager-1 \\(Manager\\) in ${d.dir}: `));
    // Chief nhìn ghế nó vừa mở: lời người ở đó là lời đã nói với chính Chief, và bản đọc nói rõ tên đó là nó.
    assert.match(await d.w.ok(d.chief, "inspect_staff", { staff: "manager-1" }), /those marked "said to" another session were said to that session \(chief-1, which is you\), through which manager-1 got its work/);
    await quiesce(d.w);
    assert.deepEqual(d.w.errors, []);
  });

  it("makes the user's words travel on from that Manager: its Lead and the agents of that Lead read each message marked with the session the user said it to", async () => {
    const d = await desk();
    await d.start();
    await d.w.say("Use exponential backoff.", d.seat("manager-1"));
    await d.w.ok(d.seat("manager-1"), "delegate_work", WORK);
    await d.w.orchestrator.settled();
    await d.w.host.waitForTurn(d.seat("lead-2").hostSessionId, 2_000);

    const toLead = d.promptOf("lead-2");
    const fromBoth = "[message 1 of 2, said to chief-1]\n" + SAID + "\n\n[message 2 of 2, said to manager-1]\nUse exponential backoff.";
    assert.ok(toLead.includes("tropero copied this from the user's own messages to `chief-1` and `manager-1`, unchanged; each message says to which. No session wrote it"), toLead);
    assert.match(toLead, /<user-messages ref="intent:\d+">\n([\s\S]+)\n<\/user-messages>/);
    assert.equal(/<user-messages ref="intent:\d+">\n([\s\S]+)\n<\/user-messages>/.exec(toLead)?.[1], fromBoth);

    await d.w.say("Keep the old error text.", d.seat("lead-2"));
    const scout = await d.w.delegate("scout", "Look", reply("Y"), {}, d.seat("lead-2"));
    const toAgent = d.w.host.specOf(scout.hostSessionId)?.prompt ?? "";
    assert.ok(
      toAgent.includes(
        'tropero copied this, unchanged, from the user\'s own messages to `chief-1` and `manager-1`, through which `lead-2` got its work, and to `lead-2`: a message marked "said to" was said to the session it names, the others to `lead-2`. No agent wrote it',
      ),
      toAgent,
    );
    assert.equal(/<user-messages ref="intent:\d+">\n([\s\S]+)\n<\/user-messages>/.exec(toAgent)?.[1], fromBoth.replaceAll(" of 2", " of 3") + "\n\n[message 3 of 3]\nKeep the old error text.");
    await quiesce(d.w);
  });

  it("opens a Lead on the provider and in the mode the user set for Leads, or else on the Chief's provider in flexible mode, and the Lead's agents get the user's words marked as said to the Chief", async () => {
    const d = await desk({ tuning: { lead: { provider: "fake/lead", mode: "orchestrate" } } });
    const notes = project();
    assert.equal(
      await d.start({ role: "lead", directory: notes, part: "Tidy the notes." }),
      [
        `Started: lead-2, a Lead in ${notes}, on fake/lead.`,
        "It opened with the user's messages to you, unchanged, and with your part.",
        `You supervise it: list_staff shows it. The user talks to it in the Paseo app, in the workspace named "lead-2 · ${path.basename(notes)}".`,
      ].join("\n"),
    );
    assert.equal(
      d.promptOf("lead-2"),
      [
        `[tropero] You are \`lead-2\`, a Lead working in ${notes}. \`chief-1\`, the Chief, opened you for something the user asked it for. This message is all you have been told so far.`,
        FROM_USER,
        fromChief("Tidy the notes."),
        [
          "# From here",
          "- Plan, delegate and check as a Lead does: tropero puts the user's messages above, unchanged, into every task you delegate. When the work waits on a decision of the user, put the question in your reply here, and tell `chief-1` with `message_supervisor` that you wait for the user: they may not be reading this session.",
          SPOKEN_HERE,
        ].join("\n"),
      ].join("\n\n"),
    );
    assert.deepEqual([d.seat("lead-2").provider, d.seat("lead-2").mode], ["fake/lead", "orchestrate"]);

    const scout = await d.w.delegate("scout", "Look", reply("Y"), {}, d.seat("lead-2"));
    const toAgent = d.w.host.specOf(scout.hostSessionId)?.prompt ?? "";
    assert.ok(toAgent.includes("from the user's own messages to `chief-1`, through which `lead-2` got its work, and to `lead-2`: "), toAgent);
    assert.ok(toAgent.includes(`\n[message 1 of 1, said to chief-1]\n${SAID}\n</user-messages>`), toAgent);
    await quiesce(d.w);

    const plain = await desk();
    await plain.start({ role: "lead", directory: project() });
    assert.deepEqual([plain.seat("lead-2").provider, plain.seat("lead-2").mode], ["fake/chief", "flexible"]);
  });

  it("refuses, and opens nothing, for a role it does not open, a path that is not an existing folder, a part too long to be a part, a Manager where no work can be given, and a worktree tropero made", async () => {
    const d = await desk({ tuning: { limits: { mailMaxChars: 200 } } });
    const notes = project();
    const file = path.join(notes, "plan.md");
    writeFileSync(file, "x");

    assert.equal(await d.refused({ role: "chief" }), '"role" must be "manager" or "lead"; you passed "chief".\nCall again with one of the two.');
    assert.equal(await d.refused({ directory: "repo" }), '"directory" must be an absolute path; you passed repo.\nTake the path from list_environment.');
    for (const missing of [path.join(notes, "gone"), file]) {
      assert.equal(await d.refused({ directory: missing }), `There is no folder at ${missing}.\nTake the path from list_environment. For a project that has no folder yet, ask for a repository there with prepare_repository.`);
    }
    assert.equal(
      await d.refused({ part: "x".repeat(201) }),
      "\"part\" has 201 characters, and the limit is 200.\nSay only which part of what the user asked is for this session: it gets the user's own messages from tropero.",
    );
    assert.equal(
      await d.refused({ directory: notes }),
      `${notes} is not a Git repository, and a Manager works by giving each piece of work to a Lead on a branch of its own: it could give no work there.\nOpen a Lead there instead: "role": "lead".`,
    );
    assert.deepEqual(d.seats(), ["lead-1", "chief-1"]);

    await d.start();
    await d.w.ok(d.seat("manager-1"), "delegate_work", WORK);
    await d.w.orchestrator.settled();
    const worktree = d.seat("lead-2").cwd;
    assert.equal(
      await d.refused({ role: "lead", directory: worktree }),
      `${worktree} is a worktree that tropero made for one piece of work, and it is removed when that work ends: no session is opened there.\nTake the folder of the project from list_environment.`,
    );
    assert.deepEqual(d.seats(), ["lead-1", "chief-1", "manager-1", "lead-2"]);
    await quiesce(d.w);
  });

  it("refuses to open a session in a project the user has not trusted, and tells the Chief that only the user can trust it", async () => {
    const d = await desk({ trusted: () => false });
    assert.equal(
      await d.refused(),
      [
        `The user has not trusted the project at ${d.dir}, so no session is opened there for you: a session that starts in a folder loads the settings and commands that folder carries.`,
        `Only the user can trust it, with "tropero trust ${d.dir}". Tell them that; do not look for another folder that reaches the same files.`,
      ].join("\n"),
    );
    assert.deepEqual(d.seats(), ["lead-1", "chief-1"]);
  });

  it("opens nothing before the user has asked the Chief for something", async () => {
    const d = await desk({ said: null });
    assert.equal(
      await d.refused(),
      "The user has not asked you for anything yet. A session is opened only to carry out something the user asked for.\nWait until the user tells you what they want.",
    );
    assert.deepEqual(d.seats(), ["lead-1", "chief-1"]);
  });

  it("stops opening at the number of seats the user allows, which does not limit the user's own commands, and at the daily token limit", async () => {
    const d = await desk({ tuning: { limits: { maxOpenSeats: 3, environmentTokensPerDay: 30_000 } } });
    const { hours } = toNoon(d.w);
    await d.start();
    assert.equal(
      await d.refused({ role: "lead", directory: project() }),
      [
        "3 Leads, Managers and Chiefs are open, and from 3 on you cannot open another.",
        'Only the user can make room: "tropero close <name>" retires a session, and "tropero config set limits.maxOpenSeats <n>" raises the limit from the next start of the daemon. Tell them which sessions list_environment shows idle with no agent open.',
      ].join("\n"),
    );
    await d.w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: project() });
    await d.w.orchestrator.closeSeat({ session: "lead-2" });
    await d.w.orchestrator.closeSeat({ session: "manager-1" });
    assert.deepEqual(d.seats(), ["lead-1", "chief-1"]);

    const used = () => d.w.ledger.getTree(d.w.lead.id).tokens;
    await d.w.say(`[[tokens:31000]] ${reply("NOTED")}`);
    await until(() => used() === 31_000, "the tokens are counted");
    assert.match(await d.refused(), new RegExp(`^All sessions together have used 31k of the 30k tokens allowed for today, so no new work is taken until midnight \\(in ${hours}h\\)\\.\n`));
    assert.deepEqual(d.seats(), ["lead-1", "chief-1"]);
  });

  it("opens no second seat where one holds the place: it names the Manager of the project, or the Lead already there, and sends that session nothing", async () => {
    const d = await desk();
    await d.start();
    await d.w.host.waitForTurn(d.seat("manager-1").hostSessionId, 2_000);
    const heard = await d.w.inboxOf(d.seat("manager-1"));
    assert.equal(await d.start({ part: "Also the logout." }), `Already open: manager-1 is the Manager of this project. ${untouched("manager-1")}`);
    assert.equal(
      await d.start({ role: "lead", part: "Also the logout." }),
      `Already open: manager-1 is the Manager of this project, and work in a project that has a Manager goes through it. ${untouched("manager-1")}`,
    );
    assert.deepEqual(await d.w.inboxOf(d.seat("manager-1")), heard);
    // Ghế giữ chỗ đang bị người dừng: Chief chỉ người tới nó, kèm lệnh cho nó chạy lại.
    await d.w.orchestrator.haltSeats({ session: "manager-1" });
    assert.equal(await d.start({ part: "Also the logout." }), `Already open: manager-1 is the Manager of this project. ${untouched("manager-1")} The user halted manager-1: it runs again only after "tropero resume manager-1".`);
    d.w.orchestrator.resumeSeats({ session: "manager-1" });

    // Một thư mục thường đã có Lead: Lead thứ hai không được mở ở đó.
    const notes = project();
    await d.start({ role: "lead", directory: notes });
    assert.equal(await d.start({ role: "lead", directory: notes }), `Already open: lead-2 is a Lead in this project. ${untouched("lead-2")}`);

    // Một repo đã có Lead do người mở: việc nhiều phần thì Chief mở Manager ở đó, và Manager được mở.
    const other = repo();
    await d.w.orchestrator.openSeat({ role: "lead", provider: "fake/model", cwd: other });
    assert.equal(
      await d.start({ role: "lead", directory: other }),
      `Already open: lead-3 is a Lead in this project. ${untouched("lead-3")} For several pieces of work in this repository, open a Manager here instead: it gives each piece to a Lead on a branch of its own.`,
    );
    assert.deepEqual(d.seats(), ["lead-1", "chief-1", "manager-1", "lead-2", "lead-3"]);
    assert.match(await d.start({ directory: other }), /^Started: manager-2, /);
    await quiesce(d.w);
  });

  it("counts a session that is still being opened: a second call for the same project is told so, and a call for another project meets the limit on seats", async () => {
    const d = await desk({ tuning: { limits: { maxOpenSeats: 3 } } });
    const notes = project();
    // Host chưa trả lời lần mở đầu: ghế chưa có trong sổ cái khi các lời gọi sau tới.
    const create = d.w.host.createSession.bind(d.w.host);
    let asked = 0;
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    d.w.host.createSession = async (spec) => {
      asked++;
      await held;
      return create(spec);
    };
    const call = (directory: string) => d.w.tool(d.chief, "start_coordinator", { role: "lead", directory, part: PART });
    /** Gọi trong lúc host còn giữ lần mở đầu. Lời gọi nào cũng tới được host thì ca này đỏ, không treo. */
    const during = async (directory: string) => {
      const before = asked;
      const got: Array<Awaited<ReturnType<typeof call>>> = [];
      void call(directory).then((result) => got.push(result));
      await until(() => got.length === 1 || asked > before, "the call to be answered or to reach the host");
      return got;
    };
    const first = call(notes);
    await until(() => asked === 1, "the host to be asked for the first session");
    const same = await during(notes);
    const elsewhere = await during(project());
    answer();

    assert.match((await first).text, /^Started: lead-2, /);
    await until(() => same.length === 1 && elsewhere.length === 1, "both calls to return");
    assert.deepEqual([same[0]?.isError, same[0]?.text], [true, "A session is being opened in this project right now.\nCall list_staff in a moment to see it."]);
    assert.deepEqual([elsewhere[0]?.isError, elsewhere[0]?.text.split("\n")[0]], [true, "3 Leads, Managers and Chiefs are open, and from 3 on you cannot open another."]);
    assert.deepEqual(d.seats(), ["lead-1", "chief-1", "lead-2"]);
    await quiesce(d.w);
  });

  it("opens nothing, and starts no session on the agent host, for a Chief that was closed or halted while tropero was reading what the user told it", async () => {
    for (const stop of ["close", "halt"] as const) {
      const d = await desk();
      const { createSession } = d.w.host;
      let created = 0;
      d.w.host.createSession = (spec) => {
        created++;
        return createSession.call(d.w.host, spec);
      };
      const reading = hold(d.w, "readTranscript");
      const starting = d.w.tool(d.chief, "start_coordinator", { role: "manager", directory: d.dir, part: PART });
      await until(reading.reached, "tropero to be reading the conversation of the Chief");
      if (stop === "close") await d.w.orchestrator.closeSeat({ session: "chief-1" });
      else await d.w.orchestrator.haltSeats({ session: "chief-1" });
      reading.release();
      const result = await starting;
      assert.deepEqual(
        [result.isError, result.text.split("\n")[0]?.replace(/\b\d+s\b/, "0s")],
        [true, stop === "close" ? "This session is not registered with tropero, or has been closed." : "The user halted this session 0s ago: no tool of tropero runs here until the user resumes it."],
      );
      // Không phiên host nào được tạo rồi dừng: lượt đầu của nó sẽ đã đọc lời người.
      assert.deepEqual([d.seats().includes("manager-1"), created], [false, 0]);
    }
  });

  it("hands the new Manager the unfinished work that the Manager before it gave in the project, and says so to the Chief", async () => {
    const d = await desk();
    await d.start();
    await d.w.ok(d.seat("manager-1"), "delegate_work", WORK);
    await d.w.orchestrator.settled();
    await d.w.orchestrator.closeSeat({ session: "manager-1" });
    await quiesce(d.w);

    assert.equal(
      (await d.start()).split("\n")[1],
      "It opened with the user's messages to you, unchanged, and with your part. It also took over the unfinished work that the Manager before it gave in this project.",
    );
    // Tin đầu là lời mở của nó; tin thứ hai trao việc đang đứng.
    await until(async () => (await d.w.inboxOf(d.seat("manager-2"))).length === 2, "manager-2 to be handed the work");
    assert.match((await d.w.inboxOf(d.seat("manager-2")))[1] as string, /^\[tropero\] Automated system notice\. You are `manager-2`, the new Manager of this project\. The Manager before you gave work that is not finished\.[^\n]+\n- lead-2: work "Retry the login" on branch /);
    await quiesce(d.w);
  });

  it("gives a seat that moves to a fresh session the Chief's part again, with the user's words marked by whom they were said to", async () => {
    const d = await desk();
    await d.start();
    await d.w.say("Use exponential backoff.", d.seat("manager-1"));
    await d.w.orchestrator.renewSeat({ session: "manager-1", note: false });

    const fresh = d.promptOf("manager-1");
    assert.ok(
      fresh.includes(
        [
          "# What the user said",
          'tropero copied this from the user\'s own messages, unchanged. Those marked "said to" another session the user said to that session (chief-1), through which manager-1 got its work; the section "From chief-1" below says which part of them is yours. The others were said to manager-1, in its earlier session, and are still your instructions. Where two messages disagree, the later one counts.',
          '<user-messages ref="intent:3">',
          "[message 1 of 2, said to chief-1]",
          SAID,
          "",
          "[message 2 of 2]",
          "Use exponential backoff.",
          "</user-messages>",
          "",
          "# From chief-1",
          "chief-1, the Chief, opened manager-1 for something the user asked it for. It is a session, not the user. It wrote this then, to say which part of the user's messages is yours:",
          '<seat-message from="chief-1">',
          PART,
          "</seat-message>",
          "",
          "# ",
        ].join("\n"),
      ),
      fresh,
    );
    await quiesce(d.w);
  });

  it("opens the seat with the Chief's part alone when the user turned off the copying of their words", async () => {
    const d = await desk({ tuning: { limits: { intentMaxChars: 0 } } });
    assert.equal((await d.start()).split("\n")[1], "It opened with your part only: this environment does not copy the user's words (limits.intentMaxChars is 0), so it has none of their messages.");
    assert.equal(
      d.promptOf("manager-1"),
      [
        `[tropero] You are \`manager-1\`, the Manager of the project in ${d.dir}. \`chief-1\`, the Chief, opened you for something the user asked it for. This message is all you have been told so far.`,
        fromChief(PART, "of what the user asked it"),
        ["# From here", "- Act on it as a Manager does.", SPOKEN_HERE].join("\n"),
      ].join("\n\n"),
    );
    await quiesce(d.w);
  });
});

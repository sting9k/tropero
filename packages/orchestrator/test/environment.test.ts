import assert from "node:assert/strict";
import { realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { MINUTE, TOOLS, busy, project, quiesce, reply, repo, sh, shop, toNoon, until, world, type World } from "./world.ts";

const TMP = realpathSync("/tmp");
const WHICH = "Which database should the retry run against: staging or production?";
const INBOX = '"tropero inbox" shows each in full, with the command that settles it.';

/** Bản đọc như Chief nhận từ tool của nó, tách thành các phần cách nhau một dòng trống: token, dự án, điều chờ người, phần không đọc được. */
const read = async (w: World, chief: SessionRow, filter?: string) => (await w.ok(chief, "list_environment", filter === undefined ? {} : { filter })).split("\n\n");
const chiefIn = (w: World, cwd = project()) => w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd });
/** Một phiên của chính người dùng trên host, không qua tropero: host biết thư mục đó, sổ cái thì không. */
const openedByUser = (w: World, cwd: string) => w.host.createSession({ provider: "fake/model", cwd, title: "the user's own agent" });

describe("the environment as the Chief reads it", () => {
  it("lists each project once, with its folder, what it is and whether the user trusted it, and under it the sessions open there: a Lead with the work its Manager gave it, and the agents each has open", async () => {
    // Chỉ repo được tin: khoá dự án của một repo là thư mục Git chung của nó.
    const s = await shop({ trusted: (key) => path.basename(key) === ".git" });
    const at = project();
    const chief = await chiefIn(s.w, at);
    await s.give();
    await s.w.delegate("scout", "Look", busy("Y", 5_000));

    const [tokens, projects, waiting, ...rest] = await read(s.w, chief);
    assert.equal(tokens, "Tokens: all sessions together have used 0 of the 100.0M tokens allowed for today.");
    // Lead của một việc chạy trong worktree riêng, mà host coi là một dự án khác: ở đây nó nằm dưới repo của việc đó.
    assert.equal(
      projects,
      [
        "Projects: 3.",
        `repo: ${s.dir} (Git repository; trusted)`,
        "  manager-1 (Manager under chief-1): idle",
        '  lead-2 (Lead under manager-1, working on "Retry the login"): idle',
        `tmp: ${TMP} (folder, not a Git repository; not trusted)`,
        "  lead-1 (Lead under chief-1): idle, 1 agent open",
        `${path.basename(at)}: ${at} (folder, not a Git repository; not trusted)`,
        "  chief-1 (Chief): idle",
      ].join("\n"),
    );
    assert.equal(waiting, "Waiting for the user: nothing.");
    assert.deepEqual(rest, []);
  });

  it("names the work a Manager gave in a project that has no open Manager, until a Manager is open there again", async () => {
    const s = await shop();
    const chief = await chiefIn(s.w);
    await s.give();
    const held = (await read(s.w, chief, "repo"))[1] as string;
    assert.ok(!held.includes("no open Manager"), held);

    await s.w.orchestrator.closeSeat({ session: "manager-1" });
    const [, standing] = await read(s.w, chief, "repo");
    assert.match(
      standing as string,
      /\n {2}lead-2 \(Lead under chief-1, working on "Retry the login"\): idle\n {2}Work that a Manager gave here and that no open Manager holds:\n {2}- lead-2: work "Retry the login" on branch tropero\/lead-2-retry-the-login, [^\n]+$/,
    );

    await s.w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: s.dir });
    const again = (await read(s.w, chief, "repo"))[1] as string;
    assert.ok(again.includes("\n  manager-2 (Manager under chief-1): ") && !again.includes("no open Manager"), again);
    await quiesce(s.w);
  });

  it("lists a project that only the agent host knows, a repository under its main checkout whichever worktree was opened, and says when a folder is gone", async () => {
    const w = await world({}, TOOLS);
    const chief = await chiefIn(w, "/tmp");
    const notes = project();
    const main = repo();
    const side = path.join(project(), "side");
    sh(main, "worktree", "add", "-q", "-b", "side", side);
    await openedByUser(w, notes);
    await openedByUser(w, side);

    const lines = ((await read(w, chief))[1] as string).split("\n");
    assert.deepEqual(lines.slice(0, 1), ["Projects: 3."]);
    assert.deepEqual(lines.slice(4), [`repo: ${main} (Git repository; not trusted)`, "  No session of tropero.", `${path.basename(notes)}: ${notes} (folder, not a Git repository; not trusted)`, "  No session of tropero."]);

    rmSync(notes, { recursive: true });
    assert.deepEqual(((await read(w, chief, path.basename(notes)))[1] as string).split("\n").slice(1), [`${path.basename(notes)}: ${notes} (the folder no longer exists; not trusted)`, "  No session of tropero."]);
  });

  it("shows only the projects whose name or path contains the filter, whatever the case, and says so when none does", async () => {
    const s = await shop();
    const chief = await chiefIn(s.w, "/tmp");
    const parent = path.basename(path.dirname(s.dir));

    for (const [filter, shown] of [
      ["REPO", "repo"],
      [` ${parent.toUpperCase()} `, parent.toLowerCase()],
    ] as const) {
      const lines = ((await read(s.w, chief, filter))[1] as string).split("\n");
      assert.deepEqual(lines.slice(0, 2), [`Projects whose name or path contains "${shown}": 1.`, `repo: ${s.dir} (Git repository; trusted)`], filter);
      assert.ok(!lines.some((line) => line.startsWith("tmp: ")), filter);
    }
    assert.equal((await read(s.w, chief, "nowhere"))[1], 'Projects whose name or path contains "nowhere": none.');
  });

  it("shows at most 30 projects, those with sessions first, counts the rest, and finds a hidden one by its name", async () => {
    const w = await world({}, TOOLS);
    const at = project();
    const chief = await chiefIn(w, at);
    const others = Array.from({ length: 31 }, () => project()).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
    for (const dir of others) await openedByUser(w, dir);

    const lines = ((await read(w, chief))[1] as string).split("\n");
    assert.equal(lines[0], "Projects: 30, and 3 more that are not shown: pass `filter` with part of a name or path to find one.");
    assert.deepEqual(lines.slice(1, 5), [`tmp: ${TMP} (folder, not a Git repository; not trusted)`, "  lead-1 (Lead under chief-1): idle", `${path.basename(at)}: ${at} (folder, not a Git repository; not trusted)`, "  chief-1 (Chief): idle"]);
    assert.equal(lines.filter((line) => !line.startsWith("  ")).length, 31, "the heading and 30 projects");
    const hidden = path.basename(others.at(-1) as string);
    assert.ok(!lines.some((line) => line.startsWith(`${hidden}: `)));
    assert.equal((await read(w, chief, hidden))[1], `Projects whose name or path contains "${hidden.toLowerCase()}": 1.\n${hidden}: ${others.at(-1)} (folder, not a Git repository; not trusted)\n  No session of tropero.`);
  });

  it("says what is waiting for the user, longest first, as one line each without the words of a question, and leaves out what an agent's owner still has to answer", async () => {
    const w = await world({}, TOOLS);
    const chief = await chiefIn(w);
    const manager = await w.orchestrator.openSeat({ role: "manager", provider: "fake/model", cwd: project() });
    const scout = await w.delegate("scout", "Look", busy("Y", 5_000));
    await w.ok(scout, "await_owner", { question: "Main or release?" });
    await w.ok(chief, "ask_user", { question: WHICH });
    w.advance(10 * MINUTE);
    await w.ok(manager, "ask_user", { question: "May the work wait until Monday?" });

    const text = (await read(w, chief)).join("\n\n");
    assert.match(text, new RegExp(`\n\nWaiting for the user: 2\\. ${INBOX}\n- chief-1 asks you a question \\(for 10m\\)\n- manager-1 asks you a question \\(for \\ds\\)$`));
    assert.ok(!text.includes("database") && !text.includes("Monday") && !text.includes("release"), text);
  });

  it("shows at most 20 things waiting for the user and says how many there are", async () => {
    const w = await world({}, { ...TOOLS, limits: { askMaxOpen: 21 } });
    const chief = await chiefIn(w);
    for (let index = 1; index <= 21; index++) await w.ok(chief, "ask_user", { question: `Question ${index}?` });

    const waiting = ((await read(w, chief))[2] as string).split("\n");
    assert.equal(waiting[0], `Waiting for the user: 21; the 20 that have waited longest. ${INBOX}`);
    assert.equal(waiting.length, 21);
  });

  it("says how close all sessions are to the daily token limit, when new work is no longer taken, and when there is no limit", async () => {
    const spend = async (w: World, tokens: number) => {
      const before = w.ledger.getTree(w.lead.id).tokens;
      await w.say(`[[tokens:${tokens}]] ${reply("NOTED")}`);
      await until(() => w.ledger.getTree(w.lead.id).tokens === before + tokens, `${tokens} tokens are counted`);
    };
    const w = await world({}, { ...TOOLS, limits: { environmentTokensPerDay: 30_000 } });
    const { hours } = toNoon(w);
    const chief = await chiefIn(w);
    await spend(w, 25_000);
    assert.equal((await read(w, chief))[0], "Tokens: all sessions together have used 25k of the 30k tokens allowed for today. That is close to the limit.");
    await spend(w, 6_000);
    assert.equal(
      (await read(w, chief))[0],
      `Tokens: all sessions together have used 31k of the 30k tokens allowed for today. The limit is reached: no new work is taken until midnight (in ${hours}h), unless the user allows more.`,
    );

    const free = await world({}, { ...TOOLS, limits: { environmentTokensPerDay: 0 } });
    const other = await chiefIn(free);
    await spend(free, 31_000);
    assert.equal((await read(free, other))[0], "Tokens: all sessions together have used 31k tokens today; there is no daily limit.");
  });

  it("still lists the projects tropero has sessions in when the agent host does not answer, and says what it could not read", async () => {
    const s = await shop();
    const at = project();
    const chief = await chiefIn(s.w, at);
    await openedByUser(s.w, project());
    // Thư mục của một ghế bị xoá: sổ cái vẫn có ghế đó, và không có host để hỏi.
    rmSync(at, { recursive: true });
    s.w.host.simulateDisconnect();

    const [, projects, , unread, ...rest] = await read(s.w, chief);
    assert.deepEqual((projects as string).split("\n").filter((line) => !line.startsWith("  ")), [
      "Projects: 3.",
      `repo: ${s.dir} (Git repository; trusted)`,
      `tmp: ${TMP} (folder, not a Git repository; trusted)`,
      `${path.basename(at)}: ${at} (the folder no longer exists; trusted)`,
    ]);
    assert.equal(unread, "Not read: The agent host did not answer, so a project is listed only if a session of tropero is open in it or work is standing in it.");
    assert.deepEqual(rest, []);
    s.w.host.simulateReconnect();
  });
});

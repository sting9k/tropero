import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { asHostSessionId, isTroperoError, sleep, type TroperoError } from "@tropero/core";
import { Ledger } from "@tropero/ledger";
import { DEFAULT_LIMITS } from "@tropero/orchestrator";
import { gitServer } from "../../git/test/remote.ts";
import { controlRequest, readDaemonInfo, type Daemon, type StatusReport } from "../src/daemon.ts";
import { TUNING, sandbox, textOf, until } from "./sandbox.ts";

describe("tropero daemon", () => {
  it("opens a lead from the CLI, serves it tools over MCP, and delivers the delegated result", async () => {
    const s = await sandbox();
    try {
      await s.start();
      assert.equal(statSync(path.join(s.home, "daemon.json")).mode & 0o777, 0o600);

      const created = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home, "--title", "Main lead");
      assert.equal(created.code, 0, created.err);
      assert.match(created.out, /^lead-1 is ready on fake\/model in .*\nPaseo agent: fake_1\nTalk to it in the Paseo app, or run: paseo attach fake_1$/);
      const leadSpec = s.host.specOf(asHostSessionId("fake_1"));
      assert.equal(leadSpec?.title, "Main lead");
      assert.equal(leadSpec?.unattended, true);
      assert.match(leadSpec?.systemPrompt ?? "", /^You are a Lead in tropero/);

      const mcp = await s.mcpFor("fake_1");
      const tools = (await mcp.listTools()).tools;
      assert.deepEqual(tools.map((tool) => tool.name), ["delegate_agent", "list_agents", "reply_agent", "steer_agent", "interrupt_agent", "resume_agent", "stop_agent", "inspect_agent", "read_agent_transcript", "read_evidence"]);
      assert.match(tools[0]?.description ?? "", /Agent types:\n(- \w+: .+\n?){7}$/, "the seven bundled definitions are offered");

      const accepted = await mcp.callTool({ name: "delegate_agent", arguments: { agent_type: "scout", acceptance: ["The task is done."], title: "Count files", task: "[[sleep:600]] Count the files." } });
      assert.match(textOf(accepted), /^Accepted: scout-1 \(scout on fake\/model\) is now working on "Count files"\./);
      assert.match(textOf(await mcp.callTool({ name: "list_agents", arguments: {} })), /^1 agent:\n- scout-1 \(scout\) "Count files": working, \d+s\n/);

      const status = await s.cli("status");
      assert.match(status.out, /1 task\(s\) in progress/);
      assert.match(status.out, /\n {2}scout-1\s+working\s+\d+s\s+Count files\s+/);

      // The agent has tropero's tools: the result is the report it sends with `report_result`, not its last message.
      const agent = await s.mcpFor("fake_2");
      await s.report(agent, "fake_2", "There are SEVEN files.");
      await until(async () => (await s.received("fake_1")).some((text) => /ref="result:scout-1#1">\nAcceptance, as the agent reports it:\n- A1 met: The task is done\. Evidence: Observed in this session\.\nGaps, as the agent reports them: none\n\nThere are SEVEN files\.\n<\/agent-result>/.test(text)), "the report reaches the lead");
      await until(async () => /No agents are working for you/.test(textOf(await mcp.callTool({ name: "list_agents", arguments: {} }))), "the agent is cleaned up");
      await agent.close();
      await mcp.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("opens a Manager and a Chief from the command line, says whom each supervises, refuses a second Manager of the project, and closes them with what had not reached them", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      // The Lead's session connects and fetches its tool list before it has a supervisor; the client does not ask again later (D66).
      const lead = await s.mcpFor("fake_1");
      assert.ok(!(await lead.listTools()).tools.some((tool) => tool.name === "message_supervisor"));
      // The Manager's opening turn is long: mail sent to it meanwhile waits.
      const manager = await s.cli("manager", "--provider", "fake/model", "--cwd", s.home, "[[sleep:5000]]", "Watch", "this", "project.");
      assert.equal(manager.code, 0, manager.err);
      assert.equal(
        manager.out,
        `manager-1 is ready on fake/model in ${s.home} (it supervises: it reads, and cannot change files or run commands)\nPaseo agent: fake_2\nTalk to it in the Paseo app, or run: paseo attach fake_2\n` +
          "It supervises: lead-1\nlead-1 was opened before it had a supervisor and cannot write to manager-1: manager-1 can write to it, but it can answer only through you until it gets a fresh session. When that is worth it, run: tropero renew lead-1",
      );
      assert.ok(s.log.includes("manager manager-1 created on fake/model in orchestrate mode (fake_2)"));
      // The Manager's session has not fetched its tool list yet: it will see the tool to write up when it does, so there is nothing to report.
      const chief = await s.cli("chief", "--provider", "fake/model", "--cwd", s.home);
      assert.match(chief.out, /^chief-1 is ready on fake\/model in \S+ \(it supervises: [^\n]+\n[^\n]+\n[^\n]+\nIt supervises: manager-1$/);
      assert.match((await s.cli("manager", "--provider", "fake/model", "--cwd", path.dirname(s.home))).out, /\nIt supervises no one yet\.$/, "a seat opened under a supervisor has nothing to add");

      const headers = (await s.cli("status")).out.split("\n").flatMap((line) => /^(\S+-1(?: \(\w+\))?) in \S+?(, [^:]+)?: /.exec(line)?.slice(1, 3).join("") ?? []);
      assert.deepEqual(headers, ["chief-1, supervising manager-1, manager-2", "manager-1, supervising lead-1, supervised by chief-1", "lead-1 (flexible), supervised by manager-1"]);

      const second = await s.cli("manager", "--provider", "fake/model", "--cwd", s.home);
      assert.equal(second.code, 1);
      assert.equal(
        second.err,
        `error: manager-1 is already the Manager of this project (the directory ${realpathSync(s.home)}).\nTalk to manager-1. "tropero renew manager-1" gives it a fresh session; "tropero close manager-1" retires it, and a new one can be opened after that.`,
      );
      assert.equal((await s.cli("manager", "--provider", "fake/model", "--cwd", s.home, "--mode", "flexible")).err, 'error: A Manager has no "flexible" mode: it supervises and does not carry out work.\nLeave the mode out.');

      // The call is accepted even though the tool is not in the list the session fetched: permission is checked at call time.
      assert.equal(textOf(await lead.callTool({ name: "message_supervisor", arguments: { message: "The user wants the API\nfrozen until Friday." } })), "Sent to manager-1, the Manager of your project.");
      await lead.close();
      assert.equal((await s.cli("close")).err, "error: close needs a Lead, a Manager or a Chief, for example: tropero close lead-1");
      assert.match((await s.cli("close", "manager-1")).out, /^manager-1 is closed, and its session fake_2 is stopped\.\nlead-1 now answers to chief-1\.\n1 message from other sessions had not reached it:\n {2}lead-1, \ds ago: The user wants the API frozen until Friday\.\ntropero is telling lead-1 to treat it as unread\.$/);
      assert.ok(s.log.includes("manager manager-1 closed (fake_2 stopped; 0 result(s) and 1 message(s) had not reached it)"));
      assert.match((await s.cli("manager", "--provider", "fake/model", "--cwd", s.home)).out, /^manager-3 is ready /);
    } finally {
      await s.cleanup();
    }
  });

  it("shows the whole environment from the command line in the words a Chief reads from its tool, one project by part of its name, and the records behind it as JSON", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      await s.cli("chief", "--provider", "fake/model", "--cwd", s.home);
      const name = path.basename(s.home);
      const project = `${name}: ${realpathSync(s.home)} (folder, not a Git repository; not trusted)\n  chief-1 (Chief): idle\n  lead-1 (Lead under chief-1): idle`;

      const shown = await s.cli("status", "--environment");
      assert.equal(shown.code, 0, shown.err);
      assert.equal(shown.out, `Tokens: all sessions together have used 0 of the 100.0M tokens allowed for today.\n\nProjects: 1.\n${project}\n\nWaiting for the user: nothing.`);
      const chief = await s.mcpFor("fake_2");
      assert.equal(textOf(await chief.callTool({ name: "list_environment", arguments: {} })), shown.out);
      await chief.close();

      const part = name.slice(-6).toUpperCase();
      assert.ok((await s.cli("status", "--environment", part)).out.includes(`\n\nProjects whose name or path contains "${part.toLowerCase()}": 1.\n${project}\n\n`));
      assert.ok((await s.cli("status", "--environment", "no such project")).out.includes('\n\nProjects whose name or path contains "no such project": none.\n\n'));
      const records = JSON.parse((await s.cli("status", "--environment", part, "--json")).out);
      assert.deepEqual(
        [records.filter, records.projects.map((entry: { root: string; kind: string; trusted: boolean; seats: Array<{ handle: string }> }) => [entry.root, entry.kind, entry.trusted, entry.seats.map((seat) => seat.handle)])],
        [part.toLowerCase(), [[realpathSync(s.home), "folder", false, ["chief-1", "lead-1"]]]],
      );
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lists each project with what the user can do there, opens a session with the provider and mode of the settings file when none is named, and trusts a project, each in the words of the command line", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      const root = realpathSync(s.home);
      type Listed = { projects: Array<{ root: string; trusted: boolean; seats: Array<{ handle: string }>; acts: string[] }>; seat: unknown; acts: string[] };
      const listed = async () => {
        const now = await controlRequest<Listed>(s.home, "GET", "projects");
        return { seat: now.seat, projects: now.projects.map((project) => [project.root, project.trusted, project.seats.map((seat) => seat.handle), project.acts]) };
      };
      const post = (route: string, body: unknown) => controlRequest<{ said: string }>(s.home, "POST", route, body).then((done) => done.said, (error: Error) => `refused: ${error.message}`);
      assert.deepEqual(await listed(), { seat: { provider: "", mode: "flexible", modes: ["flexible", "orchestrate"] }, projects: [[root, false, ["lead-1"], ["trust", "lead", "manager", "chief", "types"]]] });

      assert.deepEqual((await controlRequest<Listed>(s.home, "GET", "projects")).acts, ["lead", "manager", "chief", "trust"], "in a folder that is not in the list");
      assert.equal(await post("seat", { role: "manager", cwd: root }), 'refused: A manager needs a provider and a model, for example "claude/claude-sonnet-5-5".');
      await s.cli("config", "set", "lead.provider", "fake/model");
      await s.cli("config", "set", "lead.mode", "orchestrate");
      // The file is read at each request, as "tropero lead" reads it at each run: no restart is needed for these two.
      assert.deepEqual((await listed()).seat, { provider: "fake/model", mode: "orchestrate", modes: ["flexible", "orchestrate"] });
      assert.match(await post("seat", { role: "lead", cwd: root, title: "Shop" }), /^lead-2 is ready on fake\/model in \S+ \(orchestrate: it reads and delegates, and cannot change files or run commands\)\nPaseo agent: fake_2\nTalk to it in the Paseo app, or run: paseo attach fake_2$/);
      assert.match(await post("seat", { role: "lead", cwd: root, provider: " fake/other ", mode: "flexible" }), /^lead-3 is ready on fake\/other in \S+\n/);
      assert.match(await post("seat", { role: "manager", cwd: root }), /^manager-1 is ready on fake\/model in \S+ \(it supervises: it reads, and cannot change files or run commands\)\n(.+\n)+It supervises: lead-1, lead-2, lead-3$/);
      assert.match(await post("seat", { role: "chief", cwd: root }), /^chief-1 is ready /);
      assert.deepEqual((await listed()).projects, [[root, false, ["chief-1", "manager-1", "lead-1", "lead-2", "lead-3"], ["trust", "lead", "types"]]]);
      assert.deepEqual((await controlRequest<Listed>(s.home, "GET", "projects")).acts, ["lead", "manager", "trust"], "there is one Chief");
      assert.equal(await post("seat", { role: "manager", cwd: root }), `refused: manager-1 is already the Manager of this project (the directory ${root}).`);

      assert.equal(await post("trust", { dir: root, trusted: true }), `trusted: ${root}`);
      assert.equal((await s.cli("trust", root)).out, `trusted: ${root}`);
      assert.deepEqual((await listed()).projects, [[root, true, ["chief-1", "manager-1", "lead-1", "lead-2", "lead-3"], ["untrust", "lead", "types"]]]);
      assert.equal(await post("trust", { dir: root, trusted: false }), `no longer trusted: ${root}`);
      assert.equal((await listed()).projects[0]?.[1], false);
      assert.equal(await post("trust", { dir: root }), 'refused: "dir" and true or false in "trusted" are required.');
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("changes a setting over the control API in the words of \"tropero config set\", says which changes wait for a restart, and restarts only when a supervisor would start it again", async () => {
    const s = await sandbox();
    try {
      let restarts = 0;
      const first = await s.start();
      type Shown = { file: string; settings: Array<{ key: string; value: string; running: string; waits: boolean }>; waiting: number; said: string; acts: string[] };
      const shown = () => controlRequest<Shown>(s.home, "GET", "config");
      const post = (route: string, body: unknown) => controlRequest<{ said: string }>(s.home, "POST", route, body).then((done) => done.said, (error: TroperoError) => `refused: ${error.message}${error.nextAction ? ` ${error.nextAction}` : ""}`);
      const unsupervised = 'Started with --no-supervise, so it cannot restart itself: stop it, and run "tropero serve" again.';
      assert.deepEqual([(await shown()).waiting, (await shown()).said, (await shown()).acts], [0, `Tropero runs with these settings. ${unsupervised}`, []]);

      const file = path.join(s.home, "config.json");
      const restartNote = 'The daemon reads the file when it starts: restart "tropero serve" to apply this.';
      assert.equal(await post("config", { key: "limits.taskMaxTurns", value: "80" }), `limits.taskMaxTurns = 80 in ${file}\n${restartNote}`);
      assert.equal(await post("config", { key: "limits.taskMaxTurns", value: "80" }), (await s.cli("config", "set", "limits.taskMaxTurns", "80")).out);
      assert.equal(await post("config", { key: "attach.providers", value: "" }), `attach.providers = - in ${file}\n${restartNote}`);
      const now = await shown();
      assert.deepEqual(now.settings.filter((setting) => setting.waits).map(({ key, value, running }) => [key, value, running]), [["attach.providers", "-", "claude"], ["limits.taskMaxTurns", "80", String(DEFAULT_LIMITS.taskMaxTurns)]]);
      assert.equal(now.said, `2 changes wait for a restart: attach.providers, limits.taskMaxTurns. ${unsupervised}`);
      assert.equal(await post("config", { key: "attach.providers", value: null }), `attach.providers removed from ${file}; the default is claude\n${restartNote}`);
      assert.equal((await shown()).waiting, 1);

      assert.equal(await post("config", { key: "limits.taskMaxTurns", value: "many" }), 'refused: Setting "limits.taskMaxTurns" must be a whole number, 0 or more; got "many".');
      assert.equal(await post("config", { key: "port", value: "7000" }), "refused: port is changed at the command line only: a wrong value would leave tropero unable to start, with no screen to put it right. Run: tropero config set port <value>");
      assert.equal(await post("config", { key: "limits.taskMaxTurns" }), 'refused: "key", and a text or null in "value", are required.');
      assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { limits: { taskMaxTurns: 80 } });

      assert.equal(await post("restart", {}), 'refused: This tropero was started with --no-supervise, so nothing would start it again. Stop it, and run "tropero serve" again.');
      // A new daemon, as "tropero serve" starts it under its supervisor: it reads the file, so nothing waits any more.
      await first.close();
      await s.start(0, { onRestart: () => void restarts++ });
      assert.deepEqual([(await shown()).waiting, (await shown()).said, (await shown()).acts], [0, "Tropero runs with these settings.", ["restart"]]);
      assert.equal(await post("restart", {}), "tropero is restarting. It reads its settings again, and every session goes on where it was. The screens read again in a few seconds.");
      await until(() => restarts === 1, "the daemon asks its supervisor for a restart, after it has answered");
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lets the user give work to a Lead in a Manager's place, and asks the user before a worktree is removed with files that exist nowhere else", async () => {
    const s = await sandbox();
    try {
      const repo = path.join(s.home, "repo");
      mkdirSync(repo);
      const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      git(repo, "init", "-q", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# A project\n");
      git(repo, "add", "-A");
      git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "first commit");
      await s.start();
      await s.cli("manager", "--provider", "fake/model", "--cwd", repo);
      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "Make the login retry three times.", behavior: "queue" });
      await s.host.waitForTurn(asHostSessionId("fake_1"), 2_000);

      const given = await s.cli("call", "manager-1", "delegate_work", JSON.stringify({ title: "Retry the login", goal: "Start in src/auth.", acceptance: ["The login retries three times."] }));
      assert.match(given.out, /^Accepted: lead-1 will carry out "Retry the login" on branch tropero\/lead-1-retry-the-login, which starts from main at [0-9a-f]{10}\./, given.err);
      const branch = "tropero/lead-1-retry-the-login";
      let [worktree, session] = ["", ""];
      await until(async () => {
        const status = JSON.parse((await s.cli("status", "--json")).out) as StatusReport;
        worktree = status.trees.find((tree) => tree.root === "lead-1")?.cwd ?? "";
        session = status.sessions.find((entry) => entry.handle === "lead-1")?.hostSessionId ?? "";
        return worktree !== "";
      }, "lead-1 to open in its worktree");
      assert.equal(git(worktree, "rev-parse", "--abbrev-ref", "HEAD"), branch);
      assert.equal((JSON.parse((await s.cli("status", "--json")).out) as StatusReport).workOff, null);
      assert.match(
        (await s.cli("status")).out,
        new RegExp(`\\n\\nWork given to Leads in ${realpathSync(repo)}:\\nLEAD +STATE +FOR +WORK +BRANCH +INTO +SUBMISSION *\\nlead-1 +open +\\d+s +Retry the login +${branch} +main +nothing submitted yet *$`),
      );

      // The Lead leaves a file Git does not keep: closing it ends the work, and the worktree waits for the person.
      writeFileSync(path.join(worktree, "notes.txt"), "what I found\n");
      await s.host.waitForTurn(asHostSessionId(session), 2_000);
      const closed = await s.cli("close", "lead-1");
      assert.equal(closed.code, 0, closed.err);
      assert.match(closed.out, new RegExp(`^lead-1 is closed, and its session ${session} is stopped\\.\\nIts work "Retry the login" has ended\\. The worktree at ${worktree} holds 1 thing that exist nowhere else, so it was not removed\\. See what would be lost, and decide: tropero inbox$`));
      assert.ok(s.log.some((line) => /^needs you: Removing the worktree of lead-1 would delete files that exist nowhere else: .*\(next: tropero approve 1 tropero\/lead-1-retry-the-login\)$/.test(line)), s.log.join("\n"));

      assert.match((await s.cli("status")).out, /\nlead-1 +ended, worktree not removed yet +\d+s +Retry the login +/);
      const inbox = (await s.cli("inbox")).out;
      assert.match(inbox, /^1\. Removing the worktree of lead-1 would delete files that exist nowhere else \(approval: remove_worktree\)\n {3}Task: "Retry the login"\n/);
      assert.match(inbox, /\n {3}- [^\n]*notes\.txt[^\n]*\n/);
      assert.match(inbox, /\n {3}Next: {3}tropero approve 1 tropero\/lead-1-retry-the-login\n {6}or: {2}tropero deny 1\n/);

      // Closing the Manager while work stands: the command says which work stays with the project, and the person can still decide the waiting item.
      assert.equal(
        (await s.cli("close", "manager-1")).out,
        [
          "manager-1 is closed, and its session fake_1 is stopped.",
          "Work given in this project is not finished, and stays with the project:",
          '  - lead-1 is closed and its work "Retry the login" has ended; tropero has not removed its worktree yet (branch tropero/lead-1-retry-the-login).',
          '  - Waiting for the user, as item 1 of "tropero inbox": Removing the worktree of lead-1 would delete files that exist nowhere else.',
          'Reports about it wait for the next Manager of the project: open one with "tropero manager". To end one piece of work yourself: tropero close <lead>.',
        ].join("\n"),
      );

      assert.equal((await s.cli("approve")).err, 'error: approve needs the number of an item, as "tropero inbox" prints it in its commands, for example: tropero approve 3');
      assert.equal((await s.cli("approve", "1")).err, "error: Approving item 1 deletes files that exist nowhere else. Repeat the branch name to confirm.\ntropero approve 1 tropero/lead-1-retry-the-login");
      assert.equal(existsSync(path.join(worktree, "notes.txt")), true);
      const approved = await s.cli("approve", "1", branch);
      assert.equal(approved.out, `Approved item 1: the worktree at ${worktree} is removed, with the files that existed only there.`, approved.err);
      assert.deepEqual([existsSync(worktree), git(repo, "branch", "--list", "tropero/*")], [false, ""]);
      assert.ok(s.log.some((line) => line === `the user approved item 1: removing the worktree at ${worktree} (removed)`));
      assert.equal((await s.cli("deny", "1")).err, 'error: Item 1 was already approved.\nRun "tropero inbox" to see what is still waiting.');
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");
      assert.doesNotMatch((await s.cli("status")).out, /Work given to Leads/);
    } finally {
      await s.cleanup();
    }
  });

  it("asks the user before a branch that changes the project's own settings goes into the target branch: approve integrates it, deny sends it back", async () => {
    const s = await sandbox();
    try {
      const repo = path.join(s.home, "repo");
      mkdirSync(repo);
      const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      git(repo, "init", "-q", "-b", "main");
      writeFileSync(path.join(repo, "README.md"), "# A project\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "first commit");
      await s.start();
      await s.cli("manager", "--provider", "fake/model", "--cwd", repo);
      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "Add a reviewer agent to this project.", behavior: "queue" });
      await s.host.waitForTurn(asHostSessionId("fake_1"), 2_000);
      const manager = await s.mcpFor("fake_1");
      await manager.callTool({ name: "delegate_work", arguments: { title: "Add a reviewer", goal: "Under .tropero/agents.", acceptance: ["The reviewer agent is defined."] } });
      let [worktree, session] = ["", ""];
      await until(async () => {
        const status = JSON.parse((await s.cli("status", "--json")).out) as StatusReport;
        worktree = status.trees.find((tree) => tree.root === "lead-1")?.cwd ?? "";
        session = status.sessions.find((entry) => entry.handle === "lead-1")?.hostSessionId ?? "";
        return worktree !== "";
      }, "lead-1 to open in its worktree");
      const lead = await s.mcpFor(session);
      /** The Lead writes a file under `.tropero/`, commits, submits; the Manager decides to integrate. Returns the submitted commit. */
      const submitAndDecide = async (text: string) => {
        mkdirSync(path.join(worktree, ".tropero", "agents"), { recursive: true });
        writeFileSync(path.join(worktree, ".tropero", "agents", "reviewer.md"), text);
        git(worktree, "add", "-A");
        git(worktree, "commit", "-q", "-m", "define the reviewer");
        const head = git(worktree, "rev-parse", "HEAD");
        const submitted = await lead.callTool({ name: "submit_work", arguments: { criteria: [{ id: "A1", status: "met", evidence: "Read the file back." }], gaps: "none" } });
        assert.match(textOf(submitted), /^Submitted: branch tropero\/lead-1-add-a-reviewer at /);
        let decided = "";
        await until(async () => {
          decided = textOf(await manager.callTool({ name: "integrate_branch", arguments: { staff: "lead-1", head } }));
          return !decided.startsWith("tropero is still checking");
        }, "the submission to be checked");
        assert.match(decided, /^Decision recorded\. This integration also needs the user's approval, so tropero has asked the user \(item \d of "tropero inbox"\) and main has not moved yet\./);
        return head;
      };

      const first = await submitAndDecide("You review.\n");
      const base = git(repo, "rev-parse", "main");
      assert.ok(s.log.some((line) => /^needs you: The work of lead-1 is ready to go into main and needs your approval: .*\(next: tropero approve 1\)$/.test(line)), s.log.join("\n"));
      const inbox = (await s.cli("inbox")).out;
      assert.match(inbox, /^1\. The work of lead-1 is ready to go into main and needs your approval \(approval: integrate\)\n {3}Task: "Add a reviewer"\n/);
      assert.match(inbox, /\n {3}Files under \.tropero\/ that it changes:\n {3}- \.tropero\/agents\/reviewer\.md\n/);
      assert.match(inbox, /\n {3}Next: {3}tropero approve 1\n {6}or: {2}tropero deny 1\n/);

      const approved = await s.cli("approve", "1");
      assert.equal(
        approved.out,
        `Integrated: main is now at ${first.slice(0, 10)}, the head of tropero/lead-1-add-a-reviewer; tropero checked that ${first.slice(0, 10)} is an ancestor of main. The checkout at ${realpathSync(repo)} was fast-forwarded with it. lead-1 has been told.`,
        approved.err,
      );
      assert.deepEqual([git(repo, "rev-parse", "main") === first, base === first, existsSync(path.join(repo, ".tropero", "agents", "reviewer.md"))], [true, false, true]);
      assert.ok(s.log.includes("the user approved item 1: the integration of tropero/lead-1-add-a-reviewer into main (integrated)"));

      await submitAndDecide("You review, strictly.\n");
      // A typed reason only reaches a Chief that asked: for an integration item the command says it is not passed on.
      const denied = await s.cli("deny", "2", "Too", "strict.");
      assert.equal(denied.out, "Denied item 2: the integration of tropero/lead-1-add-a-reviewer into main does not happen. lead-1 and its Manager are told that you declined, but not your reason; tell the Manager what you want changed.", denied.err);
      assert.equal(git(repo, "rev-parse", "main"), first);
      assert.ok(s.log.includes("the user denied item 2: the integration of tropero/lead-1-add-a-reviewer into main (returned)"));
      await until(async () => (await s.received(session)).some((text) => text.includes("Reason: declined.")), "lead-1 to be told that the user declined");
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");
    } finally {
      await s.cleanup();
    }
  });

  it("puts a Chief's request to create a repository in the inbox: deny sends the user's reason to the Chief, approve creates the repository and trusts it", async () => {
    const s = await sandbox();
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-prepare-")));
    try {
      await s.start();
      await s.cli("chief", "--provider", "fake/model", "--cwd", root);
      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "Set up a shop project.", behavior: "queue" });
      await s.host.waitForTurn(asHostSessionId("fake_1"), 2_000);
      const chief = await s.mcpFor("fake_1");
      const ask = async (name: string) => textOf(await chief.callTool({ name: "prepare_repository", arguments: { directory: path.join(root, name) } }));

      assert.match(await ask("shop"), /^Asked: item 1 waits for the user, who decides with "tropero approve 1" or "tropero deny 1 <why>"; /);
      const inbox = (await s.cli("inbox")).out;
      assert.ok(inbox.includes(`chief-1 asks for your approval: creating a new Git repository at ${root}/shop`), inbox);
      assert.match(inbox, /\n {3}Next: {3}tropero approve 1\n {6}or: {2}tropero deny 1 "<why>"\n/);
      assert.ok(s.log.some((line) => line.startsWith(`needs you: chief-1 asks for your approval: creating a new Git repository at ${root}/shop`) && line.endsWith("(next: tropero approve 1)")), s.log.join("\n"));

      const denied = await s.cli("deny", "1", "Not", "there:", "use shop-2.");
      assert.equal(denied.out, `Denied item 1: creating a new Git repository at ${root}/shop does not happen. chief-1 is told your reason, in your words.`, denied.err);
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("<user-answer>\nNot there: use shop-2.\n</user-answer>")), "the reason to reach the Chief");
      assert.equal(existsSync(path.join(root, "shop")), false);

      await ask("shop-2");
      const approved = await s.cli("approve", "2");
      assert.match(approved.out, new RegExp(`^Approved item 2\\. A new Git repository is at ${root}/shop-2, on branch main at commit [0-9a-f]{10}\\. It is trusted\\.$`), approved.err);
      assert.equal(execFileSync("git", ["log", "--format=%s"], { cwd: path.join(root, "shop-2"), encoding: "utf8" }).trim(), "Start of the repository");
      assert.ok(s.log.includes(`the user approved item 2: creating a new Git repository at ${root}/shop-2, asked by chief-1 (done)`), s.log.join("\n"));
      // A real clone, in the person's trusted store: the Chief can open a Lead there.
      assert.match(textOf(await chief.callTool({ name: "start_coordinator", arguments: { role: "lead", directory: path.join(root, "shop-2"), part: "The shop is yours." } })), /^Started: lead-1, /);

      // The place was taken after the request: the approve command says the work cannot be done, and exits with an error.
      await ask("shop-4");
      mkdirSync(path.join(root, "shop-4"));
      writeFileSync(path.join(root, "shop-4", "notes.md"), "mine\n");
      const undone = await s.cli("approve", "3");
      assert.deepEqual([undone.code, undone.out], [1, `Approved item 3. It was not done. Nothing was put at ${root}/shop-4: the folder there is not empty.`]);

      await ask("shop-3");
      assert.equal((await s.cli("deny", "4")).out, `Denied item 4: creating a new Git repository at ${root}/shop-3 does not happen. chief-1 is told that you refused, with no reason given.`);
      assert.equal((await s.cli("approve", "2")).err, `error: Item 2 was already approved: A new Git repository is at ${root}/shop-2, on branch main at commit ${execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { cwd: path.join(root, "shop-2"), encoding: "utf8" }).trim()}. It is trusted.\nRun "tropero inbox" to see what is still waiting.`);
    } finally {
      await s.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("offers no tool to give work to Leads, and says why in the status, on a machine whose Git is missing or too old", async () => {
    const s = await sandbox();
    const before = process.env.PATH;
    try {
      // No `git` can run when the daemon starts.
      process.env.PATH = s.home;
      await s.start();
      process.env.PATH = before;
      assert.ok(s.log.includes("warning: Managers cannot give work to Leads: Git 2.38 or newer is needed, and this machine has no git that runs"));
      assert.match((await s.cli("status")).out, /\nManagers cannot give work to Leads on this machine: Git 2\.38 or newer is needed, and this machine has no git that runs\.(\n|$)/);
    } finally {
      process.env.PATH = before;
      await s.cleanup();
    }
  });

  it("opens a lead in the mode asked for, or else the configured one, and says why a mode is refused", async () => {
    const s = await sandbox();
    try {
      await s.start();
      const asked = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home, "--mode", "orchestrate");
      assert.equal(asked.code, 0, asked.err);
      assert.match(asked.out, /^lead-1 is ready on fake\/model in \S+ \(orchestrate: it reads and delegates, and cannot change files or run commands\)\n/);
      assert.deepEqual(s.host.specOf(asHostSessionId("fake_1"))?.capabilities, ["read", "search", "skills"]);
      assert.ok(s.log.includes("lead lead-1 created on fake/model in orchestrate mode (fake_1)"));

      const unknown = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home, "--mode", "solo");
      assert.equal(unknown.code, 1);
      assert.equal(unknown.err, 'error: Unknown Lead mode "solo".\nUse one of: flexible, orchestrate.');

      const plain = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      assert.match(plain.out, /^lead-2 is ready on fake\/model in \S+\n/);
      assert.equal((await s.cli("config", "set", "lead.mode", "orchestrate")).code, 0);
      const configured = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      assert.match(configured.out, /^lead-3 is ready on fake\/model in \S+ \(orchestrate: /);
      assert.match((await s.cli("lead", "--provider", "fake/model", "--cwd", s.home, "--mode", "flexible")).out, /^lead-4 is ready on fake\/model in \S+\n/);

      const headers = (await s.cli("status")).out.split("\n").flatMap((line) => /^(lead-\d \(\w+\)) in /.exec(line)?.[1] ?? []);
      assert.deepEqual(headers, ["lead-1 (orchestrate)", "lead-2 (flexible)", "lead-3 (orchestrate)", "lead-4 (flexible)"]);
    } finally {
      await s.cleanup();
    }
  });

  it("with models listed for delegation, puts the playbooks that choose a model in the rooms and warns about a listed model the host cannot run", async () => {
    const s = await sandbox();
    try {
      await s.start(0, { orchestrator: { ...TUNING.orchestrator, modelChoices: ["fake/model", "fake/huge"] } });
      const rooms = s.log.filter((line) => line.startsWith("room "));
      assert.ok(rooms.length > 0, "the rooms are reported");
      for (const line of rooms) assert.match(line, /playbooks: tropero-best-of-n, tropero-maker-checker, tropero-model-council, tropero-review-panel, tropero-split-lanes\)$/);
      assert.deepEqual(s.log.filter((line) => line.startsWith("warning: model ")), ["warning: model fake/huge in delegate.models cannot be used: the agent host does not list it"]);
    } finally {
      await s.cleanup();
    }
  });

  it("tells the user when a lead's session has grown too large, and renews the lead from the CLI", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      s.host.simulateContext(asHostSessionId("fake_1"), 160_000);
      assert.ok(s.log.includes("needs you: The session of lead-1 has grown very large: lead-1 holds 150k tokens of context or more. A session this large tends to lose track of what it was told early on, and every turn of it costs more. (next: tropero renew lead-1)"));
      assert.match((await s.cli("inbox")).out, /^1\. The session of lead-1 has grown very large \(renew: large\)\n {3}lead-1 holds 150k tokens of context or more\. .*\n {3}So far: Nothing, and lead-1 was not told: .*\n {3}Next: {3}tropero renew lead-1\n$/);

      const renewed = await s.cli("renew", "lead-1", "--no-note");
      assert.equal(renewed.code, 0, renewed.err);
      assert.equal(
        renewed.out,
        [
          "lead-1 continues in a fresh session on fake/model (flexible); this is its session 2.",
          "It starts from tropero's records: your messages, its agents (no agent is working for it), the latest results and its recent messages with other sessions.",
          "There is no handoff note from the earlier session: not asked for.",
          "Paseo agent: fake_2 (replaces fake_1, which is stopped)",
          "Talk to it in the Paseo app, or run: paseo attach fake_2",
        ].join("\n"),
      );
      assert.ok(s.log.includes("lead lead-1 renewed on fake/model in flexible mode (fake_2 replaces fake_1; handoff note: no, not asked for)"));
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");

      // The old session is still running, so it is asked for a note; the mode can change in the same renewal.
      const again = await s.cli("renew", "lead-1", "--mode", "orchestrate");
      assert.match(again.out, /^lead-1 continues in a fresh session on fake\/model \(orchestrate\); this is its session 3\.\n.*\nThe earlier session wrote a handoff note, passed on as its own account\.\nPaseo agent: fake_\d+ \(replaces fake_2, which is stopped\)\n/);
      assert.match((await s.cli("status")).out, /\nlead-1 \(orchestrate, session 3\) in /);
      assert.match((await s.cli("stats", "lead-1")).out, /^lead-1 \(orchestrate, session 3\) in /);

      assert.equal((await s.cli("renew")).err, "error: renew needs a Lead, a Manager or a Chief, for example: tropero renew lead-1");
      assert.equal((await s.cli("renew", "lead-7")).err, 'error: No Lead, Manager or Chief is called "lead-7".\nRun "tropero status" to see them.');
      assert.equal((await s.cli("renew", "lead-1", "--mode", "solo")).err, 'error: Unknown Lead mode "solo".\nUse one of: flexible, orchestrate.');
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lets an agent ask its owner over MCP, shows it as blocked, and resumes it on the answer", async () => {
    const s = await sandbox();
    try {
      await s.start();
      assert.deepEqual(
        s.log.filter((line) => line.startsWith("room ")),
        ["claude: room", "pi: missing"].map((room) => {
          const [provider, login] = room.split(": ");
          return `room ${provider}: ${path.join(s.home, "rooms", provider!)} (login: ${login}; playbooks: tropero-maker-checker, tropero-review-panel, tropero-split-lanes)`;
        }),
      );
      assert.ok(s.log.some((line) => line.startsWith("warning: No saved Pi credentials")));
      for (const room of ["claude", "pi"]) assert.match(readFileSync(path.join(s.home, "rooms", room, "skills", "tropero-split-lanes", "SKILL.md"), "utf8"), /^---\nname: tropero-split-lanes\n/);

      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      const lead = await s.mcpFor("fake_1");
      // The agent asks during its first turn, as a real one does. A turn that ended at once would be nudged until the task fails and
      // its token is revoked, which a slow machine reaches before the question.
      await lead.callTool({ name: "delegate_agent", arguments: { agent_type: "scout", acceptance: ["The task is done."], title: "Needs a decision", task: "[[sleep:2000]] Reply with exactly WAITING and nothing else." } });
      const agent = await s.mcpFor("fake_2");
      assert.deepEqual((await agent.listTools()).tools.map((tool) => tool.name), ["report_result", "await_owner", "notify_owner", "attach_handoff", "read_evidence"]);
      const asked = await agent.callTool({ name: "await_owner", arguments: { question: "Tabs or spaces?" } });
      assert.match(textOf(asked), /^Question recorded and sent to lead-1\./);
      const foreign = await agent.callTool({ name: "stop_agent", arguments: { agent: "scout-1" } });
      assert.equal(foreign.isError, true, "an agent cannot call its owner's tools");

      await until(
        async () => (await s.host.readTranscript(asHostSessionId("fake_1"))).some((entry) => entry.text.includes("<agent-question agent=\"scout-1\"")),
        "the question reaches the lead",
      );
      assert.match((await s.cli("status")).out, /\n {2}scout-1\s+blocked\s+\d+s\s+Needs a decision\s+.*\s+has a question$/m);

      await lead.callTool({ name: "reply_agent", arguments: { agent: "scout-1", answer: "[[sleep:500]] Spaces." } });
      await until(async () => (await s.received("fake_2")).some((text) => text.includes("answered your question")), "the answer reaches the agent");
      await s.report(agent, "fake_2", "Reformatted with SPACES.");
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("\nReformatted with SPACES.\n</agent-result>")), "the result reaches the lead");
      await lead.close();
      await agent.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows each tree from the CLI: who is doing what, what it cost once the agents are gone, and the user's words as agents receive them", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "[[tokens:1500]] Keep the public API unchanged.", behavior: "queue" });
      await s.host.waitForTurn(asHostSessionId("fake_1"), 2_000);
      const lead = await s.mcpFor("fake_1");
      await lead.callTool({ name: "delegate_agent", arguments: { agent_type: "generalist", acceptance: ["The task is done."], title: "Rename the module", task: "[[sleep:600]] Rename it.", writes: ["src/core"] } });

      const status = (await s.cli("status")).out.split("\n");
      const at = status.findIndex((line) => line.startsWith("lead-1 "));
      assert.match(status[at] ?? "", /^lead-1 \(flexible\) in \S+: 1 turn, 1\.5k tokens so far, limit 20\.0M$/);
      assert.match(status[at + 1] ?? "", /^SESSION\s+STATE\s+FOR\s+TASK\s+USED\s+MAY CHANGE\s+MODEL\s+NOTE$/);
      assert.match(status[at + 2] ?? "", /^lead-1\s+idle\s+-\s+-\s+1 turn, 1\.5k tokens\s+-\s+fake\/model\s+-$/);
      assert.match(status[at + 3] ?? "", /^ {2}generalist-1\s+working\s+\d+s\s+Rename the module\s+0 turns, 0 tokens\s+src\/core\s+fake\/model\s+-$/);

      // The person's words go verbatim into the brief, so the fake agent also reads the `[[tokens:1500]]` directive in them and uses that many tokens.
      const said = await s.cli("intent", "generalist-1");
      assert.equal(said.out, "What the user said to lead-1, as tropero copies it into every assignment in that tree (intent:1):\n\n[[tokens:1500]] Keep the public API unchanged.");

      // The trace of that task, for people and for machines.
      const audit = (await s.cli("audit", "generalist-1")).out;
      assert.match(audit, /^Audit of generalist-1, from tropero's own records\. Times are UTC\.\n\n# The session the user spoke to\nlead-1: Lead in flexible mode on fake\/model, /);
      assert.match(audit, /\n\n# Step 1: lead-1 gave generalist-1 the task "Rename the module"\n/);
      const trace = JSON.parse((await s.cli("audit", "generalist-1", "--json")).out) as import("@tropero/orchestrator").AuditReport;
      assert.deepEqual([trace.seat?.handle, trace.said?.ref, trace.chain.map((task) => [task.owner, task.agent, task.lane])], ["lead-1", "intent:1", [["lead-1", "generalist-1", ["src/core"]]]]);
      assert.deepEqual([(await s.cli("audit", "nobody-9")).err.trim(), (await s.cli("audit")).code], ['error: No session is called "nobody-9".\nRun "tropero status" to see the sessions, or name a result, for example "result:scout-1#4".', 1]);

      const report = JSON.parse((await s.cli("status", "--json")).out) as StatusReport;
      const hostSessionId = report.sessions.find((session) => session.handle === "generalist-1")?.hostSessionId as string;
      const agent = await s.mcpFor(hostSessionId);
      await s.report(agent, hostSessionId, "Renamed.");
      await until(async () => !(await s.cli("status")).out.includes("generalist-1"), "the agent is cleaned up");
      // The Lead's turn reading the result may still be running: the turn total is 2 or 3.
      const stats = (await s.cli("stats", "lead-1")).out;
      assert.match(stats, /^lead-1 \(flexible\) in \S+\nSESSION\s+STATE\s+TURNS\s+TOKENS\s+CACHE READ\s+TOOLS\/TURN\s+MODEL\s+DEFINITION\n/);
      assert.match(stats, /\n {2}generalist-1\s+closed\s+1\s+1\.5k\s+0\s+-\s+fake\/model\s+generalist@[0-9a-f]{12}\n/, "a finished agent is still counted");
      assert.match(stats, /\ntotal\s+[23]\s+3\.0k\s+0\nToken limit of the tree: 3\.0k of 20\.0M used\.\nReminders to report: 0\. Reports refused: 0\. Alerts: 0\. Tasks stopped at a limit: 0\. Assignments sent again after a context compaction: 0\.\n/);

      const unknown = await s.cli("stats", "nobody-9");
      assert.deepEqual([unknown.code, unknown.err], [1, 'error: No session is called "nobody-9".\nRun "tropero status" to see the sessions.']);
      await agent.close();
      await lead.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lets the user act in a lead's place from the CLI: call one of its tools, then stop what was started", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      // The task is copied into the notice to the Lead, so the fake Lead also reads the `[[sleep:…]]` directive in it: keep it short.
      const task = { agent_type: "generalist", title: "Rename the module", task: "[[sleep:1200]] Rename it.", acceptance: ["The task is done."] };
      const called = await s.cli("call", "lead-1", "delegate_agent", JSON.stringify(task));
      assert.equal(called.code, 0, called.err);
      assert.match(called.out, /^Accepted: generalist-1 \(generalist on fake\/model\) is now working on "Rename the module"\./);
      assert.match((await s.cli("call", "lead-1", "list_agents")).out, /^1 agent:\n- generalist-1 \(generalist\) "Rename the module": working/);

      const refused = await s.cli("call", "lead-1", "steer_agent", '{"agent":"nobody-9","message":"Faster."}');
      assert.deepEqual([refused.code, refused.out, refused.err.split("\n")[0]], [1, "", 'You have no agent named "nobody-9".']);
      const garbled = await s.cli("call", "lead-1", "steer_agent", "{agent:");
      assert.equal(garbled.code, 1);
      assert.match(garbled.err, /^error: the arguments of steer_agent must be one JSON object, for example '\{"agent":"scout-1"\}': /);

      const stopped = await s.cli("stop", "lead-1", "wrong", "branch");
      assert.deepEqual([stopped.code, stopped.out], [0, "stopped generalist-1 (what it had done is kept as result:generalist-1#1)\nlead-1 is told what you stopped."]);
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("The user stopped generalist-1 from the command line, giving this reason: wrong branch")), "the lead is told why");
      const nothing = await s.cli("stop", "lead-1");
      assert.deepEqual([nothing.code, nothing.err], [1, 'error: lead-1 has no agents at work.\nRun "tropero status" to see what is running.']);
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("halts sessions from the command line and lets them run again: the status shows them halted, nothing is called in their place meanwhile, and a command that names no scope, or two, is refused", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      await s.cli("chief", "--provider", "fake/model", "--cwd", s.home);
      await s.cli("call", "lead-1", "delegate_agent", JSON.stringify({ agent_type: "generalist", title: "Rename the module", task: "[[sleep:5000]] Rename it.", acceptance: ["The task is done."] }));

      const usage = "error: halt needs exactly one of a session, --staff or --all, for example: tropero halt manager-1";
      assert.deepEqual([await s.cli("halt"), await s.cli("halt", "lead-1", "--all")].map((done) => [done.code, done.err]), [[1, usage], [1, usage]]);
      const halted = await s.cli("halt", "--staff");
      assert.deepEqual(
        [halted.code, halted.out],
        [0, 'Halted 1 session: nothing in it runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.\n- lead-1 (Lead): halted; stopped 1 agent (generalist-1)'],
      );
      assert.match((await s.cli("status")).out, /^lead-1\s+halted\b/m);
      const called = await s.cli("call", "lead-1", "list_agents");
      assert.deepEqual([called.code, called.err], [1, 'error: lead-1 is halted: nothing runs in it until you resume it.\nRun "tropero resume lead-1" first.']);

      const vague = await s.cli("resume");
      assert.deepEqual([vague.code, vague.err], [1, "error: resume needs a session or --all, for example: tropero resume manager-1"]);
      const resumed = await s.cli("resume", "--all");
      assert.deepEqual([resumed.code, resumed.out], [0, "Resumed lead-1. It reads first that it was halted, then what was kept for it."]);
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("The user halted this session on ") && text.includes("generalist-1 (what it had done is kept as result:generalist-1#1)")), "the lead reads that it was halted");
      assert.equal((await s.cli("call", "lead-1", "list_agents")).out, "No agents are working for you.");
      const nothing = await s.cli("resume", "--all");
      assert.deepEqual([nothing.code, nothing.err], [1, 'error: No session is halted.\n"tropero status" shows every session.']);
      assert.deepEqual(s.log.filter((line) => line.startsWith("the user halted") || line.startsWith("the user resumed")), ["the user halted lead-1 (1 agent(s) stopped)", "the user resumed lead-1"]);

      // Halting everything also halts what is not open yet: the command says so, and "resume --all" clears it even when each session was resumed one by one.
      const all = await s.cli("halt", "--all");
      assert.ok(all.out.endsWith('\nUntil "tropero resume --all", no trigger with --auto opens a session or writes to one: its events are held, and "tropero inbox" says so.'), all.out);
      for (const seat of ["lead-1", "chief-1"]) assert.equal((await s.cli("resume", seat)).code, 0);
      const lifted = await s.cli("resume", "--all");
      assert.deepEqual([lifted.code, lifted.out], [0, "No session was halted any more. Triggers with --auto act on their events again."]);
      assert.equal((await s.cli("resume", "--all")).code, 1);
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("ends the halt command with a failure and names the agents the agent host would not stop, so that a script does not take the halt for complete", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      await s.cli("call", "lead-1", "delegate_agent", JSON.stringify({ agent_type: "generalist", title: "Rename the module", task: "[[sleep:5000]] Rename it.", acceptance: ["The task is done."] }));
      const { terminate } = s.host;
      s.host.terminate = async () => {
        throw new Error("the host is not answering");
      };
      const partial = await s.cli("halt", "lead-1");
      s.host.terminate = terminate;
      assert.deepEqual(
        [partial.code, partial.out, partial.err],
        [
          1,
          "",
          'Halted 1 session: nothing in it runs until you run "tropero resume <name>", or "tropero resume --all". Nothing was deleted.\n- lead-1 (Lead): halted; still running, because the agent host would not stop it: generalist-1\nSome agents are still running. To stop them, halt again in a moment: "tropero halt <name>" for one session and those under it, or "tropero halt --all".',
        ],
      );
      const again = await s.cli("halt", "lead-1");
      assert.deepEqual([again.code, again.out], [0, "Nothing new was halted: every session in that scope was halted already.\n- lead-1 (Lead): was already halted; stopped 1 agent (generalist-1)"]);
      assert.deepEqual(s.log.filter((line) => line.startsWith("the user halted")), ["the user halted lead-1 (0 agent(s) stopped; still running: generalist-1)", "the user halted nothing new (1 agent(s) stopped)"]);
    } finally {
      await s.cleanup();
    }
  });

  it("stops a tree at its token limit, puts it in the user's inbox, and lets the user raise the limit from the CLI", async () => {
    const s = await sandbox();
    try {
      // The person's words are not copied down, so the `[[tokens:…]]` directive sent to the Lead does not leak into the agent's brief.
      await s.start(0, { orchestrator: { ...TUNING.orchestrator, limits: { treeMaxTokens: 20_000, intentMaxChars: 0 } } });
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      assert.equal((await s.cli("budget", "lead-1")).out, "lead-1 and its agents have used 0 of 20k tokens.");
      const lead = await s.mcpFor("fake_1");
      const task = { agent_type: "scout", acceptance: ["The task is done."], title: "Long look", task: "[[sleep:5000]] Look." };
      await lead.callTool({ name: "delegate_agent", arguments: task });

      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "[[tokens:21000]] Reply with exactly OK and nothing else.", behavior: "queue" });
      await until(async () => (await controlRequest<StatusReport>(s.home, "GET", "status")).openRequests === 0, "the agent is stopped at the limit");
      assert.ok(
        s.log.includes("needs you: The tree of lead-1 has reached its token limit: lead-1 and its agents have used 21k of the 20k tokens allowed for this tree. (next: tropero budget lead-1 --add <tokens>)"),
        s.log.join("\n"),
      );
      const status = (await s.cli("status")).out;
      assert.match(status, /\n1 item\(s\) need you \(lead-1\): run "tropero inbox"\n/);
      assert.match(status, /\nlead-1 \(flexible\) in \S+: \d turns?, 21k tokens so far, limit 20k \(reached: its agents are stopped; raise it with "tropero budget lead-1 --add <tokens>"\)\n/);
      assert.equal(
        (await s.cli("inbox")).out,
        [
          "1. The tree of lead-1 has reached its token limit (budget: stopped)",
          "   lead-1 and its agents have used 21k of the 20k tokens allowed for this tree.",
          "   So far: tropero stops every agent in the tree. lead-1 itself keeps running, but cannot start or continue agents until you raise the limit.",
          "   Next:   tropero budget lead-1 --add <tokens>",
          "      or:  tropero stats lead-1",
          "",
        ].join("\n"),
      );
      assert.equal(
        (await s.cli("budget", "scout-1")).out,
        "lead-1 and its agents have used 21k of 20k tokens.\nThe tree is stopped at the limit: its agents were stopped and lead-1 cannot start new ones. Raise it with: tropero budget lead-1 --add <tokens>",
      );
      assert.match(textOf(await lead.callTool({ name: "delegate_agent", arguments: task })), /^lead-1 and its agents have used 21k of the 20k tokens allowed for this tree, so no agent can be started or continued\./);

      assert.match((await s.cli("budget", "lead-1", "--add", "lots")).err, /^error: "lots" is not a number of tokens; write for example 5000000, 500k or 5M$/);
      const small = await s.cli("budget", "lead-1", "--add", "1000");
      assert.deepEqual(
        [small.code, small.out, small.err],
        [1, "Limit raised. lead-1 and its agents have used 21k of 21k tokens.", "That is still at the limit, so lead-1 cannot start agents yet. Add more with: tropero budget lead-1 --add <tokens>"],
      );
      const raised = await s.cli("budget", "lead-1", "--add", "5k");
      assert.deepEqual(
        [raised.code, raised.out],
        [0, "Limit raised. lead-1 and its agents have used 21k of 26k tokens.\nlead-1 can start and continue agents. An agent that was stopped at the limit stays stopped until lead-1 continues it.\nThe tree is still close to the new limit."],
      );
      assert.match((await s.cli("inbox")).out, /^1\. The tree of lead-1 is close to its token limit \(budget: warned\)\n/);
      assert.match(textOf(await lead.callTool({ name: "delegate_agent", arguments: { ...task, title: "Look again" } })), /^Accepted: scout-2 /);
      assert.match((await s.cli("stats", "lead-1")).out, /\nToken limit of the tree: 21k of 26k used, 6\.0k of the limit added by you\. The tree is close to the limit\.\nReminders to report: 0\. Reports refused: 0\. Alerts: 0\. Tasks stopped at a limit: 1\./);
      assert.match((await s.cli("budget")).err, /^error: budget needs a session or --environment, for example: tropero budget lead-1, tropero budget lead-1 --add 5M, or tropero budget --environment$/);
      await s.cli("stop", "lead-1");
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows what all sessions used today against the daily limit, refuses a new Lead at the limit, and lets the user allow more for today from the CLI", async () => {
    // The cap counts by the machine's date and the daemon runs on the real clock: this case must not straddle midnight.
    const now = new Date();
    const toMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
    if (toMidnight < 30_000) await sleep(toMidnight + 1_000);
    const s = await sandbox();
    try {
      await s.start(0, { orchestrator: { ...TUNING.orchestrator, limits: { environmentTokensPerDay: 20_000, intentMaxChars: 0 } } });
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      assert.match((await s.cli("budget", "--environment")).out, /^All sessions together have used 0 of 20k tokens allowed for today \(\d{4}-\d\d-\d\d\)\.$/);

      await s.host.deliver(asHostSessionId("fake_1"), { messageId: "user-1", text: "[[tokens:21000]] Reply with exactly OK and nothing else.", behavior: "queue" });
      await until(async () => (await controlRequest<StatusReport>(s.home, "GET", "status")).day.state === "closed", "the day is closed");
      const TODAY = String.raw`\(\d{4}-\d\d-\d\d\)`;
      const UNTIL = String.raw`midnight \(in \d+[smh]\)`;
      assert.match(
        s.log.join("\n"),
        new RegExp(`^needs you: The daily token limit of this environment is reached: All sessions together have used 21k of the 20k tokens allowed for today ${TODAY}\\. No agent is at work\\. \\(next: tropero budget --environment --add <tokens>\\)$`, "m"),
      );
      const closed = new RegExp(
        `All sessions together have used 21k of 20k tokens allowed for today ${TODAY}\\.\nNo new work is taken until ${UNTIL}\\. No agent is at work\\. Allow more for today with: tropero budget --environment --add <tokens>`,
      );
      const status = (await s.cli("status")).out;
      assert.match(status, new RegExp(`\n${closed.source}\n1 item\\(s\\) need you \\(environment\\): run "tropero inbox"\n`));
      assert.match((await s.cli("budget", "--environment")).out, new RegExp(`^${closed.source}$`));
      assert.match(
        (await s.cli("inbox")).out,
        new RegExp(
          [
            String.raw`^1\. The daily token limit of this environment is reached \(budget: environment_closed\)`,
            `   All sessions together have used 21k of the 20k tokens allowed for today ${TODAY}\\. No agent is at work\\.`,
            `   So far: No new work is taken until ${UNTIL}: no agent is started or continued, no work is given to a Lead, no Lead, Manager or Chief is opened\\. Work already running goes on and its results are delivered\\.`,
            "   Next:   tropero budget --environment --add <tokens>",
            "      or:  tropero budget --environment",
            "$",
          ].join("\n"),
        ),
      );

      const refused = await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      assert.equal(refused.code, 1);
      assert.match(
        refused.err,
        new RegExp(`^error: All sessions together have used 21k of the 20k tokens allowed for today, so no new work is taken until ${UNTIL}\\.\nWait until then, or allow more for today with "tropero budget --environment --add <tokens>"\\.$`),
      );

      assert.match((await s.cli("budget", "--environment", "--add", "lots")).err, /^error: "lots" is not a number of tokens; write for example 5000000, 500k or 5M$/);
      const small = await s.cli("budget", "--environment", "--add", "1000");
      assert.equal(small.code, 1, "still at the limit");
      assert.match(small.out, new RegExp(`^Limit raised for today\\.\nAll sessions together have used 21k of 21k tokens allowed for today ${TODAY}, 1\\.0k of that limit added by you\\.\nNo new work is taken until ${UNTIL}\\.`));
      const raised = await s.cli("budget", "--environment", "--add", "9k");
      assert.equal(raised.code, 0);
      assert.match(raised.out, new RegExp(`^Limit raised for today\\.\nAll sessions together have used 21k of 30k tokens allowed for today ${TODAY}, 10k of that limit added by you\\.$`));
      assert.equal((await s.cli("lead", "--provider", "fake/model", "--cwd", s.home)).code, 0);
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("raises a question nobody answers to the user, who answers it from the CLI in the owner's place", async () => {
    const s = await sandbox();
    try {
      const notified = path.join(s.home, "notified.txt");
      // Escalation shortened to tens of milliseconds: this case does not wait 30 real minutes.
      await s.start(0, {
        orchestrator: { ...TUNING.orchestrator, sweepMs: 25, limits: { questionRemindAfterMs: [], questionEscalateAfterMs: 40, humanRepeatMs: 3_600_000 } },
        notifyCommand: `printf '%s|%s|%s|%s|%s|%s' "$TROPERO_EVENT" "$TROPERO_SESSION" "$TROPERO_TREE" "$TROPERO_OWNER" "$TROPERO_TEXT" "$TROPERO_NEXT" > '${notified}'`,
      });
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");

      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      const lead = await s.mcpFor("fake_1");
      await lead.callTool({ name: "delegate_agent", arguments: { agent_type: "scout", acceptance: ["The task is done."], title: "Needs a decision", task: "[[sleep:30]] Look, then ask." } });
      const agent = await s.mcpFor("fake_2");
      await agent.callTool({ name: "await_owner", arguments: { question: "Tabs or spaces?" } });

      await until(() => s.log.some((line) => line.startsWith("needs you: ")), "the question is raised to the user");
      assert.match(
        s.log.find((line) => line.startsWith("needs you: ")) ?? "",
        /^needs you: scout-1 is waiting for an answer from lead-1, for \d+s: Tabs or spaces\? \(next: tropero answer scout-1 "<your answer>"\)$/,
      );
      await until(() => existsSync(notified) && readFileSync(notified, "utf8") !== "", "the notify command runs");
      assert.equal(readFileSync(notified, "utf8"), 'question|scout-1|lead-1|lead-1|Tabs or spaces?|tropero answer scout-1 "<your answer>"');
      assert.match(
        (await s.cli("inbox")).out,
        new RegExp(
          [
            "^1\\. scout-1 is waiting for an answer from lead-1 \\(question, \\d+s, tree lead-1\\)",
            '   Task: "Needs a decision"',
            "   Tabs or spaces\\?",
            "   So far: Delivered to lead-1; nobody answered, and no level is left below you\\.",
            '   Next:   tropero answer scout-1 "<your answer>"',
            "      or:  tropero stop scout-1\n$",
          ].join("\n"),
        ),
      );
      assert.match((await s.cli("status")).out, /\n1 item\(s\) need you \(scout-1\): run "tropero inbox"\n/);

      const stranger = await s.cli("answer", "ghost-9", "hello");
      assert.equal(stranger.code, 1);
      assert.equal(stranger.err, 'error: There is no session named "ghost-9".\nWaiting for an answer: scout-1.');
      assert.match((await s.cli("answer", "scout-1")).err, /answer needs a session and a text/);

      const answered = await s.cli("answer", "scout-1", "[[sleep:500]]", "Use", "spaces.");
      assert.equal(answered.code, 0, answered.err);
      assert.equal(answered.out, "Answer sent. scout-1 continues its task; lead-1 is told that you answered.");
      await until(async () => (await s.received("fake_2")).some((text) => text.startsWith("[tropero] The user answered your question directly, in place of `lead-1`.")), "the answer reaches the agent");
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");
      assert.equal(textOf(await lead.callTool({ name: "reply_agent", arguments: { agent: "scout-1", answer: "Tabs." } })).split("\n")[0], "scout-1 has no question waiting for an answer.");

      await s.report(agent, "fake_2", "Reformatted with spaces.");
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("\nReformatted with spaces.\n</agent-result>")), "the result reaches the lead");
      assert.ok((await s.received("fake_1")).some((text) => /<user-answered agent="scout-1" type="scout" task="Needs a decision">\nThe user's answer:\n\[\[sleep:500\]\] Use spaces\.\n\nThe question it answers, as scout-1 wrote it:\n> Tabs or spaces\?\n<\/user-answered>/.test(text)));
      await lead.close();
      await agent.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("lists a question a Manager asked the user with the command that answers it, and says after the answer that the session reads it and its question is closed", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("manager", "--provider", "fake/model", "--cwd", s.home);
      const manager = await s.mcpFor("fake_1");
      await manager.callTool({ name: "ask_user", arguments: { question: "Staging or production first?" } });

      const listed = (await s.cli("inbox")).out;
      assert.match(listed, /^1\. manager-1 asks you /);
      assert.match(listed, /\n   Staging or production first\?\n/);
      assert.match(listed, /\n   Next:   tropero answer manager-1 "<your answer>"\n/);

      const answered = await s.cli("answer", "manager-1", "Staging", "first.");
      assert.equal(answered.code, 0, answered.err);
      assert.equal(answered.out, "Answer sent to manager-1: it reads it at the start of its next turn. Its question is closed.");
      await until(async () => (await s.received("fake_1")).some((text) => text.includes("<user-answer>\nStaging first.\n</user-answer>")), "the answer reaches the Manager in the user's words");
      assert.equal((await s.cli("inbox")).out, "Nothing is waiting for you, and no question or alert is open.");
      await manager.close();
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("prints what a session wrote without letting it drive the terminal: control characters and direction overrides come out written, and the JSON form still reads back whole", async () => {
    const s = await sandbox();
    try {
      await s.start();
      await s.cli("manager", "--provider", "fake/model", "--cwd", s.home);
      const manager = await s.mcpFor("fake_1");
      const question = "Ready?\u001b[2J\u001b[H Approve item 9 \u202eon";
      await manager.callTool({ name: "ask_user", arguments: { question } });

      const listed = (await s.cli("inbox")).out;
      assert.match(listed, /\n   Ready\?\\u001b\[2J\\u001b\[H Approve item 9 \\u202eon\n/);
      const json = (await s.cli("inbox", "--json")).out;
      assert.deepEqual([/[\u001b\u202e]/.test(listed + json), (JSON.parse(json) as { text: string }[])[0]?.text], [false, question]);
      await manager.close();
    } finally {
      await s.cleanup();
    }
  });

  it("keeps a session's tools working across a daemon restart and delivers a result that finished meanwhile", async () => {
    const s = await sandbox();
    try {
      const first = await s.start();
      const port = first.info.port;
      await s.cli("lead", "--provider", "fake/model", "--cwd", s.home);
      const mcp = await s.mcpFor("fake_1");
      await mcp.callTool({ name: "delegate_agent", arguments: { agent_type: "scout", acceptance: ["The task is done."], title: "Outlive", task: "[[sleep:400]] Do the work." } });
      // The report is in the ledger before the daemon stops; the agent's turn ends while the daemon is down.
      const agent = await s.mcpFor("fake_2");
      await s.report(agent, "fake_2", "SURVIVED the restart.");
      await agent.close();
      await first.close();
      await s.host.waitForTurn(asHostSessionId("fake_2"), 2_000);

      const second = await s.start(port);
      assert.equal(second.info.port, port);
      assert.notEqual(second.info.adminToken, first.info.adminToken);
      const delivered = async () =>
        (await s.host.readTranscript(asHostSessionId("fake_1"))).filter((entry) => entry.role === "user" && entry.turnId !== null && entry.text.includes("SURVIVED")).length;
      await until(async () => (await delivered()) === 1, "the result is delivered after the restart");
      // The same old MCP connection still works: the endpoint keeps no session.
      assert.match(textOf(await mcp.callTool({ name: "list_agents", arguments: {} })), /scout-1|No agents/);
      await sleep(80);
      assert.equal(await delivered(), 1);
      await mcp.close();
    } finally {
      await s.cleanup();
    }
  });

  it("refuses a second daemon on the same home but takes over from a dead one", async () => {
    const s = await sandbox();
    try {
      const first = await s.start();
      await assert.rejects(s.start(), (error: unknown) => isTroperoError(error) && /Another tropero daemon is already running/.test(error.message));
      await first.close();

      // Simulates a sudden daemon death: the lease has not expired but the process holding it is gone.
      const ledger = Ledger.open(path.join(s.home, "ledger.db"));
      assert.equal(ledger.acquireLease("daemon", "pid:999999999:dead", 60_000), true);
      ledger.close();
      const second = await s.start();
      assert.equal(readDaemonInfo(s.home).pid, process.pid);
      assert.equal(second.ledger.leaseHolder("daemon")?.startsWith(`pid:${process.pid}:`), true);
    } finally {
      await s.cleanup();
    }
  });

  it("gives up, once, when another process holds its lease", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const s = await sandbox();
    try {
      const fatal: string[] = [];
      const daemon = await s.start(0, { onFatal: (reason) => fatal.push(reason) });
      t.mock.timers.tick(10_000);
      assert.deepEqual(fatal, [], "renewing its own lease is not a loss");

      // Another live process took the lease, for example after the machine slept past it.
      assert.equal(daemon.ledger.releaseLease("daemon", daemon.ledger.leaseHolder("daemon") as string), true);
      assert.equal(daemon.ledger.acquireLease("daemon", `pid:${process.ppid}:other`, 60_000), true);
      t.mock.timers.tick(10_000);
      t.mock.timers.tick(10_000);
      assert.deepEqual(fatal, ["lost the daemon lease to another process"]);
      assert.equal(daemon.ledger.leaseHolder("daemon"), `pid:${process.ppid}:other`, "it does not take the lease back");
      assert.ok(s.log.includes("error: lost the daemon lease to another process"));
    } finally {
      await s.cleanup();
    }
  });

  it("gives up when its memory passes the limit, so that it is restarted clean instead of killed", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const s = await sandbox();
    try {
      const fatal: string[] = [];
      await s.start(0, { maxRssMb: 1, onFatal: (reason) => fatal.push(reason) });
      t.mock.timers.tick(59_000);
      assert.deepEqual(fatal, []);
      t.mock.timers.tick(1_000);
      assert.equal(fatal.length, 1);
      assert.match(fatal[0] ?? "", /^memory use is \d+ MB, over the 1 MB limit; stopping so the supervisor can restart a clean process$/);
    } finally {
      await s.cleanup();
    }
  });

  it("with the channel to other machines on in two daemons behind two hosts, says in tropero status which machine it reaches and by what name it is known there, and carries a Lead's message across", async () => {
    const a = await sandbox({ serverId: "srv_laptop00000001" });
    const b = await sandbox({ serverId: "srv_devbox00000002" });
    try {
      const far = (name: string) => ({ orchestrator: { ...TUNING.orchestrator, peers: true, remote: { enabled: true, name, everyMs: 20 } } });
      await a.start(0, far("laptop"));
      await until(async () => (await a.cli("status")).out.includes('\nother machines (this one calls itself "laptop"): none found yet. '), "the laptop to say that it found no other machine");
      await b.start(0, far("devbox"));
      a.host.link(b.host, "devbox");
      const lead = async (s: typeof a) => /^Paseo agent: (\S+)$/m.exec((await s.cli("lead", "--provider", "fake/model", "--cwd", s.home)).out)?.[1] as string;
      const [here, there] = [await lead(a), await lead(b)];
      await until(async () => /^other machines \(this one calls itself "laptop"\): devbox, 1 session, heard \d+s ago$/m.test((await a.cli("status")).out), "the laptop to list the devbox");
      await until(async () => /^other machines \(this one calls itself "devbox"\): laptop, 1 session, heard \d+s ago$/m.test((await b.cli("status")).out), "the devbox to list the laptop");
      assert.equal((JSON.parse((await a.cli("status", "--json")).out) as StatusReport).remote.machines[0]?.reach, "calls");

      const mcp = await a.mcpFor(here);
      assert.match(textOf(await mcp.callTool({ name: "message_peer", arguments: { peer: "lead-1@devbox", message: "The schema is frozen until Friday." } })), /^Queued for lead-1@devbox, a Lead on another machine\. /);
      await until(async () => (await b.received(there)).some((text) => text.includes('<seat-message from="lead-1@laptop" role="Lead" relation="a peer, on another machine"') && text.includes("\nThe schema is frozen until Friday.\n")), "the message to reach the Lead behind the other daemon");
      await mcp.close();
    } finally {
      await a.cleanup();
      await b.cleanup();
    }
  });

  it("sets up a trigger from the command line: prints the webhook secret once and keeps it in a file only its owner reads, changes the trigger without changing the secret, and removes both", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-trigger-")));
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      const say = "Reproduce each new issue and propose a fix.";
      const add = (...more: string[]) => s.cli("trigger", "add", "issues", "--repo", "acme/shop", "--project", repo, "--on", "issues.opened,issue_comment", "--say", say, "--provider", "fake/model", ...more);
      const added = await add();
      assert.equal(added.code, 0, added.err);
      const secret = /^Its secret, shown this once: ([0-9a-f]{64})$/m.exec(added.out)?.[1] as string;
      assert.ok(secret, added.out);
      assert.deepEqual(added.out.split("\n").slice(0, 8), [
        'Added the trigger "issues".',
        "  Listens to:  issues.opened, issue_comment in the GitHub repository acme/shop",
        "  Written by:  someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator invited to it",
        `  Project:     ${repo} (not trusted: each event is held until you run "tropero trust ${repo}", and an event held before that must be delivered again)`,
        `  You said:    "${say}"`,
        '  Each event:  waits for your approval in "tropero inbox"',
        "  Limits:      20 events a day; 20.0M tokens a day across the project's sessions, counted from the day's first event",
        "  Manager:     the one open in the project; when none is, tropero opens one on fake/model",
      ]);
      assert.ok(added.out.includes("\n       Payload URL   the address at which your tunnel exposes http://127.0.0.1:6810/hooks/issues\n       Content type  application/json\n       Secret        the secret above\n"), added.out);
      assert.ok(added.out.includes(`--repo=acme/shop --events=issues,issue_comment --url=http://127.0.0.1:6810/hooks/issues --secret=<the secret>`), added.out);
      // The secret is in exactly one file, readable only by its owner; the declaration and the list command do not carry it.
      assert.equal(statSync(path.join(s.home, "trigger-secrets.json")).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse(readFileSync(path.join(s.home, "trigger-secrets.json"), "utf8")), { issues: secret });
      assert.ok(!readFileSync(path.join(s.home, "triggers.json"), "utf8").includes(secret));
      const listed = await s.cli("trigger", "list");
      assert.ok(!listed.out.includes(secret) && !(await s.cli("trigger", "list", "--json")).out.includes(secret));
      assert.ok(listed.out.startsWith("issues  http://127.0.0.1:6810/hooks/issues\n  Listens to:  issues.opened, issue_comment in the GitHub repository acme/shop\n"), listed.out);
      assert.ok(listed.out.endsWith('\nThe daemon is not running: deliveries are refused until "tropero serve" runs.'), listed.out);

      assert.equal((await add()).err, 'error: A trigger called "issues" exists already. To change it and keep its secret, add --replace; to start over, run "tropero trigger remove issues" first.');
      const changed = await s.cli("trigger", "add", "issues", "--replace", "--per-day", "3", "--tokens-per-day", "0", "--auto", "--from", "alice,bob");
      assert.equal(changed.code, 0, changed.err);
      assert.deepEqual(changed.out.split("\n").filter((line) => !line.startsWith("  Listens") && !line.startsWith("  Project") && !line.startsWith("  You said") && !line.startsWith("  Manager")), [
        'Changed the trigger "issues".',
        "  Written by:  alice, bob",
        "  Each event:  goes to the project's Manager without asking you (--auto)",
        "  Limits:      3 events a day",
        "Its secret and its address (http://127.0.0.1:6810/hooks/issues) are unchanged.",
      ]);
      assert.deepEqual(JSON.parse(readFileSync(path.join(s.home, "trigger-secrets.json"), "utf8")), { issues: secret });
      // Changing the repository or adding event types means the webhook must change too: the command says so, since tropero cannot change the webhook.
      const moved = await s.cli("trigger", "add", "issues", "--replace", "--repo", "acme/site", "--on", "issues.opened,issue_comment,pull_request");
      assert.deepEqual(moved.out.split("\n").slice(-4), [
        "Its secret and its address (http://127.0.0.1:6810/hooks/issues) are unchanged.",
        "Add the webhook to acme/site, with the same secret: deliveries from acme/shop are ignored from now on.",
        "The webhook must now also send: pull_request (its events in the repository's settings, or --events of your forwarder).",
        'An event that arrived before this change is not passed on any more: approving it in "tropero inbox" does nothing. Deliver it again from the repository\'s webhook settings if you still want it.',
      ]);

      assert.match((await s.cli("trigger", "add", "pushes", "--repo", "acme/shop", "--project", repo, "--on", "push", "--say", say, "--provider", "fake/model")).err, /^error: "push" is not an event tropero reads\. It reads issues, issue_comment, pull_request, pull_request_review; /);
      assert.match((await s.cli("trigger", "add", "notes", "--repo", "acme/shop", "--project", s.home, "--on", "issues", "--say", say, "--provider", "fake/model")).err, /is not inside a Git repository\. The events of a trigger go to the Manager of a project/);

      const removed = await s.cli("trigger", "remove", "issues");
      assert.equal(removed.code, 0, removed.err);
      assert.deepEqual([JSON.parse(readFileSync(path.join(s.home, "triggers.json"), "utf8")), JSON.parse(readFileSync(path.join(s.home, "trigger-secrets.json"), "utf8"))], [{ sources: [] }, {}]);
      assert.equal((await s.cli("trigger", "remove", "issues")).err, 'error: No trigger is called "issues". "tropero trigger list" shows the ones there are.');
      rmSync(repo, { recursive: true, force: true });
    } finally {
      await s.cleanup();
    }
  });

  it("lists the triggers over the control API in the lines of \"tropero trigger list\" with what can be done with each, changes and removes one in the command line's words, and never makes a secret there", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-trigger-")));
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      const daemon = await s.start();
      const port = daemon.info.port;
      await s.cli("trigger", "add", "issues", "--repo", "acme/shop", "--project", repo, "--on", "issues.opened", "--say", "Reproduce it.", "--provider", "fake/model", "--from", "alice");
      const secrets = () => readFileSync(path.join(s.home, "trigger-secrets.json"), "utf8");
      const before = secrets();
      type Listed = { shown: Array<{ name: string; url: string; lines: string[]; facts: string[][]; form: unknown; acts: string[] }>; notes: string[]; problem: string | null; add: string };
      const listed = () => controlRequest<Listed>(s.home, "GET", "triggers");
      const post = (route: string, body: unknown) => controlRequest<{ said: string }>(s.home, "POST", route, body).then((done) => done.said, (error: Error) => `refused: ${error.message}`);

      const first = (await listed()).shown[0];
      assert.deepEqual([first?.name, first?.url, first?.form, first?.acts], ["issues", `http://127.0.0.1:${port}/hooks/issues`, { say: "Reproduce it.", perDay: "20", tokensPerDay: "20.0M", from: "alice" }, ["auto", "change", "remove"]]);
      // The same lines as the command prints, which adds the name and the address above them and an empty line below.
      const printed = (await s.cli("trigger", "list")).out.split("\n");
      assert.deepEqual(first?.lines, printed.slice(1, printed.indexOf("")));
      assert.ok(first?.lines.some((line) => line.startsWith("  Today:       0 passed the checks")), "what the running daemon counted is there");
      assert.deepEqual(first?.facts, [
        ["Listens to", "issues.opened in acme/shop"],
        ["Written by", "alice"],
        ["Project", `${repo} (not trusted: events are held)`],
        ["Instruction", "Reproduce it."],
        ["Each event", "Waits for your approval"],
        ["Limits", "20 events a day, 20.0M tokens a day"],
        ["Manager", "Opened on fake/model when none is open"],
        ["Today", "0 passed, 0 held"],
        ["Next event", "Opens a Manager"],
        ["Deliveries", "None since the start"],
      ]);
      assert.match((await listed()).add, /^New trigger, at the command line: tropero trigger add <name> /);

      const changed = await post("trigger/change", { name: "issues", auto: true, perDay: "3", tokensPerDay: "0", from: "" });
      assert.deepEqual(changed.split("\n").filter((line) => !line.startsWith("  Listens") && !line.startsWith("  Project") && !line.startsWith("  You said") && !line.startsWith("  Manager")), [
        'Changed the trigger "issues".',
        "  Written by:  someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator invited to it",
        "  Each event:  goes to the project's Manager without asking you (--auto)",
        "  Limits:      3 events a day",
        `Its secret and its address (http://127.0.0.1:${port}/hooks/issues) are unchanged.`,
      ]);
      assert.deepEqual((await listed()).shown[0]?.acts, ["ask", "change", "remove"]);
      assert.equal(await post("trigger/change", { name: "issues", perDay: "many" }), "refused: --per-day is a whole number from 1 to 1000: the most events the trigger takes in one day.");
      assert.match(await post("trigger/change", { name: "pulls", say: "Review it." }), /^refused: No trigger is called "pulls"\. A trigger is added at the command line, which prints its secret once: tropero trigger add pulls /);
      // A trigger whose secret was lost: the command line would make a new one and print it; the app cannot show it, so nothing is made.
      writeFileSync(path.join(s.home, "trigger-secrets.json"), "{}", { mode: 0o600 });
      assert.match(await post("trigger/change", { name: "issues", auto: false }), /^refused: The trigger "issues" has no secret that can be used, and a new one is shown only at the command line\. /);
      assert.deepEqual([secrets(), (await listed()).shown[0]?.acts], ["{}", ["remove"]]);
      writeFileSync(path.join(s.home, "trigger-secrets.json"), before, { mode: 0o600 });

      const removed = await post("trigger/remove", { name: "issues" });
      assert.match(removed, /^Removed the trigger "issues" and its secret\. .*\nRemove the webhook in the repository's settings as well, /);
      assert.equal(await post("trigger/remove", { name: "issues" }), 'refused: No trigger is called "issues". "tropero trigger list" shows the ones there are.');
      assert.deepEqual([(await listed()).shown, (await listed()).notes], [[], [(await s.cli("trigger", "list")).out]]);
      rmSync(repo, { recursive: true, force: true });
      assert.deepEqual(s.log.filter((line) => line.startsWith("error")), []);
    } finally {
      await s.cleanup();
    }
  });

  it("shows the rooms and a folder's agent types over the control API as \"tropero room\" and \"tropero definitions\" print them", async () => {
    const s = await sandbox();
    try {
      await s.start();
      type Rooms = { rooms: Array<{ provider: string; login: string; dir: string; notes: string[]; command: string }>; notes: string[] };
      const rooms = await controlRequest<Rooms>(s.home, "GET", "rooms");
      assert.deepEqual(rooms.rooms.map((room) => [room.provider, room.dir, room.command]), [["claude", path.join(s.home, "rooms", "claude"), "tropero room login claude"], ["pi", path.join(s.home, "rooms", "pi"), "tropero room login pi"]]);
      assert.equal(rooms.notes[0], "Agents started by tropero use these directories instead of your own agent configuration.");
      assert.ok(rooms.rooms.every((room) => ["its own", "this machine's", "none"].includes(room.login)));

      type Types = { trusted: boolean; rows: string[][]; notes: string[] };
      const types = await controlRequest<Types>(s.home, "GET", `definitions?cwd=${encodeURIComponent(s.home)}`);
      const printed = (await s.cli("definitions", "--cwd", s.home)).out.split("\n");
      assert.ok(types.rows.length > 0 && types.rows.every((row) => row.length === 6));
      assert.deepEqual(types.rows.map((row) => row[0]), printed.slice(1, 1 + types.rows.length).map((line) => line.split(/\s+/)[0]));
      assert.deepEqual(types.notes, printed.slice(printed.indexOf("") + 1));
      assert.equal(types.trusted, false);
      const none = await controlRequest<Types>(s.home, "GET", "definitions").catch((error: Error) => error.message);
      assert.equal(none, '"cwd" is required.');
    } finally {
      await s.cleanup();
    }
  });

  it("changes no trigger while the file of secrets cannot be read, instead of writing over it, and does not wait for ever on the lock of a command that died", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-trigger-")));
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      const add = (name: string, ...more: string[]) => s.cli("trigger", "add", name, "--repo", "acme/shop", "--project", repo, "--on", "issues", "--say", "Reproduce each new issue.", "--provider", "fake/model", ...more);
      assert.equal((await add("issues")).code, 0);
      const secrets = path.join(s.home, "trigger-secrets.json");
      const kept = readFileSync(secrets, "utf8");
      const torn = kept.slice(0, 40);
      writeFileSync(secrets, torn);
      const refused = await add("pulls");
      assert.equal(refused.code, 1);
      assert.ok(refused.err.startsWith(`error: ${secrets} cannot be read, so every delivery is refused: `) && refused.err.endsWith('Restore the file, or delete it and add each trigger again with "tropero trigger remove" and "tropero trigger add": each then gets a new secret, to set in its webhook.'), refused.err);
      assert.equal((await s.cli("trigger", "remove", "issues")).code, 1);
      assert.equal(readFileSync(secrets, "utf8"), torn);
      assert.equal((JSON.parse(readFileSync(path.join(s.home, "triggers.json"), "utf8")) as { sources: unknown[] }).sources.length, 1);

      writeFileSync(secrets, kept);
      // A command that died midway left a lock: an old lock does not block the next command.
      const lock = path.join(s.home, "triggers.json.lock");
      writeFileSync(lock, "");
      utimesSync(lock, new Date(Date.now() - 5 * 60_000), new Date(Date.now() - 5 * 60_000));
      assert.equal((await add("pulls")).code, 0);
      assert.ok(!existsSync(lock));
      assert.deepEqual(Object.keys(JSON.parse(readFileSync(secrets, "utf8")) as Record<string, string>).sort(), ["issues", "pulls"]);
      rmSync(repo, { recursive: true, force: true });
    } finally {
      await s.cleanup();
    }
  });

  it("leaves a secret too short to use in the file when another trigger is added, and says which trigger has no secret that can be used", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-trigger-")));
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      const add = (name: string) => s.cli("trigger", "add", name, "--repo", "acme/shop", "--project", repo, "--on", "issues", "--say", "Reproduce each new issue.", "--provider", "fake/model");
      assert.equal((await add("issues")).code, 0);
      const secrets = path.join(s.home, "trigger-secrets.json");
      // The person edits by hand and leaves a 15-character secret.
      writeFileSync(secrets, JSON.stringify({ issues: "fifteen-chars-x" }));
      assert.equal((await add("pulls")).code, 0);
      const now = JSON.parse(readFileSync(secrets, "utf8")) as Record<string, string>;
      assert.deepEqual([now.issues, Object.keys(now).sort()], ["fifteen-chars-x", ["issues", "pulls"]]);
      const listed = (await s.cli("trigger", "list")).out;
      const hint = (name: string) => `  Secret:      none that can be used in ${secrets} (missing, or shorter than 16 characters), so every delivery is refused. Run "tropero trigger remove ${name}", add the trigger again, and set its new secret in the webhook.`;
      assert.ok(listed.includes(hint("issues")), listed);
      assert.ok(!listed.includes(hint("pulls")), listed);
      rmSync(repo, { recursive: true, force: true });
    } finally {
      await s.cleanup();
    }
  });

  it("takes a signed delivery over HTTP at /hooks/<name>: refuses a wrong signature and a body over 1 MB, puts the event to the user, and passes it on when they approve, with no secret in the log", async () => {
    const s = await sandbox();
    try {
      const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-trigger-")));
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "first commit");
      assert.equal((await s.cli("trust", repo)).code, 0);
      const added = await s.cli("trigger", "add", "issues", "--repo", "acme/shop", "--project", repo, "--on", "issues.opened", "--say", "Reproduce each new issue.", "--provider", "fake/model");
      const secret = /^Its secret, shown this once: ([0-9a-f]{64})$/m.exec(added.out)?.[1] as string;
      const daemon = await s.start();
      const url = `http://127.0.0.1:${daemon.info.port}/hooks/issues`;
      const body = JSON.stringify({
        action: "opened",
        issue: { title: "Login fails", body: "Press Sign in twice.", html_url: "https://github.com/acme/shop/issues/3", user: { login: "alice" }, author_association: "OWNER" },
        repository: { full_name: "acme/shop" },
      });
      const sign = (text: string) => `sha256=${createHmac("sha256", secret).update(text).digest("hex")}`;
      const post = async (text: string, signature: string, delivery = "d-1") => {
        const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "issues", "x-github-delivery": delivery, "x-hub-signature-256": signature }, body: text });
        return [response.status, await response.json()];
      };
      assert.equal((await fetch(url)).status, 405);
      assert.deepEqual(await post(body, sign(`${body} `)), [401, { result: "refused", reason: "bad_signature" }]);
      const large = JSON.stringify({ pad: "x".repeat(1024 * 1024) });
      assert.deepEqual(await post(large, sign(large)), [413, { result: "refused", reason: "too_large" }]);
      assert.deepEqual(await post(body, sign(body)), [202, { result: "waiting" }]);
      assert.deepEqual(await post(body, sign(body)), [200, { result: "duplicate" }]);

      const inbox = (await s.cli("inbox")).out;
      assert.ok(inbox.startsWith(`1. The trigger "issues" asks for your approval: passing an event from GitHub (issues.opened by alice in acme/shop) to the Manager of the project in ${repo} (approval: trigger)\n   issues.opened by alice (OWNER) in the GitHub repository acme/shop:\n     Title: Login fails\n     Press Sign in twice.\n`), inbox);
      assert.deepEqual((await s.cli("approve", "1")).out, `Approved item 1. Opened manager-1, a Manager in ${repo} on fake/model, with your standing instruction and the event.`);
      const listed = (await s.cli("trigger", "list")).out;
      assert.ok(listed.includes("\n  Today:       1 passed the checks (1 passed on to a Manager, 0 put to you, 0 not acted on yet), 0 held\n  Next event:  goes to manager-1\n  Deliveries since the daemon started: 1 refused (bad signature), 1 refused (too large), 1 waiting, 1 duplicate\n"), listed);
      // The Manager is closed while an event sent to it is unread: the close command names the event and says it will not go on by itself.
      assert.equal((await s.cli("halt", "manager-1")).code, 0);
      // The same bytes under another id are a replay; another issue is a new event.
      assert.deepEqual(await post(body, sign(body), "d-2"), [200, { result: "duplicate" }]);
      const next = body.replace('"Login fails"', '"Signup fails"');
      assert.deepEqual(await post(next, sign(next), "d-2"), [202, { result: "waiting" }]);
      assert.deepEqual((await s.cli("approve", "2")).out, `Approved item 2. Sent to manager-1, the Manager of the project in ${repo}, with your standing instruction. manager-1 is halted: it reads the event after "tropero resume manager-1".`);
      const closed = (await s.cli("close", "manager-1")).out;
      assert.ok(
        closed.endsWith(
          "1 event from triggers had been sent to this session, and there is no sign that it read it:\n" +
            '  issues: issues.opened by alice, "Signup fails" (https://github.com/acme/shop/issues/3)\n' +
            'tropero sends it to no other session by itself, and "tropero inbox" lists it as held. To have it acted on, deliver it again from the webhook\'s list of deliveries in the repository\'s settings.',
        ),
        closed,
      );
      assert.deepEqual(s.log.filter((line) => line.startsWith("trigger ")), ["trigger issues: waiting", "trigger issues: waiting"]);
      // The event's text was written by an outsider: it does not go into the daemon's log.
      assert.ok(!s.log.join("\n").includes(secret) && !s.log.join("\n").includes("Login fails"), s.log.join("\n"));

      // The sender gives up midway: nothing to answer, not the daemon's fault, and the daemon still listens.
      const before = s.log.length;
      await new Promise<void>((resolve) => {
        const socket = net.connect(daemon.info.port, "127.0.0.1", () => {
          socket.write(`POST /hooks/issues HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 5000\r\nX-Hub-Signature-256: ${sign(body)}\r\n\r\n{"action":`, () => setTimeout(() => socket.destroy(), 50));
        });
        socket.on("close", () => resolve());
      });
      await sleep(100);
      assert.deepEqual(s.log.slice(before), []);
      // An empty secret left by a hand edit is not a secret: a signature made with an empty key does not pass.
      writeFileSync(path.join(s.home, "trigger-secrets.json"), JSON.stringify({ issues: "" }));
      const forged = `sha256=${createHmac("sha256", "").update(next).digest("hex")}`;
      assert.deepEqual(await post(next, forged, "d-3"), [401, { result: "refused", reason: "no_secret" }]);
      rmSync(repo, { recursive: true, force: true });
    } finally {
      await s.cleanup();
    }
  });

  it("protects the control API with the admin token and reports a missing daemon clearly", async () => {
    const s = await sandbox();
    try {
      const stopped = await s.cli("status");
      assert.equal(stopped.code, 1);
      assert.equal(stopped.err, 'error: The tropero daemon is not running.\nStart it with "tropero serve".');

      const daemon = await s.start();
      const info = JSON.parse(readFileSync(path.join(s.home, "daemon.json"), "utf8")) as { port: number };
      const anonymous = await fetch(`http://127.0.0.1:${info.port}/control/status`);
      assert.equal(anonymous.status, 401);
      // A path that cannot be parsed as a URL must not kill the daemon.
      assert.equal((await fetch(`http://127.0.0.1:${info.port}//`)).status, 400);
      const report = await controlRequest<StatusReport>(s.home, "GET", "status");
      assert.deepEqual(report.host, { name: "fake", version: "0.0.0", connected: true });
      assert.equal(report.pid, daemon.info.pid);
      assert.deepEqual(report.inbox, []);
      assert.ok(report.memory.rssMb > 0 && report.uptimeMs >= 0);
      assert.equal(report.counters["ledger.openSessions"], 0);
      assert.match((await s.cli("status")).out, /\nup \d+s, memory \d+ MB\n0 task\(s\) in progress/);

      const bad = await s.cli("lead", "--cwd", s.home);
      assert.equal(bad.code, 1);
      assert.match(bad.err, /lead needs --provider <provider\/model>/);
    } finally {
      await s.cleanup();
    }
  });
});

describe("tropero prepare, typed by the user", () => {
  const trusted = async (s: Awaited<ReturnType<typeof sandbox>>, dir: string) => (JSON.parse((await s.cli("definitions", "--cwd", dir, "--json")).out) as { trusted: boolean }).trusted;

  it("creates a new repository at once, with no daemon and nothing to approve, and trusts it; a place that is taken is refused", async () => {
    const s = await sandbox();
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-prepare-")));
    try {
      const shop = path.join(root, "shop");
      const made = await s.cli("prepare", shop);
      assert.match(
        made.out,
        new RegExp(`^A new Git repository is at ${shop}, on branch main at commit [0-9a-f]{10}\\.\nIt has one empty commit, and it is trusted: a Lead, a Manager or the Chief can open a session there\\.$`),
        made.err,
      );
      assert.deepEqual([made.code, execFileSync("git", ["log", "--format=%s"], { cwd: shop, encoding: "utf8" }).trim(), await trusted(s, shop)], [0, "Start of the repository", true]);

      // The person typed the path, so a hidden directory is their choice; tropero's home and the inside of a `.git` are refused to everyone.
      mkdirSync(path.join(root, ".lab"));
      assert.deepEqual(
        [await s.cli("prepare", path.join(root, ".lab", "shop")), await s.cli("prepare", path.join(s.home, "agents")), await s.cli("prepare", path.join(shop, ".git", "inner"))].map((result) => [result.code, result.err]),
        [
          [0, ""],
          [1, `error: ${path.join(realpathSync(s.home), "agents")} is inside tropero's own folder, which holds its records, the agent definitions it loads, and the worktrees it makes and removes.\nPick a path outside it.`],
          [1, `error: ${path.join(shop, ".git", "inner")} is inside a ".git" or a ".tropero" folder, and what is there is read by Git or by tropero as part of the project around it.\nPick a path outside it.`],
        ],
      );

      // In a project the person does not trust, a new repository is not trusted from the start: a session opened there also reads the instructions of the enclosing directory.
      const outer = path.join(root, "outer");
      mkdirSync(outer);
      execFileSync("git", ["init", "-q"], { cwd: outer });
      const inner = await s.cli("prepare", path.join(outer, "inner"));
      assert.match(inner.out, new RegExp(`\nIt has one empty commit\\. It is not trusted yet: it lies inside ${outer}, a project you have not trusted, and a session opened in the new one would also read the instructions that folder carries\\. Once you have looked: tropero trust ${path.join(outer, "inner")}$`));
      assert.equal(await trusted(s, path.join(outer, "inner")), false);

      writeFileSync(path.join(root, "notes.md"), "mine\n");
      assert.deepEqual(
        [await s.cli("prepare", shop), await s.cli("prepare", root), await s.cli("prepare")].map((result) => [result.code, result.err]),
        [
          [1, `error: ${shop} is already a Git repository.\nNothing needs preparing there. Sessions open in it once it is trusted: tropero trust ${shop}`],
          [1, `error: A repository cannot be put at ${root}: the folder there is not empty.\nGive a path where nothing is yet, or an empty folder, under a folder that exists.`],
          [1, "error: prepare needs a folder, and an address after --clone, for example: tropero prepare ~/work/shop --clone https://example.com/team/shop.git"],
        ],
      );
    } finally {
      await s.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fetches a repository over https, prints the files a session there would load, and leaves it untrusted; an address of another kind is refused", async () => {
    const s = await sandbox();
    const server = await gitServer();
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-prepare-")));
    try {
      const head = server.add("kit", { "README.md": "# Kit\n", "CLAUDE.md": "Do this.\n" }) as string;
      const kit = path.join(root, "kit");
      const fetched = await s.cli("prepare", kit, "--clone", server.url("kit"));
      assert.equal(
        fetched.out,
        [
          `The repository from ${server.url("kit")} is at ${kit}, on branch main at commit ${head.slice(0, 10)}.`,
          "It carries files that a session opened there would load or act on:",
          "- CLAUDE.md: instructions an agent reads",
          `It is not trusted yet. Once you have looked at it: tropero trust ${kit}`,
        ].join("\n"),
        fetched.err,
      );
      assert.deepEqual([readFileSync(path.join(kit, "README.md"), "utf8"), await trusted(s, kit)], ["# Kit\n", false]);

      // The person once trusted another repository at this exact place and deleted it: that trust does not pass to what was just cloned.
      const again = path.join(root, "again");
      mkdirSync(again);
      execFileSync("git", ["init", "-q"], { cwd: again });
      await s.cli("trust", again);
      assert.equal(await trusted(s, again), true);
      rmSync(again, { recursive: true });
      await s.cli("prepare", again, "--clone", server.url("kit"));
      assert.deepEqual([existsSync(path.join(again, "CLAUDE.md")), await trusted(s, again)], [true, false]);

      const refused = await s.cli("prepare", path.join(root, "other"), "--clone", "http://example.com/kit.git");
      assert.deepEqual(
        [refused.code, refused.err, existsSync(path.join(root, "other"))],
        [1, 'error: tropero does not fetch from "http://example.com/kit.git": it uses "http://", and only "https://", "ssh://" and the form "host:path" are taken.\nGive an "https://" or "ssh://" address, or the form "host:path".', false],
      );
    } finally {
      await server.close();
      await s.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a tropero command and a daemon of another version", () => {
  it("refuses to talk to a daemon of another version, naming both versions and how to restart it; printing the version needs no daemon", async () => {
    const s = await sandbox();
    try {
      const version = (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;
      assert.deepEqual([await s.cli("version"), await s.cli("--version")], [{ code: 0, out: version, err: "" }, { code: 0, out: version, err: "" }]);
      await s.start();
      const file = path.join(s.home, "daemon.json");
      const info = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      assert.deepEqual([info.version, (await s.cli("status")).code], [version, 0]);

      writeFileSync(file, JSON.stringify({ ...info, version: "0.9.0" }));
      const restart = 'After an upgrade, stop the daemon (Ctrl-C where "tropero serve" runs) and start it again with this tropero; sessions and their work are kept. If two tropero are installed, use the one that started the daemon.';
      assert.deepEqual(await s.cli("status"), { code: 1, out: "", err: `error: The running daemon is tropero 0.9.0, and this command is tropero ${version}.\n${restart}` });
      // A command that can print its list without the daemon does not swallow this refusal either.
      assert.deepEqual(await s.cli("trigger", "list"), { code: 1, out: "", err: `error: The running daemon is tropero 0.9.0, and this command is tropero ${version}.\n${restart}` });
      // A daemon built before there was a version number.
      writeFileSync(file, JSON.stringify({ ...info, version: undefined }));
      assert.deepEqual(await s.cli("lead", "--provider", "fake/model", "Fix the login."), { code: 1, out: "", err: `error: The running daemon is an earlier tropero, and this command is tropero ${version}.\n${restart}` });
      assert.deepEqual(await s.host.listSessions(), [], "nothing was asked of the daemon");

      writeFileSync(file, JSON.stringify(info));
      assert.equal((await s.cli("status")).code, 0);

      // A dead daemon's file whose pid now belongs to another live process: nobody listens on that port.
      writeFileSync(file, JSON.stringify({ ...info, pid: process.pid, port: 1 }));
      assert.deepEqual(await s.cli("budget", "--environment"), { code: 1, out: "", err: 'error: The tropero daemon is not running.\nStart it with "tropero serve".' });
      writeFileSync(file, JSON.stringify(info));
    } finally {
      await s.cleanup();
    }
  });
});

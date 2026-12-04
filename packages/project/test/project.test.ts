import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DECLARATION_FILE, NO_DECLARATION, declarationAt, parseDeclaration, runCommand, runGate, type Gate } from "@tropero/project";

const roots: string[] = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function temp(): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-project-")));
  roots.push(root);
  return root;
}

async function waitFor(holds: () => boolean): Promise<void> {
  const until = Date.now() + 5_000;
  while (!holds()) {
    assert.ok(Date.now() < until, "it did not happen within five seconds");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const FULL = {
  gates: [
    { name: "test", run: "npm test" },
    { name: "lint", run: "npm run lint", required: false, timeoutSeconds: 120, retries: 1 },
  ],
  integration: { mode: "merge", approval: "human" },
  worktree: { setup: "npm ci", setupTimeoutSeconds: 900, rebuildable: ["node_modules/", "packages/web/dist/"] },
};

describe("what the user declares for a project", () => {
  it("is read with its defaults filled in, and each gate carries a mark of its own definition", () => {
    const read = parseDeclaration(JSON.stringify(FULL));
    assert.ok(read.ok);
    const [test, lint] = read.declaration.gates as [Gate, Gate];
    assert.deepEqual({ ...test, hash: "" }, { name: "test", run: "npm test", required: true, timeoutSeconds: 600, retries: 0, hash: "" });
    assert.deepEqual({ ...lint, hash: "" }, { name: "lint", run: "npm run lint", required: false, timeoutSeconds: 120, retries: 1, hash: "" });
    assert.deepEqual([read.declaration.integration, read.declaration.worktree], [FULL.integration, FULL.worktree]);

    // A changed command is a changed hash: evidence for the old definition does not count for the new one.
    const changed = parseDeclaration(JSON.stringify({ gates: [{ name: "test", run: "npm test -- --bail" }] }));
    assert.ok(changed.ok);
    assert.notEqual(changed.declaration.gates[0]?.hash, test.hash);
    const same = parseDeclaration(JSON.stringify({ gates: [{ name: "test", run: "npm test", required: true }] }));
    assert.ok(same.ok);
    assert.equal(same.declaration.gates[0]?.hash, test.hash);

    const empty = parseDeclaration("{}");
    assert.ok(empty.ok);
    assert.deepEqual(empty.declaration, NO_DECLARATION);
  });

  it("is refused as a whole, naming each key, when anything in it is not understood", () => {
    const read = parseDeclaration(
      JSON.stringify({
        gate: [],
        gates: [{ name: "Test!", run: "" }, { name: "a", run: "x", retries: 9, timeoutSeconds: 0, always: true }, { name: "a", run: "y" }],
        integration: { mode: "squash", approval: "nobody" },
        worktree: { setup: 5, rebuildable: ["*", "node_modules/"] },
      }),
    );
    assert.ok(!read.ok);
    assert.deepEqual(read.problems, [
      "gate is not a known key (known: gates, integration, worktree)",
      "gates[0].run must be a non-empty string",
      'gates[0].name must be lower-case letters, digits, "-" or "_", at most 32 characters',
      "gates[1].always is not a known key (known: name, run, required, timeoutSeconds, retries)",
      "gates[1].timeoutSeconds must be a whole number from 1 to 3600",
      "gates[1].retries must be a whole number from 0 to 2",
      "gates[2].name repeats the name of an earlier gate",
      'worktree.rebuildable[0] must be a directory name such as "node_modules/" or a path from the repository root, without wildcards',
      "integration.mode must be one of: ff, merge",
      "integration.approval must be one of: manager, human",
      "worktree.setup must be a non-empty string",
    ]);
    const broken = parseDeclaration("{ gates: ");
    assert.ok(!broken.ok);
    assert.match(broken.problems[0] as string, /^it is not valid JSON: /);
  });

  it("is the one committed on the commit asked about: an edit in a working directory, or a commit on another branch, does not change it", async () => {
    const repo = path.join(temp(), "repo");
    mkdirSync(path.join(repo, ".tropero"), { recursive: true });
    sh(repo, "init", "-q", "-b", "main");
    sh(repo, "config", "user.name", "Test");
    sh(repo, "config", "user.email", "test@example.invalid");
    writeFileSync(path.join(repo, DECLARATION_FILE), JSON.stringify({ gates: [{ name: "test", run: "npm test" }] }));
    sh(repo, "add", "-A");
    sh(repo, "commit", "-q", "-m", "declare the gates");
    const target = sh(repo, "rev-parse", "HEAD");

    // An agent removes the gate on its branch, and then edits further in the working directory.
    sh(repo, "checkout", "-q", "-b", "work");
    writeFileSync(path.join(repo, DECLARATION_FILE), JSON.stringify({ gates: [] }));
    sh(repo, "commit", "-q", "-am", "drop the gates");
    const branch = sh(repo, "rev-parse", "HEAD");
    writeFileSync(path.join(repo, DECLARATION_FILE), "not even JSON");

    const [onTarget, onBranch] = [await declarationAt(repo, target), await declarationAt(repo, branch)];
    assert.ok(onTarget.ok && onBranch.ok);
    assert.deepEqual([onTarget.declaration.gates.map((gate) => gate.name), onTarget.declared, onBranch.declaration.gates], [["test"], true, []]);

    sh(repo, "rm", "-q", "-f", DECLARATION_FILE);
    sh(repo, "commit", "-q", "-m", "no declaration");
    const none = await declarationAt(repo, sh(repo, "rev-parse", "HEAD"));
    assert.ok(none.ok);
    assert.deepEqual([none.declared, none.declaration], [false, NO_DECLARATION]);
  });
});

describe("a declared command", () => {
  const run = (cwd: string, command: string, extra: Partial<Parameters<typeof runCommand>[0]> = {}) =>
    runCommand({ command, cwd, timeoutMs: 20_000, logPath: path.join(cwd, "logs", "run.log"), ...extra });

  it("passes or fails by its exit code alone, and its whole output is kept in the log", async () => {
    const cwd = temp();
    const ok = await run(cwd, "echo to stdout; echo to stderr >&2; echo FAILED: only words");
    assert.deepEqual([ok.verdict, ok.exitCode, ok.truncated], ["pass", 0, false]);
    assert.equal(readFileSync(path.join(cwd, "logs", "run.log"), "utf8").split("\n").sort().join("|"), "|FAILED: only words|to stderr|to stdout");
    assert.match(ok.excerpt, /to stdout/);

    const failed = await run(cwd, "echo all tests passed; exit 3");
    assert.deepEqual([failed.verdict, failed.exitCode, failed.excerpt], ["fail", 3, "all tests passed"]);
  });

  it("shows the start and the end of a long output and says what was left out; the log stops at its size limit", async () => {
    const cwd = temp();
    const long = await run(cwd, "echo FIRST-LINE; i=0; while [ $i -lt 3000 ]; do echo line-$i-padding-padding; i=$((i+1)); done; echo LAST-LINE", { maxLogBytes: 1_000 });
    assert.match(long.excerpt, /^FIRST-LINE\n/);
    assert.match(long.excerpt, /\n\[… \d+ characters left out; the full output is in the log file …\]\n/);
    assert.match(long.excerpt, /LAST-LINE$/);
    assert.ok(long.excerpt.length < 8_200);
    assert.deepEqual([long.truncated, statSync(path.join(cwd, "logs", "run.log")).size, long.outputBytes > 50_000], [true, 1_000, true]);
  });

  it("is stopped with everything it started when it runs past its time limit", async () => {
    const cwd = temp();
    const started = Date.now();
    const outcome = await run(cwd, "sleep 30 & echo $! > child.pid; wait", { timeoutMs: 300, graceMs: [50, 50] });
    assert.equal(outcome.verdict, "timed_out");
    assert.ok(Date.now() - started < 10_000);
    const child = Number(readFileSync(path.join(cwd, "child.pid"), "utf8"));
    assert.throws(() => process.kill(child, 0), "the process it left in the background is gone too");
  });

  it("does not see variables of tropero's own process that carry credentials or steer Git", async () => {
    const cwd = temp();
    const set = { GH_TOKEN: "t", MY_API_KEY: "k", DB_PASSWORD: "p", GIT_DIR: "/elsewhere", AWS_SECRET_ACCESS_KEY: "s", SSH_AUTH_SOCK: "/agent.sock", PLAIN_SETTING: "kept" };
    Object.assign(process.env, set);
    try {
      const outcome = await run(cwd, "env");
      const names = outcome.excerpt.split("\n").map((line) => line.split("=")[0]);
      assert.deepEqual(Object.keys(set).filter((name) => names.includes(name)), ["PLAIN_SETTING"]);
      assert.ok(outcome.excerpt.split("\n").includes("CI=true"));
    } finally {
      for (const name of Object.keys(set)) delete process.env[name];
    }
  });

  it("is judged when it exits: what it left running in its group is stopped, and something that left the group and still holds its output does not keep it waiting", async () => {
    const cwd = temp();
    const left = await run(cwd, "sleep 30 & echo $!; exit 0");
    assert.deepEqual([left.verdict, left.exitCode], ["pass", 0]);
    assert.ok(left.durationMs < 5_000, `judged after ${left.durationMs} ms`);
    // A killed process can linger for a moment until it is reaped (on Linux it still answers signal 0 then): allow it that moment.
    const alive = () => {
      try {
        process.kill(Number(left.excerpt), 0);
        return true;
      } catch {
        return false;
      }
    };
    const deadline = Date.now() + 2_000;
    while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(alive(), false, "the process it left in the background is gone");

    // What every tool that puts itself in the background does: a child in its own group that still holds the command's stdout.
    const leaver = `node -e "require('child_process').spawn('sleep',['8'],{detached:true,stdio:'inherit'}).unref()"; echo started; exit 0`;
    const gone = await run(cwd, leaver);
    assert.deepEqual([gone.verdict, gone.exitCode, gone.excerpt], ["pass", 0, "started"]);
    assert.ok(gone.durationMs < 5_000, `judged after ${gone.durationMs} ms`);
  });

  it("is not started when it was called off before it began", async () => {
    const cwd = temp();
    const off = new AbortController();
    off.abort();
    const outcome = await run(cwd, "touch ran.txt", { signal: off.signal });
    assert.equal(outcome.verdict, "timed_out");
    assert.equal(existsSync(path.join(cwd, "ran.txt")), false);
  });

  it("is stopped at once when it is called off just after the call, while its log file is still being opened", async () => {
    const cwd = temp();
    const off = new AbortController();
    const running = run(cwd, "sleep 15; touch ran.txt", { signal: off.signal });
    off.abort();
    const outcome = await running;
    assert.equal(outcome.verdict, "timed_out");
    assert.ok(outcome.durationMs < 5_000, `stopped after ${outcome.durationMs} ms`);
    assert.equal(existsSync(path.join(cwd, "ran.txt")), false);
  });

  it("is stopped with everything it started when the process that ran it is killed", async () => {
    const cwd = temp();
    const code = `import { runCommand } from ${JSON.stringify(path.resolve(import.meta.dirname, "../src/run.ts"))}; await runCommand({ command: "echo $$ > gate.pid; sleep 30", cwd: ${JSON.stringify(cwd)}, timeoutMs: 60_000, logPath: ${JSON.stringify(path.join(cwd, "run.log"))} });`;
    const runner = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" });
    try {
      await waitFor(() => existsSync(path.join(cwd, "gate.pid")) && readFileSync(path.join(cwd, "gate.pid"), "utf8").trim() !== "");
      const group = Number(readFileSync(path.join(cwd, "gate.pid"), "utf8"));
      process.kill(-group, 0);
      runner.kill("SIGKILL");
      // A negative pid: asks about the command's whole process group, including the `sleep` it started.
      await waitFor(() => {
        try {
          process.kill(-group, 0);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      runner.kill("SIGKILL");
    }
  });

  it("whose output cannot be kept is an error, and the process that ran it lives on", async () => {
    const cwd = temp();
    const closed = path.join(cwd, "closed");
    mkdirSync(closed);
    chmodSync(closed, 0o555);
    try {
      const outcome = await run(cwd, "touch ran.txt", { logPath: path.join(closed, "run.log") });
      assert.equal(outcome.verdict, "error");
      assert.match(outcome.excerpt, /^The log file .*closed\/run\.log could not be opened: /);
      assert.equal(existsSync(path.join(cwd, "ran.txt")), false);
    } finally {
      chmodSync(closed, 0o755);
    }
  });

  it("that cannot be started is an error, not a failure of the work it was to judge", async () => {
    const cwd = temp();
    const outcome = await runCommand({ command: "true", cwd: path.join(cwd, "no-such-directory"), timeoutMs: 5_000, logPath: path.join(cwd, "run.log") });
    assert.equal(outcome.verdict, "error");
    assert.match(outcome.excerpt, /^The command could not be started: /);
  });
});

describe("a gate", () => {
  const gate = (over: Partial<Gate>): Gate => ({ name: "test", run: "true", required: true, timeoutSeconds: 20, retries: 0, hash: "h", ...over });

  it("that fails and then passes when run again on the same commit is recorded as flaky, with every attempt and its log", async () => {
    const cwd = temp();
    const flaky = await runGate(gate({ run: "if [ -f seen ]; then echo second run; else touch seen; echo first run; exit 1; fi", retries: 2 }), { cwd, logDir: path.join(cwd, "logs"), label: "abc123" });
    assert.deepEqual([flaky.verdict, flaky.attempts.map((attempt) => [attempt.attempt, attempt.verdict, attempt.excerpt])], ["flaky", [[1, "fail", "first run"], [2, "pass", "second run"]]]);
    assert.deepEqual(flaky.attempts.map((attempt) => existsSync(attempt.logPath)), [true, true]);
    assert.equal(path.basename(flaky.attempts[1]?.logPath ?? ""), "abc123-test-2.log");
  });

  it("is run again only as often as the user allowed, and stays failed when it never passes", async () => {
    const cwd = temp();
    const once = await runGate(gate({ run: "echo x >> runs; exit 1" }), { cwd, logDir: path.join(cwd, "logs"), label: "c" });
    assert.deepEqual([once.verdict, once.attempts.length], ["fail", 1]);
    const thrice = await runGate(gate({ run: "echo x >> runs; exit 1", retries: 2 }), { cwd, logDir: path.join(cwd, "logs"), label: "c" });
    assert.deepEqual([thrice.verdict, thrice.attempts.length, readFileSync(path.join(cwd, "runs"), "utf8")], ["fail", 3, "x\nx\nx\nx\n"]);
    assert.equal((await runGate(gate({ run: "echo $TROPERO_GATE; exit 0" }), { cwd, logDir: path.join(cwd, "logs"), label: "c" })).attempts[0]?.excerpt, "test");
  });
});

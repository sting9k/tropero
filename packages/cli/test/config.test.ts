import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { DEFAULT_LIMITS } from "@tropero/orchestrator";
import { configFile, loadConfig, settingsView, writeSetting } from "../src/config.ts";

function home(t: TestContext, file?: unknown): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-config-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (file !== undefined) writeFileSync(configFile(dir), typeof file === "string" ? file : JSON.stringify(file));
  return dir;
}

const sourceOf = (config: ReturnType<typeof loadConfig>, key: string) => config.entries.find((entry) => entry.key === key)?.source;

describe("settings", () => {
  it("with no file and no environment, gives the orchestrator exactly its built-in limits", (t) => {
    // Every limit must have a key, and the file's unit (seconds) must become exactly milliseconds.
    assert.deepEqual(loadConfig(home(t), {}).limits(), DEFAULT_LIMITS);
  });

  it("takes a value from the file, lets the environment replace it, and lets a flag replace both", (t) => {
    const dir = home(t, { port: 7001, delegate: { models: ["claude/claude-opus-5-5"] }, limits: { taskMaxWallSeconds: 60, questionRemindAfterSeconds: [20, 40] } });

    const fromFile = loadConfig(dir, {});
    assert.deepEqual(loadConfig(home(t), {}).get("delegate.models"), [], "no model can be chosen until the user lists some");
    assert.deepEqual(fromFile.get("delegate.models"), ["claude/claude-opus-5-5"]);
    assert.deepEqual(loadConfig(dir, { TROPERO_DELEGATE_MODELS: "pi/zai/glm-5.3-flash, claude/claude-haiku-5-5" }).get("delegate.models"), ["pi/zai/glm-5.3-flash", "claude/claude-haiku-5-5"]);
    assert.equal(fromFile.get("port"), 7001);
    assert.equal(sourceOf(fromFile, "port"), "config.json");
    assert.equal(sourceOf(fromFile, "maxRssMb"), "default");
    assert.equal(fromFile.limits().taskMaxWallMs, 60_000);
    assert.deepEqual(fromFile.limits().questionRemindAfterMs, [20_000, 40_000]);

    const fromEnv = loadConfig(dir, { TROPERO_PORT: "7002", TROPERO_QUESTION_REMIND_SECONDS: "5, 10" });
    assert.equal(fromEnv.get("port"), 7002);
    assert.equal(sourceOf(fromEnv, "port"), "env TROPERO_PORT");
    assert.deepEqual(fromEnv.limits().questionRemindAfterMs, [5_000, 10_000]);

    const fromFlag = loadConfig(dir, { TROPERO_PORT: "7002" }, { port: { text: "7003", flag: "port" } });
    assert.equal(fromFlag.get("port"), 7003);
    assert.equal(sourceOf(fromFlag, "port"), "--port");
  });

  it("refuses a file with a setting it does not know, naming the setting and the ones that exist beside it", (t) => {
    const dir = home(t, { limits: { taskMaxTurn: 80 } });
    assert.throws(
      () => loadConfig(dir, {}),
      (error: Error & { nextAction?: string }) => {
        assert.match(error.message, /Unknown setting "limits\.taskMaxTurn" in .*config\.json/);
        assert.match(error.nextAction ?? "", /limits\.taskMaxTurns/);
        assert.doesNotMatch(error.nextAction ?? "", /paseoUrl/);
        return true;
      },
    );
  });

  it("refuses a value of the wrong shape, from the file or from the environment, and says what shape it wants", (t) => {
    assert.throws(() => loadConfig(home(t, { limits: { taskMaxTurns: "many" } }), {}), /Setting "limits\.taskMaxTurns" in .*config\.json must be a whole number, 0 or more; got "many"/);
    assert.throws(() => loadConfig(home(t, { limits: { budgetWarnRatio: 80 } }), {}), /must be a number from 0 to 1; got 80/);
    assert.throws(() => loadConfig(home(t, { rooms: "no" }), {}), /Setting "rooms" .* must be true or false; got "no"/);
    assert.throws(() => loadConfig(home(t, { lead: { mode: "solo" } }), {}), /Setting "lead\.mode" in .*config\.json must be one of flexible, orchestrate; got "solo"/);
    assert.throws(() => loadConfig(home(t, { port: 0 }), {}), /Setting "port" .* must be from 1 to 65535; got 0/);
    assert.throws(() => loadConfig(home(t, { delegate: { models: ["opus"] } }), {}), /Setting "delegate\.models" .* must be a list of provider\/model names, such as claude\/claude-opus-5-5 and pi\/zai\/glm-5\.3-flash \(separated by commas on the command line, an array in config\.json\); got \["opus"\]/);
    // A JSON array pasted on the command line: model names must not keep the brackets and quotes.
    assert.throws(() => loadConfig(home(t, { delegate: { models: ['["claude/claude-opus-5-5"]'] } }), {}), /Setting "delegate\.models" .* must be a list of provider\/model names/);
    // 0 is valid only for keys where 0 means "off".
    assert.throws(() => loadConfig(home(t, { limits: { batchMaxResults: 0 } }), {}), /Setting "limits\.batchMaxResults" .* must be 1 or more; got 0/);
    assert.throws(() => loadConfig(home(t, { limits: { budgetWarnRatio: 0 } }), {}), /Setting "limits\.budgetWarnRatio" .* must be 0\.01 or more; got 0/);
    assert.equal(loadConfig(home(t, { limits: { taskMaxTurns: 0 } }), {}).get("limits.taskMaxTurns"), 0);
    assert.throws(() => loadConfig(home(t, { limits: { activeStepMaxSeconds: 10 } }), {}), /Setting "limits\.activeStepMaxSeconds" .* must be 60 or more; got 10/);
    assert.throws(() => loadConfig(home(t), { TROPERO_QUESTION_REMIND_SECONDS: "5,,x" }), /in the environment variable TROPERO_QUESTION_REMIND_SECONDS must be a list of seconds/);
    assert.throws(() => loadConfig(home(t, "{ port: 1 "), {}), /config\.json is not valid JSON/);
    assert.throws(() => loadConfig(home(t, "[1]"), {}), /must hold one JSON object/);
  });

  it("keeps the older rule for the escalation variable: the repeat to the human follows it unless set on its own", (t) => {
    assert.equal(loadConfig(home(t), { TROPERO_QUESTION_ESCALATE_SECONDS: "50" }).limits().humanRepeatMs, 60_000);
    assert.equal(loadConfig(home(t), { TROPERO_QUESTION_ESCALATE_SECONDS: "600" }).limits().humanRepeatMs, 600_000);
    assert.equal(loadConfig(home(t, { limits: { questionEscalateAfterSeconds: 600, humanRepeatSeconds: 90 } }), {}).limits().humanRepeatMs, 90_000);
  });

  it("writes one setting into the file without touching the others, and removes it again", (t) => {
    const dir = home(t, { port: 7001 });
    assert.equal(writeSetting(dir, "limits.taskMaxTurns", "80").value, 80);
    writeSetting(dir, "limits.questionRemindAfterSeconds", "20,40");
    writeSetting(dir, "rooms", "false");
    assert.deepEqual(JSON.parse(readFileSync(configFile(dir), "utf8")), { port: 7001, rooms: false, limits: { taskMaxTurns: 80, questionRemindAfterSeconds: [20, 40] } });

    writeSetting(dir, "limits.taskMaxTurns", null);
    writeSetting(dir, "limits.questionRemindAfterSeconds", null);
    writeSetting(dir, "limits.maxResumes", null);
    assert.deepEqual(JSON.parse(readFileSync(configFile(dir), "utf8")), { port: 7001, rooms: false });
    assert.equal(loadConfig(dir, {}).limits().taskMaxTurns, DEFAULT_LIMITS.taskMaxTurns);
  });

  it("shows, for the settings screen, the file as it is now next to what the daemon started with: what waits for a restart, what a flag or the environment decides, and what is changed at the command line only", (t) => {
    const dir = home(t, { rooms: false, limits: { taskMaxTurns: 60 } });
    const env = { TROPERO_MAX_RSS_MB: "900" };
    const started = loadConfig(dir, env, { notifyCommand: { text: "say hi", flag: "notify" } }).entries;
    writeSetting(dir, "limits.taskMaxTurns", "80");
    writeSetting(dir, "limits.questionRemindAfterSeconds", "20,40");
    writeSetting(dir, "notifyCommand", "say bye");
    const view = settingsView(dir, started, env);
    const of = (key: string) => {
      const { value, text, running, waits, note, choices, acts } = view.settings.find((setting) => setting.key === key) as (typeof view.settings)[number];
      return { value, text, running, waits, note, choices, acts };
    };
    assert.equal(view.file, configFile(dir));
    assert.deepEqual(of("limits.taskMaxTurns"), { value: "80", text: "80", running: "60", waits: true, note: `Set in config.json; the default is ${DEFAULT_LIMITS.taskMaxTurns}.`, choices: [], acts: ["set", "unset"] });
    assert.deepEqual(of("limits.questionRemindAfterSeconds").value, "20,40");
    assert.deepEqual(of("rooms"), { value: "false", text: "false", running: "false", waits: false, note: "Set in config.json; the default is true.", choices: ["true", "false"], acts: ["set", "unset"] });
    assert.deepEqual(of("lead.mode"), { value: "flexible", text: "flexible", running: "flexible", waits: false, note: "This is the default.", choices: ["flexible", "orchestrate"], acts: ["set"] });
    assert.deepEqual(of("lead.provider"), { value: "-", text: "", running: "-", waits: false, note: "This is the default.", choices: [], acts: ["set"] });
    // The flag is given again at every restart, so the file's new value never applies: nothing waits, and nothing can be changed here.
    assert.deepEqual(of("notifyCommand"), { value: "say hi", text: "say hi", running: "say hi", waits: false, note: "Set by --notify, which overrides the file: change it there.", choices: [], acts: [] });
    assert.deepEqual(of("maxRssMb"), { value: "900", text: "900", running: "900", waits: false, note: "Set by the environment variable TROPERO_MAX_RSS_MB, which overrides the file: change it there.", choices: [], acts: [] });
    assert.deepEqual([of("port").acts, of("paseoUrl").acts], [[], []]);
    assert.match(of("port").note, /^Changed at the command line only: tropero config set port <value>\. /);
    assert.deepEqual(view.settings.map((setting) => setting.key), loadConfig(dir, {}).entries.map((entry) => entry.key), "every setting of the table is on the screen");
  });

  it("writes nothing when the new value or the setting's name is wrong", (t) => {
    const dir = home(t, { port: 7001 });
    const before = readFileSync(configFile(dir), "utf8");
    assert.throws(() => writeSetting(dir, "port", "abc"), /Setting "port" must be a whole number, 0 or more; got "abc"/);
    assert.throws(() => writeSetting(dir, "limits.taskMaxTurn", "80"), /Unknown setting "limits\.taskMaxTurn"\./);
    assert.throws(() => writeSetting(dir, "strict", "yes"), /must be true or false; got "yes"/);
    assert.equal(readFileSync(configFile(dir), "utf8"), before);
  });
});

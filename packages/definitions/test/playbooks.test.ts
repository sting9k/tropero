import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { bundledPlaybooks, installPlaybooks } from "@tropero/definitions";

function temp(t: { after(fn: () => void): void }): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-playbooks-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const skill = (name: string, description = "Load this when testing.", body = "Do the steps.") => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

function write(file: string, text: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

describe("playbooks", () => {
  it("are installed as skills an agent loads by name, and the two that choose models only when model overrides are on", (t) => {
    const skills = path.join(temp(t), "skills");

    assert.deepEqual(installPlaybooks(skills, { modelOverrides: false }), ["tropero-maker-checker", "tropero-review-panel", "tropero-split-lanes"]);
    assert.deepEqual(readdirSync(skills).sort(), ["tropero-maker-checker", "tropero-review-panel", "tropero-split-lanes"]);
    for (const name of readdirSync(skills)) {
      assert.match(readFileSync(path.join(skills, name, "SKILL.md"), "utf8"), new RegExp(`^---\\nname: ${name}\\ndescription: \\S`), `${name} is a skill named after its directory`);
    }

    assert.deepEqual(installPlaybooks(skills, { modelOverrides: true }), [
      "tropero-best-of-n",
      "tropero-maker-checker",
      "tropero-model-council",
      "tropero-review-panel",
      "tropero-split-lanes",
    ]);
    assert.equal(readdirSync(skills).length, 5);

    installPlaybooks(skills, { modelOverrides: false });
    assert.deepEqual(readdirSync(skills).sort(), ["tropero-maker-checker", "tropero-review-panel", "tropero-split-lanes"], "turning overrides off takes the two away again");
  });

  it("puts back a playbook that was changed or removed, and leaves the user's own skills alone", (t) => {
    const skills = path.join(temp(t), "skills");
    const own = write(path.join(skills, "house-style", "SKILL.md"), skill("house-style"));
    installPlaybooks(skills, { modelOverrides: false });
    const lanes = path.join(skills, "tropero-split-lanes", "SKILL.md");
    const original = readFileSync(lanes, "utf8");

    writeFileSync(lanes, "edited");
    write(path.join(skills, "tropero-split-lanes", "notes.md"), "left behind");
    rmSync(path.join(skills, "tropero-maker-checker"), { recursive: true });
    write(path.join(skills, "tropero-retired", "SKILL.md"), skill("tropero-retired"));
    installPlaybooks(skills, { modelOverrides: false });

    assert.equal(readFileSync(lanes, "utf8"), original);
    assert.deepEqual(readdirSync(path.join(skills, "tropero-split-lanes")), ["SKILL.md"]);
    assert.ok(existsSync(path.join(skills, "tropero-maker-checker", "SKILL.md")));
    assert.ok(!existsSync(path.join(skills, "tropero-retired")), "a tropero skill that is no longer bundled is removed");
    assert.equal(readFileSync(own, "utf8"), skill("house-style"));
  });

  it("are refused when one would not load as a skill, naming the file and the problem", (t) => {
    const cases: Array<[string, string | null, RegExp]> = [
      ["not named after its directory", skill("lanes"), /lanes\/SKILL\.md:2: "name" must be "tropero-lanes", after its directory \(got "lanes"\)/],
      ["no description", "---\nname: tropero-lanes\n---\n\nDo the steps.\n", /lanes\/SKILL\.md:2: "description" must be a non-empty string/],
      ["description too long to be shown whole", skill("tropero-lanes", "x".repeat(1025)), /"description" has 1025 characters; the limit is 1024/],
      ["no frontmatter", "Do the steps.\n", /lanes\/SKILL\.md:1: a playbook must start with a "---" frontmatter line/],
      ["no instructions", "---\nname: tropero-lanes\ndescription: Load this.\n---\n", /a playbook needs instructions after its frontmatter/],
      ["no SKILL.md", null, /lanes\/SKILL\.md:1: a playbook needs a SKILL\.md file/],
    ];
    for (const [label, text, expected] of cases) {
      const root = temp(t);
      if (text === null) mkdirSync(path.join(root, "lanes"));
      else write(path.join(root, "lanes", "SKILL.md"), text);
      assert.throws(() => bundledPlaybooks(root), expected, label);
      assert.throws(() => installPlaybooks(path.join(root, "skills"), { modelOverrides: true, root }), expected, `${label}: nothing is installed`);
      assert.ok(!existsSync(path.join(root, "skills")), `${label}: nothing is installed`);
    }
  });
});

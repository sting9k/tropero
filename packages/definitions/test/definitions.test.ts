import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { isTroperoError, type TroperoError } from "@tropero/core";
import { FakeHost, git } from "@tropero/host";
import {
  BUNDLED_AGENTS_DIR,
  TrustStore,
  keyOf,
  loadRoster,
  parseDefinition,
  planLaunch,
  projectKey,
  resolveRosterDirs,
  type AgentDefinition,
} from "@tropero/definitions";

function workspace() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-defs-")));
  const dir = (name: string) => {
    const full = path.join(root, name);
    mkdirSync(full, { recursive: true });
    return full;
  };
  const write = (directory: string, file: string, text: string) => {
    mkdirSync(directory, { recursive: true });
    const full = path.join(directory, file);
    writeFileSync(full, text);
    return full;
  };
  return { root, dir, write, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const definition = (frontmatter: string, body = "Do the work.") => `---\n${frontmatter}\n---\n\n${body}\n`;

function loadError(run: () => unknown): TroperoError {
  try {
    run();
  } catch (error) {
    assert.ok(isTroperoError(error), `expected a TroperoError, got ${String(error)}`);
    return error;
  }
  return assert.fail("expected the load to fail");
}

describe("definition files", () => {
  it("parses fields, list patches and the body", () => {
    const raw = parseDefinition(
      definition("name: probe\ndescription: A probe\nprovider: claude\nmodel: claude-haiku-5-5\ncapabilities: [read, +web, -edit]\nagents: []"),
      "probe.md",
      "bundled",
    );
    assert.equal(raw.name, "probe");
    assert.equal(raw.provider, "claude");
    assert.deepEqual(raw.capabilities, { base: ["read"], add: ["web"], remove: ["edit"] });
    assert.deepEqual(raw.agents, { base: [], add: [], remove: [] });
    assert.equal(raw.body, "Do the work.");
    assert.equal(raw.lines.capabilities, 6);
  });

  it("reports the file and line of an unknown field", () => {
    const error = loadError(() => parseDefinition(definition("name: probe\ndescription: x\nfrobnicate: true"), "agents/probe.md", "global"));
    assert.equal(error.category, "invalid_request");
    assert.match(error.message, /^agents\/probe\.md:4: unknown field "frobnicate"/);
    assert.deepEqual(error.details, { file: "agents/probe.md", line: 4 });
  });

  it("points fields from other formats at their replacement", () => {
    const error = loadError(() => parseDefinition(definition("name: probe\ntools: [read, bash]"), "probe.md", "global"));
    assert.match(error.message, /^probe\.md:3: field "tools" is not supported; use "capabilities"/);
  });

  it("rejects bad values with the offending line", () => {
    const cases: Array<[string, RegExp]> = [
      ["name: Bad Name", /:2: "name" must match/],
      ["name: probe\ncapabilities: [read, fly]", /:3: unknown capability "fly"/],
      ["name: probe\nenabled: maybe", /:3: "enabled" must be true or false/],
      ["name: probe\nprovider: claude/haiku", /:3: "provider" must not contain "\/"/],
      ["name: probe\nsystemPromptMode: prepend", /:3: "systemPromptMode" must be "append" or "replace"/],
      ["description: nameless", /:2: missing required field "name"/],
      ["name: probe\nname: again", /:3: invalid YAML/],
      ["name: [unclosed", /invalid YAML/],
    ];
    for (const [frontmatter, pattern] of cases) {
      assert.match(loadError(() => parseDefinition(definition(frontmatter), "probe.md", "global")).message, pattern, frontmatter);
    }
    assert.match(loadError(() => parseDefinition("name: probe\n", "probe.md", "global")).message, /probe\.md:1: a definition must start/);
    assert.match(loadError(() => parseDefinition("---\nname: probe\n", "probe.md", "global")).message, /never closed/);
  });
});

describe("roster layering", () => {
  it("loads the seven bundled definitions with valid references", () => {
    const roster = loadRoster({ bundled: BUNDLED_AGENTS_DIR });
    assert.deepEqual([...roster.definitions.keys()].sort(), ["generalist", "implementer", "researcher", "reviewer", "scout", "ship", "validator"]);
    const scout = roster.definitions.get("scout") as AgentDefinition;
    assert.deepEqual(scout.capabilities, ["read", "search"]);
    assert.deepEqual(scout.agents, []);
    assert.match(scout.body, /^You are a reconnaissance agent/);
    assert.deepEqual(roster.definitions.get("implementer")?.agents, ["scout"]);
  });

  it("lets a higher layer override scalars, patch lists and replace or append the body", () => {
    const w = workspace();
    try {
      w.write(w.dir("bundled"), "scout.md", definition("name: scout\ndescription: Base\ncapabilities: [read, search]", "Base body."));
      w.write(w.dir("bundled"), "helper.md", definition("name: helper"));
      w.write(w.dir("global"), "scout.md", definition("name: scout\nmodel: fast-model\ncapabilities: [+web]\nagents: [+helper]\nbodyMode: append", "Extra rule."));
      w.write(w.dir("project"), "scout.md", definition("name: scout\nprovider: pi\ncapabilities: [-search]\nenabled: false", ""));
      const roster = loadRoster({ bundled: w.dir("bundled"), global: w.dir("global"), project: w.dir("project") });
      const scout = roster.definitions.get("scout") as AgentDefinition;
      assert.equal(scout.description, "Base");
      assert.equal(scout.model, "fast-model");
      assert.equal(scout.provider, "pi");
      assert.equal(scout.enabled, false);
      assert.deepEqual(scout.capabilities, ["read", "web"]);
      assert.deepEqual(scout.agents, ["helper"]);
      assert.equal(scout.body, "Base body.\n\nExtra rule.", "an empty higher body keeps the lower one");
      assert.deepEqual(scout.sources.map((s) => s.layer), ["bundled", "global", "project"]);
    } finally {
      w.cleanup();
    }
  });

  it("treats a modifier-only capability list over an unrestricted definition as 'everything except'", () => {
    const w = workspace();
    try {
      w.write(w.dir("bundled"), "open.md", definition("name: open"));
      w.write(w.dir("global"), "open.md", definition("name: open\ncapabilities: [-edit, -shell]", ""));
      const roster = loadRoster({ bundled: w.dir("bundled"), global: w.dir("global") });
      assert.deepEqual(roster.definitions.get("open")?.capabilities, ["read", "search", "web", "skills"]);
      assert.equal(loadRoster({ bundled: w.dir("bundled") }).definitions.get("open")?.capabilities, null);
    } finally {
      w.cleanup();
    }
  });

  it("fails the whole load on one bad file, naming the file and line", () => {
    const w = workspace();
    try {
      w.write(w.dir("bundled"), "good.md", definition("name: good"));
      const bad = w.write(w.dir("global"), "broken.md", definition("name: broken\ndescription: x\nagents: [ghost]"));
      const error = loadError(() => loadRoster({ bundled: w.dir("bundled"), global: w.dir("global") }));
      assert.equal(error.message, `${bad}:4: "agents" refers to unknown definition "ghost"`);
    } finally {
      w.cleanup();
    }
  });

  it("rejects duplicates in one layer, self-reference, and bodyMode without a lower layer", () => {
    const w = workspace();
    try {
      w.write(w.dir("dup"), "a.md", definition("name: twin"));
      w.write(w.dir("dup"), "b.md", definition("name: twin"));
      assert.match(loadError(() => loadRoster({ bundled: w.dir("dup") })).message, /b\.md:2: duplicate definition "twin"/);

      w.write(w.dir("self"), "loop.md", definition("name: loop\nagents: [loop]"));
      assert.match(loadError(() => loadRoster({ bundled: w.dir("self") })).message, /loop\.md:3: "loop" cannot list itself/);

      w.write(w.dir("mode"), "solo.md", definition("name: solo\nbodyMode: append"));
      assert.match(loadError(() => loadRoster({ bundled: w.dir("mode") })).message, /solo\.md:3: "bodyMode" is only valid when overriding/);
    } finally {
      w.cleanup();
    }
  });
});

describe("project trust", () => {
  it("loads project and private layers only for a trusted project", () => {
    const w = workspace();
    try {
      const repo = w.dir("repo");
      git(repo, ["init", "-q", "-b", "main"]);
      const home = w.dir("home");
      w.write(path.join(repo, ".tropero", "agents"), "local.md", definition("name: local"));
      w.write(path.join(repo, ".git", "tropero", "agents"), "secret.md", definition("name: secret"));
      const trust = new TrustStore(home);

      const before = resolveRosterDirs({ cwd: repo, home, trust });
      assert.equal(before.trusted, false);
      assert.equal(before.dirs.project, null);
      assert.equal(before.dirs.private, null);
      assert.ok(!loadRoster(before.dirs).definitions.has("local"));

      trust.trust(keyOf(before.project));
      const after = resolveRosterDirs({ cwd: path.join(repo, ".tropero"), home, trust });
      assert.equal(after.trusted, true, "trust applies to the project root, whatever the cwd inside it");
      const names = [...loadRoster(after.dirs).definitions.keys()];
      assert.ok(names.includes("local") && names.includes("secret") && names.includes("scout"));

      trust.untrust(keyOf(before.project));
      assert.ok(!loadRoster(resolveRosterDirs({ cwd: repo, home, trust }).dirs).definitions.has("local"));
    } finally {
      w.cleanup();
    }
  });

  it("covers every worktree of a trusted repository: each loads the project layer of its own checkout and the one private layer", () => {
    const w = workspace();
    try {
      const repo = w.dir("repo");
      git(repo, ["init", "-q", "-b", "main"]);
      w.write(path.join(repo, ".tropero", "agents"), "local.md", definition("name: local"));
      git(repo, ["add", "-A"]);
      git(repo, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "first"]);
      w.write(path.join(repo, ".git", "tropero", "agents"), "secret.md", definition("name: secret"));
      const tree = path.join(w.dir("elsewhere"), "tree");
      git(repo, ["worktree", "add", "-q", "-b", "side", tree]);
      const home = w.dir("home");
      const trust = new TrustStore(home);

      assert.equal(resolveRosterDirs({ cwd: tree, home, trust }).trusted, false);
      trust.trust(projectKey(repo));
      const inTree = resolveRosterDirs({ cwd: tree, home, trust });
      assert.equal(inTree.trusted, true);
      assert.equal(inTree.dirs.project, path.join(realpathSync(tree), ".tropero", "agents"));
      const names = [...loadRoster(inTree.dirs).definitions.keys()];
      assert.ok(names.includes("local") && names.includes("secret"));
      // Another clone of the same code is another project.
      const clone = path.join(w.dir("clones"), "clone");
      git(w.dir("clones"), ["clone", "-q", repo, clone]);
      assert.equal(resolveRosterDirs({ cwd: clone, home, trust }).trusted, false);
    } finally {
      w.cleanup();
    }
  });

  it("keeps the projects trusted by an earlier build, which recorded the checkout directory", () => {
    const w = workspace();
    try {
      const repo = w.dir("repo");
      git(repo, ["init", "-q", "-b", "main"]);
      const plain = w.dir("plain");
      const home = w.dir("home");
      const gone = path.join(home, "deleted-project");
      writeFileSync(path.join(home, "trust.json"), JSON.stringify({ version: 1, projects: [realpathSync(repo), realpathSync(plain), gone] }));
      const trust = new TrustStore(home);
      assert.deepEqual([repo, plain].map((cwd) => resolveRosterDirs({ cwd, home, trust }).trusted), [true, true]);
      assert.deepEqual(trust.list(), [gone, realpathSync(plain), path.join(realpathSync(repo), ".git")].sort());
    } finally {
      w.cleanup();
    }
  });

  it("has no private layer outside a Git repository", () => {
    const w = workspace();
    try {
      const plain = w.dir("plain");
      const home = w.dir("home");
      const trust = new TrustStore(home);
      trust.trust(plain);
      const resolved = resolveRosterDirs({ cwd: plain, home, trust });
      assert.equal(resolved.project.gitCommonDir, null);
      assert.equal(resolved.dirs.private, null);
      assert.equal(resolved.dirs.project, path.join(plain, ".tropero", "agents"));
    } finally {
      w.cleanup();
    }
  });
});

describe("launch planning", () => {
  const roster = loadRoster({ bundled: BUNDLED_AGENTS_DIR });
  const scout = roster.definitions.get("scout") as AgentDefinition;
  const full = new FakeHost();
  const capable = (provider: string) => full.capabilities(provider);
  const limited = new FakeHost({ capabilities: { restrictCapabilities: false } });

  it("inherits provider and model from the launching session", () => {
    const plan = planLaunch(scout, { provider: "claude", model: "claude-haiku-5-5" }, capable);
    assert.equal(plan.spec.provider, "claude/claude-haiku-5-5");
    assert.equal(plan.spec.title, "scout");
    assert.deepEqual(plan.spec.capabilities, ["read", "search"]);
    assert.match(plan.spec.systemPrompt ?? "", /^You are a reconnaissance agent/);
    assert.deepEqual(plan.unsupported, []);
  });

  it("does not carry the parent's model across providers", () => {
    const pinned = { ...scout, provider: "pi" };
    const error = loadError(() => planLaunch(pinned, { provider: "claude", model: "claude-haiku-5-5" }, capable));
    assert.match(error.message, /no model for provider "pi"/);
    assert.equal(planLaunch({ ...pinned, model: "glm" }, { provider: "claude", model: "x" }, capable).spec.provider, "pi/glm");
  });

  it("refuses a disabled definition and one with no provider", () => {
    assert.match(loadError(() => planLaunch({ ...scout, enabled: false }, { provider: "claude", model: "m" }, capable)).message, /is disabled/);
    assert.match(loadError(() => planLaunch(scout, {}, capable)).message, /has no provider/);
  });

  it("names the fields a provider cannot honor, and fails by default", () => {
    const error = loadError(() => planLaunch({ ...scout, systemPromptMode: "replace" }, { provider: "pi", model: "glm" }, (p) => limited.capabilities(p)));
    assert.equal(error.category, "host_unsupported");
    assert.match(error.message, /systemPromptMode .*; capabilities /);
    assert.deepEqual((error.details as { unsupported: Array<{ field: string }> }).unsupported.map((u) => u.field), ["systemPromptMode", "capabilities"]);
  });

  it("can drop unsupported fields when the caller accepts that", () => {
    const plan = planLaunch(scout, { provider: "pi", model: "glm" }, (p) => limited.capabilities(p), { onUnsupported: "drop" });
    assert.equal(plan.spec.capabilities, undefined);
    assert.deepEqual(plan.unsupported.map((u) => u.field), ["capabilities"]);
  });

  it("produces a spec the host accepts", async () => {
    const host = new FakeHost();
    await host.connect();
    const plan = planLaunch({ ...scout, thinking: "high" }, { provider: "fake", model: "model" }, (p) => host.capabilities(p));
    const session = await host.createSession({ ...plan.spec, cwd: "/tmp" });
    assert.deepEqual(host.specOf(session.id)?.capabilities, ["read", "search"]);
    assert.equal(host.specOf(session.id)?.thinking, "high");
    await host.close();
  });
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const read = (file: string) => readFileSync(path.join(repo, file), "utf8");
const tracked = () => (spawnSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8" }).stdout ?? "").split("\0").filter(Boolean);
const documents = () => tracked().filter((file) => file.endsWith(".md") && !file.startsWith("packages/definitions/"));

/** Runs the CLI from source with no setting from the environment, so defaults are the code's own. */
function cli(...args: string[]): string {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-docs-")));
  try {
    const result = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", env: { TROPERO_HOME: home, PATH: process.env.PATH ?? "" } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * A generated block sits between `<!-- name:start -->` and `<!-- name:end -->`.
 * After a deliberate change, run again with TROPERO_WRITE_DOCS=1 and read the diff of the file.
 */
function generated(file: string, name: string, content: string): void {
  const [open, close] = [`<!-- ${name}:start -->\n`, `<!-- ${name}:end -->`];
  const text = read(file);
  const [from, to] = [text.indexOf(open), text.indexOf(close)];
  assert.ok(from >= 0 && to > from, `${file} has no ${name} block`);
  const next = `${text.slice(0, from + open.length)}${content}${text.slice(to)}`;
  if (process.env.TROPERO_WRITE_DOCS === "1") writeFileSync(path.join(repo, file), next);
  assert.equal(read(file), next, `${file}: the ${name} block is not what the code prints`);
}

const cell = (value: unknown) => (Array.isArray(value) ? value.join(",") : String(value)).replaceAll("|", "\\|");

describe("the documents", () => {
  it("list every setting with the default and description the code has", () => {
    const { settings } = JSON.parse(cli("config", "--json")) as { settings: Array<{ key: string; value: unknown; env: string | null; describe: string }> };
    const rows = settings.map(({ key, value, env, describe }) => `| \`${key}\` | ${cell(value) === "" ? "(empty)" : `\`${cell(value)}\``} | ${env ? `\`${env}\`` : ""} | ${cell(describe)} |`);
    generated("docs/configuration.md", "settings", `| Setting | Default | Variable | What it does |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n`);
  });

  it("show the usage text the command prints", () => {
    generated("docs/cli.md", "usage", `\`\`\`text\n${cli("help")}\`\`\`\n`);
  });

  it("describe every tool of the tool and role table", () => {
    // tool-table.md is held equal to the code by the orchestrator's own test, so its names are the code's names.
    const tools = [...read("packages/orchestrator/tool-table.md").matchAll(/^\| `([a-z_]+)` \|/gm)].map((match) => match[1] as string);
    const described = new Set([...read("docs/tools.md").matchAll(/`([a-z_]+)`/g)].map((match) => match[1]));
    assert.ok(tools.length > 0);
    assert.deepEqual(tools.filter((tool) => !described.has(tool)), []);
  });

  it("have an entry for every decision and known defect the code cites", () => {
    const decisions = new Set([...read("DECISIONS.md").matchAll(/^## (D\d+)\. /gm)].map((match) => match[1]));
    const defects = new Set([...read("SPEC.md").matchAll(/^\| (B\d+) \|/gm)].map((match) => match[1]));
    const missing: string[] = [];
    for (const file of tracked().filter((name) => /\.(ts|tsx|yml|md)$/.test(name))) {
      for (const [, id] of read(file).matchAll(/(?<![A-Za-z0-9_#-])([DB][1-9]\d{0,2})(?![A-Za-z0-9_-])/g)) {
        if (!(id?.startsWith("D") ? decisions : defects).has(id as string)) missing.push(`${file}: ${id}`);
      }
    }
    assert.deepEqual([...new Set(missing)], []);
  });

  it("link only to files that exist", () => {
    const broken: string[] = [];
    for (const file of documents()) {
      for (const [, link] of read(file).matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)) {
        if (!existsSync(path.resolve(repo, path.dirname(file), link as string))) broken.push(`${file}: ${link}`);
      }
    }
    assert.deepEqual(broken, []);
  });
});

describe("every tracked file", () => {
  // Everything in the repository is English. The letters below exist only in Vietnamese, so French or German text still passes.
  it("is free of Vietnamese text", () => {
    const vietnamese = /[\u0102\u0103\u0110\u0111\u01A0\u01A1\u01AF\u01B0\u1EA0-\u1EF9]/;
    const found = tracked().flatMap((file) =>
      read(file)
        .split("\n")
        .flatMap((line, index) => (vietnamese.test(line) ? [`${file}:${index + 1}`] : [])),
    );
    assert.deepEqual(found, []);
  });
});

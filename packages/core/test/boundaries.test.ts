import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { TroperoError, isTroperoError, messageMarker, newMessageId, toTroperoError, wrapMessage } from "@tropero/core";

const packagesDir = fileURLToPath(new URL("../..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

/**
 * Mọi thứ một file import: câu `import`/`export … from` (cả khi trải nhiều dòng), `import "x"`, và `import("x")`.
 * Chữ `from "…"` nằm giữa một chuỗi văn bản không phải là import.
 */
function imports(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const statements = /^[ \t]*(?:import|export)\b[^;'"`]*?\bfrom\s+["']([^"']+)["']|^[ \t]*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;
  return [...source.matchAll(statements)].map((match) => (match[1] ?? match[2] ?? match[3]) as string);
}

/** Gói nào được import gói nào (ROADMAP.md: D1, D2, D8, D74, D81). */
const ALLOWED: Record<string, string[]> = {
  core: [],
  host: ["@tropero/core"],
  ledger: ["@tropero/core"],
  runtime: ["@tropero/core", "@tropero/host", "@tropero/ledger"],
  "host-paseo": ["@tropero/core", "@tropero/host", "@getpaseo/client", "@modelcontextprotocol/sdk"],
  definitions: ["@tropero/core", "@tropero/host", "yaml"],
  // Git và điều người khai cho dự án là hai phụ thuộc ngoài, mỗi thứ một gói không biết gì về tropero.
  git: [],
  project: ["@tropero/git"],
  orchestrator: ["@tropero/core", "@tropero/host", "@tropero/ledger", "@tropero/runtime", "@tropero/definitions", "@tropero/git", "@tropero/project"],
  mcp: ["@tropero/core", "@modelcontextprotocol/sdk"],
  rooms: ["@tropero/core"],
  cli: ["@tropero/core", "@tropero/host", "@tropero/ledger", "@tropero/runtime", "@tropero/definitions", "@tropero/orchestrator", "@tropero/mcp", "@tropero/host-paseo", "@tropero/rooms", "@tropero/git"],
};

describe("package boundaries", () => {
  for (const [name, allowed] of Object.entries(ALLOWED)) {
    it(`${name} imports only the packages it is allowed to`, () => {
      for (const file of sourceFiles(path.join(packagesDir, name, "src"))) {
        for (const specifier of imports(file)) {
          if (specifier.startsWith(".") || specifier.startsWith("node:")) continue;
          const ok = allowed.some((prefix) => specifier === prefix || specifier.startsWith(`${prefix}/`));
          assert.ok(ok, `${path.relative(packagesDir, file)} must not import "${specifier}"`);
        }
      }
    });
  }

  it("no package imports @getpaseo/protocol directly", () => {
    for (const name of Object.keys(ALLOWED)) {
      for (const file of sourceFiles(path.join(packagesDir, name))) {
        assert.ok(!imports(file).some((s) => s.startsWith("@getpaseo/protocol")), `${path.relative(packagesDir, file)} imports the unstable protocol package`);
      }
    }
  });
});

describe("core", () => {
  it("structured errors keep their fields and wrap unknown errors", () => {
    const error = new TroperoError({ category: "agent_busy", operation: "test.op", message: "busy", nextAction: "retry later", ids: { sessionId: "ses_1" } });
    assert.ok(isTroperoError(error));
    assert.deepEqual(error.toJSON(), {
      category: "agent_busy",
      operation: "test.op",
      message: "busy",
      rollbackOccurred: false,
      retryAttempted: false,
      nextAction: "retry later",
      ids: { sessionId: "ses_1" },
      details: null,
    });
    const wrapped = toTroperoError(new Error("something odd"), "test.wrap");
    assert.equal(wrapped.category, "internal_failure");
    assert.equal(wrapped.operation, "test.wrap");
    assert.equal(toTroperoError(error, "other"), error, "a structured error is returned unchanged");
  });

  it("the envelope puts the marker last, and the marker is unique per id", () => {
    const [a, b] = [newMessageId(), newMessageId()];
    assert.notEqual(a, b);
    const wrapped = wrapMessage(a, "body\n\n");
    assert.ok(wrapped.startsWith("body\n\n<tropero-message"));
    assert.ok(wrapped.endsWith(messageMarker(a)));
    assert.ok(!wrapped.includes(messageMarker(b)));
  });
});

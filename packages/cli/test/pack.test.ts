import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "../../../scripts/pack.ts";

const repo = fileURLToPath(new URL("../../..", import.meta.url));

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

describe("the installable build (D125)", () => {
  it("runs where it is installed, under node_modules, with only its declared dependencies: every module loads, and the CLI answers as the one in the repository does", () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-pack-")));
    try {
      // Như `npm install` đặt nó: gói nằm dưới `node_modules`, cạnh đúng các phụ thuộc nó khai, không gì khác.
      const dir = path.join(root, "node_modules", "tropero");
      const built = build(repo, dir);
      for (const name of Object.keys(built.dependencies)) {
        mkdirSync(path.dirname(path.join(root, "node_modules", name)), { recursive: true });
        symlinkSync(path.join(repo, "node_modules", name), path.join(root, "node_modules", name));
      }
      const home = path.join(root, "home");
      const run = (entry: string, ...args: string[]) => {
        const result = spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", cwd: root, env: { ...process.env, TROPERO_HOME: home } });
        return { code: result.status, out: result.stdout, err: result.stderr };
      };
      const installed = (...args: string[]) => run(path.join(dir, "packages/cli/src/main.js"), ...args);
      const source = (...args: string[]) => run(path.join(repo, "packages/cli/src/main.ts"), ...args);

      const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<string, unknown>;
      const version = (JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")) as { version: string }).version;
      assert.deepEqual(
        [manifest.name, manifest.version, manifest.private, manifest.bin, Object.keys(manifest.dependencies as object)],
        ["tropero", version, true, { tropero: "packages/cli/src/main.js" }, ["@getpaseo/client", "@modelcontextprotocol/sdk", "yaml", "zod"]],
      );
      assert.equal(readFileSync(path.join(dir, "packages/cli/src/main.js"), "utf8").startsWith("#!/usr/bin/env node\n"), true);

      // Node không chạy TypeScript dưới `node_modules`: ngoài plugin (Paseo tự biên dịch nó) không còn file nguồn nào.
      const typed = filesUnder(dir).filter((file) => /\.tsx?$/.test(file) && !file.startsWith(path.join(dir, "packages/host-paseo/plugin") + path.sep));
      assert.deepEqual(typed, []);
      const modules = filesUnder(path.join(dir, "packages")).filter((file) => file.endsWith(".js"));
      const sources = readdirSync(path.join(repo, "packages")).flatMap((name) => filesUnder(path.join(repo, "packages", name, "src")));
      assert.deepEqual(modules.map((file) => path.relative(dir, file)).sort(), sources.map((file) => path.relative(repo, file).replace(/\.ts$/, ".js")).sort());
      const loaded = spawnSync(process.execPath, ["--input-type=module", "-e", `for (const file of ${JSON.stringify(modules.map((file) => pathToFileURL(file).href))}) await import(file);`], { encoding: "utf8", cwd: root });
      assert.deepEqual([loaded.status, loaded.stderr], [0, ""]);

      // README đi cùng gói: mọi đường dẫn nó chỉ tới đều nằm trong gói.
      const documents = filesUnder(dir).filter((file) => file.endsWith(".md") && !file.startsWith(path.join(dir, "packages/definitions") + path.sep));
      const links = documents.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)].map((match) => path.resolve(path.dirname(file), match[1] as string)));
      assert.deepEqual(links.filter((link) => !existsSync(link)).map((link) => path.relative(dir, link)), []);
      assert.ok(links.some((link) => link.startsWith(path.join(dir, "docs") + path.sep)));

      assert.deepEqual(installed("version"), { code: 0, out: `${version}\n`, err: "" });
      assert.deepEqual(installed("help"), source("help"));
      // Định nghĩa agent đi cùng gói: cùng danh sách, đọc từ thư mục của bản cài.
      const names = (text: string) => (JSON.parse(text) as { definitions: Array<{ name: string }> }).definitions.map((definition) => definition.name);
      assert.deepEqual(names(installed("definitions", "--json").out), names(source("definitions", "--json").out));
      const plugin = installed("plugin", "path").out.trim();
      assert.equal(plugin, path.join(dir, "packages/host-paseo/plugin"));
      assert.deepEqual(["paseo-plugin.json", "index.server.ts", "index.client.tsx", "tsconfig.json"].map((file) => existsSync(path.join(plugin, file))), [true, true, true, false]);
      assert.deepEqual(installed("status"), { code: 1, out: "", err: 'error: The tropero daemon is not running.\nStart it with "tropero serve".\n' });

      assert.equal((JSON.parse(readFileSync(path.join(build(repo, dir, { public: true }).dir, "package.json"), "utf8")) as Record<string, unknown>).private, undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

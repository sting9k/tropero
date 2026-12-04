import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Dựng bản cài của tropero (D125): một gói JavaScript có đúng cây thư mục của repo. Node không bỏ kiểu cho file `.ts` nằm dưới
 * `node_modules`, nên mỗi file nguồn được dịch thành một file `.js` cùng chỗ; thứ không phải mã (định nghĩa agent, playbook, plugin)
 * đi theo nguyên dạng.
 */

const SCOPE = "@tropero/";
/** Thư mục của một gói không đi vào bản cài: nguồn được dịch riêng, phần còn lại chỉ dùng khi phát triển. */
const NOT_SHIPPED = new Set(["src", "test", "contract", "node_modules"]);
/** File chỉ dùng để kiểm kiểu lúc phát triển. Plugin do Paseo biên dịch, với cấu hình của Paseo. */
const DEV_FILES = new Set(["tsconfig.json"]);
const BIN = "packages/cli/src/main.js";

interface Manifest {
  name: string;
  version: string;
  description?: string;
  license?: string;
  engines?: Record<string, string>;
  exports?: Record<string, string>;
  dependencies?: Record<string, string>;
}

export interface Built {
  /** Thư mục của gói đã dựng. */
  dir: string;
  version: string;
  /** Phụ thuộc lúc chạy của gói: hợp các phụ thuộc ngoài của mọi gói trong repo. */
  dependencies: Record<string, string>;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Manifest;
const toJs = (file: string) => file.replace(/\.ts$/, ".js");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

/** Dựng gói vào `outDir`, thay mọi thứ đang có ở đó. `public`: gói phát hành được; mặc định nó mang `private` để không ai lỡ tay phát hành. */
export function build(repo: string, outDir: string, options: { public?: boolean } = {}): Built {
  const root = readJson(path.join(repo, "package.json"));
  const packages = readdirSync(path.join(repo, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ dir: path.join("packages", entry.name), manifest: readJson(path.join(repo, "packages", entry.name, "package.json")) }));
  const byName = new Map(packages.map((entry) => [entry.manifest.name, entry]));

  /** Lời import như nó phải đứng trong file `.js` ở `from` (đường tính từ gốc repo). */
  const rewrite = (specifier: string, from: string): string => {
    if (specifier.startsWith(".")) {
      if (!specifier.endsWith(".ts")) throw new Error(`${from}: the relative import "${specifier}" does not name a .ts file`);
      return toJs(specifier);
    }
    if (!specifier.startsWith(SCOPE)) return specifier;
    const [scope, name, ...rest] = specifier.split("/");
    const target = byName.get(`${scope}/${name}`);
    const entry = target?.manifest.exports?.[rest.length === 0 ? "." : `./${rest.join("/")}`];
    if (!target || !entry) throw new Error(`${from}: "${specifier}" is not an export of a package of this repository`);
    const relative = path.posix.relative(path.posix.dirname(from), toJs(path.posix.join(target.dir, entry)));
    return relative.startsWith(".") ? relative : `./${relative}`;
  };

  const rewriter =
    (from: string): ts.TransformerFactory<ts.SourceFile> =>
    (context) => {
      const { factory } = context;
      const literal = (node: ts.Expression) => factory.createStringLiteral(rewrite((node as ts.StringLiteral).text, from));
      const visit = (node: ts.Node): ts.Node => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          return factory.updateImportDeclaration(node, node.modifiers, node.importClause, literal(node.moduleSpecifier), node.attributes);
        }
        if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          return factory.updateExportDeclaration(node, node.modifiers, node.isTypeOnly, node.exportClause, literal(node.moduleSpecifier), node.attributes);
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const [first, ...others] = node.arguments;
          if (!first || !ts.isStringLiteral(first)) throw new Error(`${from}: a dynamic import whose target is not a plain string cannot be packed`);
          return factory.updateCallExpression(node, node.expression, node.typeArguments, [literal(first), ...others]);
        }
        return ts.visitEachChild(node, visit, context);
      };
      return (file) => ts.visitNode(file, visit) as ts.SourceFile;
    };

  rmSync(outDir, { recursive: true, force: true });
  const dependencies: Record<string, string> = {};
  for (const { dir, manifest } of packages) {
    for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
      if (name.startsWith(SCOPE)) continue;
      if (dependencies[name] !== undefined && dependencies[name] !== range) throw new Error(`${name} is wanted as ${dependencies[name]} and as ${range}: packages of one build agree on a range`);
      dependencies[name] = range;
    }
    for (const entry of readdirSync(path.join(repo, dir), { withFileTypes: true })) {
      // Ở gốc một gói, chỉ tài liệu đi theo: README của cả bản cài dẫn tới chúng.
      if (entry.isDirectory() ? NOT_SHIPPED.has(entry.name) : !entry.name.endsWith(".md")) continue;
      cpSync(path.join(repo, dir, entry.name), path.join(outDir, dir, entry.name), { recursive: true, filter: (source) => !DEV_FILES.has(path.basename(source)) });
    }
    for (const file of filesUnder(path.join(repo, dir, "src"))) {
      const from = path.relative(repo, file).split(path.sep).join("/");
      if (!file.endsWith(".ts")) throw new Error(`${from}: only .ts files are expected under src`);
      const emitted = ts.transpileModule(readFileSync(file, "utf8"), {
        fileName: from,
        reportDiagnostics: true,
        // `transpileModule` không đọc `package.json`, nên phải nói thẳng rằng đầu ra là ES module.
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024, verbatimModuleSyntax: true, newLine: ts.NewLineKind.LineFeed },
        transformers: { before: [rewriter(from)] },
      });
      const problem = emitted.diagnostics?.[0];
      if (problem) throw new Error(`${from}: ${ts.flattenDiagnosticMessageText(problem.messageText, "\n")}`);
      const target = path.join(outDir, toJs(from));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, toJs(from) === BIN ? `#!/usr/bin/env node\n${emitted.outputText}` : emitted.outputText);
    }
  }
  chmodSync(path.join(outDir, BIN), 0o755);
  // The documents travel with the build: the README links to them, and an installed copy has no repository to read them in.
  for (const file of ["README.md", "LICENSE", "SPEC.md", "DECISIONS.md", "ROADMAP.md", "docs"]) cpSync(path.join(repo, file), path.join(outDir, file), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)));
  const manifest = {
    name: root.name,
    version: root.version,
    ...(options.public ? {} : { private: true }),
    description: root.description,
    license: root.license,
    type: "module",
    engines: root.engines,
    bin: { [root.name]: BIN },
    dependencies: sorted,
  };
  writeFileSync(path.join(outDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir: outDir, version: root.version, dependencies: sorted };
}

if (import.meta.main) {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const dist = path.join(repo, "dist");
  const built = build(repo, path.join(dist, "tropero"), { public: process.argv.includes("--public") });
  // Bản dựng trước không nằm lại: README bảo cài `dist/tropero-*.tgz`, và lệnh đó chỉ đúng khi ở đó có một file.
  for (const file of readdirSync(dist)) if (file.endsWith(".tgz")) rmSync(path.join(dist, file));
  const tarball = execFileSync("npm", ["pack", "--pack-destination", dist], { cwd: built.dir, encoding: "utf8" }).trim().split("\n").at(-1) as string;
  const size = Math.round(statSync(path.join(dist, tarball)).size / 1024);
  console.log(`tropero ${built.version}: dist/${tarball} (${size} kB${process.argv.includes("--public") ? "" : ", private: it installs from this file and cannot be published"})`);
  console.log(`Install it with: npm install -g ${path.join(dist, tarball)}`);
}

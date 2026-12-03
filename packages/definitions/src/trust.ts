import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "@tropero/host";
import type { RosterDirs } from "./roster.ts";

export const BUNDLED_AGENTS_DIR = fileURLToPath(new URL("../agents", import.meta.url));

/** Thư mục dữ liệu của tropero: `$TROPERO_HOME`, mặc định `~/.tropero`. */
export function troperoHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TROPERO_HOME ? path.resolve(env.TROPERO_HOME) : path.join(os.homedir(), ".tropero");
}

export interface ProjectLocation {
  /** Gốc worktree Git, hoặc chính `cwd` nếu không phải repo. */
  root: string;
  /** Thư mục Git chung của mọi worktree; `null` nếu không phải repo. */
  gitCommonDir: string | null;
}

export function locateProject(cwd: string): ProjectLocation {
  const absolute = realpathSync(path.resolve(cwd));
  try {
    const root = git(absolute, ["rev-parse", "--show-toplevel"]);
    const common = git(absolute, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return { root: realpathSync(root), gitCommonDir: realpathSync(common) };
  } catch {
    return { root: absolute, gitCommonDir: null };
  }
}

/**
 * Khoá của dự án chứa `cwd` (D57): thư mục Git chung, nên mọi worktree của một repo là một dự án và hai bản clone là hai dự án;
 * thư mục không thuộc repo nào thì là chính nó. Ví dụ `/repo/.worktrees/a` → `/repo/.git`.
 */
export function projectKey(cwd: string): string {
  return keyOf(locateProject(cwd));
}

/** Tên người đọc của một dự án, từ khoá của nó. Ví dụ `/work/shop/.git` → `shop`; `/work/notes` → `notes`. */
export function projectName(key: string): string {
  const base = path.basename(key);
  return base === ".git" ? path.basename(path.dirname(key)) : base;
}

/** Thư mục người nhận ra một dự án, từ khoá của nó: chỗ để mở một ghế ở đó. Ví dụ `/work/shop/.git` → `/work/shop`. */
export function projectRoot(key: string): string {
  return path.basename(key) === ".git" ? path.dirname(key) : key;
}

export function keyOf(project: ProjectLocation): string {
  return project.gitCommonDir ?? project.root;
}

/**
 * Danh sách dự án người dùng đã tin cậy, lưu ở `<home>/trust.json`. Mỗi mục là một khoá dự án (D80): tin một repo là tin mọi
 * worktree của nó, kể cả worktree tropero tạo về sau.
 */
export class TrustStore {
  private readonly file: string;

  constructor(home: string = troperoHome()) {
    this.file = path.join(home, "trust.json");
  }

  list(): string[] {
    if (!existsSync(this.file)) return [];
    const parsed = JSON.parse(readFileSync(this.file, "utf8")) as { version?: unknown; projects?: unknown };
    const projects = Array.isArray(parsed.projects) ? parsed.projects.filter((p): p is string => typeof p === "string") : [];
    if (parsed.version === 2) return projects;
    // Bản 1 ghi gốc của checkout. Thư mục còn đó thì đổi sang khoá dự án; đã mất thì giữ nguyên, nó không khớp gì nữa.
    const keys = [...new Set(projects.map((root) => (existsSync(root) ? projectKey(root) : root)))].sort();
    this.write(keys);
    return keys;
  }

  isTrusted(key: string): boolean {
    return this.list().includes(key);
  }

  trust(key: string): void {
    this.write([...new Set([...this.list(), key])].sort());
  }

  untrust(key: string): void {
    this.write(this.list().filter((entry) => entry !== key));
  }

  private write(projects: string[]): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ version: 2, projects }, null, 2)}\n`);
    renameSync(temp, this.file);
  }
}

export interface ResolvedRoster {
  dirs: RosterDirs;
  project: ProjectLocation;
  trusted: boolean;
}

/**
 * Chọn thư mục cho từng lớp. Lớp dự án và lớp riêng tư chỉ có khi dự án đã
 * được tin cậy; lớp riêng tư còn cần một repo Git.
 *
 *   bundled  <gói definitions>/agents
 *   global   <home>/agents
 *   project  <gốc dự án>/.tropero/agents
 *   private  <git common dir>/tropero/agents   (không bao giờ bị commit)
 */
export function resolveRosterDirs(options: { cwd: string; home?: string; trust?: TrustStore }): ResolvedRoster {
  const home = options.home ?? troperoHome();
  const trust = options.trust ?? new TrustStore(home);
  const project = locateProject(options.cwd);
  const trusted = trust.isTrusted(keyOf(project));
  return {
    project,
    trusted,
    dirs: {
      bundled: BUNDLED_AGENTS_DIR,
      global: path.join(home, "agents"),
      project: trusted ? path.join(project.root, ".tropero", "agents") : null,
      private: trusted && project.gitCommonDir ? path.join(project.gitCommonDir, "tropero", "agents") : null,
    },
  };
}

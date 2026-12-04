import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "@tropero/host";
import type { RosterDirs } from "./roster.ts";

export const BUNDLED_AGENTS_DIR = fileURLToPath(new URL("../agents", import.meta.url));

export function troperoHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TROPERO_HOME ? path.resolve(env.TROPERO_HOME) : path.join(os.homedir(), ".tropero");
}

export interface ProjectLocation {
  root: string;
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
 * The key of the project that contains `cwd` (D57): the shared Git directory, so every worktree of a repository is one project
 * and two clones are two projects; a directory outside any repository is its own key. Example: `/repo/.worktrees/a` → `/repo/.git`.
 */
export function projectKey(cwd: string): string {
  return keyOf(locateProject(cwd));
}

/** For example `/work/shop/.git` → `shop`; `/work/notes` → `notes`. */
export function projectName(key: string): string {
  const base = path.basename(key);
  return base === ".git" ? path.basename(path.dirname(key)) : base;
}

/** Where a seat of the project is opened. For example `/work/shop/.git` → `/work/shop`. */
export function projectRoot(key: string): string {
  return path.basename(key) === ".git" ? path.dirname(key) : key;
}

export function keyOf(project: ProjectLocation): string {
  return project.gitCommonDir ?? project.root;
}

/**
 * The projects the user trusts, kept in `<home>/trust.json`. Each entry is a project key (D80): trusting a repository trusts
 * every worktree of it, including the ones tropero creates later.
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
    // Version 1 stored the checkout's root. If that directory still exists it becomes the project key; if not it stays, and matches nothing.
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
 * The project layer and the private layer exist only when the project is trusted; the private layer also needs a Git repository.
 *
 *   bundled  <definitions package>/agents
 *   global   <home>/agents
 *   project  <project root>/.tropero/agents
 *   private  <git common dir>/tropero/agents   (never committed)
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

import { access, chmod, constants, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { currentBranch, resolveCommit } from "./repo.ts";
import { GitError, fields, git, runGit, runRemoteGit } from "./run.ts";

const ASK_REMOTE_MS = 30_000;
const CLONE_MS = 10 * 60_000;
const NEUTRAL = ["-c", "user.name=tropero", "-c", "user.email=tropero@localhost"] as const;
const FILTERS_NAMED = 20;

/** `null`: the address has an allowed form, for example `https://host/a.git`, `ssh://git@host/a.git`, `git@host:a/b.git`. */
export function remoteProblem(url: string): string | null {
  // Printable ASCII only: the address is shown in an approval item, so no character in it may be invisible or flip text direction.
  if (url === "" || /[^\x21-\x7e]/.test(url)) return "it is empty, or has a space or a character outside plain ASCII in it";
  if (url.startsWith("-")) return "it starts with a dash, which Git would read as an option";
  // `helper::address` runs a program named `git-remote-<helper>`.
  if (url.includes("::")) return 'it names a transport helper ("::")';
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) {
    return /^(?:[\w.-]+@)?[\w.-]+:(?!\/)\S+$/.test(url) ? null : 'it is not an "https://" or "ssh://" address, nor of the form "host:path"';
  }
  if (scheme !== "https" && scheme !== "ssh") return `it uses "${scheme}://", and only "https://", "ssh://" and the form "host:path" are taken`;
  // What stands before `@` would land in the approval item, the ledger and the repository's configuration. For https it is a user name
  // or a token; ssh needs a user name, and only a password is refused.
  if (scheme === "https" && /^https:\/\/[^/]*@/i.test(url)) return "it carries a user name, a token or a password; Git's credential helper is the place for those";
  if (/^ssh:\/\/[^/@]*:[^/@]*@/i.test(url)) return "it carries a password; an SSH key is the way to log in";
  return null;
}

export interface RemoteFacts {
  url: string;
  head: string | null;
  branch: string | null;
}

/**
 * Runs `ask` in an empty temporary repository next to `target`, where Git reads configuration exactly as `git clone` will there:
 * the person's `includeIf "gitdir:…"` rules apply, the configuration of the repository tropero runs in (or of one around the target) does not.
 */
async function asIfClonedTo<T>(target: string, ask: (cwd: string) => Promise<T>): Promise<T> {
  const scratch = await beside(target);
  try {
    await runGit(scratch, ["init", "-q"]);
    return await ask(scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const calledFrom = (cwd: string, url: string) => git(cwd, ["ls-remote", "--get-url", "--", url]);

/** After the person's `insteadOf` rules. No network. */
export function effectiveUrl(url: string, target: string): Promise<string> {
  return asIfClonedTo(target, (cwd) => calledFrom(cwd, url));
}

/** Fetches nothing. Throws `GitError` when the server cannot be asked. */
export function inspectRemote(url: string, target: string, options: { signal?: AbortSignal } = {}): Promise<RemoteFacts> {
  return asIfClonedTo(target, async (cwd) => {
    const effective = await calledFrom(cwd, url);
    const out = (await runRemoteGit(cwd, ["ls-remote", "--symref", "--", url, "HEAD"], { timeoutMs: ASK_REMOTE_MS, ...options })).stdout;
    const head = /^([0-9a-f]{40,64})\tHEAD$/m.exec(out)?.[1] ?? null;
    const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(out)?.[1] ?? null;
    return { url: effective, head, branch };
  });
}

export interface Built {
  temp: string;
  head: string;
  branch: string | null;
}

/** `name` may be a path the repository chose: quote it wherever it is printed. */
export interface Loaded {
  name: string;
  what: string;
}

export interface BuiltClone extends Built {
  loaded: Loaded[];
}

/** On the same disk as the target, so moving it there is one rename. Its mode is that of a new directory of the person's. */
async function beside(target: string): Promise<string> {
  const temp = await mkdtemp(path.join(path.dirname(target), `.${path.basename(target)}.tropero-`));
  await chmod(temp, 0o777 & ~process.umask());
  return temp;
}

/** `started`: called once the temporary directory exists and before anything is in it, so the caller can record it for clean-up after a crash. */
export interface BuildOptions {
  signal?: AbortSignal;
  started?: (temp: string) => void;
}

async function building<T extends Built>(target: string, options: BuildOptions, build: (temp: string) => Promise<Omit<T, "temp">>): Promise<T> {
  const temp = await beside(target);
  try {
    options.started?.(temp);
    return { ...(await build(temp)), temp } as T;
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

/**
 * A new repository with one empty commit on `main` (D101): without a commit no branch can grow from it. The commit carries the person's
 * Git identity, or a neutral one for this commit only when the machine has none. It is not signed: nobody is there to type a key's passphrase.
 */
export async function buildNewRepository(target: string, options: BuildOptions = {}): Promise<Built & { identity: "user" | "neutral" }> {
  return building(target, options, async (temp) => {
    await runGit(temp, ["init", "-q", "-b", "main"]);
    const known = async (key: string) => (await runGit(temp, ["config", "--get", key], { allow: [1] })).stdout.trim() !== "";
    const identity = (await known("user.name")) && (await known("user.email")) ? ("user" as const) : ("neutral" as const);
    await runGit(temp, [...(identity === "neutral" ? NEUTRAL : []), "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "Start of the repository"]);
    return { head: await git(temp, ["rev-parse", "HEAD"]), branch: "main", identity };
  });
}

/**
 * Clones into a temporary directory next to the target (D101) without checkout, reads the tree for configuration files, then checks out.
 * Hooks, fsmonitor, bundle URIs and submodules are off; LFS downloads nothing. A failure at any step removes the temporary directory.
 */
export async function buildClone(url: string, target: string, options: BuildOptions = {}): Promise<BuiltClone> {
  const remote = { timeoutMs: CLONE_MS, ...(options.signal ? { signal: options.signal } : {}) };
  return building(target, options, async (temp) => {
    await runRemoteGit(path.dirname(temp), ["clone", "-q", "--no-checkout", "--no-recurse-submodules", "--", url, temp], remote);
    const head = await resolveCommit(temp, "HEAD");
    if (head === null) throw new GitError(["clone", url], null, "", "brought no commit: the repository there is empty");
    const loaded = await loadedFiles(temp, head);
    await runRemoteGit(temp, ["reset", "-q", "--hard", head], remote);
    return { head, branch: await currentBranch(temp), loaded };
  });
}

/**
 * What an agent session opened in the repository would load or run: Claude Code settings and commands, MCP servers, agent instructions,
 * submodules, Git filters, tropero's declaration. Read from the commit's tree, not the working directory, with two Git commands whatever the size.
 */
export async function loadedFiles(repo: string, commit: string): Promise<Loaded[]> {
  const files = fields(await git(repo, ["ls-tree", "-r", "-z", "--name-only", commit, "--", ".claude", ".tropero", ".mcp.json", "CLAUDE.md", "AGENTS.md", ".gitmodules"]));
  const under = (dir: string) => files.filter((file) => file.startsWith(`${dir}/`)).length;
  const counted = (dir: string, what: string) => (under(dir) > 0 ? [{ name: `${dir}/ (${under(dir) === 1 ? "1 file" : `${under(dir)} files`})`, what }] : []);
  const one = (file: string, what: string) => (files.includes(file) ? [{ name: file, what }] : []);
  // Each entry is `<commit>:<path>`. Not trimmed: the repository chose the names, and they are kept to the character.
  const found = await runGit(repo, ["grep", "-lza", "--no-recurse-submodules", "-E", "(^|[[:space:]])filter=", commit, "--", ":(glob)**/.gitattributes"], { allow: [1] });
  const filters = fields(found.stdout).map((entry) => entry.slice(commit.length + 1));
  const unnamed = filters.length - FILTERS_NAMED;
  return [
    ...counted(".claude", "settings, hooks and commands that Claude Code loads"),
    ...one(".mcp.json", "MCP servers that Claude Code starts"),
    ...one("CLAUDE.md", "instructions an agent reads"),
    ...one("AGENTS.md", "instructions an agent reads"),
    ...one(".gitmodules", "submodules; none was fetched"),
    ...filters.slice(0, FILTERS_NAMED).map((name) => ({ name, what: "names a Git filter, which runs a program on checkout if the Git configuration of this machine defines one by that name" })),
    ...(unnamed > 0 ? [{ name: `${unnamed} more ".gitattributes" ${unnamed === 1 ? "file" : "files"}`, what: "the same" }] : []),
    ...counted(".tropero", "what the project declares to tropero; nothing in it runs until the project is trusted"),
  ];
}

export type Placement = { placed: true } | { placed: false; why: "taken" };

/**
 * One rename: the target is either the whole repository or untouched. The target must not exist, or be an empty directory.
 * `taken`: something else is there; the temporary directory is left for the caller to remove.
 */
export async function placeRepository(temp: string, target: string): Promise<Placement> {
  try {
    await rename(temp, target);
    return { placed: true };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTEMPTY" || code === "EEXIST" || code === "ENOTDIR" || code === "EISDIR") return { placed: false, why: "taken" };
    throw error;
  }
}

/** The target is a repository that has this commit: a previous run already placed it. Not compared with HEAD: the person may have committed since. */
export async function isPlaced(target: string, head: string): Promise<boolean> {
  const there = await stat(path.join(target, ".git")).catch(() => null);
  return there !== null && (await resolveCommit(target, head).catch(() => null)) === head;
}

export async function targetProblem(target: string): Promise<string | null> {
  const parent = await stat(path.dirname(target)).catch(() => null);
  if (!parent?.isDirectory()) return `the folder that would hold it, ${path.dirname(target)}, does not exist`;
  const writable = await access(path.dirname(target), constants.W_OK | constants.X_OK).then(() => true, () => false);
  if (!writable) return `the folder that would hold it, ${path.dirname(target)}, cannot be written to`;
  const there = await stat(target).catch(() => null);
  if (there === null) return null;
  if (!there.isDirectory()) return "a file is there";
  return (await readdir(target)).length === 0 ? null : "the folder there is not empty";
}

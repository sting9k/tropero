import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GITHUB_EVENTS, type TriggerSource } from "@tropero/orchestrator";

/** It travels with every message about an event and every task a Manager gives from it. */
const SAY_MAX = 4_000;
export const DEFAULT_PER_DAY = 20;
export const DEFAULT_TOKENS_PER_DAY = 20_000_000;

/** A shorter secret is not a secret: an empty string left by a hand edit would let every signature made with an empty key through. */
const SECRET_MIN = 16;
/** A lock older than this belongs to a command that died. */
const LOCK_STALE_MS = 30_000;

const invalid = (message: string) => new Error(message);

/** For example `on: ["issues.opened", "issue_comment"]`: an opened issue, and every action on a comment. */
export function checkSource(input: Record<string, unknown>): TriggerSource {
  const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string).trim() : "");
  const list = (key: string) => (Array.isArray(input[key]) ? (input[key] as unknown[]).filter((entry): entry is string => typeof entry === "string").map((entry) => entry.trim()) : []);
  const name = text("name");
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw invalid(`A trigger's name is 1 to 40 lowercase letters, digits and hyphens, for example "issues"; got "${name}".`);
  const repo = text("repo");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw invalid(`--repo names a GitHub repository as owner/name, for example "acme/shop"; got "${repo}".`);
  const project = text("project");
  if (!path.isAbsolute(project)) throw invalid(`--project names the folder of the project, as an absolute path; got "${project}".`);
  const on = [...new Set(list("on"))];
  if (on.length === 0) throw invalid(`--on names at least one event, for example "issues.opened". tropero reads these events: ${GITHUB_EVENTS.join(", ")}; add ".<action>" to listen to one action only.`);
  for (const event of on) {
    const [type, action, ...rest] = event.split(".");
    if (!(GITHUB_EVENTS as readonly string[]).includes(type ?? "") || rest.length > 0 || (action !== undefined && !/^[a-z_]+$/.test(action))) {
      throw invalid(`"${event}" is not an event tropero reads. It reads ${GITHUB_EVENTS.join(", ")}; add ".<action>" to listen to one action only, for example "issues.opened".`);
    }
  }
  const say = text("say");
  if (say === "") throw invalid('--say holds your standing instruction for every event of the trigger, for example --say "Reproduce the issue and propose a fix as a pull request."');
  if (say.length > SAY_MAX) throw invalid(`--say has ${say.length} characters, and the limit is ${SAY_MAX}: it goes with every event and every piece of work that follows.`);
  const from = [...new Set(list("from"))];
  for (const login of from) if (!/^[A-Za-z0-9-]+(\[bot\])?$/.test(login)) throw invalid(`--from lists GitHub logins, separated by commas; "${login}" is not one.`);
  const perDay = input.perDay ?? DEFAULT_PER_DAY;
  if (!Number.isSafeInteger(perDay) || (perDay as number) < 1 || (perDay as number) > 1000) throw invalid("--per-day is a whole number from 1 to 1000: the most events the trigger takes in one day.");
  const tokensPerDay = input.tokensPerDay ?? DEFAULT_TOKENS_PER_DAY;
  if (!Number.isSafeInteger(tokensPerDay) || (tokensPerDay as number) < 0) throw invalid("--tokens-per-day is a number of tokens, for example 20M; 0 leaves only the limits of the environment.");
  const provider = text("provider");
  if (!provider.includes("/")) throw invalid(`A trigger needs the provider of the Manager it opens, as provider/model; got "${provider}".`);
  return { name, repo, project, on, say, from, auto: input.auto === true, perDay: perDay as number, tokensPerDay: tokensPerDay as number, provider };
}

/**
 * `<home>/triggers.json` and `<home>/trigger-secrets.json` (mode `0600`). Two files, so the declaration can be printed without ever touching
 * a secret. The daemon rereads them when they change, so a new source takes effect at once.
 */
export class TriggerFiles {
  private readonly file: string;
  private readonly secretsFile: string;
  private cached: { stamp: string; sources: TriggerSource[]; problem: string | null } | null = null;

  constructor(home: string) {
    this.file = path.join(home, "triggers.json");
    this.secretsFile = path.join(home, "trigger-secrets.json");
  }

  private load(): NonNullable<TriggerFiles["cached"]> {
    const stat = statSync(this.file, { throwIfNoEntry: false });
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : "";
    if (this.cached?.stamp === stamp) return this.cached;
    let sources: TriggerSource[] = [];
    let problem: string | null = null;
    if (stat) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, "utf8")) as { sources?: unknown };
        if (!Array.isArray(parsed.sources)) throw invalid('it must hold {"sources": [...]}');
        sources = parsed.sources.map((entry, at) => {
          try {
            return checkSource(entry as Record<string, unknown>);
          } catch (error) {
            throw invalid(`entry ${at + 1}: ${error instanceof Error ? error.message : String(error)}`);
          }
        });
        if (new Set(sources.map((source) => source.name)).size !== sources.length) throw invalid("two triggers have the same name");
      } catch (error) {
        sources = [];
        problem = `${this.file} cannot be read, so no trigger is active: ${error instanceof Error ? error.message : String(error)} In the file, each flag is a field of the same name without the dashes (perDay, tokensPerDay). Fix the file, or delete it and add the triggers again.`;
      }
    }
    return (this.cached = { stamp, sources, problem });
  }

  /** A broken file means no source is active, and `problem` says why. */
  sources(): TriggerSource[] {
    return this.load().sources;
  }

  get problem(): string | null {
    return this.load().problem ?? this.readSecrets().problem;
  }

  /**
   * A broken secrets file is not read as empty: the next command would overwrite it and delete every source's secret. Every string entry is kept,
   * even one too short to use: changing one source does not delete another's entry.
   */
  private readSecrets(): { secrets: Record<string, string>; problem: string | null } {
    if (!existsSync(this.secretsFile)) return { secrets: {}, problem: null };
    try {
      const parsed = JSON.parse(readFileSync(this.secretsFile, "utf8")) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw invalid("it must hold one object");
      return { secrets: Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string")), problem: null };
    } catch (error) {
      return {
        secrets: {},
        problem: `${this.secretsFile} cannot be read, so every delivery is refused: ${error instanceof Error ? error.message : String(error)}. Restore the file, or delete it and add each trigger again with "tropero trigger remove" and "tropero trigger add": each then gets a new secret, to set in its webhook.`,
      };
    }
  }

  private secrets(): Record<string, string> {
    return this.readSecrets().secrets;
  }

  /** `null`: none, or too short to be a secret. */
  secretOf(name: string): string | null {
    const secret = this.secrets()[name];
    return secret !== undefined && secret.length >= SECRET_MIN ? secret : null;
  }

  get secretsPath(): string {
    return this.secretsFile;
  }

  private write(file: string, value: unknown, mode: number): void {
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode });
    chmodSync(temp, mode);
    renameSync(temp, file);
  }

  /**
   * Returns the secret to print exactly once. `replace`: changes an existing source and keeps its secret (returns `null`),
   * so the person need not set up the webhook again just to raise a cap.
   */
  add(source: TriggerSource, options: { replace: boolean }): string | null {
    return this.locked(() => this.addLocked(source, options));
  }

  /** Read, change and write both files under one lock: two commands at once do not overwrite each other's declarations or secrets. */
  private locked<T>(work: () => T): T {
    const lock = `${this.file}.lock`;
    mkdirSync(path.dirname(lock), { recursive: true });
    const until = Date.now() + LOCK_STALE_MS;
    for (;;) {
      try {
        closeSync(openSync(lock, "wx"));
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
        if (age > LOCK_STALE_MS) rmSync(lock, { force: true });
        else if (Date.now() > until) throw invalid(`Another "tropero trigger" command holds ${lock}. Run this again in a moment.`);
        else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
    try {
      // Lock held: read from disk again, not the copy remembered before waiting.
      this.cached = null;
      return work();
    } finally {
      rmSync(lock, { force: true });
    }
  }

  private addLocked(source: TriggerSource, options: { replace: boolean }): string | null {
    const problem = this.problem;
    const { sources } = this.load();
    if (problem) throw invalid(problem);
    const known = sources.some((entry) => entry.name === source.name);
    if (known && !options.replace) throw invalid(`A trigger called "${source.name}" exists already. To change it and keep its secret, add --replace; to start over, run "tropero trigger remove ${source.name}" first.`);
    if (!known && options.replace) throw invalid(`No trigger is called "${source.name}", so there is nothing to replace. Run the command without --replace to add it.`);
    const secrets = this.secrets();
    const secret = known && secrets[source.name] !== undefined ? null : randomBytes(32).toString("hex");
    // Secret first, declaration second: a source with a declaration and no secret refuses every delivery.
    if (secret !== null) this.write(this.secretsFile, { ...secrets, [source.name]: secret }, 0o600);
    this.write(this.file, { sources: [...sources.filter((entry) => entry.name !== source.name), source].sort((a, b) => a.name.localeCompare(b.name)) }, 0o644);
    return secret;
  }

  remove(name: string): boolean {
    return this.locked(() => {
      const problem = this.problem;
      const { sources } = this.load();
      if (problem) throw invalid(problem);
      if (!sources.some((entry) => entry.name === name)) return false;
      this.write(this.file, { sources: sources.filter((entry) => entry.name !== name) }, 0o644);
      const { [name]: _gone, ...rest } = this.secrets();
      this.write(this.secretsFile, rest, 0o600);
      return true;
    });
  }
}

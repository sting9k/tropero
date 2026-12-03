import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GITHUB_EVENTS, type TriggerSource } from "@tropero/orchestrator";

/** Lời dặn thường trực dài nhất: nó đi cùng mọi tin về một sự kiện và mọi việc Manager giao. */
const SAY_MAX = 4_000;
export const DEFAULT_PER_DAY = 20;
export const DEFAULT_TOKENS_PER_DAY = 20_000_000;

/** Bí mật ngắn hơn chừng này không được coi là bí mật: một chuỗi rỗng do sửa tay sẽ cho mọi chữ ký bằng khoá rỗng đi qua. */
const SECRET_MIN = 16;
/** Khoá của hai file khi một lệnh đang sửa chúng; khoá cũ hơn chừng này là của một lệnh đã chết. */
const LOCK_STALE_MS = 30_000;

const invalid = (message: string) => new Error(message);

/**
 * Kiểm một khai báo nguồn, từ dòng lệnh hay từ file người sửa tay, và trả về dạng chuẩn. Ném lỗi nói đúng trường sai.
 * Ví dụ `on: ["issues.opened", "issue_comment"]`: mở issue, và mọi hành động trên bình luận.
 */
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
 * Các nguồn trigger người đã khai (`<home>/triggers.json`) và bí mật của chúng (`<home>/trigger-secrets.json`, quyền `0600`).
 * Hai file tách nhau để khai báo in ra được mà không bao giờ chạm vào bí mật. Daemon đọc lại khi file đổi, nên một nguồn mới có
 * hiệu lực ngay.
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

  /** Các nguồn đang có hiệu lực. File hỏng thì không nguồn nào có hiệu lực, và `problem` nói vì sao. */
  sources(): TriggerSource[] {
    return this.load().sources;
  }

  /** Vì sao không nguồn nào chạy được, hoặc không lệnh nào sửa được hai file: một trong hai file hỏng. `null`: cả hai đọc được. */
  get problem(): string | null {
    return this.load().problem ?? this.readSecrets().problem;
  }

  /**
   * File bí mật hỏng không được đọc như file rỗng: lệnh kế sẽ ghi đè nó và xoá bí mật của mọi nguồn. Mọi mục là chuỗi được giữ
   * nguyên, kể cả mục quá ngắn để dùng: lệnh sửa một nguồn không xoá mục của nguồn khác.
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

  /** Bí mật dùng được của một nguồn. `null`: không có, hoặc quá ngắn để là một bí mật. */
  secretOf(name: string): string | null {
    const secret = this.secrets()[name];
    return secret !== undefined && secret.length >= SECRET_MIN ? secret : null;
  }

  /** File đang giữ các bí mật, để chỉ người tới đúng chỗ. */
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
   * Thêm một nguồn và sinh bí mật của nó; trả về bí mật để in ra đúng một lần. `replace`: đổi khai báo của nguồn đã có và giữ bí
   * mật cũ (trả về `null`), để người không phải khai lại webhook khi chỉ nới một trần.
   */
  add(source: TriggerSource, options: { replace: boolean }): string | null {
    return this.locked(() => this.addLocked(source, options));
  }

  /** Đọc, sửa rồi ghi hai file dưới một khoá: hai lệnh chạy cùng lúc không ghi đè khai báo hay bí mật của nhau. */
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
      // Khoá đã cầm: đọc lại từ đĩa, không dùng bản đã nhớ từ trước khi chờ.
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
    // Bí mật trước, khai báo sau: một nguồn có khai báo mà chưa có bí mật sẽ từ chối mọi lần giao.
    if (secret !== null) this.write(this.secretsFile, { ...secrets, [source.name]: secret }, 0o600);
    this.write(this.file, { sources: [...sources.filter((entry) => entry.name !== source.name), source].sort((a, b) => a.name.localeCompare(b.name)) }, 0o644);
    return secret;
  }

  /** Gỡ một nguồn và bí mật của nó. `false`: không có nguồn nào tên đó. */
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

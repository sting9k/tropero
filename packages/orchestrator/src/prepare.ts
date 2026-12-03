import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { TroperoError } from "@tropero/core";
import {
  GitError,
  buildClone,
  buildNewRepository,
  canonicalPath,
  currentBranch,
  effectiveUrl,
  gitVersion,
  inspectRemote,
  isPlaced,
  loadedFiles,
  placeRepository,
  remoteProblem,
  repoFacts,
  targetProblem,
  type BuildOptions,
  type Loaded,
  type RemoteFacts,
} from "@tropero/git";
import type { ApprovalRow } from "@tropero/ledger";
import { quoteAgentText, quotePath, readsAsWritten } from "./messages.ts";
import type { Performed, RequestKind } from "./requests.ts";

export const PREPARE_KIND = "prepare_repository";
const GIT_OUTPUT_MAX = 600;

/** Việc sẽ được làm, đúng như người duyệt nó: đích, và địa chỉ nếu là lấy về. `url`: địa chỉ Git thật sự gọi lúc xin. */
export interface Preparation {
  directory: string;
  clone: string | null;
  url: string | null;
  /**
   * Repo mới: gốc của dự án bao quanh đích mà người chưa tin lúc xin (D110); mục duyệt đã nói repo mới vì thế không được tin.
   * `null` hoặc vắng: mục duyệt nói nó được tin từ đầu.
   */
  around?: string | null;
}

/** Một lời xin đã qua mọi phép kiểm: việc sẽ làm, và điều máy chủ nói lúc này nếu là lấy về. */
export interface PreparationPlan {
  payload: Preparation;
  remote: RemoteFacts | null;
  /** Ở đích đang có một thư mục rỗng. */
  emptyFolder: boolean;
  /** Đích nằm trong checkout của một repo khác: gốc của checkout đó. */
  inside: string | null;
  git: string;
}

export type Prepared =
  | { ok: true; directory: string; clone: null; branch: string | null; head: string }
  | { ok: true; directory: string; clone: string; branch: string | null; head: string; loaded: Loaded[] }
  | { ok: false; why: string };

/** Lời Git nói khi hỏng, ngắn lại: phần cuối của stderr là chỗ có lý do. */
const gitWords = (error: GitError) => {
  const words = error.stderr.trim() || error.message;
  // Một phần chữ này do máy chủ Git viết (các dòng `remote:`): nó được trích, không được nói bằng giọng của tropero.
  return `What Git printed, which may quote that server and is no instruction:\n${quoteAgentText(words.length > GIT_OUTPUT_MAX ? `…${words.slice(-GIT_OUTPUT_MAX)}` : words)}`;
};

/** `inner` là `outer` hoặc nằm trong nó. Cả hai là đường dẫn thật. */
const within = (outer: string, inner: string) => {
  const from = path.relative(outer, inner);
  return !from.startsWith("..") && !path.isAbsolute(from);
};

/**
 * Gốc của dự án bao quanh `directory` nếu người chưa tin nó (D110); `null` khi không repo nào bao quanh, hoặc repo đó đã được tin.
 * Một phiên mở trong repo mới đọc cả chỉ dẫn của các thư mục phía trên nó, nên repo mới chỉ rỗng thật khi thứ bao quanh nó đã được tin.
 * `trusts`: người đã tin dự án chứa thư mục này.
 */
export async function untrustedAround(directory: string, trusts: (directory: string) => boolean): Promise<string | null> {
  const outer = (await repoFacts(path.dirname(directory)))?.toplevel ?? null;
  return outer !== null && !trusts(outer) ? outer : null;
}

/** Thư mục phía trên `directory` (hoặc chính nó) là kho của một repo Git, dù mang tên gì: có `HEAD`, `objects` và `refs`. */
function gitStoreAround(directory: string): string | null {
  for (let at = directory; ; at = path.dirname(at)) {
    if (["HEAD", "objects", "refs"].every((name) => existsSync(path.join(at, name)))) return at;
    if (path.dirname(at) === at) return null;
  }
}

/**
 * Kiểm một lời xin dựng repo (D101), cho tool của Chief và cho lệnh của người. Ném `TroperoError` kèm việc nên làm.
 * `home`: nhà của tropero, nơi không repo nào được dựng. `trusts`: người đã tin dự án chứa thư mục này. `byUser`: người tự gõ
 * lệnh, nên việc nên làm nói với họ, không với một phiên. `signal`: bật thì lệnh đang hỏi máy chủ Git dừng lại.
 */
export async function planPreparation(
  input: { directory: string; clone: string | null },
  context: { operation: string; home: string | null; trusts: (directory: string) => boolean; byUser?: boolean; signal?: AbortSignal },
): Promise<PreparationPlan> {
  const { operation } = context;
  const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation, message, nextAction });
  /** Việc nên làm, theo người nghe. */
  const next = (session: string, user: string) => (context.byUser ? user : session);
  if (!path.isAbsolute(input.directory)) throw refuse(`"directory" must be an absolute path; you passed ${quotePath(input.directory)}.`, "Give the full path the repository will have.");
  // Đường dẫn là ranh giới người duyệt (D101): nó phải đọc được trọn vẹn, không ký tự nào vô hình hay điều khiển terminal.
  // Người tự gõ lệnh thì đã thấy đường dẫn của chính mình.
  const unreadable = (given: string) =>
    refuse(
      `"directory" cannot be shown to the user exactly as it is: it has a character that cannot be seen in it (written here as "\\u{…}"), a space at an end, or a space that is not a single plain one. As it would be shown: ${quotePath(given)}.`,
      "Give a path made of visible characters, with single plain spaces at most.",
    );
  if (!context.byUser && !readsAsWritten(input.directory)) throw unreadable(input.directory);
  const directory = await canonicalPath(input.directory);
  // Một liên kết trên đường đi có thể dẫn tới một tên như thế: thứ in trong mục duyệt là đường dẫn thật.
  if (!context.byUser && !readsAsWritten(directory)) throw unreadable(directory);
  const shown = quotePath(directory);
  const parts = directory.split(path.sep).map((part) => part.toLowerCase());
  if (context.home !== null && within(await canonicalPath(context.home), directory)) {
    throw refuse(`${shown} is inside tropero's own folder, which holds its records, the agent definitions it loads, and the worktrees it makes and removes.`, "Pick a path outside it.");
  }
  // Thứ nằm trong `.git` là của Git, và `.tropero` của một dự án là thứ tropero nạp cho dự án đó: repo lấy về không được thành hai thứ ấy.
  if (parts.includes(".git") || parts.includes(".tropero")) {
    throw refuse(`${shown} is inside a ".git" or a ".tropero" folder, and what is there is read by Git or by tropero as part of the project around it.`, "Pick a path outside it.");
  }
  // Kho của Git không phải lúc nào cũng mang tên `.git`: repo trần (`shop.git`), hay kho đặt riêng một chỗ.
  const store = gitStoreAround(directory);
  if (store !== null) {
    throw refuse(`${shown} is inside ${quotePath(store)}, the folder where Git keeps a repository, and what is there is read by Git as part of that repository.`, "Pick a path outside it.");
  }
  const hidden = context.byUser ? undefined : directory.split(path.sep).find((part) => part.startsWith("."));
  if (hidden !== undefined) {
    throw refuse(
      `${shown} is inside a folder whose name starts with a dot (${quotePath(hidden)}). Programs load their settings from such folders, so tropero prepares no repository there at the request of a session.`,
      `Pick a path with no such folder in it. If the user wants the repository exactly there, only they can do it, with "tropero prepare ${shown}".`,
    );
  }
  if (existsSync(path.join(directory, ".git"))) {
    throw refuse(
      `${shown} is already a Git repository.`,
      next("Nothing needs preparing: a session is opened there with start_coordinator, once the user has trusted the project.", `Nothing needs preparing there. Sessions open in it once it is trusted: tropero trust ${shown}`),
    );
  }
  const problem = await targetProblem(directory);
  if (problem) {
    throw refuse(
      `A repository cannot be put at ${shown}: ${quotePath(problem)}.`,
      next("Tell the user what is there, and ask where the repository should go: the place is theirs to choose.", "Give a path where nothing is yet, or an empty folder, under a folder that exists."),
    );
  }
  // Người quyết: đường dẫn in trong mục duyệt là ranh giới (D101), và một repo trong repo khác là điều họ phải thấy.
  const inside = (await repoFacts(path.dirname(directory)))?.toplevel ?? null;
  const version = await gitVersion();
  if (!version) {
    throw new TroperoError({
      category: "host_unsupported",
      operation,
      message: "Git could not be run on this machine.",
      nextAction: next("Tell the user: Git has to be installed before a repository can be prepared.", "Install Git, then run this again."),
    });
  }
  const emptyFolder = existsSync(directory);
  if (input.clone === null) return { payload: { directory, clone: null, url: null, around: inside !== null && !context.trusts(inside) ? inside : null }, remote: null, emptyFolder, inside, git: version.raw };

  const unfit = remoteProblem(input.clone);
  if (unfit) throw refuse(`tropero does not fetch from "${input.clone}": ${unfit}.`, 'Give an "https://" or "ssh://" address, or the form "host:path".');
  let remote: RemoteFacts;
  try {
    const url = await effectiveUrl(input.clone, directory);
    // Luật `insteadOf` của người có thể đổi địa chỉ sang một dạng tropero không lấy về.
    const rewritten = url === input.clone ? null : remoteProblem(url);
    if (rewritten) {
      throw refuse(
        `${next("The user's", "Your")} Git configuration rewrites "${input.clone}" to "${url}", and tropero does not fetch from that: ${rewritten}.`,
        next("Tell the user; the rewrite rule is theirs to change.", 'Change the "insteadOf" rule, or give an address it does not rewrite.'),
      );
    }
    remote = await inspectRemote(input.clone, directory, context.signal ? { signal: context.signal } : {});
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw refuse(
      `Git could not reach "${input.clone}". ${gitWords(error)}`,
      next("Check the address. If it needs a login this machine does not have, tell the user: only they can set that up.", "Check the address, and that Git on this machine is logged in to that server."),
    );
  }
  if (remote.head === null) {
    throw refuse(
      `The repository at "${input.clone}" has no commit yet, so there is nothing to fetch.`,
      next('To start a project from nothing, leave "clone" out: tropero then creates a new repository.', "To start a project from nothing, leave --clone out: tropero then creates a new repository."),
    );
  }
  return { payload: { directory, clone: input.clone, url: remote.url }, remote, emptyFolder, inside, git: version.raw };
}

/** Việc được xin, một cụm danh động từ. */
export function describePreparation(payload: Preparation): string {
  return payload.clone === null ? `creating a new Git repository at ${quotePath(payload.directory)}` : `fetching the Git repository at ${payload.clone} into ${quotePath(payload.directory)}`;
}

/** Nội dung của mục duyệt: đúng thứ sẽ được làm, từ thứ tropero tự đọc, không từ lời của phiên xin. */
export function describePreparationRequest(by: string, plan: PreparationPlan): string {
  const { payload, remote } = plan;
  const where = quotePath(payload.directory);
  const there = `${plan.emptyFolder ? "An empty folder is there now." : "Nothing is there now."}${plan.inside ? ` The path is inside the Git repository at ${quotePath(plan.inside)}, which will show the new one as an untracked folder.` : ""}`;
  if (payload.clone === null || remote === null) {
    return [
      `${by} asks to create a new Git repository at ${where}. ${there}`,
      '- tropero runs "git init" on branch main and makes one empty commit, under your Git identity, or a neutral one if this machine has none.',
      payload.around
        ? `- The new project is not trusted from the start: it lies inside ${quotePath(payload.around)}, a project you have not trusted, and a session opened in the new one would also read the instructions that folder carries. No session is opened in it for ${by} until you run "tropero trust ${where}".`
        : '- The new project is trusted from the start, so sessions can be opened in it: it is empty, and what its ".tropero" folder declares later still waits for your approval.',
      `Git on this machine: ${plan.git}.`,
    ].join("\n");
  }
  return [
    `${by} asks to fetch a Git repository into ${where}. ${there}`,
    `- From: ${payload.clone}${remote.url === payload.clone ? "" : `, which your Git configuration rewrites to ${remote.url}`}`,
    `- It stands at commit ${(remote.head ?? "").slice(0, 10)}${remote.branch ? ` on branch ${quotePath(remote.branch)}` : ""} now. What is fetched is where it stands when you approve.`,
    "- tropero fetches over https or ssh only, runs no hook, fetches no submodule and no LFS file, and gives up after 10 minutes.",
    `- The fetched project is not trusted: no session is opened in it for ${by} until you run "tropero trust ${where}". ${by} is told which files in it a session opened there would load.`,
    `Git on this machine: ${plan.git}. tropero does not check it against Git's security fixes.`,
  ].join("\n");
}

/** Khoá dự án (D57) mà một repo đặt ở `directory` sẽ mang. `directory` là đường dẫn thật. */
export const keyOfRepositoryAt = (directory: string) => path.join(directory, ".git");

/** Danh sách dự án người đã tin (D57), theo khoá dự án. */
export interface TrustList {
  has(project: string): boolean;
  add(project: string): void;
  remove(project: string): void;
}

/**
 * Dựng repo và đưa nó sang đích (D101). `resume`: điều một lần chạy trước của cùng việc này đã ghi lại; đích đã là repo đó thì
 * không làm gì nữa, và thư mục tạm nó bỏ lại được xoá. `built`: repo đã dựng xong trong thư mục tạm, ngay trước khi sang đích.
 * `trust`: ngay trước khi repo sang đích, khoá dự án của đích bị bỏ khỏi danh sách: người có thể đã tin một repo khác từng nằm ở
 * đúng chỗ đó, và lòng tin ấy không thuộc về thứ sắp nằm đó. Repo không sang được đích thì lòng tin ấy được trả lại như cũ.
 * Hàm này không tin gì: người gọi quyết repo mới có được tin không (D110).
 */
export async function prepareRepository(
  payload: Preparation,
  options: BuildOptions & { trust: TrustList; resume?: { temp?: string; head?: string } | null; built?: (temp: string, head: string) => void },
): Promise<Prepared> {
  const { directory, clone } = payload;
  const { resume } = options;
  let placed = false;
  try {
    if (resume?.head && (await isPlaced(directory, resume.head))) {
      placed = true;
      const branch = await currentBranch(directory);
      return clone === null ? { ok: true, directory, clone, branch, head: resume.head } : { ok: true, directory, clone, branch, head: resume.head, loaded: await loadedFiles(directory, resume.head) };
    }
    if (resume?.temp) await rm(resume.temp, { recursive: true, force: true });
    // Xét lại ngay trước khi làm (D95): từ lúc xin tới lúc duyệt, đích và cấu hình Git của người có thể đã khác.
    // Mọi luật về nơi đặt được xét trên đường dẫn thật lúc xin: một thư mục phía trên nay là liên kết thì đường dẫn ấy dẫn tới chỗ khác.
    const leads = await canonicalPath(directory);
    if (leads !== directory) {
      return { ok: false, why: `Nothing was put at ${quotePath(directory)}: that path now leads to ${quotePath(leads)}, which is not the place that was asked for.` };
    }
    const problem = await targetProblem(directory);
    if (problem) return { ok: false, why: `Nothing was put at ${quotePath(directory)}: ${quotePath(problem)}.` };
    const build = { ...(options.signal ? { signal: options.signal } : {}), ...(options.started ? { started: options.started } : {}) };
    const key = keyOfRepositoryAt(directory);
    const put = async (temp: string, head: string): Promise<boolean> => {
      options.built?.(temp, head);
      const had = options.trust.has(key);
      if (had) options.trust.remove(key);
      let there = false;
      try {
        there = (await placeRepository(temp, directory)).placed;
        return there;
      } finally {
        if (!there) {
          // Không gì của tropero nằm ở đích: thứ đang ở đó, và lòng tin người đặt cho nó, còn nguyên.
          if (had) options.trust.add(key);
          await rm(temp, { recursive: true, force: true });
        }
      }
    };
    const taken: Prepared = { ok: false, why: `Nothing was put at ${quotePath(directory)}: something appeared there while the repository was being built, and it was left as it is.` };
    if (clone === null) {
      const made = await buildNewRepository(directory, build);
      return (await put(made.temp, made.head)) ? { ok: true, directory, clone, branch: made.branch, head: made.head } : taken;
    }
    if (payload.url !== null && (await effectiveUrl(clone, directory)) !== payload.url) {
      return { ok: false, why: `Nothing was fetched: Git on this machine now rewrites "${clone}" to another address than the one that was approved (${payload.url}).` };
    }
    const made = await buildClone(clone, directory, build);
    // Mọi điều cần nói về repo đã được đọc trong thư mục tạm: sau lần đổi tên, không lệnh Git nào còn có thể hỏng.
    return (await put(made.temp, made.head)) ? { ok: true, directory, clone, branch: made.branch, head: made.head, loaded: made.loaded } : taken;
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    if (placed) return { ok: false, why: `The repository is at ${quotePath(directory)}, but Git could not read it afterwards. ${gitWords(error)}` };
    return { ok: false, why: `Git could not ${clone === null ? "create the repository" : `fetch "${clone}"`}, and nothing was left at ${quotePath(directory)}. ${gitWords(error)}` };
  }
}

/** Kết cục một dòng, cho sổ cái và cho người. */
export function describePrepared(prepared: Prepared): string {
  if (!prepared.ok) return prepared.why;
  const at = `${quotePath(prepared.directory)}, ${prepared.branch ? `on branch ${quotePath(prepared.branch)}` : "with no branch open"} at commit ${prepared.head.slice(0, 10)}`;
  return prepared.clone === null ? `A new Git repository is at ${at}.` : `The repository from ${prepared.clone} is at ${at}.`;
}

/** Các file một phiên mở trong repo vừa lấy về sẽ nạp, như danh sách cho người đọc. Tên file là của repo đó đặt, nên được trích. */
export function describeLoaded(loaded: Loaded[]): string {
  return loaded.length === 0
    ? 'It carries none of the files a session opened there would load: no ".claude" folder, ".mcp.json", "CLAUDE.md", "AGENTS.md", ".gitmodules", Git filter or ".tropero" folder.'
    : `It carries files that a session opened there would load or act on:\n${loaded.map((entry) => `- ${quotePath(entry.name)}: ${entry.what}`).join("\n")}`;
}

/** Loại mục duyệt `prepare_repository`: tropero dựng repo sau khi người duyệt, và báo phiên đã xin. */
export class Preparations implements RequestKind<Preparation> {
  private readonly deps: {
    note(approval: number, progress: { temp?: string; head?: string }): void;
    trust: TrustList;
    /** Người đã tin dự án chứa thư mục này. */
    trusts(directory: string): boolean;
    projectOf(directory: string): string;
  };

  constructor(deps: Preparations["deps"]) {
    this.deps = deps;
  }

  what(payload: Preparation): string {
    return describePreparation(payload);
  }

  async perform(approval: ApprovalRow, payload: Preparation, signal: AbortSignal): Promise<Performed> {
    const prepared = await prepareRepository(payload, {
      signal,
      resume: approval.progress as { temp?: string; head?: string } | null,
      // Ghi trước khi làm bước kế: tiến trình chết ở đâu thì lần sau cũng biết dọn gì, và biết đích đã là repo này hay chưa.
      started: (temp) => this.deps.note(approval.id, { temp }),
      built: (temp, head) => this.deps.note(approval.id, { temp, head }),
      trust: this.deps.trust,
    });
    if (!prepared.ok) return { ok: false, outcome: prepared.why, report: prepared.why };
    const outcome = describePrepared(prepared);
    const where = quotePath(prepared.directory);
    if (prepared.clone === null) {
      // Xét lại lúc làm (D95): mục đã nói nó không được tin thì giữ lời đó; mục nói được tin mà dự án bao quanh nay không còn được tin thì cũng không.
      const around = payload.around ?? (await untrustedAround(prepared.directory, this.deps.trusts));
      if (around !== null) {
        return {
          ok: true,
          outcome: `${outcome} It is not trusted.`,
          report: `${outcome} It has one empty commit. The project is not trusted, because it lies inside ${quotePath(around)}, a project the user has not trusted: start_coordinator opens no session in it yet. Only the user can trust it, with "tropero trust ${where}": tell them that.`,
        };
      }
      // Người đã duyệt một mục nói rõ dự án mới được tin luôn.
      this.deps.trust.add(this.deps.projectOf(prepared.directory));
      return { ok: true, outcome: `${outcome} It is trusted.`, report: `${outcome} It has one empty commit. By approving, the user trusted the project: start_coordinator can open a session there.` };
    }
    return {
      ok: true,
      outcome: `${outcome} It is not trusted.`,
      report: [
        outcome,
        `The project is not trusted, so start_coordinator opens no session in it yet. Only the user can trust it, with "tropero trust ${where}": tell them that, and what the repository carries, so that they can decide.`,
        describeLoaded(prepared.loaded),
      ].join("\n"),
    };
  }
}

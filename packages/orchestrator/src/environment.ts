import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { isTroperoError } from "@tropero/core";
import { projectName, projectRoot as rootOf } from "@tropero/definitions";
import { repoFacts } from "@tropero/git";
import type { HostAdapter } from "@tropero/host";
import { formatTokens, label } from "./format.ts";
import { describeAge, plural, quoteAgentText, quotePath } from "./messages.ts";
import type { DayBudgetView, EnvironmentProject, EnvironmentView, InboxItem, ProjectWorkView, TreeView } from "./types.ts";

/** Trần số dòng của một bản đọc: phần còn lại được đếm, và `filter` tìm ra nó. */
const PROJECT_LIMIT = 30;
const WAITING_LIMIT = 20;
/** Số thư mục được hỏi Git cùng lúc. */
const LOCATE_AT_ONCE = 8;

type Located = Pick<EnvironmentProject, "key" | "root" | "kind">;

/** Dự án chứa một thư mục, theo cùng luật với khoá dự án của ghế (D57): mọi worktree của một repo là một dự án. */
async function locate(directory: string): Promise<Located> {
  const real = await realpath(directory).catch(() => null);
  if (real === null) return { key: path.resolve(directory), root: path.resolve(directory), kind: "missing" };
  const facts = await repoFacts(real);
  if (!facts) return { key: real, root: real, kind: "folder" };
  const key = await realpath(facts.commonDir).catch(() => facts.commonDir);
  // Repo thường: checkout chính nằm cạnh `.git`. Repo khác thường (submodule, bare): dùng checkout vừa hỏi.
  return { key, root: rootOf(key) === key ? facts.toplevel : rootOf(key), kind: "git" };
}

/**
 * Bản đọc môi trường (G10): mọi dự án mà host hoặc tropero biết, ghế nào đang mở ở đâu, việc nào còn đứng mà không có Manager,
 * điều gì đang chờ người, và hôm nay đã dùng bao nhiêu. Chỉ là quan sát: không dòng nào ở đây trao quyền gì (D98).
 */
export class Environment {
  private readonly deps: {
    host: HostAdapter;
    trees(): TreeView[];
    work(): ProjectWorkView[];
    /** Việc đang đứng của một dự án, mỗi việc một dòng (D89). */
    standing(project: string): string[];
    trusted(project: string): boolean;
    inbox(): InboxItem[];
    day(): DayBudgetView;
    /** Thư mục của hộp thư liên máy (D111): host coi nó là một dự án, nhưng không ai làm việc ở đó. `null`: không có. */
    mailbox(): string | null;
  };

  constructor(deps: Environment["deps"]) {
    this.deps = deps;
  }

  /** `filter`: chỉ các dự án có tên hoặc đường dẫn chứa chuỗi này, không phân biệt hoa thường. */
  async read(filter: string | null = null): Promise<EnvironmentView> {
    const unread: string[] = [];
    const projects = new Map<string, EnvironmentProject>();
    const at = (where: Located): EnvironmentProject => {
      const known = projects.get(where.key);
      if (known) return known;
      const project: EnvironmentProject = { ...where, name: projectName(where.key), trusted: this.deps.trusted(where.key), seats: [], standing: [] };
      projects.set(where.key, project);
      return project;
    };
    // Khoá từ sổ cái: thư mục Git chung của một repo có file `HEAD`, kể cả khi nó không tên là `.git` (bare, submodule).
    const fromKey = (key: string): Located => ({ key, root: rootOf(key), kind: !existsSync(rootOf(key)) ? "missing" : existsSync(path.join(key, "HEAD")) ? "git" : "folder" });

    // Host trước: thư mục nó biết cho đúng checkout để mở ghế, kể cả với repo có thư mục Git nằm chỗ khác.
    try {
      const real = (directory: string) => realpath(directory).catch(() => path.resolve(directory));
      const mailbox = this.deps.mailbox();
      const hidden = mailbox === null ? null : await real(mailbox);
      const known = await this.deps.host.listProjects();
      for (let start = 0; start < known.length; start += LOCATE_AT_ONCE) {
        const located = await Promise.all(known.slice(start, start + LOCATE_AT_ONCE).map(async (project) => (hidden !== null && (await real(project.root)) === hidden ? null : locate(project.root))));
        for (const where of located) if (where) at(where);
      }
    } catch (error) {
      if (!isTroperoError(error)) throw error;
      unread.push("The agent host did not answer, so a project is listed only if a session of tropero is open in it or work is standing in it.");
    }

    const work = this.deps.work();
    const given = new Map(work.flatMap((entry) => entry.work.map((piece) => [piece.lead, piece.title] as const)));
    for (const tree of this.deps.trees()) {
      if (tree.project === null) continue;
      at(fromKey(tree.project)).seats.push({
        handle: tree.root,
        role: tree.role,
        state: tree.nodes[0]?.state ?? "unknown",
        supervisor: tree.supervisor,
        agents: Math.max(0, tree.nodes.length - 1),
        work: given.get(tree.root) ?? null,
      });
    }
    for (const entry of work) {
      const project = at(fromKey(entry.project));
      if (!project.seats.some((seat) => seat.role === "manager")) project.standing = this.deps.standing(entry.project);
    }

    const wanted = filter?.trim().toLowerCase() || null;
    const rank = (project: EnvironmentProject) => (project.seats.length > 0 ? 0 : project.standing.length > 0 ? 1 : 2);
    const matching = [...projects.values()]
      .filter((project) => wanted === null || project.name.toLowerCase().includes(wanted) || project.root.toLowerCase().includes(wanted))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
    const waiting = this.deps.inbox().filter((item) => item.needsYou);
    return {
      filter: wanted,
      projects: matching.slice(0, PROJECT_LIMIT),
      moreProjects: Math.max(0, matching.length - PROJECT_LIMIT),
      waiting: waiting.slice(0, WAITING_LIMIT),
      moreWaiting: Math.max(0, waiting.length - WAITING_LIMIT),
      day: this.deps.day(),
      unread,
    };
  }
}

const KIND: Record<EnvironmentProject["kind"], string> = { git: "Git repository", folder: "folder, not a Git repository", missing: "the folder no longer exists" };
const ROLE = { lead: "Lead", manager: "Manager", chief: "Chief" } as const;

/** Bản đọc môi trường thành văn bản, cho `list_environment` và `tropero status --environment`: cùng một bảng cho Chief và cho người (D98). */
export function describeEnvironment(view: EnvironmentView, now: number): string {
  const { day } = view;
  const lines: string[] = [];
  const used = day.limit === null ? `${formatTokens(day.used)} tokens today; there is no daily limit` : `${formatTokens(day.used)} of the ${formatTokens(day.limit)} tokens allowed for today`;
  const door = day.state === "closed" ? ` The limit is reached: no new work is taken until midnight (in ${describeAge(day.reopensAt - now)}), unless the user allows more.` : day.state === "warned" ? " That is close to the limit." : "";
  lines.push(`Tokens: all sessions together have used ${used}.${door}`, "");

  const about = view.filter === null ? "" : ` whose name or path contains "${view.filter}"`;
  if (view.projects.length === 0) lines.push(`Projects${about}: none.`);
  else lines.push(`Projects${about}: ${view.projects.length}${view.moreProjects > 0 ? `, and ${view.moreProjects} more that are not shown: pass \`filter\` with part of a name or path to find one` : ""}.`);
  for (const project of view.projects) {
    lines.push(`${quotePath(project.name)}: ${quotePath(project.root)} (${KIND[project.kind]}; ${project.trusted ? "trusted" : "not trusted"})`);
    if (project.seats.length === 0) lines.push("  No session of tropero.");
    for (const seat of project.seats) {
      const who = `${ROLE[seat.role]}${seat.supervisor ? ` under ${seat.supervisor}` : ""}${seat.work ? `, working on "${quoteAgentText(label(seat.work))}"` : ""}`;
      lines.push(`  ${seat.handle} (${who}): ${seat.state}${seat.agents > 0 ? `, ${plural(seat.agents, "agent", "agents")} open` : ""}`);
    }
    if (project.standing.length > 0) lines.push("  Work that a Manager gave here and that no open Manager holds:", ...project.standing.map((line) => `  ${line}`));
  }

  lines.push("");
  // Mục nào, của ghế nào, chờ bao lâu (D105). Nguyên văn câu hỏi ở lại `tropero inbox`: người trả lời, không ghế nào trả lời thay.
  if (view.waiting.length === 0) lines.push("Waiting for the user: nothing.");
  else lines.push(`Waiting for the user: ${view.waiting.length + view.moreWaiting}${view.moreWaiting > 0 ? `; the ${view.waiting.length} that have waited longest` : ""}. "tropero inbox" shows each in full, with the command that settles it.`);
  for (const item of view.waiting) lines.push(`- ${quoteAgentText(item.what)} (for ${describeAge(item.waitingMs)})`);
  if (view.unread.length > 0) lines.push("", ...view.unread.map((line) => `Not read: ${line}`));
  return lines.join("\n");
}

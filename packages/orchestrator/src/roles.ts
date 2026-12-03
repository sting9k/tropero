import type { SessionRole } from "@tropero/ledger";

/**
 * Bảng tool × vai (D106): nguồn duy nhất cho câu "phiên này có tool nào". `toolsOf` dựng danh sách từ đây, `call` từ chối theo
 * đây, `callAsUser` đọc ở đây tool nào người gọi thay được, và `tool-table.md` là chính bảng này in ra.
 * Vai không có trong một dòng thì không bao giờ có tool đó.
 */

/** Điều kiện có tên của một ô. Mỗi cái là một dữ kiện về phiên lúc hỏi; ném lỗi khi xét thì coi là sai. */
export const CONDITIONS = {
  delegates: "its definition lets it start agents, and it is not at the deepest level",
  owns: "it has agents of its own",
  supervised: "a session supervises it",
  peers: "the peer channel is switched on",
  gives_work: "its directory is in a Git repository",
  carries_work: "a Manager gave it its work",
} as const;
export type Condition = keyof typeof CONDITIONS;

/** `always`, hoặc: có khi ít nhất một điều kiện trong danh sách đúng. */
export type Cell = "always" | readonly Condition[];

/** Đích của một tool phải là gì với người gọi. Lời gọi với đích khác bị từ chối ở chính tool đó. */
export type Scope = "own_agents" | "own_results" | "direct_staff" | "own_project" | "peers";

export interface ToolRow {
  name: string;
  roles: Partial<Record<SessionRole, Cell>>;
  /** Người gọi thay được cho phiên, từ dòng lệnh (D33). Sai: đó là lời của chính phiên, hoặc việc người có lệnh riêng để làm. */
  asUser: boolean;
  scope?: Scope;
}

const OWNER: Cell = ["delegates", "owns"];

/** Thứ tự dòng là thứ tự tool trong danh sách của mọi vai. */
export const TOOL_TABLE: readonly ToolRow[] = [
  { name: "report_result", roles: { agent: "always" }, asUser: false },
  { name: "await_owner", roles: { agent: "always" }, asUser: false },
  { name: "notify_owner", roles: { agent: "always" }, asUser: false },
  { name: "attach_handoff", roles: { agent: "always" }, asUser: false },
  { name: "delegate_agent", roles: { agent: ["delegates"], lead: "always" }, asUser: true },
  { name: "list_agents", roles: { agent: OWNER, lead: "always" }, asUser: true },
  { name: "reply_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "steer_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "interrupt_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "resume_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_results" },
  { name: "stop_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "inspect_agent", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "read_agent_transcript", roles: { agent: OWNER, lead: "always" }, asUser: true, scope: "own_agents" },
  { name: "list_staff", roles: { manager: "always", chief: "always" }, asUser: true },
  { name: "inspect_staff", roles: { manager: "always", chief: "always" }, asUser: true, scope: "direct_staff" },
  { name: "read_staff_transcript", roles: { manager: "always", chief: "always" }, asUser: true, scope: "direct_staff" },
  { name: "read_evidence", roles: { agent: "always", lead: "always", manager: "always", chief: "always" }, asUser: true },
  { name: "message_staff", roles: { manager: "always", chief: "always" }, asUser: false, scope: "direct_staff" },
  { name: "delegate_work", roles: { manager: ["gives_work"] }, asUser: true },
  { name: "integrate_branch", roles: { manager: ["gives_work"] }, asUser: true, scope: "own_project" },
  { name: "stop_lead", roles: { manager: ["gives_work"] }, asUser: true, scope: "own_project" },
  { name: "end_work", roles: { manager: ["gives_work"] }, asUser: true, scope: "own_project" },
  { name: "submit_work", roles: { lead: ["carries_work"] }, asUser: false },
  { name: "message_supervisor", roles: { lead: ["supervised"], manager: ["supervised"] }, asUser: false },
  { name: "ask_user", roles: { manager: "always", chief: "always" }, asUser: false },
  { name: "list_environment", roles: { chief: "always" }, asUser: true },
  { name: "start_coordinator", roles: { chief: "always" }, asUser: false },
  { name: "prepare_repository", roles: { chief: "always" }, asUser: false },
  { name: "stop_hierarchy", roles: { chief: "always" }, asUser: false, scope: "direct_staff" },
  { name: "list_peers", roles: { lead: ["peers"], manager: ["peers"] }, asUser: true },
  { name: "message_peer", roles: { lead: ["peers"], manager: ["peers"] }, asUser: false, scope: "peers" },
];

const ROWS = new Map(TOOL_TABLE.map((row) => [row.name, row]));

export const rowOf = (tool: string): ToolRow | null => ROWS.get(tool) ?? null;

/** Ô này có mở cho một phiên không. `holds` ném lỗi thì điều kiện đó sai: lỗi lúc xét quyền là cấm, không phải cho qua. */
function open(cell: Cell | undefined, holds: (condition: Condition) => boolean): boolean {
  if (cell === undefined) return false;
  if (cell === "always") return true;
  return cell.some((condition) => {
    try {
      return holds(condition);
    } catch {
      return false;
    }
  });
}

/** Tên các tool của một phiên, theo thứ tự của bảng. Mỗi điều kiện được hỏi nhiều nhất một lần. */
export function toolNames(role: SessionRole, holds: (condition: Condition) => boolean): string[] {
  const known = new Map<Condition, boolean>();
  const once = (condition: Condition): boolean => {
    if (!known.has(condition)) known.set(condition, holds(condition));
    return known.get(condition) as boolean;
  };
  return TOOL_TABLE.filter((row) => open(row.roles[role], once)).map((row) => row.name);
}

/** Bảng in ra cho người đọc và cho file mẫu của bộ kiểm: mỗi tool một dòng, mỗi vai một cột. */
export function renderToolTable(roles: readonly SessionRole[]): string {
  const cell = (found: Cell | undefined) => (found === undefined ? "never" : found === "always" ? "always" : `when ${found.join(" or ")}`);
  const lines = [
    `| Tool | ${roles.join(" | ")} | The user can call it for the session | Its target must be |`,
    `| --- | ${roles.map(() => "---").join(" | ")} | --- | --- |`,
    ...TOOL_TABLE.map((row) => `| \`${row.name}\` | ${roles.map((role) => cell(row.roles[role])).join(" | ")} | ${row.asUser ? "yes" : "no"} | ${row.scope ?? ""} |`),
    "",
    ...Object.entries(CONDITIONS).map(([name, meaning]) => `- \`${name}\`: ${meaning}.`),
  ];
  return `${lines.join("\n")}\n`;
}

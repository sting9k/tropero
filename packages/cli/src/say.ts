import { describeHalt, type CloseReport, type DayBudgetView, type HaltReport, type Orchestrator, type RemoteLinks, type RenewReport, type ResumeReport, type TreeBudget, type WorkEnd } from "@tropero/orchestrator";

/**
 * The sentences that answer what the user did. The daemon writes them into `said` (D123, D128), so the command line and the plugin
 * print the same words.
 */

/** `1234` → `1.2k`, `2_500_000` → `2.5M`. */
export function tokens(count: number): string {
  if (count < 1000) return String(count);
  return count < 1_000_000 ? `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k` : `${(count / 1_000_000).toFixed(1)}M`;
}


/** `5M` → 5 000 000, `500k` → 500 000, `1200000` → 1 200 000. */
export function parseTokens(text: string): number {
  const match = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(text.trim());
  const count = match ? Math.round(Number(match[1]) * (match[2] === "" ? 1 : match[2]?.toLowerCase() === "k" ? 1_000 : 1_000_000)) : Number.NaN;
  if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`"${text}" is not a number of tokens; write for example 5000000, 500k or 5M`);
  return count;
}


/** For example `45_000` → `45s`, `360_000` → `6m`, `7_200_000` → `2h`. */
export function age(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}


/**
 * For example:
 * `other machines (this one calls itself "oZE1vb"): devbox, 2 sessions, heard 12 seconds ago; B, 1 session, not heard for 3 hours, 1 message waiting for it`.
 */
export function remoteLines(remote: RemoteLinks): string[] {
  if (!remote.enabled) return [];
  const self = remote.name === null ? "" : ` (this one calls itself "${remote.name}")`;
  if (remote.machines.length === 0) return [`other machines${self}: none found yet. A tropero with peers.remote on, behind a Paseo host this machine's Paseo is connected with, shows here.`];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const machines = remote.machines.map((machine) =>
    [
      machine.name,
      count(machine.seats, "session", "sessions"),
      machine.heardMs === null ? "not heard from yet" : machine.quiet ? `not heard from for ${age(machine.heardMs)}` : `heard ${age(machine.heardMs)} ago`,
      ...(machine.waiting > 0 ? [`${count(machine.waiting, "message", "messages")} waiting for it`] : []),
    ].join(", "),
  );
  return [`other machines${self}: ${machines.join("; ")}`];
}

export function dayBudgetLines(now: DayBudgetView): string[] {
  if (now.limit === null) return [`All sessions together have used ${tokens(now.used)} tokens today (${now.day}). There is no daily limit (limits.environmentTokensPerDay is 0).`];
  const lines = [`All sessions together have used ${tokens(now.used)} of ${tokens(now.limit)} tokens allowed for today (${now.day})${now.added > 0 ? `, ${tokens(now.added)} of that limit added by you` : ""}.`];
  const running = now.exposure === null ? "Agents already at work have no token limit of their own." : now.exposure === 0 ? "No agent is at work." : `Agents already at work may still use up to ${tokens(now.exposure)} more.`;
  const midnight = `midnight (in ${age(Math.max(0, now.reopensAt - Date.now()))})`;
  if (now.state === "closed") lines.push(`No new work is taken until ${midnight}. ${running} Allow more for today with: tropero budget --environment --add <tokens>`);
  else if (now.state === "warned") lines.push(`That is close to the limit; at the limit no new work is taken until ${midnight}. ${running}`);
  return lines;
}


export function saidHalt(report: HaltReport, all: boolean): string {
  const note = 'Until "tropero resume --all", no trigger with --auto opens a session or writes to one: its events are held, and "tropero inbox" says so.';
  return all ? `${describeHalt(report, true)}\n${note}` : describeHalt(report, true);
}

export function saidResume({ resumed }: ResumeReport): string {
  if (resumed.length === 0) return "No session was halted any more. Triggers with --auto act on their events again.";
  return `Resumed ${resumed.join(", ")}. ${resumed.length === 1 ? "It reads" : "Each reads"} first that it was halted, then what was kept for it.`;
}

export const saidDayRaised = (now: DayBudgetView): string => ["Limit raised for today.", ...dayBudgetLines(now)].join("\n");

function workEnded(work: WorkEnd): string {
  const ended = `Its work "${work.title}" has ended.`;
  const outcome = work.outcome;
  switch (outcome.state) {
    case "removed":
      return outcome.keptRef
        ? `${ended} The worktree is removed. Branch ${work.branch} had commits that are not in ${work.target ?? "any other branch"}: they are kept under ${outcome.keptRef}, and the branch itself is deleted.`
        : `${ended} The worktree is removed and branch ${work.branch} is deleted: every commit of it is in ${work.target ?? "the target branch"}.`;
    case "approval":
      return `${ended} The worktree at ${work.path} holds ${outcome.losing.length === 1 ? "1 thing" : `${outcome.losing.length} things`} that exist nowhere else, so it was not removed. See what would be lost, and decide: tropero inbox`;
    case "kept":
      return `${ended} You chose to keep the worktree at ${work.path} and branch ${work.branch}.`;
    case "busy":
      return `${ended} tropero removes the worktree at ${work.path} as soon as the sessions of its agents have closed (${outcome.sessions.join(", ")}).`;
    case "failed":
      return `${ended} The worktree at ${work.path} could not be removed yet (${outcome.reason}); tropero tries again on its own.`;
  }
}

export function saidClose(report: CloseReport): string {
  const lines = [
    report.stopError === null
      ? `${report.handle} is closed, and its session ${report.hostSessionId} is stopped.`
      : `${report.handle} is closed, but the agent host did not stop its session ${report.hostSessionId} (${report.stopError}). Stop it in the Paseo app: tropero no longer follows it.`,
  ];
  if (report.work) lines.push(workEnded(report.work));
  if (report.standing.length > 0) {
    lines.push("Work given in this project is not finished, and stays with the project:", ...report.standing.map((line) => `  ${line}`));
    lines.push(`Reports about it wait for the next Manager of the project: open one with "tropero manager". To end one piece of work yourself: tropero close <lead>.`);
  }
  if (report.staff.length > 0) {
    lines.push(report.staffNow ? `${report.staff.join(", ")} now ${report.staff.length === 1 ? "answers" : "answer"} to ${report.staffNow}.` : `No session supervises ${report.staff.join(", ")} now.`);
  }
  if (report.undelivered.length > 0) {
    lines.push(`${report.undelivered.length === 1 ? "1 result" : `${report.undelivered.length} results`} had not reached it:`);
    lines.push(...report.undelivered.map((result) => `  ${result.ref}: ${result.agent} "${result.title}", ${result.status}`), "Read one in full with: tropero audit <ref>");
  }
  if (report.mail.length > 0) {
    lines.push(`${report.mail.length === 1 ? "1 message" : `${report.mail.length} messages`} from other sessions had not reached it:`);
    lines.push(...report.mail.map((mail) => `  ${mail.from}, ${age(mail.sentMs)} ago: ${mail.body.replaceAll(/\s+/g, " ")}`));
    if (report.mailTold.length > 0) lines.push(`tropero is telling ${report.mailTold.join(", ")} to treat ${report.mail.length === 1 ? "it" : "them"} as unread.`);
  }
  if (report.events.length > 0) {
    const one = report.events.length === 1;
    lines.push(`${one ? "1 event" : `${report.events.length} events`} from triggers had been sent to this session, and there is no sign that it read ${one ? "it" : "them"}:`);
    lines.push(...report.events.map((event) => `  ${event.trigger}: ${event.type} by ${event.author}${event.title === null ? "" : `, "${event.title.replaceAll(/\s+/g, " ")}"`} (${event.url})`));
    lines.push(`tropero sends ${one ? "it" : "them"} to no other session by itself, and "tropero inbox" lists ${one ? "it" : "them"} as held. To have ${one ? "it" : "them"} acted on, deliver ${one ? "it" : "them"} again from the webhook's list of deliveries in the repository's settings.`);
  }
  return lines.join("\n");
}

export function saidRenew(report: RenewReport): string {
  const working = report.agents === 0 ? "no agent is working for it" : `${report.agents} agent${report.agents === 1 ? " is" : "s are"} still working for it`;
  return [
    // The mode is the Lead's choice; a supervising seat has no mode to print.
    `${report.handle} continues in a fresh session on ${report.provider}${report.role === "lead" ? ` (${report.mode})` : ""}; this is its session ${report.generation}.`,
    report.role === "lead" ? `It starts from tropero's records: your messages, its agents (${working}), the latest results and its recent messages with other sessions.` : "It starts from tropero's records: your messages and its recent messages with other sessions.",
    report.note ? "The earlier session wrote a handoff note, passed on as its own account." : `There is no handoff note from the earlier session: ${report.noteMissing}.`,
    `Paseo agent: ${report.hostSessionId} (replaces ${report.replaced}, which is stopped)`,
    `Talk to it in the Paseo app, or run: paseo attach ${report.hostSessionId}`,
  ].join("\n");
}

/** A line of an answer, and whether it tells of something that did not work: the command line prints those to the error stream and exits with 1. */
export interface SaidLine {
  err: boolean;
  text: string;
}

export const said = (lines: SaidLine[]): string => lines.map((line) => line.text).join("\n");

export type Stopped = Awaited<ReturnType<Orchestrator["stopAsUser"]>>;

export function stopLines(stopped: Stopped, session: string): SaidLine[] {
  const lines: SaidLine[] = [];
  let left = 0;
  for (const { agent, report } of stopped) {
    for (const handle of report.stopped) lines.push({ err: false, text: `stopped ${handle}${handle === agent ? (report.ref ? ` (what it had done is kept as ${report.ref})` : "") : ` (started under ${agent})`}` });
    for (const failure of report.failed) lines.push({ err: true, text: `could not stop ${failure.handle}: ${failure.reason}` });
    for (const handle of report.kept) lines.push({ err: true, text: `left ${handle} running: an agent below it could not be stopped` });
    left += report.failed.length + report.kept.length;
  }
  const owners = [...new Set(stopped.flatMap((entry) => (entry.owner && entry.report.stopped.length > 0 ? [entry.owner] : [])))];
  if (owners.length > 0) lines.push({ err: false, text: `${owners.join(", ")} ${owners.length === 1 ? "is" : "are"} told what you stopped.` });
  if (left > 0) lines.push({ err: true, text: `Some agents are still running. Run "tropero stop ${session}" again in a moment.` });
  return lines;
}

export function treeRaisedLines(root: string, now: TreeBudget): SaidLine[] {
  const head = { err: false, text: `Limit raised. ${root} and its agents have used ${tokens(now.used)} of ${tokens(now.limit ?? 0)} tokens.` };
  if (now.state === "stopped") return [head, { err: true, text: `That is still at the limit, so ${root} cannot start agents yet. Add more with: tropero budget ${root} --add <tokens>` }];
  const able = { err: false, text: `${root} can start and continue agents. An agent that was stopped at the limit stays stopped until ${root} continues it.` };
  return now.state === "warned" ? [head, able, { err: false, text: "The tree is still close to the new limit." }] : [head, able];
}

export interface SeatOpened {
  handle: string;
  role: "lead" | "manager" | "chief";
  hostSessionId: string;
  provider: string;
  cwd: string;
  mode: string;
  staff: string[];
  mute: string[];
}

export function saidSeat(created: SeatOpened): string {
  const limits = created.role !== "lead" ? " (it supervises: it reads, and cannot change files or run commands)" : created.mode === "orchestrate" ? " (orchestrate: it reads and delegates, and cannot change files or run commands)" : "";
  const lines = [`${created.handle} is ready on ${created.provider} in ${created.cwd}${limits}`, `Paseo agent: ${created.hostSessionId}`, `Talk to it in the Paseo app, or run: paseo attach ${created.hostSessionId}`];
  if (created.role !== "lead") lines.push(created.staff.length > 0 ? `It supervises: ${created.staff.join(", ")}` : "It supervises no one yet.");
  // A session's tool list is frozen when it opens (D59, D66): a session opened before it had a supervisor has no tool to write up.
  if (created.mute.length > 0) {
    const one = created.mute.length === 1;
    lines.push(
      `${created.mute.join(", ")} ${one ? "was" : "were"} opened before ${one ? "it" : "they"} had a supervisor and cannot write to ${created.handle}: ${created.handle} can write to ${one ? "it" : "them"}, but ${one ? "it" : "they"} can answer only through you until ${one ? "it gets" : "each gets"} a fresh session. When that is worth it, run: ${created.mute.map((name) => `tropero renew ${name}`).join("; ")}`,
    );
  }
  return lines.join("\n");
}

const LOGIN_LABEL = { room: "its own", shared: "this machine's", missing: "none" } as const;

/** What "tropero room" prints. `command`: how to give the room a login of its own, which runs the agent's own login at the command line. */
export function roomsShown(rooms: Array<{ provider: string; login: keyof typeof LOGIN_LABEL; dir: string; notes: string[] }>) {
  return {
    rooms: rooms.map((room) => ({ provider: room.provider, login: LOGIN_LABEL[room.login], dir: room.dir, notes: room.notes, command: `tropero room login ${room.provider}` })),
    notes: [
      "Agents started by tropero use these directories instead of your own agent configuration.",
      "Anything you put in a room (instructions, settings, skills) applies to every tropero agent of that kind.",
      'The skills named "tropero-..." in a room are tropero\'s own playbooks: the daemon writes them again at every start.',
    ],
  };
}

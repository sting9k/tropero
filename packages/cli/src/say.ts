import { describeHalt, type DayBudgetView, type HaltReport, type RemoteLinks, type ResumeReport } from "@tropero/orchestrator";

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

import { TroperoError, isTroperoError, type SessionId } from "@tropero/core";
import type { HostAdapter, TranscriptEntry } from "@tropero/host";
import type { IntentRow, Ledger, RequestRow, SessionRow } from "@tropero/ledger";
import { SYSTEM_PREFIX, truncateMiddle, type IntentView } from "./messages.ts";
import type { OrchestratorLimits } from "./types.ts";

/** A message tropero sent carries the system prefix or a message or request mark. Every other `user` message is the user's. */
const TROPERO_MARK = /<tropero-(?:message|request) id="/;

/**
 * The index in `said` (just read from the transcript) of the first message not in `kept` (the stored copy). Finds the longest tail
 * of `kept` that appears unbroken in `said`; both may have lost their start (the copy has a cap, the transcript a read range).
 * Example: `kept = [c, d]`, `said = [a, b, c, d, e]` → `4`. No overlap means every message just read is new: `0`.
 */
function newFrom(kept: string[], said: string[]): number {
  for (let length = Math.min(kept.length, said.length); length > 0; length--) {
    const tail = kept.slice(-length);
    // A longer run can only match when it starts at the start of `said` or covers all of `kept`: otherwise a message of `kept` before
    // it does not line up.
    for (let end = length; end <= said.length; end++) {
      const start = end - length;
      if (length < kept.length && start > 0) break;
      if (tail.every((text, index) => text === said[start + index])) return end;
    }
  }
  return 0;
}

/**
 * One thing the user said, in the tree's record: a chat message to the root session (a plain string), or words that came another
 * way, with that way. `via`: typed at the command line, and what for, e.g. `{ text: "Use spaces.", via: "an answer to a question
 * from scout-1" }`. `to`: said to a supervising seat and carried with the work it assigned (D70), e.g. `{ text: "Fix the login
 * bug.", to: "manager-1" }`. tropero writes both labels; they hold no agent's words.
 */
export type Said = string | { text: string; via?: string; to?: string };
const saidText = (entry: Said) => (typeof entry === "string" ? entry : entry.text);
const withText = (entry: Said, text: string): Said => (typeof entry === "string" ? text : { ...entry, text });
export const saidHow = (entry: { via?: string | null; to?: string | null }): string =>
  `${entry.to ? `, said to ${entry.to}` : ""}${entry.via ? `, typed at the command line as ${entry.via}` : ""}`;
/**
 * `sealed`: the first messages, which belong to the root's earlier host sessions (D50); they can no longer be compared with the
 * transcript.
 */
export const parseIntent = (row: IntentRow) => JSON.parse(row.body) as { messages: Said[]; dropped: number; sealed?: number };

const passedBy = (messages: Said[]): string[] => [...new Set(messages.flatMap((entry) => (typeof entry === "string" || entry.to === undefined ? [] : [entry.to])))];

export function renderIntent(messages: Said[], from = 0): string {
  const only = messages[0];
  if (messages.length === 1 && typeof only === "string") return only;
  return messages
    .slice(from)
    .map((entry, index) => `[message ${from + index + 1} of ${messages.length}${typeof entry === "string" ? "" : saidHow(entry)}]\n${saidText(entry)}`)
    .join("\n\n");
}

/**
 * The user's words to a root session, copied verbatim into the ledger for the whole tree: agents get exactly what the user said,
 * not an upper tier's retelling.
 */
export class Intents {
  private readonly host: HostAdapter;
  private readonly ledger: Ledger;
  private readonly limits: OrchestratorLimits;
  private readonly transcriptLimit: number;

  constructor(deps: { host: HostAdapter; ledger: Ledger; limits: OrchestratorLimits; transcriptLimit: number }) {
    this.host = deps.host;
    this.ledger = deps.ledger;
    this.limits = deps.limits;
    this.transcriptLimit = deps.transcriptLimit;
  }

  /**
   * The user's words that a delegation by `caller` serves (D24). A root session copies them from its own transcript and appends to
   * the stored copy, so old messages survive a transcript longer than the read range. An agent passes on exactly the copy its task
   * carries and copies nothing itself.
   */
  async capture(caller: SessionRow, own: RequestRow | null, typed: Said | null = null, options: { always?: boolean; fresh?: boolean } = {}): Promise<IntentRow | null> {
    // `always`: the root's own handover needs the user's words even when copying for agents is off.
    // `fresh`: the caller must be sure of everything the user has said so far; an unreadable transcript throws instead of returning
    // the old copy.
    if (this.limits.intentMaxChars <= 0 && !options.always) return null;
    if (own) return own.intentId === null ? null : this.ledger.getIntent(own.intentId);
    let transcript: TranscriptEntry[] = [];
    try {
      transcript = await this.host.readTranscript(caller.hostSessionId, { limit: this.transcriptLimit });
    } catch (error) {
      // Without the host nothing new can be read; a change or resume can still queue, with the stored copy.
      if (options.fresh || !(isTroperoError(error) && error.category === "host_unavailable")) throw error;
      if (!typed) return this.ledger.latestIntent(caller.id);
    }
    // Read the stored copy after the wait above: no `await` from here to the write, so a write in between (words typed at the command
    // line) is not lost.
    const latest = this.ledger.latestIntent(caller.id);
    // Every `user` message not sent by tropero or another agent is the user's.
    const said = transcript
      .filter((entry) => entry.role === "user" && !entry.viaAgent && entry.text.trim() !== "" && !entry.text.startsWith(SYSTEM_PREFIX) && !TROPERO_MARK.test(entry.text))
      .map((entry) => entry.text.trim());
    const before: ReturnType<typeof parseIntent> = latest ? parseIntent(latest) : { messages: [], dropped: 0 };
    const sealed = before.sealed ?? 0;
    // Only chat messages of the current host session compare with the transcript: typed words are not in it, and sealed messages
    // belong to an earlier session's transcript.
    const chat = before.messages.slice(sealed).filter((entry) => typeof entry === "string");
    return this.store(caller.id, before, [...said.slice(newFrom(chat, said)), ...(typed ? [typed] : [])]);
  }

  /**
   * No `await`, so it can be called inside a transaction. Call `capture` first so words said in the session come before these.
   */
  append(rootId: SessionId, typed: Said): IntentRow {
    const latest = this.ledger.latestIntent(rootId);
    return this.store(rootId, latest ? parseIntent(latest) : { messages: [], dropped: 0 }, [typed]) as IntentRow;
  }

  private store(rootId: SessionId, before: ReturnType<typeof parseIntent>, added: Said[]): IntentRow | null {
    const sealed = before.sealed ?? 0;
    const all: Said[] = [...before.messages, ...added];
    if (all.length === 0) return null;
    let size = 0;
    let from = all.length;
    while (from > 0 && size + saidText(all[from - 1] as Said).length <= this.limits.intentStoreChars) size += saidText(all[--from] as Said).length;
    // The newest message is always kept, even when it alone is over the cap.
    const last = all.at(-1) as Said;
    const kept = from === all.length ? [withText(last, truncateMiddle(saidText(last), this.limits.intentStoreChars))] : all.slice(from);
    const cut = all.length - kept.length;
    const stillSealed = Math.min(kept.length, Math.max(0, sealed - cut));
    return this.ledger.recordIntent(rootId, JSON.stringify({ messages: kept, dropped: before.dropped + cut, ...(stillSealed > 0 ? { sealed: stillSealed } : {}) }));
  }

  heard(row: IntentRow | null): number {
    if (!row) return 0;
    const { messages, dropped } = parseIntent(row);
    return dropped + messages.length;
  }

  /**
   * Words the root received through another seat (D70, D100) do not count. `chatOnly`: only chat messages count; words typed at the
   * command line for something else (answering an agent, a reason for refusing a request) do not.
   */
  spokeAfter(latest: IntentRow | null, heard: number, chatOnly = false): boolean {
    if (!latest) return false;
    const { messages, dropped } = parseIntent(latest);
    return messages.some((entry, index) => dropped + index >= heard && (typeof entry === "string" || (!chatOnly && entry.to === undefined)));
  }

  /**
   * The first record of a Lead given work by a supervising seat (D70): the user's words to that seat, verbatim, each message naming
   * the seat that heard it. They are sealed at once: they are not in the Lead's transcript. Called in the transaction that records
   * the Lead's session.
   */
  seed(leadId: SessionId, from: IntentRow): IntentRow {
    const { messages, dropped } = this.passed(from);
    return this.ledger.recordIntent(leadId, JSON.stringify({ messages, dropped, sealed: messages.length }));
  }

  private passed(from: IntentRow): { messages: Said[]; dropped: number } {
    const { messages, dropped } = parseIntent(from);
    const heard = this.ledger.getSession(from.sessionId)?.handle ?? "its supervisor";
    return { messages: messages.map((entry): Said => (typeof entry === "string" ? { text: entry, to: heard } : { ...entry, to: entry.to ?? heard })), dropped };
  }

  /** Called in the renew transaction: recorded messages are no longer compared with the transcript. */
  seal(rootId: SessionId): void {
    const latest = this.ledger.latestIntent(rootId);
    if (!latest) return;
    const { messages, dropped } = parseIntent(latest);
    this.ledger.recordIntent(rootId, JSON.stringify({ messages, dropped, sealed: messages.length }));
  }

  whole(row: IntentRow): IntentView {
    const { messages, dropped } = parseIntent(row);
    return { ref: `intent:${row.id}`, to: this.ledger.getSession(row.sessionId)?.handle ?? "the lead", passedBy: passedBy(messages), text: renderIntent(messages), shortened: dropped > 0 };
  }

  async ofTree(handle: string): Promise<IntentView | null> {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "invalid_request", operation: "orchestrator.intentOf", message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    // A closed root's transcript may be gone: print the last stored copy.
    const intent = root.closedAt === null ? await this.capture(root, null) : this.limits.intentMaxChars > 0 ? this.ledger.latestIntent(root.id) : null;
    return intent ? this.view(intent) : null;
  }

  /**
   * Words said directly to a root after `since`, per its record `latest` (D88). Words it got through the seat that gave it the work
   * do not count: that seat heard them. `null`: none. `complete: false`: the record at that moment has expired, so every direct
   * message still in the ledger is returned.
   */
  directSince(latest: IntentRow, since: number): { ref: string; text: string; count: number; shortened: boolean; complete: boolean } | null {
    const now = parseIntent(latest);
    const base = this.ledger.intentAsOf(latest.sessionId, since);
    const complete = base === null || base.expiredAt === null;
    // `dropped` counts messages that fell off the start of the record.
    const heard = complete ? this.heard(base) : 0;
    const fresh = now.messages.filter((entry, index) => now.dropped + index >= heard && (typeof entry === "string" || entry.to === undefined));
    if (fresh.length === 0) return null;
    const text = renderIntent(fresh);
    const shortened = text.length > this.limits.intentMaxChars;
    return { ref: `intent:${latest.id}`, text: shortened ? truncateMiddle(text, this.limits.intentMaxChars) : text, count: fresh.length, shortened, complete };
  }

  view(row: IntentRow): IntentView {
    return this.shown(row, parseIntent(row));
  }

  /**
   * Like `view`, for the opening of a seat given work by this record's seat (D70). If every message was said directly to the
   * assigning seat, print as `view`: the opening names that seat once. If some came from a seat above (D100), each message names the
   * seat that heard it.
   */
  viewPassed(row: IntentRow): IntentView {
    const own = parseIntent(row);
    return passedBy(own.messages).length === 0 ? this.shown(row, own) : this.shown(row, this.passed(row));
  }

  private shown(row: IntentRow, { messages, dropped }: { messages: Said[]; dropped: number }): IntentView {
    let size = 0;
    let from = messages.length;
    while (from > 0 && size + saidText(messages[from - 1] as Said).length <= this.limits.intentMaxChars) size += saidText(messages[--from] as Said).length;
    const fits = from < messages.length;
    const last = messages.at(-1) ?? "";
    const text = fits ? renderIntent(messages, from) : renderIntent([...messages.slice(0, -1), withText(last, truncateMiddle(saidText(last), this.limits.intentMaxChars))], messages.length - 1);
    return { ref: `intent:${row.id}`, to: this.ledger.getSession(row.sessionId)?.handle ?? "the lead", passedBy: passedBy(messages), text, shortened: dropped > 0 || from > 0 || !fits };
  }
}

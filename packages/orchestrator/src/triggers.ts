import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isTroperoError, TroperoError, type Clock, type SessionId } from "@tropero/core";
import { projectRoot } from "@tropero/definitions";
import { dayOf, type Ledger, type SessionRow, type TriggerDeliveryRow } from "@tropero/ledger";
import { haltedAll } from "./halts.ts";
import type { Approvals } from "./approvals.ts";
import { formatTokens } from "./format.ts";
import type { Intents } from "./intent.ts";
import { describeAge, plural, quotePath, triggerBrief, triggerEventMessage, truncateMiddle } from "./messages.ts";
import type { Performed, Requests } from "./requests.ts";
import { readGithubDelivery, signatureMatches, TRUSTED_ASSOCIATIONS, type TriggerEvent } from "./trigger-events.ts";
import type { CloseReport, InboxItem, OrchestratorLimits, TriggerOverview, TriggerSource } from "./types.ts";

export const TRIGGER_KIND = "trigger";
export const TRIGGER_EVENT_KIND = "trigger_event";
/** The largest delivery body (D114). GitHub sends no body over 25 MB, and the events tropero reads are far smaller. */
export const TRIGGER_BODY_MAX = 1024 * 1024;

const HOUR = 60 * 60_000;
/** How long a delivery is remembered (D114); GitHub lets a user redeliver by hand within 3 days. */
const KEEP_MS = 30 * 24 * HOUR;
const TITLE_MAX = 300;
const ITEM_BODY_CHARS = 600;
const HELD_NAMED = 3;
const HANDOFF_EVENTS = 10;

export interface TriggerRequest {
  name: string;
  event: string | undefined;
  delivery: string | undefined;
  signature: string | undefined;
  body: Buffer | null;
}

/**
 * `refused` (4xx): failed a check on where it came from. `ignored` (2xx): signature right, but the source does not listen to this
 * event. `duplicate` (2xx): the delivery was received before. `taken`, `waiting`, `held`: recorded in the ledger.
 */
export interface TriggerReply {
  status: number;
  result: "taken" | "waiting" | "held" | "duplicate" | "ignored" | "refused";
  reason: string | null;
}

interface TriggerPayload {
  source: string;
  delivery: string;
  repo: string;
  type: string;
  author: string;
  root: string;
}

/** Changing the repo, project or instruction means events received before are no longer acted on. */
const ruleOf = (source: TriggerSource) => createHash("sha256").update(JSON.stringify([source.repo, source.project, source.say])).digest("hex").slice(0, 32);
/**
 * How the instruction is labelled in the receiving seat's record of the user's words, as a Lead reads it. The instruction was
 * typed once, maybe weeks ago: it gives way to words said directly to the seat, even though it comes later in the record.
 * `replaces`: this seat already heard an earlier version from the same source.
 */
const viaOf = (source: TriggerSource, replaces: boolean) =>
  `the standing instruction for events from the trigger "${source.name}"${replaces ? ", which replaces the standing instruction given for that trigger before" : ""}; where it and another message of the user disagree, the other message counts`;
const again = (count: number) =>
  `Once the cause is gone, deliver ${count === 1 ? "the event" : "the events"} again from the webhook's list of deliveries in the repository's settings, or let the next event come.`;
const shellWord = (value: string) => (/^[A-Za-z0-9_\/.@:+,-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
const digestOf = (body: Buffer) => createHash("sha256").update(body).digest("hex").slice(0, 32);

interface HeldContext {
  source: TriggerSource | null;
  root: string;
  hours: number;
}

/** Reasons are in the past tense: the item stays after the cap changes. */
const HELD: Record<string, { why(context: HeldContext): string; next(name: string, root: string): string[]; did?: string }> = {
  per_day: {
    why: ({ source }) => `the trigger had reached its limit of events for one day (--per-day${source ? `, ${source.perDay} now` : ""})`,
    next: (name) => [`tropero trigger add ${name} --replace --per-day <n>`, "tropero trigger list"],
  },
  tokens: {
    why: ({ source }) => `the sessions of its project had used the trigger's limit of tokens for one day, counted from its first event of that day (--tokens-per-day${source ? `, ${formatTokens(source.tokensPerDay)} now` : ""})`,
    next: (name) => [`tropero trigger add ${name} --replace --tokens-per-day <tokens>`, "tropero trigger list"],
  },
  day_budget: {
    why: () => "all sessions together had reached the daily token limit of this environment, so no new work was taken until midnight",
    next: () => ["tropero budget --environment --add <tokens>", "tropero budget --environment"],
  },
  seats: {
    why: () => "the project had no Manager open, and as many Leads, Managers and Chiefs were open as limits.maxOpenSeats allows, so none could be opened",
    next: () => ["tropero status", "tropero close <name>"],
  },
  untrusted: {
    why: ({ root }) => `you have not trusted the project at ${root}: a session that starts in a folder loads the settings and commands that folder carries`,
    next: (_name, root) => [`tropero trust ${shellWord(root)}`],
  },
  no_project: {
    why: ({ source }) => `there was no folder at ${source ? quotePath(source.project) : "the path the trigger names"}`,
    next: (name) => [`tropero trigger add ${name} --replace --project <dir>`, `tropero trigger remove ${name}`],
  },
  not_git: {
    why: ({ root }) => `the project had no Manager open, and none could give work there: ${root} is not a Git repository, or Git on this machine is missing or too old ("tropero status" says which)`,
    next: (name) => ["tropero status", `tropero trigger remove ${name}`],
  },
  cannot_open: {
    why: () => "the project had no Manager open, and tropero could not open one",
    next: () => ["tropero status", "tropero trigger list"],
  },
  changed: {
    why: () => "the trigger was removed or changed after the event arrived",
    next: () => ["tropero trigger list"],
  },
  host: {
    why: () => "the agent host could not be reached",
    next: () => ["tropero status"],
  },
  busy: {
    why: () => "a session of the project was being opened or closed at that moment",
    next: () => ["tropero status"],
  },
  late: {
    why: ({ hours }) => `it waited more than ${plural(hours, "hour", "hours")} for the agent host, and tropero does not act by itself on an event that old`,
    next: () => ["tropero status", "tropero trigger list"],
  },
  halted: {
    why: () => 'you halted every session with "tropero halt --all", and until "tropero resume --all" no trigger opens a session or writes to one by itself',
    next: () => ["tropero resume --all", "tropero status"],
  },
  closed: {
    why: () => "the Manager of the project was closed with no sign that it had read what tropero sent it",
    next: () => ["tropero trigger list"],
    did: "tropero sent nothing to another session in its place.",
  },
  failed: {
    why: () => "tropero failed while acting on it; the daemon's log has the error",
    next: () => ["tropero status"],
  },
};

const transient = (error: unknown) => isTroperoError(error) && (error.category === "host_unavailable" || error.category === "agent_busy");

/**
 * Outside triggers (D114, D115): a deterministic gate before anything else, then exactly one action: hand the user's standing
 * instruction and the event to the declared project's Manager. No model stands between a delivery and the decision to take or drop
 * it.
 */
export class Triggers {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    approvals: Approvals;
    requests: Requests;
    intents: Intents;
    /** Read fresh on every call: `tropero trigger add` takes effect without a restart. */
    sources(): TriggerSource[];
    /** Only used to check signatures: it never goes into the ledger, a log or a message. */
    secretOf(name: string): string | null;
    projectOf(cwd: string): string;
    trusted(project: string): boolean;
    gives(project: string): boolean;
    manager(project: string): SessionRow | null;
    dayClosed(): boolean;
    /** Otherwise no seat can open, and a try only uses up a seat name. */
    reachable(): boolean;
    seatsFull(): boolean;
    open(input: { provider: string; cwd: string; project: string; prompt(handle: string): string; onCommit(seat: SessionRow): void }): Promise<SessionRow>;
    callHuman(): void;
    touch(id: SessionId): void;
    onError(error: unknown): void;
  };
  private readonly running = new Map<number, Promise<void>>();
  /** One delivery at a time: two close events for a project without a Manager do not race to open one. */
  private lane: Promise<unknown> = Promise.resolve();
  private readonly seen = new Map<string, Map<string, number>>();
  private unknown = 0;
  private closing = false;

  constructor(deps: Triggers["deps"]) {
    this.deps = deps;
    deps.requests.register<TriggerPayload>(TRIGGER_KIND, {
      what: (payload) => `passing an event from GitHub (${quotePath(payload.type)} by ${quotePath(payload.author)} in ${quotePath(payload.repo)}) to the Manager of the project in ${payload.root}`,
      unasked: (payload) => ({ by: `The trigger "${payload.source}"`, onLapse: "the event is dropped" }),
      perform: (_approval, payload) => this.carryOut(payload),
    });
  }

  private get store() {
    return this.deps.ledger.triggers;
  }

  private get hours(): number {
    return this.deps.limits.approvalExpireHours;
  }

  private count(source: string | null, answer: string): void {
    if (source === null) return void this.unknown++;
    const tally = this.seen.get(source) ?? (this.seen.set(source, new Map()).get(source) as Map<string, number>);
    tally.set(answer, (tally.get(answer) ?? 0) + 1);
  }

  /** (D115) Listed in `--from`, or someone in the repo. */
  private allowed(source: TriggerSource, author: string, association: string | null): boolean {
    if (source.from.length > 0) return source.from.some((login) => login.toLowerCase() === author.toLowerCase());
    return association !== null && TRUSTED_ASSOCIATIONS.includes(association);
  }

  /** The receiver asks before reading a delivery's body. */
  has(name: string): boolean {
    return this.deps.sources().some((entry) => entry.name === name);
  }

  /**
   * Every check here is deterministic and never waits: when this returns, the delivery is either dropped or durably in the ledger.
   * The work runs afterwards, from the ledger.
   */
  receive(request: TriggerRequest): TriggerReply {
    const { clock, limits } = this.deps;
    const source = this.deps.sources().find((entry) => entry.name === request.name) ?? null;
    const reply = (status: number, result: TriggerReply["result"], reason: string | null = null): TriggerReply => {
      this.count(source?.name ?? null, reason === null ? result : `${result}:${reason}`);
      return { status, result, reason };
    };
    if (!source) return reply(404, "refused", "unknown_trigger");
    if (request.body === null) return reply(413, "refused", "too_large");
    const secret = this.deps.secretOf(source.name);
    if (secret === null) return reply(401, "refused", "no_secret");
    if (!signatureMatches(secret, request.body, request.signature)) return reply(401, "refused", request.signature === undefined ? "unsigned" : "bad_signature");
    let payload: unknown;
    try {
      payload = JSON.parse(request.body.toString("utf8"));
    } catch {
      return reply(400, "refused", "not_json");
    }
    const delivery = request.delivery?.trim() ?? "";
    if (request.event === undefined || delivery === "" || delivery.length > 200) return reply(400, "refused", "no_delivery_id");
    // From here the signature is right: the sender gets a 2xx, so it does not resend what this source will never listen to.
    if (request.event === "ping") return reply(200, "ignored", "ping");
    const read = readGithubDelivery(request.event, payload);
    if (!read) return reply(200, "ignored", "event");
    if (read.repo.toLowerCase() !== source.repo.toLowerCase()) return reply(200, "ignored", "repository");
    const type = read.action === null ? read.type : `${read.type}.${read.action}`;
    if (!source.on.includes(read.type) && !source.on.includes(type)) return reply(200, "ignored", "event");
    if (!this.allowed(source, read.author, read.association)) return reply(200, "ignored", "author");
    // With `--from`, the actor must be listed too: when someone else edits an allowed person's issue, the text is no longer that
    // person's.
    if (source.from.length > 0 && read.actor !== null && !this.allowed(source, read.actor, null)) return reply(200, "ignored", "author");

    const store = this.store;
    const subject = `${source.name}:${delivery}`;
    const known = store.find(source.name, delivery);
    if (known && !this.redoable(known, subject)) return reply(200, "duplicate");
    // The id header is not signed: the same signed bytes under another id are a copy, not a new event.
    const digest = digestOf(request.body);
    if (store.twin(source.name, digest, delivery)) return reply(200, "duplicate");
    const body = read.body.trim();
    const event: TriggerEvent = {
      type,
      author: read.author,
      association: read.association,
      // The title of the issue a comment is about is the issue opener's words: it goes along only when that person also passes the gate.
      title: (read.title ?? (read.about && this.allowed(source, read.about.author, read.about.association) ? read.about.title : null))?.slice(0, TITLE_MAX) ?? null,
      verdict: read.verdict,
      body: truncateMiddle(body, limits.mailMaxChars),
      cut: body.length > limits.mailMaxChars,
      url: read.url,
    };
    const day = dayOf(clock.now());
    const taken = { source: source.name, delivery, digest, day, event, rule: ruleOf(source) };
    // The user stopped everything: hold at the door with exactly that reason. A burst of events now must not count toward the daily
    // cap and then be held for the cap, with advice to raise a cap that is not the cause.
    if (source.auto && haltedAll(this.deps.ledger)) {
      store.accept({ ...taken, state: "held", reason: "halted" });
      this.deps.callHuman();
      return reply(200, "held", "halted");
    }
    // A delivery being looked at again whose old row still counts for today does not count itself twice.
    if (store.countOn(source.name, day) - (known?.state === "asked" && known.day === day ? 1 : 0) >= source.perDay) {
      store.accept({ ...taken, state: "held", reason: "per_day" });
      this.deps.callHuman();
      return reply(200, "held", "per_day");
    }
    if (source.auto) {
      this.run(store.accept({ ...taken, state: "taken" }));
      return reply(202, "taken");
    }
    const root = quotePath(projectRoot(this.deps.projectOf(source.project)));
    this.deps.approvals.put(
      {
        kind: TRIGGER_KIND,
        project: null,
        subject,
        askedBy: null,
        body: this.describe(source, event, root),
        confirm: null,
        payload: { source: source.name, delivery, repo: source.repo, type, author: read.author, root } satisfies TriggerPayload,
        expiresAt: clock.now() + limits.approvalExpireHours * HOUR,
      },
      () => void store.accept({ ...taken, state: "asked" }),
    );
    return reply(202, "waiting");
  }

  /**
   * A recorded delivery the sender just resent: it may be looked at again if it was never acted on and waits for nobody (held, or
   * its approval item lapsed). A person resending by hand wants it looked at again.
   */
  private redoable(known: TriggerDeliveryRow, subject: string): boolean {
    if (known.state === "held") return true;
    if (known.state !== "asked") return false;
    const asked = this.deps.ledger.work.latestApprovalFor(TRIGGER_KIND, subject);
    return asked === null || asked.state === "expired" || asked.state === "canceled";
  }

  /** Every outside string has gone through `quotePath`. */
  private line(row: TriggerDeliveryRow): string {
    const event = row.event as TriggerEvent;
    return `${quotePath(event.type)} by ${quotePath(event.author)}${event.title === null ? "" : `, "${quotePath(event.title)}"`} (${quotePath(event.url)})`;
  }

  /** Every outside string is on one line, with control characters shown as text. */
  private describe(source: TriggerSource, event: TriggerEvent, root: string): string {
    const head = event.body.replaceAll(/\s+/g, " ").trim();
    return [
      `${quotePath(event.type)} by ${quotePath(event.author)}${event.association ? ` (${quotePath(event.association)})` : ""} in the GitHub repository ${quotePath(source.repo)}:`,
      ...(event.title === null ? [] : [`  Title: ${quotePath(event.title)}`]),
      ...(head === "" ? [] : [`  ${quotePath(head.slice(0, ITEM_BODY_CHARS))}${head.length > ITEM_BODY_CHARS ? " …" : ""}`]),
      `  ${quotePath(event.url)}`,
      `If you approve, the event goes to the Manager of the project in ${root} (tropero opens one when none is open), with your standing instruction: "${quotePath(source.say)}"`,
    ].join("\n");
  }

  private hold(row: TriggerDeliveryRow, reason: string, source: TriggerSource | null, root: string, detail: string | null = null): Performed {
    if (this.store.settle(row.id, { state: "held", reason })) this.deps.callHuman();
    const why = `${HELD[reason]?.why({ source, root, hours: this.hours }) ?? reason}${detail ? ` (${detail})` : ""}`;
    return { ok: false, outcome: `Why: ${why}. Nothing was opened and nothing was sent. ${again(1)}`, report: why };
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.lane.then(work, work);
    this.lane = turn.catch(() => undefined);
    return turn;
  }

  /**
   * Acts on an event (D115) after checking again everything that may have changed since it arrived: the project's open Manager gets
   * it as a message; if there is none, a Manager is opened. Caps are checked before anything opens. `unasked`: nobody approved this
   * delivery, its source runs on its own, so it must also pass the checks for unattended work (D118, D119). Throws when the host is
   * briefly unreachable.
   */
  private async act(given: TriggerDeliveryRow, unasked: boolean): Promise<Performed> {
    const { ledger, clock } = this.deps;
    const store = this.store;
    // Read the row again: another run may have finished since the caller got it.
    const row = store.get(given.id);
    if (!row || row.state === "held") {
      const why = "this event is no longer waiting: it was delivered again, or held, or its record is gone";
      return { ok: false, outcome: `Why: ${why}.`, report: why };
    }
    if (row.state === "acted") {
      const report = `The event had been passed on already, to ${(row.seatId ? ledger.getSession(row.seatId)?.handle : null) ?? "the Manager of its project"}.`;
      return { ok: true, outcome: report, report };
    }
    const source = this.deps.sources().find((entry) => entry.name === row.source) ?? null;
    if (!source || ruleOf(source) !== row.rule || (unasked && !source.auto)) return this.hold(row, "changed", source, "");
    const cwd = await realpath(source.project).catch(() => null);
    if (cwd === null) return this.hold(row, "no_project", source, "");
    const project = this.deps.projectOf(cwd);
    const root = quotePath(projectRoot(project));
    if (!this.deps.trusted(project)) return this.hold(row, "untrusted", source, root);
    if (this.deps.dayClosed()) return this.hold(row, "day_budget", source, root);
    const today = dayOf(clock.now());
    if (unasked) {
      if (haltedAll(ledger)) return this.hold(row, "halted", source, root);
      // An event that waited too long for the host is no longer what the user wanted to run on its own: an old burst does not all run
      // when the host reconnects.
      if (clock.now() - row.receivedAt > this.hours * HOUR) return this.hold(row, "late", source, root);
      // The daily cap counts hand-overs by hand-over day: an event received yesterday and handed over today counts for today.
      if (store.actedOn(source.name, today) >= source.perDay) return this.hold(row, "per_day", source, root);
    }
    // The day's mark is taken at the first trigger of the day for this project; from then on every token the project uses counts
    // toward the source's cap.
    const used = ledger.tokensOfProject(project);
    const mark = store.mark(source.name);
    const marked = mark?.day === today && mark.dayProject === project;
    if (!marked) store.noteDay(source.name, today, project, used);
    if (source.tokensPerDay > 0 && used - (marked ? (mark as { tokensBase: number }).tokensBase : used) >= source.tokensPerDay) return this.hold(row, "tokens", source, root);

    const words = { name: source.name, repo: source.repo, say: source.say, event: row.event as TriggerEvent, carried: this.deps.limits.intentMaxChars > 0 };
    const heardBy = (seat: SessionRow) => {
      const heard = store.mark(source.name);
      if (heard?.seatId === seat.id && heard.rule === row.rule) return false;
      // The instruction is the user's words to the seat that gets the event: it goes into the record and travels with every task that
      // seat assigns later (D24, D70).
      this.deps.intents.append(seat.id, { text: source.say, via: viaOf(source, heard?.seatId === seat.id) });
      store.noteHeard(source.name, seat.id, row.rule);
      return true;
    };
    const twice = () => new TroperoError({ category: "internal_failure", operation: "triggers.act", message: "The event was acted on twice." });
    const manager = this.deps.manager(project);
    if (manager) {
      // Words the user said in the session come before the instruction in the record.
      await this.deps.intents.capture(manager, null, null, { always: true }).catch(() => null);
      const sent = ledger.transaction(() => {
        const seat = ledger.getSession(manager.id);
        if (!seat || seat.closedAt !== null) return null;
        if (!store.settle(row.id, { state: "acted", seatId: seat.id, opened: false, day: today })) throw twice();
        // `refId`: if the seat is closed before reading this message, the delivery goes back to the user's queue (`closed`).
        ledger.enqueueMessage({ recipientId: seat.id, kind: TRIGGER_EVENT_KIND, body: triggerEventMessage({ ...words, first: heardBy(seat) }), behavior: "queue", refId: String(row.id) });
        return seat;
      });
      // The seat was closed during the wait above: the delivery is intact, and the next sweep does it again with what is there then.
      if (!sent) throw new TroperoError({ category: "agent_busy", operation: "triggers.act", message: "The Manager of the project was closed while the event was on its way to it." });
      this.deps.touch(sent.id);
      const name = sent.handle ?? sent.id;
      const report = `Sent to ${name}, the Manager of the project in ${root}, with your standing instruction.${sent.haltedAt === null ? "" : ` ${name} is halted: it reads the event after "tropero resume ${name}".`}`;
      return { ok: true, outcome: report, report };
    }
    if (!this.deps.gives(project)) return this.hold(row, "not_git", source, root);
    if (this.deps.seatsFull()) return this.hold(row, "seats", source, root);
    if (!this.deps.reachable()) throw new TroperoError({ category: "host_unavailable", operation: "triggers.act", message: "The agent host is not connected, so no Manager can be opened." });
    let seat: SessionRow;
    try {
      seat = await this.deps.open({
        provider: source.provider,
        cwd,
        project,
        prompt: (handle) => triggerBrief({ ...words, handle, root: projectRoot(project) }),
        onCommit: (opened) => {
          // The user stopped every session while the host was creating this one (D119): the seat is not recorded, and the next sweep holds
          // the event with that reason.
          if (unasked && haltedAll(ledger)) throw new TroperoError({ category: "agent_busy", operation: "triggers.act", message: "The user halted every session while the Manager was being opened." });
          // The seat, the instruction in its record and the delivery's outcome are written in one transaction: no crash point opens two
          // seats.
          if (!store.settle(row.id, { state: "acted", seatId: opened.id, opened: true, day: today })) throw twice();
          heardBy(opened);
        },
      });
    } catch (error) {
      if (transient(error)) throw error;
      // The user opened the project's Manager themselves meanwhile: the event reaches it as a message.
      if (this.deps.manager(project)) return this.act(row, unasked);
      this.deps.onError(error);
      return this.hold(row, "cannot_open", source, root, error instanceof Error ? error.message : String(error));
    }
    const report = `Opened ${seat.handle ?? seat.id}, a Manager in ${root} on ${seat.provider}, with your standing instruction and the event.`;
    return { ok: true, outcome: report, report };
  }

  /** The user waiting at the command line needs an outcome: every error becomes a held delivery with a reason. */
  private async carryOut(payload: TriggerPayload): Promise<Performed> {
    const row = this.store.find(payload.source, payload.delivery);
    if (!row || row.state === "taken") {
      const why = "this event is no longer waiting: it was delivered again, or its record is gone";
      return { ok: false, outcome: `Why: ${why}.`, report: why };
    }
    try {
      return await this.inTurn(() => this.act(row, false));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (transient(error)) return this.hold(row, isTroperoError(error) && error.category === "agent_busy" ? "busy" : "host", null, payload.root, detail);
      this.deps.onError(error);
      return this.hold(row, "failed", null, payload.root);
    }
  }

  /** If the host is briefly unreachable the row stays, and the next sweep tries again. */
  private run(row: TriggerDeliveryRow): void {
    if (this.closing || this.running.has(row.id)) return;
    const task = this.inTurn(() => this.act(row, true))
      .then(() => {})
      .catch((error: unknown) => {
        if (this.closing || transient(error)) return;
        this.deps.onError(error);
        this.hold(row, "failed", null, "");
      })
      .finally(() => this.running.delete(row.id));
    this.running.set(row.id, task);
  }

  sweep(): void {
    for (const row of this.store.waiting()) this.run(row);
    this.store.prune(this.deps.clock.now() - KEEP_MS);
  }

  /**
   * Called in the transaction that closes the seat. Events sent to it with no sign of being read do not count as handed over: each
   * becomes a held delivery, the user sees it in the queue, and a resend by the sender is looked at again. `unread`: the seat did
   * nothing at all (see `openedSeat`), so the event that opened it was not read either.
   */
  seatClosed(seatId: SessionId, unread: boolean): CloseReport["events"] {
    return this.store.giveBack(seatId, TRIGGER_EVENT_KIND, "closed", unread).map((row) => {
      const event = row.event as TriggerEvent;
      return { trigger: row.source, type: event.type, author: event.author, title: event.title, url: event.url };
    });
  }

  openedSeat(seatId: SessionId): boolean {
    return this.store.opened(seatId);
  }

  /** The new session has nothing of the old one but the ledger. */
  handoff(seatId: SessionId): string[] {
    const now = this.deps.clock.now();
    return this.store.givenTo(seatId, now - this.hours * HOUR, HANDOFF_EVENTS).map((row) => `- from the trigger "${row.source}", ${describeAge(now - row.receivedAt)} ago: ${this.line(row)}`);
  }

  items(): InboxItem[] {
    const now = this.deps.clock.now();
    const sources = this.deps.sources();
    const roots = new Map<string, string>();
    const rootOf = (source: TriggerSource) => roots.get(source.project) ?? (roots.set(source.project, quotePath(projectRoot(this.deps.projectOf(source.project)))).get(source.project) as string);
    return this.store.held(now - this.hours * HOUR, HELD_NAMED).map((held) => {
      const source = sources.find((entry) => entry.name === held.source) ?? null;
      const root = source ? rootOf(source) : "its project";
      const known = HELD[held.reason];
      const one = held.count === 1;
      const named = held.latest.map((row) => `  ${this.line(row)}, delivery ${quotePath(row.delivery)}`);
      return {
        kind: "trigger" as const,
        key: `trigger:${held.source}:${held.reason}`,
        subject: held.reason,
        session: `trigger "${held.source}"`,
        tree: `trigger "${held.source}"`,
        owner: null,
        title: "",
        what: `${plural(held.count, "event", "events")} of the trigger "${held.source}" ${one ? "was" : "were"} not acted on`,
        text: [
          `${one ? "It arrived" : "The first arrived"} ${describeAge(now - held.first)} ago. Why: ${known?.why({ source, root, hours: this.hours }) ?? held.reason}.`,
          `${one ? "The event" : held.count > named.length ? `The latest ${named.length}` : "The events"}:`,
          ...named,
        ].join("\n"),
        done: `${known?.did ?? "Nothing was opened and nothing was sent to a session."} tropero does not act on ${one ? "this event" : "these events"} later by itself. ${again(held.count)} This note leaves ${plural(this.hours, "hour", "hours")} after the last such event.`,
        next: known?.next(held.source, root) ?? ["tropero trigger list"],
        since: held.first,
        waitingMs: now - held.first,
        needsYou: true,
        act: null,
      };
    });
  }

  overview(): TriggerOverview {
    const day = dayOf(this.deps.clock.now());
    const sources = this.deps.sources();
    for (const name of this.seen.keys()) if (!sources.some((source) => source.name === name)) this.seen.delete(name);
    return {
      unknown: this.unknown,
      stopped: haltedAll(this.deps.ledger),
      sources: sources.map((source) => {
        const project = this.deps.projectOf(source.project);
        const mark = this.store.mark(source.name);
        return {
          source,
          root: projectRoot(project),
          trusted: this.deps.trusted(project),
          manager: this.deps.manager(project)?.handle ?? null,
          today: this.store.tally(source.name, day),
          tokensToday: mark?.day === day && mark.dayProject === project ? Math.max(0, this.deps.ledger.tokensOfProject(project) - mark.tokensBase) : 0,
          answers: Object.fromEntries(this.seen.get(source.name) ?? []),
        };
      }),
    };
  }

  get busy(): boolean {
    return this.running.size > 0;
  }

  get counts(): Record<string, number> {
    return { triggersRunning: this.running.size, triggerSourcesSeen: this.seen.size };
  }

  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running.values()]);
  }

  stop(): void {
    this.closing = true;
  }
}

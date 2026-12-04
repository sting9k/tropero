import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { HostAdapter, HostDirectory, WorkspaceNotes } from "@tropero/host";
import type { Ledger, MailRow, RemoteAnswer, RemoteHostRow, RemoteOutRow, RemoteSeatRow, SessionRow } from "@tropero/ledger";
import { mailLostMessage, remoteMailRefusedMessage, remoteMailWaitingMessage } from "./messages.ts";
import type { OrchestratorLimits, RemoteLinks } from "./types.ts";

/** Also what `list_environment` uses to skip this workspace. */
export const MAILBOX_KEY = "tropero.mailbox";
export const MAILBOX_TITLE = "tropero · mail";
export const MAILBOX_DIR = "mailbox";
const CARD_PREFIX = "tropero.seats.";
const MAIL_PREFIX = "tropero.mail.";
const ACK_PREFIX = "tropero.ack.";

const PEER_ROLES: readonly string[] = ["lead", "manager"];
export const REMOTE_MAIL_KIND = "remote_mail";
/** (D108) The same kind whether the recipient is here or on another machine. */
export const MAIL_LOST_KIND = "mail_lost";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** The card's beat changes every minute; unchanged for longer than this, the other tropero counts as not running. */
export const REMOTE_QUIET_MS = 3 * MINUTE_MS;
const FORGET_MS = 7 * DAY_MS;
/** (D112) The receiver clears an answered record the sender never came back for. */
const KEEP_MS = 30 * DAY_MS;
/** A registered host with no mailbox yet: look again after this, instead of listing its workspaces every round. */
const LOOK_AGAIN_MS = MINUTE_MS;
const BATCH = 50;
const MAX_SEATS = 200;
/** Each card is a machine that registered this one. Extra cards are skipped, in key order. */
const MAX_PUSHED = 32;
const LABEL_MAX = 64;
const TIME_MAX = 8.64e15;

interface Card {
  v: 1;
  server: string;
  ledger: string;
  label: string;
  beat: number;
  seats: Array<{ id: string; handle: string; role: string; writes: boolean }>;
}

/** `id`: `<sending ledger>.<n>`. `after`: the record that must be received before this one. */
export interface Envelope {
  v: 1;
  id: string;
  kind: "peer" | "unread";
  from: { server: string; ledger: string; seat?: string; handle?: string; role?: string };
  to: { server: string; ledger: string; seat: string };
  body?: string;
  about?: string;
  hash: string;
  sent: number;
  after: string | null;
}

interface Receipt {
  v: 1;
  id: string;
  hash: string;
  by: string;
  state: RemoteAnswer;
  reason?: string;
}

const ID = /^([0-9a-f]{16})\.([1-9]\d{0,14})$/;
const parseId = (text: unknown): { ledger: string; n: number } | null => {
  const match = typeof text === "string" ? ID.exec(text) : null;
  return match ? { ledger: match[1] as string, n: Number(match[2]) } : null;
};
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
/**
 * The handle goes into agents' prompts here, and agents type it back: only letters, digits, `.`, `_`, `-`. Example: `lead-12`.
 */
const isHandle = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
/** Whatever the other machine sends, `Date` must not throw on it here. */
const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= TIME_MAX;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function readCard(value: unknown): Card | null {
  if (!isRecord(value) || value.v !== 1 || !isText(value.server, 200) || !isText(value.ledger, 64) || typeof value.label !== "string" || value.label.length > LABEL_MAX || !Number.isSafeInteger(value.beat) || !Array.isArray(value.seats)) return null;
  const seats: Card["seats"] = [];
  for (const seat of value.seats.slice(0, MAX_SEATS)) {
    if (!isRecord(seat) || !isText(seat.id, 200) || !isHandle(seat.handle) || !PEER_ROLES.includes(seat.role as string)) continue;
    seats.push({ id: seat.id, handle: seat.handle, role: seat.role as string, writes: seat.writes === true });
  }
  return { v: 1, server: value.server, ledger: value.ledger, label: value.label, beat: value.beat as number, seats };
}

function readEnvelope(value: unknown): Envelope | null {
  if (!isRecord(value) || value.v !== 1 || !isRecord(value.from) || !isRecord(value.to)) return null;
  const { from, to } = value;
  const id = parseId(value.id);
  if (!id || !isText(from.server, 200) || from.ledger !== id.ledger || !isText(to.server, 200) || !isText(to.ledger, 64) || !isText(to.seat, 200)) return null;
  if (!isText(value.hash, 64) || !isTime(value.sent) || !(value.after === null || parseId(value.after)?.ledger === id.ledger)) return null;
  const base = { v: 1 as const, id: value.id as string, hash: value.hash, sent: value.sent as number, after: value.after as string | null, to: { server: to.server, ledger: to.ledger, seat: to.seat } };
  if (value.kind === "peer") {
    if (!isText(from.seat, 200) || !isHandle(from.handle) || !isText(from.role, 32) || typeof value.body !== "string") return null;
    return { ...base, kind: "peer", from: { server: from.server, ledger: id.ledger, seat: from.seat, handle: from.handle, role: from.role }, body: value.body };
  }
  if (value.kind === "unread" && parseId(value.about)) return { ...base, kind: "unread", from: { server: from.server, ledger: id.ledger }, about: value.about as string };
  return null;
}

function readReceipt(value: unknown): Receipt | null {
  if (!isRecord(value) || value.v !== 1 || !parseId(value.id) || !isText(value.hash, 64) || !isText(value.by, 64) || (value.state !== "accepted" && value.state !== "refused")) return null;
  return { v: 1, id: value.id as string, hash: value.hash, by: value.by, state: value.state, ...(isText(value.reason, 64) ? { reason: value.reason } : {}) };
}

const digest = (parts: readonly string[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
/**
 * Covers every field of a record. A record whose hash does not match is half-written or was edited: the receiver does not take it,
 * and the sender puts the real one back. Not a signature (D113): whoever can edit a record can recompute the hash.
 */
export const sealOf = (envelope: Omit<Envelope, "hash">): string =>
  digest([
    envelope.kind,
    envelope.id,
    envelope.from.server,
    envelope.from.ledger,
    envelope.from.seat ?? "",
    envelope.from.handle ?? "",
    envelope.from.role ?? "",
    envelope.to.server,
    envelope.to.ledger,
    envelope.to.seat,
    envelope.kind === "peer" ? (envelope.body ?? "") : (envelope.about ?? ""),
    String(envelope.sent),
    envelope.after ?? "",
  ]);

const shortOf = (server: string): string => server.replace(/^srv_/, "").replaceAll(/[^A-Za-z0-9]/g, "").slice(0, 6) || "host";
/** A machine name as agents type it after `@`: only letters, digits, `.`, `_`, `-`. Example: `Dev Box #2` → `Dev-Box-2`. */
export const cleanLabel = (label: string, server: string): string =>
  label
    .replaceAll(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 32) || shortOf(server);

/** Two hosts with the same name both get a suffix taken from `serverId`. */
function labelsOf(ledger: Ledger): Map<string, string> {
  const hosts = ledger.remote.hosts();
  const count = Map.groupBy(hosts, (host) => host.label.toLowerCase());
  return new Map(hosts.map((host) => [host.server, (count.get(host.label.toLowerCase())?.length ?? 0) > 1 ? `${host.label}-${shortOf(host.server)}` : host.label]));
}

/** Example: `lead-1@devbox`. Reads the ledger, so it is right even with the cross-machine channel off. */
export function farName(ledger: Ledger, seat: RemoteSeatRow | number | null, labels: ReadonlyMap<string, string> = labelsOf(ledger)): string {
  const row = typeof seat === "number" ? ledger.remote.seat(seat) : seat;
  if (!row) return "a session on another machine";
  return `${row.handle}@${labels.get(row.server) ?? shortOf(row.server)}`;
}

export function mailParty(ledger: Ledger, mail: MailRow, end: "sender" | "recipient"): string {
  const local = end === "sender" ? mail.senderId : mail.recipientId;
  if (local !== null) return ledger.getSession(local)?.handle ?? local;
  return farName(ledger, end === "sender" ? mail.remoteSender : mail.remoteRecipient);
}

export interface RemoteDeps {
  host: HostAdapter;
  ledger: Ledger;
  clock: Clock;
  limits: OrchestratorLimits;
  peers: boolean;
  options: { enabled: boolean; directory: string; name: string | null; everyMs?: number };
  has(seat: SessionRow, tool: string): boolean;
  writeTool: string;
  touch(id: SessionId): void;
  onError(error: unknown): void;
}

type Unread = Map<string, { sender: SessionRow; to: string; mail: Array<{ sentMs: number; body: string; expiredAt: number | null }> }>;

interface Box {
  id: string;
  notes: Record<string, unknown>;
  server: string | null;
}

/**
 * Carries mail between this tropero and tropero on other machines (D111, D112). Paseo only holds it: each tropero has a mailbox, a
 * workspace with no agent, and every record is a key in that workspace's notes. The side with a route does all the carrying. Each
 * round reads its own mailbox and each registered host's, then brings every box to the state the ledger says, with at most one
 * patch. Every step can repeat: the ledger is written first and the mailbox after, and the next round finishes what the last one
 * left.
 */
export class Remote {
  private readonly deps: RemoteDeps;
  private readonly ledger: Ledger;
  private readonly host: HostAdapter;
  private readonly clock: Clock;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private next: Promise<void> | null = null;
  private mailbox: string | null = null;
  private name: string | null = null;
  private readonly looked = new Map<string, number>();
  private readonly met = new Map<string, string>();
  private swept = false;
  private readonly twins = new Set<string>();
  private passes = 0;
  private failures = 0;

  constructor(deps: RemoteDeps) {
    this.deps = deps;
    this.ledger = deps.ledger;
    this.host = deps.host;
    this.clock = deps.clock;
  }

  get enabled(): boolean {
    return this.deps.options.enabled && this.deps.peers;
  }

  get busy(): boolean {
    return this.running !== null || this.next !== null;
  }

  async settled(): Promise<void> {
    while (this.busy) await (this.next ?? this.running);
  }

  get counts(): Record<string, number> {
    return { remotePasses: this.passes, remoteFailures: this.failures, remoteLooked: this.looked.size, remoteMet: this.met.size };
  }

  start(): void {
    if (this.timer) return;
    if (!this.enabled) {
      // The channel was just turned off: this machine's card is withdrawn once, so other machines stop listing seats here. Waiting mail
      // stays.
      if (this.ledger.getConfig("remote.published") === "1") void this.round(() => this.withdraw());
      return;
    }
    // The regular beat skips while a round is running: a slow host does not pile rounds up.
    this.timer = setInterval(() => void (this.busy || this.scan()), this.deps.options.everyMs ?? 5_000);
    this.timer.unref();
    void this.scan();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * A round starts after this call. A round already running may have read the ledger before what the caller just wrote, so another
   * runs right after it. Failing to reach a host is normal: the next round tries again.
   */
  scan(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (!this.running) return this.round(() => this.pass());
    this.next ??= this.running.then(() => {
      this.next = null;
      return this.round(() => this.pass());
    });
    return this.next;
  }

  private round(run: () => Promise<void>): Promise<void> {
    this.running ??= run()
      .catch((error: unknown) => {
        this.failures++;
        if (!(isTroperoError(error) && error.category === "host_unavailable")) this.deps.onError(error);
      })
      .finally(() => (this.running = null));
    return this.running;
  }


  /** Not the OS host name: it travels with mail into agents' prompts on other machines. */
  private selfLabel(server: string): string {
    return cleanLabel(this.deps.options.name ?? "", server);
  }

  peersOf(caller: SessionRow): Array<{ seat: RemoteSeatRow; name: string; quietMs: number | null }> {
    if (!this.enabled) return [];
    const now = this.clock.now();
    const hosts = new Map(this.ledger.remote.hosts().map((host) => [host.server, host]));
    const labels = labelsOf(this.ledger);
    return this.ledger.remote.listedSeats(caller.role).flatMap((seat) => {
      const host = hosts.get(seat.server);
      if (!host || host.ledger !== seat.ledger || host.heardAt === null || now - host.heardAt > FORGET_MS) return [];
      const quiet = now - host.heardAt;
      return [{ seat, name: farName(this.ledger, seat, labels), quietMs: quiet > REMOTE_QUIET_MS ? quiet : null }];
    });
  }

  links(): RemoteLinks {
    if (!this.enabled) return { enabled: false, name: null, machines: [] };
    const now = this.clock.now();
    const tally = this.ledger.remote.tally();
    const names = labelsOf(this.ledger);
    const machines = this.ledger.remote
      .hosts()
      .filter((host) => host.ledger !== null)
      .map((host) => {
        const heardMs = host.heardAt === null ? null : now - host.heardAt;
        return {
          name: names.get(host.server) ?? host.label,
          reach: host.routed ? ("calls" as const) : ("called" as const),
          heardMs,
          quiet: heardMs === null || heardMs > REMOTE_QUIET_MS,
          seats: tally.get(host.server)?.seats ?? 0,
          waiting: tally.get(host.server)?.queued ?? 0,
        };
      })
      // A machine silent too long with nothing waiting for it is no longer listed, as in `list_peers`.
      .filter((machine) => machine.waiting > 0 || (machine.heardMs !== null && machine.heardMs <= FORGET_MS));
    return { enabled: true, name: this.name, machines };
  }


  private async pass(): Promise<void> {
    this.passes++;
    const directory = await this.host.directory();
    const me = { server: directory.self.serverId, ledger: this.ledger.identity() };
    const card = this.card(me);
    this.name = card.label;
    if (this.ledger.getConfig("remote.published") !== "1") this.ledger.setConfig("remote.published", "1");
    await this.carry(await this.own(), me, card, directory);
    for (const peer of directory.hosts) {
      if (!peer.online || peer.serverId === me.server) continue;
      try {
        const box = await this.theirs(peer.serverId);
        if (box) await this.carry(box, me, card, directory);
      } catch (error) {
        // A host that cannot be reached does not block the hosts after it.
        if (!(isTroperoError(error) && (error.category === "host_unavailable" || error.category === "target_not_found"))) throw error;
        this.failures++;
      }
    }
    this.remind();
  }

  private card(me: { server: string; ledger: string }): Card {
    const seats = this.deps.peers
      ? this.ledger
          .openSeats()
          .filter((seat) => PEER_ROLES.includes(seat.role))
          .slice(0, MAX_SEATS)
          .map((seat) => ({ id: seat.id as string, handle: seat.handle ?? seat.id, role: seat.role, writes: this.deps.has(seat, this.deps.writeTool) }))
      : [];
    return { v: 1, server: me.server, ledger: me.ledger, label: this.selfLabel(me.server), beat: Math.floor(this.clock.now() / MINUTE_MS), seats };
  }

  /** Opening by folder is repeatable: a workspace archived by hand is reopened, its notes intact. */
  private async own(): Promise<Box> {
    if (this.mailbox !== null) {
      const found = await this.host.readWorkspace(this.mailbox);
      if (found) return { ...found, server: null };
    }
    const { directory } = this.deps.options;
    mkdirSync(directory, { recursive: true });
    const opened = await this.host.openWorkspace(directory, MAILBOX_TITLE);
    this.mailbox = opened.id;
    return { ...opened, server: null };
  }

  /**
   * `null`: no tropero there has turned on the channel. A known mailbox is read directly by id. When none is known, or the known
   * one's card stands still (tropero there may have moved home to another folder), the host's workspaces are listed again, at most
   * once a minute, and the mailbox with the newest beat is chosen.
   */
  private async theirs(server: string): Promise<Box | null> {
    const marked = (found: WorkspaceNotes | null) => (found && readCard(found.notes[MAILBOX_KEY])?.server === server ? { ...found, server } : null);
    const beatOf = (box: Box) => (readCard(box.notes[MAILBOX_KEY]) as Card).beat;
    const host = this.ledger.remote.host(server);
    const known = host?.mailbox ?? null;
    const direct = known === null ? null : marked(await this.host.readWorkspace(known, server));
    const now = this.clock.now();
    const still = direct !== null && host !== null && host.beat === beatOf(direct) && host.heardAt !== null && now - host.heardAt > REMOTE_QUIET_MS;
    if (direct && !still) {
      this.looked.delete(server);
      return direct;
    }
    if (now - (this.looked.get(server) ?? -Infinity) < LOOK_AGAIN_MS) return direct;
    this.looked.set(server, now);
    const found = (await this.host.findWorkspaces(MAILBOX_KEY, server)).map(marked).filter((box) => box !== null);
    return found.sort((a, b) => beatOf(b) - beatOf(a) || a.id.localeCompare(b.id))[0] ?? direct;
  }

  private meet(card: Card, how: { routed: boolean; mailbox: string | null; label: string }): void {
    const seen = digest([JSON.stringify([card, how])]);
    if (this.met.get(card.server) === seen) return;
    this.met.set(card.server, seen);
    this.ledger.transaction(() => {
      this.ledger.remote.sawHost({ server: card.server, ledger: card.ledger, label: cleanLabel(how.label || card.label, card.server), routed: how.routed, mailbox: how.mailbox, beat: card.beat });
      this.ledger.remote.syncSeats(card.server, card.ledger, card.seats.map((seat) => ({ seat: seat.id, handle: seat.handle, role: seat.role, writes: seat.writes })));
    });
  }

  private async carry(box: Box, me: { server: string; ledger: string }, card: Card, directory: HostDirectory): Promise<void> {
    const patch: Record<string, unknown> = {};
    const { notes } = box;
    const mine = box.server === null;
    const registered = (server: string) => directory.hosts.some((host) => host.serverId === server);
    /** A registered host whose route is down counts as a host without a route. */
    const reachable = (server: string) => directory.hosts.some((host) => host.serverId === server && host.online);

    if (mine) {
      if (!isDeepStrictEqual(notes[MAILBOX_KEY], card)) patch[MAILBOX_KEY] = card;
      const pushed = new Set<string>();
      for (const key of Object.keys(notes).filter((key) => key.startsWith(CARD_PREFIX)).sort()) {
        if (pushed.size >= MAX_PUSHED) break;
        const theirs = readCard(notes[key]);
        // A host this machine can call is read directly in its own mailbox.
        if (!theirs || theirs.server !== key.slice(CARD_PREFIX.length) || theirs.server === me.server || reachable(theirs.server) || this.twin(theirs, me)) continue;
        pushed.add(theirs.server);
        // A pushed card older than the directory this machine read itself in the other machine's mailbox (its push path broke earlier):
        // the newer directory stays, and the other machine counts as silent rather than just heard.
        const known = this.ledger.remote.host(theirs.server);
        if (known && known.ledger === theirs.ledger && known.beat !== null && theirs.beat < known.beat) continue;
        // A registered host whose route is down keeps the name the user gave it, not the name it calls itself.
        this.meet(theirs, { routed: false, mailbox: null, label: directory.hosts.find((host) => host.serverId === theirs.server)?.label ?? "" });
      }
      // Its tropero withdrew the card, or the host is no longer registered: its seats are no longer listed. Rows and waiting mail stay.
      for (const host of this.ledger.remote.hosts()) {
        // Write only when something changes: the host was just unregistered, the card just withdrawn, or this is the process's first
        // round.
        const stale = host.routed || this.met.has(host.server) || !this.swept;
        if (pushed.has(host.server) || registered(host.server) || !stale) continue;
        this.met.delete(host.server);
        this.ledger.remote.syncSeats(host.server, host.ledger ?? "", []);
        // No mail points at any of its seats any more: forget the host too, so strange cards coming and going do not grow the ledger
        // forever.
        if (!this.ledger.remote.forgetHost(host.server) && host.routed) this.ledger.remote.sawHost({ ...host, routed: false, mailbox: null });
      }
      this.swept = true;
    } else {
      const theirs = readCard(notes[MAILBOX_KEY]) as Card;
      // Two tropero sharing one ledger would take each other's records as their own: nothing is carried between them.
      if (this.twin(theirs, me)) return;
      this.meet(theirs, { routed: true, mailbox: box.id, label: directory.hosts.find((host) => host.serverId === box.server)?.label ?? "" });
      if (!isDeepStrictEqual(notes[CARD_PREFIX + me.server], card)) patch[CARD_PREFIX + me.server] = card;
    }

    const receipts = new Map<string, Receipt>();
    const incoming: Envelope[] = [];
    const present = new Map<number, unknown>();
    // Receipts first, records after: key order in the notes means nothing.
    for (const [key, value] of Object.entries(notes)) {
      if (!key.startsWith(ACK_PREFIX)) continue;
      const receipt = readReceipt(value);
      if (receipt && receipt.id === key.slice(ACK_PREFIX.length)) receipts.set(receipt.id, receipt);
    }
    for (const [key, value] of Object.entries(notes)) {
      if (!key.startsWith(MAIL_PREFIX)) continue;
      const id = parseId(key.slice(MAIL_PREFIX.length));
      if (!id) continue;
      if (id.ledger === me.ledger) {
        present.set(id.n, value);
        continue;
      }
      const envelope = readEnvelope(value);
      // Hash does not match: half-written or edited. Do not take it or answer: the sender puts the real one back.
      if (envelope && envelope.hash !== sealOf(envelope)) continue;
      if (envelope && envelope.id === key.slice(MAIL_PREFIX.length) && envelope.to.server === me.server && (mine || envelope.from.server === box.server)) {
        incoming.push(envelope);
      } else if (mine && isRecord(value) && isText(value.hash, 64) && !(envelope && envelope.to.server !== me.server)) {
        // A record in this machine's mailbox it cannot read (another tropero version): answer so the sender does not wait forever.
        const receipt: Receipt = { v: 1, id: key.slice(MAIL_PREFIX.length), hash: value.hash, by: me.ledger, state: "refused", reason: "unsupported" };
        if (!isDeepStrictEqual(receipts.get(receipt.id), receipt)) patch[ACK_PREFIX + receipt.id] = receipt;
      } else if (mine && envelope && envelope.from.server === me.server && (receipts.has(envelope.id) || this.clock.now() - envelope.sent > KEEP_MS)) {
        // A record published by an earlier ledger of this very machine: the other side may still take it, but nobody here waits for the
        // answer.
        // Answered, or too old: clear it.
        patch[key] = null;
        patch[ACK_PREFIX + envelope.id] = null;
      }
    }

    // Mail to this machine: taken into the ledger in one transaction, then answered.
    const now = this.clock.now();
    incoming.sort((a, b) => a.from.ledger.localeCompare(b.from.ledger) || (parseId(a.id) as { n: number }).n - (parseId(b.id) as { n: number }).n);
    this.ledger.transaction(() => {
      const unread: Unread = new Map();
      let taken = 0;
      for (const envelope of incoming) {
        const id = parseId(envelope.id) as { ledger: string; n: number };
        const known = this.ledger.remote.received(id.ledger, id.n);
        // Sent to an earlier ledger of this machine, which already answered: that answer is its own and is not replaced.
        const before = receipts.get(envelope.id);
        if (!known && envelope.to.ledger !== me.ledger && before && before.by !== me.ledger && before.hash === envelope.hash) continue;
        // The cap counts newly taken mail, not mail that has to wait: a seat full of mail does not block another seat's.
        if (!known && taken >= BATCH) continue;
        const answer = known ? (known.hash === envelope.hash ? known : { state: "refused" as const, reason: "conflict" }) : envelope.to.ledger !== me.ledger ? this.answer(envelope, "refused", "gone") : this.take(envelope, unread);
        // Not taken yet: mail ahead of it has not arrived, or the receiving seat is full of waiting mail.
        if (!answer) continue;
        if (!known) taken++;
        const receipt: Receipt = { v: 1, id: envelope.id, hash: envelope.hash, by: me.ledger, state: answer.state, ...(answer.reason ? { reason: answer.reason } : {}) };
        const answered = isDeepStrictEqual(receipts.get(envelope.id), receipt);
        if (known && answered && now - known.at > KEEP_MS) {
          // The sender never came back for the answer: clear it. If it puts the record back, the dedup ledger returns the same answer.
          patch[MAIL_PREFIX + envelope.id] = null;
          patch[ACK_PREFIX + envelope.id] = null;
        } else if (!answered) {
          patch[ACK_PREFIX + envelope.id] = receipt;
          // The sender just put back a record that was cleared: the answer stays long enough for it to come back.
          if (known) this.ledger.remote.answeredAgain(id.ledger, id.n);
        }
      }
      for (const lost of unread.values()) {
        this.ledger.enqueueMessage({ recipientId: lost.sender.id, kind: MAIL_LOST_KIND, body: mailLostMessage({ to: lost.to, mail: lost.mail }), behavior: "queue", refId: null });
        this.deps.touch(lost.sender.id);
      }
    });

    // Mail this machine sent: with an answer, settle then delete; without one, the record must be in the right mailbox.
    const settledNow = new Set<number>();
    const mineOnWire = new Set([...present.keys(), ...[...receipts.keys()].flatMap((id) => ((parseId(id) as { ledger: string; n: number }).ledger === me.ledger ? [(parseId(id) as { n: number }).n] : []))]);
    for (const n of mineOnWire) {
      const id = `${me.ledger}.${n}`;
      const row = this.ledger.remote.out(n);
      const receipt = receipts.get(id);
      if (row?.state === "queued") {
        const real = this.envelope(row, me);
        // Another record with the same id is in the box (this ledger was rolled back, or someone edited it): the real record replaces it
        // below.
        const other = present.has(n) && !isDeepStrictEqual(present.get(n), real);
        if (other) {
          present.delete(n);
          if (this.boxOf(row, reachable) !== box.server) patch[MAIL_PREFIX + id] = null;
        }
        if (other || !receipt || receipt.by === me.ledger || receipt.hash !== (real?.hash ?? null)) {
          // An answer to that other record is dropped. An answer standing beside the real record is replaced by the receiver itself.
          if (receipt && !present.has(n)) patch[ACK_PREFIX + id] = null;
          continue;
        }
        this.settle(row, receipt);
        settledNow.add(n);
      }
      patch[MAIL_PREFIX + id] = null;
      patch[ACK_PREFIX + id] = null;
    }
    let placed = 0;
    for (const row of this.ledger.remote.queued()) {
      if (placed >= BATCH) break;
      if (present.has(row.id) || settledNow.has(row.id) || this.boxOf(row, reachable) !== box.server) continue;
      const envelope = this.envelope(row, me);
      if (!envelope) continue;
      patch[MAIL_PREFIX + envelope.id] = envelope;
      placed++;
    }

    if (Object.keys(patch).length > 0) await this.host.patchWorkspace(box.id, patch, box.server ?? undefined);
  }

  /**
   * The receiving host's mailbox if this machine can call it (`serverId`), otherwise this machine's own (`null`). `undefined`: not
   * known yet.
   */
  private boxOf(row: RemoteOutRow, reachable: (server: string) => boolean): string | null | undefined {
    const seat = this.ledger.remote.seat(row.toSeat);
    const host = seat ? this.ledger.remote.host(seat.server) : null;
    if (!seat || !host) return undefined;
    return host.routed && reachable(host.server) ? (host.mailbox === null ? undefined : host.server) : null;
  }

  /**
   * This card carries the same ledger as this machine (a `ledger.db` copied to another machine). Report once, then skip that host.
   */
  private twin(card: Card, me: { server: string; ledger: string }): boolean {
    if (card.ledger !== me.ledger) return false;
    if (!this.twins.has(card.server) && this.twins.size < MAX_PUSHED) {
      this.twins.add(card.server);
      this.deps.onError(new Error(`The tropero on the machine ${cleanLabel(card.label, card.server)} has the same ledger as this one, as if ledger.db was copied from one machine to the other. No message is carried between the two: start one of them with a new home.`));
    }
    return true;
  }

  /** Rebuilt from the ledger every time, so always identical. */
  private envelope(row: RemoteOutRow, me: { server: string; ledger: string }): Envelope | null {
    const seat = this.ledger.remote.seat(row.toSeat);
    const mail = this.ledger.getMail(row.mailId);
    if (!seat || !mail) return null;
    const base = { v: 1 as const, id: `${me.ledger}.${row.id}`, to: { server: seat.server, ledger: seat.ledger, seat: seat.seat }, sent: row.createdAt, after: row.afterId === null ? null : `${me.ledger}.${row.afterId}` };
    if (row.kind === "unread") {
      const origin = this.ledger.remote.originOf(mail.id);
      if (!origin) return null;
      const about = `${origin.origin}.${origin.originId}`;
      const record = { ...base, kind: "unread" as const, from: me, about };
      return { ...record, hash: sealOf(record) };
    }
    const sender = mail.senderId === null ? null : this.ledger.getSession(mail.senderId);
    if (!sender) return null;
    const record = { ...base, kind: "peer" as const, from: { ...me, seat: sender.id, handle: sender.handle ?? sender.id, role: sender.role }, body: mail.body };
    return { ...record, hash: sealOf(record) };
  }

  private answer(envelope: Envelope, state: RemoteAnswer, reason: string | null, mailId: number | null = null): { state: RemoteAnswer; reason: string | null } {
    const id = parseId(envelope.id) as { ledger: string; n: number };
    return this.ledger.remote.receive({ origin: id.ledger, originId: id.n, hash: envelope.hash, state, reason, mailId });
  }

  /**
   * `null`: cannot be taken now; the record stays in the mailbox. Called inside a transaction. Mail goes into the mail table like
   * all mail: from there this machine's outbox delivers it under all of this machine's rules (halts, fences, caps).
   */
  private take(envelope: Envelope, unread: Unread): { state: RemoteAnswer; reason: string | null } | null {
    if (envelope.after !== null) {
      const before = parseId(envelope.after) as { ledger: string; n: number };
      if (!this.ledger.remote.received(before.ledger, before.n)) return null;
    }
    if (envelope.kind === "unread") {
      // Mail this machine sent was read by nobody before the receiving seat closed (D108). The notice is written from this machine's own
      // mail row.
      const about = parseId(envelope.about) as { ledger: string; n: number };
      const row = about.ledger === this.ledger.identity() ? this.ledger.remote.out(about.n) : null;
      const mail = row?.kind === "peer" ? this.ledger.getMail(row.mailId) : null;
      const far = row ? this.ledger.remote.seat(row.toSeat) : null;
      if (!row || !mail || !far || far.ledger !== envelope.from.ledger || mail.senderId !== envelope.to.seat) return this.answer(envelope, "refused", "unknown");
      const sender = this.ledger.getSession(mail.senderId as SessionId);
      if (sender && sender.closedAt === null) {
        const key = `${sender.id}|${far.id}`;
        const entry = unread.get(key) ?? { sender, to: farName(this.ledger, far), mail: [] };
        entry.mail.push({ sentMs: this.clock.now() - mail.createdAt, body: mail.body, expiredAt: mail.expiredAt });
        unread.set(key, entry);
      }
      return this.answer(envelope, "accepted", null);
    }
    const seat = this.ledger.getSession(envelope.to.seat as SessionId);
    if (!seat || seat.role === "agent") return this.answer(envelope, "refused", "unknown_seat");
    if (seat.closedAt !== null) return this.answer(envelope, "refused", "closed");
    if (!this.deps.peers || !PEER_ROLES.includes(seat.role) || seat.role !== envelope.from.role) return this.answer(envelope, "refused", "not_a_peer");
    const body = envelope.body as string;
    if (body.trim() === "" || body.length > this.deps.limits.mailMaxChars) return this.answer(envelope, "refused", "too_long");
    const from = envelope.from as Required<Envelope["from"]>;
    // The waiting-mail cap counts per sending seat when that seat is in its machine's directory. Every sender outside the directory (a
    // seat just closed, or a name nobody published) shares one portion: made-up names cannot stretch the cap.
    const listed = ((known) => (known?.listed && known.server === from.server ? known : null))(this.ledger.remote.seatOf(from.ledger, from.seat));
    const waiting = this.ledger.unreceivedMail(seat.id).filter((mail) => (listed ? mail.remoteSender === listed.id : mail.remoteSender !== null && this.ledger.remote.seat(mail.remoteSender)?.listed !== true));
    if (waiting.length >= this.deps.limits.mailMaxWaiting) return null;
    const sender = listed ?? this.ledger.remote.metSeat({ server: from.server, ledger: from.ledger, seat: from.seat, handle: from.handle, role: from.role });
    const mail = this.ledger.insertMail({ remoteSender: sender.id, sentAt: envelope.sent, recipientId: seat.id, relation: "peer", body });
    this.deps.touch(seat.id);
    return this.answer(envelope, "accepted", null, mail.id);
  }

  private settle(row: RemoteOutRow, receipt: Receipt): void {
    this.ledger.transaction(() => {
      if (!this.ledger.remote.settle(row.id, receipt.state, receipt.reason ?? null) || receipt.state === "accepted" || row.kind !== "peer") return;
      const mail = this.ledger.getMail(row.mailId);
      const sender = mail?.senderId ? this.ledger.getSession(mail.senderId) : null;
      if (!mail || !sender || sender.closedAt !== null) return;
      const body = remoteMailRefusedMessage({ to: farName(this.ledger, row.toSeat), reason: receipt.reason ?? "", sentMs: this.clock.now() - mail.createdAt, body: mail.body });
      this.ledger.enqueueMessage({ recipientId: sender.id, kind: REMOTE_MAIL_KIND, body, behavior: "queue", refId: null });
      this.deps.touch(sender.id);
    });
  }

  /**
   * Mail with no answer after `remoteMailNoticeHours`: the sending seat is told once. The mail keeps waiting and is delivered on
   * reconnect.
   */
  private remind(): void {
    const now = this.clock.now();
    const overdue = this.ledger.remote.overdue(now - this.deps.limits.remoteMailNoticeHours * HOUR_MS);
    if (overdue.length === 0) return;
    this.ledger.transaction(() => {
      const bySender = Map.groupBy(overdue, (row) => `${this.ledger.getMail(row.mailId)?.senderId ?? ""}|${row.toSeat}`);
      for (const rows of bySender.values()) {
        for (const row of rows) this.ledger.remote.noticed(row.id);
        const first = rows[0] as RemoteOutRow;
        const mail = this.ledger.getMail(first.mailId);
        const sender = mail?.senderId ? this.ledger.getSession(mail.senderId) : null;
        const far = this.ledger.remote.seat(first.toSeat);
        if (!sender || sender.closedAt !== null || !far) continue;
        const heardAt = this.ledger.remote.host(far.server)?.heardAt ?? null;
        const heardMs = heardAt === null ? null : now - heardAt;
        const body = remoteMailWaitingMessage({ to: farName(this.ledger, far), count: rows.length, hours: this.deps.limits.remoteMailNoticeHours, heardMs, quiet: heardMs === null || heardMs > REMOTE_QUIET_MS });
        this.ledger.enqueueMessage({ recipientId: sender.id, kind: REMOTE_MAIL_KIND, body, behavior: "queue", refId: null });
        this.deps.touch(sender.id);
      }
    });
  }

  /**
   * Withdraws this machine's card from its own mailbox and from the mailboxes of the hosts it can call. Runs at the first start
   * after the channel is turned off; if it fails, the next start tries again. A host that cannot be reached keeps the old card: its
   * beat stands still, so that side sees this machine go silent and stops listing its seats.
   */
  private async withdraw(): Promise<void> {
    const directory = await this.host.directory();
    const me = { server: directory.self.serverId, ledger: this.ledger.identity() };
    const own = await this.host.openWorkspace(this.deps.options.directory, MAILBOX_TITLE);
    if (readCard(own.notes[MAILBOX_KEY])?.ledger === me.ledger) await this.host.patchWorkspace(own.id, { [MAILBOX_KEY]: { ...this.card(me), seats: [] } });
    for (const host of this.ledger.remote.hosts()) {
      if (!host.routed || host.mailbox === null || !directory.hosts.some((peer) => peer.serverId === host.server && peer.online)) continue;
      await this.host.patchWorkspace(host.mailbox, { [CARD_PREFIX + me.server]: null }, host.server);
    }
    this.ledger.setConfig("remote.published", "0");
  }
}

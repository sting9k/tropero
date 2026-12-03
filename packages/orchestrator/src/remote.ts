import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { HostAdapter, HostDirectory, WorkspaceNotes } from "@tropero/host";
import type { Ledger, MailRow, RemoteAnswer, RemoteHostRow, RemoteOutRow, RemoteSeatRow, SessionRow } from "@tropero/ledger";
import { mailLostMessage, remoteMailRefusedMessage, remoteMailWaitingMessage } from "./messages.ts";
import type { OrchestratorLimits, RemoteLinks } from "./types.ts";

/** Dấu của một hộp thư: thẻ của tropero giữ nó. Cũng là thứ `list_environment` dùng để bỏ qua workspace này. */
export const MAILBOX_KEY = "tropero.mailbox";
export const MAILBOX_TITLE = "tropero · mail";
/** Thư mục của hộp thư, dưới nhà của tropero. */
export const MAILBOX_DIR = "mailbox";
/** Thẻ mà một tropero có route đẩy sang hộp thư của bên kia, theo `serverId` của nó. */
const CARD_PREFIX = "tropero.seats.";
const MAIL_PREFIX = "tropero.mail.";
const ACK_PREFIX = "tropero.ack.";

/** Vai có peer (D61): Lead với Lead, Manager với Manager. */
const PEER_ROLES: readonly string[] = ["lead", "manager"];
export const REMOTE_MAIL_KIND = "remote_mail";
/** Tin báo cho một ghế rằng thư của nó đã không được ai đọc (D108): cùng một loại tin dù ghế nhận ở đây hay ở máy khác. */
export const MAIL_LOST_KIND = "mail_lost";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Thẻ đổi nhịp mỗi phút; quá chừng này mà nhịp không đổi thì tropero bên kia được coi là đang không chạy. */
export const REMOTE_QUIET_MS = 3 * MINUTE_MS;
/** Không nghe được một máy lâu chừng này thì ghế của nó thôi được kể trong `list_peers`. */
const FORGET_MS = 7 * DAY_MS;
/** Bên nhận tự dọn một bản ghi đã trả lời mà bên gửi không quay lại lấy (D112). */
const KEEP_MS = 30 * DAY_MS;
/** Host đã đăng ký mà chưa thấy hộp thư nào: tìm lại sau chừng này, không liệt kê workspace của nó mỗi vòng. */
const LOOK_AGAIN_MS = MINUTE_MS;
/** Mỗi vòng, mỗi hộp thư: nhiều nhất chừng này bản ghi được nhận, và chừng này được đặt. */
const BATCH = 50;
const MAX_SEATS = 200;
/** Số thẻ đẩy sang nhiều nhất được đọc mỗi vòng: mỗi thẻ là một máy đã đăng ký máy này. Thẻ thừa bị bỏ qua, theo thứ tự khoá. */
const MAX_PUSHED = 32;
const LABEL_MAX = 64;
/** Giờ lớn nhất `Date` biểu diễn được. */
const TIME_MAX = 8.64e15;

/** Thẻ của một tropero: nó là ai, còn chạy không (`beat` đổi mỗi phút), và ghế nào của nó nhận thư peer. */
interface Card {
  v: 1;
  server: string;
  ledger: string;
  label: string;
  beat: number;
  seats: Array<{ id: string; handle: string; role: string; writes: boolean }>;
}

/** Một bản ghi trên đường. `id`: `<sổ cái gửi>.<số>`. `after`: bản ghi phải được nhận trước nó. */
export interface Envelope {
  v: 1;
  id: string;
  kind: "peer" | "unread";
  from: { server: string; ledger: string; seat?: string; handle?: string; role?: string };
  to: { server: string; ledger: string; seat: string };
  /** `peer`: thân thư. */
  body?: string;
  /** `unread`: id của thư (do bên nhận bản ghi này gửi) mà không ai đọc. */
  about?: string;
  hash: string;
  /** Giờ gửi theo đồng hồ bên gửi. */
  sent: number;
  after: string | null;
}

interface Receipt {
  v: 1;
  id: string;
  hash: string;
  /** Sổ cái đã trả lời. */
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
/** Tên ghế đi vào prompt của agent ở máy này, và agent gõ lại nó: chỉ chữ, số, `.`, `_`, `-`. Ví dụ `lead-12`. */
const isHandle = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
/** Một mốc giờ in ra được: máy kia gửi gì cũng không làm `Date` ném lỗi ở đây. */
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
 * Mã băm của một bản ghi: phủ mọi trường của nó. Bản ghi mà mã băm không khớp nội dung là bản ghi dở hoặc đã bị sửa: bên nhận
 * không lấy nó, và bên gửi đặt lại bản thật. Không phải chữ ký (D113): ai sửa được bản ghi cũng tính lại được mã băm.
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

/** Tên ngắn của một host khi không ai đặt tên cho nó. Ví dụ `srv_oZE1vbvK1Oqu` → `oZE1vb`. */
const shortOf = (server: string): string => server.replace(/^srv_/, "").replaceAll(/[^A-Za-z0-9]/g, "").slice(0, 6) || "host";
/** Tên một máy như agent sẽ gõ lại sau dấu `@`: chỉ chữ, số, `.`, `_`, `-`. Ví dụ `Dev Box #2` → `Dev-Box-2`. */
export const cleanLabel = (label: string, server: string): string =>
  label
    .replaceAll(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 32) || shortOf(server);

/** Tên mỗi host đã biết, không trùng nhau: hai host cùng tên thì cả hai mang thêm đuôi lấy từ `serverId`. */
function labelsOf(ledger: Ledger): Map<string, string> {
  const hosts = ledger.remote.hosts();
  const count = Map.groupBy(hosts, (host) => host.label.toLowerCase());
  return new Map(hosts.map((host) => [host.server, (count.get(host.label.toLowerCase())?.length ?? 0) > 1 ? `${host.label}-${shortOf(host.server)}` : host.label]));
}

/** Tên một ghế ở máy khác như mọi ghế ở đây thấy nó. Ví dụ `lead-1@devbox`. Đọc sổ cái, nên đúng cả khi kênh liên máy đang tắt. */
export function farName(ledger: Ledger, seat: RemoteSeatRow | number | null, labels: ReadonlyMap<string, string> = labelsOf(ledger)): string {
  const row = typeof seat === "number" ? ledger.remote.seat(seat) : seat;
  if (!row) return "a session on another machine";
  return `${row.handle}@${labels.get(row.server) ?? shortOf(row.server)}`;
}

/** Tên của một đầu thư: ghế ở đây theo tên của nó, ghế ở máy khác theo `farName`. */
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
  /** Kênh peer cùng máy có bật không (D61): thư từ máy khác chỉ tới được ghế có peer. */
  peers: boolean;
  /** `enabled`: kênh liên máy có bật không (`peers.remote`). `directory`: thư mục của hộp thư. `name`: tên máy này tự xưng (`peers.name`). */
  options: { enabled: boolean; directory: string; name: string | null; everyMs?: number };
  /** Người giữ hiện tại của ghế đã thấy tool này trong danh sách nó lấy chưa. */
  has(seat: SessionRow, tool: string): boolean;
  /** Tên tool để viết cho peer. */
  writeTool: string;
  touch(id: SessionId): void;
  onError(error: unknown): void;
}

/** Thư của một ghế ở đây mà máy kia vừa báo là không ai đọc, gom theo ghế gửi và ghế nhận: mỗi cặp một tin. */
type Unread = Map<string, { sender: SessionRow; to: string; mail: Array<{ sentMs: number; body: string; expiredAt: number | null }> }>;

/** Một hộp thư trong một vòng quét. `server`: host giữ nó; `null`: hộp thư của máy này. */
interface Box {
  id: string;
  notes: Record<string, unknown>;
  server: string | null;
}

/**
 * Đường chở thư giữa tropero này và tropero ở máy khác (D111, D112). Paseo chỉ giữ hộ: mỗi tropero có một hộp thư, là một workspace
 * không agent, và mọi bản ghi là một khoá trong ghi chú của workspace đó. Bên có route làm mọi việc chở. Mỗi vòng quét đọc hộp
 * thư của mình và của từng host đã đăng ký, rồi đưa mỗi hộp về đúng trạng thái sổ cái nói, bằng nhiều nhất một phép vá.
 * Mọi bước đều lặp lại được: sổ cái được ghi trước, hộp thư sau, và vòng sau làm nốt thứ vòng trước bỏ dở.
 */
export class Remote {
  private readonly deps: RemoteDeps;
  private readonly ledger: Ledger;
  private readonly host: HostAdapter;
  private readonly clock: Clock;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  /** Vòng sẽ chạy ngay sau vòng đang chạy, chung cho mọi người gọi tới trong lúc đó. */
  private next: Promise<void> | null = null;
  private mailbox: string | null = null;
  /** Tên máy này đang tự xưng, biết từ vòng quét đầu tiên nối được host. */
  private name: string | null = null;
  /** Host đã đăng ký mà lần tìm gần nhất không thấy hộp thư, và lúc tìm. */
  private readonly looked = new Map<string, number>();
  /** Thẻ gần nhất đã ghi vào sổ cái của mỗi host: thẻ chưa đổi thì không ghi lại. Mỗi host một mục. */
  private readonly met = new Map<string, string>();
  /** Danh bạ mà tiến trình trước để lại đã được rà chưa. */
  private swept = false;
  /** Host mang cùng sổ cái với máy này đã được báo: mỗi host một lần mỗi tiến trình. */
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
      // Kênh vừa bị tắt: thẻ của máy này được rút một lần, để máy khác thôi kể ghế ở đây. Thư đang chờ ở lại nguyên.
      if (this.ledger.getConfig("remote.published") === "1") void this.round(() => this.withdraw());
      return;
    }
    // Nhịp đều bỏ qua khi còn vòng đang chạy: một host trả lời chậm không làm các vòng dồn lại.
    this.timer = setInterval(() => void (this.busy || this.scan()), this.deps.options.everyMs ?? 5_000);
    this.timer.unref();
    void this.scan();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Một vòng quét bắt đầu sau lời gọi này. Đang có vòng chạy thì nó có thể đã đọc sổ cái trước thứ người gọi vừa ghi, nên một
   * vòng nữa chạy ngay sau nó. Lỗi không nối được host là chuyện thường: vòng sau thử lại.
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

  // --- Thứ các ghế ở đây thấy ---

  /** Tên máy này tự xưng với máy khác. Không lấy tên máy của hệ điều hành: nó theo thư vào prompt của agent ở máy khác. */
  private selfLabel(server: string): string {
    return cleanLabel(this.deps.options.name ?? "", server);
  }

  /** Ghế cùng vai ở máy khác mà `caller` viết tới được: còn trong danh bạ của một tropero mới nghe được gần đây. */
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

  /** Đường sang các máy khác như sổ cái thấy lúc này, cho `tropero status`. */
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
      // Máy đã im quá lâu và không còn gì chờ nó thì thôi được kể, như trong `list_peers`.
      .filter((machine) => machine.waiting > 0 || (machine.heardMs !== null && machine.heardMs <= FORGET_MS));
    return { enabled: true, name: this.name, machines };
  }

  // --- Vòng quét ---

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
        // Một host không nối được không chặn các host sau nó.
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

  /** Hộp thư của máy này. Mở theo thư mục là phép lặp lại được: workspace bị archive bằng tay thì được mở lại, ghi chú còn nguyên. */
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
   * Hộp thư của tropero ở một host đã đăng ký. `null`: ở đó chưa có tropero nào bật kênh liên máy. Hộp thư đã biết được đọc thẳng
   * theo id. Khi chưa biết cái nào, hoặc thẻ của cái đã biết đứng yên (tropero ở đó có thể đã dời nhà sang thư mục khác), các
   * workspace của host đó được liệt kê lại, nhiều nhất một lần mỗi phút, và hộp thư có nhịp mới nhất được chọn.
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

  /** Ghi vào sổ cái thứ một thẻ nói: tropero đó còn chạy, và ghế nào của nó nhận thư. */
  private meet(card: Card, how: { routed: boolean; mailbox: string | null; label: string }): void {
    const seen = digest([JSON.stringify([card, how])]);
    if (this.met.get(card.server) === seen) return;
    this.met.set(card.server, seen);
    this.ledger.transaction(() => {
      this.ledger.remote.sawHost({ server: card.server, ledger: card.ledger, label: cleanLabel(how.label || card.label, card.server), routed: how.routed, mailbox: how.mailbox, beat: card.beat });
      this.ledger.remote.syncSeats(card.server, card.ledger, card.seats.map((seat) => ({ seat: seat.id, handle: seat.handle, role: seat.role, writes: seat.writes })));
    });
  }

  /** Đưa một hộp thư về trạng thái sổ cái nói: thẻ, thư tới máy này, và thư máy này gửi. */
  private async carry(box: Box, me: { server: string; ledger: string }, card: Card, directory: HostDirectory): Promise<void> {
    const patch: Record<string, unknown> = {};
    const { notes } = box;
    const mine = box.server === null;
    const registered = (server: string) => directory.hosts.some((host) => host.serverId === server);
    /** Máy này gọi sang được host đó ngay lúc này. Host đã đăng ký mà đường sang đang đứt thì được coi như host không có route. */
    const reachable = (server: string) => directory.hosts.some((host) => host.serverId === server && host.online);

    // Thẻ.
    if (mine) {
      if (!isDeepStrictEqual(notes[MAILBOX_KEY], card)) patch[MAILBOX_KEY] = card;
      const pushed = new Set<string>();
      for (const key of Object.keys(notes).filter((key) => key.startsWith(CARD_PREFIX)).sort()) {
        if (pushed.size >= MAX_PUSHED) break;
        const theirs = readCard(notes[key]);
        // Host mà máy này gọi sang được thì đọc thẳng ở hộp thư của nó.
        if (!theirs || theirs.server !== key.slice(CARD_PREFIX.length) || theirs.server === me.server || reachable(theirs.server) || this.twin(theirs, me)) continue;
        pushed.add(theirs.server);
        // Thẻ đẩy cũ hơn danh bạ máy này đã tự đọc ở hộp thư của máy kia (đường đẩy của nó đứt từ trước): danh bạ mới hơn ở lại,
        // và máy kia thành im lặng thay vì được ghi là vừa nghe.
        const known = this.ledger.remote.host(theirs.server);
        if (known && known.ledger === theirs.ledger && known.beat !== null && theirs.beat < known.beat) continue;
        // Host đã đăng ký mà đường sang đang đứt vẫn mang tên người đã đặt cho nó, không đổi sang tên nó tự xưng.
        this.meet(theirs, { routed: false, mailbox: null, label: directory.hosts.find((host) => host.serverId === theirs.server)?.label ?? "" });
      }
      // Tropero đã rút thẻ, hoặc host không còn được đăng ký: ghế của nó thôi được kể. Dòng và thư đang chờ ở lại.
      for (const host of this.ledger.remote.hosts()) {
        // Chỉ ghi khi có gì để đổi: host vừa thôi được đăng ký, thẻ vừa bị rút, hoặc đây là vòng đầu của tiến trình này.
        const stale = host.routed || this.met.has(host.server) || !this.swept;
        if (pushed.has(host.server) || registered(host.server) || !stale) continue;
        this.met.delete(host.server);
        this.ledger.remote.syncSeats(host.server, host.ledger ?? "", []);
        // Không còn ghế nào của nó được một thư trỏ tới: quên cả host, để thẻ lạ tới rồi đi không làm sổ cái lớn mãi.
        if (!this.ledger.remote.forgetHost(host.server) && host.routed) this.ledger.remote.sawHost({ ...host, routed: false, mailbox: null });
      }
      this.swept = true;
    } else {
      const theirs = readCard(notes[MAILBOX_KEY]) as Card;
      // Hai tropero mang cùng một sổ cái sẽ coi bản ghi của nhau là của mình: không gì được chở giữa chúng.
      if (this.twin(theirs, me)) return;
      this.meet(theirs, { routed: true, mailbox: box.id, label: directory.hosts.find((host) => host.serverId === box.server)?.label ?? "" });
      if (!isDeepStrictEqual(notes[CARD_PREFIX + me.server], card)) patch[CARD_PREFIX + me.server] = card;
    }

    const receipts = new Map<string, Receipt>();
    const incoming: Envelope[] = [];
    /** Bản ghi của sổ cái này đang có trong hộp, nguyên như nó nằm ở đó. */
    const present = new Map<number, unknown>();
    // Biên nhận trước, bản ghi sau: thứ tự khoá trong ghi chú không nói gì.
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
      // Mã băm không khớp nội dung: bản ghi dở hoặc đã bị sửa. Không lấy, không trả lời: bên gửi đặt lại bản thật.
      if (envelope && envelope.hash !== sealOf(envelope)) continue;
      if (envelope && envelope.id === key.slice(MAIL_PREFIX.length) && envelope.to.server === me.server && (mine || envelope.from.server === box.server)) {
        incoming.push(envelope);
      } else if (mine && isRecord(value) && isText(value.hash, 64) && !(envelope && envelope.to.server !== me.server)) {
        // Một bản ghi trong hộp thư của máy này mà máy này không đọc được (bản tropero khác): trả lời để bên gửi không chờ mãi.
        const receipt: Receipt = { v: 1, id: key.slice(MAIL_PREFIX.length), hash: value.hash, by: me.ledger, state: "refused", reason: "unsupported" };
        if (!isDeepStrictEqual(receipts.get(receipt.id), receipt)) patch[ACK_PREFIX + receipt.id] = receipt;
      } else if (mine && envelope && envelope.from.server === me.server && (receipts.has(envelope.id) || this.clock.now() - envelope.sent > KEEP_MS)) {
        // Bản ghi do một sổ cái cũ của chính máy này công bố: bên kia vẫn được lấy nó, nhưng không ai ở đây còn chờ câu trả lời.
        // Đã có câu trả lời, hoặc đã quá lâu, thì dọn.
        patch[key] = null;
        patch[ACK_PREFIX + envelope.id] = null;
      }
    }

    // Thư tới máy này: nhận vào sổ cái trong một giao dịch, rồi mới trả lời.
    const now = this.clock.now();
    incoming.sort((a, b) => a.from.ledger.localeCompare(b.from.ledger) || (parseId(a.id) as { n: number }).n - (parseId(b.id) as { n: number }).n);
    this.ledger.transaction(() => {
      const unread: Unread = new Map();
      let taken = 0;
      for (const envelope of incoming) {
        const id = parseId(envelope.id) as { ledger: string; n: number };
        const known = this.ledger.remote.received(id.ledger, id.n);
        // Gửi cho một sổ cái trước của máy này, và sổ cái đó đã trả lời: câu trả lời ấy là của nó, không bị thay.
        const before = receipts.get(envelope.id);
        if (!known && envelope.to.ledger !== me.ledger && before && before.by !== me.ledger && before.hash === envelope.hash) continue;
        // Trần tính trên thư mới nhận, không trên thư đang phải chờ: một ghế đầy thư không chặn thư của ghế khác.
        if (!known && taken >= BATCH) continue;
        const answer = known ? (known.hash === envelope.hash ? known : { state: "refused" as const, reason: "conflict" }) : envelope.to.ledger !== me.ledger ? this.answer(envelope, "refused", "gone") : this.take(envelope, unread);
        // Chưa nhận được: thư đứng trước nó chưa tới, hoặc ghế nhận đang đầy thư chờ.
        if (!answer) continue;
        if (!known) taken++;
        const receipt: Receipt = { v: 1, id: envelope.id, hash: envelope.hash, by: me.ledger, state: answer.state, ...(answer.reason ? { reason: answer.reason } : {}) };
        const answered = isDeepStrictEqual(receipts.get(envelope.id), receipt);
        if (known && answered && now - known.at > KEEP_MS) {
          // Bên gửi không quay lại lấy câu trả lời: dọn. Nó đặt lại thì sổ khử trùng trả đúng câu cũ.
          patch[MAIL_PREFIX + envelope.id] = null;
          patch[ACK_PREFIX + envelope.id] = null;
        } else if (!answered) {
          patch[ACK_PREFIX + envelope.id] = receipt;
          // Bên gửi vừa đặt lại một bản ghi đã dọn: câu trả lời nằm lại đủ lâu để nó quay lại lấy.
          if (known) this.ledger.remote.answeredAgain(id.ledger, id.n);
        }
      }
      for (const lost of unread.values()) {
        this.ledger.enqueueMessage({ recipientId: lost.sender.id, kind: MAIL_LOST_KIND, body: mailLostMessage({ to: lost.to, mail: lost.mail }), behavior: "queue", refId: null });
        this.deps.touch(lost.sender.id);
      }
    });

    // Thư máy này gửi: có câu trả lời thì chốt rồi xoá; chưa có thì bản ghi phải có mặt ở đúng hộp thư.
    const settledNow = new Set<number>();
    const mineOnWire = new Set([...present.keys(), ...[...receipts.keys()].flatMap((id) => ((parseId(id) as { ledger: string; n: number }).ledger === me.ledger ? [(parseId(id) as { n: number }).n] : []))]);
    for (const n of mineOnWire) {
      const id = `${me.ledger}.${n}`;
      const row = this.ledger.remote.out(n);
      const receipt = receipts.get(id);
      if (row?.state === "queued") {
        const real = this.envelope(row, me);
        // Trong hộp là một bản ghi khác mang cùng id (sổ cái này từng bị lùi lại, hoặc ai đó đã sửa nó): bản ghi thật thay nó bên dưới.
        const other = present.has(n) && !isDeepStrictEqual(present.get(n), real);
        if (other) {
          present.delete(n);
          if (this.boxOf(row, reachable) !== box.server) patch[MAIL_PREFIX + id] = null;
        }
        if (other || !receipt || receipt.by === me.ledger || receipt.hash !== (real?.hash ?? null)) {
          // Câu trả lời cho bản ghi khác đó thì bỏ. Câu trả lời đang đứng cạnh đúng bản ghi thật thì bên nhận tự thay.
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

  /** Hộp thư mà một bản ghi gửi đi phải nằm: của host nhận khi gọi sang được nó (`serverId`), không thì của máy này (`null`). `undefined`: chưa biết. */
  private boxOf(row: RemoteOutRow, reachable: (server: string) => boolean): string | null | undefined {
    const seat = this.ledger.remote.seat(row.toSeat);
    const host = seat ? this.ledger.remote.host(seat.server) : null;
    if (!seat || !host) return undefined;
    return host.routed && reachable(host.server) ? (host.mailbox === null ? undefined : host.server) : null;
  }

  /** Thẻ này mang cùng sổ cái với máy này (một `ledger.db` được chép sang máy khác). Báo một lần, rồi bỏ qua host đó. */
  private twin(card: Card, me: { server: string; ledger: string }): boolean {
    if (card.ledger !== me.ledger) return false;
    if (!this.twins.has(card.server) && this.twins.size < MAX_PUSHED) {
      this.twins.add(card.server);
      this.deps.onError(new Error(`The tropero on the machine ${cleanLabel(card.label, card.server)} has the same ledger as this one, as if ledger.db was copied from one machine to the other. No message is carried between the two: start one of them with a new home.`));
    }
    return true;
  }

  /** Bản ghi trên đường của một dòng gửi đi; dựng lại từ sổ cái mỗi lần, nên luôn như nhau. */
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
   * Nhận một bản ghi chưa từng thấy. `null`: chưa nhận được lúc này, bản ghi nằm lại trong hộp thư. Gọi trong một giao dịch.
   * Thư được nhận vào bảng thư như mọi thư: từ đó hộp thư đi của máy này giao nó, với mọi luật của máy này (dừng, hàng rào, trần).
   */
  private take(envelope: Envelope, unread: Unread): { state: RemoteAnswer; reason: string | null } | null {
    if (envelope.after !== null) {
      const before = parseId(envelope.after) as { ledger: string; n: number };
      if (!this.ledger.remote.received(before.ledger, before.n)) return null;
    }
    if (envelope.kind === "unread") {
      // Một thư máy này gửi đã không được ai đọc trước khi ghế nhận bị đóng (D108). Lời báo viết từ dòng thư của chính máy này.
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
    // Trần thư chờ tính theo ghế gửi khi ghế đó có trong danh bạ của máy nó. Mọi người gửi ngoài danh bạ (một ghế vừa đóng, hoặc
    // một tên không ai công bố) chia chung một phần: số tên bịa ra không nới được trần.
    const listed = ((known) => (known?.listed && known.server === from.server ? known : null))(this.ledger.remote.seatOf(from.ledger, from.seat));
    const waiting = this.ledger.unreceivedMail(seat.id).filter((mail) => (listed ? mail.remoteSender === listed.id : mail.remoteSender !== null && this.ledger.remote.seat(mail.remoteSender)?.listed !== true));
    if (waiting.length >= this.deps.limits.mailMaxWaiting) return null;
    const sender = listed ?? this.ledger.remote.metSeat({ server: from.server, ledger: from.ledger, seat: from.seat, handle: from.handle, role: from.role });
    const mail = this.ledger.insertMail({ remoteSender: sender.id, sentAt: envelope.sent, recipientId: seat.id, relation: "peer", body });
    this.deps.touch(seat.id);
    return this.answer(envelope, "accepted", null, mail.id);
  }

  /** Máy kia đã trả lời một bản ghi. Thư bị từ chối thì ghế gửi được báo vì sao. */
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

  /** Thư chưa có câu trả lời sau `remoteMailNoticeHours`: ghế gửi được báo một lần. Thư vẫn nằm chờ và được giao khi nối lại. */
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
   * Rút thẻ của máy này: khỏi hộp thư của nó, và khỏi hộp thư của các host nó đang gọi sang được. Chạy ở lần khởi động đầu tiên
   * sau khi kênh bị tắt; hỏng thì lần khởi động sau thử lại. Host đang không nối được giữ thẻ cũ: nhịp của thẻ đứng yên, nên bên
   * đó thấy máy này im lặng rồi thôi kể ghế của nó.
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

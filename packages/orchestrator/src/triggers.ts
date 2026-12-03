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

/** Loại mục chờ duyệt của một sự kiện, và loại tin mang một sự kiện tới một Manager. */
export const TRIGGER_KIND = "trigger";
export const TRIGGER_EVENT_KIND = "trigger_event";
/** Thân lớn nhất của một lần giao (D114); GitHub không gửi thân nào quá 25 MB, và sự kiện tropero đọc thì nhỏ hơn nhiều. */
export const TRIGGER_BODY_MAX = 1024 * 1024;

const HOUR = 60 * 60_000;
/** Một lần giao được nhớ chừng này (D114): GitHub cho gửi lại bằng tay trong 3 ngày. */
const KEEP_MS = 30 * 24 * HOUR;
const TITLE_MAX = 300;
/** Phần đầu của thân mà một mục chờ duyệt in ra cho người. */
const ITEM_BODY_CHARS = 600;
/** Số sự kiện bị giữ gần nhất mà một mục của hàng chờ gọi tên, và số sự kiện một bản bàn giao kể lại. */
const HELD_NAMED = 3;
const HANDOFF_EVENTS = 10;

/** Một lần giao tới cửa nhận, như máy chủ HTTP đọc được. `body` là `null` khi thân vượt `TRIGGER_BODY_MAX`. */
export interface TriggerRequest {
  name: string;
  /** Các header `X-GitHub-Event`, `X-GitHub-Delivery` và `X-Hub-Signature-256`. */
  event: string | undefined;
  delivery: string | undefined;
  signature: string | undefined;
  body: Buffer | null;
}

/**
 * Câu trả lời cho bên gửi. `refused` (4xx): không qua được phép kiểm nào về nguồn gốc. `ignored` (2xx): chữ ký đúng nhưng nguồn
 * không nghe sự kiện này. `duplicate` (2xx): lần giao đã được nhận trước đó. `taken`, `waiting`, `held`: đã ghi vào sổ cái.
 */
export interface TriggerReply {
  status: number;
  result: "taken" | "waiting" | "held" | "duplicate" | "ignored" | "refused";
  reason: string | null;
}

/** Thứ nằm trong mục chờ duyệt của một sự kiện: đủ để gọi tên nó mà không đọc lại lần giao. */
interface TriggerPayload {
  source: string;
  delivery: string;
  repo: string;
  type: string;
  author: string;
  root: string;
}

/** Dấu của phần khai báo mà một sự kiện được làm theo: đổi repo, dự án hay lời dặn thì sự kiện nhận trước đó không còn được làm. */
const ruleOf = (source: TriggerSource) => createHash("sha256").update(JSON.stringify([source.repo, source.project, source.say])).digest("hex").slice(0, 32);
/**
 * Nhãn của lời dặn trong bản ghi lời người của ghế nhận, như một Lead đọc nó. Lời dặn được gõ một lần, có thể từ nhiều tuần trước:
 * nó nhường lời người nói thẳng với ghế, dù đứng sau trong bản ghi. `replaces`: ghế này đã nghe một bản trước của chính nguồn này.
 */
const viaOf = (source: TriggerSource, replaces: boolean) =>
  `the standing instruction for events from the trigger "${source.name}"${replaces ? ", which replaces the standing instruction given for that trigger before" : ""}; where it and another message of the user disagree, the other message counts`;
const again = (count: number) =>
  `Once the cause is gone, deliver ${count === 1 ? "the event" : "the events"} again from the webhook's list of deliveries in the repository's settings, or let the next event come.`;
/** Một đường dẫn như một tham số của shell. Ví dụ `/work/my shop` → `'/work/my shop'`. */
const shellWord = (value: string) => (/^[A-Za-z0-9_\/.@:+,-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
const digestOf = (body: Buffer) => createHash("sha256").update(body).digest("hex").slice(0, 32);

interface HeldContext {
  source: TriggerSource | null;
  /** Gốc dự án của nguồn, đã qua `quotePath`. */
  root: string;
  /** Số giờ một sự kiện được chờ host (`limits.approvalExpireHours`). */
  hours: number;
}

/** Vì sao một sự kiện bị giữ, và lệnh gỡ được nguyên nhân. `name`: tên nguồn. Lý do viết ở thì quá khứ: mục còn đó sau khi trần đã đổi. */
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
 * Trigger từ ngoài (D114, D115): một cổng tất định trước mọi thứ, rồi đúng một việc được làm, là đưa lời dặn thường trực của
 * người và sự kiện cho Manager của dự án đã khai. Không model nào đứng giữa lần giao và quyết định nhận hay bỏ nó.
 */
export class Triggers {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    approvals: Approvals;
    requests: Requests;
    intents: Intents;
    /** Các nguồn người đã khai, đọc mới ở mỗi lần gọi: `tropero trigger add` có hiệu lực mà không khởi động lại. */
    sources(): TriggerSource[];
    /** Bí mật của một nguồn. Chỉ dùng để kiểm chữ ký: không vào sổ cái, log hay tin nào. */
    secretOf(name: string): string | null;
    projectOf(cwd: string): string;
    trusted(project: string): boolean;
    /** Một Manager ở dự án này giao việc cho Lead được. */
    gives(project: string): boolean;
    /** Manager đang mở của dự án, nếu có. */
    manager(project: string): SessionRow | null;
    /** Cả môi trường đã chạm trần ngày (D107). */
    dayClosed(): boolean;
    /** Host đang nối. Không thì không ghế nào mở được, và một lần thử chỉ tốn một tên ghế. */
    reachable(): boolean;
    /** Đã mở đủ số ghế `limits.maxOpenSeats` cho (D82). */
    seatsFull(): boolean;
    /** Mở Manager của một dự án. `onCommit` chạy trong giao dịch ghi phiên của ghế. */
    open(input: { provider: string; cwd: string; project: string; prompt(handle: string): string; onCommit(seat: SessionRow): void }): Promise<SessionRow>;
    callHuman(): void;
    touch(id: SessionId): void;
    onError(error: unknown): void;
  };
  /** Lần giao của nguồn tự chạy đang được làm trong tiến trình này, theo id của dòng. */
  private readonly running = new Map<number, Promise<void>>();
  /** Mỗi lúc một lần giao được làm: hai sự kiện sát nhau của một dự án chưa có Manager không tranh nhau mở nó. */
  private lane: Promise<unknown> = Promise.resolve();
  /** Từ lúc tiến trình này chạy: mỗi nguồn đã trả lời bên gửi thế nào, bao nhiêu lần. Lần giao tới một tên không có đếm chung. */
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

  /** Người viết văn bản của sự kiện có được kích hoạt nguồn này không (D115): có trong `--from`, hoặc là người trong repo. */
  private allowed(source: TriggerSource, author: string, association: string | null): boolean {
    if (source.from.length > 0) return source.from.some((login) => login.toLowerCase() === author.toLowerCase());
    return association !== null && TRUSTED_ASSOCIATIONS.includes(association);
  }

  /** Có nguồn nào mang tên này không: cửa nhận hỏi trước khi đọc thân của một lần giao. */
  has(name: string): boolean {
    return this.deps.sources().some((entry) => entry.name === name);
  }

  /**
   * Một lần giao tới cửa nhận. Mọi phép kiểm ở đây là tất định và không có quãng chờ: khi hàm trả về, lần giao hoặc đã bị bỏ,
   * hoặc đã nằm bền trong sổ cái. Việc được làm chạy sau đó, từ sổ cái.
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
    // Từ đây chữ ký đã đúng: bên gửi nhận 2xx, để nó không gửi lại thứ nguồn này sẽ không bao giờ nghe.
    if (request.event === "ping") return reply(200, "ignored", "ping");
    const read = readGithubDelivery(request.event, payload);
    if (!read) return reply(200, "ignored", "event");
    if (read.repo.toLowerCase() !== source.repo.toLowerCase()) return reply(200, "ignored", "repository");
    const type = read.action === null ? read.type : `${read.type}.${read.action}`;
    if (!source.on.includes(read.type) && !source.on.includes(type)) return reply(200, "ignored", "event");
    if (!this.allowed(source, read.author, read.association)) return reply(200, "ignored", "author");
    // Với `--from`, người làm hành động cũng phải có tên: một người khác sửa issue của người được phép thì văn bản không còn là của người đó.
    if (source.from.length > 0 && read.actor !== null && !this.allowed(source, read.actor, null)) return reply(200, "ignored", "author");

    const store = this.store;
    const subject = `${source.name}:${delivery}`;
    const known = store.find(source.name, delivery);
    if (known && !this.redoable(known, subject)) return reply(200, "duplicate");
    // Header mang id không nằm trong chữ ký: cùng các byte đã ký tới dưới một id khác là một bản chép lại, không phải sự kiện mới.
    const digest = digestOf(request.body);
    if (store.twin(source.name, digest, delivery)) return reply(200, "duplicate");
    const body = read.body.trim();
    const event: TriggerEvent = {
      type,
      author: read.author,
      association: read.association,
      // Tiêu đề của issue mà một bình luận nói về là chữ của người mở issue: chỉ đi cùng khi người đó cũng qua cổng.
      title: (read.title ?? (read.about && this.allowed(source, read.about.author, read.about.association) ? read.about.title : null))?.slice(0, TITLE_MAX) ?? null,
      verdict: read.verdict,
      body: truncateMiddle(body, limits.mailMaxChars),
      cut: body.length > limits.mailMaxChars,
      url: read.url,
    };
    const day = dayOf(clock.now());
    const taken = { source: source.name, delivery, digest, day, event, rule: ruleOf(source) };
    // Người đã dừng tất cả: giữ ngay ở cửa với đúng lý do đó. Một đợt sự kiện tới lúc này không được tính vào trần mỗi ngày rồi bị
    // giữ vì trần, với lời khuyên nới một trần không phải là nguyên nhân.
    if (source.auto && haltedAll(this.deps.ledger)) {
      store.accept({ ...taken, state: "held", reason: "halted" });
      this.deps.callHuman();
      return reply(200, "held", "halted");
    }
    // Lần giao đang được xét lại mà dòng cũ của nó còn tính vào hôm nay thì không tự đếm mình hai lần.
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
   * Lần giao đã có dòng mà bên gửi vừa gửi lại: xét lại được khi nó chưa từng được làm và không còn chờ ai (đang bị giữ, hoặc mục
   * duyệt của nó đã hết hạn). Người gửi lại bằng tay là người muốn nó được xét lại.
   */
  private redoable(known: TriggerDeliveryRow, subject: string): boolean {
    if (known.state === "held") return true;
    if (known.state !== "asked") return false;
    const asked = this.deps.ledger.work.latestApprovalFor(TRIGGER_KIND, subject);
    return asked === null || asked.state === "expired" || asked.state === "canceled";
  }

  /** Một sự kiện trên một dòng, như người hay một Manager đọc nó trong một danh sách. Mọi chuỗi từ ngoài đã qua `quotePath`. */
  private line(row: TriggerDeliveryRow): string {
    const event = row.event as TriggerEvent;
    return `${quotePath(event.type)} by ${quotePath(event.author)}${event.title === null ? "" : `, "${quotePath(event.title)}"`} (${quotePath(event.url)})`;
  }

  /** Thân của mục chờ duyệt: sự kiện như người sẽ đọc ở dòng lệnh, và điều xảy ra nếu duyệt. Mọi chuỗi từ ngoài nằm trên một dòng, ký tự điều khiển hiện thành chữ. */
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

  /** Giữ một lần giao lại: không gì được mở hay được gửi, và người có một mục trong hàng chờ. */
  private hold(row: TriggerDeliveryRow, reason: string, source: TriggerSource | null, root: string, detail: string | null = null): Performed {
    if (this.store.settle(row.id, { state: "held", reason })) this.deps.callHuman();
    const why = `${HELD[reason]?.why({ source, root, hours: this.hours }) ?? reason}${detail ? ` (${detail})` : ""}`;
    return { ok: false, outcome: `Why: ${why}. Nothing was opened and nothing was sent. ${again(1)}`, report: why };
  }

  /** Mỗi lúc một lần giao: lần sau chờ lần trước xong, rồi làm với điều có lúc đó. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.lane.then(work, work);
    this.lane = turn.catch(() => undefined);
    return turn;
  }

  /**
   * Làm việc một sự kiện được làm (D115), sau khi xét lại mọi thứ có thể đã đổi từ lúc nhận: Manager đang mở của dự án nhận nó
   * như một tin; không có thì một Manager được mở. Trần được xét trước khi gì được mở. `unasked`: không ai duyệt lần giao này,
   * nguồn của nó tự chạy; khi đó nó còn phải qua các phép kiểm của một việc không người xem (D118, D119). Ném lỗi khi host tạm
   * thời không tới được.
   */
  private async act(given: TriggerDeliveryRow, unasked: boolean): Promise<Performed> {
    const { ledger, clock } = this.deps;
    const store = this.store;
    // Dòng được đọc lại: từ lúc người gọi cầm nó, một lần làm khác có thể đã xong.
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
      // Một sự kiện chờ host quá lâu không còn là việc người muốn tự chạy: một đợt sự kiện cũ không cùng chạy khi host nối lại.
      if (clock.now() - row.receivedAt > this.hours * HOUR) return this.hold(row, "late", source, root);
      // Trần mỗi ngày đếm lần chuyển theo ngày chuyển: sự kiện nhận hôm qua và chuyển hôm nay tính vào hôm nay.
      if (store.actedOn(source.name, today) >= source.perDay) return this.hold(row, "per_day", source, root);
    }
    // Mốc của ngày chụp ở lần kích hoạt đầu trong ngày cho dự án này; từ đó mọi token dự án dùng thêm tính vào trần của nguồn.
    const used = ledger.tokensOfProject(project);
    const mark = store.mark(source.name);
    const marked = mark?.day === today && mark.dayProject === project;
    if (!marked) store.noteDay(source.name, today, project, used);
    if (source.tokensPerDay > 0 && used - (marked ? (mark as { tokensBase: number }).tokensBase : used) >= source.tokensPerDay) return this.hold(row, "tokens", source, root);

    const words = { name: source.name, repo: source.repo, say: source.say, event: row.event as TriggerEvent, carried: this.deps.limits.intentMaxChars > 0 };
    const heardBy = (seat: SessionRow) => {
      const heard = store.mark(source.name);
      if (heard?.seatId === seat.id && heard.rule === row.rule) return false;
      // Lời dặn là lời của người với ghế nhận sự kiện: nó vào bản ghi lời, và đi cùng mọi việc ghế đó giao về sau (D24, D70).
      this.deps.intents.append(seat.id, { text: source.say, via: viaOf(source, heard?.seatId === seat.id) });
      store.noteHeard(source.name, seat.id, row.rule);
      return true;
    };
    const twice = () => new TroperoError({ category: "internal_failure", operation: "triggers.act", message: "The event was acted on twice." });
    const manager = this.deps.manager(project);
    if (manager) {
      // Lời người đã nói trong phiên đứng trước lời dặn trong bản ghi.
      await this.deps.intents.capture(manager, null, null, { always: true }).catch(() => null);
      const sent = ledger.transaction(() => {
        const seat = ledger.getSession(manager.id);
        if (!seat || seat.closedAt !== null) return null;
        if (!store.settle(row.id, { state: "acted", seatId: seat.id, opened: false, day: today })) throw twice();
        // `refId`: ghế bị đóng trước khi đọc tin này thì lần giao trở về hàng chờ của người (`closed`).
        ledger.enqueueMessage({ recipientId: seat.id, kind: TRIGGER_EVENT_KIND, body: triggerEventMessage({ ...words, first: heardBy(seat) }), behavior: "queue", refId: String(row.id) });
        return seat;
      });
      // Ghế vừa bị đóng trong quãng chờ ở trên: lần giao còn nguyên, vòng quét kế làm lại với điều có lúc đó.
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
          // Người dừng mọi phiên trong lúc host tạo phiên này (D119): ghế không được ghi, và vòng quét kế giữ sự kiện với lý do đó.
          if (unasked && haltedAll(ledger)) throw new TroperoError({ category: "agent_busy", operation: "triggers.act", message: "The user halted every session while the Manager was being opened." });
          // Ghế, lời dặn trong bản ghi lời của nó và kết cục của lần giao được ghi cùng một giao dịch: chết ở đâu cũng không mở hai ghế.
          if (!store.settle(row.id, { state: "acted", seatId: opened.id, opened: true, day: today })) throw twice();
          heardBy(opened);
        },
      });
    } catch (error) {
      if (transient(error)) throw error;
      // Người vừa tự mở Manager của dự án trong quãng đó: sự kiện tới nó như một tin.
      if (this.deps.manager(project)) return this.act(row, unasked);
      this.deps.onError(error);
      return this.hold(row, "cannot_open", source, root, error instanceof Error ? error.message : String(error));
    }
    const report = `Opened ${seat.handle ?? seat.id}, a Manager in ${root} on ${seat.provider}, with your standing instruction and the event.`;
    return { ok: true, outcome: report, report };
  }

  /** Việc của một mục người vừa duyệt. Người đang chờ ở dòng lệnh cần một kết cục: lỗi nào cũng thành một lần giao bị giữ, có lý do. */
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

  /** Làm một lần giao của nguồn tự chạy, ở nền. Host tạm thời không tới được thì dòng còn nguyên, và vòng quét kế thử lại. */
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

  /** Lúc khởi động và ở mỗi vòng quét: làm các lần giao đã ghi mà chưa làm, và quên các lần giao đã quá hạn nhớ. */
  sweep(): void {
    for (const row of this.store.waiting()) this.run(row);
    this.store.prune(this.deps.clock.now() - KEEP_MS);
  }

  /**
   * Một ghế vừa bị đóng; gọi trong giao dịch đóng nó. Sự kiện đã gửi cho nó mà chưa có dấu hiệu đã đọc không được coi là đã
   * chuyển: mỗi cái thành một lần giao bị giữ, người thấy nó trong hàng chờ, và bên gửi giao lại thì nó được xét lại. `unread`:
   * ghế chưa làm gì cả (xem `openedSeat`), nên sự kiện đã mở nó cũng chưa được đọc.
   */
  seatClosed(seatId: SessionId, unread: boolean): CloseReport["events"] {
    return this.store.giveBack(seatId, TRIGGER_EVENT_KIND, "closed", unread).map((row) => {
      const event = row.event as TriggerEvent;
      return { trigger: row.source, type: event.type, author: event.author, title: event.title, url: event.url };
    });
  }

  /** Ghế này do một sự kiện mở ra, và sự kiện đó còn được tính là đã chuyển cho nó. */
  openedSeat(seatId: SessionId): boolean {
    return this.store.opened(seatId);
  }

  /** Sự kiện các trigger đã đưa cho một ghế gần đây, cho bản bàn giao của nó: phiên mới không có gì của phiên cũ ngoài sổ cái. */
  handoff(seatId: SessionId): string[] {
    const now = this.deps.clock.now();
    return this.store.givenTo(seatId, now - this.hours * HOUR, HANDOFF_EVENTS).map((row) => `- from the trigger "${row.source}", ${describeAge(now - row.receivedAt)} ago: ${this.line(row)}`);
  }

  /** Mục của hàng chờ cho các sự kiện bị giữ gần đây: một mục cho mỗi nguồn và mỗi lý do, gọi tên vài sự kiện gần nhất. */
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

  /** Mỗi nguồn đã khai: khai báo của nó, hôm nay đã nhận gì, và từ lúc daemon chạy đã trả lời bên gửi thế nào (`tropero trigger list`). */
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

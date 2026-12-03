import { TroperoError, isTroperoError, type SessionId } from "@tropero/core";
import type { HostAdapter, TranscriptEntry } from "@tropero/host";
import type { IntentRow, Ledger, RequestRow, SessionRow } from "@tropero/ledger";
import { SYSTEM_PREFIX, truncateMiddle, type IntentView } from "./messages.ts";
import type { OrchestratorLimits } from "./types.ts";

/** Tin do tropero gửi: mang tiền tố hệ thống, hoặc dấu của một tin hay một yêu cầu. Mọi tin user khác là của người. */
const TROPERO_MARK = /<tropero-(?:message|request) id="/;

/**
 * Vị trí trong `said` (những gì vừa đọc từ transcript) của tin đầu tiên chưa có trong `kept` (bản đã ghi). Tìm đoạn đuôi dài nhất
 * của `kept` xuất hiện liền mạch trong `said`; cả hai đều có thể đã mất phần đầu (bản ghi có trần, transcript có tầm đọc).
 * Ví dụ `kept = [c, d]`, `said = [a, b, c, d, e]` → `4`. Không trùng đoạn nào thì mọi tin vừa đọc là mới: `0`.
 */
function newFrom(kept: string[], said: string[]): number {
  for (let length = Math.min(kept.length, said.length); length > 0; length--) {
    const tail = kept.slice(-length);
    // Đoạn dài hơn chỉ khớp được khi nó bắt đầu từ đầu `said` hoặc phủ trọn `kept`: nếu không thì còn tin của `kept` đứng trước mà lệch.
    for (let end = length; end <= said.length; end++) {
      const start = end - length;
      if (length < kept.length && start > 0) break;
      if (tail.every((text, index) => text === said[start + index])) return end;
    }
  }
  return 0;
}

/**
 * Một lời của người trong bản ghi của cây: tin nhắn cho phiên gốc (chuỗi trần), hoặc một lời tới bằng đường khác, kèm đường đó.
 * - `via`: lời gõ ở dòng lệnh, và việc nó được gõ để làm, ví dụ `{ text: "Use spaces.", via: "an answer to a question from scout-1" }`.
 * - `to`: lời người nói với một ghế giám sát, đi cùng việc ghế đó giao (D70), ví dụ `{ text: "Fix the login bug.", to: "manager-1" }`.
 * Cả hai nhãn do tropero viết, không chứa chữ nào của agent.
 */
export type Said = string | { text: string; via?: string; to?: string };
const saidText = (entry: Said) => (typeof entry === "string" ? entry : entry.text);
const withText = (entry: Said, text: string): Said => (typeof entry === "string" ? text : { ...entry, text });
/** Ví dụ `, said to manager-1` hoặc `, typed at the command line as an answer to a question from scout-1`; rỗng với tin nhắn thường. */
export const saidHow = (entry: { via?: string | null; to?: string | null }): string =>
  `${entry.to ? `, said to ${entry.to}` : ""}${entry.via ? `, typed at the command line as ${entry.via}` : ""}`;
/** `sealed`: số tin đứng đầu `messages` thuộc về các phiên host trước của phiên gốc (D50); chúng không còn so được với transcript. */
export const parseIntent = (row: IntentRow) => JSON.parse(row.body) as { messages: Said[]; dropped: number; sealed?: number };

/** Các ghế đã nghe một phần các lời này trước khi chúng tới phiên gốc (D70, D100), theo thứ tự xuất hiện; rỗng: mọi lời đều nói thẳng với phiên gốc. */
const passedBy = (messages: Said[]): string[] => [...new Set(messages.flatMap((entry) => (typeof entry === "string" || entry.to === undefined ? [] : [entry.to])))];

/** In các tin từ vị trí `from`. Nhiều tin thì mỗi tin mang số thứ tự trong cả chuỗi, ví dụ `[message 2 of 3]`. */
export function renderIntent(messages: Said[], from = 0): string {
  const only = messages[0];
  if (messages.length === 1 && typeof only === "string") return only;
  return messages
    .slice(from)
    .map((entry, index) => `[message ${from + index + 1} of ${messages.length}${typeof entry === "string" ? "" : saidHow(entry)}]\n${saidText(entry)}`)
    .join("\n\n");
}

/**
 * Lời của người với một phiên gốc, chép nguyên văn vào sổ cái cho cả cây: agent nhận đúng chữ người đã nói,
 * không qua lời kể lại của tầng trên.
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
   * Lời của người mà một lần giao của `caller` phục vụ (D24). Phiên gốc: chép từ transcript của chính nó, nối vào bản đã ghi lần trước,
   * để tin cũ không mất khi transcript dài quá tầm đọc. Agent: chuyển tiếp đúng bản mà nhiệm vụ của nó đang mang, không tự chép gì.
   */
  async capture(caller: SessionRow, own: RequestRow | null, typed: Said | null = null, options: { always?: boolean; fresh?: boolean } = {}): Promise<IntentRow | null> {
    // `always`: bản bàn giao của chính phiên gốc cần lời của người kể cả khi việc chép cho agent đang tắt.
    // `fresh`: người gọi cần biết chắc mọi lời người đã nói tới lúc này; không đọc được transcript thì ném lỗi, không trả bản cũ.
    if (this.limits.intentMaxChars <= 0 && !options.always) return null;
    if (own) return own.intentId === null ? null : this.ledger.getIntent(own.intentId);
    let transcript: TranscriptEntry[] = [];
    try {
      transcript = await this.host.readTranscript(caller.hostSessionId, { limit: this.transcriptLimit });
    } catch (error) {
      // Mất host thì không đọc được gì mới; lời đổi việc và lời tiếp tục vẫn xếp hàng được, với bản đã ghi lần trước.
      if (options.fresh || !(isTroperoError(error) && error.category === "host_unavailable")) throw error;
      if (!typed) return this.ledger.latestIntent(caller.id);
    }
    // Đọc bản ghi sau lần chờ ở trên: từ đây tới lúc ghi không còn `await`, nên một lần ghi chen giữa (lời gõ ở dòng lệnh) không bị đè mất.
    const latest = this.ledger.latestIntent(caller.id);
    // Mọi tin `user` không do tropero hay một agent khác gửi là lời của người.
    const said = transcript
      .filter((entry) => entry.role === "user" && !entry.viaAgent && entry.text.trim() !== "" && !entry.text.startsWith(SYSTEM_PREFIX) && !TROPERO_MARK.test(entry.text))
      .map((entry) => entry.text.trim());
    const before: ReturnType<typeof parseIntent> = latest ? parseIntent(latest) : { messages: [], dropped: 0 };
    const sealed = before.sealed ?? 0;
    // Chỉ tin nhắn của phiên host hiện tại so được với transcript: lời gõ ở dòng lệnh không nằm trong đó, tin đã niêm thì thuộc về transcript của phiên host trước.
    const chat = before.messages.slice(sealed).filter((entry) => typeof entry === "string");
    return this.store(caller.id, before, [...said.slice(newFrom(chat, said)), ...(typed ? [typed] : [])]);
  }

  /**
   * Nối một lời người gõ ở dòng lệnh vào bản đã ghi, không đọc transcript: không có `await`, nên gọi được trong một giao dịch.
   * Gọi `capture` trước đó để lời người nói trong phiên đứng trước lời này.
   */
  append(rootId: SessionId, typed: Said): IntentRow {
    const latest = this.ledger.latestIntent(rootId);
    return this.store(rootId, latest ? parseIntent(latest) : { messages: [], dropped: 0 }, [typed]) as IntentRow;
  }

  /** Ghi bản mới: bản trước cộng các lời vừa thêm, giữ tin mới trước tới `intentStoreChars`. `null`: chưa có lời nào. */
  private store(rootId: SessionId, before: ReturnType<typeof parseIntent>, added: Said[]): IntentRow | null {
    const sealed = before.sealed ?? 0;
    const all: Said[] = [...before.messages, ...added];
    if (all.length === 0) return null;
    let size = 0;
    let from = all.length;
    while (from > 0 && size + saidText(all[from - 1] as Said).length <= this.limits.intentStoreChars) size += saidText(all[--from] as Said).length;
    // Tin mới nhất luôn được giữ, kể cả khi một mình nó đã quá trần.
    const last = all.at(-1) as Said;
    const kept = from === all.length ? [withText(last, truncateMiddle(saidText(last), this.limits.intentStoreChars))] : all.slice(from);
    const cut = all.length - kept.length;
    const stillSealed = Math.min(kept.length, Math.max(0, sealed - cut));
    return this.ledger.recordIntent(rootId, JSON.stringify({ messages: kept, dropped: before.dropped + cut, ...(stillSealed > 0 ? { sealed: stillSealed } : {}) }));
  }

  /** Số lời của người mà một bản ghi đã đếm, kể cả các lời đã rơi khỏi đầu nó. `null` (chưa có bản ghi): 0. */
  heard(row: IntentRow | null): number {
    if (!row) return 0;
    const { messages, dropped } = parseIntent(row);
    return dropped + messages.length;
  }

  /**
   * Sau vị trí `heard`, người có nói thẳng với phiên gốc lời nào không. Lời nó nhận qua một ghế khác (D70, D100) không tính.
   * `chatOnly`: chỉ tính tin người nhắn trong phiên; lời gõ ở dòng lệnh cho một việc khác (trả lời một agent, lý do từ chối một
   * lời xin) không tính.
   */
  spokeAfter(latest: IntentRow | null, heard: number, chatOnly = false): boolean {
    if (!latest) return false;
    const { messages, dropped } = parseIntent(latest);
    return messages.some((entry, index) => dropped + index >= heard && (typeof entry === "string" || (!chatOnly && entry.to === undefined)));
  }

  /**
   * Bản ghi lời đầu tiên của một Lead nhận việc từ một ghế giám sát (D70): nguyên văn lời người đã nói với ghế đó, mỗi tin mang tên
   * ghế đã nghe nó. Các tin này được niêm ngay: chúng không nằm trong transcript của Lead. Gọi trong giao dịch ghi phiên của Lead.
   */
  seed(leadId: SessionId, from: IntentRow): IntentRow {
    const { messages, dropped } = this.passed(from);
    return this.ledger.recordIntent(leadId, JSON.stringify({ messages, dropped, sealed: messages.length }));
  }

  /** Bản ghi `from` như nó đi tiếp xuống một ghế khác: mỗi tin mang tên ghế đã nghe nó. Tin đã mang tên một ghế phía trên thì giữ tên đó. */
  private passed(from: IntentRow): { messages: Said[]; dropped: number } {
    const { messages, dropped } = parseIntent(from);
    const heard = this.ledger.getSession(from.sessionId)?.handle ?? "its supervisor";
    return { messages: messages.map((entry): Said => (typeof entry === "string" ? { text: entry, to: heard } : { ...entry, to: entry.to ?? heard })), dropped };
  }

  /** Niêm bản ghi lời của một phiên gốc lúc nó đổi phiên host: các tin đã ghi không còn được so với transcript. Gọi trong giao dịch chuyển phiên. */
  seal(rootId: SessionId): void {
    const latest = this.ledger.latestIntent(rootId);
    if (!latest) return;
    const { messages, dropped } = parseIntent(latest);
    this.ledger.recordIntent(rootId, JSON.stringify({ messages, dropped, sealed: messages.length }));
  }

  /** Toàn bộ bản ghi lời của một phiên gốc, cho bản bàn giao của chính nó: không cắt theo `intentMaxChars`. */
  whole(row: IntentRow): IntentView {
    const { messages, dropped } = parseIntent(row);
    return { ref: `intent:${row.id}`, to: this.ledger.getSession(row.sessionId)?.handle ?? "the lead", passedBy: passedBy(messages), text: renderIntent(messages), shortened: dropped > 0 };
  }

  /**
   * Lời của người như các agent trong cây chứa `handle` nhận nó, đọc mới từ transcript của phiên gốc.
   * `null`: người chưa nói gì với phiên gốc, hoặc việc chép lời đang tắt (`intentMaxChars` bằng 0).
   */
  async ofTree(handle: string): Promise<IntentView | null> {
    const named = this.ledger.findSessionByHandle(handle);
    const root = named && this.ledger.getSession(named.treeId);
    if (!root) {
      throw new TroperoError({ category: "invalid_request", operation: "orchestrator.intentOf", message: `No session is called "${handle}".`, nextAction: 'Run "tropero status" to see the sessions.' });
    }
    // Phiên gốc đã đóng thì transcript có thể không còn: in bản đã ghi lần cuối.
    const intent = root.closedAt === null ? await this.capture(root, null) : this.limits.intentMaxChars > 0 ? this.ledger.latestIntent(root.id) : null;
    return intent ? this.view(intent) : null;
  }

  /**
   * Lời người nói thẳng với một phiên gốc sau thời điểm `since`, theo bản ghi `latest` của nó (D88). Lời nó nhận qua ghế đã giao việc
   * cho nó không tính: ghế đó đã nghe chúng. `null`: không có lời nào như thế.
   * `complete: false`: bản ghi tại mốc đó đã hết hạn lưu, nên mọi lời nói thẳng còn trong sổ được trả về.
   */
  directSince(latest: IntentRow, since: number): { ref: string; text: string; count: number; shortened: boolean; complete: boolean } | null {
    const now = parseIntent(latest);
    const base = this.ledger.intentAsOf(latest.sessionId, since);
    const complete = base === null || base.expiredAt === null;
    // Vị trí của một tin trong cả chuỗi lời: `dropped` đếm các tin đã rơi khỏi đầu bản ghi.
    const heard = complete ? this.heard(base) : 0;
    const fresh = now.messages.filter((entry, index) => now.dropped + index >= heard && (typeof entry === "string" || entry.to === undefined));
    if (fresh.length === 0) return null;
    const text = renderIntent(fresh);
    const shortened = text.length > this.limits.intentMaxChars;
    return { ref: `intent:${latest.id}`, text: shortened ? truncateMiddle(text, this.limits.intentMaxChars) : text, count: fresh.length, shortened, complete };
  }

  /** Phần lời của người được chép thẳng vào một lời giao: tin mới trước, tới `intentMaxChars`. Phần còn lại đọc bằng `read_evidence`. */
  view(row: IntentRow): IntentView {
    return this.shown(row, parseIntent(row));
  }

  /**
   * Như `view`, cho lời mở của một ghế nhận việc từ ghế giữ bản ghi này (D70). Mọi lời đều nói thẳng với ghế giao việc thì in như
   * `view`: lời mở nói tên ghế đó một lần. Có lời tới từ một ghế phía trên (D100) thì mỗi tin mang tên ghế đã nghe nó.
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

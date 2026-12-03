import { TroperoError, isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { AskRow, Ledger, SessionRow } from "@tropero/ledger";
import type { Intents } from "./intent.ts";
import { describeAge, plural, userAnswerMessage } from "./messages.ts";
import { ASK_USER } from "./tools.ts";
import type { InboxItem, OrchestratorLimits } from "./types.ts";

export const USER_ANSWER_KIND = "user_answer";

/**
 * Câu hỏi một ghế giám sát gửi người (D104). Câu hỏi nằm trong hàng chờ của người tới khi người trả lời: bằng `tropero answer <ghế>`,
 * hoặc bằng cách nói với ghế đó trong app. Câu trả lời là lời của người: nó đi vào bản ghi lời của ghế như mọi lời khác, nên đi
 * cùng mọi việc ghế giao về sau. Không có kiểu dữ liệu nào cho "câu trả lời".
 */
export class Asks {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    intents: Intents;
    /** Ném lời từ chối khi ghế đã bị đóng hoặc bị người dừng; đọc lại từ sổ cái. */
    requireStanding(seat: SessionRow, operation: string): void;
    callHuman(): void;
    touch(id: SessionId): void;
  };
  /** Sự kiện của host có thể đã lỡ (lúc khởi động, lúc vừa nối lại): lượt xét kế tiếp xem mọi ghế đang hỏi, không chỉ ghế vừa có sự kiện. */
  private behind = true;

  constructor(deps: Asks["deps"]) {
    this.deps = deps;
  }

  /** `ask_user`. Trả về câu trả lời của tool. */
  async ask(seat: SessionRow, question: string): Promise<string> {
    const { ledger, limits, intents } = this.deps;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation: `tool.${ASK_USER.name}`, message, nextAction });
    if (question.length > limits.mailMaxChars) {
      throw refuse(`The question has ${question.length} characters, and the limit is ${limits.mailMaxChars}.`, "Ask one thing: what you need decided, the options you see, and what waits on the answer. Point to results by their ref instead of quoting them.");
    }
    // Chép lời người trước khi ghi câu hỏi: `heard` phải đếm cả lời người đã nói tới lúc này, để lời đó không bị tính là câu trả lời.
    // Không đọc được transcript thì không biết lời nào đứng trước câu hỏi: câu hỏi không được ghi, vì lời người đã nói sẽ đóng nó.
    const intent = await intents.capture(seat, null, null, { always: true, fresh: true }).catch((error: unknown) => {
      throw new TroperoError({
        category: isTroperoError(error) ? error.category : "host_unavailable",
        operation: `tool.${ASK_USER.name}`,
        message: `The question was not recorded: tropero could not read this conversation just now (${error instanceof Error ? error.message : String(error)}), so it cannot tell which of the user's messages came before the question.`,
        nextAction: "Ask again in a moment. If the user is reading this session, ask them here instead.",
        cause: error,
      });
    });
    // Ghế bị đóng trong lúc chờ đọc transcript: câu hỏi của nó sẽ nằm trong hàng chờ của người mà không ai nhận câu trả lời.
    this.deps.requireStanding(seat, `tool.${ASK_USER.name}`);
    // Từ đây không còn `await`: hai lời gọi cùng lúc không cùng lọt qua trần.
    const open = ledger.openAsks(seat.id);
    const same = open.find((ask) => ask.question === question);
    if (same) {
      throw refuse(`You asked the user exactly that ${describeAge(this.deps.clock.now() - same.createdAt)} ago, and it is still waiting for them.`, "Do not ask it again: tropero keeps reminding the user, and their answer reaches you as a message.");
    }
    if (open.length >= limits.askMaxOpen) {
      throw refuse(
        `${plural(open.length, "question of yours is", "questions of yours are")} waiting for the user, and the limit is ${limits.askMaxOpen}.`,
        "Wait for the user's answer: one answer closes them all. Until then, carry on with what does not depend on them.",
      );
    }
    ledger.insertAsk({ sessionId: seat.id, question, heard: intents.heard(intent) });
    this.deps.callHuman();
    return "Asked. The user is told now, and again until they answer. Their answer reaches you as a message, in their own words. Anything the user says to you in this session also closes the question: if it leaves the question undecided, ask again. Until then, leave undone what depends on it: carry on with the rest, or end your turn.";
  }

  /** Các câu đang mở, dưới dạng mục của `tropero inbox`. */
  items(): InboxItem[] {
    const now = this.deps.clock.now();
    return this.deps.ledger.openAsks().map((ask) => {
      const handle = this.deps.ledger.getSession(ask.sessionId)?.handle ?? ask.sessionId;
      return {
        kind: "ask",
        key: `ask:${ask.id}`,
        subject: null,
        session: handle,
        tree: handle,
        owner: null,
        title: "",
        what: `${handle} asks you a question`,
        text: ask.question,
        done: `Only you can answer it. Saying your answer to ${handle} in the Paseo app closes it too.`,
        next: [`tropero answer ${handle} "<your answer>"`],
        since: ask.createdAt,
        waitingMs: now - ask.createdAt,
        needsYou: true,
        act: { kind: "answer", agent: handle },
      };
    });
  }

  /** Các câu một ghế đang để mở, cũ trước. */
  openOf(seatId: SessionId): AskRow[] {
    return this.deps.ledger.openAsks(seatId);
  }

  /**
   * `tropero answer <ghế> "<lời>"`: lời của người tới ghế trong một tin, vào bản ghi lời của ghế (D46), và đóng mọi câu ghế đang hỏi.
   * Trả về số câu đã đóng; 0: ghế không có câu nào đang mở và không gì được gửi.
   */
  async answer(seat: SessionRow, text: string): Promise<number> {
    const { ledger, intents } = this.deps;
    const handle = seat.handle ?? seat.id;
    // Lời người đã nói trong phiên đứng trước lời gõ này trong bản ghi. Mất host thì bản đã ghi lần trước vẫn nhận được lời gõ.
    await intents.capture(seat, null, null, { always: true }).catch(() => null);
    // Một giao dịch: lời vào bản ghi, tin vào hộp thư đi và câu hỏi đóng, hoặc không gì cả.
    const closed = ledger.transaction(() => {
      const open = ledger.openAsks(seat.id);
      if (open.length === 0) return 0;
      intents.append(seat.id, { text, via: `an answer to a question from ${handle}` });
      ledger.enqueueMessage({ recipientId: seat.id, kind: USER_ANSWER_KIND, body: userAnswerMessage({ questions: open.map((ask) => ask.question), answer: text }), behavior: "queue" });
      ledger.closeAsks(open.map((ask) => ask.id));
      return open.length;
    });
    if (closed > 0) {
      this.deps.touch(seat.id);
      this.deps.callHuman();
    }
    return closed;
  }

  /** Ghế bị đóng: câu hỏi của nó không còn ai chờ. Gọi trong giao dịch đóng ghế. */
  drop(seatId: SessionId): void {
    this.deps.ledger.closeAsks(this.deps.ledger.openAsks(seatId).map((ask) => ask.id));
  }

  /** Host vừa nối lại: sự kiện trong lúc mất kết nối đã lỡ. */
  resync(): void {
    this.behind = true;
  }

  /**
   * Đóng các câu mà người đã trả lời bằng cách nói thẳng với ghế. `touched`: các ghế vừa có sự kiện trên host; chỉ chúng được đọc
   * transcript, trừ lượt đầu sau khi khởi động hay nối lại.
   */
  async sweep(touched: ReadonlySet<SessionId>): Promise<void> {
    const { ledger, intents } = this.deps;
    const all = this.behind;
    this.behind = false;
    const bySeat = Map.groupBy(ledger.openAsks(), (ask) => ask.sessionId);
    let closed = false;
    for (const [seatId, asks] of bySeat) {
      if (!all && !touched.has(seatId)) continue;
      const seat = ledger.getSession(seatId);
      if (!seat || seat.closedAt !== null) continue;
      let latest;
      try {
        latest = await intents.capture(seat, null, null, { always: true });
      } catch {
        // Không đọc được transcript lúc này: xét lại ở lượt sau, kể cả khi ghế không có sự kiện mới.
        this.behind = true;
        continue;
      }
      // Chỉ tin người nhắn trong phiên: lời gõ ở dòng lệnh cho một việc khác không phải câu trả lời (`tropero answer` tự đóng câu hỏi).
      const answered = asks.filter((ask) => intents.spokeAfter(latest, ask.heard, true)).map((ask) => ask.id);
      if (answered.length === 0) continue;
      ledger.closeAsks(answered);
      closed = true;
    }
    if (closed) this.deps.callHuman();
  }
}

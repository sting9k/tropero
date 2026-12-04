import { TroperoError, isTroperoError, type Clock, type SessionId } from "@tropero/core";
import type { AskRow, Ledger, SessionRow } from "@tropero/ledger";
import type { Intents } from "./intent.ts";
import { describeAge, plural, userAnswerMessage } from "./messages.ts";
import { ASK_USER } from "./tools.ts";
import type { InboxItem, OrchestratorLimits } from "./types.ts";

export const USER_ANSWER_KIND = "user_answer";

/**
 * Questions a supervising seat sends the user (D104). A question stays in the user's queue until answered, with `tropero answer
 * <seat>` or by talking to the seat in the app. The answer is the user's words: it goes into the seat's record of the user's words
 * like any other, so it travels with every task the seat assigns later. There is no data type for "an answer".
 */
export class Asks {
  private readonly deps: {
    ledger: Ledger;
    clock: Clock;
    limits: OrchestratorLimits;
    intents: Intents;
    requireStanding(seat: SessionRow, operation: string): void;
    callHuman(): void;
    touch(id: SessionId): void;
  };
  /**
   * Host events may have been missed (at start, just after reconnecting): the next sweep checks every asking seat, not only those
   * with events.
   */
  private behind = true;

  constructor(deps: Asks["deps"]) {
    this.deps = deps;
  }

  async ask(seat: SessionRow, question: string): Promise<string> {
    const { ledger, limits, intents } = this.deps;
    const refuse = (message: string, nextAction: string) => new TroperoError({ category: "invalid_request", operation: `tool.${ASK_USER.name}`, message, nextAction });
    if (question.length > limits.mailMaxChars) {
      throw refuse(`The question has ${question.length} characters, and the limit is ${limits.mailMaxChars}.`, "Ask one thing: what you need decided, the options you see, and what waits on the answer. Point to results by their ref instead of quoting them.");
    }
    // Capture the user's words before recording the question: `heard` must count everything said so far, so those words are not taken
    // as the answer.
    // Without the transcript we cannot know which words came before the question: do not record it, or words already said would close
    // it.
    const intent = await intents.capture(seat, null, null, { always: true, fresh: true }).catch((error: unknown) => {
      throw new TroperoError({
        category: isTroperoError(error) ? error.category : "host_unavailable",
        operation: `tool.${ASK_USER.name}`,
        message: `The question was not recorded: tropero could not read this conversation just now (${error instanceof Error ? error.message : String(error)}), so it cannot tell which of the user's messages came before the question.`,
        nextAction: "Ask again in a moment. If the user is reading this session, ask them here instead.",
        cause: error,
      });
    });
    // The seat was closed while the transcript was read: its question would sit in the user's queue with nobody to receive the answer.
    this.deps.requireStanding(seat, `tool.${ASK_USER.name}`);
    // No `await` from here on: two calls at once cannot both get past the cap.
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

  openOf(seatId: SessionId): AskRow[] {
    return this.deps.ledger.openAsks(seatId);
  }

  /**
   * The user's words reach the seat in one message and go into the seat's record (D46); every open question closes. Returns how many
   * closed; 0: none was open and nothing was sent.
   */
  async answer(seat: SessionRow, text: string): Promise<number> {
    const { ledger, intents } = this.deps;
    const handle = seat.handle ?? seat.id;
    // Words the user said in the session come before this typed answer in the record. If the host is gone, the last captured record
    // still takes the answer.
    await intents.capture(seat, null, null, { always: true }).catch(() => null);
    // One transaction: the words into the record, the message into the outbox and the questions closed, or nothing.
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

  /** Runs inside the transaction that closes the seat. */
  drop(seatId: SessionId): void {
    this.deps.ledger.closeAsks(this.deps.ledger.openAsks(seatId).map((ask) => ask.id));
  }

  resync(): void {
    this.behind = true;
  }

  /**
   * Closes questions the user answered by talking to the seat directly. Only seats in `touched` have their transcript read, except
   * on the first sweep after start or reconnect.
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
        // Transcript unreadable now: check again next sweep, even without a new event.
        this.behind = true;
        continue;
      }
      // Only messages typed in the session count: words typed on the command line for something else are not an answer (`tropero answer`
      // closes its questions itself).
      const answered = asks.filter((ask) => intents.spokeAfter(latest, ask.heard, true)).map((ask) => ask.id);
      if (answered.length === 0) continue;
      ledger.closeAsks(answered);
      closed = true;
    }
    if (closed) this.deps.callHuman();
  }
}

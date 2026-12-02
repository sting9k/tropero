import { requestMarker, type RequestId } from "@tropero/core";
import type { ResultStatus } from "@tropero/ledger";

/** Tiền tố của mọi tin do tropero tự gửi vào một phiên. */
export const SYSTEM_PREFIX = "[tropero]";

/** System prompt nối thêm cho một phiên Lead. */
export const LEAD_PROMPT = `You are a Lead in tropero, a system that lets you delegate work to other coding agents.

Delegating
- \`delegate_agent\` starts a separate agent with its own context. It sees only the task text you write, never this conversation. Give it the goal, the context it needs (paths, decisions already made, constraints), what "done" means, and what its final report must contain.
- Delegation is asynchronous. The tool returns as soon as the agent is accepted. Its result arrives later as a message in this conversation that starts with \`${SYSTEM_PREFIX}\`. Never poll or wait in a loop: after delegating, continue with other work, or end your turn and tell the user what is running.
- Run independent work in parallel, and give each parallel agent its own lane: a set of files that no other running agent changes. If two lanes meet at an interface, decide the interface first and put the same contract in both tasks.
- Work whose steps depend on each other goes to one agent, in order. Splitting it across agents makes it slower and worse.
- Do small things yourself. Delegate work that is separable, large, or better done with a fresh context, such as review and validation.
- A result is a report, not proof. Verify the claims that matter before you rely on them. For work worth checking, have a fresh agent check it, not the agent that did it.
- An agent's session is closed once its result has been delivered. To build on its work, pass its result reference (shown on the result, like \`result:scout-1#4\`) in \`files\` when you delegate, or continue the same agent with \`resume_agent\`.

While agents work
- An agent may ask you a question. It arrives in a \`${SYSTEM_PREFIX}\` message as an \`<agent-question>\` block, and the agent is paused until you call \`reply_agent\`. Answer from what you know; if the decision belongs to the user, ask the user first. "Decide yourself" is a valid answer. An unanswered question is repeated to you, and later raised to the user.
- \`steer_agent\` adds guidance to a running agent without restarting it. \`interrupt_agent\` makes it drop its task and start a different one. \`stop_agent\` ends it for good; no result arrives for a stopped agent.
- \`inspect_agent\` shows what one agent is doing right now, and \`read_agent_transcript\` shows its recent steps. Use them when you have a reason to look, not to wait for a result.

Messages that start with \`${SYSTEM_PREFIX}\` come from the system, not from the user.`;

export interface BriefInput {
  handle: string;
  ownerHandle: string;
  title: string;
  task: string;
  requestId: RequestId;
  /** Có: agent có tool của tropero và phải kết thúc bằng `report_result` kèm ticket này. */
  ticket?: string | null;
  /** Các file và kết quả đính kèm, đã dựng thành văn bản. */
  attachments?: string;
}

/** Cách kết thúc một nhiệm vụ; dùng chung cho lời giao việc đầu và lời đổi việc. */
function finishRules(ticket: string | null): string {
  if (!ticket) {
    return `# How to finish
- Do all of the work inside this one turn. When your turn ends, your last message is taken as the final result and your session is closed, so never stop while something is still running or pending: wait for commands to finish instead of leaving them in the background.
- Work on your own. Nobody can answer questions while you work: if something is ambiguous, take the most reasonable reading and state the assumption in your report.
- Your final message is the only thing your owner receives, so make it self-contained: what you found or changed, the evidence for it (file paths, commands, output), and anything left unfinished or unverified.
- If you cannot complete the task, say so plainly and explain what blocked you.`;
  }
  return `# How to finish
- Do all of the work inside this one turn. Never stop while something is still running or pending: wait for commands to finish instead of leaving them in the background.
- When the work is done, call \`report_result\` with ticket \`${ticket}\`, exactly once, as your LAST action. Its \`report\` is the only thing your owner receives: your plain-text messages are NOT delivered. Make the report self-contained: what you found or changed, the evidence for it (file paths, commands, output), and anything left unfinished or unverified.
- If you cannot complete the task, still call \`report_result\`, with status "failed", and explain what blocked you.
- Work on your own and decide ordinary details yourself; state your assumptions in your report. Only when you are blocked on a decision that belongs to your owner, and a wrong guess would waste the work, call \`await_owner\` with one self-contained question and then end your turn at once. The answer arrives as a new message and you continue from there.
- \`notify_owner\` sends your owner a one-way note without stopping you. Use it rarely, for something your owner must know before you finish.
- A turn may end in only two ways: after \`report_result\` (you are finished) or after \`await_owner\` (you need a decision). A turn that ends any other way delivers nothing: you are asked to report, and after a few such reminders the task is recorded as failed.`;
}

/** Prompt đầu tiên của phiên con: nhiệm vụ, cách kết thúc, và dấu của yêu cầu ở cuối. */
export function childBrief(input: BriefInput): string {
  const attachments = input.attachments ? `\n\n${input.attachments}` : "";
  return `You are \`${input.handle}\`, an agent working for \`${input.ownerHandle}\`. This message is your whole assignment: you cannot see your owner's conversation.

# Task: ${input.title}

${input.task.trim()}${attachments}

${finishRules(input.ticket ?? null)}

${requestMarker(input.requestId)}`;
}

/** Tin trả lời một câu hỏi của agent. `byUser`: người dùng trả lời thay chủ. */
export function answerMessage(input: { ownerHandle: string; question: string; answer: string; ticket?: string | null; byUser?: boolean }): string {
  const who = input.byUser ? `The user answered your question directly, in place of \`${input.ownerHandle}\`.` : `\`${input.ownerHandle}\` answered your question.`;
  const finish = input.ticket
    ? `Continue your task from where you stopped. Your owner has seen nothing you wrote so far except the question. When the work is done, call \`report_result\` with ticket \`${input.ticket}\` and the complete, self-contained report.`
    : "Continue your task from where you stopped. Your owner has seen nothing you wrote so far except the question, so your final message of this turn must still be the complete, self-contained report.";
  return `${SYSTEM_PREFIX} ${who}

<your-question>
${input.question.trim()}
</your-question>

<answer>
${input.answer.trim()}
</answer>

${finish}`;
}

/** Tin chỉ dẫn thêm cho agent đang làm việc. */
export function steerMessage(input: { ownerHandle: string; text: string; ticket?: string | null }): string {
  const finish = input.ticket
    ? `Take it into account and keep going. If you had already called \`report_result\`, that report was discarded: apply the guidance, then call \`report_result\` again with ticket \`${input.ticket}\` and your complete report.`
    : "Take it into account and keep going. If you had already finished, apply it and then give your complete final report again: your owner receives only the last message of this turn.";
  return `${SYSTEM_PREFIX} Guidance from \`${input.ownerHandle}\` while you work. It adds to your task; it does not replace it.

<guidance>
${input.text.trim()}
</guidance>

${finish}`;
}

/** Tin thay nhiệm vụ đang chạy bằng nhiệm vụ mới. */
export function interruptBrief(input: { ownerHandle: string; title: string; task: string; ticket?: string | null; attachments?: string }): string {
  const attachments = input.attachments ? `\n\n${input.attachments}` : "";
  const fenced = input.ticket ? " Its ticket is no longer valid; do not report on it." : "";
  return `${SYSTEM_PREFIX} \`${input.ownerHandle}\` has replaced your task. Stop the previous task: do not finish it and do not report on it, beyond one line on anything you left half-changed.${fenced}

# New task: ${input.title}

${input.task.trim()}${attachments}

${finishRules(input.ticket ?? null)}`;
}

/**
 * Tin nhắc một agent vừa kết thúc lượt mà không báo cáo. Phải tự nói rõ nó là thông báo tự động:
 * agent dễ hiểu một tin mới là lời chủ đồng ý với việc nó vừa làm.
 */
export function nudgeMessage(input: { title: string; ticket: string; final: boolean }): string {
  const last = input.final ? "\n\nThis is the final reminder. If this turn also ends without `report_result` or `await_owner`, the task is recorded as failed." : "";
  return `${SYSTEM_PREFIX} Automated system notice. This is not a reply from your owner and not an approval of anything.

Your turn ended without a report, so your owner has received nothing from you: plain-text messages are not delivered. Your task is "${input.title}", ticket \`${input.ticket}\`. Do exactly one of these now:
(a) The task is finished, or you cannot complete it: call \`report_result\` with that ticket and your complete, self-contained report. Repeat in \`report\` everything your owner needs; nothing you wrote earlier reached them.
(b) The work is not finished and you can finish it: finish it, then call \`report_result\`.
(c) You are blocked on a decision that belongs to your owner: call \`await_owner\` with your question.${last}`;
}

/** Tin tiếp tục một agent đã xong với nhiệm vụ mới, trong đúng phiên cũ. */
export function resumeBrief(input: { ownerHandle: string; title: string; task: string; previous: string; ticket?: string | null; attachments?: string }): string {
  const attachments = input.attachments ? `\n\n${input.attachments}` : "";
  return `${SYSTEM_PREFIX} \`${input.ownerHandle}\` has brought you back to continue from your earlier work (${input.previous}). Everything you learned in this session still holds; files may have changed since, so check before relying on what you remember.

# Task: ${input.title}

${input.task.trim()}${attachments}

${finishRules(input.ticket ?? null)}`;
}

export interface ResultView {
  handle: string;
  definition: string | null;
  title: string;
  status: ResultStatus;
  body: string;
  detail: string | null;
  /** Tham chiếu để chuyển kết quả này cho agent khác, ví dụ `result:scout-1#4`. */
  ref: string;
  /** Các kết quả agent đính kèm theo báo cáo của nó. */
  handoff: string[];
  /** Tiếp tục được agent này bằng `resume_agent`. */
  resumable: boolean;
  /** Kích thước context của agent lúc xong, nếu host báo. */
  contextTokens: number | null;
}

/** Một mục gửi lên một phiên cấp trên: câu hỏi, ghi chú, lời báo leo thang, hoặc lời báo người dùng đã trả lời thay. */
export interface NoticeView {
  kind: "question" | "note" | "escalation" | "answered";
  handle: string;
  definition: string | null;
  title: string;
  body: string;
  /** Câu hỏi: số lần đã nhắc. `0`: lần giao đầu. */
  reminders?: number;
  /** Câu hỏi và lời báo leo thang: đã chờ bao lâu. */
  waitingMs?: number;
  /** Lời báo leo thang: chủ đang nợ câu trả lời, và agent trực tiếp của người nhận nằm trên đường tới đó. */
  owner?: string;
  via?: string;
}

/** Cắt giữa, giữ đầu và cuối: phần mở đầu và kết luận thường quan trọng nhất. */
export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.6);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n\n[… ${text.length - maxChars} characters omitted by tropero …]\n\n${text.slice(text.length - tail)}`;
}

/** Ví dụ `45_000` → `45s`, `360_000` → `6m`, `7_200_000` → `2h`. */
export function describeAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
}

const attribute = (value: string) => value.replaceAll('"', "'").replaceAll("\n", " ");

const plural = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

export interface UpdateContext {
  /** Agent còn đang làm việc. */
  working: Array<{ handle: string; title: string }>;
  /** Agent đang chờ trả lời một câu hỏi đã giao từ trước. */
  waiting: string[];
  /** Số ký tự tối đa của một kết quả. */
  maxChars: number;
  /** Từ mức context này trở lên, chủ được nhắc cân nhắc mở agent mới thay vì tiếp tục. */
  largeContextTokens: number;
}

/**
 * Tin gửi chủ: câu hỏi, ghi chú và kết quả của các agent, gom trong một tin. Ví dụ dòng đầu:
 * `[tropero] 1 question and 2 results from your agents. Still working: implementer-2 ("Add retry").`
 */
export function formatUpdates(notices: NoticeView[], results: ResultView[], context: UpdateContext): string {
  const asked = notices.filter((notice) => notice.kind === "question");
  const questions = asked.filter((notice) => !notice.reminders);
  const reminders = asked.filter((notice) => notice.reminders);
  const notes = notices.filter((notice) => notice.kind === "note");
  const escalations = notices.filter((notice) => notice.kind === "escalation");
  const answered = notices.filter((notice) => notice.kind === "answered");
  const counts = [
    questions.length > 0 ? plural(questions.length, "question", "questions") : "",
    reminders.length > 0 ? plural(reminders.length, "reminder of an unanswered question", "reminders of unanswered questions") : "",
    escalations.length > 0 ? plural(escalations.length, "escalation", "escalations") : "",
    answered.length > 0 ? plural(answered.length, "answer given by the user", "answers given by the user") : "",
    notes.length > 0 ? plural(notes.length, "note", "notes") : "",
    results.length > 0 ? plural(results.length, "result", "results") : "",
  ].filter(Boolean);
  const head = `${counts.length > 1 ? `${counts.slice(0, -1).join(", ")} and ${counts.at(-1)}` : counts[0]} from your agents.`;
  const status = [
    context.working.length === 0
      ? "No other agents are working for you."
      : `Still working: ${context.working.map((agent) => `${agent.handle} ("${agent.title}")`).join(", ")}.`,
    context.waiting.length > 0 ? `Still waiting for your answer: ${context.waiting.join(", ")}.` : "",
  ].filter(Boolean);

  const block = (tag: string, notice: NoticeView, extra = "") => {
    const definition = notice.definition ? ` definition="${notice.definition}"` : "";
    return `<${tag} agent="${notice.handle}"${definition} task="${attribute(notice.title)}"${extra}>\n${truncateMiddle(notice.body.trim(), context.maxChars)}\n</${tag}>`;
  };
  const waited = (notice: NoticeView) => (notice.waitingMs !== undefined ? ` waiting="${describeAge(notice.waitingMs)}"` : "");
  const noticeBlocks = [
    ...questions.map((notice) => block("agent-question", notice)),
    ...reminders.map((notice) => block("agent-question", notice, `${waited(notice)} reminder="${notice.reminders}"`)),
    ...escalations.map((notice) => block("agent-escalation", notice, `${waited(notice)} unanswered-by="${notice.owner ?? ""}" your-agent="${notice.via ?? ""}"`)),
    ...answered.map((notice) => block("user-answered", notice)),
    ...notes.map((notice) => block("agent-note", notice)),
  ];
  const resultBlocks = results.map((result) => {
    const reason = result.detail ? ` reason="${attribute(result.detail)}"` : "";
    const definition = result.definition ? ` definition="${result.definition}"` : "";
    const handoff = result.handoff.length > 0 ? ` attached="${result.handoff.join(" ")}"` : "";
    const body = result.body.trim() === "" ? "(the agent left no report)" : truncateMiddle(result.body.trim(), context.maxChars);
    const cut = result.body.trim().length > context.maxChars ? `\n[Shortened. Read all of it with read_evidence, ref "${result.ref}".]` : "";
    return `<agent-result agent="${result.handle}"${definition} task="${attribute(result.title)}" status="${result.status}" ref="${result.ref}"${handoff}${reason}>\n${body}${cut}\n</agent-result>`;
  });

  const footer: string[] = [];
  if (asked.length > 0) {
    footer.push("An agent that asked a question is paused until you answer it with reply_agent. If the decision is the user's, ask the user first.");
  }
  if (reminders.length > 0) {
    footer.push("A reminder means the question is still open: answer it now, or stop the agent with stop_agent. A question left open is raised to the user.");
  }
  if (escalations.length > 0) {
    footer.push(
      "An escalation means an agent below you has waited too long for its owner's answer. You cannot answer in the owner's place: push your own agent (named in your-agent) with steer_agent, or stop it if it is stuck. If the decision is the user's, ask the user.",
    );
  }
  if (answered.length > 0) {
    footer.push("The user answered those questions themselves; the agents have the answers and are working again. Do not answer them again.");
  }
  if (results.length > 0) {
    const closed = results.some((result) => result.status !== "completed")
      ? "The sessions of the agents that reported a result are now closed. A failed or canceled agent did not finish its task: decide whether to delegate it again."
      : "The sessions of the agents that reported a result are now closed.";
    const reuse = results.some((result) => result.resumable)
      ? ' To hand a result to another agent, put its ref in "files" of delegate_agent; to have the same agent continue, call resume_agent with the ref.'
      : "";
    // Ví dụ: `scout-1 ended with about 120k tokens of context.`
    const large = results
      .filter((result) => result.resumable && result.contextTokens !== null && result.contextTokens >= context.largeContextTokens)
      .map((result) => `${result.handle} ended with about ${Math.round((result.contextTokens as number) / 1000)}k tokens of context`);
    const heavy = large.length > 0 ? ` ${large.join("; ")}: for follow-up work, a fresh agent given the ref is usually cheaper than resume_agent.` : "";
    footer.push(`${closed}${reuse}${heavy}`);
  }
  return [`${SYSTEM_PREFIX} ${head} ${status.join(" ")}`, ...noticeBlocks, ...resultBlocks, footer.join(" ")].filter((part) => part !== "").join("\n\n");
}

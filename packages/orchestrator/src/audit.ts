import { TroperoError, type MessageId, type SessionId } from "@tropero/core";
import { isSeat, type Ledger, type NoticeRow, type RequestRow, type ResultRow, type SeatRole, type SessionRow } from "@tropero/ledger";
import { RESULT_REF, type Evidence } from "./evidence.ts";
import { formatTokens } from "./format.ts";
import { parseIntent, saidHow } from "./intent.ts";
import { describeLane } from "./lanes.ts";
import { SEAT_TITLE, describeAge, expiredOn, plural, truncateMiddle } from "./messages.ts";
import { mailParty } from "./remote.ts";
import type { AuditDelivery, AuditLine, AuditNotice, AuditReport, AuditSaid, AuditSeat, AuditTask, AuditWork } from "./types.ts";

const SEAT_TASKS = 50;
const SEAT_MAIL = 20;
const FAR_MAIL = {
  queued: "not taken by the tropero on that machine yet",
  accepted: "taken by the tropero on that machine; whether it was read is not known here",
  refused: "refused by the tropero on that machine",
} as const;
const HEARD_MAIL = 10;
const TEXT_CHARS = 4_000;

/**
 * The audit trail of a task (D65), built from the ledger: the user's words, the seat that took them and the host sessions that
 * held it, each delegation from the seat down to the task asked about, everything sent and asked along the way, the result and
 * where it went. Reads the ledger only: writes nothing, asks the host nothing.
 */
export class Audit {
  private readonly ledger: Ledger;
  private readonly evidence: Evidence;

  constructor(deps: { ledger: Ledger; evidence: Evidence }) {
    this.ledger = deps.ledger;
    this.evidence = deps.evidence;
  }

  /** `subject`: a result reference (`result:scout-1#4`), an agent name (its latest task) or a seat name. */
  of(subject: string): AuditReport {
    const operation = "orchestrator.audit";
    const name = subject.trim();
    const match = RESULT_REF.exec(name);
    if (match) {
      const result = this.ledger.findResultByIndex(Number(match[2]));
      if (!result || this.evidence.refOf(result) !== name) {
        throw new TroperoError({ category: "target_not_found", operation, message: `No result is called "${name}".`, nextAction: 'Use a ref as "tropero audit <session>" or "tropero status" shows it.' });
      }
      return this.ofTask(name, this.ledger.getRequest(result.requestId) as RequestRow, []);
    }
    const session = this.ledger.findSessionByHandle(name);
    if (!session) {
      throw new TroperoError({ category: "target_not_found", operation, message: `No session is called "${name}".`, nextAction: 'Run "tropero status" to see the sessions, or name a result, for example "result:scout-1#4".' });
    }
    if (isSeat(session.role)) return this.ofSeat(name, session);
    const requests = this.ledger.requestsFor(session.id);
    const latest = requests.at(-1);
    if (!latest) throw new TroperoError({ category: "target_not_found", operation, message: `${name} was never given a task.`, nextAction: 'Run "tropero status" to see the sessions.' });
    return this.ofTask(name, latest, requests.slice(0, -1).map((request) => this.line(request)));
  }

  task(request: RequestRow): AuditTask {
    const agent = this.ledger.getSession(request.targetId);
    const result = this.ledger.resultForRequest(request.id);
    return {
      agent: this.nameOf(request.targetId),
      definition: agent?.definition ?? null,
      model: agent?.provider ?? "",
      owner: this.nameOf(request.ownerId),
      title: request.title ?? "",
      givenAt: request.taskAt,
      endedAt: request.settledAt,
      expiredAt: request.expiredAt,
      task: request.body,
      acceptance: request.brief?.acceptance ?? [],
      constraints: request.brief?.constraints ?? [],
      lane: request.brief?.writes ?? null,
      said: request.intentId === null ? null : `intent:${request.intentId}`,
      attachments: this.ledger.attachmentsOf(request.id).map((item) => (item.kind === "file" ? item.target : this.refOfId(item.target))),
      turns: request.turns,
      tokens: request.tokens,
      cacheTokens: request.cacheTokens,
      messages: this.ledger.messagesByRef(request.id).map((message) => ({
        kind: message.kind,
        at: message.createdAt,
        state: message.state,
        attempts: message.attempts,
        confirmedAt: this.ledger.receiptOf(message.id)?.confirmedAt ?? null,
        error: message.state === "failed" ? message.lastError : null,
      })),
      notices: this.ledger.noticesOf(request.id).map((notice) => this.notice(notice)),
      result: result ? this.result(result, request) : null,
    };
  }

  private ofTask(subject: string, request: RequestRow, earlier: AuditLine[]): AuditReport {
    // Walk up: when a task's owner is an agent, that agent was carrying a task of its own at the time.
    const chain = [request];
    for (let owner = this.ledger.getSession(request.ownerId); owner && !isSeat(owner.role); owner = this.ledger.getSession((chain[0] as RequestRow).ownerId)) {
      const above = this.ledger.requestCurrentAt(owner.id, (chain[0] as RequestRow).createdAt);
      if (!above) break;
      chain.unshift(above);
    }
    const target = this.ledger.getSession(request.targetId);
    const seat = target ? this.ledger.getSession(target.treeId) : null;
    const intent = request.intentId === null ? null : this.ledger.getIntent(request.intentId);
    // Every brief carries the user's latest words, even work a seat assigned because of another session's mail. So print the mail the
    // seat read while the user's words stayed the same: the user sees what else may have led to this task.
    const first = chain[0] as RequestRow;
    const giver = this.ledger.getSession(first.ownerId);
    const heard =
      giver && isSeat(giver.role)
        ? this.ledger.mailReadBetween(giver.id, this.ledger.lastTaskUnderOtherIntent(giver.id, first.intentId, first.taskAt) ?? giver.createdAt, first.taskAt, HEARD_MAIL)
        : [];
    return {
      subject,
      seat: seat ? this.seat(seat) : null,
      said: intent ? this.said(intent.id) : null,
      work: seat ? this.work(seat) : null,
      chain: chain.map((entry) => this.task(entry)),
      earlier,
      given: [],
      mail: [],
      heard: heard.map((mail) => ({ readAt: mail.readAt, from: mailParty(this.ledger, mail, "sender"), text: mail.body, expiredAt: mail.expiredAt })),
    };
  }

  private ofSeat(subject: string, seat: SessionRow): AuditReport {
    const latest = this.ledger.latestIntent(seat.id);
    return {
      subject,
      seat: this.seat(seat),
      said: latest ? this.said(latest.id) : null,
      work: this.work(seat),
      chain: [],
      earlier: [],
      given: this.ledger.requestsOwnedBy(seat.id, SEAT_TASKS).map((request) => this.line(request)),
      mail: this.ledger.recentMailOf(seat.id, SEAT_MAIL).map((mail) => {
        const read = mail.messageId !== null && this.ledger.getMessage(mail.messageId)?.state === "confirmed";
        const [from, to] = [mailParty(this.ledger, mail, "sender"), mailParty(this.ledger, mail, "recipient")];
        // Mail to another machine: this ledger only knows whether tropero there received it, not whether it was read.
        if (mail.recipientId === null) return { at: mail.createdAt, from, to, read: false, lost: false, far: this.ledger.remote.outOf(mail.id)?.state ?? "queued", text: mail.body };
        return { at: mail.createdAt, from, to, read, lost: !read && this.ledger.getSession(mail.recipientId)?.closedAt != null, text: mail.body };
      }),
      heard: [],
    };
  }

  private seat(seat: SessionRow): AuditSeat {
    return {
      handle: seat.handle ?? seat.id,
      role: seat.role as SeatRole,
      mode: seat.mode,
      provider: seat.provider,
      cwd: seat.cwd,
      openedAt: seat.createdAt,
      closedAt: seat.closedAt,
      holders: [
        ...this.ledger.pastHolders(seat.id).map((holder) => ({ generation: holder.generation, hostSessionId: holder.hostSessionId as string, endedAt: holder.endedAt as number | null })),
        { generation: seat.generation, hostSessionId: seat.hostSessionId as string, endedAt: seat.closedAt },
      ],
    };
  }

  private work(seat: SessionRow): AuditWork | null {
    const assignment = seat.kind === "managed" ? this.ledger.work.assignmentOf(seat.id) : null;
    if (!assignment) return null;
    const worktree = this.ledger.work.getWorktree(assignment.worktreeId);
    return {
      from: this.nameOf(assignment.delegatedBy),
      title: assignment.title,
      givenAt: assignment.createdAt,
      endedAt: assignment.endedAt,
      expiredAt: assignment.expiredAt,
      goal: assignment.body,
      acceptance: assignment.brief.acceptance,
      constraints: assignment.brief.constraints,
      lane: assignment.brief.writes,
      branch: worktree?.branch ?? "",
      target: worktree?.target?.replace(/^refs\/heads\//, "") ?? null,
      said: assignment.intentId === null ? null : `intent:${assignment.intentId}`,
      submissions: this.ledger.work.submissionsOf(assignment.id).map((submission) => ({
        head: submission.head,
        at: submission.createdAt,
        state: submission.state,
        reason: submission.reason,
        decidedBy: submission.decidedBy,
        integratedAs: submission.integratedAs,
      })),
    };
  }

  private said(intentId: number): AuditSaid | null {
    const row = this.ledger.getIntent(intentId);
    if (!row) return null;
    const { messages, dropped } = parseIntent(row);
    return {
      ref: `intent:${row.id}`,
      to: this.nameOf(row.sessionId),
      recordedAt: row.createdAt,
      expiredAt: row.expiredAt,
      dropped,
      messages: messages.map((entry) => (typeof entry === "string" ? { text: entry, via: null, to: null } : { text: entry.text, via: entry.via ?? null, to: entry.to ?? null })),
    };
  }

  private line(request: RequestRow): AuditLine {
    const result = this.ledger.resultForRequest(request.id);
    return { agent: this.nameOf(request.targetId), title: request.title ?? "", givenAt: request.taskAt, status: result?.status ?? "open", ref: result ? this.evidence.refOf(result) : null };
  }

  private notice(notice: NoticeRow): AuditNotice {
    return {
      kind: notice.kind,
      at: notice.createdAt,
      about: this.nameOf(notice.sessionId),
      to: this.nameOf(notice.ownerId),
      subject: notice.subject,
      text: notice.body,
      state: notice.state,
      answer: notice.answer,
      answeredBy: notice.answeredBy,
      closedAt: notice.closedAt,
      delivery: this.delivery(notice.messageId, false, notice.ownerId, notice.state === "open" || notice.state === "posted"),
    };
  }

  private result(result: ResultRow, request: RequestRow): AuditTask["result"] {
    const uses = this.ledger.usesOfResult(result.id);
    const taskOf = (id: RequestRow["id"]) => {
      const user = this.ledger.getRequest(id) as RequestRow;
      const own = this.ledger.resultForRequest(id);
      return { agent: this.nameOf(user.targetId), title: user.title ?? "", ref: own ? this.evidence.refOf(own) : null };
    };
    return {
      ref: this.evidence.refOf(result),
      status: result.status,
      reason: result.reason,
      detail: result.detail,
      at: result.createdAt,
      criteria: this.evidence.criteriaOf(result, request),
      gaps: result.claims?.gaps ?? null,
      report: result.body,
      delivery: this.delivery(result.messageId, result.inline, request.ownerId, true),
      carried: this.ledger.handoffOf(request.id).map((id) => this.refOfId(id)),
      attachedTo: uses.attachedTo.map(taskOf),
      handedUpBy: uses.handedUpBy.map(taskOf),
    };
  }

  private delivery(messageId: MessageId | null, inline: boolean, recipientId: SessionId, due: boolean): AuditDelivery {
    if (inline) return { how: "tool_call", state: "confirmed", attempts: 0, confirmedAt: null };
    const message = messageId === null ? null : this.ledger.getMessage(messageId);
    if (!message) {
      const open = this.ledger.getSession(recipientId)?.closedAt === null;
      return { how: "message", state: due && open ? "waiting" : "dropped", attempts: 0, confirmedAt: null };
    }
    return { how: "message", state: message.state, attempts: message.attempts, confirmedAt: this.ledger.receiptOf(message.id)?.confirmedAt ?? null };
  }

  private nameOf(id: SessionId): string {
    return this.ledger.getSession(id)?.handle ?? id;
  }

  private refOfId(resultId: string): string {
    const result = this.ledger.getResult(resultId);
    return result ? this.evidence.refOf(result) : resultId;
  }
}

const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace("T", " ")}Z`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const indent = (text: string) => text.split("\n").map((line) => (line === "" ? "" : `  ${line}`)).join("\n");
const quoted = (text: string) => indent(truncateMiddle(text.trim(), TEXT_CHARS));

function delivered(delivery: AuditDelivery, to: string): string {
  if (delivery.how === "tool_call") return `returned to ${to} in the tool call that ended the task`;
  const times = plural(delivery.attempts, "delivery", "deliveries");
  if (delivery.state === "confirmed") return `received by ${to}${delivery.confirmedAt === null ? "" : ` at ${stamp(delivery.confirmedAt)}`}, after ${times}`;
  if (delivery.state === "failed") return `never received by ${to}: given up after ${times}`;
  if (delivery.state === "waiting") return `not sent to ${to} yet`;
  if (delivery.state === "dropped") return `never sent to ${to}`;
  return `on its way to ${to}, ${times} so far`;
}

function renderSeat(seat: AuditSeat): string[] {
  const mode = seat.mode ? ` in ${seat.mode} mode` : "";
  const lines = [`${seat.handle}: ${SEAT_TITLE[seat.role]}${mode} on ${seat.provider}, in ${seat.cwd}. Opened ${stamp(seat.openedAt)}; ${seat.closedAt === null ? "still open" : `closed ${stamp(seat.closedAt)}`}.`];
  const current = seat.holders.at(-1);
  if (!current || current.generation === 1) return lines;
  lines.push(`${plural(current.generation, "host session has", "host sessions have")} held it in turn; each change was a "tropero renew":`);
  const known = new Map(seat.holders.map((holder) => [holder.generation, holder]));
  for (let generation = 1; generation <= current.generation; generation++) {
    const holder = known.get(generation);
    if (!holder) lines.push(`- ${ordinal(generation)}: not on record (it was replaced before tropero kept this)`);
    else if (generation < current.generation) lines.push(`- ${ordinal(generation)} (${holder.hostSessionId}): until ${stamp(holder.endedAt as number)}`);
    else lines.push(`- ${ordinal(generation)} (${holder.hostSessionId}): ${seat.closedAt === null ? "holds it now" : "held it until it was closed"}`);
  }
  return lines;
}

function renderWork(work: AuditWork, lead: string): string[] {
  const lines = [
    `"${work.title}", given ${stamp(work.givenAt)}; ${work.endedAt === null ? "still open" : `ended ${stamp(work.endedAt)}`}. Branch ${work.branch}${work.target === null ? "" : `, to go into ${work.target}`}.`,
    `The goal, as ${work.from} wrote it:`,
    work.expiredAt === null ? quoted(work.goal) : `  [Its text ${expiredOn(work.expiredAt)}.]`,
  ];
  if (work.acceptance.length > 0) lines.push("Acceptance:", ...work.acceptance.map((text, index) => `- A${index + 1}: ${text}`));
  if (work.constraints.length > 0) lines.push("Constraints:", ...work.constraints.map((text) => `- ${text}`));
  lines.push(work.lane ? `Files it may change: ${describeLane(work.lane)}.` : "No lane was set: it may change any file of the project.");
  lines.push(work.said ? `The user's words to ${work.from} that tropero passed down with it: ${work.said}. ${lead} received them unchanged, and every task it gives carries them.` : `No words of the user went with it.`);
  if (work.submissions.length === 0) return [...lines, `${lead} has submitted nothing.`];
  lines.push(`Submissions of ${lead}:`);
  for (const submission of work.submissions) {
    const end =
      submission.state === "integrated"
        ? `integrated as ${submission.integratedAs}, decided by ${submission.decidedBy}`
        : submission.state === "returned" || submission.state === "withdrawn"
          ? `${submission.state} (${submission.reason})`
          : submission.state;
    lines.push(`- ${stamp(submission.at)} ${submission.head}: ${end}`);
  }
  return lines;
}

function renderSaid(said: AuditSaid): string[] {
  if (said.expiredAt !== null) return [`${said.ref}: the user's own messages to ${said.to}, recorded ${stamp(said.recordedAt)}. Their text ${expiredOn(said.expiredAt)}.`];
  const older = said.dropped > 0 ? ` ${plural(said.dropped, "older message was", "older messages were")} not kept.` : "";
  return [
    `${said.ref}: the user's own messages to ${said.to}, copied unchanged, as tropero had them at ${stamp(said.recordedAt)}.${older}`,
    ...said.messages.map((entry, index) => `[message ${index + 1} of ${said.messages.length}${saidHow(entry)}]\n${quoted(entry.text)}`),
  ];
}

function renderNotice(notice: AuditNotice): string {
  const at = stamp(notice.at);
  const reach = notice.kind === "operator" || notice.kind === "answered" ? `; ${delivered(notice.delivery, notice.to)}` : "";
  const text = notice.text.trim() === "" ? "" : `\n${quoted(notice.text)}`;
  switch (notice.kind) {
    case "question": {
      const end =
        notice.state === "answered"
          ? `Answered by ${notice.answeredBy === "human" ? "the user" : notice.to}${notice.closedAt === null ? "" : ` at ${stamp(notice.closedAt)}`}${notice.answer?.trim() ? `:\n${quoted(notice.answer)}` : "."}`
          : notice.state === "canceled"
            ? `Never answered: the task ended${notice.closedAt === null ? "" : ` at ${stamp(notice.closedAt)}`}.`
            : "Not answered yet.";
      return `- ${at} ${notice.about} asked ${notice.to} (${delivered(notice.delivery, notice.to)}):${text}\n  ${end}`;
    }
    case "note":
      return `- ${at} ${notice.about} sent ${notice.to} a note (${delivered(notice.delivery, notice.to)}):${text}`;
    case "alert":
      return `- ${at} tropero alerted ${notice.to} about ${notice.about}${notice.subject ? ` (${notice.subject})` : ""}; ${delivered(notice.delivery, notice.to)}:${text}`;
    case "escalation":
      return `- ${at} tropero took a question of ${notice.about} one level up, to ${notice.to}; ${delivered(notice.delivery, notice.to)}:${text}`;
    case "answered":
      return `- ${at} tropero told ${notice.to} that the user had answered ${notice.about}${reach}:${text}`;
    case "operator":
      return `- ${at} the user acted on ${notice.about} from the command line, and ${notice.to} was told${reach}:${text}`;
  }
}

function renderTask(task: AuditTask, step: number): string[] {
  const type = task.definition ?? "agent";
  const ended = task.endedAt === null ? "still open" : `ended ${stamp(task.endedAt)}, ${describeAge(task.endedAt - task.givenAt)} later`;
  const cache = task.cacheTokens > 0 ? ` (and ${formatTokens(task.cacheTokens)} read from cache)` : "";
  const lines = [
    `# Step ${step}: ${task.owner} gave ${task.agent} the task "${task.title}"`,
    `${task.agent} is ${/^[aeiou]/i.test(type) ? "an" : "a"} ${type} on ${task.model}. Given ${stamp(task.givenAt)}; ${ended}. ${plural(task.turns, "turn", "turns")}, ${formatTokens(task.tokens)} tokens${cache}.`,
    `The task, as ${task.owner} wrote it:`,
    task.expiredAt === null ? quoted(task.task) : `  [Its text ${expiredOn(task.expiredAt)}.]`,
  ];
  if (task.acceptance.length > 0) lines.push("Acceptance:", ...task.acceptance.map((text, index) => `- A${index + 1}: ${text}`));
  if (task.constraints.length > 0) lines.push("Constraints:", ...task.constraints.map((text) => `- ${text}`));
  lines.push(task.lane ? `Files it may change: ${describeLane(task.lane)}.` : "It was given no files to change.");
  if (task.attachments.length > 0) lines.push(`Attached: ${task.attachments.join(", ")}.`);
  lines.push(task.said ? `The user's words tropero passed down with it: ${task.said}. They go with every task; they do not show who asked for this one.` : "No words of the user went with it.");
  if (task.messages.length > 0) {
    lines.push("", `Sent to ${task.agent} during the task:`);
    for (const message of task.messages) {
      const delivery = { how: "message" as const, state: message.state, attempts: message.attempts, confirmedAt: message.confirmedAt };
      lines.push(`- ${stamp(message.at)} ${message.kind}: ${delivered(delivery, task.agent)}${message.error ? ` (${message.error})` : ""}`);
    }
  }
  if (task.notices.length > 0) lines.push("", `Raised during the task:`, ...task.notices.map(renderNotice));
  lines.push("");
  const result = task.result;
  if (!result) return [...lines, task.endedAt === null ? "No result yet: the task is still open." : "The task ended without a result on record."];
  const cause = result.reason ? `, cause ${result.reason}` : "";
  lines.push(`Result ${result.ref}: ${result.status}${cause}${result.detail ? ` (${result.detail})` : ""}, recorded ${stamp(result.at)}; ${delivered(result.delivery, task.owner)}.`);
  if (result.criteria) lines.push(...result.criteria.map((entry) => `- ${entry.id} ${entry.status}: ${entry.text}${entry.evidence.trim() === "" ? "" : ` Evidence: ${entry.evidence.replaceAll(/\s+/g, " ").trim()}`}`));
  if (result.gaps !== null) lines.push(`Gaps, as ${task.agent} reports them: ${result.gaps.trim() || "(left empty)"}`);
  if (task.expiredAt !== null) lines.push(`The text of the report ${expiredOn(task.expiredAt)}.`);
  else if (result.report.trim() === "") lines.push(`${task.agent} left no report.`);
  else lines.push(`The report, as ${task.agent} wrote it:`, quoted(result.report));
  if (result.carried.length > 0) lines.push(`Sent up with it: ${result.carried.join(", ")}.`);
  for (const use of result.attachedTo) lines.push(`Later attached to the task "${use.title}" of ${use.agent}.`);
  for (const use of result.handedUpBy) lines.push(`Sent up by ${use.agent} with its own result${use.ref ? `, ${use.ref}` : ' (not reported yet)'}.`);
  return lines;
}

const renderLine = (line: AuditLine) => `- ${stamp(line.givenAt)} ${line.agent} "${line.title}": ${line.status === "open" ? "still open" : `${line.status}, ${line.ref}`}`;

/** All times are UTC. */
export function renderAudit(report: AuditReport): string {
  const sections: string[][] = [[`Audit of ${report.subject}, from tropero's own records. Times are UTC.`]];
  if (report.seat) sections.push(["# The session the user spoke to", ...renderSeat(report.seat)]);
  sections.push(["# What the user said", ...(report.said ? renderSaid(report.said) : [report.chain.length > 0 ? "No words of the user went with this task." : "No words of the user are on record for this session."])]);
  if (report.work && report.seat) sections.push([`# The work ${report.work.from} gave ${report.seat.handle}`, ...renderWork(report.work, report.seat.handle)]);
  const giver = report.chain[0]?.owner;
  if (giver && report.heard.length > 0) {
    sections.push([
      `# Messages ${giver} had read from other sessions before it gave this task`,
      `The latest ${report.heard.length === 1 ? "one" : report.heard.length}, newest first. tropero does not know whether any of them led to the task.`,
      ...report.heard.map((mail) => `- read ${stamp(mail.readAt)}, from ${mail.from}:\n${mail.expiredAt === null ? quoted(mail.text) : `  [Its text ${expiredOn(mail.expiredAt)}.]`}`),
    ]);
  }
  report.chain.forEach((task, index) => sections.push(renderTask(task, index + 1)));
  if (report.earlier.length > 0) sections.push([`# Earlier tasks of ${report.subject}`, ...report.earlier.map(renderLine), 'See one in full with "tropero audit <ref>".']);
  if (report.chain.length === 0) {
    const given = report.given.length > 0 ? [...report.given.map(renderLine), 'See one in full with "tropero audit <ref>", or "tropero audit <agent>" for a task that is still open.'] : ["It has given no task."];
    sections.push([`# Tasks ${report.subject} gave`, ...given]);
    if (report.mail.length > 0) {
      sections.push([
        "# Messages with other sessions",
        ...report.mail.map((mail) => `- ${stamp(mail.at)} ${mail.from} to ${mail.to} (${mail.far ? FAR_MAIL[mail.far] : mail.read ? "read" : mail.lost ? `no sign that it was read: ${mail.to} was closed first` : "not read yet"}):\n${quoted(mail.text)}`),
      ]);
    }
  }
  return sections.map((section) => section.join("\n")).join("\n\n");
}

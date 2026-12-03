import { isTroperoError, type ToolResult } from "@tropero/core";
import { describeLane } from "./lanes.ts";
import { describeAge, plural, quoteAgentText, truncateMiddle } from "./messages.ts";
import type { AgentState, AgentView, CandidateDelegation, Decision, Delegation, Integration, Landing, StopReport, Submitted, WorkEnd } from "./types.ts";
import type { Delegated } from "./work.ts";

// Câu trả lời của tool, viết cho agent đọc: chuyện gì vừa xảy ra và nên làm gì tiếp.

/** Biên nhận của một lần giao việc. */
export function describeDelegation(delegation: Delegation, title: string): string {
  const lines = [
    `Accepted: ${delegation.handle} (${delegation.definition} on ${delegation.provider}${delegation.thinking ? `, reasoning ${delegation.thinking}` : ""}) is now working on "${title}".`,
    "Its result will arrive in this conversation as a message when it finishes. Do not poll or wait in a loop: delegate more work, continue with something else, or end your turn.",
  ];
  if (delegation.place) {
    const place = delegation.place;
    const dirty = place.ownerDirty > 0 ? ` Your directory has ${place.ownerDirty === 1 ? "1 uncommitted change" : `${place.ownerDirty} uncommitted changes`}: the agent does not see ${place.ownerDirty === 1 ? "it" : "them"}.` : "";
    lines.push(`It works in a worktree of its own on branch ${place.branch}, which started from your commit ${place.base.slice(0, 10)}.${dirty} Its result will say what tropero read on that branch; nothing reaches your directory until you merge it.`);
    if (delegation.writes) lines.push(`Its lane is ${describeLane(delegation.writes)}, in its own worktree.`);
  } else if (delegation.writes) {
    lines.push(`It may change files in ${describeLane(delegation.writes)}. Until it finishes, no other agent can be given those files, so do not change them yourself either.`);
  }
  for (const field of delegation.unsupported) {
    lines.push(
      field.field === "capabilities" && !delegation.writes
        ? `Note: ${field.reason}, so nothing stops this read-only agent from changing files or running commands, and it holds no lane. It has been told not to change any files.`
        : `Note: the "${field.field}" setting of this agent type is not enforced for this agent (${field.reason}).`,
    );
  }
  return lines.join("\n");
}

/** Câu trả lời của `delegate_agent` có `candidates` (D79, D91). */
export function describeCandidates(group: CandidateDelegation): string {
  const first = group.started[0] as Delegation;
  const names = group.started.map((agent) => agent.handle).join(", ");
  const lines = [
    `Accepted: ${group.started.length} candidates (${first.definition} on ${first.provider}${first.thinking ? `, reasoning ${first.thinking}` : ""}) are now working on "${group.title}": ${names}.`,
    `Each works in a worktree of its own that started from your commit ${(group.base ?? "").slice(0, 10)}, with the same brief; none sees another's work, or your uncommitted changes.`,
    `You will not get their separate results. When all of them have ended, tropero runs the project's gates (${group.gates.join(", ")}) on what each committed and sends you one message that compares those that pass. ` +
      "Do not poll or wait in a loop: continue with something else, or end your turn.",
  ];
  if (group.failed.length > 0) {
    lines.push(`You asked for ${group.asked}; ${group.failed.length === 1 ? "one" : group.failed.length} could not be started: ${group.failed.join(" | ")}`);
  }
  if (first.writes) lines.push(`Their lane is ${describeLane(first.writes)}, each in its own worktree.`);
  for (const field of first.unsupported) lines.push(`Note: the "${field.field}" setting of this agent type is not enforced for these agents (${field.reason}).`);
  return lines.join("\n");
}

const STATE_NOTES: Record<AgentState, string> = {
  working: "working",
  waiting: "waiting for the agents it started",
  blocked: "paused, waiting for your answer",
  settling: "finished; its result is about to be delivered",
  lost: "lost; a failure report is about to be delivered",
  unknown: "unknown; the agent host is unreachable",
};

/** Ứng viên đã xong trong lúc nhóm của nó chưa có bảng. */
const COMPARED_NOTE = "finished; it will be in the comparison of the candidates, not in a result of its own";

/** Ví dụ một dòng: `- scout-3 (scout) "Map the auth module": working, 2m`. */
export function describeAgents(agents: AgentView[]): string {
  if (agents.length === 0) return "No agents are working for you.";
  const lines = agents.map((agent) => {
    const question = agent.question ? `\n  Its question: ${quoteAgentText(truncateMiddle(agent.question.replaceAll(/\s+/g, " "), 300))}` : "";
    return `- ${agent.handle} (${agent.definition ?? "agent"}) "${agent.title}": ${agent.compared ? COMPARED_NOTE : STATE_NOTES[agent.state]}, ${describeAge(agent.ageMs)}${question}`;
  });
  const blocked = agents.some((agent) => agent.state === "blocked");
  const footer = blocked
    ? "Answer a paused agent with reply_agent. Results arrive as messages."
    : "Results arrive as messages; there is nothing to do until then.";
  return `${agents.length === 1 ? "1 agent" : `${agents.length} agents`}:\n${lines.join("\n")}\n${footer}`;
}

/** Biên nhận dừng: nói rõ agent nào đã dừng, agent nào chưa, và agent bị dừng đã nói gì sau cùng. */
export function describeStop(agent: string, report: StopReport, maxChars: number): ToolResult {
  const lines: string[] = [];
  if (report.stopped.includes(agent)) {
    const others = report.stopped.filter((handle) => handle !== agent);
    lines.push(`Stopped ${agent}${others.length > 0 ? ` and the agents it had started (${others.join(", ")})` : ""}. No result message will arrive for a stopped agent.`);
    lines.push(report.lastMessage.trim() === "" ? `${agent} had not written a message in its last turn.` : `The last message of ${agent}:\n${quoteAgentText(truncateMiddle(report.lastMessage.trim(), maxChars))}`);
    if (report.ref) lines.push(`What it had done is kept as ${report.ref}: pass that ref to resume_agent to continue this agent, or put it in "files" of delegate_agent to hand it to another.`);
    return { text: lines.join("\n") };
  }
  lines.push(...stopFailures(report), `${agent} is still running. Try stop_agent again in a moment.`);
  return { isError: true, text: lines.join("\n") };
}

/** Một lần dừng không trọn: ai chưa dừng được và vì sao, ai đã dừng. */
export function stopFailures(report: StopReport): string[] {
  return [
    ...report.failed.map((failure) => `Could not stop ${failure.handle}: ${failure.reason}`),
    ...(report.kept.length > 0 ? [`Left running because an agent below it could not be stopped: ${report.kept.join(", ")}.`] : []),
    ...(report.stopped.length > 0 ? [`Stopped: ${report.stopped.join(", ")}.`] : []),
  ];
}

/** Lỗi viết cho agent đọc: chuyện gì xảy ra và nên làm gì tiếp. */
export function describeError(error: unknown): string {
  if (isTroperoError(error)) {
    if (error.category === "internal_failure") return `tropero failed internally: ${error.message}`;
    return error.nextAction ? `${error.message}\n${error.nextAction}` : error.message;
  }
  return `tropero failed internally: ${error instanceof Error ? error.message : String(error)}`;
}

/** Câu trả lời của `delegate_work`: việc đã được ghi, và điều gì xảy ra tiếp mà không cần Manager làm gì. */
export function describeDelegatedWork(done: Delegated): string {
  return [
    `Accepted: ${done.handle} will carry out "${done.title}" on branch ${done.branch}, which starts from ${done.target} at ${done.base.slice(0, 10)}.`,
    `tropero is setting up its worktree${done.setup ? " and running the project's setup command in it" : ""}; ${done.handle} opens when that is done, with what the user said to you attached word for word. If the setup fails, a [tropero] message tells you.`,
    `tropero writes to you when its work needs your decision. list_staff shows where it stands.`,
  ].join("\n");
}

const sha = (commit: string) => commit.slice(0, 10);

/** Câu trả lời của `submit_work`: tropero sẽ kiểm gì, và Lead làm gì trong lúc chờ. */
export function describeSubmitted(done: Submitted): string {
  const lane = done.lane && !(done.lane.length === 1 && done.lane[0] === ".") ? `that it changed only files under ${done.lane.join(", ")}; ` : "";
  const gates =
    done.gates === null
      ? "The project file on that branch cannot be read right now, so the check waits until the user has fixed it."
      : done.gates.length === 0
        ? "No command of the user's runs on the work of this project, so what you checked yourself is all the checking there is."
        : `Then it runs the project's ${done.gates.length === 1 ? "gate" : "gates"} on the result: ${done.gates.join(", ")}.`;
  return [
    `Submitted: branch ${done.branch} at ${sha(done.head)}, to go into ${done.target}.${done.replaced ? " Your earlier submission, which had no outcome yet, is withdrawn." : ""}`,
    `tropero now checks ${lane}that it joins ${done.target} without conflicts. ${gates}`,
    "End your turn now. Add no commits to the branch until tropero tells you the outcome or your Manager asks for a change; after a change, call submit_work again, which replaces this submission.",
  ].join("\n");
}

/** Một lần nộp đã có quyết định đang ở đâu, nói với người đã quyết. `you`: người đọc là người dùng, không phải Manager. */
export function describeLanding(landing: Landing, work: { handle: string; branch: string }, you: boolean): string {
  switch (landing.state) {
    case "integrated":
      return (
        `Integrated: ${landing.target} is now at ${sha(landing.commit)}, ${landing.merged ? `a merge commit tropero made of ${work.branch} at ${sha(landing.head)}` : `the head of ${work.branch}`}; tropero checked that ${sha(landing.head)} is an ancestor of ${landing.target}.` +
        (landing.checkout ? ` The checkout at ${landing.checkout} was fast-forwarded with it.` : "") +
        ` ${work.handle} has been told.${you ? "" : ` Its assignment is still open: call end_work when there is nothing more for it to do.`}`
      );
    case "approval":
      return landing.why === "user"
        ? you
          ? `Recorded. Item ${landing.approval} of "tropero inbox" now asks for your approval of this integration.`
          : `Decision recorded. This integration also needs the user's approval, so tropero has asked the user (item ${landing.approval} of "tropero inbox") and ${landing.target} has not moved yet. A work report tells you when it is integrated, or that the user declined. There is nothing more for you to do about it now.`
        : `${you ? "Approved, but" : "Decision recorded, but"} ${landing.target} has not moved: it is checked out in a directory with changes that are not committed, and tropero never moves a branch under files someone is working on. ${you ? `Item ${landing.approval} of "tropero inbox" lists them.` : `The user has been asked to commit or put them aside (item ${landing.approval} of "tropero inbox").`} tropero integrates on its own once that checkout is clean${you ? "." : "; a work report tells you."}`;
    case "rechecking":
      return `${you ? "Approved." : "Decision recorded."} ${landing.target} has moved since tropero checked this submission, so tropero is checking it again on ${landing.target} as it is now. If it passes, tropero integrates it without asking again; if not, it goes back to ${work.handle}. ${you ? '"tropero status" shows which.' : "A work report tells you which."}`;
    case "returned":
      return `Not integrated: the submission went back to ${work.handle} (${landing.reason}). ${work.handle} has been told what to fix and will submit again.`;
    case "halted":
      return `Not integrated yet: the user halted ${work.handle} before ${landing.target} was moved, and nothing of its work moves while it is halted. ${you ? `Your approval stands: tropero integrates it once you run "tropero resume ${work.handle}".` : `Your decision stands: tropero integrates it once the user resumes ${work.handle}, and a work report tells you the outcome.`}`;
    case "failed":
      return `Not integrated yet: Git reported an error (${landing.reason}). ${you ? "Your approval" : "Your decision"} stands and tropero tries again on its own${you ? "." : "; a work report tells you the outcome."}`;
  }
}

/** Câu trả lời của `integrate_branch`. */
export function describeIntegration(done: Integration): string {
  return describeLanding(done.landing, done, false);
}

/** Câu trả lời của `stop_lead`. */
export function describeWorkStop(done: { handle: string; stopped: string[]; failed: string[] }): ToolResult {
  const lines = [
    `Stopped the work of ${done.handle}: the turn it was in is cancelled${done.stopped.length > 0 ? `, and ${plural(done.stopped.length, "agent", "agents")} in its tree ${done.stopped.length === 1 ? "was" : "were"} stopped (${done.stopped.join(", ")})` : "; it had no agents at work"}.`,
    ...(done.failed.length > 0 ? [`Still running, because the agent host would not stop them: ${done.failed.join(", ")}. Call stop_lead again in a moment.`] : []),
    `${done.handle} has been told, and does nothing more until you write to it with message_staff or the user speaks to it. Its assignment, its worktree and its branch are unchanged; to end the work for good, call end_work.`,
  ];
  return done.failed.length > 0 ? { isError: true, text: lines.join("\n") } : { text: lines.join("\n") };
}

/** Câu trả lời của `end_work`: ghế đã đóng, và worktree của nó ra sao. */
export function describeWorkEnd(end: WorkEnd): string {
  const closed = `Ended the work "${end.title}": ${end.handle} is closed.`;
  const outcome = end.outcome;
  switch (outcome.state) {
    case "removed":
      return outcome.keptRef
        ? `${closed} Its worktree is removed. Branch ${end.branch} had commits that are not in ${end.target ?? "any other branch"}: they are kept under ${outcome.keptRef}, and the branch itself is deleted.`
        : `${closed} Its worktree is removed and branch ${end.branch} is deleted: every commit of it is in ${end.target ?? "the target branch"}.`;
    case "approval":
      return `${closed} Its worktree holds ${plural(outcome.losing.length, "thing", "things")} that would be lost with it (files that are not committed), so tropero has not removed it and has asked the user (item ${outcome.approval} of "tropero inbox"). There is nothing more for you to do about it; until the user decides, it still counts as open work in this project.`;
    case "kept":
      return `${closed} The user chose to keep its worktree and branch ${end.branch}; tropero does not touch them again.`;
    case "busy":
      return `${closed} tropero removes its worktree as soon as the sessions of its finished agents have closed (${outcome.sessions.join(", ")}); there is nothing more for you to do about it.`;
    case "failed":
      return `${closed} Its worktree could not be removed yet (${outcome.reason}). tropero tries again on its own; there is nothing more for you to do about it.`;
  }
}

// Câu trả lời cho người sau một việc họ vừa làm trên hàng chờ. Dòng lệnh và mọi giao diện khác in đúng các câu này (D123).

/** Kết cục của `tropero approve` hay `tropero deny`. `reason`: người có kèm lý do khi từ chối không. */
export function describeDecision(done: Decision, said: { reason: boolean }): string {
  if (done.kind === "request") {
    const told = said.reason ? "your reason, in your words" : "that you refused, with no reason given";
    // Mục tropero tự đặt cho một sự kiện từ ngoài (D115) không có phiên nào chờ kết cục.
    if (done.state === "denied") return `Denied item ${done.id}: ${done.what} does not happen.${done.askedBy === null ? "" : ` ${done.askedBy} is told ${told}.`}`;
    if (done.state === "running") {
      return `Approved item ${done.id}: tropero is ${done.what}, and it is taking a while. ${done.askedBy === null ? "" : `${done.askedBy} is told when it ends; `}"tropero approve ${done.id}" prints the outcome once there is one.`;
    }
    return `Approved item ${done.id}. ${done.state === "done" ? "" : "It was not done. "}${done.outcome ?? ""}`.trimEnd();
  }
  if (done.kind === "integrate") {
    return done.approved
      ? describeLanding(done.landing, done.work, true)
      : `Denied item ${done.id}: ${done.what} does not happen. ${done.work.handle} and its Manager are told that you declined${said.reason ? ", but not your reason" : ""}; tell the Manager what you want changed.`;
  }
  if (!done.approved) return `Denied item ${done.id}: ${done.what} and its branch stay as they are, and tropero does not touch them again.`;
  const kept = done.outcome.state === "removed" && done.outcome.keptRef ? ` Its commits that were in no other branch are kept under ${done.outcome.keptRef}.` : "";
  return `Approved item ${done.id}: ${done.what} is removed, with the files that existed only there.${kept}`;
}

/** Kết cục của `tropero answer`: trả lời thay chủ của một agent, hoặc trả lời một ghế đã hỏi người. */
export function describeAnswer(done: { handle: string; owner: string | null; closed?: number }): string {
  if (done.closed) return `Answer sent to ${done.handle}: it reads it at the start of its next turn. ${done.closed === 1 ? "Its question is" : `Its ${done.closed} questions are`} closed.`;
  return `Answer sent. ${done.handle} continues its task${done.owner ? `; ${done.owner} is told that you answered` : ""}.`;
}

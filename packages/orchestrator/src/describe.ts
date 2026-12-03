import { isTroperoError, type ToolResult } from "@tropero/core";
import { describeLane } from "./lanes.ts";
import { describeAge, quoteAgentText, truncateMiddle } from "./messages.ts";
import type { AgentState, AgentView, Delegation, StopReport } from "./types.ts";

// Câu trả lời của tool, viết cho agent đọc: chuyện gì vừa xảy ra và nên làm gì tiếp.

/** Biên nhận của một lần giao việc. */
export function describeDelegation(delegation: Delegation, title: string): string {
  const lines = [
    `Accepted: ${delegation.handle} (${delegation.definition} on ${delegation.provider}${delegation.thinking ? `, reasoning ${delegation.thinking}` : ""}) is now working on "${title}".`,
    "Its result will arrive in this conversation as a message when it finishes. Do not poll or wait in a loop: delegate more work, continue with something else, or end your turn.",
  ];
  if (delegation.writes) {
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

const STATE_NOTES: Record<AgentState, string> = {
  working: "working",
  waiting: "waiting for the agents it started",
  blocked: "paused, waiting for your answer",
  settling: "finished; its result is about to be delivered",
  lost: "lost; a failure report is about to be delivered",
  unknown: "unknown; the agent host is unreachable",
};

/** Ví dụ một dòng: `- scout-3 (scout) "Map the auth module": working, 2m`. */
export function describeAgents(agents: AgentView[]): string {
  if (agents.length === 0) return "No agents are working for you.";
  const lines = agents.map((agent) => {
    const question = agent.question ? `\n  Its question: ${quoteAgentText(truncateMiddle(agent.question.replaceAll(/\s+/g, " "), 300))}` : "";
    return `- ${agent.handle} (${agent.definition ?? "agent"}) "${agent.title}": ${STATE_NOTES[agent.state]}, ${describeAge(agent.ageMs)}${question}`;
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

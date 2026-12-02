import { TroperoError, type ToolDefinition } from "@tropero/core";

const TITLE_MAX = 80;
const AGENT_PARAM = { type: "string", description: 'Handle of one of your agents, for example "scout-1".' } as const;
const FILES_PARAM = {
  type: "array",
  items: { type: "string" },
  maxItems: 20,
  description:
    'Files and earlier results the agent should start from: file paths, or result refs such as "result:scout-1#4". A result is handed over in full; do not retype it in the task.',
} as const;
const EVIDENCE_PARAMS = {
  ref: { type: "string", description: 'A result ref, for example "result:scout-1#4".' },
  offset: { type: "integer", minimum: 0, description: "Line to start from. Default 0." },
  limit: { type: "integer", minimum: 1, maximum: 200, description: "How many lines to return. Default 200." },
} as const;
const READ_EVIDENCE = {
  name: "read_evidence",
  description:
    "Read the full report behind a result ref, in pages of lines. Works after the agent that wrote it is gone. Use it when a result was shortened, or to read a result attached to your task.",
  inputSchema: { type: "object", additionalProperties: false, required: ["ref"], properties: EVIDENCE_PARAMS },
} as const;

export function delegateTool(roster: string, maxActive: number): ToolDefinition {
  return {
    name: "delegate_agent",
    description:
      "Start a separate agent on a task. Returns as soon as the agent is accepted; its result arrives later as a message in this conversation, so never poll for it. " +
      "The agent has its own context and sees only `task`, not this conversation. " +
      `At most ${maxActive} of your agents can work at once.\n\nAvailable agents:\n${roster}`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent", "title", "task"],
      properties: {
        agent: { type: "string", description: "Name of the agent to start, from the list of available agents." },
        title: { type: "string", description: "Short label for this task, 3 to 8 words. Shown in agent lists and on the result." },
        task: {
          type: "string",
          description:
            "The complete assignment. State the goal, the context the agent needs (paths, decisions already made, constraints), what counts as done, and what the final report must contain.",
        },
        files: FILES_PARAM,
      },
    },
  };
}

/** Tool của một phiên có agent con. */
export const OWNER_TOOLS: ToolDefinition[] = [
  {
    name: "list_agents",
    description:
      "List your agents: those working, those waiting for your answer, and those whose result is about to be delivered. Results arrive on their own; use this only to check what is still running.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "reply_agent",
    description:
      "Answer the question one of your agents asked. The agent is paused until you answer, then continues the same task with your answer. Its result still arrives later as a message.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent", "answer"],
      properties: {
        agent: AGENT_PARAM,
        answer: { type: "string", description: "The answer, self-contained. The agent sees its question and this text, not your conversation." },
      },
    },
  },
  {
    name: "steer_agent",
    description:
      "Send guidance to an agent that is working, without restarting it. The agent reads it at its next step and keeps its task. Use it for a correction or a new fact; to replace the task use interrupt_agent, and to answer a question use reply_agent.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent", "message"],
      properties: { agent: AGENT_PARAM, message: { type: "string", description: "The guidance, self-contained." } },
    },
  },
  {
    name: "interrupt_agent",
    description:
      "Make an agent drop what it is doing and start a different task in the same session, keeping what it has learned. Exactly one result arrives, for the new task. Work the agent left half-done stays as it is.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent", "task"],
      properties: {
        agent: AGENT_PARAM,
        title: { type: "string", description: "Short label for the new task. Defaults to the previous label." },
        task: { type: "string", description: "The complete new assignment, written like the task of delegate_agent." },
        files: FILES_PARAM,
      },
    },
  },
  {
    name: "resume_agent",
    description:
      "Bring back an agent that already delivered a result and give it a follow-up task in the same session, so it keeps everything it learned. Works only with a result of one of your own agents that completed or that you stopped. Returns at once; the new result arrives later as a message.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["session", "task"],
      properties: {
        session: { type: "string", description: 'The result ref of the agent to continue, for example "result:scout-1#4".' },
        title: { type: "string", description: "Short label for the follow-up task. Defaults to the previous label." },
        task: { type: "string", description: "The follow-up assignment. The agent remembers its earlier work; say what is new." },
        files: FILES_PARAM,
      },
    },
  },
  {
    name: "stop_agent",
    description:
      "Stop one of your agents for good, together with any agents it started. No result is delivered for a stopped agent; this call reports what it had said last. Changes it already made to files stay as they are.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent"],
      properties: { agent: AGENT_PARAM, reason: { type: "string", description: "Why it is being stopped, in a few words. Kept in the record." } },
    },
  },
  {
    name: "inspect_agent",
    description:
      "Show what one of your agents is doing right now: its state, its task, any question it is waiting on, and its latest message and tool calls. Does not disturb the agent.",
    inputSchema: { type: "object", additionalProperties: false, required: ["agent"], properties: { agent: AGENT_PARAM } },
  },
  {
    name: "read_agent_transcript",
    description:
      "Read the most recent steps of one of your agents: its messages and the names of the tools it called, oldest first. Also works after the agent has finished. Long entries are shortened.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent"],
      properties: {
        agent: AGENT_PARAM,
        limit: { type: "integer", minimum: 1, maximum: 200, description: "How many of the latest entries to return. Default 30." },
      },
    },
  },
  READ_EVIDENCE,
];

/** Tool của một agent có chủ. */
export const AGENT_TOOLS: ToolDefinition[] = [
  {
    name: "report_result",
    description:
      "Deliver your final report to your owner and finish your task. Call it exactly once, as your LAST action, when the work is done or when you have established that you cannot complete it. Your plain-text messages are NOT delivered to your owner; only `report` is. End your turn right after this call.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ticket", "status", "report"],
      properties: {
        ticket: { type: "string", description: "The ticket of your current task, given in the message that assigned it." },
        status: { type: "string", enum: ["completed", "failed"], description: '"completed" when the task is done; "failed" when you could not complete it.' },
        report: {
          type: "string",
          description: "The complete, self-contained report: what you found or changed, the evidence (file paths, commands, output), and anything left unfinished or unverified.",
        },
      },
    },
  },
  {
    name: "await_owner",
    description:
      "Ask your owner one question when you are blocked on a decision that is theirs to make. The question is recorded and this call returns at once WITHOUT the answer: end your turn immediately after calling it and do not call any other tool. The answer arrives later as a new message, and you continue your task then. " +
      "Do not use it for things you can decide or look up yourself.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: {
        question: {
          type: "string",
          description: "One self-contained question: what you need decided, the options you see, and what you would do by default. Your owner cannot see your work.",
        },
      },
    },
  },
  {
    name: "notify_owner",
    description:
      "Send your owner a short one-way note while you keep working, for something they must know before you finish. You get no reply. Use it rarely; results go in report_result.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["message"],
      properties: { message: { type: "string", description: "The note, self-contained." } },
    },
  },
  READ_EVIDENCE,
  {
    name: "attach_handoff",
    description:
      "Choose which results travel with your report, so your owner can read them or pass them on without you copying their text. Each call replaces the previous choice; an empty list clears it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["results"],
      properties: { results: { type: "array", items: { type: "string" }, maxItems: 10, description: 'Result refs you were given, for example ["result:scout-1#4"].' } },
    },
  },
];

/** Đọc một tham số chuỗi bắt buộc; lỗi nêu đúng tên trường để agent tự sửa. */
export function requireText(input: Record<string, unknown>, tool: string, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: `"${field}" is required and must be a non-empty string.` });
  }
  return value.trim();
}

export function optionalText(input: Record<string, unknown>, field: string): string | undefined {
  const value = input[field];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Ví dụ `"  Map   the auth module "` → `"Map the auth module"`, tối đa 80 ký tự. */
export function cleanTitle(title: string): string {
  return title.replaceAll(/\s+/g, " ").trim().slice(0, TITLE_MAX);
}

export function parseLimit(input: Record<string, unknown>, tool: string, fallback: number, max: number): number {
  const value = input.limit;
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: `"limit" must be a whole number from 1 to ${max}.` });
  }
  return Math.min(value, max);
}

/** Đọc một danh sách chuỗi tuỳ chọn, ví dụ `files`. Sai kiểu thì báo đúng tên trường. */
export function optionalList(input: Record<string, unknown>, tool: string, field: string, max: number): string[] {
  const value = input[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: `"${field}" must be a list of non-empty strings.` });
  }
  if (value.length > max) {
    throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: `"${field}" takes at most ${max} entries; you passed ${value.length}.` });
  }
  return (value as string[]).map((item) => item.trim());
}

/** Đọc một số nguyên không âm tuỳ chọn, ví dụ `offset`. */
export function optionalCount(input: Record<string, unknown>, tool: string, field: string, fallback: number, max: number): number {
  const value = input[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: `"${field}" must be a whole number, 0 or more.` });
  }
  return Math.min(value, max);
}

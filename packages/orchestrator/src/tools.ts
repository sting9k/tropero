import { TroperoError, type ToolDefinition } from "@tropero/core";
import { AGENT_OUTCOMES, type AgentOutcome, type CriterionClaim, type CriterionStatus } from "@tropero/ledger";

const TITLE_MAX = 80;
const AGENT_PARAM = { type: "string", description: 'Handle of one of your agents, for example "scout-1".' } as const;
const FILES_PARAM = {
  type: "array",
  items: { type: "string" },
  maxItems: 20,
  description:
    'Files and earlier results the agent should start from: file paths, or result refs such as "result:scout-1#4". Do not retype a result in the task.',
} as const;
const EVIDENCE_PARAMS = {
  ref: { type: "string", description: 'A result ref such as "result:scout-1#4", or the ref of the user\'s messages attached to your task, such as "intent:3".' },
  offset: { type: "integer", minimum: 0, description: "Line to start from. Default 0." },
  limit: { type: "integer", minimum: 1, maximum: 200, description: "How many lines to return. Default 200." },
} as const;
/** Phần có cấu trúc của mọi lời giao: tiêu chí nhận, ràng buộc, làn ghi. Dùng chung cho giao mới, đổi việc và tiếp tục. */
const TERMS_PARAMS = {
  acceptance: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    maxItems: 8,
    description:
      'What must be true for the task to count as done: 1 to 8 statements that can each be checked, for example "npm test passes" or "The report lists every caller of parseConfig with file and line". The agent must answer each one with evidence, and is never allowed to change them.',
  },
  constraints: {
    type: "array",
    items: { type: "string" },
    maxItems: 8,
    description:
      'What the agent must not do or change, for example "Do not change the public API" or "Do not commit". Include every limit the user set, in the user\'s words, and anything the user wants to approve first. They also bind every agent this agent starts.',
  },
  writes: {
    type: "array",
    items: { type: "string" },
    maxItems: 20,
    description:
      'The lane of an agent that changes files: the files or directories it may change, relative to the working directory, for example ["src/auth", "test/auth"]. No two running agents in the same directory may hold overlapping lanes. Leave it out for an agent that only reads; a writing agent without a lane holds all that you may change yourself.',
  },
} as const;
/** Cùng hình dạng, không lặp lại lời mô tả: tool đổi việc và tool tiếp tục luôn đi cùng `delegate_agent`. */
const SAME = "As in delegate_agent.";
const RETASK_PARAMS = {
  acceptance: { ...TERMS_PARAMS.acceptance, description: SAME },
  constraints: { ...TERMS_PARAMS.constraints, description: SAME },
  writes: { ...TERMS_PARAMS.writes, description: SAME },
  files: { ...FILES_PARAM, description: SAME },
} as const;
const CRITERION_STATUSES: readonly CriterionStatus[] = ["met", "not_met", "not_checked"];

const READ_EVIDENCE = {
  name: "read_evidence",
  description:
    "Read the full text behind a ref, in pages of lines: an agent's report with its answers to the acceptance criteria, or the user's messages attached to a task. Works after the agent that wrote it is gone. Use it when something was shortened, or to read a result attached to your task.",
  inputSchema: { type: "object", additionalProperties: false, required: ["ref"], properties: EVIDENCE_PARAMS },
} as const;

/**
 * `models`: các model được chọn cho từng lần giao (D52); rỗng thì lược đồ không có `model` và `thinking`.
 * `isolation`: thư mục của người gọi nằm trong một repo Git, nên agent có thể được cho worktree riêng (D78).
 */
export function delegateTool(roster: string, maxActive: number, models: readonly string[], isolation = false, candidates = 1): ToolDefinition {
  return {
    name: "delegate_agent",
    description:
      "Start a separate agent on a task. Returns as soon as the agent is accepted; its result arrives later as a message in this conversation, so never poll for it. " +
      "The agent has its own context: it sees `task`, the criteria and limits you give here, and the user's recent messages, which tropero attaches unchanged. It does not see this conversation. " +
      "Each agent starts from nothing, so use this for work that is separable and large enough to be worth explaining. " +
      `At most ${maxActive} of your agents can work at once.\n\nAgent types:\n${roster}`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent_type", "title", "task", "acceptance"],
      properties: {
        agent_type: { type: "string", description: 'Which kind of agent to start: a name from the list of agent types, for example "scout".' },
        title: { type: "string", description: "Short label for this task, 3 to 8 words. Shown in agent lists and on the result." },
        task: {
          type: "string",
          description:
            "The assignment in your own words: the goal and why it matters, the context the agent needs (paths, decisions already made, what was tried), and what to do when it is unsure. Do not retype the user's request, which is attached for you; do put the user's limits in `constraints`.",
        },
        ...TERMS_PARAMS,
        files: FILES_PARAM,
        ...(isolation
          ? {
              isolation: {
                type: "string",
                enum: ["worktree"],
                description:
                  "Give the agent a Git worktree of its own, on a branch of its own that starts from the commit your directory is at. Your uncommitted changes are not in it. It cannot disturb your files or another agent's, so it may be given a lane that another agent holds; tropero reads its branch when it reports and tells you which files it changed and which of them are outside its lane. Nothing reaches your directory until you merge that branch. Leave it out to start the agent in your own directory.",
              },
            }
          : {}),
        ...(isolation && candidates > 1
          ? {
              candidates: {
                type: "integer",
                minimum: 2,
                maximum: candidates,
                description:
                  "Start this many agents on the same task instead of one, each in a worktree of its own, and get one comparison instead of their separate results: tropero runs the commands the user declared for the project on what each commits, and lists those that pass. " +
                  "Every candidate costs a full agent, so use it only where a second attempt is worth that: a hard change with more than one sound approach. Refused when the project declares no required command.",
              },
            }
          : {}),
        ...(models.length > 0
          ? {
              model: { type: "string", enum: [...models], description: "Run this agent on this model instead of its type's own. Leave it out unless the task calls for a particular model." },
              thinking: {
                type: "string",
                description: 'Reasoning effort for this agent, for example "high". The levels depend on the model: one it does not have is refused, with the list of those it has. Leave it out unless the task needs more or less reasoning than its type gives it.',
              },
            }
          : {}),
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
      "Answer the question one of your agents asked. The agent is paused until you answer, then continues the same task with your answer. Its result still arrives later as a message. An answer alone never changes the agent's lane or its criteria.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["agent", "answer"],
      properties: {
        agent: AGENT_PARAM,
        answer: { type: "string", description: "The answer, self-contained. The agent sees its question and this text, not your conversation." },
        writes: {
          type: "array",
          items: { type: "string" },
          maxItems: 20,
          description: "Only when your answer lets the agent change files outside its lane: its whole new lane, which replaces the old one. Leave it out to keep the lane as it is.",
        },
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
      required: ["agent", "task", "acceptance"],
      properties: {
        agent: AGENT_PARAM,
        title: { type: "string", description: "Short label for the new task. Defaults to the previous label." },
        task: { type: "string", description: "The complete new assignment, written like the task of delegate_agent." },
        ...RETASK_PARAMS,
      },
    },
  },
  {
    name: "resume_agent",
    description:
      "Bring back an agent that already delivered a result and give it a follow-up task in the same session, so it keeps everything it learned. Works only with a result of one of your own agents that reported by itself (completed, partial or not_done), or that was stopped by you, by the user or at the tree's token limit. Returns at once; the new result arrives later as a message.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ref", "task", "acceptance"],
      properties: {
        ref: { type: "string", description: 'The result ref of the agent to continue, for example "result:scout-1#4".' },
        title: { type: "string", description: "Short label for the follow-up task. Defaults to the previous label." },
        task: { type: "string", description: "The follow-up assignment. The agent remembers its earlier work; say what is new." },
        ...RETASK_PARAMS,
      },
    },
  },
  {
    name: "stop_agent",
    description:
      "Stop one of your agents now, together with any agents it started. No result message arrives for a stopped agent; this call returns what it had said last and a ref that resume_agent can continue. Changes it already made to files stay as they are.",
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
      "Read the most recent steps of one of your agents: what was sent to it, what it wrote, and the names of the tools it called, oldest first. Also works after the agent has finished. Long entries are shortened.",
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
      "Deliver your final report to your owner and finish your task. Call it as your LAST action, when the work is done or when you have established that you cannot complete it. Your plain-text messages are NOT delivered to your owner; only this call is. If it is refused, fix what the error lists and call it again. End your turn right after it is accepted.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ticket", "status", "criteria", "gaps", "report"],
      properties: {
        ticket: { type: "string", description: "The ticket of your current task, given in the message that assigned it." },
        status: {
          type: "string",
          enum: [...AGENT_OUTCOMES],
          description:
            '"completed": every acceptance criterion is met and you observed it. "partial": part of the work stands; criteria and gaps say what does not. "not_done": you could not do the task. All three are valid endings.',
        },
        criteria: {
          type: "array",
          maxItems: 8,
          description: 'One entry for every acceptance criterion of your task, by its id ("A1", "A2", ...).',
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "status"],
            properties: {
              id: { type: "string", description: 'The id of the criterion, for example "A1".' },
              status: { type: "string", enum: [...CRITERION_STATUSES], description: '"met" only if you observed it; "not_met" if it is not true; "not_checked" if you did not check.' },
              evidence: {
                type: "string",
                description:
                  'What you observed yourself: file and lines, or the command and its output. If you rely on one of your own agents, give its result ref and what you checked of it. Required for "met". For "not_met" or "not_checked", say why.',
              },
            },
          },
        },
        gaps: { type: "string", description: 'What you left undone, did not verify, or did differently from the task. Write "none" if there is nothing.' },
        report: {
          type: "string",
          description: "The self-contained report. Start with the outcome in one or two sentences, then the details your owner needs. Do not repeat the evidence already given under criteria.",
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
      "Choose which results travel with your report, so your owner can read them or pass them on without you copying their text. Use it when your report relies on a result your owner may need to read in full. Each call replaces the previous choice; an empty list clears it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["results"],
      properties: { results: { type: "array", items: { type: "string" }, maxItems: 10, description: 'Result refs you were given, for example ["result:scout-1#4"].' } },
    },
  },
];

const STAFF_PARAM = { type: "string", description: "Name of a session you supervise, for example lead-2." } as const;

/** Tool giám sát của Manager và Chief (D60): đọc sổ cái trước, transcript sau. */
export const LIST_STAFF: ToolDefinition = {
  name: "list_staff",
  description:
    "List the sessions you supervise, one line each: what it is, where it works, whether it is in a turn, how many agents it has open, and what is waiting around it. " +
    "A Lead that has work from a Manager is shown with that work, its branch and where its latest submission stands. " +
    "It reads tropero's records only.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
};

export const INSPECT_STAFF: ToolDefinition = {
  name: "inspect_staff",
  description:
    "Show what tropero has on record for one session you supervise: what the user said to it, word for word; its agents with their tasks and states; its latest results, by ref; the tokens used; and what is waiting. " +
    "For a Lead that has work from a Manager, also that work as it was written, its latest submissions, and what each of the user's commands said about the latest one checked. " +
    "With `agent`, show one task as it was written: the task text, the acceptance criteria, the constraints and the lane. " +
    "Compare what the user asked for with what is being delegated: that is where a request gets lost. " +
    "These are tropero's own records, not the session's account of itself.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["staff"],
    properties: { staff: STAFF_PARAM, agent: { type: "string", description: "Name of one agent in that session's tree, for example scout-3. Leave out for the overview." } },
  },
};

export const READ_STAFF_TRANSCRIPT: ToolDefinition = {
  name: "read_staff_transcript",
  description:
    "Read the most recent steps of one session you supervise: what was said to it, what it wrote, and the names of the tools it called, oldest first. " +
    "Start with inspect_staff: the records are shorter, and the user's words in them are copied by tropero rather than retold by the session. Read the transcript when the records do not explain what the session is doing. " +
    "Long entries are shortened.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["staff"],
    properties: { staff: STAFF_PARAM, limit: { type: "integer", minimum: 1, maximum: 200, description: "How many of the latest entries to return. Default 30." } },
  },
};

/** `read_evidence` như ghế giám sát thấy nó: tham chiếu của nó tới từ `inspect_staff`, không từ kết quả nó nhận. */
export const STAFF_EVIDENCE: ToolDefinition = {
  ...READ_EVIDENCE,
  description:
    "Read the full text behind a ref that inspect_staff showed you, in pages of lines: an agent's report with its answers to the acceptance criteria, or the user's messages to a session you supervise. Works after the agent that wrote it is gone.",
  inputSchema: {
    ...READ_EVIDENCE.inputSchema,
    properties: {
      ...EVIDENCE_PARAMS,
      ref: { type: "string", description: 'A ref exactly as inspect_staff shows it: a result ref such as "result:scout-1#4", or the ref of the user\'s messages to a session you supervise, such as "intent:3".' },
    },
  },
};

/** Tool giao việc của Manager (D77). `maxOpen`: số phân công một dự án được mở cùng lúc (D82). */
export function delegateWorkTool(maxOpen: number): ToolDefinition {
  return {
    name: "delegate_work",
    description:
      "Give one piece of the work the user asked you for to a new Lead. The Lead gets a Git worktree and a branch of its own, started from the branch your directory has checked out, which is the target branch its work goes into; it plans the work and runs its own agents. " +
      "Returns at once; the Lead opens when its worktree is ready. tropero attaches what the user said to you, word for word, so the Lead reads the request as the user wrote it: in `goal`, write only what those words do not say. " +
      "Use it only for work the user asked for: it is refused when the user has said nothing to you. " +
      "tropero writes to you when the Lead's work needs your decision; there is nothing to wait for. " +
      `At most ${maxOpen} pieces of work can be open in this project at once.`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "goal", "acceptance"],
      properties: {
        title: { type: "string", description: "Short label for this piece of work, 3 to 8 words. It also names the branch." },
        goal: {
          type: "string",
          description:
            "Which part of the user's request is this Lead's, and what it needs to know that the user's words do not say: where the code is, decisions already made, how its part meets the parts of other Leads. Do not retype the user's request; do put the user's limits in `constraints`.",
        },
        acceptance: {
          ...TERMS_PARAMS.acceptance,
          description:
            'What must be true for this piece of work to count as done: 1 to 8 statements that can each be checked, for example "npm test passes" or "The retry count is read from config". Take them from what the user asked for. The Lead must answer each one with evidence, and can never change them.',
        },
        constraints: {
          ...TERMS_PARAMS.constraints,
          description: 'What the Lead and its agents must not do or change, for example "Do not change the public API"; tropero puts them into every task the Lead delegates. Include every limit the user set, in the user\'s words, and anything the user wants to approve first.',
        },
        writes: {
          ...TERMS_PARAMS.writes,
          description:
            'The files or directories this Lead and its agents may change, relative to your working directory, for example ["src/auth", "test/auth"]. tropero sends back a branch that changes anything else, and the lane cannot be widened later. Give Leads that work at the same time lanes that do not overlap, so that their branches do not collide. Leave it out to let the Lead change anything.',
        },
      },
    },
  };
}

export const STOP_LEAD: ToolDefinition = {
  name: "stop_lead",
  description:
    "Stop the work of one Lead you gave work to: every agent in its tree is stopped, and the turn the Lead is in is cancelled. Its assignment, its worktree and its branch stay as they are. " +
    "The Lead goes on only when someone speaks to it: you with message_staff, or the user. Use it when the work must not go on as it is going, for example because the user changed the request. To end the work for good, use end_work.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["staff"],
    properties: { staff: STAFF_PARAM, reason: { type: "string", description: "Why, in one sentence. The Lead and its agents are told." } },
  },
};

export const END_WORK: ToolDefinition = {
  name: "end_work",
  description:
    "End a piece of work you delegated: its Lead is closed for good and tropero removes its worktree. " +
    "Commits on its branch that were not integrated are kept under a Git ref, which the result names. Files in the worktree that are not committed would be lost, so when there are any tropero asks the user before removing it. " +
    "It is refused while agents of that Lead are still working: stop them with stop_lead first. Use it when the branch has been integrated, or when the user no longer wants the work.",
  inputSchema: { type: "object", additionalProperties: false, required: ["staff"], properties: { staff: STAFF_PARAM } },
};

/** Quyết định tích hợp của Manager (D75). `head` buộc quyết định vào đúng commit mà báo cáo đã nói tới. */
export const INTEGRATE_BRANCH: ToolDefinition = {
  name: "integrate_branch",
  description:
    "Decide that the branch a Lead submitted goes into the target branch. Use it only for a submission that a work report told you has passed tropero's checks, and only after you compared what the user asked for, and each acceptance criterion, with the evidence: the report says what tropero measured and where the submitted files are; inspect_staff and read_evidence show what the Lead delegated and what its agents reported. The Lead's account and its agents' results are claims, not evidence. " +
    "tropero then moves the target branch itself, or asks the user first where the project requires that.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["staff", "head"],
    properties: {
      staff: STAFF_PARAM,
      head: { type: "string", description: "The commit the work report named as submitted, in full. A decision is about that exact commit: when the Lead has submitted again since, the call is refused." },
    },
  },
};

/** Tool nộp việc của một Lead mang phân công (D75). Lời khai theo đúng khuôn của `report_result`. */
export const SUBMIT_WORK: ToolDefinition = {
  name: "submit_work",
  description:
    "Hand in the branch of your assignment so that it can go into its target branch. Call it when the work is committed and you have checked every acceptance criterion of the assignment yourself. " +
    "It is refused while files in your worktree are not committed. It returns at once. tropero then checks the branch on its own: that it changed only files in your lane, that it joins the target branch without conflicts, and that the commands the user declared for the project pass on the result. " +
    "What comes of it arrives later, as a [tropero] message that starts a new turn: what to fix before you submit again, a request from your Manager, or that the branch was integrated.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["criteria", "gaps"],
    properties: {
      criteria: {
        type: "array",
        maxItems: 8,
        description: 'One entry for every acceptance criterion of your assignment, by its id ("A1", "A2", ...).',
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "status"],
          properties: {
            id: { type: "string", description: 'The id of the criterion, for example "A1".' },
            status: { type: "string", enum: [...CRITERION_STATUSES], description: '"met" only if you observed it; "not_met" if it is not true; "not_checked" if you did not check.' },
            evidence: {
              type: "string",
              description:
                'What shows it, so that your Manager can check it without asking you: the commit and file, the command and its output, or the result ref of the agent that did it and what you checked of that result. Required for "met". For "not_met" or "not_checked", say why.',
            },
          },
        },
      },
      gaps: { type: "string", description: 'What the branch leaves undone, what you did not verify, and what differs from the assignment. Write "none" if there is nothing.' },
    },
  },
};

const MAIL_TIMING =
  "a reply, if any, arrives later in a [tropero] message and starts a turn of yours. If you cannot go on without it, end your turn and say what you are waiting for; do not check for it in a loop, and do not send a message only to acknowledge one.";

/** Thư hướng lên (D59): tới cấp trên hiện tại của ghế, nên không có tham số người nhận. */
export const MESSAGE_SUPERVISOR: ToolDefinition = {
  name: "message_supervisor",
  description:
    "Send a message to the session that supervises you now: for a Lead, the Manager of its project, or the Chief if the project has none; for a Manager, the Chief. The tool's result names who received it. " +
    "That session can already read what the user said to you, what you delegated and what came back, so do not report progress. Write what it cannot see there and needs: " +
    "a decision that affects other sessions, work of yours that may collide with theirs, or your answer to a message from it. " +
    `It reads the message at the start of its next turn; ${MAIL_TIMING}`,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["message"],
    properties: { message: { type: "string", description: "The message, self-contained: its reader has none of this conversation." } },
  },
};

/** Thư hướng xuống (D59): chỉ tới cấp dưới trực tiếp. */
export const MESSAGE_STAFF: ToolDefinition = {
  name: "message_staff",
  description:
    "Send a message to one session you supervise. It arrives as information from another session of the same user, not as an order: " +
    "that session follows what the user asked of it and weighs what you write against that. So say what you observed, what you suggest and why. " +
    `It reads the message at the start of its next turn; ${MAIL_TIMING}`,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["staff", "message"],
    properties: { staff: STAFF_PARAM, message: { type: "string", description: "The message, self-contained: its reader has none of this conversation." } },
  },
};

/** Kênh từ một ghế giám sát tới người (D104). */
export const ASK_USER: ToolDefinition = {
  name: "ask_user",
  description:
    "Ask the user something only they can decide, when they are not reading this session. " +
    "The question goes to their inbox and they are reminded until they answer; the answer reaches you as a message, in their own words.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["question"],
    properties: {
      question: { type: "string", description: "One self-contained question, read in a terminal without this conversation: what to decide, the options, what waits on it." },
    },
  },
};

/** Bản đọc môi trường của Chief (D98): cùng bảng với `tropero status --environment`. */
export const LIST_ENVIRONMENT: ToolDefinition = {
  name: "list_environment",
  description:
    "Show the projects that the agent host or tropero knows on this machine, and no other folder: for each its folder, whether it is a Git repository, whether the user trusted it, the sessions of tropero open in it (also those you do not supervise), " +
    "and work a Manager gave there that no open Manager holds. Then what is waiting for the user, and today's tokens against the daily limit. " +
    "The user sees the same with `tropero status --environment`.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: { filter: { type: "string", description: "Part of a project's name or path: show only the projects that contain it." } },
  },
};

/** Chief mở một ghế cho một dự án (D100): lời người đi cùng nguyên văn; Chief chỉ viết phần của ghế đó. */
export const START_COORDINATOR: ToolDefinition = {
  name: "start_coordinator",
  description:
    "Open a Manager or a Lead in a project the user trusted, for something the user asked you for. tropero gives it the user's messages to you, unchanged, then your `part`; you supervise it. " +
    "A Manager for work in a Git repository that splits into pieces (it gives each to a Lead on a branch of its own); a Lead for one piece of work, or for a folder that is not a Git repository.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["role", "directory", "part"],
    properties: {
      role: { type: "string", enum: ["manager", "lead"] },
      directory: { type: "string", description: "Absolute path of the project's folder, as list_environment shows it." },
      part: {
        type: "string",
        description: "Which part of what the user asked is for this session, in a few sentences. Do not retell or add to the user's words: where your part differs from them, theirs count.",
      },
    },
  },
};

export const PREPARE_REPOSITORY: ToolDefinition = {
  name: "prepare_repository",
  description:
    "Ask the user to let tropero put a Git repository at a path: a new one, or one fetched from `clone`. Nothing happens until the user approves, and the outcome reaches you as a message. " +
    "Use it for a project the user asked for that has no folder yet. A new repository is trusted from the start; a fetched one is not, and no session opens in it until the user trusts it.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["directory"],
    properties: {
      directory: { type: "string", description: "Absolute path for the repository, as the user named it; if they named none, ask them. Nothing may be there but an empty folder, and the folder above it must exist." },
      clone: { type: "string", description: "Address to fetch from: https://, ssh://, or host:path. Leave out for a new, empty repository." },
    },
  },
};

/** `stop_hierarchy` (D102): Chief xin, người duyệt một phạm vi, tropero dừng mọi thứ trong phạm vi đó. Chỉ người cho chạy lại. */
export const STOP_HIERARCHY: ToolDefinition = {
  name: "stop_hierarchy",
  description:
    "Ask the user to let tropero halt sessions: their running turns are cancelled, their agents are stopped, and nothing there runs until the user resumes them, which you cannot do. Nothing is deleted. " +
    "Nothing happens until the user approves, and the outcome reaches you as a message. Use it when the user tells you to stop work, or when work does harm by going on and the user has not seen it.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["scope", "reason"],
    properties: {
      scope: { type: "string", enum: ["target", "staff", "all"], description: "`target`: one session you supervise and every session under it. `staff`: every session under you. `all`: those and you." },
      staff: { type: "string", description: "With `target` only: the session's name, as list_staff shows it." },
      reason: { type: "string", description: "Why, in a sentence or two. The user reads it as your words when deciding." },
    },
  },
};

/** Tool peer (D61): chỉ có khi `peers.enabled` bật, giữa các ghế cùng vai. */
export const LIST_PEERS: ToolDefinition = {
  name: "list_peers",
  description:
    "List your peers: the other sessions with your role that work for the same user, one line each, with where each works and whether it is in a turn. It reads tropero's records only; the sessions are not told.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
};

export const MESSAGE_PEER: ToolDefinition = {
  name: "message_peer",
  description:
    "Send a message to one of your peers. It arrives as information from another session of the same user, not as an order: your peer follows what the user asked of it. " +
    "Use it when your work and its work meet, for example a file or an interface you both depend on: say what you are doing, what you need, and why. " +
    `It reads the message at the start of its next turn; ${MAIL_TIMING}`,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["peer", "message"],
    properties: {
      peer: { type: "string", description: "Name of a peer as list_peers shows it, for example lead-2." },
      message: { type: "string", description: "The message, self-contained: its reader has none of this conversation." },
    },
  },
};

/**
 * Tool peer khi kênh liên máy bật (D113): cùng tên, cùng tham số, thêm đúng điều một ghế cần biết về peer ở máy khác.
 * Ví dụ tên: `lead-1@devbox`.
 */
export const FAR_PEER_TOOLS: ReadonlyMap<string, ToolDefinition> = new Map(
  [
    { ...LIST_PEERS, description: `${LIST_PEERS.description} A peer on another machine of the same user is named with that machine, for example lead-1@devbox; its line says when that machine was last heard from, not where the peer works or whether it is in a turn.` },
    {
      ...MESSAGE_PEER,
      description:
        `${MESSAGE_PEER.description} A peer named like lead-1@devbox works on another machine: it sees none of your files, branches or results, so write what it needs into the message. ` +
        "Such a message waits while the two machines are not connected, and tropero tells you when it is refused or still waiting after a long time.",
      inputSchema: {
        ...MESSAGE_PEER.inputSchema,
        properties: { ...(MESSAGE_PEER.inputSchema.properties as Record<string, unknown>), peer: { type: "string", description: "Name of a peer as list_peers shows it, for example lead-2 or lead-1@devbox." } },
      },
    },
  ].map((tool) => [tool.name, tool]),
);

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

/** Đọc một danh sách chuỗi bắt buộc, ví dụ `acceptance`. Thiếu hoặc rỗng thì báo đúng tên trường kèm một ví dụ. */
export function requireList(input: Record<string, unknown>, tool: string, field: string, max: number): string[] {
  const list = optionalList(input, tool, field, max);
  if (list.length > 0) return list;
  throw new TroperoError({
    category: "invalid_request",
    operation: `tool.${tool}`,
    message: `"${field}" is required: a list of at least one entry.`,
    nextAction: `Call ${tool} again with "${field}", for example ["npm test passes", "The retry count is read from config, not hard-coded"]. Each entry is one thing an outsider could check.`,
  });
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

/** Đọc `status` của `report_result`. */
/** Đọc `candidates` của `delegate_agent`: số agent cho cùng một việc (D79), hoặc `null` khi lời giao là một agent. Trần do người đặt được kiểm ở nơi mở nhóm. */
export function parseCandidates(input: Record<string, unknown>, tool: string): number | null {
  const value = input.candidates;
  if (value === undefined || value === null || value === 1) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 2) return value;
  throw new TroperoError({ category: "invalid_request", operation: `tool.${tool}`, message: '"candidates" must be a whole number, 2 or more.', nextAction: "Leave it out to start one agent." });
}

/** Đọc `isolation` của `delegate_agent`: `true` khi agent được cho worktree riêng (D78). */
export function parseIsolation(input: Record<string, unknown>, tool: string): boolean {
  const value = input.isolation;
  if (value === undefined || value === null) return false;
  if (value === "worktree") return true;
  throw new TroperoError({
    category: "invalid_request",
    operation: `tool.${tool}`,
    message: '"isolation" can only be "worktree".',
    nextAction: "Leave it out to start the agent in your own directory.",
  });
}

export function parseOutcome(input: Record<string, unknown>, tool: string): AgentOutcome {
  const value = input.status;
  if (typeof value === "string" && (AGENT_OUTCOMES as readonly string[]).includes(value)) return value as AgentOutcome;
  throw new TroperoError({
    category: "invalid_request",
    operation: `tool.${tool}`,
    message: `"status" must be one of: ${AGENT_OUTCOMES.join(", ")}.`,
    nextAction: 'Use "partial" when part of the work stands, and "not_done" when you could not do the task.',
  });
}

/** Đọc `criteria` của `report_result`. Chỉ kiểm kiểu ở đây; đối chiếu với lời giao là việc của `reportResult`. */
export function parseCriteria(input: Record<string, unknown>, tool: string): CriterionClaim[] {
  const value = input.criteria;
  const invalid = (message: string) =>
    new TroperoError({
      category: "invalid_request",
      operation: `tool.${tool}`,
      message,
      nextAction: 'Pass "criteria" as a list like [{"id": "A1", "status": "met", "evidence": "npm test: 12 pass"}], one entry for each criterion of your task.',
    });
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid('"criteria" must be a list.');
  return value.map((item, index) => {
    const entry = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    if (typeof entry.id !== "string" || entry.id.trim() === "") throw invalid(`Entry ${index + 1} of "criteria" has no "id".`);
    if (typeof entry.status !== "string" || !(CRITERION_STATUSES as readonly string[]).includes(entry.status)) {
      throw invalid(`Entry ${index + 1} of "criteria" (${entry.id}) needs a "status" of: ${CRITERION_STATUSES.join(", ")}.`);
    }
    return { id: entry.id.trim().toUpperCase(), status: entry.status as CriterionStatus, evidence: typeof entry.evidence === "string" ? entry.evidence.trim() : "" };
  });
}

/**
 * Định nghĩa của các tool không đổi theo phiên, tra theo tên (D106). Ba tool dựng theo phiên không nằm ở đây: `delegate_agent`,
 * `delegate_work`, và `read_evidence` (ghế giám sát thấy một lời mô tả khác).
 */
export const FIXED_TOOLS: ReadonlyMap<string, ToolDefinition> = new Map(
  [...AGENT_TOOLS, ...OWNER_TOOLS, LIST_STAFF, INSPECT_STAFF, READ_STAFF_TRANSCRIPT, MESSAGE_STAFF, INTEGRATE_BRANCH, STOP_LEAD, END_WORK, SUBMIT_WORK, MESSAGE_SUPERVISOR, ASK_USER, LIST_ENVIRONMENT, START_COORDINATOR, PREPARE_REPOSITORY, STOP_HIERARCHY, LIST_PEERS, MESSAGE_PEER]
    .filter((tool) => tool.name !== READ_EVIDENCE.name)
    .map((tool) => [tool.name, tool]),
);

export const AGENT_EVIDENCE: ToolDefinition = READ_EVIDENCE;

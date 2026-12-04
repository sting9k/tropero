import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * What the two screens read in tropero's answers. Only drawn fields are declared: zod drops the rest, so a field tropero adds
 * does not break the plugin, while a field the plugin needs and tropero renames fails right here, with the field's name.
 */
export const treeNode = z.object({
  handle: z.string(),
  role: z.string(),
  provider: z.string(),
  depth: z.number(),
  state: z.string(),
  title: z.string().nullable(),
  tokens: z.number(),
  alerts: z.array(z.string()),
  question: z.string().nullable(),
  hostSessionId: z.string(),
  owner: z.string().nullable(),
  acts: z.array(z.string()),
});

export const tree = z.object({
  root: z.string(),
  role: z.string(),
  mode: z.string().nullable(),
  cwd: z.string(),
  supervisor: z.string().nullable(),
  nodes: z.array(treeNode),
  total: z.object({ tokens: z.number() }),
  budget: z.object({ limit: z.number().nullable(), used: z.number(), state: z.string() }),
});

export const act = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("decide"), id: z.number().int(), confirm: z.string().nullable() }),
  z.object({ kind: z.literal("answer"), agent: z.string() }),
]);

export const inboxItem = z.object({
  kind: z.string(),
  key: z.string(),
  what: z.string(),
  text: z.string(),
  done: z.string(),
  next: z.array(z.string()),
  waitingMs: z.number(),
  needsYou: z.boolean(),
  act: act.nullable(),
});

const down = z.object({ ok: z.literal(false), why: z.string() });
/** What a screen reads: tropero's answer under `data`, or the reason there is none. */
const reading = <Data extends z.ZodType>(data: Data) => z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), data }), down]);
/** The outcome of what the user just did: `said` is the exact sentence the command line prints. */
const outcome = z.object({ ok: z.boolean(), said: z.string() });

export const treeWatch = defineSubscription({
  name: "tree.watch",
  input: z.object({}),
  event: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), trees: z.array(tree), waiting: z.number().int() }), down]),
});

export const inboxList = defineRpc({
  name: "inbox.list",
  input: z.object({}),
  output: reading(z.object({ inbox: z.array(inboxItem) })),
});

export const inboxDecide = defineRpc({
  name: "inbox.decide",
  input: z.object({ id: z.number().int(), approve: z.boolean(), confirm: z.string().optional(), note: z.string().optional() }),
  output: outcome,
});

export const inboxAnswer = defineRpc({
  name: "inbox.answer",
  // `item`: the key of the item the user is reading. tropero refuses when that question is closed, so the answer cannot land on another question.
  input: z.object({ agent: z.string(), answer: z.string().min(1), item: z.string() }),
  output: outcome,
});

/** The first screen: `GET /control/status`, of which this is what is drawn. */
export const overview = z.object({
  version: z.string(),
  uptimeMs: z.number(),
  memory: z.object({ rssMb: z.number() }),
  host: z.object({ name: z.string(), version: z.string().nullable(), connected: z.boolean() }),
  openRequests: z.number(),
  unconfirmedMessages: z.number(),
  trees: z.array(z.object({ root: z.string() })),
  inbox: z.array(z.object({ needsYou: z.boolean() })),
  day: z.object({ limit: z.number().nullable(), used: z.number(), state: z.string() }),
  daySaid: z.string(),
  notes: z.array(z.string()),
  acts: z.array(z.string()),
});

export const overviewRead = defineRpc({ name: "overview.read", input: z.object({}), output: reading(overview) });

export const halt = defineRpc({
  name: "halt",
  input: z.object({ session: z.string().optional(), staff: z.literal(true).optional(), all: z.literal(true).optional() }),
  output: outcome,
});

export const resume = defineRpc({ name: "resume", input: z.object({ session: z.string().optional(), all: z.literal(true).optional() }), output: outcome });

// `add` is what the user typed, such as "5M": tropero reads it, as it does for `tropero budget --add`.
export const dayRaise = defineRpc({ name: "day.raise", input: z.object({ add: z.string().min(1) }), output: outcome });

export const seatRenew = defineRpc({
  name: "seat.renew",
  input: z.object({ session: z.string(), mode: z.string().optional(), note: z.literal(false).optional() }),
  output: outcome,
});

export const seatClose = defineRpc({ name: "seat.close", input: z.object({ session: z.string() }), output: outcome });

export const agentStop = defineRpc({ name: "agent.stop", input: z.object({ session: z.string(), reason: z.string().optional() }), output: outcome });

export const treeRaise = defineRpc({ name: "tree.raise", input: z.object({ session: z.string(), add: z.string().min(1) }), output: outcome });

// `tropero call`: one of a session's tools, called in its place. For example `{ session: "lead-1", tool: "steer_agent", args: { agent: "scout-1", message: "Skip the tests." } }`.
export const sessionCall = defineRpc({
  name: "session.call",
  input: z.object({ session: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()) }),
  output: outcome,
});

/** The projects screen: `GET /control/projects`. `seat` is what a new session starts with when the form is left as it is. */
export const project = z.object({
  name: z.string(),
  root: z.string(),
  kind: z.string(),
  trusted: z.boolean(),
  seats: z.array(z.object({ handle: z.string(), role: z.string(), state: z.string(), supervisor: z.string().nullable(), agents: z.number(), work: z.string().nullable() })),
  standing: z.array(z.string()),
  work: z.array(z.object({ lead: z.string(), title: z.string(), state: z.string(), branch: z.string(), target: z.string(), ageMs: z.number(), standing: z.string() })),
  queue: z.array(z.string()),
  acts: z.array(z.string()),
});

export const projects = z.object({
  projects: z.array(project),
  moreProjects: z.number(),
  unread: z.array(z.string()),
  seat: z.object({ provider: z.string(), mode: z.string(), modes: z.array(z.string()) }),
  acts: z.array(z.string()),
});

export const projectsRead = defineRpc({ name: "projects.read", input: z.object({}), output: reading(projects) });

export const projectTrust = defineRpc({ name: "project.trust", input: z.object({ dir: z.string(), trusted: z.boolean() }), output: outcome });

// `tropero lead`, `tropero manager`, `tropero chief`. What is left out is tropero's to fill in, as for the command without that flag.
export const seatOpen = defineRpc({
  name: "seat.open",
  input: z.object({ role: z.string(), cwd: z.string(), provider: z.string().optional(), mode: z.string().optional(), title: z.string().optional(), prompt: z.string().optional() }),
  output: outcome,
});

/** The settings screen: `GET /control/config`. Every value is text as tropero prints it; the screen compares and converts nothing. */
export const setting = z.object({
  key: z.string(),
  describe: z.string(),
  value: z.string(),
  text: z.string(),
  fallback: z.string(),
  running: z.string(),
  waits: z.boolean(),
  note: z.string(),
  hint: z.string(),
  choices: z.array(z.string()),
  acts: z.array(z.string()),
});

export const configRead = defineRpc({
  name: "config.read",
  input: z.object({}),
  output: reading(z.object({ file: z.string(), settings: z.array(setting), waiting: z.number(), said: z.string(), acts: z.array(z.string()) })),
});

// `tropero config set <key> <value>`; `value: null` is `tropero config unset <key>`.
export const configWrite = defineRpc({ name: "config.write", input: z.object({ key: z.string(), value: z.string().nullable() }), output: outcome });

export const restart = defineRpc({ name: "restart", input: z.object({}), output: outcome });

/** `GET /control/triggers`: `lines` are the lines "tropero trigger list" prints for the trigger, `facts` the same in few words; `form` is what its form starts with. */
export const trigger = z.object({
  name: z.string(),
  url: z.string(),
  lines: z.array(z.string()),
  facts: z.array(z.tuple([z.string(), z.string()])),
  form: z.object({ say: z.string(), perDay: z.string(), tokensPerDay: z.string(), from: z.string() }),
  acts: z.array(z.string()),
});

export const triggersRead = defineRpc({
  name: "triggers.read",
  input: z.object({}),
  output: reading(z.object({ shown: z.array(trigger), notes: z.array(z.string()), problem: z.string().nullable(), add: z.string() })),
});

// `tropero trigger add <name> --replace`, with what it changes without a new secret. Each text is as the user typed it.
export const triggerChange = defineRpc({
  name: "trigger.change",
  input: z.object({ name: z.string(), auto: z.boolean().optional(), say: z.string().optional(), perDay: z.string().optional(), tokensPerDay: z.string().optional(), from: z.string().optional() }),
  output: outcome,
});

export const triggerRemove = defineRpc({ name: "trigger.remove", input: z.object({ name: z.string() }), output: outcome });

export const roomsRead = defineRpc({
  name: "rooms.read",
  input: z.object({}),
  output: reading(z.object({ rooms: z.array(z.object({ provider: z.string(), login: z.string(), dir: z.string(), notes: z.array(z.string()), command: z.string() })), notes: z.array(z.string()) })),
});

// `tropero definitions --cwd <dir>`. A row: name, enabled, provider, capabilities, agents, layers.
export const definitionsRead = defineRpc({
  name: "definitions.read",
  input: z.object({ cwd: z.string() }),
  output: reading(z.object({ rows: z.array(z.array(z.string())), notes: z.array(z.string()) })),
});

export const attachAnswer = z.discriminatedUnion("attach", [
  z.object({ attach: z.literal(true), url: z.string(), token: z.string(), prompt: z.string() }),
  z.object({ attach: z.literal(false), why: z.string() }),
]);

export type Tree = z.infer<typeof tree>;
export type TreeNode = z.infer<typeof treeNode>;
export type InboxItem = z.infer<typeof inboxItem>;
export type Overview = z.infer<typeof overview>;
export type Project = z.infer<typeof project>;
export type Projects = z.infer<typeof projects>;
export type Trigger = z.infer<typeof trigger>;
export type Setting = z.infer<typeof setting>;
export type Said = z.infer<typeof outcome>;
export type TreeEvent = z.infer<(typeof treeWatch)["event"]>;

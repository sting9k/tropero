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
});

export const tree = z.object({
  root: z.string(),
  role: z.string(),
  mode: z.string().nullable(),
  cwd: z.string(),
  supervisor: z.string().nullable(),
  nodes: z.array(treeNode),
  total: z.object({ tokens: z.number() }),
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

export const attachAnswer = z.discriminatedUnion("attach", [
  z.object({ attach: z.literal(true), url: z.string(), token: z.string(), prompt: z.string() }),
  z.object({ attach: z.literal(false), why: z.string() }),
]);

export type Tree = z.infer<typeof tree>;
export type TreeNode = z.infer<typeof treeNode>;
export type InboxItem = z.infer<typeof inboxItem>;
export type TreeEvent = z.infer<(typeof treeWatch)["event"]>;

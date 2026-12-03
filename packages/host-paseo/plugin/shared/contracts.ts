import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Thứ hai màn hình đọc trong câu trả lời của tropero. Chỉ khai trường được vẽ: zod bỏ phần còn lại, nên tropero thêm trường thì
 * plugin không hỏng, còn một trường plugin cần mà tropero đổi tên thì hỏng ngay ở đây, có tên trường.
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

/** Việc làm được ngay trên một mục: duyệt hay từ chối, hoặc trả lời. `confirm`: chuỗi người phải gõ lại để duyệt. */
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

/** Tropero không trả lời được: `why` là câu người đọc. */
const down = z.object({ ok: z.literal(false), why: z.string() });
/** Kết cục một việc người vừa làm: `said` là đúng câu dòng lệnh in ra. */
const outcome = z.object({ ok: z.boolean(), said: z.string() });

export const treeWatch = defineSubscription({
  name: "tree.watch",
  input: z.object({}),
  event: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), trees: z.array(tree), waiting: z.number().int() }), down]),
});

export const inboxList = defineRpc({
  name: "inbox.list",
  input: z.object({}),
  output: z.discriminatedUnion("ok", [z.object({ ok: z.literal(true), items: z.array(inboxItem) }), down]),
});

export const inboxDecide = defineRpc({
  name: "inbox.decide",
  input: z.object({ id: z.number().int(), approve: z.boolean(), confirm: z.string().optional(), note: z.string().optional() }),
  output: outcome,
});

export const inboxAnswer = defineRpc({
  name: "inbox.answer",
  // `item`: khoá của mục người đang đọc. Tropero từ chối khi câu hỏi đó đã đóng, để lời này không rơi vào một câu hỏi khác.
  input: z.object({ agent: z.string(), answer: z.string().min(1), item: z.string() }),
  output: outcome,
});

/** Câu trả lời của `POST /control/attach`: gắn với gì, hoặc không gắn. */
export const attachAnswer = z.discriminatedUnion("attach", [
  z.object({ attach: z.literal(true), url: z.string(), token: z.string(), prompt: z.string() }),
  z.object({ attach: z.literal(false), why: z.string() }),
]);

export type Tree = z.infer<typeof tree>;
export type TreeNode = z.infer<typeof treeNode>;
export type InboxItem = z.infer<typeof inboxItem>;
export type TreeEvent = z.infer<(typeof treeWatch)["event"]>;

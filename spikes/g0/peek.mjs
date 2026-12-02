import { connect, short } from "./lib.mjs";
const c = await connect();
try {
  const a = c.agents.ref(process.argv[2]);
  const page = await a.timeline.refetch({ direction: "tail", limit: 30 });
  for (const e of page.entries ?? []) { const it = e.item ?? {}; if (["user_message", "assistant_message"].includes(it.type)) console.log(it.type.padEnd(18), short(it.text ?? "", 110)); }
} finally { await c.close(); }

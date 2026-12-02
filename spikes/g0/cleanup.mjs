import { connect, log } from "./lib.mjs";
const c = await connect();
try {
  const l = await c.agents.list({});
  let n = 0, total = l.entries.length;
  for (const e of l.entries) { const a = e.agent ?? e; try { await c.agents.ref(a.id).archive(); n++; } catch {} }
  const ws = await c.workspaces.list({});
  let w = 0; for (const x of ws.entries) { try { await c.workspaces.archive(x.id); w++; } catch {} }
  log(`đã archive ${n}/${total} agent, ${w}/${ws.entries.length} workspace`);
} finally { await c.close(); }

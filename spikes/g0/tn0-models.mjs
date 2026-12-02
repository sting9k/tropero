import { connect, log, short } from "./lib.mjs";
const c = await connect();
try {
  await c.providers.waitForReady({ timeoutMs: 90_000 }).catch((e) => log("waitForReady:", e.message));
  for (const p of ["claude", "codex", "pi"]) {
    try {
      const r = await c.providers.listModels(p);
      const models = r.models ?? r;
      log(p, "models:", short((models ?? []).map((m) => `${m.id}${m.isDefault ? "*" : ""}`).join(", "), 900));
      const modes = await c.providers.listModes(p).catch(() => null);
      log(p, "modes:", short((modes?.modes ?? []).map((m) => m.id).join(", ")));
    } catch (e) { log(p, "LỖI:", e.message); }
  }
} finally { await c.close(); }

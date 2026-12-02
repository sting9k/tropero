// Đo: một agent Paseo đã archive có nhận tin tiếp và nhớ được context cũ không.
// Chạy: node spikes/g5/resume-archived.mjs claude/claude-haiku-5-5
import { createPaseoClient } from "@getpaseo/client";
import os from "node:os";
import path from "node:path";

const provider = process.argv[2];
const url = process.env.TROPERO_PASEO_URL ?? "ws://127.0.0.1:6790/ws";
const home = path.join(process.cwd(), ".tropero-test", "g5-spike");
const family = provider.split("/")[0];
// Chạy trong room như agent thật của tropero.
const env =
  family === "claude"
    ? { CLAUDE_CONFIG_DIR: path.join(os.homedir(), ".tropero", "rooms", "claude"), CLAUDE_SECURESTORAGE_CONFIG_DIR: "" }
    : {};
const out = { provider, steps: [] };
const step = (name, data) => {
  out.steps.push({ name, ...data });
  console.error(name, JSON.stringify(data));
};
const client = createPaseoClient({ url, clientId: "tropero-g5-spike" });
await client.connect();
try {
  const agent = await client.agents.create({
    config: { provider, ...(family === "claude" ? { modeId: "bypassPermissions" } : {}) },
    cwd: process.cwd(),
    env,
    title: "g5 resume spike",
    prompt: "Remember this word: PINEAPPLE-7341. Reply with exactly OK and nothing else.",
  });
  const first = await agent.waitForFinish(120_000);
  step("first-turn", { status: first.status, last: first.lastMessage });
  const archived = await agent.archive();
  step("archived", { archivedAt: archived.archivedAt });
  const afterArchive = await client.agents.ref(agent.id).refresh();
  step("snapshot-after-archive", { status: afterArchive?.agent?.status, archivedAt: afterArchive?.agent?.archivedAt ?? null });

  const again = client.agents.ref(agent.id);
  let sendError = null;
  try {
    await Promise.race([
      again.send("What word did I ask you to remember? Reply with the word only.", { activeTurnBehavior: "queue", messageId: `spike-${Date.now()}` }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("send timed out after 30s")), 30_000)),
    ]);
  } catch (error) {
    sendError = String(error?.message ?? error);
  }
  step("send-to-archived", { error: sendError });
  if (!sendError) {
    const second = await again.waitForFinish(120_000);
    const snap = await again.refresh();
    step("second-turn", { status: second.status, last: second.lastMessage, archivedAt: snap?.agent?.archivedAt ?? null, agentStatus: snap?.agent?.status });
    const page = await again.timeline.refetch({ direction: "tail", limit: 6 });
    step("timeline-tail", { entries: (page.entries ?? []).map((e) => ({ type: e.item?.type, text: String(e.item?.text ?? "").slice(0, 80), turnId: e.turnId ?? null })) });
  }
  await again.archive().catch(() => {});
} finally {
  console.log(JSON.stringify(out, null, 2));
  await client.close().catch(() => {});
}

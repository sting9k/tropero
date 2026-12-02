// Tiện ích dùng chung cho các thử nghiệm G0. Mã dùng một lần.
import { createPaseoClient } from "@getpaseo/client";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
export const SANDBOX = path.join(ROOT, ".g0/sandbox");
export const URL_WS = process.env.PASEO_WS ?? "ws://127.0.0.1:6790/ws";

export async function connect() {
  const client = createPaseoClient({ url: URL_WS, clientId: "tropero-g0" });
  await client.connect();
  return client;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => new Date().toISOString().slice(11, 23);
export function log(...a) { console.log(`[${now()}]`, ...a); }
export function short(v, n = 300) {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s && s.length > n ? s.slice(0, n) + "…" : s;
}
// Model rẻ cho từng provider; đặt qua biến môi trường nếu cần đổi.
export const MODELS = {
  claude: process.env.G0_CLAUDE ?? null,
  codex: process.env.G0_CODEX ?? null,
  pi: process.env.G0_PI ?? null,
};

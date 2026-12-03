import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Câu trả lời của tropero cho một lời hỏi: thân JSON, hoặc vì sao không có, bằng câu người đọc được. */
export type Reply = { ok: true; body: unknown } | { ok: false; why: string };

const NOT_RUNNING = 'The tropero daemon is not running on this machine. Start it with "tropero serve".';

/** Thư mục dữ liệu của tropero, theo đúng luật của dòng lệnh: `$TROPERO_HOME`, mặc định `~/.tropero`. */
export function troperoHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TROPERO_HOME ? path.resolve(env.TROPERO_HOME) : path.join(homedir(), ".tropero");
}

/**
 * Hỏi API điều khiển của tropero. Cổng và token được đọc lại từ `daemon.json` ở mỗi lời hỏi: tropero sinh token mới mỗi lần khởi
 * động, và plugin không nhớ gì giữa hai lời hỏi. Không bao giờ ném lỗi.
 * Ví dụ `ask(home, "GET", "inbox")` → `{ ok: true, body: { inbox: [...] } }`.
 */
export async function ask(home: string, method: "GET" | "POST", route: string, options: { body?: unknown; timeoutMs?: number } = {}): Promise<Reply> {
  let door: { port?: unknown; adminToken?: unknown };
  try {
    door = JSON.parse(readFileSync(path.join(home, "daemon.json"), "utf8")) as typeof door;
  } catch {
    return { ok: false, why: NOT_RUNNING };
  }
  if (typeof door.port !== "number" || typeof door.adminToken !== "string") return { ok: false, why: NOT_RUNNING };
  const timeoutMs = options.timeoutMs ?? 20_000;
  // Tự đếm giờ: lời hỏi không bao giờ treo lâu hơn `timeoutMs`, kể cả khi tropero nhận nối rồi im.
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), timeoutMs);
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`http://127.0.0.1:${door.port}/control/${route}`, {
      method,
      headers: { authorization: `Bearer ${door.adminToken}`, "content-type": "application/json" },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: limit.signal,
    });
    payload = await response.json();
  } catch {
    if (limit.signal.aborted) return { ok: false, why: `tropero did not answer within ${Math.round(timeoutMs / 1000)} s. Run "tropero status" to see whether it is busy.` };
    // File của một tropero đã chết còn nằm lại: cổng không ai nghe.
    return { ok: false, why: NOT_RUNNING };
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return { ok: true, body: payload };
  const error = (payload as { error?: { message?: unknown; nextAction?: unknown } } | null)?.error;
  const said = [error?.message, error?.nextAction].filter((part): part is string => typeof part === "string" && part !== "").join(" ");
  return { ok: false, why: said || `tropero answered ${response.status}.` };
}

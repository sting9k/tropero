import { attachAnswer } from "../shared/contracts.ts";
import type { Reply } from "./tropero.ts";

/** Tên MCP server của tropero trong một phiên; trùng với tên tropero dùng cho phiên nó tự mở. */
const SERVER = "tropero";
/** Lần mở phiên của người chờ hook này: tropero không trả lời trong chừng này thì phiên mở như chưa có plugin. */
export const ATTACH_TIMEOUT_MS = 2_500;

/** Phần của một lần mở phiên mà hook đọc và được đổi. */
export interface Opening {
  agentId: string;
  provider: string;
  cwd: string;
  purpose: string;
  background: boolean;
  labels: Readonly<Record<string, string>>;
  appendSystemPrompt?: string[];
  mcpServers: Record<string, unknown>;
}

/**
 * Phiên mà hook không đụng tới, biết được mà không cần hỏi ai: phiên chỉ mở để đọc lịch sử, phiên phụ ẩn, phiên tropero tự mở
 * (đã mang MCP của tropero: gắn lần nữa là trùng tên, và Paseo từ chối lần mở), phiên con và phiên theo lịch của Paseo.
 */
export function skips(opening: Opening): boolean {
  if (opening.purpose !== "interactive" || opening.background) return true;
  if (SERVER in opening.mcpServers) return true;
  return Object.keys(opening.labels).some((label) => label.startsWith("tropero.") || label === "paseo.parent-agent-id" || label === "paseo.schedule-id");
}

/**
 * Hook `agent.open.before` (D121): hỏi tropero có gắn tool cho phiên này không, và gắn đúng thứ tropero trả về. Mọi đường hỏng đều
 * trả về `undefined`, tức phiên mở như chưa có plugin: plugin không bao giờ là lý do một phiên không mở được.
 */
export async function attach<Request extends Opening>(request: Request, ask: (body: unknown) => Promise<Reply>): Promise<Request | undefined> {
  try {
    if (skips(request)) return undefined;
    const reply = await ask({ session: request.agentId, provider: request.provider, cwd: request.cwd });
    if (!reply.ok) return undefined;
    const answer = attachAnswer.safeParse(reply.body);
    if (!answer.success || !answer.data.attach) return undefined;
    const { url, token, prompt } = answer.data;
    return {
      ...request,
      mcpServers: { ...request.mcpServers, [SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } },
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), prompt],
    };
  } catch {
    // Một lần mở mang dạng hook này không biết (một bản Paseo mới hơn): Paseo coi lỗi của hook là lỗi của lần mở phiên.
    return undefined;
  }
}

import { attachAnswer } from "../shared/contracts.ts";
import type { Reply } from "./tropero.ts";

/** The name of tropero's MCP server in a session; the same name tropero uses for sessions it opens itself. */
const SERVER = "tropero";
/** The person's session open waits for this hook: if tropero does not answer within this time, the session opens as if there were no plugin. */
export const ATTACH_TIMEOUT_MS = 2_500;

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
 * Sessions the hook leaves alone, known without asking anyone: a session opened only to read history, a hidden helper session,
 * a session tropero opened itself (it already carries tropero's MCP server: attaching again is a duplicate name, and Paseo refuses
 * the open), child sessions and Paseo's scheduled sessions.
 */
export function skips(opening: Opening): boolean {
  if (opening.purpose !== "interactive" || opening.background) return true;
  if (SERVER in opening.mcpServers) return true;
  return Object.keys(opening.labels).some((label) => label.startsWith("tropero.") || label === "paseo.parent-agent-id" || label === "paseo.schedule-id");
}

/**
 * The `agent.open.before` hook (D121): asks tropero whether this session gets the tools, and attaches exactly what tropero returns.
 * Every failing path returns `undefined`, so the session opens as if there were no plugin: the plugin is never the reason a session cannot open.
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
    // An open in a shape this hook does not know (a newer Paseo): Paseo treats an error of the hook as an error of the session open.
    return undefined;
  }
}

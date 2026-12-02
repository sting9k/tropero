import type { SessionId } from "./ids.ts";

/** Một tool mà tropero cấp cho agent. `inputSchema` là JSON Schema của tham số. */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Kết quả trả về cho agent. `isError`: agent đọc `text` để tự sửa rồi gọi lại. */
export interface ToolResult {
  text: string;
  isError?: boolean;
}

/**
 * Bề mặt tool theo từng phiên: mỗi phiên chỉ thấy tool nó được phép dùng.
 * Ví dụ một Lead thấy `delegate_agent`; một Agent ở độ sâu tối đa thì không.
 */
export interface ToolSurface {
  toolsFor(caller: SessionId): ToolDefinition[];
  call(caller: SessionId, name: string, args: unknown): Promise<ToolResult>;
}

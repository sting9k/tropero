import type { AgentCapability } from "@tropero/host";

/** Thứ tự ưu tiên: `bundled < global < project < private`. */
export const LAYERS = ["bundled", "global", "project", "private"] as const;
export type DefinitionLayer = (typeof LAYERS)[number];

/**
 * Một danh sách trong frontmatter, đã tách phần sửa đổi.
 * Ví dụ `[read, +web, -edit]` → `{ base: ["read"], add: ["web"], remove: ["edit"] }`.
 * `base: null`: không có giá trị thường, chỉ sửa danh sách thừa kế.
 */
export interface ListPatch {
  base: string[] | null;
  add: string[];
  remove: string[];
}

/** Một file định nghĩa sau khi đọc, chưa gộp với các lớp khác. */
export interface RawDefinition {
  name: string;
  file: string;
  layer: DefinitionLayer;
  enabled?: boolean;
  description?: string;
  provider?: string;
  model?: string;
  thinking?: string;
  systemPromptMode?: "append" | "replace";
  bodyMode?: "append" | "replace";
  capabilities?: ListPatch;
  agents?: ListPatch;
  body: string;
  /** Dòng của từng trường trong file, để báo lỗi đúng chỗ. */
  lines: Record<string, number>;
}

/** Định nghĩa hiệu lực sau khi gộp mọi lớp. */
export interface AgentDefinition {
  name: string;
  description: string | null;
  enabled: boolean;
  /** `null`: thừa kế từ phiên tạo ra agent. */
  provider: string | null;
  model: string | null;
  thinking: string | null;
  systemPromptMode: "append" | "replace";
  /** `null`: không giới hạn tool. */
  capabilities: AgentCapability[] | null;
  /** Các định nghĩa agent này được phép uỷ thác trực tiếp. */
  agents: string[];
  body: string;
  /** Các file đã đóng góp, lớp thấp trước. */
  sources: Array<{ layer: DefinitionLayer; file: string }>;
}

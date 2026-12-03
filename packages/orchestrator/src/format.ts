import type { TreeBudget } from "./types.ts";

/** Một tên do agent đặt (tên tool, tiêu đề phiên), trước khi in vào câu của tropero: một dòng, ngắn. */
export const label = (text: string) => text.replaceAll(/\s+/g, " ").trim().slice(0, 80);

export const formatBytes = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Ví dụ `chunksOf("abcdef", 4)` → `["abcd", "ef"]`; chuỗi rỗng vẫn là một dòng. */
export const chunksOf = (line: string, size: number): string[] =>
  line.length <= size ? [line] : Array.from({ length: Math.ceil(line.length / size) }, (_, index) => line.slice(index * size, (index + 1) * size));

/** Ví dụ `850` → `850`, `41_200` → `41k`, `1_250_000` → `1.3M`. */
export const formatTokens = (tokens: number) => (tokens < 1000 ? String(tokens) : tokens < 1_000_000 ? `${Math.round(tokens / 1000)}k` : `${(tokens / 1_000_000).toFixed(1)}M`);

/** Ví dụ `16.0M of the 20.0M tokens allowed for this tree`. */
export const spent = (budget: TreeBudget) => (budget.limit === null ? `${formatTokens(budget.used)} tokens` : `${formatTokens(budget.used)} of the ${formatTokens(budget.limit)} tokens allowed for this tree`);

export const isRunning = (status: string) => status === "running" || status === "initializing";

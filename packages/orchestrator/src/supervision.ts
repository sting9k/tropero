import type { SessionRow } from "@tropero/ledger";

/**
 * Quan hệ giám sát (D58), suy ra từ các ghế đang mở chứ không lưu: không có gì để lệch khi một ghế mở hay nghỉ.
 * Cấp trên của một Lead là Manager của dự án nó; không có thì là Chief. Cấp trên của Manager là Chief. Chief không có cấp trên.
 * Giám sát không phải sở hữu: cấp trên đọc và nhắn được cấp dưới trực tiếp, không lái được agent của họ.
 */
export function supervisorOf(seat: Pick<SessionRow, "role" | "project">, open: readonly SessionRow[]): SessionRow | null {
  const chief = open.find((other) => other.role === "chief") ?? null;
  if (seat.role === "lead") return open.find((other) => other.role === "manager" && other.project !== null && other.project === seat.project) ?? chief;
  return seat.role === "manager" ? chief : null;
}

/** Cấp dưới trực tiếp của một ghế, cũ trước: chiều ngược của `supervisorOf`. */
export function staffOf(seat: SessionRow, open: readonly SessionRow[]): SessionRow[] {
  return seat.role === "lead" || seat.role === "agent" ? [] : open.filter((other) => supervisorOf(other, open)?.id === seat.id);
}

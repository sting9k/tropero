export * from "./errors.ts";
export * from "./ids.ts";
export * from "./envelope.ts";
export * from "./tools.ts";

/** Đồng hồ thay được, để kiểm thử điều khiển thời gian. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Chữ sắp in ra terminal của người. Ký tự điều khiển (trừ xuống dòng và tab) và ký tự đổi chiều chữ được viết thành `\uXXXX`:
 * chữ do agent, do một repo hay do một máy chủ viết không điều khiển được terminal và không đảo được thứ người đọc. Cách viết đó
 * cũng là cách JSON viết chính ký tự ấy, nên đầu ra JSON vẫn đọc lại được nguyên vẹn. Ví dụ ESC → `\u001b`.
 */
export const printable = (text: string): string =>
  text.replaceAll(/[^\P{Cc}\n\t]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, (hidden) => `\\u${hidden.charCodeAt(0).toString(16).padStart(4, "0")}`);

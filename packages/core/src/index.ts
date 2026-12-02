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

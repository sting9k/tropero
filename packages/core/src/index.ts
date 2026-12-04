export * from "./errors.ts";
export * from "./ids.ts";
export * from "./envelope.ts";
export * from "./tools.ts";

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Text for a person's terminal. Control characters (except newline and tab) and characters that change the direction of text
 * become `\uXXXX`, so text from an agent, a repository or a server cannot drive the terminal or reorder what is read. JSON
 * escapes them the same way, so JSON output still parses to the original.
 */
export const printable = (text: string): string =>
  text.replaceAll(/[^\P{Cc}\n\t]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, (hidden) => `\\u${hidden.charCodeAt(0).toString(16).padStart(4, "0")}`);

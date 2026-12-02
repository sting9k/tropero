import { TroperoError } from "@tropero/core";
import { AGENT_CAPABILITIES } from "@tropero/host";
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Pair } from "yaml";
import type { DefinitionLayer, ListPatch, RawDefinition } from "./schema.ts";

const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Trường hay gặp ở định dạng khác, không có ở đây; kèm gợi ý. */
const FOREIGN_FIELDS: Record<string, string> = {
  tools: 'use "capabilities" (read, search, edit, shell, web)',
  excludeTools: 'use "capabilities" with a "-name" entry',
  noTools: 'use "capabilities: []"',
  noBuiltinTools: "it has no equivalent yet",
  extensions: "it has no equivalent yet",
  noExtensions: "it has no equivalent yet",
  skills: "it has no equivalent yet",
  noSkills: "it has no equivalent yet",
  inheritSkills: "it has no equivalent yet",
  permission: "it has no equivalent yet",
  inheritProjectContext: "it has no equivalent yet",
  inheritGlobalContext: "it has no equivalent yet",
  inheritAncestorContext: "it has no equivalent yet",
};

export function definitionError(file: string, line: number, problem: string): TroperoError {
  return new TroperoError({
    category: "invalid_request",
    operation: "definitions.load",
    message: `${file}:${line}: ${problem}`,
    details: { file, line },
  });
}

/** Tách frontmatter YAML (bắt đầu ở dòng 1) khỏi thân file. `what`: tên loại file trong câu báo lỗi, ví dụ "a definition". */
export function splitFrontmatter(text: string, file: string, what: string): { yaml: string; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") throw definitionError(file, 1, `${what} must start with a "---" frontmatter line`);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end === -1) throw definitionError(file, 1, 'the frontmatter is never closed with "---"');
  return { yaml: lines.slice(1, end).join("\n"), body: lines.slice(end + 1).join("\n").trim() };
}

/** Đọc một file định nghĩa: frontmatter YAML bắt đầu ở dòng 1, theo sau là thân prompt. */
export function parseDefinition(text: string, file: string, layer: DefinitionLayer): RawDefinition {
  const { yaml, body } = splitFrontmatter(text, file, "a definition");
  const lineCounter = new LineCounter();
  const doc = parseDocument(yaml, { lineCounter, uniqueKeys: true });
  // Frontmatter bắt đầu ở dòng 2 của file.
  const lineOf = (offset: number | undefined) => (offset === undefined ? 1 : lineCounter.linePos(offset).line + 1);
  const firstError = doc.errors[0];
  if (firstError) throw definitionError(file, lineOf(firstError.pos[0]), `invalid YAML: ${firstError.message.split("\n")[0]}`);
  if (!isMap(doc.contents)) throw definitionError(file, 2, "the frontmatter must be a mapping of fields");

  const raw: RawDefinition = { name: "", file, layer, body, lines: {} };

  for (const pair of doc.contents.items as Pair[]) {
    const key = isScalar(pair.key) ? String(pair.key.value) : "";
    const line = lineOf(isScalar(pair.key) ? pair.key.range?.[0] : undefined);
    const value: unknown = pair.value && typeof (pair.value as { toJSON?: unknown }).toJSON === "function" ? (pair.value as { toJSON(): unknown }).toJSON() : null;
    const fail = (problem: string): never => {
      throw definitionError(file, line, problem);
    };
    const string = (): string => (typeof value === "string" && value.trim() !== "" ? value.trim() : fail(`"${key}" must be a non-empty string`));
    raw.lines[key] = line;

    switch (key) {
      case "name":
        raw.name = string();
        if (!NAME_PATTERN.test(raw.name)) fail(`"name" must match ${NAME_PATTERN} (got "${raw.name}")`);
        break;
      case "description":
        raw.description = string();
        break;
      case "provider":
        raw.provider = string();
        if (raw.provider.includes("/")) fail('"provider" must not contain "/"; put the model in "model"');
        break;
      case "model":
        raw.model = string();
        break;
      case "thinking":
        raw.thinking = string();
        break;
      case "enabled":
        if (typeof value !== "boolean") fail('"enabled" must be true or false');
        raw.enabled = value as boolean;
        break;
      case "systemPromptMode":
      case "bodyMode":
        if (value !== "append" && value !== "replace") fail(`"${key}" must be "append" or "replace"`);
        raw[key] = value as "append" | "replace";
        break;
      case "capabilities":
        raw.capabilities = parseList(pair, key, fail, (item) => {
          if (!(AGENT_CAPABILITIES as readonly string[]).includes(item)) {
            fail(`unknown capability "${item}"; expected one of ${AGENT_CAPABILITIES.join(", ")}`);
          }
        });
        break;
      case "agents":
        raw.agents = parseList(pair, key, fail, (item) => {
          if (!NAME_PATTERN.test(item)) fail(`"${item}" is not a valid definition name`);
        });
        break;
      default: {
        const hint = FOREIGN_FIELDS[key];
        fail(hint ? `field "${key}" is not supported; ${hint}` : `unknown field "${key}"`);
      }
    }
  }

  if (!raw.name) throw definitionError(file, 2, 'missing required field "name"');
  return raw;
}

/** `[a, +b, -c]` → `{ base: ["a"], add: ["b"], remove: ["c"] }`. `[]` → xoá sạch. */
function parseList(pair: Pair, key: string, fail: (problem: string) => never, check: (item: string) => void): ListPatch {
  if (!isSeq(pair.value)) return fail(`"${key}" must be a list`);
  const patch: ListPatch = { base: null, add: [], remove: [] };
  const items = pair.value.toJSON() as unknown[];
  if (items.length === 0) patch.base = [];
  for (const item of items) {
    if (typeof item !== "string" || item.trim() === "") return fail(`"${key}" entries must be non-empty strings`);
    const entry = item.trim();
    const name = entry.replace(/^[+-]/, "");
    check(name);
    if (entry.startsWith("+")) patch.add.push(name);
    else if (entry.startsWith("-")) patch.remove.push(name);
    else (patch.base ??= []).push(name);
  }
  return patch;
}

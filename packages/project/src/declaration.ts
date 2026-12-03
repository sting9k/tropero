import { createHash } from "node:crypto";
import { fileAt, validRebuildable } from "@tropero/git";

/** Nơi người khai cho dự án, tính từ gốc repo (D74). */
export const DECLARATION_FILE = ".tropero/project.json";
/** Mọi thứ dưới thư mục này thuộc về người: nhánh nào chạm vào thì chỉ người cho tích hợp. */
export const DECLARATION_DIR = ".tropero/";

export const GATE_TIMEOUT_DEFAULT = 600;
export const GATE_TIMEOUT_MAX = 3_600;
export const GATE_RETRIES_MAX = 2;

export interface Gate {
  name: string;
  /** Một dòng lệnh shell, chạy ở gốc repo của commit được xét. */
  run: string;
  /** Trượt thì việc không được tích hợp. Cổng không bắt buộc chỉ để báo. */
  required: boolean;
  timeoutSeconds: number;
  /** Số lần chạy lại trên cùng commit khi trượt; đạt sau khi chạy lại ghi là `flaky`. */
  retries: number;
  /** Dấu băm của định nghĩa: bằng chứng của một lần chạy chỉ có giá trị cho đúng định nghĩa này. */
  hash: string;
}

export interface ProjectDeclaration {
  gates: Gate[];
  integration: {
    /** `ff`: chỉ fast-forward, nhánh đích đổi thì người nộp tự rebase. `merge`: tropero dựng commit merge. */
    mode: "ff" | "merge";
    /** Ai cho một lần tích hợp đi: Manager, hay thêm cả người. */
    approval: "manager" | "human";
  };
  worktree: {
    /** Lệnh chạy một lần trong mỗi worktree mới, trước khi phiên của nó bắt đầu. */
    setup: string | null;
    setupTimeoutSeconds: number;
    /** Đường dẫn bị ignore mà gỡ đi không mất gì. */
    rebuildable: string[];
  };
}

export const NO_DECLARATION: ProjectDeclaration = {
  gates: [],
  integration: { mode: "ff", approval: "manager" },
  worktree: { setup: null, setupTimeoutSeconds: GATE_TIMEOUT_DEFAULT, rebuildable: [] },
};

export type Declared =
  /** `declared`: file có ở commit đó. Không có file thì là các mặc định, không cổng nào. */
  | { ok: true; declaration: ProjectDeclaration; declared: boolean }
  | { ok: false; problems: string[] };

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Đọc một giá trị theo khuôn; lỗi nào cũng nêu đúng khoá, và khoá lạ là lỗi: gõ sai tên một khoá không được thành "không có cổng". */
class Reader {
  readonly problems: string[] = [];

  object(value: unknown, at: string, known: readonly string[]): Json {
    if (value === undefined) return {};
    if (!isObject(value)) {
      this.problems.push(`${at} must be an object`);
      return {};
    }
    for (const key of Object.keys(value)) if (!known.includes(key)) this.problems.push(`${at === "the file" ? "" : `${at}.`}${key} is not a known key (known: ${known.join(", ")})`);
    return value;
  }

  text(value: unknown, at: string): string | null {
    if (typeof value === "string" && value.trim() !== "") return value;
    this.problems.push(`${at} must be a non-empty string`);
    return null;
  }

  oneOf<T extends string>(value: unknown, at: string, choices: readonly T[], fallback: T): T {
    if (value === undefined) return fallback;
    if (typeof value === "string" && (choices as readonly string[]).includes(value)) return value as T;
    this.problems.push(`${at} must be one of: ${choices.join(", ")}`);
    return fallback;
  }

  integer(value: unknown, at: string, min: number, max: number, fallback: number): number {
    if (value === undefined) return fallback;
    if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) return value;
    this.problems.push(`${at} must be a whole number from ${min} to ${max}`);
    return fallback;
  }

  flag(value: unknown, at: string, fallback: boolean): boolean {
    if (value === undefined) return fallback;
    if (typeof value === "boolean") return value;
    this.problems.push(`${at} must be true or false`);
    return fallback;
  }
}

/** Đọc nội dung của file khai báo. */
export function parseDeclaration(text: string): Declared {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, problems: [`it is not valid JSON: ${(error as Error).message}`] };
  }
  const read = new Reader();
  const root = read.object(raw, "the file", ["gates", "integration", "worktree"]);
  if (!isObject(raw)) return { ok: false, problems: read.problems };

  const gates: Gate[] = [];
  if (root.gates !== undefined && !Array.isArray(root.gates)) read.problems.push("gates must be a list");
  for (const [index, entry] of (Array.isArray(root.gates) ? root.gates : []).entries()) {
    const at = `gates[${index}]`;
    const item = read.object(entry, at, ["name", "run", "required", "timeoutSeconds", "retries"]);
    const name = read.text(item.name, `${at}.name`);
    const run = read.text(item.run, `${at}.run`);
    if (name !== null && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) read.problems.push(`${at}.name must be lower-case letters, digits, "-" or "_", at most 32 characters`);
    if (name !== null && gates.some((gate) => gate.name === name)) read.problems.push(`${at}.name repeats the name of an earlier gate`);
    const gate = {
      name: name ?? "",
      run: run ?? "",
      required: read.flag(item.required, `${at}.required`, true),
      timeoutSeconds: read.integer(item.timeoutSeconds, `${at}.timeoutSeconds`, 1, GATE_TIMEOUT_MAX, GATE_TIMEOUT_DEFAULT),
      retries: read.integer(item.retries, `${at}.retries`, 0, GATE_RETRIES_MAX, 0),
    };
    gates.push({ ...gate, hash: createHash("sha256").update(JSON.stringify(gate)).digest("hex").slice(0, 16) });
  }

  const integration = read.object(root.integration, "integration", ["mode", "approval"]);
  const worktree = read.object(root.worktree, "worktree", ["setup", "setupTimeoutSeconds", "rebuildable"]);
  const rebuildable: string[] = [];
  if (worktree.rebuildable !== undefined && !Array.isArray(worktree.rebuildable)) read.problems.push("worktree.rebuildable must be a list");
  for (const [index, entry] of (Array.isArray(worktree.rebuildable) ? worktree.rebuildable : []).entries()) {
    if (typeof entry === "string" && validRebuildable(entry)) rebuildable.push(entry);
    else read.problems.push(`worktree.rebuildable[${index}] must be a directory name such as "node_modules/" or a path from the repository root, without wildcards`);
  }
  const declaration: ProjectDeclaration = {
    gates,
    integration: {
      mode: read.oneOf(integration.mode, "integration.mode", ["ff", "merge"] as const, "ff"),
      approval: read.oneOf(integration.approval, "integration.approval", ["manager", "human"] as const, "manager"),
    },
    worktree: {
      setup: worktree.setup === undefined ? null : read.text(worktree.setup, "worktree.setup"),
      setupTimeoutSeconds: read.integer(worktree.setupTimeoutSeconds, "worktree.setupTimeoutSeconds", 1, GATE_TIMEOUT_MAX, GATE_TIMEOUT_DEFAULT),
      rebuildable,
    },
  };
  return read.problems.length > 0 ? { ok: false, problems: read.problems } : { ok: true, declaration, declared: true };
}

/**
 * Khai báo của dự án như nó nằm ở một commit (D74). Đọc từ kho object của repo, không từ thư mục làm việc nào:
 * thứ một agent sửa trong worktree của nó, hoặc commit trên nhánh của nó, không đổi được câu trả lời cho nhánh đích.
 */
export async function declarationAt(repo: string, commit: string): Promise<Declared> {
  const text = await fileAt(repo, commit, DECLARATION_FILE);
  return text === null ? { ok: true, declaration: NO_DECLARATION, declared: false } : parseDeclaration(text);
}

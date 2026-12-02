import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { definitionError, splitFrontmatter } from "./parse.ts";

export const BUNDLED_PLAYBOOKS_DIR = fileURLToPath(new URL("../playbooks", import.meta.url));

/** Skill mang tiền tố này trong room là của tropero: được ghi lại mỗi lần daemon khởi động. Skill khác là của người dùng. */
export const PLAYBOOK_PREFIX = "tropero-";

const SKILL_FILE = "SKILL.md";
/** Giới hạn của định dạng skill; mô tả dài hơn thì agent không thấy trọn. */
const DESCRIPTION_MAX_CHARS = 1024;
/** Playbook cần tham số `model` của `delegate_agent`: chỉ cài khi bật ghi đè model. */
const NEEDS_MODEL_OVERRIDES: ReadonlySet<string> = new Set(["best-of-n", "model-council"]);

export interface Playbook {
  /** Tên skill agent thấy và nạp, ví dụ `tropero-split-lanes`. */
  name: string;
  description: string;
  /** Thư mục nguồn: phẳng, có `SKILL.md`. */
  dir: string;
  needsModelOverrides: boolean;
}

/** Các playbook đi kèm tropero, theo thứ tự tên. Thư mục `split-lanes` phải khai `name: tropero-split-lanes`. */
export function bundledPlaybooks(root: string = BUNDLED_PLAYBOOKS_DIR): Playbook[] {
  const ids = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return ids.map((id) => {
    const dir = path.join(root, id);
    const file = path.join(dir, SKILL_FILE);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw definitionError(file, 1, `a playbook needs a ${SKILL_FILE} file`);
    }
    const { yaml, body } = splitFrontmatter(text, file, "a playbook");
    const fields: unknown = parse(yaml);
    const field = (key: string): string => {
      const value = typeof fields === "object" && fields !== null ? (fields as Record<string, unknown>)[key] : undefined;
      if (typeof value !== "string" || value.trim() === "") throw definitionError(file, 2, `"${key}" must be a non-empty string`);
      return value.trim();
    };
    const name = field("name");
    const description = field("description");
    if (name !== PLAYBOOK_PREFIX + id) throw definitionError(file, 2, `"name" must be "${PLAYBOOK_PREFIX + id}", after its directory (got "${name}")`);
    if (description.length > DESCRIPTION_MAX_CHARS) {
      throw definitionError(file, 2, `"description" has ${description.length} characters; the limit is ${DESCRIPTION_MAX_CHARS}`);
    }
    if (body === "") throw definitionError(file, 1, "a playbook needs instructions after its frontmatter");
    return { name, description, dir, needsModelOverrides: NEEDS_MODEL_OVERRIDES.has(id) };
  });
}

const sameBytes = (file: string, bytes: Buffer): boolean => {
  try {
    return readFileSync(file).equals(bytes);
  } catch {
    return false;
  }
};

/**
 * Cài playbook vào thư mục `skills` của một room và trả về tên các skill đã cài.
 * Skill `tropero-*` không còn được cài thì bị xoá; skill của người dùng không bị đụng tới.
 * File không đổi thì không ghi lại, file đổi được thay bằng một lần `rename`: agent đang chạy không đọc phải file dở.
 */
export function installPlaybooks(skillsDir: string, options: { modelOverrides: boolean; root?: string }): string[] {
  const wanted = bundledPlaybooks(options.root).filter((playbook) => options.modelOverrides || !playbook.needsModelOverrides);
  const names = new Set(wanted.map((playbook) => playbook.name));
  mkdirSync(skillsDir, { recursive: true });
  for (const entry of readdirSync(skillsDir)) {
    if (entry.startsWith(PLAYBOOK_PREFIX) && !names.has(entry)) rmSync(path.join(skillsDir, entry), { recursive: true, force: true });
  }
  for (const playbook of wanted) {
    const target = path.join(skillsDir, playbook.name);
    mkdirSync(target, { recursive: true });
    const files = readdirSync(playbook.dir, { withFileTypes: true }).filter((entry) => entry.isFile());
    const keep = new Set(files.map((entry) => entry.name));
    for (const entry of readdirSync(target)) if (!keep.has(entry)) rmSync(path.join(target, entry), { recursive: true, force: true });
    for (const entry of files) {
      const bytes = readFileSync(path.join(playbook.dir, entry.name));
      const to = path.join(target, entry.name);
      if (sameBytes(to, bytes)) continue;
      const temporary = `${to}.${process.pid}.tmp`;
      writeFileSync(temporary, bytes);
      renameSync(temporary, to);
    }
  }
  return [...names];
}

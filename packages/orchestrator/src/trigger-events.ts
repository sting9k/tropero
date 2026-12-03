import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Sự kiện của một lần giao sau khi rút gọn (D115): chỉ các trường tropero đưa cho một Manager. Mọi chuỗi ở đây do người ngoài
 * viết hoặc do bên gửi sinh; không chuỗi nào là lời của người dùng.
 */
export interface TriggerEvent {
  /** Loại và hành động, ví dụ `issues.opened`; loại không có hành động thì chỉ có loại. */
  type: string;
  /** Người viết văn bản bên dưới, và quan hệ của họ với repo theo bên gửi, ví dụ `OWNER`. */
  author: string;
  association: string | null;
  /** Tiêu đề của issue hay pull request. Với một bình luận hay một review: chỉ có khi người mở issue đó cũng qua cổng. */
  title: string | null;
  /** Kết luận của một review, ví dụ `changes_requested`. */
  verdict: string | null;
  body: string;
  /** Thân đã bị cắt ở trần. */
  cut: boolean;
  url: string;
}

/** Điều một lần giao của GitHub nói, trước khi qua cổng. `about`: issue hay pull request mà một bình luận, một review nói về. */
export interface GithubDelivery {
  repo: string;
  type: string;
  action: string | null;
  author: string;
  association: string | null;
  /** Người đã làm hành động sinh ra lần giao (`sender`), ví dụ người sửa một issue của người khác. `null`: thân không nói. */
  actor: string | null;
  title: string | null;
  about: { title: string; author: string; association: string | null } | null;
  verdict: string | null;
  body: string;
  url: string;
}

/** Các loại sự kiện tropero đọc được: mỗi loại mang văn bản của đúng một tác giả, kèm quan hệ của tác giả đó với repo. */
export const GITHUB_EVENTS = ["issues", "issue_comment", "pull_request", "pull_request_review"] as const;
/** Quan hệ với repo được coi là "người trong repo" khi nguồn không khai `--from`. */
export const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const field = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined);

/** Phần mang văn bản của một lần giao: `issue`, `comment`, `pull_request` hay `review`. `null`: thiếu trường phải có. */
function writtenBy(part: unknown): { author: string; association: string | null; body: string; url: string } | null {
  const author = text(field(field(part, "user"), "login"));
  const url = text(field(part, "html_url"));
  if (author === null || url === null) return null;
  return { author, association: text(field(part, "author_association")), body: text(field(part, "body")) ?? "", url };
}

/** Các phần mang văn bản mà thân của mỗi loại phải có, và không được có. Ví dụ thân của `issues` có `issue` và không có `comment`. */
const SHAPES: Record<string, { has: string[]; lacks: string[] }> = {
  issues: { has: ["issue"], lacks: ["comment", "review", "pull_request"] },
  issue_comment: { has: ["issue", "comment"], lacks: ["review", "pull_request"] },
  pull_request: { has: ["pull_request"], lacks: ["comment", "review", "issue"] },
  pull_request_review: { has: ["pull_request", "review"], lacks: ["comment", "issue"] },
};

/**
 * Đọc một lần giao của GitHub. `type`: giá trị của header `X-GitHub-Event`. `null`: loại tropero không đọc, thân thiếu trường
 * phải có, hoặc thân không có dạng của loại đó. Header không nằm trong chữ ký, nên một thân đã ký của loại này không được đọc
 * như loại khác: tác giả của văn bản sẽ bị lấy nhầm chỗ.
 */
export function readGithubDelivery(type: string, payload: unknown): GithubDelivery | null {
  const repo = text(field(field(payload, "repository"), "full_name"));
  const shape = Object.hasOwn(SHAPES, type) ? SHAPES[type] : undefined;
  if (repo === null || !shape) return null;
  if (shape.has.some((key) => field(payload, key) == null) || shape.lacks.some((key) => field(payload, key) != null)) return null;
  const action = text(field(payload, "action"));
  const base = { repo, type, action, actor: text(field(field(payload, "sender"), "login")), verdict: null, about: null, title: null };
  const parent = (part: unknown) => {
    const title = text(field(part, "title"));
    const written = writtenBy(part);
    return title === null || written === null ? null : { title, author: written.author, association: written.association };
  };
  if (type === "issues" || type === "pull_request") {
    const part = field(payload, type === "issues" ? "issue" : "pull_request");
    const written = writtenBy(part);
    const title = text(field(part, "title"));
    return written === null || title === null ? null : { ...base, ...written, title };
  }
  if (type === "issue_comment") {
    const written = writtenBy(field(payload, "comment"));
    return written === null ? null : { ...base, ...written, about: parent(field(payload, "issue")) };
  }
  if (type === "pull_request_review") {
    const review = field(payload, "review");
    const written = writtenBy(review);
    return written === null ? null : { ...base, ...written, about: parent(field(payload, "pull_request")), verdict: text(field(review, "state")) };
  }
  return null;
}

/**
 * Chữ ký của GitHub trên đúng các byte đã nhận: header `X-Hub-Signature-256` có dạng `sha256=<64 chữ số hex>`. So trong thời
 * gian hằng; header thiếu hay sai dạng là không khớp.
 */
export function signatureMatches(secret: string, body: Buffer, header: string | undefined): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1];
  if (!given) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), createHmac("sha256", secret).update(body).digest());
}

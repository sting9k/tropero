export const ERROR_CATEGORIES = [
  "invalid_request",
  "target_not_found",
  "target_ambiguous",
  "agent_busy",
  "not_authorized",
  "host_unavailable",
  "host_unsupported",
  "delivery_timeout",
  "rollback_failure",
  "internal_failure",
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface TroperoErrorInit {
  category: ErrorCategory;
  /** Ví dụ: `host.createSession`. */
  operation: string;
  message: string;
  rollbackOccurred?: boolean;
  retryAttempted?: boolean;
  /** Gợi ý cho người gọi, ví dụ: "Commit or discard the changes, then retry." */
  nextAction?: string;
  ids?: Record<string, string>;
  details?: unknown;
  cause?: unknown;
}

/** Lỗi có cấu trúc dùng chung cho mọi gói. */
export class TroperoError extends Error {
  readonly category: ErrorCategory;
  readonly operation: string;
  readonly rollbackOccurred: boolean;
  readonly retryAttempted: boolean;
  readonly nextAction: string | null;
  readonly ids: Readonly<Record<string, string>>;
  readonly details: unknown;

  constructor(init: TroperoErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "TroperoError";
    this.category = init.category;
    this.operation = init.operation;
    this.rollbackOccurred = init.rollbackOccurred ?? false;
    this.retryAttempted = init.retryAttempted ?? false;
    this.nextAction = init.nextAction ?? null;
    this.ids = Object.freeze({ ...(init.ids ?? {}) });
    this.details = init.details ?? null;
  }

  toJSON(): Record<string, unknown> {
    return {
      category: this.category,
      operation: this.operation,
      message: this.message,
      rollbackOccurred: this.rollbackOccurred,
      retryAttempted: this.retryAttempted,
      nextAction: this.nextAction,
      ids: this.ids,
      details: this.details,
    };
  }
}

export function isTroperoError(value: unknown): value is TroperoError {
  return value instanceof TroperoError;
}

/** Bọc lỗi lạ thành `internal_failure`; lỗi đã có cấu trúc thì giữ nguyên. */
export function toTroperoError(value: unknown, operation: string): TroperoError {
  if (isTroperoError(value)) return value;
  const message = value instanceof Error ? value.message : String(value);
  return new TroperoError({ category: "internal_failure", operation, message, cause: value });
}

import { TroperoError } from "@tropero/core";
import type { ProviderCapabilities, SessionSpec } from "@tropero/host";
import type { AgentDefinition } from "./schema.ts";

/** Thừa kế từ phiên tạo ra agent khi định nghĩa không tự đặt. */
export interface LaunchContext {
  provider?: string | null;
  model?: string | null;
}

export interface UnsupportedField {
  field: string;
  reason: string;
}

export interface LaunchPlan {
  spec: Pick<SessionSpec, "provider" | "title" | "systemPrompt" | "thinking" | "capabilities" | "unattended">;
  /** Trường của định nghĩa mà provider này không thực hiện được. */
  unsupported: UnsupportedField[];
}

export interface LaunchOptions {
  /** `fail` (mặc định): ném lỗi khi có trường không hỗ trợ. `drop`: bỏ các trường đó và liệt kê trong `unsupported`. */
  onUnsupported?: "fail" | "drop";
}

/**
 * Dịch một định nghĩa sang cấu hình tạo phiên cho một provider cụ thể.
 * Ví dụ `scout` (capabilities: read, search) trên Pi → `unsupported: [{ field: "capabilities", … }]`.
 */
export function planLaunch(
  definition: AgentDefinition,
  context: LaunchContext,
  capabilitiesOf: (provider: string) => ProviderCapabilities,
  options: LaunchOptions = {},
): LaunchPlan {
  const operation = "definitions.planLaunch";
  if (!definition.enabled) {
    throw new TroperoError({ category: "invalid_request", operation, message: `Definition "${definition.name}" is disabled.` });
  }
  const provider = definition.provider ?? context.provider ?? null;
  if (!provider) {
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `Definition "${definition.name}" has no provider.`,
      nextAction: 'Set "provider" in the definition, or launch it from a session that has one.',
    });
  }
  // Model của phiên cha chỉ dùng được khi cùng provider.
  const model = definition.model ?? (provider === context.provider ? (context.model ?? null) : null);
  if (!model) {
    throw new TroperoError({
      category: "invalid_request",
      operation,
      message: `Definition "${definition.name}" has no model for provider "${provider}".`,
      nextAction: 'Set "model" in the definition.',
    });
  }

  const capabilities = capabilitiesOf(provider);
  const unsupported: UnsupportedField[] = [];
  // Mọi agent do tropero khởi chạy đều không có người trực: không hỏi quyền, trong phạm vi tool của định nghĩa.
  const spec: LaunchPlan["spec"] = { provider: `${provider}/${model}`, title: definition.name, unattended: true };

  if (definition.body !== "") spec.systemPrompt = definition.body;
  if (definition.thinking) spec.thinking = definition.thinking;
  if (definition.systemPromptMode === "replace" && !capabilities.replaceSystemPrompt) {
    unsupported.push({ field: "systemPromptMode", reason: `provider "${provider}" can only append to the system prompt on this host` });
  }
  if (!capabilities.unattended) {
    throw new TroperoError({
      category: "host_unsupported",
      operation,
      message: `Provider "${provider}" has no unattended mode on this host, so it cannot run agents.`,
      nextAction: "Choose another provider for this definition.",
    });
  }
  if (definition.capabilities) {
    if (capabilities.restrictCapabilities) spec.capabilities = [...definition.capabilities];
    else unsupported.push({ field: "capabilities", reason: `provider "${provider}" cannot restrict tools on this host` });
  }

  if (unsupported.length > 0 && (options.onUnsupported ?? "fail") === "fail") {
    throw new TroperoError({
      category: "host_unsupported",
      operation,
      message: `Definition "${definition.name}" cannot run on provider "${provider}": ${unsupported.map((u) => `${u.field} (${u.reason})`).join("; ")}.`,
      nextAction: "Choose another provider for this definition, or launch it accepting the unsupported fields.",
      details: { unsupported },
    });
  }
  return { spec, unsupported };
}

import { TroperoError, isTroperoError, type Clock } from "@tropero/core";
import { planLaunch, type AgentDefinition } from "@tropero/definitions";
import type { HostAdapter, HostModel } from "@tropero/host";
import type { SessionRow } from "@tropero/ledger";

/** Danh sách model của host được giữ chừng này: nó chỉ đổi khi người cài lại provider. */
const MODEL_LIST_TTL_MS = 10 * 60_000;

/** Model và mức suy luận của một agent sắp chạy (D46): loại agent khai gì, người giao chọn gì, và host có chạy được không. */
export class Models {
  private readonly host: HostAdapter;
  private readonly clock: Clock;
  private readonly modelChoices: readonly string[];
  private readonly onUnsupported: "drop" | "fail";
  /** Theo provider (`claude`, `pi`): số khoá bằng số provider trong cấu hình và trong các định nghĩa. */
  private readonly modelLists = new Map<string, { at: number; models: HostModel[] }>();

  constructor(deps: { host: HostAdapter; clock: Clock; modelChoices: readonly string[]; onUnsupported: "drop" | "fail" }) {
    this.host = deps.host;
    this.clock = deps.clock;
    this.modelChoices = deps.modelChoices;
    this.onUnsupported = deps.onUnsupported;
  }

  /**
   * Cấu hình sẽ thật sự chạy cho một lần giao: model và mức suy luận người giao chọn (D52) đè lên của loại agent,
   * rồi cả hai được đối chiếu với host. Pi nhận mức suy luận sai thì lặng lẽ chạy `medium`, nên phải hỏi trước khi tạo.
   */
  async plan(caller: SessionRow, definition: AgentDefinition, chosen: { model?: string; thinking?: string }, operation: string) {
    const choosing = chosen.model !== undefined || chosen.thinking !== undefined;
    if (choosing && this.modelChoices.length === 0) {
      throw new TroperoError({ category: "invalid_request", operation, message: "Choosing a model or a reasoning level per agent is turned off.", nextAction: 'Leave "model" and "thinking" out.' });
    }
    if (chosen.model !== undefined && !this.modelChoices.includes(chosen.model)) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `"${chosen.model}" is not a model you may choose.`,
        nextAction: `Use one of: ${this.modelChoices.join(", ")}; or leave "model" out.`,
      });
    }
    const [chosenFamily = "", ...chosenModel] = (chosen.model ?? "").split("/");
    const effective: AgentDefinition = {
      ...definition,
      ...(chosen.model !== undefined ? { provider: chosenFamily, model: chosenModel.join("/") } : {}),
      ...(chosen.thinking !== undefined ? { thinking: chosen.thinking } : {}),
    };
    const [family = "", ...model] = caller.provider.split("/");
    const onUnsupported = this.onUnsupported;
    const plan = planLaunch(effective, { provider: family, model: model.join("/") || null }, (provider) => this.host.capabilities(provider), { onUnsupported });
    if (!choosing && !plan.spec.thinking) return plan;

    const [planFamily = "", ...planModel] = plan.spec.provider.split("/");
    const id = planModel.join("/");
    let listed: HostModel | undefined;
    try {
      listed = (await this.modelsOf(planFamily)).find((candidate) => candidate.id === id || candidate.aliases.includes(id));
    } catch (error) {
      // Loại agent tự khai mức suy luận mà host không liệt kê được model: chạy như trước nay, host tự xét lúc tạo.
      if (choosing || (isTroperoError(error) && error.category === "host_unavailable")) throw error;
      return plan;
    }
    if (!listed) {
      if (chosen.model === undefined) return plan;
      throw new TroperoError({ category: "host_unsupported", operation, message: `The agent host has no model "${chosen.model}".`, nextAction: 'Use another model, or leave "model" out.' });
    }
    const level = plan.spec.thinking;
    if (!level || listed.thinking.includes(level)) return plan;
    const has = listed.thinking.length > 0 ? `it has: ${listed.thinking.join(", ")}` : "it has none to choose from";
    if (chosen.thinking !== undefined || onUnsupported === "fail") {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Model ${plan.spec.provider} has no reasoning level "${level}" (${has}).`,
        nextAction:
          chosen.thinking !== undefined
            ? 'Use one of those, or leave "thinking" out.'
            : caller.role === "lead"
              ? `Use another agent type for now, and tell the user that the "${definition.name}" agent type asks for a reasoning level its model does not have.`
              : `Use another agent type, and say in your report that the "${definition.name}" agent type asks for a reasoning level its model does not have.`,
      });
    }
    // Mức suy luận sai nằm trong file định nghĩa: bỏ nó, chạy với mức mặc định của model, và nói rõ với người giao.
    const { thinking: _dropped, ...spec } = plan.spec;
    return { spec, unsupported: [...plan.unsupported, { field: "thinking", reason: `model ${plan.spec.provider} has no reasoning level "${level}"; ${has}` }] };
  }

  private async modelsOf(provider: string): Promise<HostModel[]> {
    const cached = this.modelLists.get(provider);
    if (cached && this.clock.now() - cached.at < MODEL_LIST_TTL_MS) return cached.models;
    const models = await this.host.listModels(provider);
    this.modelLists.set(provider, { at: this.clock.now(), models });
    return models;
  }

  /** Các model trong `modelChoices` mà host không chạy được, kèm lý do: để báo cho người lúc khởi động. */
  async unusable(): Promise<Array<{ model: string; reason: string }>> {
    const unusable: Array<{ model: string; reason: string }> = [];
    for (const choice of this.modelChoices) {
      const [family = "", ...model] = choice.split("/");
      const id = model.join("/");
      try {
        if (!(await this.modelsOf(family)).some((candidate) => candidate.id === id || candidate.aliases.includes(id))) unusable.push({ model: choice, reason: "the agent host does not list it" });
      } catch (error) {
        unusable.push({ model: choice, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    return unusable;
  }
}

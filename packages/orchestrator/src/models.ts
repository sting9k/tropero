import { TroperoError, isTroperoError, type Clock } from "@tropero/core";
import { planLaunch, type AgentDefinition } from "@tropero/definitions";
import type { HostAdapter, HostModel } from "@tropero/host";
import type { SessionRow } from "@tropero/ledger";

/** The host's model list only changes when the user reinstalls a provider. */
const MODEL_LIST_TTL_MS = 10 * 60_000;

export class Models {
  private readonly host: HostAdapter;
  private readonly clock: Clock;
  private readonly modelChoices: readonly string[];
  private readonly onUnsupported: "drop" | "fail";
  private readonly modelLists = new Map<string, { at: number; models: HostModel[] }>();

  constructor(deps: { host: HostAdapter; clock: Clock; modelChoices: readonly string[]; onUnsupported: "drop" | "fail" }) {
    this.host = deps.host;
    this.clock = deps.clock;
    this.modelChoices = deps.modelChoices;
    this.onUnsupported = deps.onUnsupported;
  }

  /**
   * The delegator's choice (D52) overrides the agent kind's, then both are checked against the host. Pi silently runs `medium` on a
   * thinking level it does not know, so ask before creating.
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
      // The kind declares a thinking level but the host cannot list models: run as before, and the host checks at creation.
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
    // The thinking level in the definition file is wrong: drop it, run with the model's default, and tell the delegator.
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

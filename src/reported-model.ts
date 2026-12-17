import type { SessionConfigOption } from "@agentclientprotocol/sdk/unstable";
import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";

export const MODEL_CONFIG_ID = "model";

const MODEL_CONTEXT_HINT_PATTERN = /\[(\d+m)\]$/i;
const CONTEXT_HINT_SUFFIX_PATTERN = /-(\d+m)$/i;

export function stripContextHints(value: string): string {
  return value.replace(/\[\d+m\]/gi, "").replace(CONTEXT_HINT_SUFFIX_PATTERN, "");
}

export function canonicalizeModelId(value: string): string {
  return value.trim().toLowerCase().replace(CONTEXT_HINT_SUFFIX_PATTERN, "[$1]");
}

export function contextHintOf(value: string): string | null {
  return canonicalizeModelId(value).match(MODEL_CONTEXT_HINT_PATTERN)?.[1] ?? null;
}

// A transcript can omit a context hint. Two explicit windows are never interchangeable.
function sameReportedModel(a: string, b: string): boolean {
  return (
    a === b ||
    a.replace(MODEL_CONTEXT_HINT_PATTERN, "") === b ||
    b.replace(MODEL_CONTEXT_HINT_PATTERN, "") === a
  );
}

export function resolveReportedModel(models: ModelInfo[], modelId: string): ModelInfo | undefined {
  const id = canonicalizeModelId(modelId);
  return (
    models.find((model) => canonicalizeModelId(model.value) === id) ??
    models.find(
      (model) =>
        model.resolvedModel !== undefined && canonicalizeModelId(model.resolvedModel) === id,
    ) ??
    models.find(
      (model) =>
        model.resolvedModel !== undefined &&
        sameReportedModel(canonicalizeModelId(model.resolvedModel), id),
    )
  );
}

export function matchResumedModel(models: ModelInfo[], liveModel: string): ModelInfo {
  return (
    resolveReportedModel(models, liveModel) ?? {
      value: liveModel,
      displayName: liveModel,
      description: "",
    }
  );
}

/** The display name of the model id `model` in `modelInfos`, if it is there. */
export function modelDisplayName(modelInfos: ModelInfo[], model: string): string | undefined {
  let byModel = displayNameCache.get(modelInfos);
  if (!byModel) displayNameCache.set(modelInfos, (byModel = new Map()));
  if (!byModel.has(model)) {
    const info = modelInfos.find((info) => info.value === model || info.resolvedModel === model);
    byModel.set(model, info?.displayName);
  }
  return byModel.get(model);
}

/** {@link modelDisplayName} per model list, which a session replaces and never edits. */
const displayNameCache = new WeakMap<ModelInfo[], Map<string, string | undefined>>();

/** The flat entries of a session's `model` select option. */
function modelOptionEntries(option: SessionConfigOption): Array<{ value: string; name: string }> {
  if (option.type !== "select") return [];
  return option.options.flatMap((entry) =>
    "value" in entry ? [{ value: entry.value, name: entry.name }] : entry.options,
  );
}

/**
 * The entry of the `model` option among `configOptions` for `model`, a model
 * id that a response reported, so that a client can compare it with the
 * session's own model. Best first:
 *
 * 1. the current entry, when it runs that model up to a context hint: a
 *    session on `opus[1m]` or `default` that answers as `claude-opus-4-6`;
 * 2. the entry whose value or resolved model is that id;
 * 3. an entry that runs that model up to a context hint.
 *
 * Among several entries for one model, a concrete entry comes before
 * `default`, as in the model picker. Undefined when no entry
 * matches. A model's resolved id comes from `modelInfos`
 * (`ModelInfo.resolvedModel`), the wire id that a response reports, as for
 * {@link matchResumedModel}. It is compared as it is: a dated id such as
 * `claude-haiku-4-5-20251001` matches only the same dated id.
 */
export function modelEntryFor(
  configOptions: readonly SessionConfigOption[],
  modelInfos: ModelInfo[],
  model: string,
): { value: string; name: string } | undefined {
  // Each response of a subagent reports its model, so the result is kept per
  // list. A session replaces its lists on a change and never edits them.
  let byInfos = modelEntryCache.get(configOptions);
  if (!byInfos) modelEntryCache.set(configOptions, (byInfos = new WeakMap()));
  let byModel = byInfos.get(modelInfos);
  if (!byModel) byInfos.set(modelInfos, (byModel = new Map()));
  if (byModel.has(model)) return byModel.get(model);
  const entry = findModelEntry(configOptions, modelInfos, model);
  byModel.set(model, entry);
  return entry;
}

const modelEntryCache = new WeakMap<
  readonly SessionConfigOption[],
  WeakMap<ModelInfo[], Map<string, { value: string; name: string } | undefined>>
>();

function findModelEntry(
  configOptions: readonly SessionConfigOption[],
  modelInfos: ModelInfo[],
  model: string,
): { value: string; name: string } | undefined {
  const option = configOptions.find((candidate) => candidate.id === MODEL_CONFIG_ID);
  if (option?.type !== "select") return undefined;
  // Concrete entries first; `sort` keeps the list order otherwise.
  const entries = modelOptionEntries(option).sort(
    (left, right) => Number(left.value === "default") - Number(right.value === "default"),
  );
  const observed = canonicalizeModelId(model);
  const resolved = (value: string) =>
    canonicalizeModelId(modelInfos.find((info) => info.value === value)?.resolvedModel ?? value);
  const sameModel = (value: string) => sameReportedModel(resolved(value), observed);
  const current = entries.find((entry) => entry.value === option.currentValue);
  if (current && sameModel(current.value)) return current;
  return (
    entries.find((entry) => entry.value === model || resolved(entry.value) === observed) ??
    entries.find((entry) => sameModel(entry.value))
  );
}

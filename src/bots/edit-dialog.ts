import type { MessageKey } from "../i18n";
import { formatHttpDetail } from "../protocol/http-error";
import { displayNameProblem } from "./edit";
import { profileIdProblem, type NameProblem } from "./names";

export const TOOL_SEARCH_MIN = 6;

export interface ModelChoice {
  id: string;
  label: string;
  provider: string;
}

export function groupModels(models: ModelChoice[]): { provider: string; models: ModelChoice[] }[] {
  const order: string[] = [];
  const groups = new Map<string, ModelChoice[]>();
  for (const model of models) {
    const provider = model.provider.trim() || "—";
    const bucket = groups.get(provider);
    if (bucket) bucket.push(model);
    else {
      order.push(provider);
      groups.set(provider, [model]);
    }
  }
  return order.map((provider) => ({ provider, models: groups.get(provider) ?? [] }));
}

export function filterNamed<T extends { name: string; description?: string }>(
  rows: T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter(
    (row) =>
      row.name.toLowerCase().includes(needle) ||
      (row.description ?? "").toLowerCase().includes(needle),
  );
}

export function profileNameLiveProblem(
  isDefault: boolean,
  value: string,
): NameProblem | "long" | null {
  return isDefault ? displayNameProblem(value) : profileIdProblem(value);
}

export function profileDirty(input: {
  name: string;
  savedName: string;
  description: string;
  savedDescription: string;
  color: string;
  savedColor: string;
}): boolean {
  return (
    input.name !== input.savedName ||
    input.description !== input.savedDescription ||
    input.color.toLowerCase() !== input.savedColor.toLowerCase()
  );
}

export function soulDirty(
  model: string,
  savedModel: string,
  soul: string,
  savedSoul: string,
  provider = "",
  savedProvider = "",
): boolean {
  return model !== savedModel || soul !== savedSoul || provider !== savedProvider;
}

export type ModelSavePlan =
  { action: "skip" } | { action: "missing" } | { action: "save"; provider: string; model: string };

/**
 * Provider comes from the picker entry stored on the form.
 * An unchanged or free-form model keeps the profile's current provider.
 * The model route is skipped when neither field changed.
 */
export function modelSavePlan(input: {
  model: string;
  savedModel: string;
  provider: string;
  savedProvider: string;
  catalog: ModelChoice[];
}): ModelSavePlan {
  const model = input.model.trim();
  const savedModel = input.savedModel.trim();
  const savedProvider = input.savedProvider.trim();
  const explicit = input.provider.trim();
  const matches = input.catalog.filter((item) => item.id === model);
  const provider = explicit || (matches.length === 1 ? matches[0].provider.trim() : "");
  if (model === savedModel && provider === savedProvider) return { action: "skip" };
  if (!model || !provider) return { action: "missing" };
  return { action: "save", provider, model };
}

export async function persistPersona(input: {
  model: string;
  savedModel: string;
  provider: string;
  savedProvider: string;
  soul: string;
  savedSoul: string;
  catalog: ModelChoice[];
  saveModel: (assignment: { provider: string; model: string }) => Promise<unknown>;
  saveSoul: (content: string) => Promise<unknown>;
}): Promise<{ status: "missing" } | { status: "saved"; provider: string; model: string }> {
  const plan = modelSavePlan(input);
  if (plan.action === "missing") return { status: "missing" };
  if (plan.action === "save") await input.saveModel({ provider: plan.provider, model: plan.model });
  if (input.soul !== input.savedSoul) await input.saveSoul(input.soul);
  return {
    status: "saved",
    provider: plan.action === "save" ? plan.provider : input.provider.trim(),
    model: plan.action === "save" ? plan.model : input.model.trim(),
  };
}

export function canDeleteProfile(name: string): boolean {
  return name !== "default";
}

export function deleteConfirmed(typed: string, name: string): boolean {
  return canDeleteProfile(name) && typed === name;
}

/** Rename refused by the gateway. The raw pipe message stays off the screen. */
export class RenameError extends Error {
  readonly status: string;
  readonly scope: boolean;

  constructor(raw: string) {
    super(raw);
    this.name = "RenameError";
    this.status = raw.match(/HTTP\s+(\d{3})/i)?.[1] ?? "";
    this.scope = /profile_scope_mismatch|native-profile-registry|native_profile_registry/i.test(
      raw,
    );
  }
}

export function modalErrorText(error: unknown, t: (key: MessageKey) => string): string {
  if (error instanceof RenameError) {
    if (error.scope) return t("bot.renameScope");
    if (error.status) return t("bot.renameHttp").replace("{status}", error.status);
    return t("bot.renameFailed");
  }
  const raw = error instanceof Error ? error.message : String(error);
  const pipe = raw.indexOf("|");
  const body = (pipe > 0 ? raw.slice(pipe + 1) : raw).replace(/^HTTP\s+\d{3}:\s*/i, "").trim();
  const text = formatHttpDetail(body);
  return text || t("error.http");
}

export type EditTab = "profile" | "tools" | "soul" | "access";

/**
 * How the open tab of Edit bot saves. Profile and Model and persona are forms:
 * their edits wait for Save and Cancel drops them. Tools and Access are
 * switches and lists that the gateway applies on each change (an MCP server is
 * tested when it is added, a connector signs in in the browser), so on those
 * tabs the footer says so and shows Save only while a form tab still has
 * unsaved edits, which Save writes from any tab.
 */
export function saveMode(
  tab: EditTab,
  dirty: { profile: boolean; soul: boolean },
): { kind: "form" | "instant"; pending: ("profile" | "soul")[]; showSave: boolean } {
  const pending = [
    ...(dirty.profile ? (["profile"] as const) : []),
    ...(dirty.soul ? (["soul"] as const) : []),
  ];
  const kind = tab === "tools" || tab === "access" ? "instant" : "form";
  return { kind, pending, showSave: kind === "form" || pending.length > 0 };
}

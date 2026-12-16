/**
 * Provider connection for the signed-in gateway session.
 *
 * The password-login cookie that reads /api/model/options also authorizes
 * PUT /api/env and POST /api/model/set. The installed app sends that cookie
 * from Rust with no Origin header. /api/env/reveal is a separate token-gated
 * read and is never called. A saved key is not returned to the UI.
 */

import { redactValue } from "../chat/native";
import { redact } from "../debug";
import { parseServerUrl } from "../protocol/auth";
import { gatewayRest } from "../protocol/rest";

/** Sentinel for a new Ollama or other OpenAI-compatible endpoint. It is not a gateway slug. */
export const CUSTOM_ENDPOINT = "__custom__";

const ENV_KEY = /^[A-Z][A-Z0-9_]{0,127}$/;

export type AuthKind = "api_key" | "oauth" | "external_process" | "local" | "none";

export interface CatalogModel {
  id: string;
  label: string;
}

export interface CatalogProvider {
  slug: string;
  label: string;
  models: CatalogModel[];
  aliases: string[];
  authenticated: boolean;
  authType: AuthKind;
  keyEnv: string;
  baseUrl: string;
  endpoint: boolean;
}

export interface ProviderCatalog {
  provider: string;
  model: string;
  providers: CatalogProvider[];
}

export interface EnvVarStatus {
  key: string;
  provider: string;
  set: boolean;
  password: boolean;
  primary: boolean;
}

export interface ModelAssignment {
  scope: "main";
  provider: string;
  model: string;
  base_url?: string;
  api_key?: string;
  confirm_expensive_model?: boolean;
}

export interface ProviderSavePlan {
  envKey?: string;
  envValue?: string;
  /** Absent when this save only stores the provider key. */
  assignment?: ModelAssignment;
}

export interface ProviderDraft {
  providerSlug: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  confirmExpensive: boolean;
}

export interface ModelSetResult {
  ok: boolean;
  confirmRequired: boolean;
  confirmMessage: string;
}

export type ProviderPlanCode = "model" | "url" | "key" | "masked" | "provider";

export class ProviderPlanError extends Error {
  readonly code: ProviderPlanCode;

  constructor(code: ProviderPlanCode) {
    super(code);
    this.name = "ProviderPlanError";
    this.code = code;
  }
}

/** A failed provider save. `keyStored` means the gateway already accepted the key. */
export class ProviderSaveError extends Error {
  readonly keyStored: boolean;

  constructor(message: string, keyStored: boolean) {
    super(message);
    this.name = "ProviderSaveError";
    this.keyStored = keyStored;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringField(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value.trim() : "";
}

export function isEnvKey(value: string): boolean {
  return ENV_KEY.test(value);
}

function authKind(value: string): AuthKind {
  if (
    value === "api_key" ||
    value === "oauth" ||
    value === "external_process" ||
    value === "local"
  ) {
    return value;
  }
  return "none";
}

function parseModels(value: unknown): CatalogModel[] {
  if (!Array.isArray(value)) return [];
  const models: CatalogModel[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const id = item.trim();
      if (id) models.push({ id, label: id });
      continue;
    }
    const row = asRecord(item);
    if (!row) continue;
    const id = stringField(row, "id") || stringField(row, "name");
    if (!id) continue;
    models.push({ id, label: stringField(row, "name") || id });
  }
  return models;
}

function parseAliases(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/** Read the options payload. `redacted_value` is ignored so a full key cannot reach the UI. */
export function parseProviderCatalog(payload: unknown): ProviderCatalog {
  const body = asRecord(payload) ?? {};
  const rows = Array.isArray(body.providers) ? body.providers : [];
  const providers: CatalogProvider[] = [];
  for (const item of rows) {
    const row = asRecord(item);
    if (!row) continue;
    const slug = stringField(row, "slug") || stringField(row, "id");
    if (!slug || slug.length > 80 || providers.some((provider) => provider.slug === slug)) continue;
    const rawAuth = stringField(row, "auth_type") || stringField(row, "authType");
    const rawKey = stringField(row, "key_env") || stringField(row, "keyEnv");
    const baseUrl = stringField(row, "base_url") || stringField(row, "baseUrl");
    const keyEnv = isEnvKey(rawKey) ? rawKey : "";
    const authenticated = row.authenticated === true;
    // An authenticated row often omits auth_type and key_env. That pair is an
    // API-key provider, so Ollama Cloud keeps a key field after the key exists.
    // A declared type such as oauth_device_code is left as parsed.
    let authType = authKind(rawAuth);
    if (authenticated && rawAuth.length === 0 && keyEnv.length === 0) authType = "api_key";
    const endpoint =
      slug === "custom" || slug === "local" || row.is_user_defined === true || baseUrl.length > 0;
    providers.push({
      slug,
      label: stringField(row, "name") || stringField(row, "label") || slug,
      models: parseModels(row.models),
      aliases: parseAliases(row.aliases),
      authenticated,
      authType,
      keyEnv,
      baseUrl,
      endpoint,
    });
  }
  return {
    provider: stringField(body, "provider"),
    model: stringField(body, "model"),
    providers,
  };
}

function envRecord(payload: unknown): Record<string, unknown> | null {
  const body = asRecord(payload);
  if (!body) return null;
  return asRecord(body.vars) ?? asRecord(body.env) ?? asRecord(body.variables) ?? body;
}

/** Read which credential names are set. The preview text from the gateway is dropped. */
export function parseEnvCatalog(payload: unknown): EnvVarStatus[] {
  const rows = envRecord(payload);
  if (!rows) return [];
  const vars: EnvVarStatus[] = [];
  for (const [key, value] of Object.entries(rows)) {
    if (!isEnvKey(key)) continue;
    const row = asRecord(value);
    if (!row) continue;
    const password = row.is_password === true || /(?:_API_KEY|_TOKEN|_SECRET)$/.test(key);
    vars.push({
      key,
      provider: stringField(row, "provider"),
      set: row.is_set === true,
      password,
      primary: row.provider_primary === true,
    });
  }
  return vars;
}

export function primaryEnvKey(env: EnvVarStatus[], providerSlug: string): string {
  const rows = env.filter((item) => item.provider === providerSlug);
  return (
    rows.find((item) => item.primary && item.password)?.key ??
    rows.find((item) => item.password)?.key ??
    ""
  );
}

/**
 * Env name for one catalog provider. An authenticated options row often omits
 * `key_env`. The env listing is used when it names the slug or an alias. When
 * it names no provider, the only saved password is that key. Several unnamed
 * saved passwords stay unresolved, so a save cannot overwrite the wrong one.
 */
function providerEnvKey(provider: CatalogProvider, env: EnvVarStatus[]): string {
  if (provider.keyEnv) return provider.keyEnv;
  const named = primaryEnvKey(env, provider.slug);
  if (named) return named;
  for (const alias of provider.aliases) {
    const key = primaryEnvKey(env, alias);
    if (key) return key;
  }
  const unnamed = env.filter((item) => item.password && item.set && item.provider.length === 0);
  if (unnamed.length !== 1) return "";
  return unnamed[0]?.key ?? "";
}

export function providerKeyState(
  provider: CatalogProvider | null,
  env: EnvVarStatus[],
): { key: string; set: boolean } {
  if (!provider) return { key: "", set: false };
  const key = providerEnvKey(provider, env);
  if (!key) return { key: "", set: provider.authenticated };
  const row = env.find((item) => item.key === key);
  if (!row) return { key, set: provider.authenticated };
  return { key, set: row.set };
}

export function acceptsApiKey(provider: CatalogProvider | null, custom: boolean): boolean {
  if (custom) return true;
  if (!provider) return false;
  if (provider.authType === "oauth" || provider.authType === "external_process") return false;
  if (provider.authType === "local" && !provider.endpoint) return false;
  return provider.endpoint || provider.authType === "api_key" || provider.keyEnv.length > 0;
}

export function normalizeEndpointUrl(input: string): string {
  const url = parseServerUrl(input);
  const path = url.pathname.replace(/\/$/, "");
  return `${url.origin}${path}`;
}

function cleanModel(value: string): string {
  const model = value.trim();
  if (!model || model.length > 200 || /[\r\n]/.test(model)) throw new ProviderPlanError("model");
  return model;
}

function looksRedacted(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  if (text.includes("•")) return true;
  if (/^\[redacted\]$/i.test(text)) return true;
  return /^[•*.\s]+$/.test(text) && text.length >= 4;
}

function endpointBase(typed: string, fallback: string): string {
  try {
    return normalizeEndpointUrl(typed.trim() || fallback);
  } catch {
    throw new ProviderPlanError("url");
  }
}

function withConfirm(assignment: ModelAssignment, confirm: boolean): ModelAssignment {
  if (!confirm) return assignment;
  return { ...assignment, confirm_expensive_model: true };
}

/**
 * Decide the gateway writes for one save. A catalog key goes to /api/env, never to model/set.
 * When the provider has no models yet, a new key is stored alone so the catalog can be
 * loaded before a main model is chosen.
 */
export function planProviderSave(
  catalog: ProviderCatalog,
  env: EnvVarStatus[],
  draft: ProviderDraft,
): ProviderSavePlan {
  const custom = draft.providerSlug === CUSTOM_ENDPOINT;
  const row = custom
    ? null
    : (catalog.providers.find((item) => item.slug === draft.providerSlug) ?? null);
  if (!custom && !row) throw new ProviderPlanError("provider");
  const secret = acceptsApiKey(row, custom) ? draft.apiKey.trim() : "";
  if (looksRedacted(secret)) throw new ProviderPlanError("masked");
  if (!custom && row && row.models.length === 0 && secret) {
    const envKey = providerEnvKey(row, env);
    if (envKey) return { envKey, envValue: secret };
  }
  const model = cleanModel(draft.model);
  const endpoint = custom || Boolean(row && row.endpoint);
  if (!endpoint) {
    const assignment = withConfirm(
      { scope: "main", provider: row!.slug, model },
      draft.confirmExpensive,
    );
    if (!secret) return { assignment };
    const envKey = providerEnvKey(row!, env);
    if (!envKey) throw new ProviderPlanError("key");
    return { envKey, envValue: secret, assignment };
  }
  const base = endpointBase(draft.baseUrl, row?.baseUrl ?? "");
  const provider = custom ? "custom" : row!.slug;
  const assignment = withConfirm(
    { scope: "main", provider, model, base_url: base },
    draft.confirmExpensive,
  );
  const envKey = row?.keyEnv ?? "";
  if (secret && envKey) return { envKey, envValue: secret, assignment };
  if (secret) assignment.api_key = secret;
  return { assignment };
}

export function parseModelSet(payload: unknown): ModelSetResult {
  const body = asRecord(payload) ?? {};
  if (body.confirm_required === true) {
    return {
      ok: false,
      confirmRequired: true,
      confirmMessage: typeof body.confirm_message === "string" ? body.confirm_message : "",
    };
  }
  if (body.ok === false) {
    const detail = stringField(body, "detail") || stringField(body, "error") || "save_failed";
    throw new ProviderSaveError(detail, false);
  }
  return { ok: true, confirmRequired: false, confirmMessage: "" };
}

export function hideSecret(error: unknown, secret: string, keyStored = false): ProviderSaveError {
  const raw = error instanceof Error ? error.message : String(error);
  const stored = keyStored || (error instanceof ProviderSaveError && error.keyStored);
  const trimmed = secret.trim();
  const message = trimmed.length >= 8 ? redactValue(redact(raw), trimmed) : redact(raw);
  return new ProviderSaveError(message, stored);
}

function profileQuery(path: string, profile: string, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  const name = profile.trim();
  if (name) params.set("profile", name);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export async function loadProviderConnection(
  base: string,
  profile: string,
): Promise<{ catalog: ProviderCatalog; env: EnvVarStatus[] }> {
  const [options, env] = await Promise.all([
    gatewayRest(
      base,
      "GET",
      profileQuery("/api/model/options", profile, { include_unconfigured: "true" }),
    ),
    gatewayRest(base, "GET", profileQuery("/api/env", profile)),
  ]);
  return { catalog: parseProviderCatalog(options), env: parseEnvCatalog(env) };
}

/**
 * Write the key, then the main model when the plan has one. The returned object
 * never includes the key. A catalog key is stored by PUT /api/env before model/set,
 * so a later model error still reports `keyStored`. A key-only plan does not call
 * model/set.
 */
export async function saveProviderConnection(
  base: string,
  profile: string,
  plan: ProviderSavePlan,
): Promise<ModelSetResult> {
  const secret = plan.envValue || plan.assignment?.api_key || "";
  let stored = false;
  try {
    if (plan.envKey && plan.envValue) {
      await gatewayRest(base, "PUT", profileQuery("/api/env", profile), {
        key: plan.envKey,
        value: plan.envValue,
        provider_setup: true,
      });
      stored = true;
    }
    if (!plan.assignment) return { ok: true, confirmRequired: false, confirmMessage: "" };
    const body = await gatewayRest(
      base,
      "POST",
      profileQuery("/api/model/set", profile),
      plan.assignment,
    );
    return parseModelSet(body);
  } catch (error) {
    throw hideSecret(error, secret, stored);
  }
}

export async function removeProviderKey(base: string, profile: string, key: string): Promise<void> {
  if (!isEnvKey(key)) throw new ProviderPlanError("key");
  await gatewayRest(base, "DELETE", profileQuery("/api/env", profile), { key });
}

/**
 * One action's providers: which service runs it (Brave, Tavily or Nous for
 * web search, Browserbase or a local browser for automation…), whether each is
 * ready, and the keys it needs. The gateway serves the same matrix the Hermes
 * Agent's Actions page and `hermes tools` use:
 *
 * - `GET  /api/tools/toolsets/{name}/config` lists the providers.
 * - `PUT  /api/tools/toolsets/{name}/provider` picks one.
 * - `PUT  /api/tools/toolsets/{name}/env` writes the keys of its providers.
 *
 * No key value is ever read back: a row only says whether a key is set.
 */

import { gatewayRest } from "../protocol/rest";

export type ProviderStatus = "ready" | "needs_keys" | "needs_auth" | "needs_setup" | "";

export interface ProviderKey {
  key: string;
  /** What the gateway calls it ("Brave Search API key"). */
  prompt: string;
  url: string;
  set: boolean;
}

export interface ActionProvider {
  name: string;
  /** Short note such as "Free tier" or "Paid". */
  tag: string;
  badge: string;
  keys: ProviderKey[];
  active: boolean;
  status: ProviderStatus;
  /** Runs through the Nous subscription: signing in happens in the Hermes Agent. */
  managed: boolean;
  /** Needs an install step that only the Hermes Agent runs. */
  postSetup: boolean;
}

export interface ActionConfig {
  /** False when the action has no providers to pick from. */
  hasProviders: boolean;
  providers: ActionProvider[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

const STATUSES: ProviderStatus[] = ["ready", "needs_keys", "needs_auth", "needs_setup"];

function parseKeys(value: unknown): ProviderKey[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row): ProviderKey[] => {
    if (!isRecord(row)) return [];
    const key = text(row.key);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return [];
    return [
      {
        key,
        prompt: text(row.prompt) || key,
        url: safeUrl(text(row.url)),
        set: row.is_set === true,
      },
    ];
  });
}

export function parseActionConfig(payload: unknown): ActionConfig {
  if (!isRecord(payload)) return { hasProviders: false, providers: [] };
  const rows = Array.isArray(payload.providers) ? payload.providers.filter(isRecord) : [];
  const providers = rows.flatMap((row): ActionProvider[] => {
    const name = text(row.name).trim();
    if (!name) return [];
    const keys = parseKeys(row.env_vars);
    const raw = text(row.status) as ProviderStatus;
    // An older gateway has no status: a provider with every key set is ready.
    const status: ProviderStatus = STATUSES.includes(raw)
      ? raw
      : keys.some((key) => !key.set)
        ? "needs_keys"
        : "";
    return [
      {
        name,
        tag: text(row.tag),
        badge: text(row.badge),
        keys,
        active: row.is_active === true,
        status,
        managed: !!row.managed_nous_feature || row.requires_nous_auth === true,
        postSetup: !!text(row.post_setup),
      },
    ];
  });
  return { hasProviders: payload.has_category !== false && providers.length > 0, providers };
}

/** The provider the action runs on now, or null. */
export function activeProvider(config: ActionConfig): ActionProvider | null {
  return config.providers.find((row) => row.active) ?? null;
}

/** A gateway can refuse inside a 200 (`{ ok: false, detail }`): that is a failure too. */
export function refusedInBody(body: unknown): Error | null {
  if (!isRecord(body) || body.ok !== false) return null;
  const why = text(body.detail) || text(body.error) || text(body.message);
  return new Error(why || "The gateway refused the change.");
}

function toolsetPath(name: string, part: string, profile: string): string {
  const query = profile.trim() ? `?${new URLSearchParams({ profile: profile.trim() })}` : "";
  return `/api/tools/toolsets/${encodeURIComponent(name)}/${part}${query}`;
}

export async function loadActionConfig(
  base: string,
  profile: string,
  toolset: string,
): Promise<ActionConfig> {
  return parseActionConfig(await gatewayRest(base, "GET", toolsetPath(toolset, "config", profile)));
}

export interface ProviderPick {
  /** The pick runs through the Nous subscription, and this account cannot use it yet. */
  needsNousSignIn: boolean;
}

export async function selectActionProvider(
  base: string,
  profile: string,
  toolset: string,
  provider: string,
): Promise<ProviderPick> {
  const body = await gatewayRest(base, "PUT", toolsetPath(toolset, "provider", profile), {
    provider,
  });
  const refused = refusedInBody(body);
  if (refused) throw refused;
  return { needsNousSignIn: isRecord(body) && body.needs_nous_auth === true };
}

/** Write the typed keys of one action's providers. Blank values are not sent. */
export async function saveActionKeys(
  base: string,
  profile: string,
  toolset: string,
  values: Record<string, string>,
): Promise<void> {
  const env = Object.fromEntries(
    Object.entries(values).filter(([key, value]) => /^[A-Za-z_]\w*$/.test(key) && value.trim()),
  );
  if (Object.keys(env).length === 0) return;
  const refused = refusedInBody(
    await gatewayRest(base, "PUT", toolsetPath(toolset, "env", profile), { env }),
  );
  if (refused) throw refused;
}

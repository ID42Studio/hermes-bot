/**
 * Keys: the `.env` variables of one bot (profile) that its actions, skills,
 * scripts and MCP servers read. The gateway lists them in `GET /api/env`, one
 * row per name with a `category`. This module keeps two of them:
 *
 * - `tool`: keys an action needs, such as a web search or browser service.
 * - `custom`: names the gateway does not define itself, added by the user.
 *
 * Provider keys live in Settings > Model and gateways, messaging credentials
 * and server settings stay in the Hermes web app. The listing carries only
 * whether a value is set: this module never reads a value back, and the
 * `/api/env/reveal` route is not used.
 */

import { refusedInBody } from "../bots/toolset-config";
import { gatewayRest } from "../protocol/rest";

export type KeyGroup = "tool" | "custom";

export interface KeyRow {
  key: string;
  group: KeyGroup;
  description: string;
  /** Where to get the key, when the gateway knows. */
  url: string;
  set: boolean;
  /** A secret: typed into a password field. Settings such as a project id are not. */
  password: boolean;
  /** Tool names that read the key. */
  tools: string[];
  advanced: boolean;
}

/** The gateway's own env-name rule (hermes_cli/config.py `_ENV_VAR_NAME_RE`). */
export const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_KEY_LENGTH = 128;

export type KeyNameProblem = "empty" | "shape" | "taken";

/**
 * Why a new custom name cannot be added, or null. A name that differs from
 * another only by case is taken too: Windows folds env names to one variable.
 */
export function keyNameProblem(name: string, existing: readonly string[]): KeyNameProblem | null {
  const trimmed = name.trim();
  if (!trimmed) return "empty";
  if (trimmed.length > MAX_KEY_LENGTH || !KEY_NAME.test(trimmed)) return "shape";
  const folded = trimmed.toUpperCase();
  if (existing.some((key) => key.toUpperCase() === folded)) return "taken";
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The rows of `GET /api/env`, which is an object keyed by name (some builds wrap it in `env`). */
function envRows(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload)) return null;
  if (isRecord(payload.env)) return payload.env;
  return payload;
}

/** Every name the gateway listed, in any category: a new custom name must not repeat one. */
export function listedKeyNames(payload: unknown): string[] {
  const rows = envRows(payload);
  if (!rows) return [];
  return Object.keys(rows).filter((key) => KEY_NAME.test(key));
}

/**
 * The tool and custom rows of `GET /api/env`. Messaging credentials that the
 * gateway's channel pages own (`channel_managed`) are left out, like the web
 * app does. Set keys come first, then by name.
 */
export function parseKeys(payload: unknown): KeyRow[] {
  const rows = envRows(payload);
  if (!rows) return [];
  const out: KeyRow[] = [];
  for (const [key, value] of Object.entries(rows)) {
    if (!KEY_NAME.test(key) || !isRecord(value)) continue;
    if (value.channel_managed === true) continue;
    const category = text(value.category);
    const group: KeyGroup | null =
      category === "tool"
        ? "tool"
        : category === "custom" || value.custom === true
          ? "custom"
          : null;
    if (!group) continue;
    out.push({
      key,
      group,
      description: text(value.description),
      url: safeUrl(text(value.url)),
      set: value.is_set === true,
      // An unknown custom name could hold anything, so it is a secret unless the gateway says otherwise.
      password: group === "custom" ? value.is_password !== false : value.is_password === true,
      tools: Array.isArray(value.tools)
        ? value.tools.filter((tool): tool is string => typeof tool === "string")
        : [],
      advanced: value.advanced === true,
    });
  }
  return out.sort((a, b) => Number(b.set) - Number(a.set) || a.key.localeCompare(b.key));
}

/** Only http(s) links open from a key row. */
function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function envPath(profile: string): string {
  const name = profile.trim();
  return name ? `/api/env?${new URLSearchParams({ profile: name })}` : "/api/env";
}

export interface KeysListing {
  rows: KeyRow[];
  /** Every listed name, for the custom-name check. */
  names: string[];
}

export async function listKeys(base: string, profile: string): Promise<KeysListing> {
  const payload = await gatewayRest(base, "GET", envPath(profile));
  return { rows: parseKeys(payload), names: listedKeyNames(payload) };
}

/** Write one value. The value goes to the gateway and is not kept. */
export async function saveKey(base: string, profile: string, key: string, value: string) {
  if (!KEY_NAME.test(key)) throw new Error("Invalid key name");
  if (!value.trim()) throw new Error("Empty value");
  const refused = refusedInBody(await gatewayRest(base, "PUT", envPath(profile), { key, value }));
  if (refused) throw refused;
}

export async function removeKey(base: string, profile: string, key: string) {
  if (!KEY_NAME.test(key)) throw new Error("Invalid key name");
  const refused = refusedInBody(await gatewayRest(base, "DELETE", envPath(profile), { key }));
  if (refused) throw refused;
}

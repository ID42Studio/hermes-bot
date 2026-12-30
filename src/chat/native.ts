/** Hermes-native prompts, model picks, and composer dispatch. Pure and easy to test. */

import { REASONING_EFFORTS } from "./session-policy";

export const SERVER_REQUESTS = [
  "approval",
  "clarify",
  "sudo",
  "secret",
  "vault.save_login",
  "vault.unlock_prompt",
  "vault.code",
] as const;

const VAULT_REQUESTS = ["vault.save_login", "vault.unlock_prompt", "vault.code"] as const;

export const APPROVAL_CHOICES = ["once", "session", "always", "deny"] as const;

export type SendMode = "send" | "steer" | "queue" | "stop-send" | "btw" | "background" | "slash";

export interface SlashCommand {
  name: string;
  description: string;
}

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  /** Efforts this model accepts. Empty when the gateway says it does not reason. */
  reasoning: string[];
  /**
   * Whether the gateway says this model has a fast tier.
   * Null means the catalog did not say, so the control stays available.
   */
  supportsFast: boolean | null;
}

export function acceptsServerRequest(method: string): boolean {
  return (SERVER_REQUESTS as readonly string[]).includes(method);
}

export function isVaultRequest(method: string): boolean {
  return (VAULT_REQUESTS as readonly string[]).includes(method);
}

/**
 * `vault.save_login` is answered like the Desktop client: `{value}` is a JSON
 * string `{identifier, password}`. The gateway stores that pair and does not
 * show it to the model. An empty `value` is a refusal.
 */
export function saveLoginAnswer(identifier: string, password: string): { value: string } {
  return { value: JSON.stringify({ identifier: identifier.trim(), password }) };
}

/** `''` is how the gateway records a skipped or declined one-string prompt. */
export function declinedValue(): { value: "" } {
  return { value: "" };
}

/**
 * The decisions the gateway offered, in the card's order. It leaves out the ones
 * it would refuse, such as "always" for a command that must be asked every time.
 * With no list, the four known ones.
 */
export function approvalChoices(raw: unknown): string[] {
  const given = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  if (given.length === 0) return [...APPROVAL_CHOICES];
  const known = APPROVAL_CHOICES.filter((choice) => given.includes(choice));
  const extra = given.filter((choice) => !(APPROVAL_CHOICES as readonly string[]).includes(choice));
  return [...known, ...extra];
}

/** The scheduled tasks one approval covers, a line for each. */
export function approvalJobs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((job: unknown) => {
    if (!job || typeof job !== "object") return [];
    const { name, summary } = job as { name?: unknown; summary?: unknown };
    const line = [name, summary].filter((part) => typeof part === "string" && part).join(": ");
    return line ? [line] : [];
  });
}

/** Drop bookkeeping flags before the payload reaches the gateway. */
export function rpcResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const copy = { ...(result as Record<string, unknown>) };
  delete copy.quiet;
  return copy;
}

export interface FollowUp {
  method: string;
  params: Record<string, unknown>;
  quiet: boolean;
}

/**
 * The blocking server request is answered by id. These methods are the
 * named follow-ups the gateway also accepts (`approval.respond`,
 * `request.answer`). A prompt that came as an event needs none: the client
 * answers it with its own call. Quiet follow-ups carry a secret
 * and must not be written into a banner or a log line.
 * Vault prompts are not followed up: the JSON-RPC result is the whole answer,
 * and a second call would send the password again.
 */
export function followUp(
  requestMethod: string,
  params: Record<string, unknown>,
  result: unknown,
): FollowUp | null {
  const sessionId = typeof params.session_id === "string" ? params.session_id : undefined;
  const requestId = typeof params.request_id === "string" ? params.request_id : undefined;
  const body = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
  if (requestMethod === "approval" && typeof body.choice === "string") {
    return {
      method: "approval.respond",
      params: { session_id: sessionId, request_id: requestId, choice: body.choice },
      quiet: false,
    };
  }
  if (requestMethod === "clarify") {
    // The blocking reply is the JSON-RPC result (`ClarifyResult`). The named
    // `clarify.respond` method is a different per-question shape, so a second
    // call with the batch map would not match the gateway.
    return null;
  }
  if (requestMethod === "sudo" || requestMethod === "secret") {
    const value = typeof body.value === "string" ? body.value : "";
    const id = requestId || (typeof params.id === "string" ? params.id : undefined);
    return {
      method: "request.answer",
      params: { id, result: { value }, profile: params.profile },
      quiet: true,
    };
  }
  if (isVaultRequest(requestMethod)) return null;
  return null;
}

export function secretText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const value = (result as { value?: unknown }).value;
  return typeof value === "string" ? value : "";
}

/** Every secret-shaped piece of an answer, including a password nested in save-login JSON. */
export function sensitiveText(result: unknown): string[] {
  const value = secretText(result);
  if (!value) return [];
  const pieces = [value];
  const password = passwordIn(value);
  if (password && !pieces.includes(password)) pieces.push(password);
  return pieces;
}

function passwordIn(value: string): string {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    const password = (parsed as { password?: unknown }).password;
    return typeof password === "string" ? password : "";
  } catch {
    return "";
  }
}

/** Remove a secret from a diagnostic line. The characters themselves never stay in the log. */
export function redactValue(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[redacted]");
}

export function slashQuery(text: string): string | null {
  if (!text.startsWith("/")) return null;
  if (/\s/.test(text.trim())) return null;
  return text.slice(1);
}

export function slashCommands(payload: unknown): SlashCommand[] {
  const body =
    payload && typeof payload === "object"
      ? (payload as { commands?: unknown; items?: unknown })
      : {};
  const rows = Array.isArray(body.commands)
    ? body.commands
    : Array.isArray(body.items)
      ? body.items
      : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const name = "name" in row && typeof row.name === "string" ? row.name : "";
    if (!name.startsWith("/")) return [];
    const description =
      "description" in row && typeof row.description === "string" ? row.description : "";
    return [{ name, description }];
  });
}

export function classifySlash(text: string): { mode: SendMode; text: string } {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { mode: "send", text: trimmed };
  const [name, ...rest] = trimmed.split(/\s+/);
  const body = rest.join(" ").trim();
  if (name === "/btw") return { mode: "btw", text: body };
  if (name === "/background") return { mode: "background", text: body };
  return { mode: "slash", text: trimmed };
}

function knownEfforts(value: unknown): string[] {
  const levels = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
  return REASONING_EFFORTS.filter((item) => levels.includes(item));
}

/**
 * An explicit effort list wins. `reasoning: false` hides the dial.
 * Silence keeps every known level: the gateway leaves the dial on when a
 * catalog does not name the levels, because hiding it would drop a model that can use it.
 */
function effortList(explicit: unknown, reasoning: unknown): string[] {
  const known = knownEfforts(explicit);
  if (known.length > 0) return [...known];
  if (reasoning === false) return [];
  return [...REASONING_EFFORTS];
}

function fastSupport(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function optionFrom(
  id: string,
  label: string,
  provider: string,
  explicit: unknown,
  reasoning: unknown,
  supportsFast: boolean | null,
): ModelOption {
  return {
    id,
    label: label || id,
    provider,
    reasoning: effortList(explicit, reasoning),
    supportsFast,
  };
}

/** model.options is either the mock's flat list or the server catalog `{providers, model, provider}`. */
export function modelOptions(payload: unknown): {
  current: string;
  provider: string;
  reasoning: string;
  fast: boolean;
  models: ModelOption[];
} {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const fallbackProvider = typeof body.provider === "string" ? body.provider : "";
  const flat = Array.isArray(body.models) ? body.models : [];
  const fromFlat = flat.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const id = "id" in row && typeof row.id === "string" ? row.id : "";
    if (!id) return [];
    const label = "name" in row && typeof row.name === "string" ? row.name : id;
    const provider =
      "provider" in row && typeof row.provider === "string" && row.provider
        ? row.provider
        : fallbackProvider;
    const reasoning = "reasoning" in row ? row.reasoning : undefined;
    const explicit = Array.isArray(reasoning) ? reasoning : undefined;
    const flag = typeof reasoning === "boolean" ? reasoning : undefined;
    const supportsFast = "fast" in row ? fastSupport(row.fast) : null;
    return [optionFrom(id, label, provider, explicit, flag, supportsFast)];
  });
  const providers = Array.isArray(body.providers) ? body.providers : [];
  const fromProviders = providers.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const provider = "slug" in row && typeof row.slug === "string" ? row.slug : fallbackProvider;
    const models = "models" in row && Array.isArray(row.models) ? row.models : [];
    const capabilities =
      "capabilities" in row && row.capabilities && typeof row.capabilities === "object"
        ? (row.capabilities as Record<string, unknown>)
        : {};
    return models.flatMap((model: unknown) => {
      const id =
        typeof model === "string"
          ? model
          : model && typeof model === "object" && "id" in model && typeof model.id === "string"
            ? model.id
            : "";
      if (!id) return [];
      const label =
        model && typeof model === "object" && "name" in model && typeof model.name === "string"
          ? model.name
          : id;
      const cap =
        capabilities[id] && typeof capabilities[id] === "object"
          ? (capabilities[id] as Record<string, unknown>)
          : null;
      const explicit = cap && "reasoning_efforts" in cap ? cap.reasoning_efforts : undefined;
      const flag = cap && typeof cap.reasoning === "boolean" ? cap.reasoning : undefined;
      const supportsFast = cap && "fast" in cap ? fastSupport(cap.fast) : null;
      return [optionFrom(id, label, provider, explicit, flag, supportsFast)];
    });
  });
  const models = fromFlat.length > 0 ? fromFlat : fromProviders;
  const reasoning =
    typeof body.reasoning === "string"
      ? body.reasoning
      : body.reasoning &&
          typeof body.reasoning === "object" &&
          "value" in body.reasoning &&
          typeof body.reasoning.value === "string"
        ? body.reasoning.value
        : "medium";
  const fastValue =
    body.fast && typeof body.fast === "object" && "value" in body.fast
      ? body.fast.value
      : undefined;
  const fast = body.fast === true || fastValue === "fast";
  return {
    current: typeof body.model === "string" ? body.model : (models[0]?.id ?? ""),
    provider: fallbackProvider,
    reasoning,
    fast,
    models,
  };
}

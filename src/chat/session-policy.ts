/**
 * Session model, reasoning, and fast mode.
 *
 * Hermes v0.23.6 refuses `config.set` key=model (`use_session_mutation_model`).
 * Model and reasoning are revision-fenced `session.mutate` calls. Fast mode stays
 * on `config.set` with key `fast` and no scope.
 */

import { RpcError } from "../protocol/frames";

export const REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface PolicyFences {
  revision: number;
  generation: number;
}

export interface PolicyClient {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export type PolicyChange =
  | { kind: "model"; model: string; provider: string }
  | { kind: "reasoning"; effort: string }
  | { kind: "fast"; enabled: boolean };

export interface ModelSelection {
  model: string;
  reasoning: string;
  fast: boolean;
}

const EMPTY: PolicyFences = { revision: 0, generation: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isReasoningEffort(value: string): value is ReasoningEffort {
  return (REASONING_EFFORTS as readonly string[]).includes(value);
}

/** A failed apply puts the header back. A successful one keeps the pick. */
export function selectionAfter(
  previous: ModelSelection,
  patch: { model?: string; reasoning?: string; fast?: boolean },
  applied: boolean,
): ModelSelection {
  if (!applied) return previous;
  return {
    model: patch.model ?? previous.model,
    reasoning: patch.reasoning ?? previous.reasoning,
    fast: typeof patch.fast === "boolean" ? patch.fast : previous.fast,
  };
}

function readRevision(body: Record<string, unknown>): number | undefined {
  if (typeof body.revision === "number") return body.revision;
  const info = isRecord(body.info) ? body.info : null;
  return info && typeof info.revision === "number" ? info.revision : undefined;
}

function readGeneration(body: Record<string, unknown>): number | undefined {
  if (typeof body.execution_generation === "number") return body.execution_generation;
  const info = isRecord(body.info) ? body.info : null;
  if (info && typeof info.execution_generation === "number") return info.execution_generation;
  return typeof body.generation === "number" ? body.generation : undefined;
}

/** Resume snapshots are the session.info the desktop protocol synthesizes. Always adopt revision. */
export function notePolicySnapshot(
  previous: PolicyFences | undefined,
  snapshot: unknown,
): PolicyFences {
  const body = isRecord(snapshot) ? snapshot : {};
  const revision = readRevision(body);
  const generation = readGeneration(body);
  return {
    revision: revision ?? previous?.revision ?? 0,
    generation: generation ?? previous?.generation ?? 0,
  };
}

/** session.info always adopts revision. session.updated adopts it only when it moves forward. */
export function notePolicyEvent(
  current: PolicyFences,
  event: {
    type: string;
    revision?: number;
    execution_generation?: number;
    payload?: Record<string, unknown> | null;
  },
): PolicyFences {
  const payload = event.payload ?? {};
  const seen =
    typeof event.revision === "number"
      ? event.revision
      : typeof payload.revision === "number"
        ? payload.revision
        : undefined;
  let revision = current.revision;
  if (event.type === "session.info" && seen !== undefined) revision = seen;
  if (event.type === "session.updated" && seen !== undefined && seen > revision) revision = seen;
  const raw =
    typeof event.execution_generation === "number"
      ? event.execution_generation
      : payload.execution_generation;
  const generation = typeof raw === "number" && raw > current.generation ? raw : current.generation;
  return { revision, generation };
}

export function modelMutation(input: {
  sessionId: string;
  requestId: string;
  fences: PolicyFences;
  model: string;
  provider: string;
  confirm?: string;
  profile?: string;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = { model: input.model, provider: input.provider };
  if (input.confirm) payload.confirm = input.confirm;
  return fenced(input.sessionId, input.requestId, input.fences, "model", payload, input.profile);
}

export function reasoningMutation(input: {
  sessionId: string;
  requestId: string;
  fences: PolicyFences;
  effort: string;
  profile?: string;
}): Record<string, unknown> {
  return fenced(
    input.sessionId,
    input.requestId,
    input.fences,
    "reasoning",
    { effort: input.effort },
    input.profile,
  );
}

/** Fast mode is still config.set. Scope is only valid for reasoning and yolo. */
export function fastConfig(input: {
  sessionId: string;
  enabled: boolean;
  profile?: string;
}): Record<string, unknown> {
  const params: Record<string, unknown> = {
    session_id: input.sessionId,
    key: "fast",
    value: input.enabled ? "fast" : "normal",
  };
  if (input.profile) params.profile = input.profile;
  return params;
}

function fenced(
  sessionId: string,
  requestId: string,
  fences: PolicyFences,
  operation: "model" | "reasoning",
  payload: Record<string, unknown>,
  profile?: string,
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    session_id: sessionId,
    request_id: requestId,
    expected_revision: fences.revision,
    expected_generation: fences.generation,
    operation,
    payload,
  };
  if (profile) params.profile = profile;
  return params;
}

export function confirmToken(result: unknown): string | null {
  if (!isRecord(result)) return null;
  const asking = result.status === "confirmation_required" || result.confirm_required === true;
  return asking && typeof result.confirm === "string" && result.confirm ? result.confirm : null;
}

function conflictFences(error: unknown): Partial<PolicyFences> | null {
  if (!(error instanceof RpcError) || !isRecord(error.data)) return null;
  const reason = error.data.reason;
  if (reason !== "revision_conflict" && reason !== "stale_generation") return null;
  const revision = typeof error.data.revision === "number" ? error.data.revision : undefined;
  const generation =
    typeof error.data.execution_generation === "number"
      ? error.data.execution_generation
      : typeof error.data.generation === "number"
        ? error.data.generation
        : undefined;
  if (revision === undefined && generation === undefined) return null;
  return { revision, generation };
}

function adoptReceipt(fences: PolicyFences, result: unknown): PolicyFences {
  const body = isRecord(result) ? result : {};
  const revision =
    typeof body.revision === "number" && body.revision >= fences.revision
      ? body.revision
      : fences.revision;
  const generation =
    typeof body.execution_generation === "number" && body.execution_generation > fences.generation
      ? body.execution_generation
      : fences.generation;
  return { revision, generation };
}

async function commit(
  client: PolicyClient,
  sessionId: string,
  fences: PolicyFences,
  operation: "model" | "reasoning",
  payload: Record<string, unknown>,
  profile: string | undefined,
  requestId: () => string,
): Promise<{ result: unknown; fences: PolicyFences }> {
  const send = (current: PolicyFences) =>
    client.request(
      "session.mutate",
      fenced(sessionId, requestId(), current, operation, payload, profile),
    );
  try {
    const result = await send(fences);
    return { result, fences: adoptReceipt(fences, result) };
  } catch (error) {
    const update = conflictFences(error);
    if (!update) throw error;
    const next: PolicyFences = {
      revision: update.revision ?? fences.revision,
      generation: update.generation ?? fences.generation,
    };
    const result = await send(next);
    return { result, fences: adoptReceipt(next, result) };
  }
}

/** Apply one header pick. A fence refusal is retried once with a new request id. */
export async function changeSessionPolicy(
  client: PolicyClient,
  input: {
    sessionId: string;
    profile?: string;
    fences: PolicyFences;
    change: PolicyChange;
    requestId?: () => string;
  },
): Promise<PolicyFences> {
  const requestId = input.requestId ?? (() => crypto.randomUUID());
  if (input.change.kind === "fast") {
    await client.request(
      "config.set",
      fastConfig({
        sessionId: input.sessionId,
        enabled: input.change.enabled,
        profile: input.profile,
      }),
    );
    return input.fences;
  }
  if (input.change.kind === "reasoning" && !isReasoningEffort(input.change.effort)) {
    throw new Error("unsupported reasoning effort");
  }
  const payload =
    input.change.kind === "model"
      ? { model: input.change.model, provider: input.change.provider }
      : { effort: input.change.effort };
  const operation = input.change.kind === "model" ? "model" : "reasoning";
  let committed = await commit(
    client,
    input.sessionId,
    input.fences ?? EMPTY,
    operation,
    payload,
    input.profile,
    requestId,
  );
  if (input.change.kind === "model") {
    const token = confirmToken(committed.result);
    if (token) {
      committed = await commit(
        client,
        input.sessionId,
        committed.fences,
        "model",
        { ...payload, confirm: token },
        input.profile,
        requestId,
      );
      if (confirmToken(committed.result)) throw new Error("confirmation_required");
    }
  }
  return committed.fences;
}

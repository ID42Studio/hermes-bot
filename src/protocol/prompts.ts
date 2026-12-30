/**
 * Approvals and questions the gateway publishes as events.
 *
 * A gateway with session authority sends `approval.request` / `clarify.request`
 * events, lists the open ones as `prompts` in a session snapshot, and takes the
 * answer through `approval.respond` / `clarify.respond`. The rest of the app
 * knows one shape, the server request, so each prompt is turned into one here.
 */

import type { GatewayEvent, ServerRequest } from "./frames";

export type PromptKind = "approval" | "clarify";

/** An open prompt, with what its answer has to name. */
export interface GatewayPrompt {
  id: string;
  kind: PromptKind;
  sessionId: string;
  profile?: string;
  generation: number;
  /** Sequence of the event that opened it, when it came as one. */
  seq?: number;
  /** The replay epoch that sequence belongs to. */
  epoch?: string;
  /** Rows of a batched schedule approval. An allow has to name the ones it keeps. */
  jobs: number[];
  request: ServerRequest;
}

const OPENED: Record<string, PromptKind> = {
  "approval.request": "approval",
  "clarify.request": "clarify",
};

export function openedPrompt(event: GatewayEvent, profile?: string): GatewayPrompt | null {
  const kind = Object.hasOwn(OPENED, event.type) ? OPENED[event.type] : undefined;
  if (!kind || !event.session_id || !event.payload) return null;
  return gatewayPrompt(kind, event.session_id, event.payload, {
    profile,
    seq: event.seq,
    generation: event.execution_generation,
  });
}

/** The id of the prompt an `approval.settled` / `clarify.settled` event closes. */
export function settledPrompt(event: GatewayEvent): string | null {
  if (event.type !== "approval.settled" && event.type !== "clarify.settled") return null;
  const id = event.payload?.prompt_id;
  return typeof id === "string" && id ? id : null;
}

/** The `prompts` a snapshot lists, or null when this gateway does not send the list. */
export function snapshotPrompts(
  body: Record<string, unknown>,
  sessionId: string,
  profile?: string,
): GatewayPrompt[] | null {
  if (!Array.isArray(body.prompts)) return null;
  return body.prompts.flatMap((row: unknown) => {
    if (!row || typeof row !== "object") return [];
    const payload = row as Record<string, unknown>;
    if (payload.kind !== "approval" && payload.kind !== "clarify") return [];
    const prompt = gatewayPrompt(payload.kind, sessionId, payload, { profile });
    if (!prompt) return [];
    prompt.request.replayed = true;
    return [prompt];
  });
}

function gatewayPrompt(
  kind: PromptKind,
  sessionId: string,
  payload: Record<string, unknown>,
  from: { profile?: string; seq?: number; generation?: number },
): GatewayPrompt | null {
  const id = payload.prompt_id;
  const generation = payload.execution_generation ?? from.generation;
  if (typeof id !== "string" || !id || typeof generation !== "number") return null;
  const jobs = Array.isArray(payload.jobs)
    ? payload.jobs.flatMap((job: unknown) => {
        const index = job && typeof job === "object" ? (job as { index?: unknown }).index : null;
        return typeof index === "number" ? [index] : [];
      })
    : [];
  const owner = { session_id: sessionId, ...(from.profile ? { profile: from.profile } : {}) };
  const params =
    kind === "approval"
      ? {
          ...owner,
          request_id: id,
          command: payload.command,
          description: payload.description,
          choices: payload.choices,
          jobs: payload.jobs,
        }
      : {
          ...owner,
          questions: [
            {
              qid: id,
              question: payload.question,
              choices: payload.choices,
              multi_select: payload.multi_select,
            },
          ],
        };
  return {
    id,
    kind,
    sessionId,
    profile: from.profile,
    generation,
    seq: from.seq,
    jobs,
    request: { id, method: kind, params },
  };
}

/** The call that answers a prompt. A question left without an answer sends the empty one, a skip. */
export function promptResponse(
  prompt: GatewayPrompt,
  result: unknown,
): { method: string; params: Record<string, unknown> } {
  const body = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
  const params: Record<string, unknown> = {
    session_id: prompt.sessionId,
    ...(prompt.profile ? { profile: prompt.profile } : {}),
    execution_generation: prompt.generation,
    prompt_id: prompt.id,
  };
  if (prompt.kind === "approval") {
    const choice = typeof body.choice === "string" ? body.choice : "deny";
    params.choice = choice;
    // The card lists every job and offers no way to drop one, so an allow keeps them all.
    if (prompt.jobs.length > 0 && choice !== "deny") params.include = prompt.jobs;
    return { method: "approval.respond", params };
  }
  const answers =
    body.answers && typeof body.answers === "object"
      ? (body.answers as Record<string, unknown>)
      : {};
  const answer = answers[prompt.id];
  params.answer = typeof answer === "string" ? answer : "";
  return { method: "clarify.respond", params };
}

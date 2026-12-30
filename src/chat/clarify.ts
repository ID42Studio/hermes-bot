/** Clarify cards and the JSON-RPC replies a server request must get. */

import type { ServerRequest } from "../protocol/frames";

export type PromptStatus = "open" | "answered" | "expired";

export interface ShownPrompt {
  request: ServerRequest;
  status: PromptStatus;
  locked: Record<string, string | null>;
}

export interface ClarifyQuestion {
  qid: string;
  question: string;
  choices: string[];
  multi: boolean;
}

export type ClarifyOutcome = "submitted" | "timed_out" | "cancelled";

export interface ClarifyResult {
  answers?: Record<string, string | null> | null;
  outcome?: ClarifyOutcome;
}

const QUESTION_CAP = 5;

export function clarifyQuestions(params: Record<string, unknown>): ClarifyQuestion[] {
  const rows = Array.isArray(params.questions) ? params.questions : [];
  const questions: ClarifyQuestion[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const body = row as Record<string, unknown>;
    const question = typeof body.question === "string" ? body.question : "";
    if (!question) continue;
    const qid =
      typeof body.qid === "string" && body.qid
        ? body.qid
        : typeof body.id === "string" && body.id
          ? body.id
          : `q${questions.length + 1}`;
    const choices = Array.isArray(body.choices)
      ? body.choices.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [];
    questions.push({ qid, question, choices, multi: body.multi_select === true });
    if (questions.length >= QUESTION_CAP) break;
  }
  if (questions.length > 0) return questions;
  if (typeof params.question === "string" && params.question) {
    const qid = typeof params.prompt_id === "string" && params.prompt_id ? params.prompt_id : "q1";
    return [{ qid, question: params.question, choices: [], multi: false }];
  }
  return [];
}

export function lockedAnswers(params: Record<string, unknown>): Record<string, string | null> {
  const raw = params.answers;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const locked: Record<string, string | null> = {};
  for (const [qid, value] of Object.entries(raw)) {
    if (value === null) locked[qid] = null;
    else if (typeof value === "string") locked[qid] = value;
  }
  return locked;
}

export function clarifySubmit(answers: Record<string, string | null>): ClarifyResult {
  return { answers, outcome: "submitted" };
}

/** A result with no answers cancels every question still open. */
export function clarifyCancel(): ClarifyResult {
  return { outcome: "cancelled" };
}

/**
 * One question's answer on the wire. Several picks go as a JSON array, because a
 * choice may have a comma of its own. Null is a question left without an answer.
 */
export function clarifyAnswer(picked: string[], typed: string, multi: boolean): string | null {
  const other = typed.trim();
  if (!multi) return other || picked[0] || null;
  const values = other ? [...picked, other] : picked;
  return values.length > 0 ? JSON.stringify(values) : null;
}

/** An answer as the card shows it. */
export function clarifyText(answer: string | null | undefined, multi: boolean): string {
  if (!answer) return "";
  if (multi) {
    try {
      const values: unknown = JSON.parse(answer);
      if (Array.isArray(values)) return values.join(" · ");
    } catch {
      // A plain text answer, from another client.
    }
  }
  return answer;
}

/** The session that asked, or "" when the request names none. */
export function promptSession(prompt: ShownPrompt): string {
  const id = prompt.request.params.session_id;
  return typeof id === "string" ? id : "";
}

/**
 * The cards of the conversation on screen. Requests of every open session arrive
 * on one connection: a bot's chat shows its own, and a room shows those that
 * belong to no bot's chat.
 */
export function promptsOnScreen(
  list: ShownPrompt[],
  screen: { surface: "bot" | "room"; sessionId: string | null; botSessions: string[] },
): ShownPrompt[] {
  return list.filter((prompt) => {
    const owner = promptSession(prompt);
    if (!owner) return true;
    if (screen.surface === "bot") return owner === screen.sessionId;
    return !screen.botSessions.includes(owner);
  });
}

export function unsupportedRequestError(method: string): { code: number; message: string } {
  return { code: -32601, message: `This client cannot answer ${method}.` };
}

export function cancelRequestId(
  payload: Record<string, unknown> | undefined,
): string | number | null {
  const id = payload?.id ?? payload?.request_id;
  if (typeof id === "string" || typeof id === "number") return id;
  return null;
}

function allLocked(request: ServerRequest, locked: Record<string, string | null>): boolean {
  if (request.method !== "clarify") return false;
  const questions = clarifyQuestions(request.params);
  return questions.length > 0 && questions.every((question) => question.qid in locked);
}

export function upsertPrompt(list: ShownPrompt[], request: ServerRequest): ShownPrompt[] {
  const incoming = lockedAnswers(request.params);
  const previous = request.reopened
    ? undefined
    : list.find((prompt) => String(prompt.request.id) === String(request.id));
  const locked = { ...incoming, ...previous?.locked };
  const status: PromptStatus =
    previous?.status === "expired"
      ? "expired"
      : previous?.status === "answered" || allLocked(request, locked)
        ? "answered"
        : "open";
  const next: ShownPrompt = { request, status, locked };
  return [...list.filter((prompt) => String(prompt.request.id) !== String(request.id)), next];
}

/** The gateway withdrew a request. A question stays, marked expired; any other card goes. */
export function expirePrompt(list: ShownPrompt[], id: string | number): ShownPrompt[] {
  return list.flatMap((prompt) => {
    if (String(prompt.request.id) !== String(id) || prompt.status !== "open") return [prompt];
    if (prompt.request.method !== "clarify") return [];
    return [{ ...prompt, status: "expired" as const }];
  });
}

export function settlePrompt(
  list: ShownPrompt[],
  id: string | number,
  result: unknown,
): ShownPrompt[] {
  return list.flatMap((prompt) => {
    if (String(prompt.request.id) !== String(id)) return [prompt];
    if (prompt.request.method !== "clarify") return [];
    const body = result && typeof result === "object" ? (result as ClarifyResult) : {};
    const answers = body.answers && typeof body.answers === "object" ? body.answers : prompt.locked;
    return [{ ...prompt, status: "answered" as const, locked: { ...prompt.locked, ...answers } }];
  });
}

export function rememberPrompt(
  store: Map<string, ShownPrompt[]>,
  key: string,
  prompt: ShownPrompt | undefined,
): void {
  if (!key || !prompt || prompt.status === "open") return;
  const list = store.get(key) ?? [];
  store.set(key, [
    ...list.filter((item) => String(item.request.id) !== String(prompt.request.id)),
    prompt,
  ]);
}

export function mergePrompts(open: ShownPrompt[], settled: ShownPrompt[]): ShownPrompt[] {
  const ids = new Set(open.map((prompt) => String(prompt.request.id)));
  return [...open, ...settled.filter((prompt) => !ids.has(String(prompt.request.id)))];
}

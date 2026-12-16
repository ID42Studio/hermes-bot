import type { ServerRequest } from "../protocol/frames";
import type { PreviewEntry } from "./preview";
import { isVaultRequest } from "./native";
import type { CronJob } from "../tasks/model";

/** A server request still waiting for the user, wherever it came from. */
export interface Waiting {
  id: string;
  kind: "approval" | "clarify" | "secret";
  sessionId: string;
  at: number;
}

export function waitingKind(method: string): Waiting["kind"] | null {
  if (method === "approval" || method === "sudo") return "approval";
  if (method === "clarify") return "clarify";
  if (method === "secret" || isVaultRequest(method)) return "secret";
  return null;
}

export function addWaiting(list: Waiting[], request: ServerRequest, now: number): Waiting[] {
  const kind = waitingKind(request.method);
  if (!kind) return list;
  const id = String(request.id);
  const sessionId = typeof request.params.session_id === "string" ? request.params.session_id : "";
  const previous = list.find((item) => item.id === id);
  const next: Waiting = { id, kind, sessionId, at: previous?.at ?? now };
  return [...list.filter((item) => item.id !== id), next];
}

export function removeWaiting(list: Waiting[], id: string | number): Waiting[] {
  const key = String(id);
  return list.some((item) => item.id === key) ? list.filter((item) => item.id !== key) : list;
}

/** The bot whose continuous chat owns the session, or "" when it is another session. */
export function botForSession(previews: Record<string, PreviewEntry>, sessionId: string): string {
  if (!sessionId) return "";
  return Object.entries(previews).find(([, entry]) => entry.sessionId === sessionId)?.[0] ?? "";
}

export function waitingByBot(
  list: Waiting[],
  previews: Record<string, PreviewEntry>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of list) {
    const bot = botForSession(previews, item.sessionId);
    if (bot) counts[bot] = (counts[bot] ?? 0) + 1;
  }
  return counts;
}

const FAILED = /^(error|failed|failure|timeout|timed[_ -]?out)$/i;

export function failedJobs(jobs: CronJob[]): CronJob[] {
  return jobs.filter((job) => FAILED.test(job.lastStatus.trim()));
}

/** Failures not seen before: the key includes the run time, so a new failure of the same job counts. */
export function newFailures(jobs: CronJob[], seen: ReadonlySet<string>): CronJob[] {
  return failedJobs(jobs).filter((job) => !seen.has(failureKey(job)));
}

export function failureKey(job: CronJob): string {
  return `${job.id}@${job.lastRunAt ?? ""}`;
}

export function attentionTitle(base: string, count: number): string {
  return count > 0 ? `(${count}) ${base}` : base;
}

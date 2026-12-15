import { gatewayRest } from "../protocol/rest";

export interface CronDraft {
  id?: string;
  name: string;
  schedule: string;
  prompt: string;
  deliver: string;
}

export interface DeliveryTarget {
  id: string;
  name: string;
}

export interface CronRun {
  id: string;
  status: string;
  startedAt: string;
  output: string;
}

export function draftProblem(draft: CronDraft): "name" | "schedule" | "prompt" | null {
  if (!draft.name.trim()) return "name";
  if (!draft.schedule.trim()) return "schedule";
  if (!draft.prompt.trim()) return "prompt";
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseTargets(value: unknown): DeliveryTarget[] {
  const list =
    isRecord(value) && Array.isArray(value.targets)
      ? value.targets
      : Array.isArray(value)
        ? value
        : [];
  return list.flatMap((row) => {
    if (!isRecord(row)) return [];
    const id = String(row.id ?? row.name ?? "").trim();
    if (!id) return [];
    return [{ id, name: String(row.name ?? id) }];
  });
}

export function parseRuns(value: unknown): CronRun[] {
  const list =
    isRecord(value) && Array.isArray(value.runs) ? value.runs : Array.isArray(value) ? value : [];
  return list.flatMap((row) => {
    if (!isRecord(row)) return [];
    const id = String(row.id ?? row.run_id ?? "").trim();
    if (!id) return [];
    return [
      {
        id,
        status: String(row.status ?? row.last_status ?? ""),
        startedAt: String(row.started_at ?? row.startedAt ?? ""),
        output: String(row.output ?? row.error ?? ""),
      },
    ];
  });
}

export function parseJobDraft(value: unknown, fallback: CronDraft): CronDraft {
  const row = isRecord(value) && isRecord(value.job) ? value.job : isRecord(value) ? value : {};
  const schedule = row.schedule;
  return {
    id: fallback.id,
    name: typeof row.name === "string" && row.name ? row.name : fallback.name,
    schedule:
      typeof schedule === "string" && schedule
        ? schedule
        : typeof row.schedule_display === "string"
          ? row.schedule_display
          : fallback.schedule,
    prompt: typeof row.prompt === "string" ? row.prompt : fallback.prompt,
    deliver: typeof row.deliver === "string" ? row.deliver : fallback.deliver,
  };
}

function query(profile: string): string {
  return `profile=${encodeURIComponent(profile)}`;
}

export function saveCronJob(base: string, profile: string, draft: CronDraft): Promise<unknown> {
  const updates = {
    name: draft.name.trim(),
    prompt: draft.prompt.trim(),
    schedule: draft.schedule.trim(),
    deliver: draft.deliver,
    enabled: true,
  };
  if (draft.id) {
    return gatewayRest(
      base,
      "PUT",
      `/api/cron/jobs/${encodeURIComponent(draft.id)}?${query(profile)}`,
      { updates },
    );
  }
  return gatewayRest(base, "POST", `/api/cron/jobs?${query(profile)}`, updates);
}

export function setCronPaused(
  base: string,
  profile: string,
  id: string,
  enabled: boolean,
): Promise<unknown> {
  const action = enabled ? "resume" : "pause";
  return gatewayRest(
    base,
    "POST",
    `/api/cron/jobs/${encodeURIComponent(id)}/${action}?${query(profile)}`,
  );
}

export function deleteCronJob(base: string, profile: string, id: string): Promise<unknown> {
  return gatewayRest(base, "DELETE", `/api/cron/jobs/${encodeURIComponent(id)}?${query(profile)}`);
}

/** One-tap schedules for the form; the cron text stays editable. */
export const SCHEDULE_PRESETS = [
  { id: "hourly", schedule: "0 * * * *" },
  { id: "daily", schedule: "0 9 * * *" },
  { id: "weekdays", schedule: "0 9 * * 1-5" },
  { id: "weekly", schedule: "0 9 * * 1" },
] as const;

export function triggerCronJob(base: string, profile: string, id: string): Promise<unknown> {
  return gatewayRest(
    base,
    "POST",
    `/api/cron/jobs/${encodeURIComponent(id)}/trigger?${query(profile)}`,
  );
}

export async function loadCronRuns(base: string, profile: string, id: string): Promise<CronRun[]> {
  const body = await gatewayRest(
    base,
    "GET",
    `/api/cron/jobs/${encodeURIComponent(id)}/runs?${query(profile)}&limit=20`,
  );
  return parseRuns(body);
}

export async function loadDeliveryTargets(base: string): Promise<DeliveryTarget[]> {
  const body = await gatewayRest(base, "GET", "/api/cron/delivery-targets");
  return parseTargets(body);
}

export async function loadCronDraft(
  base: string,
  profile: string,
  fallback: CronDraft,
): Promise<CronDraft> {
  if (!fallback.id) return fallback;
  const body = await gatewayRest(
    base,
    "GET",
    `/api/cron/jobs/${encodeURIComponent(fallback.id)}?${query(profile)}`,
  );
  return parseJobDraft(body, fallback);
}

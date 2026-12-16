import { apiBase } from "../protocol/relay";
import { isTauri } from "../bridge/link";
import { logRequestFailure } from "../debug";
import type { HermesClient } from "../protocol/client";
import { isUnavailableFeature, shouldReportTaskFailure } from "./model";

export type TaskRead<T> = { ok: true; value: T } | { ok: false; hide: boolean };

export async function readTask<T>(
  client: HermesClient,
  method: string,
  params: Record<string, unknown>,
): Promise<TaskRead<T>> {
  try {
    return { ok: true, value: await client.request<T>(method, params) };
  } catch (error) {
    const hide = isUnavailableFeature(error);
    if (shouldReportTaskFailure(error)) logRequestFailure(method, error);
    return { ok: false, hide };
  }
}

/** Profile-scoped cron list. The cookie jar is the Rust client on Tauri and `credentials: include` in the browser. */
export async function fetchCronJobs(base: string, profile: string): Promise<unknown | null> {
  try {
    if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke("gateway_list_cron", { profile });
    }
    const root = apiBase(base);
    const url = new URL("api/cron/jobs", root.endsWith("/") ? root : `${root}/`);
    if (profile) url.searchParams.set("profile", profile);
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    logRequestFailure("GET /api/cron/jobs", error);
    return null;
  }
}

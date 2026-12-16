import { apiBase } from "./relay";
import { isTauri } from "../bridge/link";
import { formatHttpDetail } from "./http-error";

export type RestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Cookie-jar REST. The installed app uses the Rust client (no Origin). The browser preview uses fetch. */
export async function gatewayRest(
  base: string,
  method: RestMethod,
  path: string,
  body?: unknown,
): Promise<unknown> {
  if (
    !path.startsWith("/api/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("\0")
  ) {
    throw new Error("invalid_url|Refused path");
  }
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("gateway_http", { method, path, body: body ?? null });
  }
  const root = apiBase(base);
  const url = new URL(path.slice(1), root.endsWith("/") ? root : `${root}/`);
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { detail: text };
    }
  }
  if (!response.ok) {
    const detail = formatHttpDetail(
      parsed && typeof parsed === "object" && parsed && "detail" in parsed
        ? (parsed as { detail: unknown }).detail
        : text,
    );
    throw new Error(
      detail ? `http|HTTP ${response.status}: ${detail}` : `http|HTTP ${response.status}`,
    );
  }
  return parsed;
}

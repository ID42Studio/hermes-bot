/**
 * The gateways saved on the signed-in Hermes host.
 *
 * Hermes keeps this list on the host (`hermes_cli/gateway_connections.py`):
 * Hermes Desktop and the Webapp show the same one, and add or remove entries.
 * Hermes Bot only reads it and picks one. The host relays REST and the socket
 * to that gateway (`/api/relay/<id>`) with the credential it saved, so no
 * other password is kept here.
 *
 * Switching is exclusive: one gateway is open at a time. A switch closes the
 * socket, stores the choice, and remounts the whole app, so nothing from the
 * previous gateway (bots, rooms, caches, prompts, tray order) survives.
 */

import { useSyncExternalStore } from "react";
import { isTauri } from "./bridge/link";

export interface HostGateway {
  /** The host's registry id; empty for the host's own gateway. */
  id: string;
  label: string;
  /** `local`, `remote`, `ssh` or `cloud`, as the host reports it. */
  kind: string;
  /** Address shown under the name, when the host reports one. */
  where: string;
}

export interface HostGateways {
  /** The host's own gateway, always first. */
  own: HostGateway;
  /** The other gateways the host saved. */
  others: HostGateway[];
}

/** Colors for the gateway mark. The host's own gateway takes the first. */
export const GATEWAY_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#ef4444",
  "#64748b",
] as const;

const PREVIEW_KEY = "hermes-bot.preview-gateway";

function text(value: unknown, limit = 120): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function whereOf(row: Record<string, unknown>): string {
  const url = text(row.url, 400);
  if (url) {
    try {
      return new URL(url).host;
    } catch {
      return "";
    }
  }
  const host = text(row.host);
  const user = text(row.user);
  return host ? (user ? `${user}@${host}` : host) : "";
}

/** Read `GET /api/gateway-connections`. Unknown shapes give only the host's own gateway. */
export function parseHostGateways(payload: unknown, ownFallback: string): HostGateways {
  const rows =
    payload &&
    typeof payload === "object" &&
    Array.isArray((payload as { connections?: unknown }).connections)
      ? ((payload as { connections: unknown[] }).connections as unknown[])
      : [];
  let ownLabel = "";
  const others: HostGateway[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const id = text(row.id, 200);
    const kind = text(row.kind, 20) || "remote";
    if (kind === "local") {
      ownLabel = text(row.label) || ownLabel;
      continue;
    }
    if (!id || id.includes("/") || seen.has(id)) continue;
    seen.add(id);
    others.push({ id, label: text(row.label) || id, kind, where: whereOf(row) });
  }
  return {
    own: { id: "", label: ownLabel || ownFallback, kind: "local", where: "" },
    others,
  };
}

/** A stable color per gateway, so the same gateway always looks the same. */
export function gatewayColor(id: string, others: readonly HostGateway[] = []): string {
  if (!id) return GATEWAY_COLORS[0];
  const index = others.findIndex((item) => item.id === id);
  if (index >= 0) return GATEWAY_COLORS[(index % (GATEWAY_COLORS.length - 1)) + 1];
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return GATEWAY_COLORS[(hash % (GATEWAY_COLORS.length - 1)) + 1];
}

export function findGateway(list: HostGateways, id: string): HostGateway | null {
  if (!id) return list.own;
  return list.others.find((item) => item.id === id) ?? null;
}

/** The host's list. The installed app asks Rust; the preview asks the mock. */
export async function loadHostGateways(
  serverUrl: string,
  ownFallback: string,
): Promise<HostGateways> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return parseHostGateways(await invoke("host_gateways"), ownFallback);
  }
  const base = serverUrl.replace(/\/+$/, "");
  const response = await fetch(`${base}/api/gateway-connections`, { credentials: "include" });
  if (response.status === 404) return parseHostGateways(null, ownFallback);
  if (!response.ok) throw new Error(`http|HTTP ${response.status}`);
  return parseHostGateways(await response.json(), ownFallback);
}

/** Remember which gateway opens next. Empty is the host's own. */
export async function chooseGateway(id: string): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("gateway_select", { route: id });
    return;
  }
  try {
    if (id) localStorage.setItem(PREVIEW_KEY, id);
    else localStorage.removeItem(PREVIEW_KEY);
  } catch {
    // The preview simply stays on the host's own gateway.
  }
}

/** The browser preview's pick; the installed app reads it from Rust. */
export function previewGateway(): string {
  try {
    return localStorage.getItem(PREVIEW_KEY) ?? "";
  } catch {
    return "";
  }
}

// --- The browser preview's sign-in across a switch --------------------------

/**
 * The preview keeps no saved sign-in, so a switch would land on the form. The
 * sign-in is carried in memory to the next mount instead, and dropped on
 * sign-out. The installed app signs in again from its keychain.
 */
let carried: { serverUrl: string; username: string; password: string } | null = null;

export function carryPreviewSignIn(
  credentials: { serverUrl: string; username: string; password: string } | null,
): void {
  carried = credentials ? { ...credentials } : null;
}

export function carriedPreviewSignIn(): {
  serverUrl: string;
  username: string;
  password: string;
} | null {
  return carried ? { ...carried } : null;
}

// --- Remounting the app ---------------------------------------------------

let epoch = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readEpoch(): number {
  return epoch;
}

/** Key for the app root: a change throws away every piece of app state. */
export function useAppEpoch(): number {
  return useSyncExternalStore(subscribe, readEpoch, readEpoch);
}

/**
 * Where a switch is going, so the screen can say so while the app leaves the
 * current gateway and starts over: a restart alone looks like a freeze.
 * `from` is the epoch that started it; the next app clears it once it is up.
 */
export type Arrival = {
  kind: "connection" | "gateway";
  name: string;
  color: string;
  from: number;
};

let arrival: Arrival | null = null;

function readArrival(): Arrival | null {
  return arrival;
}

export function announceArrival(next: Omit<Arrival, "from"> | null): void {
  arrival = next ? { ...next, from: epoch } : null;
  for (const listener of listeners) listener();
}

export function useArrival(): Arrival | null {
  return useSyncExternalStore(subscribe, readArrival, readArrival);
}

/** True once the app that the switch started is past its own boot. */
export function arrivalDone(current: Arrival | null, appEpoch: number, booting: boolean): boolean {
  return current !== null && current.from < appEpoch && !booting;
}

/** Start the app over, on whichever gateway is chosen now. */
export function restartApp(): void {
  epoch += 1;
  for (const listener of listeners) listener();
}

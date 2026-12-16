/**
 * Saved gateway connections, as the installed app keeps them in Rust.
 *
 * Switching is exclusive: one gateway is connected at a time. A switch closes
 * the socket, marks the other connection active, and remounts the whole app,
 * so nothing from the previous gateway (bots, rooms, caches, prompts, tray
 * order) can survive into the next one. The browser preview has no saved
 * connections and none of this applies there.
 */

import { useSyncExternalStore } from "react";
import { isTauri } from "./bridge/link";

export interface ConnectionInfo {
  id: string;
  name: string;
  auth: "password" | "oauth" | string;
  server_url: string;
  username: string;
  color: string;
  last_used: number;
}

export interface ConnectionBook {
  active: string;
  connections: ConnectionInfo[];
  palette: string[];
}

export const EMPTY_BOOK: ConnectionBook = { active: "", connections: [], palette: [] };

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export async function listConnections(): Promise<ConnectionBook> {
  if (!isTauri()) return EMPTY_BOOK;
  const book = await call<ConnectionBook>("connections_list");
  return {
    active: book?.active ?? "",
    connections: Array.isArray(book?.connections) ? book.connections : [],
    palette: Array.isArray(book?.palette) ? book.palette : [],
  };
}

export async function activateConnection(id: string): Promise<void> {
  await call("connections_activate", { id });
}

export async function updateConnection(id: string, name: string, color: string): Promise<void> {
  await call("connections_update", { id, name, color });
}

export async function removeConnection(id: string): Promise<void> {
  await call("connections_remove", { id });
}

/** Most recently used first, the active one on top. */
export function orderConnections(book: ConnectionBook): ConnectionInfo[] {
  return [...book.connections].sort((a, b) => {
    if (a.id === book.active) return -1;
    if (b.id === book.active) return 1;
    return b.last_used - a.last_used;
  });
}

export function connectionHost(connection: Pick<ConnectionInfo, "server_url">): string {
  try {
    return new URL(connection.server_url).host;
  } catch {
    return connection.server_url;
  }
}

// --- Remounting the app ---------------------------------------------------

let epoch = 0;
let freshSignIn = false;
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
 * Start the app over. With `fresh`, the next boot shows an empty sign-in form
 * for a new connection instead of signing in to the active one.
 */
export function restartApp(options: { fresh?: boolean } = {}): void {
  freshSignIn = Boolean(options.fresh);
  epoch += 1;
  for (const listener of listeners) listener();
}

/**
 * True when the current mount was started for a new connection. It is not
 * cleared on read: React may run the boot effect twice in development.
 */
export function isFreshSignIn(): boolean {
  return freshSignIn;
}

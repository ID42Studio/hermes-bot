/**
 * Saved connections: independent Hermes hosts, each with its own sign-in.
 *
 * The list lives in the installed app (`connections.json`, secrets in the
 * system keychain or Android Keystore). One connection is active at a time;
 * switching restarts the app on it, as switching a host's gateway does. The
 * browser preview has no saved connections.
 */
import { isTauri } from "./bridge/link";

export interface SavedConnection {
  id: string;
  name: string;
  /** `"password"` or `"oauth"`. */
  auth: string;
  server_url: string;
  username: string;
  color: string;
  last_used: number;
  route: string;
  /** The secret was forgotten; opening it asks for the password again. */
  signed_out: boolean;
  /**
   * The sign-in is in the app's private fallback file, because the system
   * keychain would not keep it. Settings warns about it.
   */
  in_file?: boolean;
}

export interface ConnectionBook {
  active: string;
  connections: SavedConnection[];
  palette: string[];
}

export const EMPTY_BOOK: ConnectionBook = { active: "", connections: [], palette: [] };

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export async function loadConnections(): Promise<ConnectionBook> {
  if (!isTauri()) return EMPTY_BOOK;
  const book = await call<Partial<ConnectionBook> & { file_fallback?: string[] }>(
    "connections_list",
  );
  const inFile = new Set(book.file_fallback ?? []);
  return {
    active: book.active ?? "",
    connections: (book.connections ?? []).map((item) => ({
      ...item,
      signed_out: Boolean(item.signed_out),
      in_file: inFile.has(item.id),
    })),
    palette: book.palette ?? [],
  };
}

export function activateConnection(id: string): Promise<void> {
  return call("connections_activate", { id });
}

export function disconnectConnection(id: string): Promise<void> {
  return call("connections_disconnect", { id });
}

export function removeConnection(id: string): Promise<void> {
  return call("connections_remove", { id });
}

export function updateConnection(id: string, name: string, color: string): Promise<void> {
  return call("connections_update", { id, name, color });
}

/**
 * What the next start of the app should offer besides signing in. Kept in
 * memory: the app restarts by remounting, and a real relaunch starts clean.
 */
let returnTo = "";
let blankForm = false;

/** Remember where a switch or a new connection came from, for "Back to". */
export function setReturnTo(id: string, options: { blankForm?: boolean } = {}): void {
  returnTo = id;
  blankForm = Boolean(options.blankForm);
}

export function returnTarget(): { id: string; blankForm: boolean } {
  return { id: returnTo, blankForm };
}

export function clearReturnTo(): void {
  returnTo = "";
  blankForm = false;
}

/**
 * The menu order for Ctrl+Shift+1 to 9: saved connections first, in the
 * order they were made, then the active host's gateways.
 */
export function switchTargets<G extends { id: string }>(
  connections: SavedConnection[],
  gateways: G[],
): ({ kind: "connection"; item: SavedConnection } | { kind: "gateway"; item: G })[] {
  return [
    ...(connections.length > 1
      ? connections.map((item) => ({ kind: "connection" as const, item }))
      : []),
    ...(gateways.length > 1 ? gateways.map((item) => ({ kind: "gateway" as const, item })) : []),
  ];
}

/**
 * Per-gateway local preferences.
 *
 * Some things the app remembers only make sense for one gateway: the bots in
 * the tray's recent list, the failed jobs already dismissed, the models used
 * last. Their localStorage keys carry the active saved connection's id, so two
 * gateways with a bot of the same name never share them. Theme, language,
 * notifications and debug stay global.
 *
 * The browser preview has no saved connections; there the keys keep their
 * old, unscoped names.
 */

import { useSyncExternalStore } from "react";

/** Bases of the keys that belong to one gateway. */
export const SCOPED_KEYS = ["tray-recent", "failed-seen", "recent-models"] as const;
export type ScopedKey = (typeof SCOPED_KEYS)[number];

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

let active = "";
const listeners = new Set<() => void>();

function browserStorage(): StorageLike | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function legacyKey(base: ScopedKey): string {
  return `hermes-bot.${base}`;
}

export function scopedKeyFor(connection: string, base: ScopedKey): string {
  return connection ? `hermes-bot.${connection}.${base}` : legacyKey(base);
}

/** The localStorage key for `base` under the active connection. */
export function scopedKey(base: ScopedKey): string {
  return scopedKeyFor(active, base);
}

export function activeConnection(): string {
  return active;
}

/**
 * Hand the unscoped values of an older release to the first connection that
 * asks. The old key is removed, so a second gateway never inherits them.
 */
export function adoptLegacyKeys(connection: string, storage: StorageLike | null): void {
  if (!connection || !storage) return;
  for (const base of SCOPED_KEYS) {
    try {
      const value = storage.getItem(legacyKey(base));
      if (value === null) continue;
      const target = scopedKeyFor(connection, base);
      if (storage.getItem(target) === null) storage.setItem(target, value);
      storage.removeItem(legacyKey(base));
    } catch {
      // Storage can be blocked; the old values simply stay where they were.
    }
  }
}

/** Point the scoped keys at a saved connection. An empty id means none. */
export function setActiveConnection(
  connection: string,
  storage: StorageLike | null = browserStorage(),
): void {
  adoptLegacyKeys(connection, storage);
  if (connection === active) return;
  active = connection;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders when the active connection changes; returns its id. */
export function useActiveConnection(): string {
  return useSyncExternalStore(subscribe, activeConnection, activeConnection);
}

/**
 * Remove what this device keeps for a removed connection: its scoped keys
 * and those of every gateway reached through it, and its "news" marks.
 */
export function purgeConnection(
  connection: string,
  storage: Pick<
    Storage,
    "length" | "key" | "removeItem"
  > | null = browserStorage() as Storage | null,
): void {
  if (!connection || !storage) return;
  const prefixes = [
    `hermes-bot.${connection}.`,
    `hermes-bot.${connection}@`,
    `hermes-bot.gateway-left.${connection}@`,
  ];
  const exact = `hermes-bot.gateway-left.${connection}`;
  const doomed: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && (key === exact || prefixes.some((prefix) => key.startsWith(prefix)))) {
      doomed.push(key);
    }
  }
  for (const key of doomed) storage.removeItem(key);
}

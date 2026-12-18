/**
 * When to look for a new version of the app, and when to show it.
 *
 * The desktop app checks a short while after it opens and then every few
 * hours, because it usually stays open in the tray for days. "Later" hides a
 * found version for a day; a newer version shows at once. Kept free of React
 * and Tauri so it can be tested on its own.
 */

/** Gives the first screen and the gateway time to load before the check. */
export const FIRST_CHECK_DELAY_MS = 20_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const SNOOZE_MS = 24 * 60 * 60 * 1000;

export type UpdatePhase =
  /** The browser preview, Android, or a build without the update key. */
  | { kind: "unsupported" }
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current"; checkedAt: number }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; received: number; total: number | null }
  /** Installed; the app has to restart to run it. */
  | { kind: "ready"; version: string }
  | { kind: "failed"; step: "check" | "install"; version: string | null };

export interface Snooze {
  version: string;
  until: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const SNOOZE_KEY = "hermes-bot.update-snooze";

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSnooze(storage: StorageLike | null = browserStorage()): Snooze | null {
  try {
    const raw = storage?.getItem(SNOOZE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Snooze>;
    if (typeof value.version !== "string" || typeof value.until !== "number") return null;
    return { version: value.version, until: value.until };
  } catch {
    return null;
  }
}

export function storeSnooze(snooze: Snooze, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(SNOOZE_KEY, JSON.stringify(snooze));
  } catch {
    // The snooze still holds until the app closes.
  }
}

/**
 * Whether the sidebar card shows. A found version waits out its snooze; a
 * download, a finished install and a failed install always show, because the
 * person started them.
 */
export function showUpdateCard(phase: UpdatePhase, snooze: Snooze | null, now: number): boolean {
  switch (phase.kind) {
    case "available":
      return !(snooze && snooze.version === phase.version && now < snooze.until);
    case "downloading":
    case "ready":
      return true;
    case "failed":
      return phase.step === "install";
    default:
      return false;
  }
}

/** Whole percent, or null while the size is unknown. */
export function progressPercent(received: number, total: number | null): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor((received / total) * 100)));
}

/** A check is due when the last one is older than the interval. */
export function checkDue(lastCheck: number | null, now: number): boolean {
  return lastCheck === null || now - lastCheck >= CHECK_INTERVAL_MS;
}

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
  /** The browser preview, or a desktop build without the update key. */
  | { kind: "unsupported" }
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current"; checkedAt: number }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; received: number; total: number | null }
  /** Installed; the app has to restart to run it. */
  | { kind: "ready"; version: string }
  | {
      kind: "failed";
      step: "check" | "install";
      version: string | null;
      /** What went wrong, sorted for the person. */
      reason?: UpdateFailure;
      /** The updater's own words, for a bug report. */
      detail?: string;
    };

/** Why an install did not finish, as far as the updater's message tells. */
export type UpdateFailure = "network" | "signature" | "permission" | "unknown";

/** The updater's error as text, without anything that looks like a secret. */
export function errorDetail(error: unknown): string {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : (() => {
            try {
              return JSON.stringify(error);
            } catch {
              return String(error);
            }
          })();
  return text.trim().slice(0, 500);
}

/**
 * Sorts an updater error by what the person can do about it. The texts are
 * tauri-plugin-updater's own (English) messages and reqwest's.
 */
export function classifyFailure(detail: string): UpdateFailure {
  const text = detail.toLowerCase();
  if (
    /authentication failed|cancelled|failed to install|permission denied|not authorized/.test(text)
  )
    return "permission";
  if (/signature|minisign|signed for version|invalid updater binary/.test(text)) return "signature";
  if (
    /error sending request|download request failed|connection|connect|dns|timed out|timeout|network|certificate|tls|decoding response body|body/.test(
      text,
    )
  )
    return "network";
  return "unknown";
}

/**
 * How this copy of the app was installed, as Tauri reports it. Each kind is
 * updated from the same kind of package, and the kinds differ in what the
 * person sees while it happens.
 */
export type InstallPackage = "nsis" | "msi" | "deb" | "rpm" | "appimage" | "app" | "apk" | "other";

export function installPackage(bundle: string | null | undefined): InstallPackage {
  switch (bundle) {
    case "nsis":
    case "msi":
    case "deb":
    case "rpm":
    case "appimage":
    case "app":
    case "apk":
      return bundle;
    default:
      return "other";
  }
}

/** The Windows installers close the app as soon as the download is checked. */
export function installClosesApp(pkg: InstallPackage): boolean {
  return pkg === "nsis" || pkg === "msi";
}

/** A `.deb` or `.rpm` is installed through pkexec, which asks for an admin password. */
export function installAsksPassword(pkg: InstallPackage): boolean {
  return pkg === "deb" || pkg === "rpm";
}

/** Android: the app opens the download, and the person installs the APK. */
export function installsByHand(pkg: InstallPackage): boolean {
  return pkg === "apk";
}

/** Whether `version` is newer than `installed`. A prerelease is older than its release. */
export function isNewer(version: string, installed: string): boolean {
  const parse = (text: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(-)?/.exec(text);
    return match ? [+match[1]!, +match[2]!, +match[3]!, match[4] ? 0 : 1] : null;
  };
  const left = parse(version);
  const right = parse(installed);
  if (!left || !right) return false;
  const index = left.findIndex((part, at) => part !== right[at]);
  return index >= 0 && left[index]! > right[index]!;
}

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

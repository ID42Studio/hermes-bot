/**
 * The installed app's updater. Desktop release builds use
 * tauri-plugin-updater. The Android app only finds the new version and opens
 * its APK in the browser. The browser preview and local desktop builds answer
 * `false` from `updaterEnabled` and never load the plugin.
 */
import { apkUrl, detectPlatform } from "../about/info";
import { isTauri } from "../bridge/link";
import { isNewer } from "./policy";

export interface FoundUpdate {
  version: string;
  /**
   * Downloads, checks the signature and installs. The Windows installers close
   * the app here. On Android it only opens the download.
   */
  install(onProgress: (received: number, total: number | null) => void): Promise<void>;
}

function onAndroid(): boolean {
  return detectPlatform(navigator.userAgent, true).os === "android";
}

export async function updaterEnabled(): Promise<boolean> {
  if (!isTauri()) return false;
  if (onAndroid()) return true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("updater_status");
  } catch {
    // Older builds have no such command.
    return false;
  }
}

/** The package this copy came from ("deb", "nsis", "apk"…), or null when unknown. */
export async function installBundle(): Promise<string | null> {
  if (onAndroid()) return "apk";
  try {
    const { getBundleType } = await import("@tauri-apps/api/app");
    return await getBundleType();
  } catch {
    return null;
  }
}

async function findApk(): Promise<FoundUpdate | null> {
  const [{ invoke }, { getVersion }] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/app"),
  ]);
  const [version, installed] = await Promise.all([
    invoke<string>("latest_release_version"),
    getVersion(),
  ]);
  if (!isNewer(version, installed)) return null;
  return {
    version,
    install: async () => {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(apkUrl(version));
    },
  };
}

/** null when the installed version is the newest. */
export async function findUpdate(): Promise<FoundUpdate | null> {
  if (onAndroid()) return findApk();
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    install: async (onProgress) => {
      let received = 0;
      let total: number | null = null;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          onProgress(0, total);
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          onProgress(received, total);
        }
      });
    },
  };
}

export async function restartApp(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("updater_restart");
}

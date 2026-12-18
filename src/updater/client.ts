/**
 * The installed app's updater (tauri-plugin-updater). Only desktop release
 * builds have it: the browser preview, Android and local builds answer
 * `false` from `updaterEnabled` and never load the plugin.
 */
import { isTauri } from "../bridge/link";

export interface FoundUpdate {
  version: string;
  /** Downloads, checks the signature and installs. The Windows installers close the app here. */
  install(onProgress: (received: number, total: number | null) => void): Promise<void>;
}

export async function updaterEnabled(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("updater_status");
  } catch {
    // Android and older builds have no such command.
    return false;
  }
}

/** The package this copy came from ("deb", "nsis", "app"…), or null when unknown. */
export async function installBundle(): Promise<string | null> {
  try {
    const { getBundleType } = await import("@tauri-apps/api/app");
    return await getBundleType();
  } catch {
    return null;
  }
}

/** null when the installed version is the newest. */
export async function findUpdate(): Promise<FoundUpdate | null> {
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

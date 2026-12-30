import { useCallback, useState } from "react";
import { isTauri } from "../bridge/link";
import { logRequestFailure } from "../debug";

const DEBUG_KEY = "hermes-bot.debug";

function readDebugFlag(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

/** The diagnostics log of the installed app: its switch, its path and its boot step. */
export function useDebugLog() {
  const [debugEnabled, setDebugEnabled] = useState(readDebugFlag);
  const [debugPath, setDebugPath] = useState("");

  /** Boot: turn the Tauri debug log on before the first dial, as stored. */
  const prepareBoot = useCallback(async (cancelled: () => boolean) => {
    if (isTauri()) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        if (readDebugFlag()) await invoke("debug_set", { enabled: true });
        const status = await invoke<{ enabled: boolean; path: string }>("debug_status");
        if (!cancelled()) {
          setDebugPath(status.path);
          if (status.enabled) setDebugEnabled(true);
        }
      } catch (error) {
        logRequestFailure("debug_status", error);
      }
    }
  }, []);

  const setDebug = useCallback(async (enabled: boolean) => {
    setDebugEnabled(enabled);
    try {
      localStorage.setItem(DEBUG_KEY, enabled ? "1" : "0");
    } catch {
      // The in-memory flag still applies for this page.
    }
    if (!isTauri()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    const status = await invoke<{ enabled: boolean; path: string }>("debug_set", { enabled });
    setDebugEnabled(status.enabled);
    setDebugPath(status.path);
  }, []);

  return { debugEnabled, debugPath, setDebug, prepareBoot };
}

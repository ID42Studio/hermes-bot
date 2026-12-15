import { useCallback, useState } from "react";

export type Theme = "system" | "light" | "dark";

const THEME_KEY = "hermes-bot.theme";

export function parseTheme(value: string | null | undefined): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

export function readTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

/** "system" follows prefers-color-scheme through the CSS media query. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  syncSystemBars(theme, systemPrefersDark());
}

export function effectiveDark(theme: Theme, prefersDark: boolean): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return prefersDark;
}

export function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

type SystemBarsBridge = { setLightBackground?: (light: boolean) => void };

/**
 * Android status and navigation icons follow the app theme, not the phone's
 * night mode. The bridge is injected by MainActivity; other platforms have none.
 */
export function syncSystemBars(theme: Theme, prefersDark: boolean): void {
  const bridge = (globalThis as { HermesAndroid?: SystemBarsBridge }).HermesAndroid;
  bridge?.setLightBackground?.(!effectiveDark(theme, prefersDark));
}

export function watchSystemBars(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => syncSystemBars(readTheme(), media.matches);
  apply();
  media.addEventListener("change", apply);
  return () => media.removeEventListener("change", apply);
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(readTheme);
  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage can be unavailable; the choice still applies for this session.
    }
  }, []);
  return [theme, setTheme];
}

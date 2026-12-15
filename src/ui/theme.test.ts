import { describe, expect, it } from "vitest";
import { applyTheme, effectiveDark, parseTheme, syncSystemBars } from "./theme";

describe("theme preference", () => {
  it("accepts light and dark and falls back to the system setting", () => {
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("sepia")).toBe("system");
    expect(parseTheme(null)).toBe("system");
  });

  it("sets data-theme for a fixed choice and clears it to follow the system", () => {
    const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
    applyTheme("dark", root);
    expect(root.dataset.theme).toBe("dark");
    applyTheme("system", root);
    expect(root.dataset.theme).toBeUndefined();
  });

  it("treats an explicit theme as darker or lighter than the phone setting", () => {
    expect(effectiveDark("light", true)).toBe(false);
    expect(effectiveDark("dark", false)).toBe(true);
    expect(effectiveDark("system", true)).toBe(true);
    expect(effectiveDark("system", false)).toBe(false);
  });

  it("asks Android for dark icons on a light background", () => {
    const calls: boolean[] = [];
    (
      globalThis as { HermesAndroid?: { setLightBackground: (light: boolean) => void } }
    ).HermesAndroid = { setLightBackground: (light) => calls.push(light) };
    syncSystemBars("light", true);
    syncSystemBars("dark", false);
    syncSystemBars("system", true);
    expect(calls).toEqual([true, false, false]);
    delete (globalThis as { HermesAndroid?: unknown }).HermesAndroid;
  });
});

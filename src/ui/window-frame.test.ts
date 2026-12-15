import { describe, expect, it } from "vitest";
import { translate } from "../i18n";
import { RESIZE_EDGES, frameClasses, frameMode } from "./window-frame";

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0.0.0";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0.0.0";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";

describe("desktop window frame", () => {
  it("rounds Linux and Windows and leaves mobile on the system window", () => {
    expect(frameMode({ tauri: true, userAgent: LINUX, search: "" })).toBe("rounded");
    expect(frameMode({ tauri: true, userAgent: WINDOWS, search: "" })).toBe("rounded");
    expect(frameMode({ tauri: true, userAgent: ANDROID, search: "" })).toBe("system");
    expect(frameMode({ tauri: true, userAgent: ANDROID, search: "?frameless" })).toBe("system");
    expect(frameMode({ tauri: true, userAgent: IPHONE, search: "?frameless" })).toBe("system");
  });

  it("uses the overlay title bar on macOS and the query only in a desktop browser", () => {
    expect(frameMode({ tauri: true, userAgent: MAC, search: "" })).toBe("overlay");
    expect(frameMode({ tauri: false, userAgent: LINUX, search: "" })).toBe("system");
    expect(frameMode({ tauri: false, userAgent: LINUX, search: "?frameless" })).toBe("rounded");
    expect(frameMode({ tauri: false, userAgent: ANDROID, search: "?frameless" })).toBe("system");
  });

  it("drops the radius class only while the window is maximized", () => {
    expect(frameClasses("system", true)).toEqual([]);
    expect(frameClasses("rounded", false)).toEqual(["frameless", "frame-rounded"]);
    expect(frameClasses("rounded", true)).toEqual(["frameless", "frame-rounded", "maximized"]);
    expect(frameClasses("overlay", true)).toEqual(["frameless", "frame-overlay", "maximized"]);
  });

  it("names every resize edge in both catalogs", () => {
    const directions = RESIZE_EDGES.map((edge) => edge.direction);
    expect(directions).toEqual([
      "North",
      "South",
      "East",
      "West",
      "NorthEast",
      "NorthWest",
      "SouthEast",
      "SouthWest",
    ]);
    expect(new Set(directions).size).toBe(8);
    expect(translate("en", "window.resizeEast")).toBe("Resize from the right");
    expect(translate("pt-BR", "window.resizeSouthWest")).toBe(
      "Redimensionar pelo canto inferior esquerdo",
    );
    expect(translate("pt-BR", "window.close")).toBe("Fechar");
  });
});

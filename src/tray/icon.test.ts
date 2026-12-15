import { describe, expect, it } from "vitest";
import { TRAY_ICON_SIZE, rasterizeTrayIcon } from "./icon";

describe("tray avatar icons", () => {
  it("asks the drawer for a 36px png of the shape in the bot color", () => {
    const calls: Array<{ path: string; color: string; size: number }> = [];
    const png = rasterizeTrayIcon("M16 4H16Z", "#2A3CC7", (path, color, size) => {
      calls.push({ path, color, size });
      return "iVBORw0KGgo=";
    });
    expect(png).toBe("iVBORw0KGgo=");
    expect(calls).toEqual([{ path: "M16 4H16Z", color: "#2A3CC7", size: TRAY_ICON_SIZE }]);
    expect(TRAY_ICON_SIZE).toBe(36);
  });

  it("drops a missing shape, a bad color, and an empty drawing", () => {
    const draw = () => "abc";
    expect(rasterizeTrayIcon("  ", "#2a3cc7", draw)).toBeNull();
    expect(rasterizeTrayIcon("M0 0", "blue", draw)).toBeNull();
    expect(rasterizeTrayIcon("M0 0", "#2a3cc7", () => "")).toBeNull();
    expect(rasterizeTrayIcon("M0 0", "#2a3cc7", () => null)).toBeNull();
  });
});

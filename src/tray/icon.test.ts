import { describe, expect, it } from "vitest";
import { STILL_FRAME, type TrayPaint } from "./activity";
import { TRAY_ICON_SIZE, rasterizeTrayIcon } from "./icon";

describe("tray avatar icons", () => {
  it("asks the drawer for a still 36px png of the shape, its color, and its state", () => {
    const calls: TrayPaint[] = [];
    const png = rasterizeTrayIcon(
      { shape: "M16 4H16Z", color: "#2A3CC7", visual: "working", signal: [0, 2] },
      (paint) => {
        calls.push(paint);
        return "iVBORw0KGgo=";
      },
    );
    expect(png).toBe("iVBORw0KGgo=");
    expect(calls).toEqual([
      {
        path: "M16 4H16Z",
        color: "#2A3CC7",
        visual: "working",
        signal: [0, 2],
        frame: STILL_FRAME,
        size: TRAY_ICON_SIZE,
      },
    ]);
    expect(TRAY_ICON_SIZE).toBe(36);
  });

  it("draws an idle bot when no state is given", () => {
    let seen: TrayPaint | null = null;
    rasterizeTrayIcon({ shape: "M0 0", color: "#2a3cc7" }, (paint) => {
      seen = paint;
      return "x";
    });
    expect(seen).toMatchObject({ visual: "idle", signal: [0, 0] });
  });

  it("drops a missing shape, a bad color, and an empty drawing", () => {
    const draw = () => "abc";
    expect(rasterizeTrayIcon({ shape: "  ", color: "#2a3cc7" }, draw)).toBeNull();
    expect(rasterizeTrayIcon({ shape: "M0 0", color: "blue" }, draw)).toBeNull();
    expect(rasterizeTrayIcon({ shape: "M0 0", color: "#2a3cc7" }, () => "")).toBeNull();
    expect(rasterizeTrayIcon({ shape: "M0 0", color: "#2a3cc7" }, () => null)).toBeNull();
    expect(rasterizeTrayIcon({ shape: "M0 0", color: "#2a3cc7" }, null)).toBeNull();
  });
});

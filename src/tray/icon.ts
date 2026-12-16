import type { AvatarVisual } from "../bots/avatar-state";
import { STILL_FRAME, browserTrayDraw, type TrayPaintDraw } from "./activity";

/** Physical pixels. 18px at 2×, which the native menu shows near 16px. */
export const TRAY_ICON_SIZE = 36;

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Draw one bot's menu icon into a PNG and return the base64 payload (no
 * data-URL prefix). The native menu cannot animate, so the icon is the still
 * avatar with its state symbol: bars while working, `!` while waiting, a
 * branch for background work, a grey `×` on error. Idle is the plain shape.
 * `draw` is injectable so tests do not need a canvas.
 */
export function rasterizeTrayIcon(
  input: {
    shape: string;
    color: string;
    visual?: AvatarVisual;
    signal?: readonly [number, number];
  },
  draw: TrayPaintDraw | null = browserTrayDraw(),
): string | null {
  const color = input.color.trim();
  if (!draw || !HEX.test(color) || input.shape.trim().length === 0) return null;
  const png = draw({
    path: input.shape,
    color,
    visual: input.visual ?? "idle",
    signal: input.signal ?? [0, 0],
    frame: STILL_FRAME,
    size: TRAY_ICON_SIZE,
  });
  if (!png || png.length === 0 || png.length > 24_000) return null;
  return png;
}

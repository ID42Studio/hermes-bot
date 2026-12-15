/** Physical pixels. 18px at 2×, which the native menu shows near 16px. */
export const TRAY_ICON_SIZE = 36;

const HEX = /^#[0-9a-f]{6}$/i;

export type TrayIconDraw = (path: string, color: string, size: number) => string | null;

/**
 * Draw one solid avatar into a PNG and return the base64 payload (no data-URL
 * prefix). `draw` is injectable so tests do not need a canvas. In the webview
 * the default drawer uses Path2D on a canvas.
 */
export function rasterizeTrayIcon(
  shapePath: string,
  color: string,
  draw: TrayIconDraw | null = browserDraw(),
): string | null {
  if (!draw || !HEX.test(color.trim()) || shapePath.trim().length === 0) return null;
  const png = draw(shapePath, color.trim(), TRAY_ICON_SIZE);
  if (!png || png.length === 0 || png.length > 24_000) return null;
  return png;
}

function browserDraw(): TrayIconDraw | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  return (shapePath, color, size) => {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.clearRect(0, 0, size, size);
    context.scale(size / 32, size / 32);
    context.fillStyle = color;
    try {
      context.fill(new Path2D(shapePath));
    } catch {
      return null;
    }
    const url = canvas.toDataURL("image/png");
    const comma = url.indexOf(",");
    if (comma < 0) return null;
    return url.slice(comma + 1);
  };
}

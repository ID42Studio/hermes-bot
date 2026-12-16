import { strongerVisual, type AvatarVisual } from "../bots/avatar-state";

/**
 * Tray icon motion. The webview draws the frames once per state change and
 * hands them to the shell, which cycles them with `set_icon` on its own timer.
 * Idle sends no frames: the shell puts the app icon back and stops the timer,
 * so a quiet app costs nothing.
 */

/** Physical pixels. Panels show 16 to 24 px, at 1× to 3×. */
export const TRAY_FRAME_SIZE = 64;

/** Same ink the avatar mixes in (see tokens.css). */
const DEPTH_INK = "#1c1f2b";
const ERROR_INK = "#777777";
const HALO_WAITING = "#cd9a54";
const HALO_ERROR = "#d3828e";

export interface TrayActivityCandidate {
  id: string;
  title: string;
  color: string;
  shape: string;
  signal?: readonly [number, number];
  visual: AvatarVisual;
}

/**
 * The bot the tray icon shows: the hottest state across every bot, the same
 * order the avatar uses (error, waiting, working, background). A tie keeps the
 * earlier row, so the most recently focused bot wins.
 */
export function trayActivityBot(
  rows: readonly TrayActivityCandidate[],
): TrayActivityCandidate | null {
  let best: TrayActivityCandidate | null = null;
  for (const row of rows) {
    if (row.visual === "idle") continue;
    if (
      !best ||
      (row.visual !== best.visual && strongerVisual(row.visual, best.visual) === row.visual)
    ) {
      best = row;
    }
  }
  return best;
}

/** One drawing of the avatar. Units are the 32×32 avatar view. */
export interface TrayFrame {
  scale: number;
  /** Degrees, around the center. */
  rotate: number;
  /** Where the inner symbol looks. */
  gazeX: number;
  gazeY: number;
  /** The darker copy behind the shape, offset away from the gaze. Null draws none. */
  depth: { x: number; y: number } | null;
  /** Height of the three working bars, 0..1 each. */
  bars: readonly [number, number, number];
  /** Outline that grows out of the shape. Null draws none. */
  halo: { scale: number; opacity: number } | null;
}

export interface TrayAnimation {
  frames: TrayFrame[];
  intervalMs: number;
}

export const STILL_FRAME: TrayFrame = {
  scale: 1,
  rotate: 0,
  gazeX: 0,
  gazeY: 0,
  depth: null,
  bars: [0.57, 1, 0.57],
  halo: null,
};

const WORK_FRAMES = 12;
const WAIT_FRAMES = 12;

/**
 * The frames for one state.
 *
 * Working looks around and breathes, like the avatar, with the bars bouncing
 * so it still reads at 16 px. Background does the same at half the swing and
 * half the speed. Waiting holds still while the halo pulses. Error is one
 * still frame with a steady halo: it can last for hours and should not spin.
 * Reduced motion gets one still frame of the state, so the meaning stays.
 */
export function trayAnimation(visual: AvatarVisual, reducedMotion: boolean): TrayAnimation {
  if (visual === "idle") return { frames: [], intervalMs: 0 };
  if (visual === "error") {
    return { frames: [{ ...STILL_FRAME, halo: { scale: 1.16, opacity: 0.32 } }], intervalMs: 0 };
  }
  if (reducedMotion) {
    const halo = visual === "waiting" ? { scale: 1.16, opacity: 0.32 } : null;
    return { frames: [{ ...STILL_FRAME, halo }], intervalMs: 0 };
  }
  if (visual === "waiting") {
    const frames = Array.from({ length: WAIT_FRAMES }, (_, index) => ({
      ...STILL_FRAME,
      halo: haloAt(index / WAIT_FRAMES),
    }));
    return { frames, intervalMs: 200 };
  }
  const swing = visual === "working" ? 1 : 0.55;
  const frames = Array.from({ length: WORK_FRAMES }, (_, index) =>
    lookAt(index / WORK_FRAMES, swing, visual === "working"),
  );
  return { frames, intervalMs: visual === "working" ? 140 : 260 };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function lookAt(t: number, swing: number, bounce: boolean): TrayFrame {
  const angle = t * Math.PI * 2;
  const gazeX = 1.5 * swing * Math.sin(angle);
  const gazeY = -0.7 * swing * Math.cos(angle);
  const third = (Math.PI * 2) / 3;
  const bars: [number, number, number] = bounce
    ? ([-third, 0, third].map((shift) => round(0.62 + 0.38 * Math.sin(angle * 2 + shift))) as [
        number,
        number,
        number,
      ])
    : [...STILL_FRAME.bars];
  return {
    scale: round(1 + 0.035 * swing * Math.sin(angle)),
    rotate: round(7 * swing * Math.sin(angle)),
    gazeX: round(gazeX),
    gazeY: round(gazeY),
    depth: { x: round(-gazeX * 0.8), y: round(-gazeY * 0.8 + 0.5) },
    bars,
    halo: null,
  };
}

/** The avatar's pulse keyframes (0%, 24%, 88%), scaled to fit a tray icon. */
function haloAt(t: number): { scale: number; opacity: number } {
  if (t <= 0.24) {
    const k = t / 0.24;
    return { scale: round(1.04 + 0.05 * k), opacity: round(0.42 * k) };
  }
  if (t <= 0.88) {
    const k = (t - 0.24) / 0.64;
    return { scale: round(1.09 + 0.2 * k), opacity: round(0.42 * (1 - k)) };
  }
  return { scale: 1.29, opacity: 0 };
}

/** Everything one frame needs, so the drawer is a pure paint. */
export interface TrayPaint {
  path: string;
  color: string;
  visual: AvatarVisual;
  signal: readonly [number, number];
  frame: TrayFrame;
  size: number;
}

export type TrayPaintDraw = (paint: TrayPaint) => string | null;

const HEX = /^#[0-9a-f]{6}$/i;

/** Base64 PNGs (no data-URL prefix) for every frame, or null when one fails. */
export function rasterizeTrayFrames(
  row: Pick<TrayActivityCandidate, "shape" | "color" | "signal" | "visual">,
  animation: TrayAnimation,
  draw: TrayPaintDraw | null = browserTrayDraw(),
  size = TRAY_FRAME_SIZE,
): string[] | null {
  if (!draw || !HEX.test(row.color.trim()) || row.shape.trim().length === 0) return null;
  const out: string[] = [];
  for (const frame of animation.frames) {
    const png = draw({
      path: row.shape,
      color: row.color.trim(),
      visual: row.visual,
      signal: row.signal ?? [0, 0],
      frame,
      size,
    });
    if (!png || png.length > 60_000) return null;
    out.push(png);
  }
  return out;
}

/** `#rrggbb` mixed toward `ink`, like CSS `color-mix(in srgb, color p, ink)`. */
export function mixHex(color: string, ink: string, keep: number): string {
  const parse = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const a = parse(color);
  const b = parse(ink);
  return `#${a
    .map((channel, index) => Math.round(channel * keep + b[index] * (1 - keep)))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Fill of the shape for a state. Error goes grey, like the avatar. */
export function trayShapeFill(color: string, visual: AvatarVisual): string {
  return visual === "error" ? mixHex(color, ERROR_INK, 0.45) : color;
}

export function browserTrayDraw(): TrayPaintDraw | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  return (paint) => {
    const canvas = document.createElement("canvas");
    canvas.width = paint.size;
    canvas.height = paint.size;
    const context = canvas.getContext("2d");
    if (!context) return null;
    try {
      paintTrayFrame(context, paint);
    } catch {
      return null;
    }
    const url = canvas.toDataURL("image/png");
    const comma = url.indexOf(",");
    return comma < 0 ? null : url.slice(comma + 1);
  };
}

/**
 * Paint one frame. The 32-unit view is shrunk a little so a rotated shape and
 * the halo stay inside the icon.
 */
export function paintTrayFrame(context: CanvasRenderingContext2D, paint: TrayPaint): void {
  const { frame } = paint;
  const shape = new Path2D(paint.path);
  const fill = trayShapeFill(paint.color, paint.visual);
  const fit = frame.halo || frame.depth ? 0.9 : 1;
  context.clearRect(0, 0, paint.size, paint.size);
  context.save();
  context.scale(paint.size / 32, paint.size / 32);
  context.translate(16, 16);
  context.scale(fit, fit);
  context.translate(-16, -16);

  if (frame.halo && frame.halo.opacity > 0) {
    context.save();
    context.globalAlpha = frame.halo.opacity;
    context.translate(16, 16);
    context.scale(frame.halo.scale, frame.halo.scale);
    context.translate(-16, -16);
    context.strokeStyle = paint.visual === "error" ? HALO_ERROR : HALO_WAITING;
    context.lineWidth = 1.6 / frame.halo.scale;
    context.lineJoin = "round";
    context.stroke(shape);
    context.restore();
  }

  context.translate(16, 16);
  context.rotate((frame.rotate * Math.PI) / 180);
  context.scale(frame.scale, frame.scale);
  context.translate(-16, -16);

  if (frame.depth) {
    context.save();
    context.translate(frame.depth.x, frame.depth.y);
    context.fillStyle = mixHex(fill, DEPTH_INK, 0.7);
    context.globalAlpha = 0.85;
    context.fill(shape);
    context.restore();
  }

  context.fillStyle = fill;
  context.fill(shape);

  context.translate(paint.signal[0] + frame.gazeX, paint.signal[1] + frame.gazeY);
  paintSignal(context, paint.visual, paint.color, frame.bars);
  context.restore();
}

function paintSignal(
  context: CanvasRenderingContext2D,
  visual: AvatarVisual,
  color: string,
  bars: readonly [number, number, number],
): void {
  const light = mixHex("#ffffff", color, 0.92);
  context.lineCap = "round";
  context.lineJoin = "round";
  if (visual === "working") {
    context.strokeStyle = light;
    context.lineWidth = 2.55;
    const xs = [11.83, 16, 20.17];
    xs.forEach((x, index) => {
      const half = Math.max(0.2, 6 * bars[index] - 1.27);
      context.beginPath();
      context.moveTo(x, 16 - half);
      context.lineTo(x, 16 + half);
      context.stroke();
    });
    return;
  }
  if (visual === "waiting") {
    context.fillStyle = light;
    context.strokeStyle = light;
    context.lineWidth = 2.6;
    context.beginPath();
    context.moveTo(16, 11.5);
    context.lineTo(16, 16.2);
    context.stroke();
    context.beginPath();
    context.arc(16, 21.1, 1.4, 0, Math.PI * 2);
    context.fill();
    return;
  }
  if (visual === "error") {
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2.5;
    context.stroke(new Path2D("m12 12 8 8m0-8-8 8"));
    return;
  }
  if (visual === "background") {
    context.save();
    context.translate(16, 16);
    context.scale(0.88, 0.88);
    context.translate(-16, -16);
    context.strokeStyle = "#ffffff";
    context.fillStyle = "#ffffff";
    context.lineWidth = 2.7;
    context.stroke(new Path2D("M16 11v3l-5 6m5-6 5 6"));
    for (const [cx, cy, r] of [
      [16, 10.8, 2.65],
      [11, 20.5, 1.85],
      [21, 20.5, 1.85],
    ]) {
      context.beginPath();
      context.arc(cx, cy, r, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }
}

/** Changes only when what the tray icon shows changes. */
export function trayActivityKey(
  row: Pick<TrayActivityCandidate, "id" | "color" | "shape" | "visual"> | null,
  reducedMotion: boolean,
): string {
  if (!row) return "idle";
  return JSON.stringify([row.id, row.visual, row.color, row.shape, reducedMotion]);
}

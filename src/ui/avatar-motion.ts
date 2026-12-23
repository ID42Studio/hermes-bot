/**
 * Shared motion clock for every avatar.
 *
 * Working and background avatars stretch like a soft droplet and move their
 * gaze. Idle avatars breathe, blink, and glance. Waiting hops for attention.
 * Idle, waiting, and error avatars follow the pointer on hover. Every
 * instance seeks the same point in each period, so a sidebar avatar and the
 * chat avatar stay on the same frame.
 *
 * Sample the clock once, when that avatar's node is created, and write the
 * delays once. A later `performance.now()` — on a chat re-render or a streaming
 * token — is a new delay. WebKit restarts the CSS animation when that variable
 * is set again, so the chat avatar snaps back while the sidebar keeps going.
 *
 * Reduced motion and a hidden window drop the motion. The CSS does that from
 * these delays plus `prefers-reduced-motion` and `data-avatars-paused`.
 */

/** One breathe cycle for a live turn. */
export const BREATHE_MS = 2880;

/** Elastic working stretch and the gaze that leads it. */
export const LOOK_MS = 3600;

/** Background stretch: slower cadence, matching the tray's calmer swing. */
export const BACKGROUND_LOOK_MS = 6545;

/** Gaze starts a little ahead of the body stretch. */
export const GAZE_LEAD_MS = 80;

/** Waiting and error halo. Working glow uses the same period. */
export const PULSE_MS = 2400;

/** Idle breathing and float. */
export const IDLE_MS = 4200;

/**
 * Composite blink cycle. Six identical blinks sit at irregular gaps of
 * 2.5s to 4.0s, so the rhythm stays alive without a timer.
 */
export const BLINK_MS = 19500;

/** Occasional idle glance of the central symbol. */
export const GLANCE_MS = 9000;

/** Waiting squash-and-stretch hop. */
export const HOP_MS = 2800;

/** Calm error pulse. */
export const ERROR_MS = 4200;

/** Live-status row enter and exit. */
export const LIVE_STATUS_MS = 220;

/** Background swing relative to working, matching the tray. */
export const BACKGROUND_SWING = 0.55;

/** The branch mark is always a 1-to-2 split. The count does not change. */
export const DELEGATION_BRANCHES = 2;

/** Negative delay that seeks a CSS loop to the same point in the period. */
export function syncedDelay(nowMs: number, periodMs: number): number {
  if (!Number.isFinite(nowMs) || !Number.isFinite(periodMs) || periodMs <= 0) return 0;
  const into = ((nowMs % periodMs) + periodMs) % periodMs;
  return into === 0 ? 0 : -into;
}

/**
 * Document-timeline start of the current period. Animations that begin here
 * show the same frame for as long as they run.
 */
export function sharedStartTime(nowMs: number, periodMs: number): number {
  if (!Number.isFinite(nowMs) || !Number.isFinite(periodMs) || periodMs <= 0) return 0;
  return nowMs + syncedDelay(nowMs, periodMs);
}

export function lookPeriodMs(visual: string | undefined): number {
  return visual === "background" ? BACKGROUND_LOOK_MS : LOOK_MS;
}

/**
 * Stable blink phase for one bot. The same identity keeps the sidebar avatar
 * and the chat avatar on the same frame; different bots land apart.
 */
export function blinkPhaseMs(identity: string): number {
  if (!identity) return 0;
  let hash = 2166136261;
  for (let i = 0; i < identity.length; i += 1) {
    hash ^= identity.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % BLINK_MS;
}

export interface AvatarClock {
  breathe: string;
  look: string;
  gaze: string;
  pulse: string;
  idle: string;
  blink: string;
  glance: string;
  hop: string;
  glow: string;
  error: string;
}

/** Delays that park every layer on one shared clock. */
export function avatarClock(nowMs: number, visual?: string, identity = ""): AvatarClock {
  const lookMs = lookPeriodMs(visual);
  const breathe = syncedDelay(nowMs, BREATHE_MS);
  const look = syncedDelay(nowMs, lookMs);
  const pulse = syncedDelay(nowMs, PULSE_MS);
  const blinkNow = nowMs + blinkPhaseMs(identity);
  return {
    breathe: `${breathe}ms`,
    look: `${look}ms`,
    gaze: `${look - GAZE_LEAD_MS}ms`,
    pulse: `${pulse}ms`,
    idle: `${syncedDelay(nowMs, IDLE_MS)}ms`,
    blink: `${syncedDelay(blinkNow, BLINK_MS)}ms`,
    glance: `${syncedDelay(nowMs, GLANCE_MS)}ms`,
    hop: `${syncedDelay(nowMs, HOP_MS)}ms`,
    glow: `${pulse}ms`,
    error: `${syncedDelay(nowMs, ERROR_MS)}ms`,
  };
}

const CLOCK_VAR: Record<keyof AvatarClock, string> = {
  breathe: "--breathe-delay",
  look: "--look-delay",
  gaze: "--gaze-delay",
  pulse: "--pulse-delay",
  idle: "--idle-delay",
  blink: "--blink-delay",
  glance: "--glance-delay",
  hop: "--hop-delay",
  glow: "--glow-delay",
  error: "--error-delay",
};

/**
 * Write the sampled delays onto the node that owns them.
 * A second call with the same values does not touch the style: setting a
 * custom property used as `animation-delay` restarts the loop in WebKit.
 */
export function paintAvatarClock(node: AvatarClockTarget, clock: AvatarClock): void {
  for (const key of Object.keys(CLOCK_VAR) as (keyof AvatarClock)[]) {
    const name = CLOCK_VAR[key];
    const value = clock[key];
    if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
  }
}

export interface AvatarClockTarget {
  style: {
    getPropertyValue(name: string): string;
    setProperty(name: string, value: string): void;
  };
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Idle, waiting, and a per-bot error lean toward the pointer. A live turn does not. */
export function canFollowPointer(visual: string): boolean {
  return visual === "idle" || visual === "waiting" || visual === "error";
}

export interface PointerPose {
  yaw: string;
  pitch: string;
  eyeX: string;
  eyeY: string;
}

/**
 * Hover lean. Touch and a missing icon box do nothing. The ranges match the
 * approved study: about 25 degrees of yaw and 19 of pitch.
 */
export function pointerFollow(
  point: { clientX: number; clientY: number; pointerType?: string },
  icon: { left: number; top: number; width: number; height: number },
): PointerPose | null {
  if (point.pointerType === "touch") return null;
  const dx = point.clientX - icon.left - icon.width / 2;
  const dy = point.clientY - icon.top - icon.height / 2;
  const x = Math.tanh(dx / 42);
  const y = Math.tanh(dy / 19);
  return {
    yaw: `${(25 * x).toFixed(2)}deg`,
    pitch: `${(-19 * y).toFixed(2)}deg`,
    eyeX: `${(2.5 * x).toFixed(2)}px`,
    eyeY: `${(2.2 * y).toFixed(2)}px`,
  };
}

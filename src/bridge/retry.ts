/**
 * How long to wait before dialing the gateway again.
 *
 * A phone loses the link for reasons a desktop never does: a lift, a tunnel, a
 * train, the radio going to sleep. Three things matter for that case and only
 * one of them was here before:
 *
 * 1. the wait grows, so a gateway that is down is not hammered;
 * 2. the wait is jittered, so a fleet of devices dropped by the same restart
 *    does not come back in lockstep and knock it over again;
 * 3. with no network at all there is nothing to retry, so the wait is long and
 *    the radio stays asleep until `online` wakes the app up.
 */

export const FIRST_RETRY_MS = 500;
export const MAX_RETRY_MS = 15_000;

/** With the radio off there is nothing to dial. Poll rarely, and let the
 * `online` event do the real work. */
export const OFFLINE_RETRY_MS = 30_000;

/** Two devices that dropped together must not return together. */
const JITTER = 0.2;

/**
 * Exponential backoff from `FIRST_RETRY_MS` to `MAX_RETRY_MS`, with ±20% jitter.
 * `random` is injectable so the test can pin it; production passes `Math.random`.
 */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const steps = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  // Cap the exponent before the multiply: 2 ** 1024 is Infinity, and
  // Math.min(Infinity, MAX_RETRY_MS) would still be a number but the jitter
  // arithmetic below would not be.
  const base = Math.min(FIRST_RETRY_MS * 2 ** Math.min(steps, 8), MAX_RETRY_MS);
  const spread = base * JITTER;
  return Math.round(base - spread + random() * spread * 2);
}

export interface RetryPlan {
  delayMs: number;
  /** The radio is off, so this attempt is a rare poll rather than a real try. */
  offline: boolean;
}

export function planRetry(
  attempt: number,
  online: boolean,
  random: () => number = Math.random,
): RetryPlan {
  if (!online) return { delayMs: OFFLINE_RETRY_MS, offline: true };
  return { delayMs: retryDelay(attempt, random), offline: false };
}

/**
 * Wait the planned time. Returns `false` when the link was stopped while
 * waiting, so the caller can leave the retry loop instead of dialing a socket
 * nobody wants.
 */
export async function sleepUnlessStopped(
  delayMs: number,
  shouldStop: () => boolean,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<boolean> {
  if (shouldStop()) return false;
  await sleep(delayMs);
  return !shouldStop();
}

/** `navigator.onLine` is false in airplane mode and on a failed interface; it is
 * optimistic elsewhere, which is fine: an attempt that fails costs one wait. */
export function radioOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

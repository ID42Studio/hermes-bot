/**
 * Finds the end of what was said, for hands-free conversation. Fed the input
 * level every ~100 ms, it learns the room's noise in the first moments, then
 * waits for speech and for the pause after it.
 */

export type SilenceVerdict = "waiting" | "speech" | "ended" | "silent";

export interface SilenceTuning {
  /** Time spent learning the background level. */
  calibrateMs: number;
  /** Speech must stay above the threshold this long to count. */
  speechMs: number;
  /** A pause this long after speech ends the turn. */
  pauseMs: number;
  /** With no speech by then, give up. */
  waitMs: number;
  /** The quietest level that still counts as speech. */
  minLevel: number;
  /** Speech is this many times louder than the background. */
  overNoise: number;
}

export const DEFAULT_TUNING: SilenceTuning = {
  calibrateMs: 300,
  speechMs: 200,
  pauseMs: 1400,
  waitMs: 8000,
  minLevel: 0.012,
  overNoise: 2.5,
};

/** Root mean square of one frame of samples in -1..1. */
export function rmsLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / samples.length);
}

export class SilenceDetector {
  private noise = 0;
  private noiseFrames = 0;
  private loudSince: number | null = null;
  private lastLoud = 0;
  private spoke = false;

  constructor(private readonly tuning: SilenceTuning = DEFAULT_TUNING) {}

  /** `level` from rmsLevel; `at` is milliseconds since the recording started. */
  push(level: number, at: number): SilenceVerdict {
    const tune = this.tuning;
    if (at < tune.calibrateMs) {
      this.noise = (this.noise * this.noiseFrames + level) / (this.noiseFrames + 1);
      this.noiseFrames += 1;
      return "waiting";
    }
    const threshold = Math.max(tune.minLevel, this.noise * tune.overNoise);
    if (level >= threshold) {
      this.loudSince ??= at;
      this.lastLoud = at;
      if (!this.spoke && at - this.loudSince >= tune.speechMs) this.spoke = true;
    } else {
      this.loudSince = null;
    }
    if (this.spoke) return at - this.lastLoud >= tune.pauseMs ? "ended" : "speech";
    return at >= tune.waitMs ? "silent" : "waiting";
  }
}

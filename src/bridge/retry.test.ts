import { describe, expect, it } from "vitest";
import {
  FIRST_RETRY_MS,
  MAX_RETRY_MS,
  OFFLINE_RETRY_MS,
  planRetry,
  radioOnline,
  retryDelay,
  sleepUnlessStopped,
} from "./retry";

const middle = () => 0.5;

describe("retry delay", () => {
  it("starts at the first delay and doubles", () => {
    expect(retryDelay(0, middle)).toBe(FIRST_RETRY_MS);
    expect(retryDelay(1, middle)).toBe(1000);
    expect(retryDelay(2, middle)).toBe(2000);
    expect(retryDelay(3, middle)).toBe(4000);
  });

  it("never passes the ceiling, however many attempts went by", () => {
    expect(retryDelay(4, middle)).toBe(8000);
    expect(retryDelay(5, middle)).toBe(MAX_RETRY_MS);
    for (const attempt of [5, 6, 20, 5000]) {
      expect(retryDelay(attempt, middle)).toBe(MAX_RETRY_MS);
      expect(retryDelay(attempt, () => 1)).toBeLessThanOrEqual(Math.round(MAX_RETRY_MS * 1.2));
    }
  });

  it("survives a nonsense attempt instead of producing NaN", () => {
    for (const attempt of [-3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const delay = retryDelay(attempt, middle);
      expect(Number.isFinite(delay)).toBe(true);
      expect(delay).toBeGreaterThan(0);
    }
  });

  it("spreads the jitter around the base delay", () => {
    const low = retryDelay(4, () => 0);
    const mid = retryDelay(4, middle);
    const high = retryDelay(4, () => 1);
    expect(low).toBeLessThan(mid);
    expect(high).toBeGreaterThan(mid);
    expect(mid - low).toBe(high - mid);
  });

  it("keeps two devices dropped together from returning together", () => {
    expect(retryDelay(2, () => 0.1)).not.toBe(retryDelay(2, () => 0.9));
  });
});

describe("retry plan", () => {
  it("does not dial a radio that is off", () => {
    const plan = planRetry(6, false);
    expect(plan.offline).toBe(true);
    expect(plan.delayMs).toBe(OFFLINE_RETRY_MS);
  });

  it("backs off normally while the interface claims to be up", () => {
    const plan = planRetry(0, true, middle);
    expect(plan.offline).toBe(false);
    expect(plan.delayMs).toBe(FIRST_RETRY_MS);
  });
});

describe("waiting", () => {
  it("waits the planned time", async () => {
    const seen: number[] = [];
    const slept = await sleepUnlessStopped(
      120,
      () => false,
      async (ms) => {
        seen.push(ms);
      },
    );
    expect(slept).toBe(true);
    expect(seen).toEqual([120]);
  });

  it("does not sleep at all once the link was stopped", async () => {
    let slept = false;
    const result = await sleepUnlessStopped(
      120,
      () => true,
      async () => {
        slept = true;
      },
    );
    expect(result).toBe(false);
    expect(slept).toBe(false);
  });

  it("reports a stop that landed during the sleep", async () => {
    let stopped = false;
    const result = await sleepUnlessStopped(
      10,
      () => stopped,
      async () => {
        stopped = true;
      },
    );
    expect(result).toBe(false);
  });
});

describe("radio", () => {
  it("treats a missing navigator as online", () => {
    expect(radioOnline()).toBe(true);
  });
});

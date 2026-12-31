import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coalesce } from "./coalesce";

describe("coalesce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs a burst twice: at once, and once more for what came later", async () => {
    const run = vi.fn(async () => undefined);
    const refresh = coalesce(run, 1000);
    for (let index = 0; index < 20; index += 1) refresh.request();
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    refresh.request();
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("never overlaps a slow run", async () => {
    let finish = () => {};
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const refresh = coalesce(run, 1000);
    refresh.request();
    refresh.request();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("drops the waiting run on cancel and survives a failed one", async () => {
    const run = vi.fn(async () => {
      throw new Error("offline");
    });
    const refresh = coalesce(run, 1000);
    refresh.request();
    refresh.request();
    refresh.cancel();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(1);
    refresh.request();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

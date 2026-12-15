import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RESIZE_DEBOUNCE_MS,
  claimPaint,
  createPaintGate,
  flushResize,
  loadDocument,
  noteTick,
  queueResize,
} from "./viewer";

describe("pdf paint gate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("paints once, then ignores several seconds of timer ticks", () => {
    vi.useFakeTimers();
    let gate = loadDocument(createPaintGate());
    let claimed = claimPaint(gate, 1, 1, 800);
    gate = claimed.gate;
    expect(gate.loads).toBe(1);
    expect(gate.paints).toBe(1);

    for (let second = 0; second < 4; second += 1) {
      vi.advanceTimersByTime(1000);
      gate = noteTick(gate);
      claimed = claimPaint(gate, 1, 1, 800);
      gate = claimed.gate;
      expect(claimed.fresh).toBe(false);
    }

    expect(gate.loads).toBe(1);
    expect(gate.paints).toBe(1);
    expect(loadDocument(gate).loads).toBe(1);
  });

  it("paints a zoom immediately and a resize burst only after the debounce", () => {
    vi.useFakeTimers();
    let gate = loadDocument(createPaintGate());
    gate = claimPaint(gate, 1, 1, 800).gate;

    const zoomed = claimPaint(gate, 1, 1.25, 800);
    expect(zoomed.fresh).toBe(true);
    gate = zoomed.gate;

    let queued = queueResize(gate, 900);
    gate = queued.gate;
    queued = queueResize(gate, 910);
    gate = queued.gate;
    queued = queueResize(gate, 920);
    gate = queued.gate;
    expect(queued.wait).toBe(true);

    vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS - 1);
    expect(gate.paints).toBe(2);
    gate = flushResize(gate);
    const resized = claimPaint(gate, 1, 1.25, gate.width);
    expect(resized.fresh).toBe(true);
    expect(resized.gate.paints).toBe(3);

    const echo = queueResize(resized.gate, 920);
    expect(echo.wait).toBe(false);
    vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS);
    expect(flushResize(echo.gate).width).toBe(920);
    expect(claimPaint(echo.gate, 1, 1.25, 920).fresh).toBe(false);
  });
});

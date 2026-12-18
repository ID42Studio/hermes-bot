import { describe, expect, it } from "vitest";
import { SilenceDetector, rmsLevel } from "./silence";

function feed(detector: SilenceDetector, levels: [number, number][]) {
  return levels.map(([level, at]) => detector.push(level, at));
}

describe("hands-free silence detection", () => {
  it("measures a frame's level", () => {
    expect(rmsLevel([])).toBe(0);
    expect(rmsLevel([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
  });

  it("ends the turn after speech and a pause", () => {
    const detector = new SilenceDetector();
    const frames: [number, number][] = [];
    for (let at = 0; at < 300; at += 100) frames.push([0.002, at]);
    for (let at = 300; at < 1500; at += 100) frames.push([0.08, at]);
    for (let at = 1500; at <= 3000; at += 100) frames.push([0.003, at]);
    const verdicts = feed(detector, frames);
    expect(verdicts.slice(0, 3)).toEqual(["waiting", "waiting", "waiting"]);
    expect(verdicts).toContain("speech");
    const ended = verdicts.indexOf("ended");
    // 1400 ms after the last loud frame at 1400.
    expect(frames[ended][1]).toBe(2800);
  });

  it("does not count a short knock as speech", () => {
    const detector = new SilenceDetector();
    const verdicts = feed(detector, [
      [0.002, 0],
      [0.002, 100],
      [0.002, 200],
      [0.2, 300],
      [0.002, 400],
      [0.002, 500],
    ]);
    expect(verdicts).not.toContain("speech");
  });

  it("gives up when nobody speaks", () => {
    const detector = new SilenceDetector();
    expect(detector.push(0.001, 0)).toBe("waiting");
    expect(detector.push(0.001, 7900)).toBe("waiting");
    expect(detector.push(0.001, 8000)).toBe("silent");
  });

  it("raises the bar in a noisy room", () => {
    const detector = new SilenceDetector();
    feed(detector, [
      [0.03, 0],
      [0.03, 100],
      [0.03, 200],
    ]);
    // 0.05 is loud in a quiet room but only room noise here (threshold 0.075).
    const verdicts = feed(detector, [
      [0.05, 300],
      [0.05, 400],
      [0.05, 500],
      [0.05, 600],
    ]);
    expect(verdicts).not.toContain("speech");
  });
});

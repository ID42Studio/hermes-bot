import { describe, expect, it } from "vitest";
import {
  TRAY_FRAME_SIZE,
  mixHex,
  rasterizeTrayFrames,
  trayActivityBot,
  trayActivityKey,
  trayAnimation,
  trayShapeFill,
  type TrayActivityCandidate,
  type TrayPaint,
} from "./activity";
import { trayPublishKey } from "./recent";
import { trayTooltip } from "./sync";

const shape = "M16 4H16Z";

function bot(id: string, visual: TrayActivityCandidate["visual"]): TrayActivityCandidate {
  return { id, title: id, color: "#2a3cc7", shape, visual };
}

describe("tray activity icon", () => {
  it("shows nothing while every bot is idle", () => {
    expect(trayActivityBot([bot("a", "idle"), bot("b", "idle")])).toBeNull();
    expect(trayActivityBot([])).toBeNull();
    expect(trayAnimation("idle", false)).toEqual({ frames: [], intervalMs: 0 });
    expect(trayActivityKey(null, false)).toBe("idle");
  });

  it("picks the hottest bot, and the most recent one on a tie", () => {
    expect(trayActivityBot([bot("a", "background"), bot("b", "working")])?.id).toBe("b");
    expect(trayActivityBot([bot("a", "working"), bot("b", "working")])?.id).toBe("a");
    expect(trayActivityBot([bot("a", "working"), bot("b", "waiting")])?.id).toBe("b");
    expect(trayActivityBot([bot("a", "waiting"), bot("b", "error")])?.id).toBe("b");
  });

  it("loops the working look-around with bouncing bars and no halo", () => {
    const { frames, intervalMs } = trayAnimation("working", false);
    expect(frames).toHaveLength(12);
    expect(intervalMs).toBe(140);
    expect(frames.every((frame) => frame.halo === null && frame.depth !== null)).toBe(true);
    const rotations = new Set(frames.map((frame) => frame.rotate));
    expect(rotations.size).toBeGreaterThan(4);
    expect(Math.max(...frames.map((frame) => Math.abs(frame.rotate)))).toBeLessThanOrEqual(7);
    expect(new Set(frames.map((frame) => frame.bars.join())).size).toBeGreaterThan(4);
    // A loop: the last frame leads back into the first.
    expect(Math.abs(frames[11].rotate - frames[0].rotate)).toBeLessThan(4);
  });

  it("moves background work half as much and half as fast, with still bars", () => {
    const working = trayAnimation("working", false);
    const background = trayAnimation("background", false);
    expect(background.intervalMs).toBeGreaterThan(working.intervalMs);
    const swing = (frames: typeof working.frames) =>
      Math.max(...frames.map((frame) => Math.abs(frame.rotate)));
    expect(swing(background.frames)).toBeLessThan(swing(working.frames));
    expect(background.frames.every((frame) => frame.bars.join() === "0.57,1,0.57")).toBe(true);
  });

  it("pulses a halo while waiting and holds still on error", () => {
    const waiting = trayAnimation("waiting", false);
    expect(waiting.frames).toHaveLength(12);
    expect(waiting.frames.every((frame) => frame.rotate === 0 && frame.halo)).toBe(true);
    const opacities = waiting.frames.map((frame) => frame.halo?.opacity ?? 0);
    expect(opacities[0]).toBe(0);
    expect(Math.max(...opacities)).toBeGreaterThan(0.3);
    const scales = waiting.frames.map((frame) => frame.halo?.scale ?? 0);
    expect(Math.max(...scales)).toBeLessThanOrEqual(1.3);
    const error = trayAnimation("error", false);
    expect(error.frames).toHaveLength(1);
    expect(error.frames[0].halo).toEqual({ scale: 1.16, opacity: 0.32 });
  });

  it("gives reduced motion one still frame that keeps the state", () => {
    for (const visual of ["working", "background", "waiting", "error"] as const) {
      const { frames } = trayAnimation(visual, true);
      expect(frames).toHaveLength(1);
      expect(frames[0].rotate).toBe(0);
    }
    expect(trayAnimation("waiting", true).frames[0].halo).not.toBeNull();
    expect(trayActivityKey(bot("a", "working"), true)).not.toBe(
      trayActivityKey(bot("a", "working"), false),
    );
  });

  it("draws every frame at 64px and gives up when one fails", () => {
    const calls: TrayPaint[] = [];
    const animation = trayAnimation("working", false);
    const frames = rasterizeTrayFrames(bot("a", "working"), animation, (paint) => {
      calls.push(paint);
      return "png";
    });
    expect(frames).toHaveLength(12);
    expect(
      calls.every((paint) => paint.size === TRAY_FRAME_SIZE && paint.visual === "working"),
    ).toBe(true);
    expect(calls[3].frame).toBe(animation.frames[3]);
    let count = 0;
    expect(
      rasterizeTrayFrames(bot("a", "working"), animation, () => (++count === 5 ? null : "png")),
    ).toBeNull();
    expect(
      rasterizeTrayFrames({ ...bot("a", "working"), color: "blue" }, animation, () => "x"),
    ).toBeNull();
    expect(rasterizeTrayFrames(bot("a", "working"), animation, null)).toBeNull();
  });

  it("mixes colors like CSS color-mix and greys the shape on error", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#2a3cc7", "#2a3cc7", 0.3)).toBe("#2a3cc7");
    expect(trayShapeFill("#2a3cc7", "working")).toBe("#2a3cc7");
    expect(trayShapeFill("#2a3cc7", "error")).not.toBe("#2a3cc7");
  });

  it("names the busy bot in the tooltip and republishes the menu on a state change", () => {
    expect(trayTooltip("pt-BR", null)).toBe("Hermes Bot");
    expect(trayTooltip("pt-BR", { title: "Atlas", visual: "working" })).toBe(
      "Hermes Bot · Atlas: Trabalhando",
    );
    expect(trayTooltip("en", { title: "Atlas", visual: "waiting" })).toBe(
      "Hermes Bot · Atlas: Waiting for you",
    );
    const row = { id: "bot:atlas", title: "Atlas", color: "#2a3cc7", shape };
    expect(trayPublishKey("pt-BR", [{ ...row, visual: "working" }])).not.toBe(
      trayPublishKey("pt-BR", [row]),
    );
    expect(trayPublishKey("pt-BR", [{ ...row, visual: "idle" }])).toBe(
      trayPublishKey("pt-BR", [row]),
    );
    expect(trayPublishKey("pt-BR", [row], "a")).not.toBe(trayPublishKey("pt-BR", [row], "b"));
  });
});

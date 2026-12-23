import { describe, expect, it } from "vitest";
import {
  BREATHE_MS,
  DELEGATION_BRANCHES,
  BACKGROUND_LOOK_MS,
  BLINK_MS,
  LOOK_MS,
  PULSE_MS,
  avatarClock,
  blinkPhaseMs,
  canFollowPointer,
  lookPeriodMs,
  paintAvatarClock,
  pointerFollow,
  sharedStartTime,
  syncedDelay,
  type AvatarClockTarget,
} from "./avatar-motion";

describe("shared avatar motion", () => {
  it("seeks every instance to the same point in the period", () => {
    expect(syncedDelay(0, LOOK_MS)).toBe(0);
    expect(syncedDelay(LOOK_MS, LOOK_MS)).toBe(0);
    expect(syncedDelay(1000, LOOK_MS)).toBe(-1000);
    expect(syncedDelay(LOOK_MS + 100, LOOK_MS)).toBe(-100);
    expect(syncedDelay(-100, LOOK_MS)).toBe(-(LOOK_MS - 100));
    expect(syncedDelay(Number.NaN, LOOK_MS)).toBe(0);
    for (const now of [0, 1, 999, LOOK_MS, LOOK_MS + 1, 8000]) {
      expect(now - sharedStartTime(now, LOOK_MS)).toBe(now % LOOK_MS);
    }
    const clock = avatarClock(1000);
    expect(clock.look).toBe("-1000ms");
    expect(clock.gaze).toBe("-1080ms");
    expect(clock.breathe).toBe(`${-(1000 % BREATHE_MS)}ms`);
    expect(clock.pulse).toBe(`${-(1000 % PULSE_MS)}ms`);
    expect(clock).not.toHaveProperty("beat");
    expect(clock).not.toHaveProperty("trail");
    expect(clock.idle).toBe(`${-(1000 % 4200)}ms`);
    expect(BLINK_MS).toBe(19500);
    expect(clock.blink).toBe(`${-(1000 % BLINK_MS)}ms`);
    expect(clock.glance).toBe(`${-(1000 % 9000)}ms`);
    expect(clock.hop).toBe(`${-(1000 % 2800)}ms`);
    expect(lookPeriodMs("working")).toBe(LOOK_MS);
    expect(lookPeriodMs("background")).toBe(BACKGROUND_LOOK_MS);
    const background = avatarClock(1000, "background");
    expect(background.look).toBe(`${-(1000 % BACKGROUND_LOOK_MS)}ms`);
    expect(background.gaze).toBe(`${-(1000 % BACKGROUND_LOOK_MS) - 80}ms`);
  });

  it("offsets blink phase by bot identity and keeps one bot in sync", () => {
    const names = ["norte", "porto", "vale", "lume", "cerro"];
    const phases = names.map((name) => blinkPhaseMs(name));
    expect(new Set(phases).size).toBe(names.length);
    expect(blinkPhaseMs("")).toBe(0);
    expect(blinkPhaseMs("porto")).toBe(blinkPhaseMs("porto"));
    expect(blinkPhaseMs("porto")).toBeGreaterThanOrEqual(0);
    expect(blinkPhaseMs("porto")).toBeLessThan(BLINK_MS);
    const porto = avatarClock(1000, "idle", "porto");
    const portoAgain = avatarClock(1000, "working", "porto");
    const lume = avatarClock(1000, "idle", "lume");
    expect(porto.blink).toBe(portoAgain.blink);
    expect(porto.blink).toBe(`${syncedDelay(1000 + blinkPhaseMs("porto"), BLINK_MS)}ms`);
    expect(porto.blink).not.toBe(lume.blink);
    expect(porto.look).toBe(lume.look);
  });

  it("follows the pointer on idle, waiting, and error, and always draws two branches", () => {
    expect(canFollowPointer("idle")).toBe(true);
    expect(canFollowPointer("waiting")).toBe(true);
    expect(canFollowPointer("error")).toBe(true);
    expect(canFollowPointer("working")).toBe(false);
    expect(canFollowPointer("background")).toBe(false);
    expect(
      pointerFollow(
        { clientX: 0, clientY: 0, pointerType: "touch" },
        { left: 0, top: 0, width: 36, height: 36 },
      ),
    ).toBeNull();
    const pose = pointerFollow(
      { clientX: 200, clientY: 0, pointerType: "mouse" },
      { left: 0, top: 0, width: 36, height: 36 },
    );
    expect(pose).not.toBeNull();
    expect(pose?.yaw.endsWith("deg")).toBe(true);
    expect(Number.parseFloat(pose?.yaw ?? "0")).toBeLessThanOrEqual(25);
    expect(Number.parseFloat(pose?.yaw ?? "0")).toBeGreaterThan(20);
    expect(Math.abs(Number.parseFloat(pose?.pitch ?? "0"))).toBeLessThanOrEqual(19);
    expect(DELEGATION_BRANCHES).toBe(2);
  });

  it("writes each delay once so a second paint cannot restart the loop", () => {
    const writes: string[] = [];
    const store = new Map<string, string>();
    const node: AvatarClockTarget = {
      style: {
        getPropertyValue: (name) => store.get(name) ?? "",
        setProperty: (name, value) => {
          writes.push(`${name}:${value}`);
          store.set(name, value);
        },
      },
    };
    const clock = avatarClock(1000);
    paintAvatarClock(node, clock);
    paintAvatarClock(node, clock);
    expect(writes).toEqual([
      `--breathe-delay:${clock.breathe}`,
      `--look-delay:${clock.look}`,
      `--gaze-delay:${clock.gaze}`,
      `--pulse-delay:${clock.pulse}`,
      `--idle-delay:${clock.idle}`,
      `--blink-delay:${clock.blink}`,
      `--glance-delay:${clock.glance}`,
      `--hop-delay:${clock.hop}`,
      `--glow-delay:${clock.glow}`,
      `--error-delay:${clock.error}`,
    ]);
    expect(store.get("--look-delay")).toBe("-1000ms");
  });
});

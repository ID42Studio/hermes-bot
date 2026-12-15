import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeDismiss, pushOverlay, resetOverlayState } from "./overlays";

afterEach(() => {
  resetOverlayState();
  vi.useRealTimers();
});

describe("overlay stack", () => {
  it("closes the highest surface and leaves the ones under it", () => {
    const closed: string[] = [];
    const tasks = pushOverlay("tasks", () => closed.push("tasks"));
    const drawer = pushOverlay("drawer", () => closed.push("drawer"));
    const modal = pushOverlay("modal", () => closed.push("modal"));
    expect(consumeDismiss()).toBe(true);
    expect(closed).toEqual(["modal"]);
    tasks();
    drawer();
    modal();
  });

  it("closes a menu before the dialog it sits on, and the later dialog before the earlier one", () => {
    const closed: string[] = [];
    pushOverlay("modal", () => closed.push("first"));
    pushOverlay("modal", () => closed.push("second"));
    pushOverlay("menu", () => closed.push("menu"));
    expect(consumeDismiss()).toBe(true);
    expect(closed).toEqual(["menu"]);
  });

  it("swallows a second dismiss in the same gesture, then closes the next surface", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    const closed: string[] = [];
    // The owner drops the layer when it closes, the same way the effect cleanup does.
    let removeTasks = () => {};
    let removeDrawer = () => {};
    removeTasks = pushOverlay("tasks", () => {
      closed.push("tasks");
      removeTasks();
    });
    removeDrawer = pushOverlay("drawer", () => {
      closed.push("drawer");
      removeDrawer();
    });
    expect(consumeDismiss()).toBe(true);
    expect(consumeDismiss()).toBe(true);
    expect(closed).toEqual(["drawer"]);
    vi.setSystemTime(new Date("2026-12-09T12:00:01Z"));
    expect(consumeDismiss()).toBe(true);
    expect(closed).toEqual(["drawer", "tasks"]);
  });

  it("does nothing when no surface is open", () => {
    expect(consumeDismiss()).toBe(false);
  });

  it("closes a panel before returning from a phone conversation to the bots list", () => {
    const closed: string[] = [];
    pushOverlay("thread", () => closed.push("thread"));
    pushOverlay("tasks", () => closed.push("tasks"));
    expect(consumeDismiss()).toBe(true);
    expect(closed).toEqual(["tasks"]);
  });
});

import { describe, expect, it } from "vitest";
import { roomSupport, roomsEnabled } from "./rooms";

const CORE = [
  "groups.list",
  "groups.create",
  "groups.send",
  "groups.log",
  "groups.rename",
  "groups.disband",
];

const FULL = [
  ...CORE,
  "groups.stop",
  "groups.approve",
  "groups.retry",
  "groups.continue",
  "groups.discard",
  "groups.context",
  "groups.attachment.download",
];

describe("room capabilities", () => {
  it("enables rooms only when the core methods are all there", () => {
    expect(roomsEnabled(FULL)).toBe(true);
    expect(roomsEnabled(CORE)).toBe(true);
    for (const method of CORE) {
      const missing = CORE.filter((row) => row !== method);
      expect(roomsEnabled(missing)).toBe(false);
    }
  });

  it("reads every optional action from the capability list", () => {
    expect(roomSupport(FULL)).toEqual({
      enabled: true,
      stop: true,
      retry: true,
      continue: true,
      discard: true,
      context: true,
      download: true,
    });
  });

  it("keeps rooms on when an optional action is absent", () => {
    const support = roomSupport(CORE);
    expect(support.enabled).toBe(true);
    expect(support.stop).toBe(false);
    expect(support.retry).toBe(false);
    expect(support.context).toBe(false);
    expect(support.download).toBe(false);
  });

  it("does not attribute one action to another", () => {
    const support = roomSupport([...CORE, "groups.retry"]);
    expect(support.retry).toBe(true);
    expect(support.continue).toBe(false);
    expect(support.discard).toBe(false);
  });

  it("ignores a response that is not a list of strings", () => {
    for (const methods of [undefined, null, "groups.list", {}, [1, 2, 3]]) {
      const support = roomSupport(methods);
      expect(support.enabled).toBe(false);
      expect(support.stop).toBe(false);
    }
  });
});

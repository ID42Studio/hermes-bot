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
  "groups.members.update",
  "groups.peer.register",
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
      members: true,
      peer: true,
    });
  });

  it("offers an invite only when this gateway can both edit the roster and bind a grant", () => {
    expect(roomSupport([...CORE, "groups.peer.register"]).peer).toBe(false);
    expect(roomSupport([...CORE, "groups.members.update"]).peer).toBe(false);
    expect(roomSupport([...CORE, "groups.members.update"]).members).toBe(true);
    // promote/demote are replica failover, not the room's lead: they surface nothing.
    const support = roomSupport([...CORE, "groups.promote", "groups.demote"]);
    expect(Object.values({ ...support, enabled: false }).some(Boolean)).toBe(false);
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

import { describe, expect, it } from "vitest";
import { NEAR_BOTTOM_PX, nearBottom, reduceStick, type Stick } from "./stick";

const following: Stick = { stuck: true, pending: false };
const reading: Stick = { stuck: false, pending: false };

describe("sticky transcript", () => {
  it("treats the last 80px as the bottom", () => {
    expect(NEAR_BOTTOM_PX).toBe(80);
    expect(nearBottom(920, 1000, 80)).toBe(true);
    expect(nearBottom(840, 1000, 80)).toBe(true);
    expect(nearBottom(839, 1000, 80)).toBe(false);
  });

  it("keeps following only when the user was already at the bottom", () => {
    expect(reduceStick(following, { type: "content" })).toEqual({
      state: { stuck: true, pending: false },
      scroll: true,
    });
    const left = reduceStick(following, { type: "user-scroll", near: false });
    expect(left.state.stuck).toBe(false);
    expect(reduceStick(left.state, { type: "content" })).toEqual({
      state: { stuck: false, pending: true },
      scroll: false,
    });
  });

  it("ignores layout shifts and resumes only when the user returns or sends", () => {
    const away = reduceStick(reading, { type: "content" }).state;
    expect(away.pending).toBe(true);
    expect(reduceStick(away, { type: "layout-scroll", near: false }).state).toEqual(away);
    expect(reduceStick(away, { type: "layout-scroll", near: true }).state).toEqual(away);
    expect(reduceStick(away, { type: "user-scroll", near: true }).state).toEqual(following);
    expect(reduceStick(away, { type: "jump" })).toEqual({ state: following, scroll: true });
  });
});

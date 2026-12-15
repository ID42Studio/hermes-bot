/** Sticky-bottom rules. A layout change must not decide whether the user is following the tail. */

export const NEAR_BOTTOM_PX = 80;

export interface Stick {
  stuck: boolean;
  pending: boolean;
}

export type StickEvent =
  | { type: "user-scroll"; near: boolean }
  | { type: "content" }
  | { type: "jump" }
  | { type: "layout-scroll"; near: boolean };

export function nearBottom(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX;
}

export function reduceStick(state: Stick, event: StickEvent): { state: Stick; scroll: boolean } {
  if (event.type === "layout-scroll") return { state, scroll: false };
  if (event.type === "user-scroll") {
    return {
      state: { stuck: event.near, pending: event.near ? false : state.pending },
      scroll: false,
    };
  }
  if (event.type === "jump") return { state: { stuck: true, pending: false }, scroll: true };
  if (state.stuck) return { state: { stuck: true, pending: false }, scroll: true };
  return { state: { stuck: false, pending: true }, scroll: false };
}

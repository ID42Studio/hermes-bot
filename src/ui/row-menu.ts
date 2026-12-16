import { useRef, type MouseEvent, type PointerEvent } from "react";

/** Opens the row's ⋯ menu, unless it is already open. */
export function openRowMenu(row: Element | null): boolean {
  const trigger = row?.querySelector<HTMLButtonElement>(".bot-more");
  if (!trigger || trigger.disabled) return false;
  if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
  return true;
}

const HOLD_MS = 500;
const SLOP_PX = 10;

/**
 * A right click, or a touch held still for half a second, opens the row's ⋯
 * menu. The tap that ends a long press does not also open the row.
 */
export function useRowMenuGestures() {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  return {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (openRowMenu(event.currentTarget)) event.preventDefault();
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      fired.current = false;
      if (event.pointerType !== "touch") return;
      cancel();
      const row = event.currentTarget;
      hold.current = {
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => {
          hold.current = null;
          fired.current = openRowMenu(row);
        }, HOLD_MS),
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = hold.current;
      if (!start) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!fired.current) return;
      fired.current = false;
      const target = event.target as Element;
      if (target.closest(".menu-pop")) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

import { useEffect, useState, type RefObject } from "react";
import { slashQuery } from "../chat/native";

const OVERLAY = ".modal, .sidebar.open, .side-panel.open";

/** True while a modal, drawer, or task sheet sits outside the host. */
export function useOutsideOverlay(host: RefObject<HTMLElement | null>): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const check = () => {
      const next = [...document.querySelectorAll(OVERLAY)].some(
        (node) => !host.current?.contains(node),
      );
      setCovered((current) => (current === next ? current : next));
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, [host]);
  return covered;
}

/** Slash suggestions only while the composer is focused and the draft starts with /. */
export function slashListVisible(input: {
  focused: boolean;
  text: string;
  dismissedText: string | null;
  covered: boolean;
}): boolean {
  if (!input.focused || input.covered) return false;
  if (input.dismissedText !== null && input.text === input.dismissedText) return false;
  return slashQuery(input.text) !== null;
}

/** @ completions follow the same focus and overlay rules as slash. */
export function mentionListVisible(input: {
  focused: boolean;
  query: string | null;
  dismissed: boolean;
  covered: boolean;
}): boolean {
  return input.focused && !input.covered && !input.dismissed && input.query !== null;
}

/** Attach, send-mode, and model menus stay closed while a surface covers the chat. */
export function anchoredMenuOpen(requested: boolean, covered: boolean): boolean {
  return requested && !covered;
}

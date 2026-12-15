import { useEffect, useState } from "react";
import { coarsePointer } from "./pointer";

/** Same width the phone shell already uses for the drawer, sheets, and panel. */
export const PHONE_LAYOUT_QUERY = "(max-width: 800px)";

/**
 * The installed phone app, or a phone browser.
 * A desktop pointer stays false, including a desktop window that is merely narrow.
 */
export function phoneApp(): boolean {
  if (typeof document !== "undefined" && document.documentElement.classList.contains("android")) {
    return true;
  }
  return coarsePointer();
}

export function phoneSizedLayout(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(PHONE_LAYOUT_QUERY).matches
  );
}

/** True while the window is in the phone-sized layout. Updates when it is resized. */
export function useNarrowLayout(): boolean {
  const [narrow, setNarrow] = useState(phoneSizedLayout);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(PHONE_LAYOUT_QUERY);
    const apply = () => setNarrow(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return narrow;
}

export type ListDismiss = "close" | "open" | "ignore";

/**
 * What a back gesture should do with the bots list.
 *
 * On a phone the list is the root screen. Back from a conversation opens it,
 * and back while it is already open does nothing so the system can leave the
 * app. On the desktop the list is a drawer over the chat, so back closes it.
 */
export function listDismiss(input: {
  phone: boolean;
  open: boolean;
  inChat: boolean;
}): ListDismiss {
  if (!input.inChat) return "ignore";
  if (input.phone) return input.open ? "ignore" : "open";
  return input.open ? "close" : "ignore";
}

import { useEffect, useRef } from "react";
import { isTauri } from "../bridge/link";

/**
 * One stack for every surface Escape and the Android back button can close.
 * Higher rank wins; the same rank closes the most recently opened layer.
 * A second dismiss in the same gesture is ignored so a key that also becomes
 * a back press does not close the surface underneath.
 */
export type OverlayKind =
  | "thread"
  | "tasks"
  | "inline"
  | "find"
  | "drawer"
  | "document"
  | "composer"
  | "model"
  | "modal"
  | "menu";

const RANK: Record<OverlayKind, number> = {
  // Phone conversation. Back returns to the bots list after every panel on top.
  thread: 5,
  tasks: 10,
  // An edit open inside a panel: Escape cancels the edit before it closes the panel.
  inline: 15,
  find: 20,
  drawer: 30,
  document: 35,
  composer: 40,
  model: 50,
  modal: 60,
  menu: 70,
};

const DISMISS_GUARD_MS = 400;

type Layer = { id: number; kind: OverlayKind; dismiss: () => void };

let layers: Layer[] = [];
let nextId = 1;
let consumedAt = 0;
let escapeInstalled = false;

export function resetOverlayState(): void {
  layers = [];
  consumedAt = 0;
}

export function pushOverlay(kind: OverlayKind, dismiss: () => void): () => void {
  const layer: Layer = { id: nextId++, kind, dismiss };
  layers = [...layers, layer];
  return () => {
    layers = layers.filter((item) => item.id !== layer.id);
  };
}

function topLayer(): Layer | undefined {
  let best: Layer | undefined;
  for (const layer of layers) {
    if (
      !best ||
      RANK[layer.kind] > RANK[best.kind] ||
      (RANK[layer.kind] === RANK[best.kind] && layer.id > best.id)
    ) {
      best = layer;
    }
  }
  return best;
}

export function dismissTopOverlay(): boolean {
  const top = topLayer();
  if (!top) return false;
  consumedAt = Date.now();
  top.dismiss();
  return true;
}

/** True when this gesture already closed a surface, or when one was just closed. */
export function consumeDismiss(): boolean {
  if (Date.now() - consumedAt < DISMISS_GUARD_MS) return true;
  return dismissTopOverlay();
}

export function useOverlay(kind: OverlayKind, active: boolean, dismiss: () => void): void {
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  useEffect(() => {
    if (!active) return;
    return pushOverlay(kind, () => dismissRef.current());
  }, [kind, active]);
}

function onEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (!consumeDismiss()) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

export function installOverlayEscape(): void {
  if (escapeInstalled || typeof window === "undefined") return;
  escapeInstalled = true;
  window.addEventListener("keydown", onEscape, true);
}

/**
 * Android back closes the top surface. From the base screen it backgrounds
 * the task, which is what the system does when nobody is listening.
 */
export function useAndroidBack(): void {
  useEffect(() => {
    if (!isTauri() || !/Android/i.test(navigator.userAgent)) return;
    let dead = false;
    let unregister: (() => Promise<void>) | undefined;
    void (async () => {
      const { onBackButtonPress } = await import("@tauri-apps/api/app");
      if (dead) return;
      const listener = await onBackButtonPress(() => {
        if (consumeDismiss()) return;
        void import("@tauri-apps/api/core").then(({ invoke }) =>
          invoke("move_task_to_back").catch((error: unknown) => {
            console.warn("[hermes-bot] move_task_to_back failed", error);
          }),
        );
      });
      if (dead) {
        void listener.unregister();
        return;
      }
      unregister = () => listener.unregister();
    })().catch(() => undefined);
    return () => {
      dead = true;
      void unregister?.();
    };
  }, []);
}

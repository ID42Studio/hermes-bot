import { useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "../bridge/link";
import { useActiveConnection } from "../connection-scope";
import type { AvatarVisual } from "../bots/avatar-state";
import { AVATAR_LABEL_KEY } from "../bots/avatar-state";
import { translate, type Locale } from "../i18n";
import {
  rasterizeTrayFrames,
  trayActivityBot,
  trayActivityKey,
  trayAnimation,
  type TrayActivityCandidate,
} from "./activity";
import { rasterizeTrayIcon } from "./icon";
import {
  conversationsForOrder,
  nextRecentOrder,
  readRecentOrder,
  storeRecentOrder,
  trayItemLabel,
  trayPublishKey,
  type TrayCandidate,
} from "./recent";

export function isDesktopShell(): boolean {
  if (!isTauri()) return false;
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return !/Android|iPhone|iPad/i.test(agent);
}

interface TrayMenuPayload {
  recentTitle: string;
  openLabel: string;
  settingsLabel: string;
  aboutLabel: string;
  quitLabel: string;
  tooltip: string;
  conversations: { id: string; title: string; icon: string | null }[];
}

interface TrayAction {
  action?: string;
  id?: string | null;
}

interface TrayActivityPayload {
  /** Base64 PNGs. Empty puts the app icon back. */
  frames: string[];
  intervalMs: number;
}

async function publishTray(menu: TrayMenuPayload): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("tray_set_menu", { menu });
}

async function publishActivity(activity: TrayActivityPayload): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("tray_set_activity", { activity });
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === "function" && matchMedia(REDUCED_MOTION).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(REDUCED_MOTION);
    const sync = () => setReduced(query.matches);
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, []);
  return reduced;
}

/** "Hermes Bot", or "Hermes Bot · Atlas: Working" while a bot is busy. */
export function trayTooltip(
  locale: Locale,
  active: { title: string; visual: AvatarVisual } | null,
): string {
  const app = translate(locale, "app.name");
  if (!active || active.visual === "idle") return app;
  return `${app} · ${active.title}: ${translate(locale, AVATAR_LABEL_KEY[active.visual])}`;
}

/**
 * Keeps the native tray menu in step with the sidebar.
 * No-ops in the browser and on Android, where the command is not registered.
 */
export function useDesktopTray(input: {
  locale: Locale;
  conversations: readonly TrayCandidate[];
  /** State per conversation id. Missing means idle. */
  visuals: Readonly<Record<string, AvatarVisual>>;
  focusedId: string | null;
  onOpenConversation: (id: string) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
}): void {
  const onOpen = useRef(input.onOpenConversation);
  const onSettings = useRef(input.onOpenSettings);
  onOpen.current = input.onOpenConversation;
  onSettings.current = input.onOpenSettings;
  const onAbout = useRef(input.onOpenAbout);
  onAbout.current = input.onOpenAbout;

  const [order, setOrder] = useState(readRecentOrder);
  // The recent list belongs to one gateway: reload it when the connection changes.
  const connection = useActiveConnection();
  const [orderFor, setOrderFor] = useState(connection);
  if (orderFor !== connection) {
    setOrderFor(connection);
    setOrder(readRecentOrder());
  }
  const nextOrder = useMemo(
    () =>
      input.conversations.length === 0
        ? order
        : nextRecentOrder(order, input.focusedId, input.conversations),
    [input.conversations, input.focusedId, order],
  );

  useEffect(() => {
    if (nextOrder.join("\n") === order.join("\n")) return;
    setOrder(nextOrder);
    storeRecentOrder(nextOrder);
  }, [nextOrder, order]);

  // A fresh object arrives on every render. Key it so effects only rerun when a state changes.
  const visualsKey = JSON.stringify(
    input.conversations.map((row) => [row.id, input.visuals[row.id] ?? "idle"]),
  );
  const visualsRef = useRef(input.visuals);
  visualsRef.current = input.visuals;

  const items = useMemo(() => {
    if (input.conversations.length === 0) return [];
    const visuals = visualsRef.current;
    return conversationsForOrder(nextOrder, input.conversations).map((row) => ({
      id: row.id,
      title: trayItemLabel(row.title),
      color: row.color,
      shape: row.shape,
      signal: row.signal,
      visual: visuals[row.id] ?? "idle",
    }));
    // visualsKey stands in for the visuals object.
  }, [input.conversations, nextOrder, visualsKey]);

  // Every bot can drive the icon, not only the five in the menu. Recent ones win a tie.
  const active = useMemo((): TrayActivityCandidate | null => {
    const visuals = visualsRef.current;
    const recent = new Set(nextOrder);
    const ranked = [
      ...conversationsForOrder(nextOrder, input.conversations),
      ...input.conversations.filter((row) => !recent.has(row.id)),
    ];
    return trayActivityBot(
      ranked.map((row) => ({
        id: row.id,
        title: trayItemLabel(row.title),
        color: row.color,
        shape: row.shape,
        signal: row.signal,
        visual: visuals[row.id] ?? "idle",
      })),
    );
  }, [input.conversations, nextOrder, visualsKey]);

  const reducedMotion = useReducedMotion();
  const activityKey = trayActivityKey(active, reducedMotion);
  const shownActivity = useRef("idle");
  useEffect(() => {
    if (!isDesktopShell()) return;
    if (activityKey === shownActivity.current) return;
    shownActivity.current = activityKey;
    const animation = trayAnimation(active?.visual ?? "idle", reducedMotion);
    const frames = active ? rasterizeTrayFrames(active, animation) : [];
    void publishActivity({
      frames: frames ?? [],
      intervalMs: animation.intervalMs,
    }).catch(() => {
      shownActivity.current = "";
    });
  }, [active, activityKey, reducedMotion]);

  useEffect(() => {
    if (!isDesktopShell()) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<TrayAction>("tray://action", (event) => {
        if (event.payload?.action === "settings") onSettings.current();
        if (event.payload?.action === "about") onAbout.current();
        if (event.payload?.action === "conversation" && event.payload.id) {
          onOpen.current(event.payload.id);
        }
      }).then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      }),
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  const tooltip = trayTooltip(input.locale, active);
  const fingerprint = trayPublishKey(input.locale, items, tooltip);
  const published = useRef("");
  useEffect(() => {
    if (!isDesktopShell()) return;
    if (fingerprint === published.current) return;
    published.current = fingerprint;
    const menu: TrayMenuPayload = {
      recentTitle: translate(input.locale, "tray.recent"),
      openLabel: translate(input.locale, "tray.open"),
      settingsLabel: translate(input.locale, "tray.settings"),
      aboutLabel: translate(input.locale, "tray.about"),
      quitLabel: translate(input.locale, "tray.quit"),
      tooltip,
      conversations: items.map((row) => ({
        id: row.id,
        title: row.title,
        icon: rasterizeTrayIcon(row),
      })),
    };
    void publishTray(menu).catch(() => {
      published.current = "";
    });
  }, [fingerprint, input.locale, items, tooltip]);
}

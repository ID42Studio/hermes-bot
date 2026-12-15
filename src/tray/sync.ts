import { useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "../bridge/link";
import { translate, type Locale } from "../i18n";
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
  quitLabel: string;
  tooltip: string;
  conversations: { id: string; title: string; icon: string | null }[];
}

interface TrayAction {
  action?: string;
  id?: string | null;
}

async function publishTray(menu: TrayMenuPayload): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("tray_set_menu", { menu });
}

/**
 * Keeps the native tray menu in step with the sidebar.
 * No-ops in the browser and on Android, where the command is not registered.
 */
export function useDesktopTray(input: {
  locale: Locale;
  conversations: readonly TrayCandidate[];
  focusedId: string | null;
  onOpenConversation: (id: string) => void;
  onOpenSettings: () => void;
}): void {
  const onOpen = useRef(input.onOpenConversation);
  const onSettings = useRef(input.onOpenSettings);
  onOpen.current = input.onOpenConversation;
  onSettings.current = input.onOpenSettings;

  const [order, setOrder] = useState(readRecentOrder);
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

  const items = useMemo(() => {
    if (input.conversations.length === 0) return [];
    return conversationsForOrder(nextOrder, input.conversations).map((row) => ({
      id: row.id,
      title: trayItemLabel(row.title),
      color: row.color,
      shape: row.shape,
    }));
  }, [input.conversations, nextOrder]);

  useEffect(() => {
    if (!isDesktopShell()) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<TrayAction>("tray://action", (event) => {
        if (event.payload?.action === "settings") onSettings.current();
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

  const fingerprint = trayPublishKey(input.locale, items);
  const published = useRef("");
  useEffect(() => {
    if (!isDesktopShell()) return;
    if (fingerprint === published.current) return;
    published.current = fingerprint;
    const menu: TrayMenuPayload = {
      recentTitle: translate(input.locale, "tray.recent"),
      openLabel: translate(input.locale, "tray.open"),
      settingsLabel: translate(input.locale, "tray.settings"),
      quitLabel: translate(input.locale, "tray.quit"),
      tooltip: translate(input.locale, "app.name"),
      conversations: items.map((row) => ({
        id: row.id,
        title: row.title,
        icon: rasterizeTrayIcon(row.shape, row.color),
      })),
    };
    void publishTray(menu).catch(() => {
      published.current = "";
    });
  }, [fingerprint, input.locale, items]);
}

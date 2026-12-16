import { AVATAR_SHAPES } from "../bots/avatar-shapes";
import type { AvatarVisual } from "../bots/avatar-state";
import { AVATAR_SWATCHES } from "../bots/colors";
import { scopedKey } from "../connection-scope";

/** How many rows the tray's recent section keeps. */
export const TRAY_RECENT_LIMIT = 5;

/**
 * Rooms are not bots, so they share one neutral circle instead of an avatar.
 * Grey is a swatch the color picker already knows.
 */
export const ROOM_DOT_COLOR =
  AVATAR_SWATCHES.find((swatch) => swatch.id === "grey")?.color ?? "#6b6b6b";

/** Circle from the 16-shape catalog, used for rooms and as a last resort. */
export const ROOM_SHAPE_PATH =
  AVATAR_SHAPES.find((shape) => shape.id === "circulo")?.path ?? AVATAR_SHAPES[0].path;

export interface TrayCandidate {
  id: string;
  title: string;
  color: string;
  /** SVG path in the 32×32 avatar view, filled with `color`. */
  shape: string;
  /** Where the state symbol sits, relative to the center. Most shapes are centered. */
  signal?: readonly [number, number];
  /** Same value the sidebar avatar paints. Missing means idle. */
  visual?: AvatarVisual;
}

export interface TrayConversation {
  id: string;
  title: string;
  color: string;
  shape: string;
  signal?: readonly [number, number];
  visual?: AvatarVisual;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Most recently focused ids, then the rest of the sidebar, capped at five. */
export function nextRecentOrder(
  previous: readonly string[],
  focusedId: string | null,
  candidates: readonly TrayCandidate[],
): string[] {
  const known = new Set(candidates.map((row) => row.id));
  const head = focusedId && known.has(focusedId) ? [focusedId] : [];
  const kept = previous.filter((id) => known.has(id) && id !== focusedId);
  const seen = new Set([...head, ...kept]);
  const filler = candidates.map((row) => row.id).filter((id) => !seen.has(id));
  return [...head, ...kept, ...filler].slice(0, TRAY_RECENT_LIMIT);
}

export function conversationsForOrder(
  order: readonly string[],
  candidates: readonly TrayCandidate[],
): TrayConversation[] {
  const byId = new Map(candidates.map((row) => [row.id, row]));
  return order.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        id: row.id,
        title: row.title,
        color: row.color,
        shape: row.shape,
        signal: row.signal,
        visual: row.visual,
      },
    ];
  });
}

export function readRecentOrder(storage: StorageLike | null = browserStorage()): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(scopedKey("tray-recent"));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.length > 0 && item.length < 200,
    );
  } catch {
    return [];
  }
}

export function storeRecentOrder(
  order: readonly string[],
  storage: StorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(scopedKey("tray-recent"), JSON.stringify(order));
  } catch {
    // Private mode can reject localStorage. The in-memory order still applies.
  }
}

/** The row label is the name. The avatar is a separate menu icon. */
export function trayItemLabel(title: string): string {
  const name = title.trim().replace(/\s+/g, " ");
  const chars = [...name];
  if (chars.length === 0) return "…";
  if (chars.length <= 40) return chars.join("");
  return `${chars.slice(0, 40).join("")}…`;
}

/**
 * Changes when the locale, the recent list, a name, a color, a shape, a state,
 * or the tooltip changes. A state change redraws that bot's menu icon.
 */
export function trayPublishKey(
  locale: string,
  rows: readonly Pick<TrayConversation, "id" | "title" | "color" | "shape" | "visual">[],
  tooltip = "",
): string {
  return JSON.stringify({
    locale,
    tooltip,
    rows: rows.map((row) => ({
      id: row.id,
      title: row.title,
      color: row.color,
      shape: row.shape,
      visual: row.visual ?? "idle",
    })),
  });
}

export function parseTrayTarget(
  id: string,
): { kind: "bot"; name: string } | { kind: "room"; id: string } | null {
  if (id.startsWith("bot:")) {
    const name = id.slice(4);
    return name ? { kind: "bot", name } : null;
  }
  if (id.startsWith("room:")) {
    const roomId = id.slice(5);
    return roomId ? { kind: "room", id: roomId } : null;
  }
  return null;
}

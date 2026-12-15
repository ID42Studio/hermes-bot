import type { MessageKey } from "../i18n";

/** What the avatar paints. Error wins, then waiting, then a live turn, then background work. */
export type AvatarVisual = "error" | "waiting" | "working" | "background" | "idle";

const RANK: Record<AvatarVisual, number> = {
  idle: 0,
  background: 1,
  working: 2,
  waiting: 3,
  error: 4,
};

export const AVATAR_LABEL_KEY: Record<AvatarVisual, MessageKey> = {
  idle: "avatar.label.idle",
  working: "avatar.label.working",
  waiting: "avatar.label.waiting",
  background: "avatar.label.background",
  error: "avatar.label.error",
};

export const AVATAR_ROW_KEY: Record<Exclude<AvatarVisual, "idle">, MessageKey> = {
  working: "avatar.row.working",
  background: "avatar.row.background",
  waiting: "avatar.row.waiting",
  error: "avatar.row.error",
};

export interface AvatarSignal {
  failed?: boolean;
  waiting?: boolean;
  streaming?: boolean;
  status?: string | null;
  /** Active delegation, subagent, or background-process ids. Empty means idle background. */
  delegations?: readonly unknown[];
}

/**
 * Five states, in priority order: error, waiting, working, background, idle.
 * Working covers a live turn (`working` or `streaming`). Background is only
 * the delegation list: as soon as that list is empty the state drops.
 */
export function avatarVisualState(input: AvatarSignal = {}): AvatarVisual {
  const status = (input.status ?? "").trim().toLowerCase();
  if (input.failed || status === "error" || status === "failed" || status === "unavailable") {
    return "error";
  }
  if (input.waiting || status === "waiting" || status === "answer") return "waiting";
  if (input.streaming || status === "working" || status === "streaming") return "working";
  if ((input.delegations?.length ?? 0) > 0) return "background";
  return "idle";
}

/** The hotter of two states. A per-bot error still beats a live turn. */
export function strongerVisual(left: AvatarVisual, right: AvatarVisual): AvatarVisual {
  return RANK[left] >= RANK[right] ? left : right;
}

export function mergeSignals(signals: readonly AvatarSignal[]): AvatarVisual {
  return signals.reduce<AvatarVisual>(
    (best, signal) => strongerVisual(best, avatarVisualState(signal)),
    "idle",
  );
}

/**
 * Sidebar and chat subtitle.
 * Idle keeps the bot description. Offline keeps that description only for an
 * idle bot; every other last state becomes "Last state: …".
 */
export function avatarRowText(input: {
  connected: boolean;
  visual: AvatarVisual;
  description: string;
  live: string;
  lastState: string;
}): string {
  if (!input.connected) {
    if (input.visual === "idle") return input.description;
    return input.lastState;
  }
  if (input.visual === "idle") return input.description;
  return input.live;
}

import { useMemo } from "react";
import { avatarShape, shapeSignalOffset } from "../bots/avatar";
import { avatarVisualState, strongerVisual, type AvatarVisual } from "../bots/avatar-state";
import { isWorkPhase, replayRoom } from "../chat/status";
import { botAvatarVisuals, botsForActors } from "../chat/working";
import { parseTrayTarget, type TrayCandidate } from "../tray/recent";
import { useDesktopTray } from "../tray/sync";
import { colorFor, labelFor } from "./app-shared";
import type { SettingsSection } from "./settings-sections";
import type { Chat } from "./useChat";

/** What each bot's avatar shows, from everything the app knows it is doing. */
export function appVisuals(chat: Chat, waiting: { bot: string }[]): Record<string, AvatarVisual> {
  const roomWorking =
    chat.surface === "room"
      ? botsForActors(
          replayRoom(chat.roomEvents).slots,
          chat.profiles.map((row) => ({ name: row.name, label: labelFor(row) })),
        )
      : [];
  const visuals: Record<string, AvatarVisual> = botAvatarVisuals(chat.working, {
    waiting: waiting.map((item) => item.bot),
    working: roomWorking,
  });
  if (chat.surface === "bot" && chat.profile) {
    const liveVisual = avatarVisualState({
      failed: chat.live.slots.some((slot) => slot.phase === "error"),
      waiting: chat.live.slots.some((slot) => slot.phase === "waiting" || slot.phase === "answer"),
      streaming: chat.streaming || chat.live.slots.some((slot) => isWorkPhase(slot.phase)),
      delegations: [
        ...chat.live.work.subagentIds,
        ...Array.from({ length: chat.live.work.processes }, (_, index) => `process:${index + 1}`),
      ],
    });
    visuals[chat.profile] = strongerVisual(visuals[chat.profile] ?? "idle", liveVisual);
  }
  return visuals;
}

/** The desktop tray: its bots, what they are doing, and what its menu opens. */
export function useAppTray(props: {
  chat: Chat;
  visuals: Record<string, AvatarVisual>;
  openAppSettings: (section?: SettingsSection) => void;
}) {
  const { chat, visuals, openAppSettings } = props;
  const gatewayOnline = chat.status === "open";
  const trayVisuals: Record<string, AvatarVisual> = {};
  if (gatewayOnline) {
    for (const [name, visual] of Object.entries(visuals)) trayVisuals[`bot:${name}`] = visual;
  }
  const trayConversations = useMemo((): TrayCandidate[] => {
    if (chat.phase !== "chat") return [];
    return chat.profiles.map((profile) => {
      const color = colorFor(profile, chat.serverUrl, chat.avatarColors);
      const shape = avatarShape(profile, color);
      return {
        id: `bot:${profile.name}`,
        title: labelFor(profile),
        color,
        shape: shape.path,
        signal: shapeSignalOffset(shape),
      };
    });
  }, [chat.phase, chat.profiles, chat.serverUrl, chat.avatarColors]);
  const trayFocus = chat.phase === "chat" && chat.surface === "bot" ? `bot:${chat.profile}` : null;
  useDesktopTray({
    locale: chat.locale,
    conversations: trayConversations,
    visuals: trayVisuals,
    focusedId: trayFocus,
    onOpenConversation: (id) => {
      const target = parseTrayTarget(id);
      if (!target || chat.phase !== "chat") return;
      chat.setSettingsOpen(false);
      if (target.kind === "bot") void chat.selectProfile(target.name);
      else void chat.selectRoom(target.id);
    },
    onOpenSettings: () => {
      if (chat.phase === "chat") openAppSettings();
    },
    onOpenAbout: () => {
      if (chat.phase === "chat") openAppSettings("about");
    },
  });
}

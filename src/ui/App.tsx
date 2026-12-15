import { WindowChrome, useWindowFrame } from "./window-frame";
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { avatarColor, avatarShape } from "../bots/avatar";
import {
  AVATAR_LABEL_KEY,
  AVATAR_ROW_KEY,
  avatarRowText,
  avatarVisualState,
  strongerVisual,
  type AvatarVisual,
} from "../bots/avatar-state";
import { storedAvatarColor, type ColorBook } from "../bots/colors";
import { BotAvatar, useAvatarPause } from "./bot-avatar";
import { canFollowPointer, pointerFollow, prefersReducedMotion } from "./avatar-motion";
import { AvatarGallery } from "./avatar-gallery";
import { canonicalProfileName, profileNameProblem } from "../bots/names";
import { roomDraftProblem, type RoomSupport } from "../bots/rooms";
import { GROUP_MAX_LENGTH, botGroup, groupRoster } from "../bots/groups";
import { directiveProse, splitDirectives } from "../chat/directives";
import {
  composeOutgoing,
  canReply,
  replyGesture,
  splitQuoted,
  type QuoteDraft,
} from "../chat/quote";
import { isRunDraft, timelineFromRoom, type TimelineItem } from "../chat/reduce";
import { transcriptTailMode } from "../chat/indicator";
import { filesInMessage, mergeFiles, stripFileMentions } from "../files/refs";
import { isWorkPhase, replayRoom, type TurnMeter } from "../chat/status";
import { botAvatarVisuals, botsForActors } from "../chat/working";
import { EXAMPLE_SERVER_URL } from "../config";
import { translate, type MessageKey } from "../i18n";
import { Composer } from "./composer";
import { useAndroidBack, useOverlay } from "./overlays";
import { listDismiss, phoneApp, useNarrowLayout } from "./phone-nav";
import { coarsePointer } from "./pointer";
import {
  ArrowDownIcon,
  GearIcon,
  LogoutIcon,
  ChevronLeftIcon,
  MenuIcon,
  PanelIcon,
  PlusIcon,
  ReplyIcon,
  SearchIcon,
} from "./icons";
import { FindBar } from "./find-bar";
import { FileCards } from "./files-view";
import { AssistantContent } from "./directives-view";
import { conversationScope, latestAssistantExcerpt } from "./document-panel";
import { DocumentPanel, DocumentSession, LatestReply } from "./document-panel-view";
import { PromptCard } from "./prompt-card";
import type { ShownPrompt } from "../chat/clarify";
import { useStick } from "./useStick";
import { LiveStatus, type StatusFace } from "./live-status";
import { HistorySheet } from "./history-sheet";
import { LibraryPane } from "./library-pane";
import { SidePanel } from "./side-panel";
import { readSidePanelTab, resolveSideTab, storeSidePanel, type SideTab } from "./side-panel-state";
import { TasksPanel } from "./tasks-panel";
import { modalErrorText } from "../bots/edit-dialog";
import { EditBotDialog } from "./edit-bot";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  actionErrorText,
  usePendingAction,
  useSlowFlag,
} from "./pending-action";
import { Menu, type MenuItem } from "./menu";
import { ModelPicker } from "./model-picker";
import { ColorSwatches } from "./swatches";
import { useTheme, type Theme } from "./theme";
import {
  PendingBox,
  QuickSwitcher,
  useAttention,
  useShortcuts,
  type Attention,
} from "./attention-ui";
import { ensureNotifyPermission, readNotifyEnabled, storeNotifyEnabled } from "./notify";
import { useChat, type NewBotInput, type ProfileRow } from "./useChat";
import { parseTrayTarget, type TrayCandidate } from "../tray/recent";
import { useDesktopTray } from "../tray/sync";

function colorFor(profile: ProfileRow, server: string, book: ColorBook): string {
  return avatarColor(profile, storedAvatarColor(book, server, profile.name));
}

function labelFor(profile: ProfileRow): string {
  return profile.display_name || profile.name;
}

function roomSubtitle(
  room: { members: { display_name?: string; profile: string }[] },
  line: { speaker: string; text: string } | undefined,
  you: string,
): string {
  if (!line?.text)
    return room.members.map((member) => member.display_name || member.profile).join(", ");
  const speaker = line.speaker || you;
  return speaker ? `${speaker}: ${line.text}` : line.text;
}

function sameSender(left: TimelineItem | undefined, right: TimelineItem): boolean {
  if (!left || left.kind !== "message" || right.kind !== "message") return false;
  return left.role === right.role && (left.actor || "") === (right.actor || "");
}

function bannerText(t: (key: MessageKey) => string, code: string, detail: string): string {
  if (code === "rpc" && detail) return detail;
  const friendly = t(`error.${code}` as MessageKey);
  if (!detail || detail === friendly) return friendly;
  return `${friendly} (${detail})`;
}

function Wing() {
  return (
    <svg className="wing" viewBox="0 0 180 90" aria-hidden="true">
      <path
        d="M18 62c28-6 48-28 62-48 8 22 22 40 48 52-28 4-58 8-92 6-8-12-14-16-18-10z"
        fill="#2a3cc7"
      />
      <path
        d="M36 58c22-4 40-20 54-38 4 16 16 30 36 40-24 2-50 6-76 4-6-4-10-6-14-6z"
        fill="#6d7cf0"
        opacity="0.85"
      />
    </svg>
  );
}

function useHashGallery(hash: string): boolean {
  const [on, setOn] = useState(() => import.meta.env.DEV && window.location.hash === hash);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const sync = () => setOn(window.location.hash === hash);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [hash]);
  return on;
}

export function App() {
  const chat = useChat();
  useAvatarPause();
  const showIndicators = useHashGallery("#indicators");
  const showAvatars = useHashGallery("#avatars");
  const t = (key: MessageKey) => translate(chat.locale, key);
  const frame = useWindowFrame();
  const narrow = useNarrowLayout();
  const [botDialog, setBotDialog] = useState(false);
  const [panelTab, setPanelTab] = useState<SideTab>(readSidePanelTab);
  const [settings, setSettings] = useState(false);
  const leaveGuard = useRef<() => boolean>(() => true);
  const bindLeave = useRef((ask: () => boolean) => {
    leaveGuard.current = ask;
  }).current;
  const [quote, setQuote] = useState<QuoteDraft | null>(null);
  const jumpBot = useRef<() => void>(() => undefined);
  const jumpRoom = useRef<() => void>(() => undefined);
  const dropAttach = useRef<(files: File[]) => void>(() => undefined);
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    setQuote(null);
  }, [chat.profile, chat.roomId, chat.surface]);
  const [roomDialog, setRoomDialog] = useState(false);
  const activeProfile = chat.profiles.find((profile) => profile.name === chat.profile);
  const disconnected = chat.status !== "open" && chat.status !== "idle";
  const [notifyOn, setNotifyOn] = useState(readNotifyEnabled);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const shownTab = resolveSideTab(chat.surface, panelTab);
  const closePanel = () => {
    if (!leaveGuard.current()) return;
    setSettings(false);
    chat.setTasksOpen(false);
  };
  const openPanel = (tab: SideTab) => {
    setSettings(false);
    setPanelTab(tab);
    chat.setTasksOpen(true);
  };
  const openSettings = () => {
    setSettings(true);
    chat.setTasksOpen(true);
  };
  useEffect(() => {
    if (chat.phase !== "chat") return;
    storeSidePanel(chat.tasksOpen, panelTab);
  }, [chat.phase, chat.tasksOpen, panelTab]);
  useAndroidBack();
  const botsDismiss = listDismiss({
    phone: phoneApp(),
    open: chat.drawerOpen,
    inChat: chat.phase === "chat",
  });
  // Desktop: the list is a drawer, and back closes it. Phone: the list is the
  // root screen, so back from a conversation opens it and back from the list
  // itself leaves the app.
  useOverlay("drawer", botsDismiss === "close", () => chat.setDrawerOpen(false));
  useOverlay("thread", botsDismiss === "open", () => chat.setDrawerOpen(true));
  const botLabel = (name: string) => {
    const row = chat.profiles.find((item) => item.name === name);
    return row ? labelFor(row) : name;
  };
  const attention = useAttention({
    t,
    appName: t("app.name"),
    waiting: chat.waiting,
    previews: chat.botPreviews,
    jobs: chat.board.jobs,
    viewingBot: chat.surface === "bot" ? chat.profile : null,
    labelFor: botLabel,
    notifyEnabled: notifyOn && chat.phase === "chat",
  });
  const openTasksFor = (name: string) => {
    setSettings(false);
    setPanelTab("activity");
    chat.setTasksOpen(true);
    chat.focusTaskProfile(name);
  };
  const trayConversations = useMemo((): TrayCandidate[] => {
    if (chat.phase !== "chat") return [];
    return chat.profiles.map((profile) => {
      const color = colorFor(profile, chat.serverUrl, chat.avatarColors);
      return {
        id: `bot:${profile.name}`,
        title: labelFor(profile),
        color,
        shape: avatarShape(profile, color).path,
      };
    });
  }, [chat.phase, chat.profiles, chat.serverUrl, chat.avatarColors]);
  const trayFocus = chat.phase === "chat" && chat.surface === "bot" ? `bot:${chat.profile}` : null;
  useDesktopTray({
    locale: chat.locale,
    conversations: trayConversations,
    focusedId: trayFocus,
    onOpenConversation: (id) => {
      const target = parseTrayTarget(id);
      if (!target || chat.phase !== "chat") return;
      chat.setSettingsOpen(false);
      if (target.kind === "bot") void chat.selectProfile(target.name);
      else void chat.selectRoom(target.id);
    },
    onOpenSettings: () => {
      if (chat.phase === "chat") chat.setSettingsOpen(true);
    },
  });

  useShortcuts({
    onSwitcher: () => {
      if (chat.phase === "chat") setSwitcherOpen((open) => !open);
    },
    onBotIndex: (index) => {
      const row = chat.profiles[index];
      if (chat.phase === "chat" && row) void chat.selectProfile(row.name);
    },
    onTasks: () => {
      if (chat.phase !== "chat") return;
      if (chat.tasksOpen && shownTab === "activity" && !settings) closePanel();
      else openPanel("activity");
    },
    onFind: () => {
      if (chat.phase === "chat") setFindOpen(true);
    },
    onEscape: () => {
      const action = listDismiss({
        phone: phoneApp(),
        open: chat.drawerOpen,
        inChat: chat.phase === "chat",
      });
      if (action === "close") {
        chat.setDrawerOpen(false);
        return true;
      }
      if (action === "open") {
        chat.setDrawerOpen(true);
        return true;
      }
      if (chat.tasksOpen) {
        closePanel();
        return true;
      }
      return false;
    },
  });

  const chrome = frame === "system" ? null : <WindowChrome mode={frame} t={t} dragStrip />;

  if (showAvatars) return <AvatarGallery />;
  if (showIndicators) return <IndicatorGallery t={t} />;

  if (chat.phase === "boot") {
    return (
      <main className="boot" data-tauri-drag-region>
        {chrome}
        <Wing />
        <p>{t("boot.loading")}</p>
      </main>
    );
  }

  if (chat.phase === "onboarding") {
    return (
      <>
        {chrome}
        <Onboarding
          t={t}
          locale={chat.locale}
          setLocale={chat.setLocale}
          serverUrl={chat.serverUrl}
          setServerUrl={chat.setServerUrl}
          username={chat.username}
          setUsername={chat.setUsername}
          failure={chat.failure?.code ?? ""}
          failureDetail={chat.failure?.detail ?? ""}
          debugEnabled={chat.debugEnabled}
          debugPath={chat.debugPath}
          onDebug={(enabled) => void chat.setDebug(enabled)}
          busy={chat.status === "connecting"}
          showDemo={!chat.tauri}
          onSubmit={(password) =>
            void chat.connectWith({ serverUrl: chat.serverUrl, username: chat.username, password })
          }
          onDemo={() =>
            void chat.connectWith({
              serverUrl: window.location.origin,
              username: "demo",
              password: "demo",
            })
          }
        />
      </>
    );
  }

  const title =
    chat.surface === "room"
      ? chat.activeRoom?.name || t("nav.rooms")
      : activeProfile
        ? labelFor(activeProfile)
        : t("app.name");
  const subtitle =
    chat.surface === "room"
      ? (chat.activeRoom?.members ?? [])
          .map((member) => member.display_name || member.profile)
          .join(", ")
      : chat.viewingStored && chat.storedTitle
        ? chat.storedTitle
        : t("bot.continuous");

  const taskProfileName = chat.taskProfile || chat.profile;
  const taskSession =
    chat.surface === "bot" && taskProfileName === chat.profile
      ? chat.sessionId
      : (chat.botPreviews[taskProfileName]?.sessionId ??
        (taskProfileName === chat.profile ? chat.sessionId : null));
  const taskMembers = chat.surface === "room" ? (chat.activeRoom?.members ?? []) : [];
  const transcriptItems = chat.surface === "room" ? timelineFromRoom(chat.roomEvents) : chat.items;
  const latestReply = latestAssistantExcerpt(transcriptItems);
  const roomWorking =
    chat.surface === "room"
      ? botsForActors(
          replayRoom(chat.roomEvents).slots,
          chat.profiles.map((row) => ({ name: row.name, label: labelFor(row) })),
        )
      : [];
  const documentScopeKey = conversationScope({
    surface: chat.surface,
    profile: chat.profile,
    roomId: chat.roomId,
    sessionId: chat.sessionId,
  });
  const gatewayOnline = chat.status === "open";
  const listCovers = chat.drawerOpen && (narrow || phoneApp());
  const visuals: Record<string, AvatarVisual> = botAvatarVisuals(chat.working, {
    waiting: attention.waiting.map((item) => item.bot),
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

  return (
    <div
      className={chat.tasksOpen ? "shell with-panel" : "shell"}
      data-gateway={gatewayOnline ? "online" : "offline"}
    >
      {gatewayOnline ? null : (
        <p className="gateway-warning" role="status">
          {t("avatar.gatewayOffline")}
        </p>
      )}
      {frame === "system" ? null : <WindowChrome mode={frame} t={t} />}
      {chat.drawerOpen ? (
        <button
          className="scrim"
          aria-label={t("nav.close")}
          onClick={() => chat.setDrawerOpen(false)}
        />
      ) : null}
      <Sidebar
        t={t}
        profiles={chat.profiles}
        profile={chat.profile}
        rooms={chat.rooms}
        roomsEnabled={chat.roomsEnabled}
        roomId={chat.roomId}
        surface={chat.surface}
        open={chat.drawerOpen}
        username={chat.username}
        serverUrl={chat.serverUrl}
        botPreviews={chat.botPreviews}
        visuals={visuals}
        connected={gatewayOnline}
        locale={chat.locale}
        busy={Object.fromEntries(
          chat.profiles.map((row) => [row.name, (visuals[row.name] ?? "idle") === "working"]),
        )}
        roomPreviews={chat.roomPreviews}
        attention={attention}
        waitingByBot={Object.fromEntries(
          chat.profiles.map((row) => [
            row.name,
            attention.waiting.filter((item) => item.bot === row.name).length,
          ]),
        )}
        onOpenTasks={openTasksFor}
        onBotGroup={(name, group) => chat.moveBotToGroup(name, group)}
        onOpenHistory={(name) => {
          void chat.selectProfile(name).then(() => openPanel("activity"));
        }}
        onOpenFiles={(name) => {
          if (chat.surface === "bot" && chat.profile === name) {
            chat.setDrawerOpen(false);
            openPanel("library");
            return;
          }
          void chat.selectProfile(name).then(() => openPanel("library"));
        }}
        onDisbandRoom={(id) => chat.disbandRoom(id)}
        onProfile={(name) => {
          setSettings(false);
          void chat.selectProfile(name);
        }}
        onRoom={(id) => void chat.selectRoom(id)}
        avatarColors={chat.avatarColors}
        onEditBot={(profile) => {
          void chat.selectProfile(profile.name).then(() => openSettings());
        }}
        onNewBot={() => setBotDialog(true)}
        onNewRoom={() => setRoomDialog(true)}
        onSettings={() => chat.setSettingsOpen(true)}
        onLogout={() => chat.logout()}
      />
      <DocumentSession scope={documentScopeKey}>
        {(documentOpen) => (
          <>
            <section
              className={["chat", dropping ? "dropping" : "", documentOpen ? "document-open" : ""]
                .filter(Boolean)
                .join(" ")}
              onDragOver={(event) => {
                if ([...event.dataTransfer.types].includes("Files")) {
                  event.preventDefault();
                  setDropping(true);
                }
              }}
              onDragLeave={() => setDropping(false)}
              onDrop={(event) => {
                if (![...event.dataTransfer.types].includes("Files")) return;
                event.preventDefault();
                setDropping(false);
                dropAttach.current([...event.dataTransfer.files]);
              }}
            >
              {dropping ? <p className="drop-overlay">{t("attach.drop")}</p> : null}
              <div className="chat-column" inert={documentOpen || listCovers ? true : undefined}>
                <header className="topbar" data-tauri-drag-region>
                  <button
                    className="ghost menu-button"
                    data-testid="menu"
                    aria-label={t("nav.menu")}
                    title={t("nav.menu")}
                    onClick={() => chat.setDrawerOpen(true)}
                  >
                    <MenuIcon />
                  </button>
                  <div className="titles" data-tauri-drag-region>
                    <strong data-tauri-drag-region>{title}</strong>
                    <span data-tauri-drag-region>{subtitle}</span>
                  </div>
                  <div className="topbar-tools">
                    <button
                      type="button"
                      className={findOpen ? "ghost find-open selected" : "ghost find-open"}
                      data-testid="find-open"
                      aria-label={t("find.open")}
                      title={`${t("find.open")} (Ctrl+F)`}
                      onClick={() => setFindOpen((open) => !open)}
                    >
                      <SearchIcon />
                    </button>
                    {chat.surface === "bot" ? (
                      <ModelPicker
                        t={t}
                        label={chat.modelId || t("model.open")}
                        reasoning={chat.reasoning}
                        fast={chat.fastMode}
                        models={chat.models}
                        onOpen={() => void chat.loadModels()}
                        onApply={(patch) => void chat.applyModel(patch)}
                      />
                    ) : null}
                    <span
                      className={`status status-${chat.status}`}
                      data-testid="connection"
                      title={t(`status.${chat.status}` as MessageKey)}
                    >
                      <i className="status-dot" aria-hidden="true" />
                      <span className="status-label">
                        {t(`status.${chat.status}` as MessageKey)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={
                        chat.tasksOpen ? "ghost panel-toggle selected" : "ghost panel-toggle"
                      }
                      data-testid="panel-toggle"
                      aria-label={chat.tasksOpen ? t("panel.close") : t("panel.open")}
                      aria-pressed={chat.tasksOpen}
                      title={chat.tasksOpen ? t("panel.close") : t("panel.open")}
                      onClick={() => (chat.tasksOpen ? closePanel() : openPanel(panelTab))}
                    >
                      <PanelIcon />
                    </button>
                  </div>
                </header>
                {findOpen ? (
                  <FindBar
                    t={t}
                    revision={`${chat.items.length}:${chat.roomEvents.length}:${chat.profile}:${chat.roomId}`}
                    onClose={() => setFindOpen(false)}
                  />
                ) : null}
                {disconnected && chat.failure ? (
                  <p className="banner" data-testid="banner">
                    {bannerText(t, chat.failure.code, chat.failure.detail)}
                  </p>
                ) : null}
                {chat.actionError ? <p className="notice">{chat.actionError}</p> : null}
                {chat.chatLookupFailed ? (
                  <p className="banner" data-testid="history-retry">
                    {t("history.lookupFailed")}
                    <button type="button" onClick={() => void chat.retryChat()}>
                      {t("history.retry")}
                    </button>
                  </p>
                ) : null}
                {chat.viewingStored ? (
                  <p className="notice" data-testid="history-back-bar">
                    <span>{chat.storedTitle}</span>
                    <button
                      type="button"
                      className="quiet"
                      data-testid="history-back"
                      onClick={() => void chat.backToBotChat()}
                    >
                      {t("history.back")}
                    </button>
                  </p>
                ) : null}
                {chat.surface === "room" ? (
                  <RoomTranscript
                    t={t}
                    events={chat.roomEvents}
                    pending={chat.historyPending}
                    serverUrl={chat.serverUrl}
                    cards={chat.cards}
                    prompts={chat.prompts}
                    faces={chat.profiles.map((profile) => ({
                      profile,
                      color: colorFor(profile, chat.serverUrl, chat.avatarColors),
                      label: labelFor(profile),
                    }))}
                    face={
                      activeProfile
                        ? {
                            profile: activeProfile,
                            color: colorFor(activeProfile, chat.serverUrl, chat.avatarColors),
                            label: labelFor(activeProfile),
                          }
                        : undefined
                    }
                    onAnswer={chat.answer}
                    onLock={chat.lockClarify}
                    onAck={chat.ackPrompt}
                    onReply={setQuote}
                    visuals={visuals}
                    connected={gatewayOnline}
                    locale={chat.locale}
                    bindJump={(jump) => {
                      jumpRoom.current = jump;
                    }}
                  />
                ) : (
                  <Transcript
                    t={t}
                    items={chat.items}
                    pending={chat.historyPending}
                    prompts={chat.prompts}
                    slots={chat.live.slots}
                    work={chat.live.work}
                    meters={chat.live.meters}
                    faces={chat.profiles.map((profile) => ({
                      profile,
                      color: colorFor(profile, chat.serverUrl, chat.avatarColors),
                      label: labelFor(profile),
                    }))}
                    face={
                      activeProfile
                        ? {
                            profile: activeProfile,
                            color: colorFor(activeProfile, chat.serverUrl, chat.avatarColors),
                            label: labelFor(activeProfile),
                          }
                        : undefined
                    }
                    onRetry={
                      chat.live.slots.some((slot) => slot.retry)
                        ? () => void chat.retryLive()
                        : undefined
                    }
                    unified={{
                      visual: visuals[chat.profile] ?? "idle",
                      connected: gatewayOnline,
                      description:
                        activeProfile?.description || activeProfile?.model || chat.profile,
                      locale: chat.locale,
                    }}
                    serverUrl={chat.serverUrl}
                    profile={chat.profile}
                    profileLabel={activeProfile ? labelFor(activeProfile) : chat.profile}
                    onAnswer={chat.answer}
                    onLock={chat.lockClarify}
                    onAck={chat.ackPrompt}
                    onReply={setQuote}
                    bindJump={(jump) => {
                      jumpBot.current = jump;
                    }}
                  />
                )}
              </div>
              <div className="document-dock">
                {documentOpen ? <LatestReply text={latestReply} /> : null}
                <Composer
                  t={t}
                  streaming={chat.surface === "bot" && chat.streaming}
                  disabled={
                    chat.surface === "room"
                      ? !chat.roomId || chat.status === "connecting"
                      : !chat.sessionId || chat.status === "connecting"
                  }
                  placeholder={
                    chat.surface === "room" ? t("room.placeholder") : t("chat.placeholder")
                  }
                  quote={quote}
                  onCancelQuote={() => setQuote(null)}
                  serverUrl={chat.serverUrl}
                  profile={
                    chat.surface === "room" ? chat.taskProfile || chat.profile : chat.profile
                  }
                  room={chat.surface === "room"}
                  sessionId={chat.sessionId}
                  onComplete={(word) => chat.completePath(word)}
                  bindDrop={(add) => {
                    dropAttach.current = add;
                  }}
                  queue={chat.queue}
                  onEditQueue={chat.editQueue}
                  onRemoveQueue={chat.removeQueue}
                  onSlash={(query) => chat.completeSlash(query)}
                  onSend={async (text, drafts, mode) => {
                    const body = mode && mode !== "send" ? text : composeOutgoing(text, quote);
                    const sent = await chat.send(body, drafts, mode);
                    if (sent) {
                      setQuote(null);
                      (chat.surface === "room" ? jumpRoom : jumpBot).current();
                    }
                    return sent;
                  }}
                  onStop={() => void chat.interrupt()}
                />
              </div>
              <DocumentPanel t={t} />
            </section>
          </>
        )}
      </DocumentSession>
      {chat.tasksOpen ? (
        <button
          type="button"
          className="scrim side-scrim"
          aria-label={t("panel.close")}
          onClick={closePanel}
        />
      ) : null}
      <SidePanel
        t={t}
        open={chat.tasksOpen}
        settings={settings}
        settingsLabel={t(chat.surface === "room" ? "panel.roomSettings" : "panel.settings")}
        identity={
          <>
            {activeProfile && chat.surface === "bot" ? (
              <BotAvatar
                profile={activeProfile}
                color={colorFor(activeProfile, chat.serverUrl, chat.avatarColors)}
                label={labelFor(activeProfile)}
                size={32}
                visual={visuals[activeProfile.name] ?? "idle"}
              />
            ) : null}
            <strong>{chat.surface === "room" ? (chat.activeRoom?.name ?? "") : title}</strong>
          </>
        }
        onSettings={() => {
          if (!settings) {
            openSettings();
            return;
          }
          if (!leaveGuard.current()) return;
          setSettings(false);
        }}
        onClose={closePanel}
      >
        {settings ? (
          <div className="side-body side-settings">
            {chat.surface === "room" && chat.roomId ? (
              <RoomActions
                t={t}
                support={chat.roomsSupport}
                name={chat.activeRoom?.name ?? ""}
                onBack={() => setSettings(false)}
                onRename={(name) => chat.renameRoom(chat.roomId!, name)}
                onDisband={() => chat.disbandRoom(chat.roomId!)}
                onAct={(method, params) => chat.roomAct(method, params)}
              />
            ) : activeProfile ? (
              <EditBotDialog
                key={activeProfile.name}
                embedded
                bindLeave={bindLeave}
                onReveal={() => setSettings(true)}
                t={t}
                profile={activeProfile}
                taken={
                  new Set(
                    chat.profiles
                      .map((row) => row.name)
                      .filter((name) => name !== activeProfile.name),
                  )
                }
                color={colorFor(activeProfile, chat.serverUrl, chat.avatarColors)}
                onClose={() => setSettings(false)}
                onSave={async (input) => {
                  const next = await chat.updateBot(activeProfile.name, input);
                  return next;
                }}
                onLoadSettings={() => chat.loadBotSettings(activeProfile.name)}
                onToggleSkill={(name, enabled) => chat.setSkill(activeProfile.name, name, enabled)}
                onToggleToolset={(name, enabled) =>
                  chat.setToolset(activeProfile.name, name, enabled)
                }
                onToggleMcp={(name, enabled) => chat.setMcp(activeProfile.name, name, enabled)}
                onTestMcp={(name) => chat.testMcp(activeProfile.name, name)}
                onSaveSoul={(content) => chat.saveSoul(activeProfile.name, content)}
                onSaveModel={(assignment) => chat.saveProfileModel(activeProfile.name, assignment)}
                onDuplicate={(name) => chat.duplicateBot(activeProfile.name, name)}
                onDelete={() => chat.deleteBot(activeProfile.name)}
                onLoadModels={() => chat.loadProfileModels(activeProfile.name)}
              />
            ) : null}
          </div>
        ) : (
          <>
            <div className="segmented" role="tablist">
              {(["activity", "library"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={shownTab === id}
                  data-testid={`panel-tab-${id}`}
                  onClick={() => setPanelTab(id)}
                >
                  {t(id === "activity" ? "panel.activity" : "panel.library")}
                </button>
              ))}
            </div>
            <div className="side-body">
              {shownTab === "activity" ? (
                <>
                  <TasksPanel
                    t={t}
                    locale={chat.locale}
                    open={chat.tasksOpen}
                    serverUrl={chat.serverUrl}
                    profile={taskProfileName}
                    profileLabel={
                      chat.profiles.find((row) => row.name === taskProfileName)?.display_name ||
                      taskProfileName
                    }
                    sessionId={taskSession}
                    profileSessions={chat.ownedSessions}
                    members={taskMembers}
                    board={chat.board}
                    onProfile={chat.focusTaskProfile}
                    onClose={closePanel}
                    onStopSubagent={(id) => chat.stopSubagent(id)}
                    onStopProcess={(id) => chat.stopProcess(id)}
                    onToggleJob={(job) => void chat.toggleJob(job)}
                    onSaveJob={(draft) => chat.saveJob(draft)}
                    onDeleteJob={(id) => chat.deleteJob(id)}
                    onRunJob={(id) => chat.runJob(id)}
                    onJobRuns={(id) => chat.jobRuns(id)}
                    onTargets={() => chat.deliveryTargets()}
                    onLoadJob={(draft) => chat.loadJob(draft)}
                  />
                  {chat.surface === "bot" ? (
                    <HistorySheet
                      card
                      t={t}
                      onClose={closePanel}
                      activeId={chat.sessionId}
                      onLoad={(query) => chat.loadHistory(query)}
                      onOpen={(row) => {
                        void chat.openStoredSession(row);
                      }}
                      onCreate={(title) => chat.startConversation(title)}
                      onPin={(row) =>
                        chat.changeSession(row.id, { operation: "pin", pinned: !row.pinned })
                      }
                      onArchive={(row) =>
                        chat.changeSession(row.id, {
                          operation: "archive",
                          archived: !row.archived,
                        })
                      }
                      onRename={(row, title) =>
                        chat.changeSession(row.id, { operation: "rename", title })
                      }
                      onDelete={(row) => chat.changeSession(row.id, { operation: "delete" })}
                      onExport={(row) => chat.exportSession(row.id)}
                    />
                  ) : null}
                </>
              ) : (
                <LibraryPane
                  t={t}
                  items={chat.surface === "room" ? timelineFromRoom(chat.roomEvents) : chat.items}
                  serverUrl={chat.serverUrl}
                  profile={chat.profile}
                />
              )}
            </div>
          </>
        )}
      </SidePanel>
      {botDialog ? (
        <NewBotDialog
          t={t}
          taken={new Set(chat.profiles.map((row) => row.name))}
          onClose={() => setBotDialog(false)}
          onCreate={async (input) => {
            await chat.createBot(input);
            setBotDialog(false);
          }}
        />
      ) : null}
      {roomDialog ? (
        <NewRoomDialog
          t={t}
          profiles={chat.profiles}
          onClose={() => setRoomDialog(false)}
          onCreate={async (name, members) => {
            await chat.createRoom(name, members);
            setRoomDialog(false);
          }}
        />
      ) : null}
      {switcherOpen ? (
        <QuickSwitcher
          t={t}
          targets={[
            ...chat.profiles.map((row, index) => ({
              id: row.name,
              kind: "bot" as const,
              label: labelFor(row),
              hint: index < 9 ? `Ctrl+${index + 1}` : row.name,
            })),
            ...(chat.roomsEnabled ? chat.rooms : []).map((room) => ({
              id: room.room_id,
              kind: "room" as const,
              label: room.name,
              hint: t("switcher.room"),
            })),
          ]}
          onClose={() => setSwitcherOpen(false)}
          onPick={(target) => {
            setSwitcherOpen(false);
            if (target.kind === "bot") void chat.selectProfile(target.id);
            else void chat.selectRoom(target.id);
          }}
        />
      ) : null}
      {chat.settingsOpen ? (
        <Settings
          t={t}
          locale={chat.locale}
          setLocale={chat.setLocale}
          serverUrl={chat.serverUrl}
          username={chat.username}
          debugEnabled={chat.debugEnabled}
          debugPath={chat.debugPath}
          onDebug={(enabled) => void chat.setDebug(enabled)}
          notifyEnabled={notifyOn}
          onNotify={(enabled) => {
            setNotifyOn(enabled);
            storeNotifyEnabled(enabled);
            if (enabled) void ensureNotifyPermission().catch(() => undefined);
          }}
          onClose={() => chat.setSettingsOpen(false)}
          onSave={async (credentials) => {
            const failure = await chat.connectWith(credentials);
            if (failure) throw new Error(bannerText(t, failure.code, failure.detail));
            chat.setSettingsOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function Onboarding(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: "pt-BR" | "en") => void;
  serverUrl: string;
  setServerUrl: (value: string) => void;
  username: string;
  setUsername: (value: string) => void;
  failure: string;
  failureDetail: string;
  debugEnabled: boolean;
  debugPath: string;
  onDebug: (enabled: boolean) => void;
  busy: boolean;
  showDemo: boolean;
  onSubmit: (password: string) => void;
  onDemo: () => void;
}) {
  const [password, setPassword] = useState("");
  const slow = useSlowFlag(props.busy);
  return (
    <main className="onboarding">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy) return;
          props.onSubmit(password);
        }}
      >
        <Wing />
        <h1>{props.t("onboarding.title")}</h1>
        <p className="lead">{props.t("onboarding.lead")}</p>
        {props.showDemo ? <p className="note">{props.t("onboarding.browserNote")}</p> : null}
        <LockedFields locked={props.busy}>
          <label>
            {props.t("onboarding.server")}
            <input
              value={props.serverUrl}
              placeholder={EXAMPLE_SERVER_URL}
              onChange={(event) => props.setServerUrl(event.target.value)}
              autoComplete="url"
              spellCheck={false}
              required
              data-testid="onboarding-server"
            />
          </label>
          <label>
            {props.t("onboarding.username")}
            <input
              value={props.username}
              onChange={(event) => props.setUsername(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label>
            {props.t("onboarding.password")}
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <details className="advanced" open={props.debugEnabled || undefined}>
            <summary>{props.t("onboarding.advanced")}</summary>
            <label>
              {props.t("onboarding.language")}
              <select
                value={props.locale}
                onChange={(event) => props.setLocale(event.target.value as "pt-BR" | "en")}
              >
                <option value="en">{props.t("settings.langEn")}</option>
                <option value="pt-BR">{props.t("settings.langPt")}</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={props.debugEnabled}
                onChange={(event) => props.onDebug(event.target.checked)}
              />
              {props.t("debug.enable")}
            </label>
            {props.debugEnabled ? (
              <p className="note">
                {props.t("debug.hint")} {props.debugPath}
              </p>
            ) : null}
          </details>
        </LockedFields>
        {props.failure ? (
          <p className="banner">{bannerText(props.t, props.failure, props.failureDetail)}</p>
        ) : null}
        <PendingNote show={slow} text={props.t("pending.slowSignIn")} />
        <PendingButton
          pending={props.busy}
          label={props.t("onboarding.submit")}
          pendingLabel={props.t("pending.signingIn")}
        />
        {props.showDemo ? (
          <button
            className="quiet"
            type="button"
            data-testid="demo-login"
            disabled={props.busy}
            onClick={props.onDemo}
          >
            {props.t("onboarding.demo")}
          </button>
        ) : null}
      </form>
    </main>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

function botStateText(
  props: {
    t: (key: MessageKey) => string;
    visuals: Record<string, AvatarVisual>;
    connected: boolean;
    locale: string;
  },
  profile: ProfileRow,
): string {
  const visual = props.visuals[profile.name] ?? "idle";
  const description = profile.description || profile.model || profile.name;
  const live = visual === "idle" ? description : props.t(AVATAR_ROW_KEY[visual]);
  const label = props.t(AVATAR_LABEL_KEY[visual]).toLocaleLowerCase(props.locale);
  return avatarRowText({
    connected: props.connected,
    visual,
    description,
    live,
    lastState: props.t("avatar.lastState").replace("{state}", label),
  });
}

function followRow(
  event: PointerEvent<HTMLButtonElement>,
  props: { connected: boolean; visuals: Record<string, AvatarVisual> },
  name: string,
): void {
  const row = event.currentTarget;
  const visual = props.visuals[name] ?? "idle";
  if (!props.connected || prefersReducedMotion() || !canFollowPointer(visual)) {
    delete row.dataset.pointer;
    return;
  }
  const icon = row.querySelector(".bot-avatar");
  if (!(icon instanceof HTMLElement)) return;
  const pose = pointerFollow(
    { clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType },
    icon.getBoundingClientRect(),
  );
  if (!pose) {
    delete row.dataset.pointer;
    return;
  }
  row.style.setProperty("--hover-yaw", pose.yaw);
  row.style.setProperty("--hover-pitch", pose.pitch);
  row.style.setProperty("--eye-x", pose.eyeX);
  row.style.setProperty("--eye-y", pose.eyeY);
  row.dataset.pointer = "active";
}

function Sidebar(props: {
  t: (key: MessageKey) => string;
  profiles: ProfileRow[];
  profile: string;
  rooms: { room_id: string; name: string; members: { display_name?: string; profile: string }[] }[];
  roomsEnabled: boolean;
  roomId: string | null;
  surface: "bot" | "room";
  open: boolean;
  username: string;
  serverUrl: string;
  botPreviews: Record<string, { text: string; unread: boolean }>;
  visuals: Record<string, AvatarVisual>;
  connected: boolean;
  locale: string;
  busy: Record<string, boolean>;
  roomPreviews: Record<string, { speaker: string; text: string; unread: boolean }>;
  avatarColors: ColorBook;
  onProfile: (name: string) => void;
  onRoom: (id: string) => void;
  onEditBot: (profile: ProfileRow) => void;
  onNewBot: () => void;
  onNewRoom: () => void;
  onSettings: () => void;
  onLogout: () => Promise<void> | void;
  attention: Attention;
  waitingByBot: Record<string, number>;
  onOpenTasks: (name: string) => void;
  onBotGroup: (name: string, group: string | null) => Promise<void>;
  onOpenHistory: (name: string) => void;
  onOpenFiles: (name: string) => void;
  onDisbandRoom: (id: string) => Promise<void>;
}) {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [disbandId, setDisbandId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [groupFor, setGroupFor] = useState<ProfileRow | null>(null);
  const grouped = groupRoster(props.profiles, botGroup);
  const knownGroups = grouped.sections.map((section) => section.name);
  const nameOf = (bot: string) => {
    const row = props.profiles.find((item) => item.name === bot);
    return row ? labelFor(row) : bot;
  };
  const initial = (props.username || props.t("app.name")).slice(0, 1).toUpperCase();
  return (
    <aside className={props.open ? "sidebar open" : "sidebar"} data-testid="sidebar">
      <div className="brand" data-tauri-drag-region>
        <Wing />
        <div data-tauri-drag-region>
          <strong data-tauri-drag-region>{props.t("app.name")}</strong>
          <span data-tauri-drag-region>{props.t("app.tagline")}</span>
        </div>
      </div>
      <div className="nav-scroll">
        <PendingBox
          t={props.t}
          attention={props.attention}
          labelFor={nameOf}
          onOpenBot={props.onProfile}
          onOpenTasks={() => props.onOpenTasks(props.profile)}
        />
        <div className="section-head">
          <h2>{props.t("nav.bots")}</h2>
          <button
            className="ghost"
            type="button"
            data-testid="new-bot"
            aria-label={props.t("nav.newBot")}
            title={props.t("nav.newBot")}
            onClick={props.onNewBot}
          >
            <PlusIcon />
          </button>
        </div>
        {(() => {
          const botLine = (profile: ProfileRow) => (
            <li key={profile.name}>
              <div className={menuFor === profile.name ? "bot-line menu-open" : "bot-line"}>
                <button
                  type="button"
                  data-testid={`bot-${profile.name}`}
                  data-state={props.visuals[profile.name] ?? "idle"}
                  className={
                    props.surface === "bot" && profile.name === props.profile
                      ? "bot-main selected"
                      : "bot-main"
                  }
                  onClick={() => props.onProfile(profile.name)}
                  onPointerEnter={(event) => followRow(event, props, profile.name)}
                  onPointerMove={(event) => followRow(event, props, profile.name)}
                  onPointerLeave={(event) => {
                    delete event.currentTarget.dataset.pointer;
                  }}
                  onPointerCancel={(event) => {
                    delete event.currentTarget.dataset.pointer;
                  }}
                >
                  <BotAvatar
                    profile={profile}
                    color={colorFor(profile, props.serverUrl, props.avatarColors)}
                    label={labelFor(profile)}
                    visual={props.visuals[profile.name] ?? "idle"}
                    interactive={
                      props.connected && canFollowPointer(props.visuals[profile.name] ?? "idle")
                    }
                    testId={`avatar-${profile.name}`}
                  />
                  <span>
                    <strong>{labelFor(profile)}</strong>
                    <small>{botStateText(props, profile)}</small>
                  </span>
                  {props.busy[profile.name] ? (
                    <i
                      className="busy-dot"
                      data-testid={`busy-${profile.name}`}
                      title={props.t("tasks.busy")}
                      aria-label={props.t("tasks.busy")}
                    />
                  ) : null}
                  {props.waitingByBot[profile.name] ? (
                    <i
                      className="needs-you"
                      data-testid={`needs-${profile.name}`}
                      title={props.t("attention.needsYou")}
                    >
                      {props.waitingByBot[profile.name]}
                    </i>
                  ) : null}
                  {props.botPreviews[profile.name]?.unread ? (
                    <i
                      className="unread-dot"
                      data-testid={`unread-${profile.name}`}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
                <Menu
                  label={props.t("bot.more")}
                  testId={`edit-bot-${profile.name}`}
                  triggerClassName="bot-more"
                  popClassName="bot-menu"
                  onOpenChange={(open) =>
                    setMenuFor((current) =>
                      open ? profile.name : current === profile.name ? null : current,
                    )
                  }
                  items={[
                    {
                      label: props.t("history.open"),
                      testId: `bot-history-${profile.name}`,
                      onSelect: () => props.onOpenHistory(profile.name),
                    },
                    {
                      label: props.t("files.menu"),
                      testId: `bot-files-${profile.name}`,
                      onSelect: () => props.onOpenFiles(profile.name),
                    },
                    {
                      label: props.t("tasks.open"),
                      testId: `bot-tasks-${profile.name}`,
                      onSelect: () => props.onOpenTasks(profile.name),
                    },
                    {
                      label: props.t("bot.group"),
                      testId: `bot-group-${profile.name}`,
                      onSelect: () => setGroupFor(profile),
                    },
                    {
                      label: props.t("bot.edit"),
                      testId: `edit-bot-action-${profile.name}`,
                      onSelect: () => props.onEditBot(profile),
                    },
                  ]}
                />
              </div>
            </li>
          );
          if (grouped.sections.length === 0) {
            return <ul className="bots">{grouped.ungrouped.map(botLine)}</ul>;
          }
          return (
            <>
              {grouped.ungrouped.length > 0 ? (
                <ul className="bots">{grouped.ungrouped.map(botLine)}</ul>
              ) : null}
              {grouped.sections.map((section) => (
                <Fragment key={section.name}>
                  <div className="section-head" data-testid={`group-${section.name}`}>
                    <h2>{section.name}</h2>
                  </div>
                  <ul className="bots">{section.bots.map(botLine)}</ul>
                </Fragment>
              ))}
            </>
          );
        })()}
        {props.roomsEnabled ? (
          <>
            <div className="section-head">
              <h2>{props.t("nav.rooms")}</h2>
              <button
                className="ghost"
                type="button"
                data-testid="new-room"
                aria-label={props.t("nav.newRoom")}
                title={props.t("nav.newRoom")}
                onClick={props.onNewRoom}
              >
                <PlusIcon />
              </button>
            </div>
            <ul className="bots">
              {props.rooms.map((room) => (
                <li key={room.room_id} className="bot-line">
                  <button
                    type="button"
                    data-testid={`room-${room.room_id}`}
                    className={
                      props.surface === "room" && room.room_id === props.roomId ? "selected" : ""
                    }
                    onClick={() => props.onRoom(room.room_id)}
                  >
                    <i className="room-mark">#</i>
                    <span>
                      <strong>{room.name}</strong>
                      <small>
                        {roomSubtitle(
                          room,
                          props.roomPreviews[room.room_id],
                          props.t("preview.you"),
                        )}
                      </small>
                    </span>
                    {props.roomPreviews[room.room_id]?.unread ? (
                      <i className="unread-dot" aria-hidden="true" />
                    ) : null}
                  </button>
                  <Menu
                    label={props.t("room.more")}
                    testId={`room-more-${room.room_id}`}
                    triggerClassName="bot-more"
                    popClassName="bot-menu"
                    items={[
                      {
                        label: props.t("room.open"),
                        onSelect: () => props.onRoom(room.room_id),
                      },
                      {
                        label: props.t("room.disband"),
                        testId: `room-disband-${room.room_id}`,
                        danger: true,
                        onSelect: () => setDisbandId(room.room_id),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <footer className="account">
        <div className="account-id">
          <i aria-hidden="true">{initial}</i>
          <span>
            <strong>{props.username || props.t("app.name")}</strong>
            <small>{hostOf(props.serverUrl)}</small>
          </span>
        </div>
        <div className="account-actions">
          <button
            className="ghost"
            type="button"
            aria-label={props.t("nav.settings")}
            title={props.t("nav.settings")}
            onClick={props.onSettings}
          >
            <GearIcon />
          </button>
          <button
            className="ghost"
            type="button"
            data-testid="logout"
            aria-label={props.t("nav.logout")}
            title={props.t("nav.logout")}
            onClick={() => setConfirmLogout(true)}
          >
            <LogoutIcon />
          </button>
        </div>
      </footer>
      {confirmLogout ? (
        <ConfirmDialog
          title={props.t("nav.logoutConfirm")}
          body={props.t("nav.logoutBody")}
          confirmLabel={props.t("nav.logout")}
          cancelLabel={props.t("nav.cancel")}
          danger
          testId="confirm-logout"
          pendingLabel={props.t("pending.signingOut")}
          slowText={props.t("pending.slowSignOut")}
          errorFallback={props.t("error.http")}
          onCancel={() => setConfirmLogout(false)}
          onConfirm={async () => {
            await props.onLogout();
            setConfirmLogout(false);
          }}
        />
      ) : null}
      {disbandId ? (
        <ConfirmDialog
          title={props.t("room.disbandConfirm")}
          body={props.t("room.disbandBody")}
          confirmLabel={props.t("room.disband")}
          cancelLabel={props.t("nav.cancel")}
          danger
          testId="confirm-disband-sidebar"
          pendingLabel={props.t("pending.disbanding")}
          slowText={props.t("pending.slowDisbandRoom")}
          errorFallback={props.t("error.http")}
          onCancel={() => setDisbandId(null)}
          onConfirm={async () => {
            await props.onDisbandRoom(disbandId);
            setDisbandId(null);
          }}
        />
      ) : null}
      {groupFor ? (
        <BotGroupDialog
          t={props.t}
          bot={groupFor}
          known={knownGroups}
          onClose={() => setGroupFor(null)}
          onSave={(group) => props.onBotGroup(groupFor.name, group)}
        />
      ) : null}
    </aside>
  );
}

/**
 * Move a bot to a roster section, or out of one.
 *
 * The value is a single string in the same `ui_meta` block the avatar color uses,
 * so a group set here is the group the desktop plugin shows, and the other way
 * round. Quick picks list the sections that already exist so a typo does not
 * create a near-duplicate heading.
 */
function groupErrorText(error: unknown, t: (key: MessageKey) => string, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "group_unsupported") return t("bot.groupUnsupported");
  if (message === "group_failed") return t("bot.groupFailed");
  return actionErrorText(error, fallback);
}

function BotGroupDialog(props: {
  t: (key: MessageKey) => string;
  bot: ProfileRow;
  known: string[];
  onClose: () => void;
  onSave: (group: string | null) => Promise<void>;
}) {
  const current = botGroup(props.bot);
  const [name, setName] = useState(current ?? "");
  const [intent, setIntent] = useState<"save" | "clear">("save");
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  const save = (group: string | null) => {
    if (action.pending) return;
    setIntent(group === null ? "clear" : "save");
    void action.run(
      async () => {
        await props.onSave(group);
        props.onClose();
      },
      props.t("error.http"),
      { describe: (error, fallback) => groupErrorText(error, props.t, fallback) },
    );
  };
  return (
    <Modal
      label={props.t("bot.groupTitle")}
      testId="bot-group-dialog"
      closeOnBackdrop={false}
      locked={action.pending}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(name.trim() ? name : null);
        }}
      >
        <ModalHead
          title={props.t("bot.groupTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("bot.groupName")}
            <input
              value={name}
              autoFocus
              maxLength={GROUP_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {props.known.length > 0 ? (
            <div className="choices">
              {props.known.map((group) => (
                <button key={group} className="quiet" type="button" onClick={() => setName(group)}>
                  {group}
                </button>
              ))}
            </div>
          ) : null}
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowSaveGroup")} />
        <div className="choices">
          {current ? (
            <PendingButton
              className="quiet"
              type="button"
              pending={action.pending && intent === "clear"}
              disabled={action.pending && intent !== "clear"}
              label={props.t("bot.groupRemove")}
              pendingLabel={props.t("pending.saving")}
              onClick={() => save(null)}
            />
          ) : null}
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending && intent === "save"}
            disabled={action.pending && intent !== "save"}
            label={props.t("bot.save")}
            pendingLabel={props.t("pending.saving")}
          />
        </div>
      </form>
    </Modal>
  );
}

function RoomActions(props: {
  t: (key: MessageKey) => string;
  support: RoomSupport;
  name: string;
  onBack: () => void;
  onRename: (name: string) => Promise<void>;
  onDisband: () => Promise<void>;
  onAct: (method: string, params?: Record<string, unknown>) => Promise<string>;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [confirmDisband, setConfirmDisband] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [notes, setNotes] = useState("");
  const renameAction = usePendingAction();
  const contextAction = usePendingAction();

  const startRename = () => {
    setName(props.name);
    setRenaming(true);
  };

  if (renaming) {
    return (
      <form
        className="room-panel inline-rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (renameAction.pending) return;
          void renameAction
            .run(
              async () => {
                await props.onRename(name);
                setRenaming(false);
              },
              props.t("error.http"),
              { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
            )
            .then((ok) => {
              if (ok) renameAction.finish();
            });
        }}
      >
        <input
          value={name}
          autoFocus
          disabled={renameAction.pending}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)}
          aria-label={props.t("room.name")}
          required
        />
        <PendingButton
          pending={renameAction.pending}
          label={props.t("room.rename")}
          pendingLabel={props.t("pending.saving")}
        />
        <button
          className="quiet"
          type="button"
          disabled={renameAction.pending}
          onClick={() => setRenaming(false)}
        >
          {props.t("nav.cancel")}
        </button>
        <FormError text={renameAction.error} />
        <PendingNote show={renameAction.slow} text={props.t("pending.slowRenameRoom")} />
      </form>
    );
  }
  // Only the actions this gateway advertises. A method the server does not serve
  // must not be on screen: the tap would die in a notice the user cannot act on.
  const roomMenuItems = (): MenuItem[] => {
    const items: MenuItem[] = [];
    if (props.support.stop) {
      items.push({
        label: props.t("room.stop"),
        testId: "room-stop",
        onSelect: () => props.onAct("groups.stop"),
      });
    }
    if (props.support.retry) {
      items.push({
        label: props.t("room.retry"),
        testId: "room-retry",
        onSelect: () => props.onAct("groups.retry"),
      });
    }
    if (props.support.continue) {
      items.push({
        label: props.t("room.continue"),
        testId: "room-continue",
        onSelect: () => props.onAct("groups.continue"),
      });
    }
    if (props.support.discard) {
      items.push({
        label: props.t("room.discard"),
        testId: "room-discard",
        onSelect: () => props.onAct("groups.discard"),
      });
    }
    if (props.support.context) {
      items.push({
        label: props.t("room.context"),
        testId: "room-context",
        onSelect: () => setContextOpen(true),
      });
    }
    if (props.support.download) {
      items.push({
        label: props.t("room.download"),
        testId: "room-download",
        onSelect: () => props.onAct("groups.attachment.download", { attachment_id: "latest" }),
      });
    }
    items.push({ label: props.t("room.rename"), testId: "room-rename", onSelect: startRename });
    items.push({
      label: props.t("room.disband"),
      testId: "disband",
      danger: true,
      onSelect: () => setConfirmDisband(true),
    });
    return items;
  };

  return (
    <div className="room-panel" data-testid="room-menu">
      <button
        type="button"
        className="ghost panel-back"
        data-testid="panel-back"
        aria-label={props.t("panel.back")}
        title={props.t("panel.back")}
        onClick={props.onBack}
      >
        <ChevronLeftIcon />
      </button>
      <p className="room-panel-name">{props.name}</p>
      <div className="room-panel-actions">
        {roomMenuItems().map((item) => (
          <button
            key={item.testId ?? item.label}
            type="button"
            className={item.danger ? "quiet danger-text" : "quiet"}
            data-testid={item.testId}
            onClick={item.onSelect}
          >
            {item.label}
          </button>
        ))}
      </div>
      {contextOpen ? (
        <Modal
          label={props.t("room.context")}
          closeOnBackdrop={false}
          locked={contextAction.pending}
          onClose={() => {
            if (!contextAction.pending) setContextOpen(false);
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (contextAction.pending) return;
              void contextAction
                .run(
                  async () => {
                    const message = await props.onAct("groups.context", { purpose, notes });
                    if (message) throw new Error(message);
                    setContextOpen(false);
                  },
                  props.t("error.http"),
                  { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
                )
                .then((ok) => {
                  if (ok) contextAction.finish();
                });
            }}
          >
            <ModalHead
              title={props.t("room.context")}
              closeLabel={props.t("nav.close")}
              closeDisabled={contextAction.pending}
              onClose={() => {
                if (!contextAction.pending) setContextOpen(false);
              }}
            />
            <LockedFields locked={contextAction.pending}>
              <p className="note">{props.t("room.contextNote")}</p>
              <label>
                {props.t("room.purpose")}
                <input value={purpose} onChange={(event) => setPurpose(event.target.value)} />
              </label>
              <label>
                {props.t("room.notes")}
                <textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={3}
                />
              </label>
            </LockedFields>
            <FormError text={contextAction.error} />
            <PendingNote show={contextAction.slow} text={props.t("pending.slowSaveContext")} />
            <div className="choices">
              <button
                className="quiet"
                type="button"
                disabled={contextAction.pending}
                onClick={() => setContextOpen(false)}
              >
                {props.t("nav.cancel")}
              </button>
              <PendingButton
                pending={contextAction.pending}
                label={props.t("room.contextSave")}
                pendingLabel={props.t("pending.saving")}
              />
            </div>
          </form>
        </Modal>
      ) : null}
      {confirmDisband ? (
        <ConfirmDialog
          title={props.t("room.disbandConfirm")}
          body={props.t("room.disbandBody")}
          confirmLabel={props.t("room.disband")}
          cancelLabel={props.t("nav.cancel")}
          pendingLabel={props.t("pending.disbanding")}
          slowText={props.t("pending.slowDisbandRoom")}
          errorFallback={props.t("error.http")}
          danger
          testId="confirm-disband"
          onCancel={() => setConfirmDisband(false)}
          onConfirm={async () => {
            await props.onDisband();
            setConfirmDisband(false);
          }}
        />
      ) : null}
    </div>
  );
}

function ConfirmDialog(props: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  pendingLabel: string;
  slowText: string;
  errorFallback: string;
  danger?: boolean;
  testId: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onCancel();
  };
  return (
    <Modal label={props.title} locked={action.pending} onClose={close}>
      <form
        className="confirm"
        data-testid={props.testId}
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          void action.run(
            async () => {
              await props.onConfirm();
            },
            props.errorFallback,
            {
              describe: (error, fallback) => modalErrorText(error, () => fallback) || fallback,
            },
          );
        }}
      >
        <h2>{props.title}</h2>
        <p className="note">{props.body}</p>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.slowText} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.cancelLabel}
          </button>
          <PendingButton
            className={props.danger ? "danger" : "primary"}
            pending={action.pending}
            label={props.confirmLabel}
            pendingLabel={props.pendingLabel}
          />
        </div>
      </form>
    </Modal>
  );
}

function HistorySkeleton() {
  return (
    <div className="skeleton" data-testid="history-skeleton" aria-hidden="true">
      <i />
      <i className="right" />
      <i className="wide" />
      <i />
    </div>
  );
}

function RoomTranscript(props: {
  t: (key: MessageKey) => string;
  events: ReturnType<typeof useChat>["roomEvents"];
  pending: boolean;
  prompts: ShownPrompt[];
  serverUrl: string;
  cards: ReturnType<typeof useChat>["cards"];
  faces?: StatusFace[];
  face?: StatusFace;
  onAnswer: (id: string | number, result: unknown) => void;
  onLock?: (id: string | number, qid: string, answer: string | null) => void;
  onAck?: (id: string | number) => void;
  onReply: (quote: QuoteDraft) => void;
  visuals?: Record<string, AvatarVisual>;
  connected?: boolean;
  locale?: string;
  bindJump: (jump: () => void) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const items = useMemo(
    () =>
      timelineFromRoom(props.events).map((item) => {
        const extra = item.threadId ? (props.cards[item.threadId] ?? []) : [];
        if (extra.length === 0) return item;
        return { ...item, files: mergeFiles(extra, item.files ?? []) };
      }),
    [props.cards, props.events],
  );
  const replayed = useMemo(() => replayRoom(props.events, now), [props.events, now]);
  const slots = replayed.slots;
  const contentKey = `${items.length}:${items.at(-1)?.text.length ?? 0}:${props.pending}`;
  const stick = useStick(contentKey);
  useEffect(() => {
    props.bindJump(() => stick.jump("auto"));
  });
  useEffect(() => {
    if (slots.length === 0 || props.connected === false) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [props.connected, slots.length]);
  if (props.pending && items.length === 0) {
    return (
      <div className="transcript-wrap">
        <div className="transcript" data-testid="room-log">
          <HistorySkeleton />
        </div>
      </div>
    );
  }
  if (items.length === 0 && slots.length === 0) {
    return (
      <div className="transcript empty" data-testid="room-log">
        <p>{props.t("room.empty")}</p>
      </div>
    );
  }
  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        data-testid="room-log"
        ref={stick.ref}
        onScroll={stick.onScroll}
        onWheel={stick.onUserScroll}
        onTouchMove={stick.onUserScroll}
        onPointerDown={stick.onUserScroll}
        onKeyDown={stick.onUserScroll}
      >
        {items.map((item, index) => (
          <MessageBubble
            key={item.id}
            t={props.t}
            item={item}
            tight={sameSender(items[index - 1], item)}
            serverUrl={props.serverUrl}
            profile={item.handle || ""}
            you={props.t("preview.you")}
            onReply={props.onReply}
            onReveal={(excerpt) => {
              stick.release();
              revealExcerpt(items, excerpt);
            }}
          />
        ))}
        {slots.length > 0 || replayed.work.subagentIds.length > 0 || replayed.work.processes > 0 ? (
          <div className="transcript-tail" data-mode="status" data-testid="transcript-tail">
            <LiveStatus
              t={props.t}
              slots={slots}
              work={replayed.work}
              meters={replayed.meters}
              faces={props.faces}
              face={props.face}
              visuals={props.visuals}
              connected={props.connected}
              locale={props.locale}
            />
          </div>
        ) : null}
        {props.prompts.map((prompt) => (
          <PromptCard
            key={String(prompt.request.id)}
            t={props.t}
            prompt={prompt}
            onAnswer={props.onAnswer}
            onLock={props.onLock}
            onAck={props.onAck}
          />
        ))}
      </div>
      {stick.showNew ? (
        <button type="button" className="jump-bottom" onClick={() => stick.jump("smooth")}>
          {props.t("chat.newMessages")}
        </button>
      ) : null}
    </div>
  );
}

function revealExcerpt(items: TimelineItem[], excerpt: string) {
  const needle = excerpt.slice(0, 40);
  const match = items.find((item) => item.kind === "message" && item.text.includes(needle));
  if (match) revealMessage(match.id);
}

function revealMessage(id: string) {
  const node = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
  if (!(node instanceof HTMLElement)) return;
  node.scrollIntoView({ behavior: "smooth", block: "center" });
  node.classList.add("flash");
  window.setTimeout(() => node.classList.remove("flash"), 1200);
}

function MessageBubble(props: {
  t: (key: MessageKey) => string;
  item: TimelineItem;
  tight?: boolean;
  serverUrl: string;
  profile: string;
  you: string;
  onReply: (quote: QuoteDraft) => void;
  onReveal: (excerpt: string) => void;
}) {
  const tight = props.tight ? " tight" : "";
  const quoted = props.item.role === "user" ? splitQuoted(props.item.text) : null;
  const body = quoted?.body ?? props.item.text;
  const prose = props.item.role === "assistant" ? directiveProse(splitDirectives(body)) : body;
  const files = mergeFiles(props.item.files ?? [], filesInMessage(prose));
  const shown = stripFileMentions(prose);
  const author =
    props.item.role === "user" ? props.you : props.item.actor || props.profile || props.you;
  const replyTo = () =>
    props.onReply({
      author,
      excerpt: shown || prose,
      targetId: props.item.id,
      mention: props.item.handle || undefined,
    });
  const replyOk = canReply({
    role: props.item.role,
    text: shown || prose,
    streaming: props.item.streaming,
  });
  const gesture = useRef<{ x: number; y: number; at: number } | null>(null);
  const quoteBlock = quoted ? (
    <button type="button" className="quote-chip" onClick={() => props.onReveal(quoted.excerpt)}>
      <strong>{quoted.author}</strong>
      <span>{quoted.excerpt}</span>
    </button>
  ) : null;
  if (props.item.notice) {
    return (
      <details className={`transcript-notice${tight}`} data-message-id={props.item.id}>
        <summary>{props.t("chat.notice")}</summary>
        <p className="notice-body">{props.item.text}</p>
      </details>
    );
  }
  if (props.item.role === "user") {
    return (
      <div className={`msg-wrap bubble user${tight}`} data-message-id={props.item.id}>
        {quoteBlock}
        {shown}
        <FileCards t={props.t} files={files} serverUrl={props.serverUrl} profile={props.profile} />
      </div>
    );
  }
  const who = props.item.actor;
  return (
    <div className={`assistant-wrap${tight}`} data-message-id={props.item.id}>
      {who && !props.tight ? (
        <div className="bubble-who">
          <i aria-hidden="true">{who.slice(0, 1).toUpperCase()}</i>
          <span>{who}</span>
        </div>
      ) : null}
      <div className="assistant-row">
        <article
          className={props.item.streaming ? "bubble assistant streaming" : "bubble assistant"}
          onPointerDown={(event) => {
            if (!replyOk || event.button !== 0) return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest(".table-scroll, pre, .inline-preview")) return;
            gesture.current = { x: event.clientX, y: event.clientY, at: Date.now() };
          }}
          onPointerUp={(event) => {
            const origin = gesture.current;
            gesture.current = null;
            if (!origin || !replyOk) return;
            if (
              replyGesture(
                origin,
                { x: event.clientX, y: event.clientY },
                Date.now() - origin.at,
              ) === "reply"
            )
              replyTo();
          }}
          onPointerCancel={() => {
            gesture.current = null;
          }}
          onContextMenu={(event) => {
            if (replyOk && coarsePointer()) event.preventDefault();
          }}
        >
          <AssistantContent
            t={props.t}
            text={body}
            serverUrl={props.serverUrl}
            profile={props.item.handle || props.profile}
          />
        </article>
        {replyOk ? (
          <span className="msg-actions">
            <button
              type="button"
              data-testid="reply"
              aria-label={props.t("reply.action")}
              title={props.t("reply.action")}
              onClick={replyTo}
            >
              <ReplyIcon />
            </button>
          </span>
        ) : null}
      </div>
      <FileCards
        t={props.t}
        files={files}
        serverUrl={props.serverUrl}
        profile={props.item.handle || props.profile}
      />
    </div>
  );
}

function NewBotDialog(props: {
  t: (key: MessageKey) => string;
  taken: Set<string>;
  onClose: () => void;
  onCreate: (input: NewBotInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [soul, setSoul] = useState("");
  const [color, setColor] = useState("");
  const action = usePendingAction();
  const typed = Boolean(name || description || soul);
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      label={props.t("bot.createTitle")}
      closeOnBackdrop={!typed && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="new-bot-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          const problem = profileNameProblem(name);
          const canonical = canonicalProfileName(name);
          if (problem === "empty") {
            action.setError(props.t("bot.nameEmpty"));
            return;
          }
          if (problem === "invalid") {
            action.setError(props.t("bot.nameInvalid"));
            return;
          }
          if (problem === "reserved") {
            action.setError(props.t("bot.nameReserved"));
            return;
          }
          if (props.taken.has(canonical)) {
            action.setError(props.t("bot.nameTaken"));
            return;
          }
          void action.run(
            () => props.onCreate({ name: canonical, description, soul, color }),
            props.t("error.http"),
            { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
          );
        }}
      >
        <ModalHead
          title={props.t("bot.createTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("bot.name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoCapitalize="none"
              required
              data-testid="new-bot-name"
            />
          </label>
          <p className="note">{props.t("bot.nameHint")}</p>
          <label>
            {props.t("bot.description")}
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              data-testid="new-bot-description"
            />
          </label>
          <label>
            {props.t("bot.soul")}
            <textarea
              value={soul}
              onChange={(event) => setSoul(event.target.value)}
              rows={4}
              data-testid="new-bot-soul"
            />
          </label>
          <div className="field">
            <span>{props.t("bot.color")}</span>
            <ColorSwatches
              value={color}
              label={props.t("bot.color")}
              autoLabel={props.t("bot.colorAuto")}
              onChange={setColor}
            />
          </div>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowCreateBot")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={props.t("bot.create")}
            pendingLabel={props.t("pending.creating")}
            testId="create-bot-submit"
          />
        </div>
      </form>
    </Modal>
  );
}

function NewRoomDialog(props: {
  t: (key: MessageKey) => string;
  profiles: ProfileRow[];
  onClose: () => void;
  onCreate: (name: string, members: string[]) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      label={props.t("room.createTitle")}
      closeOnBackdrop={!name && picked.length === 0 && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="new-room-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          const problem = roomDraftProblem(name, picked.length);
          if (problem === "name") {
            action.setError(props.t("bot.nameEmpty"));
            return;
          }
          if (problem === "count") {
            action.setError(props.t("room.count"));
            return;
          }
          void action.run(() => props.onCreate(name, picked), props.t("error.http"), {
            describe: (error, fallback) => modalErrorText(error, props.t) || fallback,
          });
        }}
      >
        <ModalHead
          title={props.t("room.createTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("room.name")}
            <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <fieldset>
            <legend>{props.t("room.members")}</legend>
            {props.profiles.map((profile) => (
              <label key={profile.name} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(profile.name)}
                  onChange={(event) =>
                    setPicked((current) =>
                      event.target.checked
                        ? [...current, profile.name]
                        : current.filter((item) => item !== profile.name),
                    )
                  }
                />
                {labelFor(profile)}
              </label>
            ))}
          </fieldset>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowCreateRoom")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={props.t("room.create")}
            pendingLabel={props.t("pending.creating")}
            testId="create-room-submit"
          />
        </div>
      </form>
    </Modal>
  );
}

function Transcript(props: {
  t: (key: MessageKey) => string;
  items: ReturnType<typeof useChat>["items"];
  pending: boolean;
  prompts: ShownPrompt[];
  onLock?: (id: string | number, qid: string, answer: string | null) => void;
  onAck?: (id: string | number) => void;
  slots: ReturnType<typeof useChat>["live"]["slots"];
  work: ReturnType<typeof useChat>["live"]["work"];
  meters?: ReturnType<typeof useChat>["live"]["meters"];
  faces?: StatusFace[];
  face?: StatusFace;
  onRetry?: () => void;
  unified?: {
    visual: AvatarVisual;
    connected: boolean;
    description: string;
    locale: string;
  };
  serverUrl: string;
  profile: string;
  profileLabel: string;
  onAnswer: (id: string | number, result: unknown) => void;
  onReply: (quote: QuoteDraft) => void;
  bindJump: (jump: () => void) => void;
}) {
  const contentKey = `${props.items.length}:${props.items.at(-1)?.text.length ?? 0}:${props.prompts.length}:${props.pending}`;
  const stick = useStick(contentKey);
  useEffect(() => {
    props.bindJump(() => stick.jump("auto"));
  });
  const messages = props.items.filter((item) => item.kind === "message");
  const statusOn =
    (props.unified != null && props.unified.visual !== "idle") ||
    props.slots.length > 0 ||
    props.work.subagentIds.length > 0 ||
    props.work.processes > 0;
  const trailing = props.items.at(-1);
  const draftHoldsRow = trailing != null && isRunDraft(trailing);

  if (props.pending && messages.length === 0) {
    return (
      <div className="transcript-wrap">
        <div className="transcript" data-testid="message-list">
          <HistorySkeleton />
        </div>
      </div>
    );
  }

  if (props.items.length === 0 && props.prompts.length === 0 && !statusOn) {
    return (
      <div className="transcript empty" data-testid="message-list">
        <Wing />
        <h2>{props.t("chat.emptyTitle")}</h2>
        <p>{props.t("chat.emptyBody")}</p>
      </div>
    );
  }

  const statusNode = (
    <LiveStatus
      t={props.t}
      slots={props.slots}
      work={props.work}
      meters={props.meters}
      faces={props.faces}
      face={props.face}
      onRetry={props.onRetry}
      unified={props.unified}
    />
  );

  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        data-testid="message-list"
        ref={stick.ref}
        onScroll={stick.onScroll}
        onWheel={stick.onUserScroll}
        onTouchMove={stick.onUserScroll}
        onPointerDown={stick.onUserScroll}
        onKeyDown={stick.onUserScroll}
      >
        {props.items.map((item, index) => {
          const previous = [...props.items.slice(0, index)]
            .reverse()
            .find((row) => row.kind === "message" && (row.role !== "assistant" || row.text));
          const holdsRow = item.kind === "message" && isRunDraft(item) && item.id === trailing?.id;
          if (holdsRow && item.kind === "message") {
            const tight = sameSender(previous, item);
            const mode = transcriptTailMode(item.text, statusOn);
            return (
              <div
                key={item.id}
                className={tight ? "transcript-tail tight" : "transcript-tail"}
                data-mode={mode}
                data-testid="transcript-tail"
              >
                {mode === "answer" || mode === "both" ? (
                  <MessageBubble
                    t={props.t}
                    item={item}
                    tight={tight}
                    serverUrl={props.serverUrl}
                    profile={props.profileLabel || props.profile}
                    you={props.t("preview.you")}
                    onReply={props.onReply}
                    onReveal={(excerpt) => {
                      stick.release();
                      revealExcerpt(messages, excerpt);
                    }}
                  />
                ) : null}
                {mode === "status" || mode === "both" ? statusNode : null}
              </div>
            );
          }
          if (item.kind === "message") {
            if (item.role === "assistant" && !item.text) return null;
            return (
              <MessageBubble
                key={item.id}
                t={props.t}
                item={item}
                tight={sameSender(previous, item)}
                serverUrl={props.serverUrl}
                profile={props.profileLabel || props.profile}
                you={props.t("preview.you")}
                onReply={props.onReply}
                onReveal={(excerpt) => {
                  stick.release();
                  revealExcerpt(messages, excerpt);
                }}
              />
            );
          }
          return (
            <p key={item.id} className={item.kind === "error" ? "line error" : "line"}>
              {item.text}
            </p>
          );
        })}
        {statusOn && !draftHoldsRow ? (
          <div className="transcript-tail" data-mode="status" data-testid="transcript-tail">
            {statusNode}
          </div>
        ) : null}
        {props.prompts.map((prompt) => (
          <PromptCard
            key={String(prompt.request.id)}
            t={props.t}
            prompt={prompt}
            onAnswer={props.onAnswer}
            onLock={props.onLock}
            onAck={props.onAck}
          />
        ))}
      </div>
      {stick.showNew ? (
        <button
          type="button"
          className="jump-bottom"
          data-testid="new-messages"
          onClick={() => stick.jump("smooth")}
        >
          <ArrowDownIcon /> {props.t("chat.newMessages")}
        </button>
      ) : null}
    </div>
  );
}

function Settings(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: "pt-BR" | "en") => void;
  serverUrl: string;
  username: string;
  debugEnabled: boolean;
  debugPath: string;
  onDebug: (enabled: boolean) => void;
  notifyEnabled: boolean;
  onNotify: (enabled: boolean) => void;
  onClose: () => void;
  onSave: (credentials: { serverUrl: string; username: string; password: string }) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(props.serverUrl);
  const [user, setUser] = useState(props.username);
  const [theme, setTheme] = useTheme();
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      labelledBy="settings-title"
      testId="settings"
      closeOnBackdrop={!password && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!password || action.pending) return;
          void action.run(
            () => props.onSave({ serverUrl: server.trim(), username: user.trim(), password }),
            props.t("error.http"),
          );
        }}
      >
        <ModalHead
          id="settings-title"
          title={props.t("settings.title")}
          closeLabel={props.t("nav.close")}
          closeTestId="settings-close"
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <h3 className="form-section">{props.t("settings.preferences")}</h3>
          <label>
            {props.t("onboarding.language")}
            <select
              value={props.locale}
              onChange={(event) => props.setLocale(event.target.value as "pt-BR" | "en")}
            >
              <option value="en">{props.t("settings.langEn")}</option>
              <option value="pt-BR">{props.t("settings.langPt")}</option>
            </select>
          </label>
          <label>
            {props.t("settings.theme")}
            <select
              value={theme}
              data-testid="settings-theme"
              onChange={(event) => setTheme(event.target.value as Theme)}
            >
              <option value="system">{props.t("settings.themeSystem")}</option>
              <option value="light">{props.t("settings.themeLight")}</option>
              <option value="dark">{props.t("settings.themeDark")}</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={props.notifyEnabled}
              data-testid="settings-notify"
              onChange={(event) => props.onNotify(event.target.checked)}
            />
            {props.t("settings.notify")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={props.debugEnabled}
              onChange={(event) => props.onDebug(event.target.checked)}
            />
            {props.t("debug.enable")}
          </label>
          {props.debugEnabled ? (
            <p className="note">
              {props.t("debug.hint")} {props.debugPath}
            </p>
          ) : null}
          <p className="note">{props.t("settings.preferencesNote")}</p>
          <h3 className="form-section">{props.t("settings.account")}</h3>
          <label>
            {props.t("onboarding.server")}
            <input
              value={server}
              placeholder={EXAMPLE_SERVER_URL}
              data-testid="settings-server"
              onChange={(event) => setServer(event.target.value)}
              autoComplete="url"
              spellCheck={false}
              required
            />
          </label>
          <label>
            {props.t("onboarding.username")}
            <input
              value={user}
              data-testid="settings-username"
              onChange={(event) => setUser(event.target.value)}
              required
            />
          </label>
          <label>
            {props.t("onboarding.password")}
            <input
              value={password}
              data-testid="settings-password"
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
            />
          </label>
          <p className="note">{props.t("settings.accountNote")}</p>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowSaveSettings")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            disabled={!password}
            label={props.t("settings.save")}
            pendingLabel={props.t("pending.saving")}
            testId="settings-save"
          />
        </div>
      </form>
    </Modal>
  );
}

const SHAPE_SAMPLES = [
  { id: "flor", color: "#d64545", name: "hermes", label: "Hermes" },
  { id: "escudo", color: "#7a4db3", name: "pesquisa", label: "Pesquisa" },
  { id: "losango", color: "#2a3cc7", name: "atlas", label: "Atlas" },
  { id: "circulo", color: "#d9922b", name: "hermes", label: "Hermes" },
  { id: "estrela", color: "#d64545", name: "atlas", label: "Atlas" },
] as const;

function shapeFace(sample: (typeof SHAPE_SAMPLES)[number]): StatusFace {
  return {
    profile: {
      name: sample.name,
      ui_meta: { "hermes-bots": { shape: sample.id, custom: true, color: sample.color } },
    },
    color: sample.color,
    label: sample.label,
  };
}

const GALLERY_FACE: StatusFace = shapeFace(SHAPE_SAMPLES[0]);

function IndicatorGallery(props: { t: (key: MessageKey) => string }) {
  const [now] = useState(() => Date.now());
  const samples: {
    id: string;
    label: string;
    slots: ReturnType<typeof useChat>["live"]["slots"];
    work?: ReturnType<typeof useChat>["live"]["work"];
    meters?: Record<string, TurnMeter>;
    retry?: boolean;
  }[] = [
    {
      id: "thinking",
      label: "thinking",
      slots: [{ actor: "", phase: "thinking", at: now }],
      meters: { "": { startedAt: now, steps: 0, tools: [] } },
    },
    {
      id: "reading",
      label: "reading",
      slots: [{ actor: "", phase: "reading", at: now, target: "manifest.py" }],
      meters: { "": { startedAt: now, steps: 1, tools: ["read"] } },
    },
    {
      id: "writing",
      label: "writing",
      slots: [{ actor: "", phase: "writing", at: now, target: "jogo_adivinha.py" }],
      meters: { "": { startedAt: now, steps: 1, tools: ["write"] } },
    },
    {
      id: "running",
      label: "running",
      slots: [{ actor: "", phase: "running", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["run"] } },
    },
    {
      id: "searching",
      label: "searching",
      slots: [{ actor: "", phase: "searching", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["search"] } },
    },
    {
      id: "browsing",
      label: "browsing",
      slots: [{ actor: "", phase: "browsing", at: now }],
      meters: { "": { startedAt: now, steps: 1, tools: ["page"] } },
    },
    {
      id: "delegating",
      label: "delegating",
      slots: [],
      work: { subagentIds: ["a", "b"], processes: 0 },
    },
    {
      id: "long",
      label: "long",
      slots: [{ actor: "", phase: "working", at: now }],
      meters: { "": { startedAt: now - 9_000, steps: 2, tools: ["a", "b"] } },
    },
    {
      id: "elapsed",
      label: "elapsed",
      slots: [{ actor: "", phase: "working", at: now - 25_000 }],
      meters: { "": { startedAt: now - 25_000, steps: 2, tools: ["a", "b"] } },
    },
    {
      id: "waiting",
      label: "waiting",
      slots: [{ actor: "", phase: "waiting", at: now }],
    },
    {
      id: "answer",
      label: "answer",
      slots: [{ actor: "", phase: "answer", at: now }],
    },
    {
      id: "error",
      label: "error",
      slots: [{ actor: "", phase: "error", at: now, retry: true }],
      retry: true,
    },
    {
      id: "stopped",
      label: "stopped",
      slots: [{ actor: "", phase: "stopped", at: now }],
    },
  ];
  return (
    <main className="indicator-gallery" data-testid="indicator-gallery">
      <h1>{props.t("live.long")}</h1>
      <ul className="indicator-shapes" data-testid="working-avatars">
        {SHAPE_SAMPLES.map((sample) => (
          <li key={sample.id}>
            <BotAvatar
              working
              size={56}
              profile={shapeFace(sample).profile}
              color={sample.color}
              label={sample.label}
              testId={`working-shape-${sample.id}`}
            />
            <span>{sample.id}</span>
          </li>
        ))}
      </ul>
      {samples.map((sample) => (
        <section key={sample.id} data-testid={`indicator-${sample.id}`}>
          <small>{sample.label}</small>
          <LiveStatus
            t={props.t}
            slots={sample.slots}
            work={sample.work}
            meters={sample.meters}
            face={GALLERY_FACE}
            onRetry={sample.retry ? () => undefined : undefined}
          />
        </section>
      ))}
    </main>
  );
}

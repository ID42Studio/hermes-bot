import { WindowChrome, useWindowFrame } from "./window-frame";
import { actionsWebappUrl, skillsWebappUrl } from "../tasks/links";
import { useEffect, useMemo, useRef, useState } from "react";
import { avatarShape, shapeSignalOffset } from "../bots/avatar";
import { avatarVisualState, strongerVisual, type AvatarVisual } from "../bots/avatar-state";
import { BotAvatar, useAvatarPause } from "./bot-avatar";
import { AvatarGallery } from "./avatar-gallery";
import { composeOutgoing, type QuoteDraft } from "../chat/quote";
import { timelineFromRoom } from "../chat/reduce";
import { isWorkPhase, replayRoom } from "../chat/status";
import { botAvatarVisuals, botsForActors } from "../chat/working";
import { translate, type MessageKey } from "../i18n";
import { Composer } from "./composer";
import { useAndroidBack, useOverlay } from "./overlays";
import { listDismiss, phoneApp, useNarrowLayout } from "./phone-nav";
import { ChevronLeftIcon, MenuIcon, PanelIcon, SearchIcon } from "./icons";
import { FindBar } from "./find-bar";
import { conversationScope, latestAssistantExcerpt } from "./document-panel";
import { DocumentPanel, DocumentSession, LatestReply } from "./document-panel-view";
import { SpeechProvider } from "./speech-context";
import { lastAssistantMessage } from "./useVoiceConversation";
import { HistorySheet } from "./history-sheet";
import { LibraryPane } from "./library-pane";
import { SidePanel } from "./side-panel";
import {
  readSidePanelTab,
  resolveSideTab,
  sideTabs,
  storeSidePanel,
  type SideTab,
} from "./side-panel-state";
import { MemoryPane } from "./memory-pane";
import { memoryApi } from "../bots/memory";
import { TasksPanel } from "./tasks-panel";
import { EditBotDialog } from "./edit-bot";
import { ModelPicker } from "./model-picker";
import { allGateways } from "./gateways-ui";
import { announceArrival, gatewayColor } from "../gateways";
import { useSwitchScreen } from "./switch-screen";
import { switchTargets } from "../connections";
import { QuickSwitcher, useAttention, useShortcuts } from "./attention-ui";
import { ensureNotifyPermission, readNotifyEnabled, storeNotifyEnabled } from "./notify";
import { useChat } from "./useChat";
import { parseTrayTarget, type TrayCandidate } from "../tray/recent";
import { useDesktopTray } from "../tray/sync";
import { colorFor, labelFor, bannerText, hostOf, Wing } from "./app-shared";
import { Onboarding } from "./onboarding";
import { Sidebar } from "./sidebar";
import { RoomActions } from "./room-actions";
import { RoomTranscript, Transcript } from "./transcript";
import { ConfirmDialog, NewBotDialog, NewRoomDialog } from "./dialogs";
import { Settings } from "./settings";
import type { SettingsSection } from "./settings-sections";
import { UpdateConfirmDialog } from "./update-card";
import { useUpdater } from "./useUpdater";
import { IndicatorGallery } from "./indicator-gallery";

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

const TAB_LABEL: Record<SideTab, MessageKey> = {
  activity: "panel.activity",
  library: "panel.library",
  memory: "memory.tab",
};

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
  /**
   * The section Settings opens on: the list, or About from the account menu
   * and the tray, or the shortcuts on Ctrl+/. The count remounts it when it is
   * asked for again while open.
   */
  const [settingsStart, setSettingsStart] = useState<{ section: SettingsSection; n: number }>({
    section: "home",
    n: 0,
  });
  const openAppSettings = (section: SettingsSection = "home") => {
    setSettingsStart((start) => ({ section, n: start.n + 1 }));
    chat.setSettingsOpen(true);
  };
  /** A reply, a subagent or a question that closing the app would cut off. */
  const workInFlight = () =>
    chat.streaming ||
    chat.workingBots.length > 0 ||
    chat.live.work.subagentIds.length > 0 ||
    chat.live.work.processes > 0 ||
    chat.waiting.length > 0 ||
    chat.prompts.some((prompt) => prompt.status === "open");
  const updater = useUpdater(undefined, { isBusy: workInFlight });
  /** Bumped to open Edit bot on its Access tab; 0 opens it on Profile. */
  const [accessNonce, setAccessNonce] = useState(0);
  /** A switch that waits for the user to confirm, because a bot is busy. */
  const [switchTarget, setSwitchTarget] = useState<{
    kind: "gateway" | "connection";
    id: string;
  } | null>(null);
  const multiGateway = Boolean(chat.hostGateways && chat.hostGateways.others.length > 0);
  /** Name the destination on the switch screen, then leave for it. */
  const runSwitch = (target: { kind: "gateway" | "connection"; id: string }) => {
    announceSwitch(target);
    return target.kind === "gateway"
      ? chat.switchGateway(target.id)
      : chat.switchConnection(target.id);
  };
  const announceSwitch = (target: { kind: "gateway" | "connection"; id: string }) => {
    if (target.kind === "connection") {
      const item = chat.connectionBook.connections.find((row) => row.id === target.id);
      if (item) announceArrival({ kind: "connection", name: item.name, color: item.color });
      return;
    }
    const list = chat.hostGateways;
    const gateway = list ? allGateways(list).find((row) => row.id === target.id) : undefined;
    if (gateway && list) {
      announceArrival({
        kind: "gateway",
        name: gateway.label,
        color: gatewayColor(gateway.id, list.others),
      });
    }
  };
  const askSwitch = (target: { kind: "gateway" | "connection"; id: string }) => {
    chat.setSettingsOpen(false);
    if (workInFlight()) setSwitchTarget(target);
    else void runSwitch(target);
  };
  const requestSwitch = (id: string) => askSwitch({ kind: "gateway", id });
  const requestConnection = (id: string) => askSwitch({ kind: "connection", id });
  const activeConnectionId = chat.connectionBook.active;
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
  const botMemory = useMemo(
    () => memoryApi(chat.serverUrl, chat.profile),
    [chat.serverUrl, chat.profile],
  );
  const memoryKey = `${chat.serverUrl}|${chat.profile}`;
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
    setAccessNonce(0);
    setSettings(true);
    chat.setTasksOpen(true);
  };
  const openAccess = () => {
    setAccessNonce((nonce) => nonce + 1);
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
  const roomWorking =
    chat.surface === "room"
      ? botsForActors(
          replayRoom(chat.roomEvents).slots,
          chat.profiles.map((row) => ({ name: row.name, label: labelFor(row) })),
        )
      : [];
  const gatewayOnline = chat.status === "open";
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

  useShortcuts({
    onSwitcher: () => {
      if (chat.phase === "chat") setSwitcherOpen((open) => !open);
    },
    onBotIndex: (index) => {
      const row = chat.profiles[index];
      if (chat.phase === "chat" && row) void chat.selectProfile(row.name);
    },
    onGatewayIndex: (index) => {
      if (chat.phase !== "chat") return;
      const gateways = chat.hostGateways && multiGateway ? allGateways(chat.hostGateways) : [];
      const target = switchTargets(chat.connectionBook.connections, gateways)[index];
      if (!target) return;
      if (target.kind === "connection" && target.item.id !== activeConnectionId)
        requestConnection(target.item.id);
      if (target.kind === "gateway" && target.item.id !== chat.gatewayRoute)
        requestSwitch(target.item.id);
    },
    onTasks: () => {
      if (chat.phase !== "chat") return;
      if (chat.tasksOpen && shownTab === "activity" && !settings) closePanel();
      else openPanel("activity");
    },
    onFind: () => {
      if (chat.phase === "chat") setFindOpen(true);
    },
    onNewChat: () => {
      if (chat.phase !== "chat" || chat.surface !== "bot" || chat.status !== "open") return;
      void chat
        .startConversation(t("history.new"))
        .catch((error: unknown) => chat.noteAction("session.create", error));
    },
    onShortcuts: () => {
      if (chat.phase === "chat") openAppSettings("shortcuts");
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

  // The model chip shows the model's name as soon as a bot conversation opens,
  // not only after the menu was opened once.
  const loadModels = chat.loadModels;
  const modelsWanted = chat.status === "open" && chat.surface === "bot" && !!chat.profile;
  useEffect(() => {
    if (modelsWanted) void loadModels({ quiet: true });
  }, [modelsWanted, loadModels, chat.profile, chat.sessionId]);

  const chrome = frame === "system" ? null : <WindowChrome mode={frame} t={t} dragStrip />;
  const switchScreen = useSwitchScreen(t, chat.phase === "boot");

  if (showAvatars) return <AvatarGallery />;
  if (showIndicators) return <IndicatorGallery t={t} />;

  if (switchScreen) {
    return (
      <>
        {chrome}
        {switchScreen}
      </>
    );
  }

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
          backToHost={
            chat.gatewayRoute
              ? {
                  label: chat.hostGateways?.own.label || hostOf(chat.serverUrl),
                  onBack: () => void runSwitch({ kind: "gateway", id: "" }),
                }
              : chat.returnConnection
                ? {
                    label: chat.returnConnection.name,
                    onBack: () => void chat.backToConnection(),
                  }
                : null
          }
          saved={
            chat.connectionBook.connections.length > 1 ||
            (chat.connectionBook.connections.length > 0 && !chat.serverUrl)
              ? {
                  connections: chat.connectionBook.connections,
                  // A new connection's form belongs to none of them yet.
                  active: chat.serverUrl ? activeConnectionId : "",
                  onPick: (id) => void runSwitch({ kind: "connection", id }),
                }
              : null
          }
          unavailable={
            chat.gatewayRoute
              ? {
                  label:
                    (chat.hostGateways &&
                      allGateways(chat.hostGateways).find((row) => row.id === chat.gatewayRoute)
                        ?.label) ||
                    chat.gatewayRoute,
                  onRetry: () => void chat.connectWith(),
                }
              : null
          }
          authMode={chat.authMode}
          onSubmit={(password) =>
            void chat.connectWith({ serverUrl: chat.serverUrl, username: chat.username, password })
          }
          onCloud={() => void chat.connectCloud(chat.serverUrl)}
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
  const lastBotReply = chat.surface === "bot" ? lastAssistantMessage(chat.items) : null;
  const documentScopeKey = conversationScope({
    surface: chat.surface,
    profile: chat.profile,
    roomId: chat.roomId,
    sessionId: chat.sessionId,
  });
  const phoneLayout = narrow || phoneApp();
  const listCovers = chat.drawerOpen && phoneLayout;

  return (
    <SpeechProvider serverUrl={chat.serverUrl} profile={taskProfileName}>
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
          onSettings={() => openAppSettings()}
          onAbout={() => openAppSettings("about")}
          onLogout={() => chat.logout()}
          gateways={chat.hostGateways}
          gatewayRoute={chat.gatewayRoute}
          onSwitchGateway={requestSwitch}
          connections={chat.connectionBook.connections}
          activeConnection={activeConnectionId}
          onSwitchConnection={requestConnection}
          onNewConnection={() => void chat.startNewConnection()}
          news={chat.gatewayNews}
          onDismissNews={chat.dismissGatewayNews}
          updater={updater}
          onDeleteBot={(name) => chat.deleteBot(name)}
        />
        {/* The library opens a file through this session, so the panel is a child of it. */}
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
                      aria-label={t(updater.showCard ? "update.menuNotice" : "nav.menu")}
                      title={t(updater.showCard ? "update.menuNotice" : "nav.menu")}
                      onClick={() => chat.setDrawerOpen(true)}
                    >
                      <MenuIcon />
                      {/* The update card is in the list, which a phone keeps closed. */}
                      {updater.showCard ? (
                        <i className="menu-notice" data-testid="menu-notice" aria-hidden="true" />
                      ) : null}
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
                    <p className="stored-bar" data-testid="history-back-bar">
                      <button
                        type="button"
                        className="quiet"
                        data-testid="history-back"
                        onClick={() => void chat.backToBotChat()}
                      >
                        <ChevronLeftIcon />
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
                      chat.surface === "room"
                        ? t("room.placeholder")
                        : t("chat.placeholder").replace(
                            "{name}",
                            activeProfile ? labelFor(activeProfile) : "Hermes",
                          )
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
                        // A quote picked during the send belongs to the next message.
                        setQuote((current) => (current === quote ? null : current));
                        (chat.surface === "room" ? jumpRoom : jumpBot).current();
                      }
                      return sent;
                    }}
                    onStop={() => void chat.interrupt()}
                    lastReply={lastBotReply}
                  />
                </div>
                <DocumentPanel t={t} />
              </section>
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
                inert={phoneLayout && documentOpen}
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
                    <strong>
                      {chat.surface === "room" ? (chat.activeRoom?.name ?? "") : title}
                    </strong>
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
                        room={chat.activeRoom}
                        profiles={chat.profiles}
                        gateways={
                          chat.hostGateways
                            ? allGateways(chat.hostGateways)
                                .filter((row) => row.id !== chat.gatewayRoute)
                                .map((row) => ({
                                  id: row.id,
                                  label: row.label || hostOf(chat.serverUrl),
                                }))
                            : []
                        }
                        onLoadContext={() => chat.loadRoomContext(chat.roomId!)}
                        onSaveContext={(context) => chat.saveRoomContext(chat.roomId!, context)}
                        onSaveMembers={(members) => chat.updateRoomMembers(chat.roomId!, members)}
                        onListPeerBots={(route) => chat.listPeerBots(route)}
                        onInvite={(bot) => chat.invitePeer(chat.roomId!, bot)}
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
                        onToggleSkill={(name, enabled) =>
                          chat.setSkill(activeProfile.name, name, enabled)
                        }
                        onToggleToolset={(name, enabled) =>
                          chat.setToolset(activeProfile.name, name, enabled)
                        }
                        mcp={chat.mcpApi(activeProfile.name)}
                        keys={chat.keysApi(activeProfile.name)}
                        providers={chat.providersApi(activeProfile.name)}
                        actionsUrl={
                          chat.serverUrl ? actionsWebappUrl(chat.serverUrl, activeProfile.name) : ""
                        }
                        skillsUrl={
                          chat.serverUrl ? skillsWebappUrl(chat.serverUrl, activeProfile.name) : ""
                        }
                        access={{
                          request: chat.vaultRequest,
                          connected: chat.status === "open",
                          gatewayName: chat.activeGateway?.label ?? hostOf(chat.serverUrl),
                        }}
                        accessNonce={accessNonce}
                        onSaveSoul={(content) => chat.saveSoul(activeProfile.name, content)}
                        onSaveModel={(assignment) =>
                          chat.saveProfileModel(activeProfile.name, assignment)
                        }
                        onDuplicate={(name) => chat.duplicateBot(activeProfile.name, name)}
                        onDelete={() => chat.deleteBot(activeProfile.name)}
                        onLoadModels={() => chat.loadProfileModels(activeProfile.name)}
                      />
                    ) : null}
                  </div>
                ) : (
                  <>
                    <div className="segmented" role="tablist">
                      {sideTabs(chat.surface).map((id) => (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={shownTab === id}
                          data-testid={`panel-tab-${id}`}
                          onClick={() => setPanelTab(id)}
                        >
                          {t(TAB_LABEL[id])}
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
                              chat.profiles.find((row) => row.name === taskProfileName)
                                ?.display_name || taskProfileName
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
                              profile={chat.profile}
                              connected={chat.status === "open"}
                              listEpoch={chat.sessionListEpoch}
                              onClose={closePanel}
                              activeId={chat.sessionId}
                              onLoad={(query) => chat.loadHistory(query, chat.profile)}
                              onOpen={(row) => {
                                void chat.openStoredSession(row);
                              }}
                              onCreate={(title) => chat.startConversation(title)}
                              onPin={(row) =>
                                chat.changeSession(row.id, {
                                  operation: "pin",
                                  pinned: !row.pinned,
                                })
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
                              onDelete={(row) =>
                                chat.changeSession(row.id, { operation: "delete" })
                              }
                              onExport={(row) => chat.exportSession(row.id)}
                            />
                          ) : null}
                        </>
                      ) : shownTab === "memory" ? (
                        <MemoryPane key={memoryKey} t={t} api={botMemory} />
                      ) : (
                        <LibraryPane
                          t={t}
                          items={
                            chat.surface === "room" ? timelineFromRoom(chat.roomEvents) : chat.items
                          }
                          serverUrl={chat.serverUrl}
                          profile={chat.profile}
                        />
                      )}
                    </div>
                  </>
                )}
              </SidePanel>
            </>
          )}
        </DocumentSession>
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
            key={settingsStart.n}
            initialSection={settingsStart.section}
            t={t}
            locale={chat.locale}
            setLocale={chat.setLocale}
            serverUrl={chat.serverUrl}
            profile={chat.profile}
            username={chat.username}
            authMode={chat.authMode}
            onCloudSignIn={async (serverUrl) => {
              const result = await chat.connectCloud(serverUrl);
              if (result === "cancelled") return "cancelled";
              if (result !== "connected") {
                throw new Error(bannerText(t, result.code, result.detail));
              }
              chat.setSettingsOpen(false);
              return "connected";
            }}
            debugEnabled={chat.debugEnabled}
            debugPath={chat.debugPath}
            onDebug={(enabled) => void chat.setDebug(enabled)}
            notifyEnabled={notifyOn}
            onNotify={(enabled) => {
              setNotifyOn(enabled);
              storeNotifyEnabled(enabled);
              if (enabled) void ensureNotifyPermission().catch(() => undefined);
            }}
            connected={chat.status === "open"}
            updater={updater}
            onAccess={
              chat.surface === "bot" && activeProfile
                ? () => {
                    chat.setSettingsOpen(false);
                    openAccess();
                  }
                : undefined
            }
            botName={activeProfile ? labelFor(activeProfile) : undefined}
            onClose={() => chat.setSettingsOpen(false)}
            onSave={async (credentials) => {
              const failure = await chat.connectWith(credentials);
              if (failure) throw new Error(bannerText(t, failure.code, failure.detail));
              chat.setSettingsOpen(false);
            }}
            gateways={chat.hostGateways}
            gatewayRoute={chat.gatewayRoute}
            onSwitchGateway={requestSwitch}
            connections={
              chat.connectionBook.connections.length > 0
                ? {
                    book: chat.connectionBook,
                    onSwitch: requestConnection,
                    onNew: () => {
                      chat.setSettingsOpen(false);
                      void chat.startNewConnection();
                    },
                    onEdit: chat.editConnection,
                    onDisconnect: chat.disconnectOther,
                    onRemove: chat.forgetConnection,
                    onSignOut: () => {
                      chat.setSettingsOpen(false);
                      void chat.logout();
                    },
                  }
                : undefined
            }
          />
        ) : null}
        {switchTarget !== null ? (
          <ConfirmDialog
            title={t("gateways.busyTitle").replace(
              "{name}",
              chat.activeGateway?.label ?? t("app.name"),
            )}
            body={t("gateways.busyBody")}
            confirmLabel={t("gateways.switch")}
            cancelLabel={t("nav.cancel")}
            pendingLabel={t("gateways.switching")}
            slowText={t("gateways.switching")}
            errorFallback={t("gateways.failed")}
            testId="confirm-switch-gateway"
            onCancel={() => setSwitchTarget(null)}
            onConfirm={async () => {
              await runSwitch(switchTarget);
            }}
          />
        ) : null}
        <UpdateConfirmDialog t={t} updater={updater} />
      </div>
    </SpeechProvider>
  );
}

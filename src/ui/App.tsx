import { WindowChrome, useWindowFrame } from "./window-frame";
import { useEffect, useRef, useState } from "react";
import { useAvatarPause } from "./bot-avatar";
import { timelineFromRoom } from "../chat/reduce";
import { translate, type MessageKey } from "../i18n";
import { useAndroidBack, useOverlay } from "./overlays";
import { listDismiss, phoneApp, useNarrowLayout } from "./phone-nav";
import { conversationScope } from "./document-panel";
import { DocumentSession } from "./document-panel-view";
import { SpeechProvider } from "./speech-context";
import { readSidePanelTab, resolveSideTab, storeSidePanel, type SideTab } from "./side-panel-state";
import { allGateways } from "./gateways-ui";
import { useSwitchScreen } from "./switch-screen";
import { switchTargets } from "../connections";
import { QuickSwitcher, useAttention, useShortcuts } from "./attention-ui";
import { ensureNotifyPermission, readNotifyEnabled, storeNotifyEnabled } from "./notify";
import { AppOnboarding } from "./app-onboarding";
import { AppSettings } from "./app-settings";
import { AppSidePanel } from "./app-side-panel";
import { Conversation } from "./conversation";
import { useAppSwitch } from "./useAppSwitch";
import { appVisuals, useAppTray } from "./useAppTray";
import { useChat } from "./useChat";
import { labelFor, Wing } from "./app-shared";
import { Sidebar } from "./sidebar";
import { NewBotDialog, NewRoomDialog } from "./dialogs";
import type { SettingsSection } from "./settings-sections";
import { UpdateConfirmDialog } from "./update-card";
import { useUpdater } from "./useUpdater";
import { AvatarGallery, IndicatorGallery, preloadScreens } from "./lazy-screens";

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
  const { multiGateway, runSwitch, requestSwitch, requestConnection, switchDialog } = useAppSwitch({
    t,
    chat,
    workInFlight,
  });
  const activeConnectionId = chat.connectionBook.active;
  const leaveGuard = useRef<() => boolean>(() => true);
  const [roomDialog, setRoomDialog] = useState(false);
  const activeProfile = chat.profiles.find((profile) => profile.name === chat.profile);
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
  const inChat = chat.phase === "chat";
  useEffect(() => {
    if (!inChat) return;
    const timer = setTimeout(preloadScreens, 1500);
    return () => clearTimeout(timer);
  }, [inChat]);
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
  const visuals = appVisuals(chat, attention.waiting);
  const gatewayOnline = chat.status === "open";
  useAppTray({ chat, visuals, openAppSettings });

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

  if (showAvatars && AvatarGallery) return <AvatarGallery />;
  if (showIndicators && IndicatorGallery) return <IndicatorGallery t={t} />;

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
        <AppOnboarding t={t} chat={chat} runSwitch={runSwitch} />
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
  const transcriptItems = chat.surface === "room" ? timelineFromRoom(chat.roomEvents) : chat.items;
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
              <Conversation
                t={t}
                chat={chat}
                title={title}
                subtitle={subtitle}
                visuals={visuals}
                documentOpen={documentOpen}
                listCovers={listCovers}
                transcriptItems={transcriptItems}
                notice={updater.showCard}
                findOpen={findOpen}
                setFindOpen={setFindOpen}
                onPanel={() => (chat.tasksOpen ? closePanel() : openPanel(panelTab))}
              />
              {chat.tasksOpen ? (
                <button
                  type="button"
                  className="scrim side-scrim"
                  aria-label={t("panel.close")}
                  onClick={closePanel}
                />
              ) : null}
              <AppSidePanel
                t={t}
                chat={chat}
                title={title}
                visuals={visuals}
                inert={phoneLayout && documentOpen}
                transcriptItems={transcriptItems}
                settings={settings}
                setSettings={setSettings}
                panelTab={panelTab}
                setPanelTab={setPanelTab}
                accessNonce={accessNonce}
                leaveGuard={leaveGuard}
                openSettings={openSettings}
                closePanel={closePanel}
              />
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
          <AppSettings
            key={settingsStart.n}
            initialSection={settingsStart.section}
            t={t}
            chat={chat}
            updater={updater}
            notifyEnabled={notifyOn}
            onNotify={(enabled) => {
              setNotifyOn(enabled);
              storeNotifyEnabled(enabled);
              if (enabled) void ensureNotifyPermission().catch(() => undefined);
            }}
            openAccess={openAccess}
            requestSwitch={requestSwitch}
            requestConnection={requestConnection}
          />
        ) : null}
        {switchDialog}
        <UpdateConfirmDialog t={t} updater={updater} />
      </div>
    </SpeechProvider>
  );
}

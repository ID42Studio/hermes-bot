import { useMemo, useRef, type RefObject } from "react";
import type { AvatarVisual } from "../bots/avatar-state";
import { memoryApi } from "../bots/memory";
import type { TimelineItem } from "../chat/reduce";
import type { MessageKey } from "../i18n";
import { actionsWebappUrl, skillsWebappUrl } from "../tasks/links";
import { colorFor, hostOf, labelFor } from "./app-shared";
import { BotAvatar } from "./bot-avatar";
import { allGateways } from "./gateways-ui";
import { HistorySheet } from "./history-sheet";
import { EditBotDialog, RoomActions } from "./lazy-screens";
import { LibraryPane } from "./library-pane";
import { MemoryPane } from "./memory-pane";
import { SidePanel } from "./side-panel";
import { resolveSideTab, sideTabs, type SideTab } from "./side-panel-state";
import { TasksPanel } from "./tasks-panel";
import type { Chat } from "./useChat";

const TAB_LABEL: Record<SideTab, MessageKey> = {
  activity: "panel.activity",
  library: "panel.library",
  memory: "memory.tab",
};

/** The panel beside the conversation: Activity, Library and Memory, or the bot's or room's settings. */
export function AppSidePanel(props: {
  t: (key: MessageKey) => string;
  chat: Chat;
  title: string;
  visuals: Record<string, AvatarVisual>;
  inert: boolean;
  transcriptItems: TimelineItem[];
  settings: boolean;
  setSettings: (open: boolean) => void;
  panelTab: SideTab;
  setPanelTab: (tab: SideTab) => void;
  /** Above 0 opens Edit bot on its Access tab. */
  accessNonce: number;
  /** Asks before unsaved changes are left; answers whether to go on. */
  leaveGuard: RefObject<() => boolean>;
  openSettings: () => void;
  closePanel: () => void;
}) {
  const { t, chat, title, visuals, inert, transcriptItems, settings, setSettings } = props;
  const { panelTab, setPanelTab, accessNonce, leaveGuard, openSettings, closePanel } = props;
  const activeProfile = chat.profiles.find((profile) => profile.name === chat.profile);
  const shownTab = resolveSideTab(chat.surface, panelTab);
  const bindLeave = useRef((ask: () => boolean) => {
    leaveGuard.current = ask;
  }).current;
  const botMemory = useMemo(
    () => memoryApi(chat.serverUrl, chat.profile),
    [chat.serverUrl, chat.profile],
  );
  const memoryKey = `${chat.serverUrl}|${chat.profile}`;
  const taskProfileName = chat.taskProfile || chat.profile;
  const taskSession =
    chat.surface === "bot" && taskProfileName === chat.profile
      ? chat.sessionId
      : (chat.botPreviews[taskProfileName]?.sessionId ??
        (taskProfileName === chat.profile ? chat.sessionId : null));
  const taskMembers = chat.surface === "room" ? (chat.activeRoom?.members ?? []) : [];

  return (
    <SidePanel
      t={t}
      open={chat.tasksOpen}
      inert={inert}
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
              onToggleSkill={(name, enabled) => chat.setSkill(activeProfile.name, name, enabled)}
              onToggleToolset={(name, enabled) =>
                chat.setToolset(activeProfile.name, name, enabled)
              }
              mcp={chat.mcpApi(activeProfile.name)}
              keys={chat.keysApi(activeProfile.name)}
              providers={chat.providersApi(activeProfile.name)}
              actionsUrl={
                chat.serverUrl ? actionsWebappUrl(chat.serverUrl, activeProfile.name) : ""
              }
              skillsUrl={chat.serverUrl ? skillsWebappUrl(chat.serverUrl, activeProfile.name) : ""}
              access={{
                request: chat.vaultRequest,
                connected: chat.status === "open",
                gatewayName: chat.activeGateway?.label ?? hostOf(chat.serverUrl),
              }}
              accessNonce={accessNonce}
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
                    onDelete={(row) => chat.changeSession(row.id, { operation: "delete" })}
                    onExport={(row) => chat.exportSession(row.id)}
                  />
                ) : null}
              </>
            ) : shownTab === "memory" ? (
              <MemoryPane key={memoryKey} t={t} api={botMemory} />
            ) : (
              <LibraryPane
                t={t}
                items={transcriptItems}
                serverUrl={chat.serverUrl}
                profile={chat.profile}
              />
            )}
          </div>
        </>
      )}
    </SidePanel>
  );
}

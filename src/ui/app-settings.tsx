import type { MessageKey } from "../i18n";
import { bannerText, labelFor } from "./app-shared";
import { Settings } from "./lazy-screens";
import type { SettingsSection } from "./settings-sections";
import type { Chat } from "./useChat";
import type { Updater } from "./useUpdater";

/** The app's Settings, filled from the open connection. */
export function AppSettings(props: {
  t: (key: MessageKey) => string;
  chat: Chat;
  initialSection: SettingsSection;
  updater: Updater;
  notifyEnabled: boolean;
  onNotify: (enabled: boolean) => void;
  openAccess: () => void;
  requestSwitch: (id: string) => void;
  requestConnection: (id: string) => void;
}) {
  const { t, chat, initialSection, updater, openAccess, requestSwitch, requestConnection } = props;
  const activeProfile = chat.profiles.find((profile) => profile.name === chat.profile);
  return (
    <Settings
      initialSection={initialSection}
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
      notifyEnabled={props.notifyEnabled}
      onNotify={props.onNotify}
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
  );
}

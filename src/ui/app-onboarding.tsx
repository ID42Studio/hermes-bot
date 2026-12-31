import type { MessageKey } from "../i18n";
import { hostOf } from "./app-shared";
import { allGateways } from "./gateways-ui";
import { Onboarding } from "./onboarding";
import type { Chat } from "./useChat";

/** The sign-in screen, filled from the connection the app is trying to open. */
export function AppOnboarding(props: {
  t: (key: MessageKey) => string;
  chat: Chat;
  runSwitch: (target: { kind: "gateway" | "connection"; id: string }) => unknown;
}) {
  const { t, chat, runSwitch } = props;
  const activeConnectionId = chat.connectionBook.active;
  return (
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
  );
}

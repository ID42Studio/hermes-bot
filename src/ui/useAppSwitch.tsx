import { useState } from "react";
import { announceArrival, gatewayColor } from "../gateways";
import type { MessageKey } from "../i18n";
import { ConfirmDialog } from "./dialogs";
import { allGateways } from "./gateways-ui";
import type { Chat } from "./useChat";

/** Leaving for another gateway or saved connection, with a question first while a bot works. */
export function useAppSwitch(props: {
  t: (key: MessageKey) => string;
  chat: Chat;
  workInFlight: () => boolean;
}) {
  const { t, chat, workInFlight } = props;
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

  const switchDialog =
    switchTarget !== null ? (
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
    ) : null;

  return { multiGateway, runSwitch, requestSwitch, requestConnection, switchDialog };
}

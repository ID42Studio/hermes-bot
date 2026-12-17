import { useEffect, type ReactNode } from "react";
import { announceArrival, arrivalDone, useAppEpoch, useArrival, type Arrival } from "../gateways";
import type { MessageKey } from "../i18n";
import { Wing } from "./app-shared";
import { ConnectionMark, GatewayDot } from "./gateways-ui";

/**
 * The screen between two connections or gateways. Switching closes the socket
 * and starts the app over, which takes a moment; this names where it is going
 * instead of leaving the old window frozen. It stays up through the next
 * app's boot and goes away once that app shows its chat or its sign-in.
 */
export function useSwitchScreen(t: (key: MessageKey) => string, booting: boolean): ReactNode {
  const arrival = useArrival();
  const epoch = useAppEpoch();
  const done = arrivalDone(arrival, epoch, booting);
  useEffect(() => {
    if (done) announceArrival(null);
  }, [done]);
  if (!arrival || done) return null;
  return <SwitchScreen t={t} arrival={arrival} />;
}

export function SwitchScreen(props: { t: (key: MessageKey) => string; arrival: Arrival }) {
  const { t, arrival } = props;
  const connection = arrival.kind === "connection";
  return (
    <main className="boot switch-screen" data-testid="switch-screen" data-tauri-drag-region>
      <div className="switch-screen-card" role="status" aria-live="polite">
        <Wing />
        <p className="switch-screen-kind">
          {connection ? t("switching.connection") : t("switching.gateway")}
        </p>
        <p className="switch-screen-name">
          {connection ? (
            <ConnectionMark color={arrival.color} size="md" />
          ) : (
            <GatewayDot color={arrival.color} size="md" />
          )}
          <strong>{arrival.name}</strong>
        </p>
        <p className="note">{t("switching.note")}</p>
      </div>
    </main>
  );
}

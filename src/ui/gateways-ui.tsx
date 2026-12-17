import { gatewayColor, type HostGateway, type HostGateways } from "../gateways";
import type { MessageKey } from "../i18n";

type T = (key: MessageKey) => string;

export function named(text: string, name: string): string {
  return text.replace("{name}", name);
}

/** The colored mark that tells one gateway from another. */
export function GatewayDot(props: { color: string; size?: "sm" | "md" }) {
  return (
    <i
      aria-hidden="true"
      className={props.size === "md" ? "gateway-dot md" : "gateway-dot"}
      style={{ background: props.color }}
    />
  );
}

/**
 * The mark of a saved connection (a host with its own sign-in): a rounded
 * square, so it never reads as a gateway's round dot next to it.
 */
export function ConnectionMark(props: { color: string; size?: "sm" | "md" }) {
  return (
    <i
      aria-hidden="true"
      className={props.size === "md" ? "connection-mark md" : "connection-mark"}
      style={{ background: props.color }}
    />
  );
}

/** Every gateway of the host, own first, for menus and lists. */
export function allGateways(list: HostGateways): HostGateway[] {
  return [list.own, ...list.others];
}

/** Settings > Gateways: the host's list, with the open one marked. */
export function GatewaysSection(props: {
  t: T;
  list: HostGateways;
  current: string;
  disabled: boolean;
  onSwitch: (id: string) => void;
}) {
  const { t } = props;
  return (
    <section className="gateways-section" data-testid="gateways-section">
      <h3 className="form-section">{t("gateways.title")}</h3>
      <ul className="gateway-list">
        {allGateways(props.list).map((gateway) => (
          <li key={gateway.id || "own"} className="gateway-row">
            <GatewayDot color={gatewayColor(gateway.id, props.list.others)} size="md" />
            <span className="gateway-text">
              <strong>{gateway.label}</strong>
              {gateway.where ? <small>{gateway.where}</small> : null}
            </span>
            {gateway.id === props.current ? (
              <span className="gateway-badge" data-testid="gateway-current">
                {t("gateways.current")}
              </span>
            ) : (
              <button
                type="button"
                className="quiet small"
                data-testid={`gateway-switch-${gateway.id || "own"}`}
                disabled={props.disabled}
                onClick={() => props.onSwitch(gateway.id)}
              >
                {t("gateways.switch")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="note">{t("gateways.note")}</p>
    </section>
  );
}

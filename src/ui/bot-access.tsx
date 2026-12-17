import { useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import type { McpRow } from "../bots/mcp";
import type { VaultRequest } from "../vault/vault";
import { ConnectorsSection } from "./connectors";
import { McpServers, type McpApi } from "./mcp-servers";
import { PasswordsSection } from "./passwords";

/** What the Access tab needs from the open gateway. */
export interface AccessApi {
  request: VaultRequest;
  connected: boolean;
  /** Name of the open gateway. */
  gatewayName: string;
}

/**
 * Edit bot > Access: everything this bot can reach, in one place. Connectors,
 * Passwords & Logins and MCP servers all belong to one Hermes profile, so they
 * live with the bot instead of in Settings. Every change here goes to the
 * gateway at once; the tab has nothing for Save. A child screen (the app
 * catalog, a login form) takes the whole tab until its Back.
 */
export function BotAccess(props: {
  t: (key: MessageKey) => string;
  profile: string;
  botName: string;
  access: AccessApi;
  mcp: McpApi;
  /** The bot's MCP servers, or null while the bot's settings load. */
  servers: McpRow[] | null;
  onServers: (next: McpRow[]) => void;
  /** Told when a child screen opens or closes, so the dialog can hide its tabs and footer. */
  onChild?: (open: boolean) => void;
}) {
  const { t, access } = props;
  const [focus, setFocus] = useState<"connectors" | "passwords" | null>(null);
  const focusOn = (section: "connectors" | "passwords") => (open: boolean) =>
    setFocus((current) => (open ? section : current === section ? null : current));
  const childRef = useRef(props.onChild);
  childRef.current = props.onChild;
  useEffect(() => {
    childRef.current?.(focus !== null);
  }, [focus]);
  useEffect(() => () => childRef.current?.(false), []);
  const shows = (section: "connectors" | "passwords" | "mcp") => !focus || focus === section;
  return (
    <div className="bot-access" data-testid="settings-access-panel">
      {!focus ? (
        <p className="note access-intro">
          {t("access.lead")
            .replace("{bot}", props.botName)
            .replace("{gateway}", access.gatewayName)}
        </p>
      ) : null}
      <div hidden={!shows("connectors")}>
        <ConnectorsSection
          t={t}
          request={access.request}
          connected={access.connected}
          profile={props.profile}
          botName={props.botName}
          onFocus={focusOn("connectors")}
        />
      </div>
      <div hidden={!shows("passwords")}>
        <PasswordsSection
          t={t}
          request={access.request}
          connected={access.connected}
          gatewayName={access.gatewayName}
          profile={props.profile}
          botName={props.botName}
          onFocus={focusOn("passwords")}
        />
      </div>
      <div hidden={!shows("mcp")}>
        {props.servers ? (
          <McpServers t={t} servers={props.servers} api={props.mcp} onServers={props.onServers} />
        ) : (
          <p className="note">{t("bot.modelLoading")}</p>
        )}
      </div>
    </div>
  );
}

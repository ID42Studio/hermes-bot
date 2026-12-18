import { useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import type { McpRow } from "../bots/mcp";
import type { VaultRequest } from "../vault/vault";
import { ConnectorsSection } from "./connectors";
import { ChevronLeftIcon } from "./icons";
import { KeysSection, type KeysApi } from "./keys-section";
import { McpServers, type McpApi } from "./mcp-servers";
import { PasswordsSection } from "./passwords";

type AccessPart = "connectors" | "passwords" | "keys" | "mcp";

/** The index at the top of the tab, in the order the sections stack. */
const ACCESS_PARTS: { id: AccessPart; label: MessageKey }[] = [
  { id: "connectors", label: "access.jumpConnectors" },
  { id: "passwords", label: "access.jumpPasswords" },
  { id: "keys", label: "access.jumpKeys" },
  { id: "mcp", label: "access.jumpMcp" },
];

/** What the Access tab needs from the open gateway. */
export interface AccessApi {
  request: VaultRequest;
  connected: boolean;
  /** Name of the open gateway. */
  gatewayName: string;
}

/**
 * Edit bot > Access: everything this bot can reach, in one place. Connectors,
 * Passwords & Logins, Keys and MCP servers all belong to one Hermes profile, so they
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
  keys: KeysApi;
  /**
   * Opened from an action that is missing its key: the tab shows only Keys,
   * with a way back to the actions.
   */
  keysOnly?: boolean;
  onKeysBack?: () => void;
  /** The bot's MCP servers, or null while the bot's settings load. */
  servers: McpRow[] | null;
  onServers: (next: McpRow[]) => void;
  /** Told when a child screen opens or closes, so the dialog can hide its tabs and footer. */
  onChild?: (open: boolean) => void;
}) {
  const { t, access } = props;
  const [focus, setFocus] = useState<Exclude<AccessPart, "mcp" | "keys"> | null>(null);
  const focusOn = (section: "connectors" | "passwords") => (open: boolean) =>
    setFocus((current) => (open ? section : current === section ? null : current));
  const childRef = useRef(props.onChild);
  childRef.current = props.onChild;
  const keysOnly = !!props.keysOnly;
  useEffect(() => {
    childRef.current?.(focus !== null || keysOnly);
  }, [focus, keysOnly]);
  useEffect(() => () => childRef.current?.(false), []);
  const shows = (section: AccessPart) =>
    keysOnly ? section === "keys" : !focus || focus === section;
  const parts = useRef<Record<AccessPart, HTMLDivElement | null>>({
    connectors: null,
    passwords: null,
    keys: null,
    mcp: null,
  });
  const jump = (part: AccessPart) => {
    const target = parts.current[part];
    if (!target) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    // Move focus with the view, so the keyboard lands in the section too.
    target.focus({ preventScroll: true });
  };
  return (
    <div className="bot-access" data-testid="settings-access-panel">
      {keysOnly ? (
        <button
          type="button"
          className="ghost panel-back"
          data-testid="keys-back"
          onClick={props.onKeysBack}
        >
          <ChevronLeftIcon />
          <span>{t("bot.toolsets")}</span>
        </button>
      ) : null}
      {!focus && !keysOnly ? (
        <>
          <p className="note access-intro">
            {t("access.lead")
              .replace("{bot}", props.botName)
              .replace("{gateway}", access.gatewayName)}
          </p>
          <nav className="access-jump" aria-label={t("access.jump")} data-testid="access-jump">
            {ACCESS_PARTS.map((part) => (
              <button
                key={part.id}
                type="button"
                className="chip"
                data-testid={`access-jump-${part.id}`}
                onClick={() => jump(part.id)}
              >
                {t(part.label)}
              </button>
            ))}
          </nav>
        </>
      ) : null}
      <div
        className="access-part"
        tabIndex={-1}
        ref={(node) => {
          parts.current.connectors = node;
        }}
        hidden={!shows("connectors")}
      >
        <ConnectorsSection
          t={t}
          request={access.request}
          connected={access.connected}
          profile={props.profile}
          botName={props.botName}
          onFocus={focusOn("connectors")}
        />
      </div>
      <div
        className="access-part"
        tabIndex={-1}
        ref={(node) => {
          parts.current.passwords = node;
        }}
        hidden={!shows("passwords")}
      >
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
      <div
        className="access-part"
        tabIndex={-1}
        ref={(node) => {
          parts.current.keys = node;
        }}
        hidden={!shows("keys")}
      >
        <KeysSection t={t} api={props.keys} showAll={keysOnly} />
      </div>
      <div
        className="access-part"
        tabIndex={-1}
        ref={(node) => {
          parts.current.mcp = node;
        }}
        hidden={!shows("mcp")}
      >
        {props.servers ? (
          <McpServers t={t} servers={props.servers} api={props.mcp} onServers={props.onServers} />
        ) : (
          <p className="note">{t("bot.modelLoading")}</p>
        )}
      </div>
    </div>
  );
}

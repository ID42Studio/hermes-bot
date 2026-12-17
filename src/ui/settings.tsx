import { useState } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import type { MessageKey } from "../i18n";
import { Modal, ModalHead } from "./modal";
import { ProviderConnection } from "./provider-connection";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import { useTheme, type Theme } from "./theme";
import { InsecureServerNote } from "./insecure-server-note";
import { useAppVersion } from "./about";
import type { HostGateways } from "../gateways";
import { findGateway } from "../gateways";
import { GatewaysSection } from "./gateways-ui";
import { ConnectionsSection } from "./connections-ui";
import type { ConnectionBook } from "../connections";
import { hostOf } from "./app-shared";

export function Settings(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: "pt-BR" | "en") => void;
  serverUrl: string;
  profile: string;
  username: string;
  authMode: "password" | "oauth";
  onCloudSignIn: (serverUrl: string) => Promise<"connected" | "cancelled">;
  debugEnabled: boolean;
  debugPath: string;
  onDebug: (enabled: boolean) => void;
  notifyEnabled: boolean;
  onNotify: (enabled: boolean) => void;
  onAbout: () => void;
  /** Opens Passwords & Logins for the open gateway. */
  onPasswords?: () => void;
  /** Opens Connectors for the open gateway. */
  onConnectors?: () => void;
  onClose: () => void;
  onSave: (credentials: { serverUrl: string; username: string; password: string }) => Promise<void>;
  /** The host's gateways; the section shows only when there is more than one. */
  gateways?: HostGateways | null;
  gatewayRoute?: string;
  onSwitchGateway?: (id: string) => void;
  /** Saved connections of the installed app; absent in the browser preview. */
  connections?: {
    book: ConnectionBook;
    onSwitch: (id: string) => void;
    onNew: () => void;
    onEdit: (id: string, name: string, color: string) => Promise<void>;
    onDisconnect: (id: string) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
    onSignOut: () => void;
  };
}) {
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(props.serverUrl);
  const [user, setUser] = useState(props.username);
  const [theme, setTheme] = useTheme();
  const [providerBusy, setProviderBusy] = useState(false);
  const action = usePendingAction();
  const cloud = props.authMode === "oauth";
  const dirty = cloud ? server.trim() !== props.serverUrl.trim() : Boolean(password);
  const busy = action.pending || providerBusy;
  const version = useAppVersion();
  const multiGateway = Boolean(props.gateways && props.gateways.others.length > 0);
  const gatewayName =
    multiGateway && props.gateways
      ? findGateway(props.gateways, props.gatewayRoute ?? "")?.label
      : undefined;
  const close = () => {
    if (busy) return;
    props.onClose();
  };
  return (
    <Modal
      labelledBy="settings-title"
      testId="settings"
      closeOnBackdrop={!dirty && !busy}
      locked={busy}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (cloud) {
            void action.run(async () => {
              const result = await props.onCloudSignIn(server.trim());
              if (result === "cancelled") action.finish();
            }, props.t("error.http"));
            return;
          }
          if (!password) return;
          void action.run(
            () => props.onSave({ serverUrl: server.trim(), username: user.trim(), password }),
            props.t("error.http"),
          );
        }}
      >
        <ModalHead
          id="settings-title"
          title={props.t("settings.title")}
          closeLabel={props.t("nav.close")}
          closeTestId="settings-close"
          closeDisabled={busy}
          onClose={close}
        />
        <LockedFields locked={busy}>
          <h3 className="form-section">{props.t("settings.preferences")}</h3>
          <div className="field">
            <span id="settings-language">{props.t("onboarding.language")}</span>
            <Segmented
              labelledBy="settings-language"
              value={props.locale}
              options={[
                { value: "pt-BR", label: props.t("settings.langPt") },
                { value: "en", label: props.t("settings.langEn") },
              ]}
              onChange={(value) => props.setLocale(value as "pt-BR" | "en")}
            />
          </div>
          <div className="field">
            <span id="settings-theme-label">{props.t("settings.theme")}</span>
            <Segmented
              labelledBy="settings-theme-label"
              testId="settings-theme"
              value={theme}
              options={[
                { value: "system", label: props.t("settings.themeSystem") },
                { value: "light", label: props.t("settings.themeLight") },
                { value: "dark", label: props.t("settings.themeDark") },
              ]}
              onChange={(value) => setTheme(value as Theme)}
            />
          </div>
          <SwitchRow
            label={props.t("settings.notify")}
            checked={props.notifyEnabled}
            testId="settings-notify"
            onChange={props.onNotify}
          />
          <SwitchRow
            label={props.t("debug.enable")}
            checked={props.debugEnabled}
            onChange={props.onDebug}
          />
          {props.debugEnabled ? (
            <p className="note">
              {props.t("debug.hint")} {props.debugPath}
            </p>
          ) : null}
          <p className="note">{props.t("settings.preferencesNote")}</p>
          <ProviderConnection
            t={props.t}
            serverUrl={props.serverUrl}
            profile={props.profile}
            onBusy={setProviderBusy}
            gatewayName={gatewayName}
          />
          {props.connections && props.connections.book.connections.length > 0 ? (
            <ConnectionsSection
              t={props.t}
              connections={props.connections.book.connections}
              active={props.connections.book.active}
              palette={props.connections.book.palette}
              disabled={busy}
              onSwitch={props.connections.onSwitch}
              onNew={props.connections.onNew}
              onEdit={props.connections.onEdit}
              onDisconnect={props.connections.onDisconnect}
              onRemove={props.connections.onRemove}
              onSignOut={props.connections.onSignOut}
            />
          ) : null}
          {multiGateway && props.gateways ? (
            <GatewaysSection
              t={props.t}
              list={props.gateways}
              current={props.gatewayRoute ?? ""}
              disabled={busy}
              onSwitch={(id) => props.onSwitchGateway?.(id)}
            />
          ) : null}
          {props.onPasswords ? (
            <button
              type="button"
              className="about-row"
              data-testid="settings-passwords"
              onClick={props.onPasswords}
            >
              <span>
                <strong>{props.t("passwords.open")}</strong>
                <small>
                  {props
                    .t("passwords.openHint")
                    .replace("{name}", gatewayName ?? hostOf(props.serverUrl))}
                </small>
              </span>
              <span className="about-row-go">
                <span aria-hidden="true">›</span>
              </span>
            </button>
          ) : null}
          {props.onConnectors ? (
            <button
              type="button"
              className="about-row"
              data-testid="settings-connectors"
              onClick={props.onConnectors}
            >
              <span>
                <strong>{props.t("connectors.open")}</strong>
                <small>
                  {props
                    .t("connectors.openHint")
                    .replace("{name}", gatewayName ?? hostOf(props.serverUrl))}
                </small>
              </span>
              <span className="about-row-go">
                <span aria-hidden="true">›</span>
              </span>
            </button>
          ) : null}
          <h3 className="form-section">{props.t("settings.account")}</h3>
          {cloud ? (
            <>
              <label>
                {props.t("onboarding.dashboard")}
                <input
                  value={server}
                  placeholder={EXAMPLE_SERVER_URL}
                  data-testid="settings-server"
                  onChange={(event) => setServer(event.target.value)}
                  autoComplete="url"
                  spellCheck={false}
                  required
                />
              </label>
              <InsecureServerNote
                t={props.t}
                serverUrl={server}
                message="onboarding.insecureCloud"
              />
              <p className="note">{props.t("settings.cloudNote")}</p>
            </>
          ) : (
            <>
              <label>
                {props.t("onboarding.server")}
                <input
                  value={server}
                  placeholder={EXAMPLE_SERVER_URL}
                  data-testid="settings-server"
                  onChange={(event) => setServer(event.target.value)}
                  autoComplete="url"
                  spellCheck={false}
                  required
                />
              </label>
              <InsecureServerNote t={props.t} serverUrl={server} />
              <label>
                {props.t("onboarding.username")}
                <input
                  value={user}
                  data-testid="settings-username"
                  onChange={(event) => setUser(event.target.value)}
                  required
                />
              </label>
              <label>
                {props.t("onboarding.password")}
                <input
                  value={password}
                  data-testid="settings-password"
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                  autoComplete="current-password"
                />
              </label>
              <p className="note">{props.t("settings.accountNote")}</p>
            </>
          )}
          <h3 className="form-section">{props.t("settings.about")}</h3>
          <button
            type="button"
            className="about-row"
            data-testid="settings-about"
            onClick={props.onAbout}
          >
            <span>
              <strong>{props.t("app.name")}</strong>
              <small>{props.t("about.version").replace("{version}", version.app)}</small>
            </span>
            <span className="about-row-go">
              {props.t("about.open")}
              <span aria-hidden="true">›</span>
            </span>
          </button>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowSaveSettings")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={busy} onClick={close}>
            {dirty ? props.t("nav.cancel") : props.t("nav.close")}
          </button>
          <PendingButton
            pending={action.pending}
            disabled={cloud ? !server.trim() : !password}
            label={cloud ? props.t("settings.cloudAgain") : props.t("settings.save")}
            pendingLabel={props.t("pending.saving")}
            testId="settings-save"
          />
        </div>
      </form>
    </Modal>
  );
}

/** A small set of choices in the segmented control the side panel uses for its tabs. */
function Segmented(props: {
  labelledBy: string;
  value: string;
  options: { value: string; label: string }[];
  testId?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div
      className="segmented pick"
      role="radiogroup"
      aria-labelledby={props.labelledBy}
      data-testid={props.testId}
    >
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={props.value === option.value}
          data-value={option.value}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A setting that is on or off, with the same switch as the bot's tools. */
function SwitchRow(props: {
  label: string;
  checked: boolean;
  testId?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="switch-row">
      <span>{props.label}</span>
      <button
        type="button"
        role="switch"
        className={props.checked ? "switch on" : "switch"}
        aria-checked={props.checked}
        aria-label={props.label}
        data-testid={props.testId}
        onClick={() => props.onChange(!props.checked)}
      />
    </div>
  );
}

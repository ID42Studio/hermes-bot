import { useState } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import type { MessageKey } from "../i18n";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import { useTheme, type Theme } from "./theme";
import { InsecureServerNote } from "./insecure-server-note";

export function Settings(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: "pt-BR" | "en") => void;
  serverUrl: string;
  username: string;
  debugEnabled: boolean;
  debugPath: string;
  onDebug: (enabled: boolean) => void;
  notifyEnabled: boolean;
  onNotify: (enabled: boolean) => void;
  onClose: () => void;
  onSave: (credentials: { serverUrl: string; username: string; password: string }) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(props.serverUrl);
  const [user, setUser] = useState(props.username);
  const [theme, setTheme] = useTheme();
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      labelledBy="settings-title"
      testId="settings"
      closeOnBackdrop={!password && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!password || action.pending) return;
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
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <h3 className="form-section">{props.t("settings.preferences")}</h3>
          <label>
            {props.t("onboarding.language")}
            <select
              value={props.locale}
              onChange={(event) => props.setLocale(event.target.value as "pt-BR" | "en")}
            >
              <option value="en">{props.t("settings.langEn")}</option>
              <option value="pt-BR">{props.t("settings.langPt")}</option>
            </select>
          </label>
          <label>
            {props.t("settings.theme")}
            <select
              value={theme}
              data-testid="settings-theme"
              onChange={(event) => setTheme(event.target.value as Theme)}
            >
              <option value="system">{props.t("settings.themeSystem")}</option>
              <option value="light">{props.t("settings.themeLight")}</option>
              <option value="dark">{props.t("settings.themeDark")}</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={props.notifyEnabled}
              data-testid="settings-notify"
              onChange={(event) => props.onNotify(event.target.checked)}
            />
            {props.t("settings.notify")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={props.debugEnabled}
              onChange={(event) => props.onDebug(event.target.checked)}
            />
            {props.t("debug.enable")}
          </label>
          {props.debugEnabled ? (
            <p className="note">
              {props.t("debug.hint")} {props.debugPath}
            </p>
          ) : null}
          <p className="note">{props.t("settings.preferencesNote")}</p>
          <h3 className="form-section">{props.t("settings.account")}</h3>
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
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowSaveSettings")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            disabled={!password}
            label={props.t("settings.save")}
            pendingLabel={props.t("pending.saving")}
            testId="settings-save"
          />
        </div>
      </form>
    </Modal>
  );
}

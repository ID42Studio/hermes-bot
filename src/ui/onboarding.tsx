import { useState } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import type { MessageKey } from "../i18n";
import { LockedFields, PendingButton, PendingNote, useSlowFlag } from "./pending-action";
import { bannerText, Wing } from "./app-shared";
import { InsecureServerNote } from "./insecure-server-note";

export function Onboarding(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: "pt-BR" | "en") => void;
  serverUrl: string;
  setServerUrl: (value: string) => void;
  username: string;
  setUsername: (value: string) => void;
  failure: string;
  failureDetail: string;
  debugEnabled: boolean;
  debugPath: string;
  onDebug: (enabled: boolean) => void;
  busy: boolean;
  showDemo: boolean;
  onSubmit: (password: string) => void;
  onDemo: () => void;
}) {
  const [password, setPassword] = useState("");
  const slow = useSlowFlag(props.busy);
  return (
    <main className="onboarding">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy) return;
          props.onSubmit(password);
        }}
      >
        <Wing />
        <h1>{props.t("onboarding.title")}</h1>
        <p className="lead">{props.t("onboarding.lead")}</p>
        {props.showDemo ? <p className="note">{props.t("onboarding.browserNote")}</p> : null}
        <LockedFields locked={props.busy}>
          <label>
            {props.t("onboarding.server")}
            <input
              value={props.serverUrl}
              placeholder={EXAMPLE_SERVER_URL}
              onChange={(event) => props.setServerUrl(event.target.value)}
              autoComplete="url"
              spellCheck={false}
              required
              data-testid="onboarding-server"
            />
          </label>
          <InsecureServerNote t={props.t} serverUrl={props.serverUrl} />
          <label>
            {props.t("onboarding.username")}
            <input
              value={props.username}
              onChange={(event) => props.setUsername(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
          <label>
            {props.t("onboarding.password")}
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <details className="advanced" open={props.debugEnabled || undefined}>
            <summary>{props.t("onboarding.advanced")}</summary>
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
          </details>
        </LockedFields>
        {props.failure ? (
          <p className="banner">{bannerText(props.t, props.failure, props.failureDetail)}</p>
        ) : null}
        <PendingNote show={slow} text={props.t("pending.slowSignIn")} />
        <PendingButton
          pending={props.busy}
          label={props.t("onboarding.submit")}
          pendingLabel={props.t("pending.signingIn")}
        />
        {props.showDemo ? (
          <button
            className="quiet"
            type="button"
            data-testid="demo-login"
            disabled={props.busy}
            onClick={props.onDemo}
          >
            {props.t("onboarding.demo")}
          </button>
        ) : null}
      </form>
    </main>
  );
}

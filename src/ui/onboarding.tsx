import { useState } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import type { MessageKey } from "../i18n";
import { LockedFields, PendingButton, PendingNote, useSlowFlag } from "./pending-action";
import { bannerText, Wing } from "./app-shared";
import { InsecureServerNote } from "./insecure-server-note";
import type { ConnectionInfo } from "../connections";
import { fill, SavedConnections } from "./connections-ui";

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
  authMode: "password" | "oauth";
  onSubmit: (password: string) => void;
  onCloud: () => void;
  onDemo: () => void;
  /** Saved connections to sign in to with one tap (signed out, or adding one). */
  savedConnections?: ConnectionInfo[];
  onPickConnection?: (id: string) => void;
  /** Set while adding a connection: the one to go back to. */
  backTo?: ConnectionInfo | null;
  onBack?: () => void;
}) {
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "cloud">(
    props.authMode === "oauth" ? "cloud" : "password",
  );
  const cloud = mode === "cloud";
  const slow = useSlowFlag(props.busy);
  return (
    <main className="onboarding">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy) return;
          if (cloud) props.onCloud();
          else props.onSubmit(password);
        }}
      >
        <Wing />
        <h1>{props.t(props.backTo ? "connections.new" : "onboarding.title")}</h1>
        {props.backTo ? <p className="lead">{props.t("connections.newLead")}</p> : null}
        <SavedConnections
          t={props.t}
          connections={props.savedConnections ?? []}
          busy={props.busy}
          onPick={(id) => props.onPickConnection?.(id)}
        />
        <div
          className="segmented sign-in-mode"
          role="tablist"
          aria-label={props.t("onboarding.title")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={!cloud}
            data-testid="gateway-mode"
            onClick={() => setMode("password")}
          >
            {props.t("onboarding.modeGateway")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={cloud}
            data-testid="cloud-mode"
            onClick={() => setMode("cloud")}
          >
            {props.t("onboarding.modeCloud")}
          </button>
        </div>
        <p className="lead">{props.t(cloud ? "onboarding.cloudLead" : "onboarding.lead")}</p>
        {props.showDemo && !cloud ? (
          <p className="note">{props.t("onboarding.browserNote")}</p>
        ) : null}
        <LockedFields locked={props.busy}>
          {cloud ? (
            <label>
              {props.t("onboarding.dashboard")}
              <input
                value={props.serverUrl}
                placeholder={EXAMPLE_SERVER_URL}
                onChange={(event) => props.setServerUrl(event.target.value)}
                autoComplete="url"
                spellCheck={false}
                required
                data-testid="onboarding-dashboard"
              />
            </label>
          ) : (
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
          )}
          <InsecureServerNote
            t={props.t}
            serverUrl={props.serverUrl}
            message={cloud ? "onboarding.insecureCloud" : "onboarding.insecure"}
          />
          {cloud ? null : (
            <>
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
            </>
          )}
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
        {props.backTo && props.onBack ? (
          <button
            className="quiet"
            type="button"
            data-testid="connection-back"
            disabled={props.busy}
            onClick={props.onBack}
          >
            {fill(props.t("connections.backTo"), props.backTo.name)}
          </button>
        ) : null}
        {props.showDemo && !cloud ? (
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

import { useState } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import { LANGUAGES, type Locale, type MessageKey } from "../i18n";
import { LockedFields, PendingButton, PendingNote, useSlowFlag } from "./pending-action";
import { bannerText, Wing } from "./app-shared";
import { InsecureServerNote } from "./insecure-server-note";
import { isAuthFailure } from "../protocol/failure";
import { named } from "./gateways-ui";
import { SavedConnectionCards } from "./connections-ui";
import type { SavedConnection } from "../connections";
import { SecretInput } from "./secret-input";

export function Onboarding(props: {
  t: (key: MessageKey) => string;
  locale: string;
  setLocale: (locale: Locale) => void;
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
  /** Set when a gateway on the host failed to open: the way back to the host's own. */
  backToHost?: { label: string; onBack: () => void } | null;
  /** The host's gateway that failed to open, and a way to dial it again. */
  unavailable?: { label: string; onRetry: () => void } | null;
  /** Saved connections to pick from instead of typing; empty hides them. */
  saved?: { connections: SavedConnection[]; active: string; onPick: (id: string) => void } | null;
}) {
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "cloud">(
    props.authMode === "oauth" ? "cloud" : "password",
  );
  const cloud = mode === "cloud";
  const slow = useSlowFlag(props.busy);
  // The host's sign-in still holds when the other gateway is down, so the
  // sign-in form would only ask again for a password that works.
  if (
    props.backToHost &&
    props.unavailable &&
    props.failure &&
    !isAuthFailure({ code: props.failure, detail: props.failureDetail })
  ) {
    return (
      <main className="onboarding">
        <form
          className="gateway-unavailable"
          data-testid="gateway-unavailable"
          onSubmit={(event) => {
            event.preventDefault();
            if (!props.busy) props.unavailable?.onRetry();
          }}
        >
          <Wing />
          <h1>{named(props.t("gateways.unavailableTitle"), props.unavailable.label)}</h1>
          <p className="banner" role="alert">
            {bannerText(props.t, props.failure, props.failureDetail)}
          </p>
          <p className="lead">{props.t("gateways.unavailableLead")}</p>
          <PendingNote show={slow} text={props.t("pending.slowSignIn")} />
          <PendingButton
            pending={props.busy}
            testId="gateway-retry"
            label={props.t("gateways.retry")}
            pendingLabel={props.t("gateways.retrying")}
          />
          <button
            className="quiet"
            type="button"
            data-testid="gateway-back"
            disabled={props.busy}
            onClick={props.backToHost.onBack}
          >
            {named(props.t("gateways.backTo"), props.backToHost.label)}
          </button>
        </form>
      </main>
    );
  }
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
        <h1>{props.t("onboarding.title")}</h1>
        {props.saved && props.saved.connections.length > 0 ? (
          <SavedConnectionCards
            t={props.t}
            connections={props.saved.connections}
            active={props.saved.active}
            disabled={props.busy}
            onPick={props.saved.onPick}
          />
        ) : null}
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
                <SecretInput
                  t={props.t}
                  name={props.t("onboarding.password")}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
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
                onChange={(event) => props.setLocale(event.target.value as Locale)}
              >
                {LANGUAGES.map(({ locale, name }) => (
                  <option key={locale} value={locale} lang={locale}>
                    {name}
                  </option>
                ))}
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
        {props.backToHost ? (
          <button
            className="quiet"
            type="button"
            data-testid="gateway-back"
            disabled={props.busy}
            onClick={props.backToHost.onBack}
          >
            {props.t("gateways.backTo").replace("{name}", props.backToHost.label)}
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

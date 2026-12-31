import type { ReactNode } from "react";
import { releaseNotesUrl } from "../about/info";
import type { MessageKey } from "../i18n";
import {
  installAsksPassword,
  installsByHand,
  progressPercent,
  type UpdateFailure,
  type UpdatePhase,
} from "../updater/policy";
import { ConfirmDialog } from "./dialogs";
import { openExternal } from "./open-external";
import type { Updater } from "./useUpdater";

type T = (key: MessageKey) => string;

const FAILURE_TEXT: Record<UpdateFailure, MessageKey> = {
  network: "update.failedBody",
  signature: "update.failedSignature",
  permission: "update.failedPermission",
  unknown: "update.failedUnknown",
};

function withVersion(text: string, version: string): string {
  return text.replace("{version}", version);
}

function DownloadProgress(props: { received: number; total: number | null }) {
  const percent = progressPercent(props.received, props.total);
  return (
    <span className="update-progress" data-testid="update-progress">
      <progress max={100} value={percent ?? undefined} />
      {percent === null ? null : <small>{percent}%</small>}
    </span>
  );
}

/**
 * The sidebar card for a new version, in the same place and style as the
 * gateway news card, so it is seen without interrupting a conversation.
 */
export function UpdateCard(props: { t: T; updater: Updater }) {
  const { t, updater } = props;
  const { phase } = updater;
  if (!updater.showCard) return null;
  let title: string;
  let body: ReactNode;
  let actions: ReactNode = null;
  let dismissable = false;
  const byHand = installsByHand(updater.package);
  const passwordNote = installAsksPassword(updater.package) ? (
    <small className="update-card-note" data-testid="update-password-note">
      {t("update.passwordNote")}
    </small>
  ) : null;
  if (phase.kind === "available") {
    title = withVersion(t("update.availableTitle"), phase.version);
    body = (
      <>
        <span>{t(byHand ? "update.availableBodyApk" : "update.availableBody")}</span>
        {passwordNote}
      </>
    );
    dismissable = true;
    actions = (
      <>
        <button
          type="button"
          className="primary"
          data-testid="update-install"
          onClick={updater.install}
        >
          {t(byHand ? "update.download" : "update.install")}
        </button>
        <button
          type="button"
          className="quiet"
          data-testid="update-notes"
          onClick={() => void openExternal(releaseNotesUrl(phase.version))}
        >
          {t("update.whatsNew")}
        </button>
      </>
    );
  } else if (phase.kind === "downloading") {
    title = withVersion(t("update.downloading"), phase.version);
    body = (
      <>
        <DownloadProgress received={phase.received} total={phase.total} />
        {passwordNote}
      </>
    );
  } else if (phase.kind === "ready") {
    title = withVersion(t("update.readyTitle"), phase.version);
    body = <span>{t("update.readyBody")}</span>;
    actions = (
      <button
        type="button"
        className="primary"
        data-testid="update-restart"
        onClick={updater.restart}
      >
        {t("update.restart")}
      </button>
    );
  } else if (phase.kind === "failed" && phase.version) {
    const version = phase.version;
    title = withVersion(t("update.failedTitle"), version);
    body = (
      <>
        <span data-testid="update-failed-reason">{t(FAILURE_TEXT[phase.reason ?? "network"])}</span>
        {phase.detail ? (
          <details className="update-card-note" data-testid="update-error-detail">
            <summary>{t("update.failedDetails")}</summary>
            <code>{phase.detail}</code>
          </details>
        ) : null}
      </>
    );
    dismissable = true;
    actions = (
      <>
        <button
          type="button"
          className="primary"
          data-testid="update-retry"
          onClick={updater.install}
        >
          {t("update.retry")}
        </button>
        <button
          type="button"
          className="quiet"
          data-testid="update-manual"
          onClick={() => void openExternal(releaseNotesUrl(version))}
        >
          {t("update.downloadManually")}
        </button>
      </>
    );
  } else {
    return null;
  }
  return (
    <div className="gateway-news update-card" role="status" data-testid="update-card">
      <div className="update-card-text">
        <strong>{title}</strong>
        {body}
        {actions ? <div className="update-card-actions">{actions}</div> : null}
      </div>
      {dismissable ? (
        <button
          className="ghost"
          type="button"
          aria-label={phase.kind === "available" ? t("update.later") : t("update.dismiss")}
          title={phase.kind === "available" ? t("update.later") : t("update.dismiss")}
          data-testid="update-later"
          onClick={updater.later}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

/**
 * Asks before an update closes the app while a bot is still working: Restart
 * now everywhere, and Update on Windows, whose installer closes the app.
 */
export function UpdateConfirmDialog(props: { t: T; updater: Updater }) {
  const { t, updater } = props;
  const step = updater.confirm;
  if (!step) return null;
  const restart = step === "restart";
  return (
    <ConfirmDialog
      title={t(restart ? "update.busyRestartTitle" : "update.busyInstallTitle")}
      body={t("update.busyBody")}
      confirmLabel={t(restart ? "update.restartAnyway" : "update.installAnyway")}
      cancelLabel={t("update.notNow")}
      pendingLabel={t(restart ? "update.restarting" : "update.installAnyway")}
      slowText={t(restart ? "update.restarting" : "update.installAnyway")}
      errorFallback={t("update.restartFailed")}
      testId="confirm-update"
      onCancel={updater.cancelConfirm}
      onConfirm={updater.proceed}
    />
  );
}

function statusText(t: T, phase: UpdatePhase): string {
  switch (phase.kind) {
    case "checking":
      return t("about.updateChecking");
    case "current":
      return t("about.updateCurrent");
    case "available":
      return withVersion(t("update.availableTitle"), phase.version);
    case "downloading": {
      const percent = progressPercent(phase.received, phase.total);
      const text = withVersion(t("update.downloading"), phase.version);
      return percent === null ? text : `${text} ${percent}%`;
    }
    case "ready":
      return withVersion(t("update.readyTitle"), phase.version);
    case "failed":
      return phase.step === "install" && phase.version
        ? withVersion(t("update.failedTitle"), phase.version)
        : t("about.updateCheckFailed");
    default:
      return t("about.updateNotChecked");
  }
}

/** The Updates row and its one action, in the About dialog. */
export function UpdateStatus(props: { t: T; updater: Updater }) {
  const { t, updater } = props;
  const { phase } = updater;
  if (phase.kind === "unsupported") return null;
  let action: ReactNode;
  if (phase.kind === "available" || (phase.kind === "failed" && phase.step === "install")) {
    action = (
      <button
        type="button"
        className="primary"
        data-testid="about-update-install"
        onClick={updater.install}
      >
        {phase.kind === "available"
          ? t(installsByHand(updater.package) ? "update.download" : "update.install")
          : t("update.retry")}
      </button>
    );
  } else if (phase.kind === "ready") {
    action = (
      <button
        type="button"
        className="primary"
        data-testid="about-update-restart"
        onClick={updater.restart}
      >
        {t("update.restart")}
      </button>
    );
  } else {
    action = (
      <button
        type="button"
        className="quiet"
        data-testid="about-update-check"
        disabled={phase.kind === "checking" || phase.kind === "downloading"}
        onClick={updater.checkNow}
      >
        {t("about.updateCheck")}
      </button>
    );
  }
  return (
    <div className="about-update" data-testid="about-update">
      <div>
        <strong>{t("about.updates")}</strong>
        <span role="status" aria-live="polite" data-testid="about-update-status">
          {statusText(t, phase)}
        </span>
      </div>
      {action}
    </div>
  );
}

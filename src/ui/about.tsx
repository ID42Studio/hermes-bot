import { useEffect, useState } from "react";
import {
  aboutReport,
  detectPlatform,
  ISSUES_URL,
  LICENSE_URL,
  osName,
  parseGatewayStatus,
  releaseNotesUrl,
  REPO_URL,
  serverHost,
  type GatewayStatus,
} from "../about/info";
import { isTauri } from "../bridge/link";
import type { MessageKey } from "../i18n";
import { gatewayRest } from "../protocol/rest";
import { Wing } from "./app-shared";
import { ClipboardIcon, ExternalIcon } from "./icons";
import { Modal, ModalHead } from "./modal";
import { openExternal } from "./open-external";
import { UpdateStatus } from "./update-card";
import type { Updater } from "./useUpdater";

export interface AppVersion {
  app: string;
  tauri: string | null;
}

const BUILD_VERSION: AppVersion = { app: __APP_VERSION__, tauri: null };

/**
 * The version the running binary reports. The installed app asks Tauri, which
 * reads tauri.conf.json at build time; the browser preview uses package.json.
 * The release script keeps those two equal.
 */
export function useAppVersion(): AppVersion {
  const [version, setVersion] = useState(BUILD_VERSION);
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void import("@tauri-apps/api/app")
      .then(async ({ getVersion, getTauriVersion }) => {
        const [app, tauri] = await Promise.all([getVersion(), getTauriVersion()]);
        if (!cancelled) setVersion({ app, tauri });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return version;
}

type GatewayLoad = { state: "loading" } | { state: "done"; status: GatewayStatus | null };

function useGatewayStatus(serverUrl: string, connected: boolean): GatewayLoad {
  const [load, setLoad] = useState<GatewayLoad>({ state: "loading" });
  useEffect(() => {
    if (!connected || !serverUrl) {
      setLoad({ state: "done", status: null });
      return;
    }
    let cancelled = false;
    setLoad({ state: "loading" });
    gatewayRest(serverUrl, "GET", "/api/status")
      .then((body) => {
        if (!cancelled) setLoad({ state: "done", status: parseGatewayStatus(body) });
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: "done", status: null });
      });
    return () => {
      cancelled = true;
    };
  }, [serverUrl, connected]);
  return load;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Some webviews refuse the async clipboard. Fall back to a hidden field.
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    let copied: boolean;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    field.remove();
    return copied;
  }
}

export function About(props: {
  t: (key: MessageKey) => string;
  locale: string;
  serverUrl: string;
  /** The open gateway on a multi-gateway host. */
  gatewayName?: string;
  connected: boolean;
  /** The desktop app's updater. The Updates row is hidden without one. */
  updater?: Updater;
  onClose: () => void;
}) {
  const { t } = props;
  const version = useAppVersion();
  const gateway = useGatewayStatus(props.serverUrl, props.connected);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const platform = detectPlatform(
    typeof navigator === "undefined" ? "" : navigator.userAgent,
    isTauri(),
  );
  const devBuild = import.meta.env.DEV;
  const host = serverHost(props.serverUrl);
  const gatewayStatus = gateway.state === "done" ? gateway.status : null;
  const platformLabel = [
    osName(platform.os) || t("about.platformUnknown"),
    t(platform.shell === "app" ? "about.shellApp" : "about.shellBrowser"),
  ].join(" · ");

  useEffect(() => {
    if (copy === "idle") return;
    const timer = setTimeout(() => setCopy("idle"), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  const report = () =>
    aboutReport({
      appVersion: version.app,
      devBuild,
      tauriVersion: version.tauri,
      platform,
      gateway: gatewayStatus,
      locale: props.locale,
    });

  const links: { label: string; url: string; testId: string }[] = [
    { label: t("about.releaseNotes"), url: releaseNotesUrl(version.app), testId: "about-notes" },
    { label: t("about.repository"), url: REPO_URL, testId: "about-repo" },
    { label: t("about.reportIssue"), url: ISSUES_URL, testId: "about-issue" },
    { label: t("about.license"), url: LICENSE_URL, testId: "about-license" },
  ];

  return (
    <Modal labelledBy="about-title" testId="about" onClose={props.onClose}>
      <form className="about" onSubmit={(event) => event.preventDefault()}>
        <ModalHead
          id="about-title"
          title={t("about.title")}
          closeLabel={t("nav.close")}
          closeTestId="about-close"
          onClose={props.onClose}
        />
        <div className="about-hero">
          <Wing />
          <div>
            <strong>{t("app.name")}</strong>
            <span className="about-version" data-testid="about-version">
              {t("about.version").replace("{version}", version.app)}
              {devBuild ? <small> · {t("about.devBuild")}</small> : null}
            </span>
            <span className="about-owner">{t("about.legal")}</span>
          </div>
        </div>
        <dl className="about-facts">
          <div>
            <dt>{t("about.platform")}</dt>
            <dd data-testid="about-platform">{platformLabel}</dd>
          </div>
          {version.tauri ? (
            <div>
              <dt>{t("about.tauri")}</dt>
              <dd>{version.tauri}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t("about.gateway")}</dt>
            <dd data-testid="about-gateway" className={gatewayStatus ? undefined : "muted"}>
              {gateway.state === "loading"
                ? t("about.checking")
                : gatewayStatus
                  ? gatewayStatus.version +
                    (gatewayStatus.releaseDate ? ` · ${gatewayStatus.releaseDate}` : "")
                  : t("about.gatewayUnknown")}
            </dd>
          </div>
          {props.gatewayName ? (
            <div>
              <dt>{t("about.openGateway")}</dt>
              <dd data-testid="about-open-gateway">{props.gatewayName}</dd>
            </div>
          ) : null}
          {host ? (
            <div>
              <dt>{t("about.server")}</dt>
              <dd>{host}</dd>
            </div>
          ) : null}
        </dl>
        {props.updater ? <UpdateStatus t={t} updater={props.updater} /> : null}
        <ul className="about-links">
          {links.map((link) => (
            <li key={link.testId}>
              <a
                href={link.url}
                data-testid={link.testId}
                onClick={(event) => {
                  event.preventDefault();
                  void openExternal(link.url);
                }}
              >
                <span>{link.label}</span>
                <ExternalIcon />
              </a>
            </li>
          ))}
        </ul>
        <p className="note">{t("about.copyHint")}</p>
        <div className="choices">
          <span className="about-copied" role="status" aria-live="polite">
            {copy === "copied" ? t("about.copied") : copy === "failed" ? t("about.copyFailed") : ""}
          </span>
          <button
            type="button"
            className="quiet about-copy"
            data-testid="about-copy"
            onClick={() => {
              void copyText(report()).then((ok) => setCopy(ok ? "copied" : "failed"));
            }}
          >
            <ClipboardIcon />
            {t("about.copy")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

import { useState, type ReactNode } from "react";
import { EXAMPLE_SERVER_URL } from "../config";
import type { Locale, MessageKey } from "../i18n";
import { Modal } from "./modal";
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
import { AboutSection, useAppVersion } from "./about";
import type { Updater } from "./useUpdater";
import type { UpdatePhase } from "../updater/policy";
import { detectPlatform } from "../about/info";
import { keyLabels, SHORTCUTS } from "./shortcuts";
import { phoneApp } from "./phone-nav";
import type { HostGateways } from "../gateways";
import { findGateway } from "../gateways";
import { GatewaysSection } from "./gateways-ui";
import { ConnectionsSection } from "./connections-ui";
import type { ConnectionBook } from "../connections";
import { ChevronLeftIcon, ExternalIcon } from "./icons";
import { openExternal } from "./open-external";
import { AGENT_PAGES, agentPageUrl, type AgentPage } from "../agent-links";
import { hostOf } from "./app-shared";
import {
  aboutSummary,
  accountSummary,
  generalSummary,
  parentSection,
  type SettingsSection,
} from "./settings-sections";

export function Settings(props: {
  t: (key: MessageKey) => string;
  locale: Locale;
  setLocale: (locale: Locale) => void;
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
  /** For About: whether the gateway answers, and the open gateway's name. */
  connected: boolean;
  /** The desktop app's updater; About's Updates row and the row's note need it. */
  updater?: Updater;
  /**
   * Opens the Access tab of Edit bot for the open bot: its connectors,
   * passwords and MCP servers. Absent when no bot is open (a room).
   */
  onAccess?: () => void;
  /** Name of the open bot, for the Access row. */
  botName?: string;
  /** The section to open on; the list of sections by default. */
  initialSection?: SettingsSection;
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
  const { t } = props;
  const [section, setSection] = useState<SettingsSection>(props.initialSection ?? "home");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(props.serverUrl);
  const [user, setUser] = useState(props.username);
  const [theme, setTheme] = useTheme();
  const [providerBusy, setProviderBusy] = useState(false);
  const action = usePendingAction();
  const cloud = props.authMode === "oauth";
  const book = props.connections && props.connections.book.connections.length > 0;
  // With saved connections, the address and user belong to the connection:
  // signing out keeps them for the next sign-in, so the fields would repeat it.
  const accountFields = !book;
  const dirty = accountFields && (cloud ? server.trim() !== props.serverUrl.trim() : !!password);
  const busy = action.pending || providerBusy;
  const version = useAppVersion();
  const multiGateway = Boolean(props.gateways && props.gateways.others.length > 0);
  const gatewayName =
    multiGateway && props.gateways
      ? findGateway(props.gateways, props.gatewayRoute ?? "")?.label
      : undefined;
  const active = book
    ? props.connections?.book.connections.find((item) => item.id === props.connections?.book.active)
    : undefined;
  const host = hostOf(props.serverUrl);
  const who = cloud ? t("onboarding.modeCloud") : props.username;
  const close = () => {
    if (busy) return;
    props.onClose();
  };
  const parent = parentSection(section);
  const back = () => {
    if (busy) return;
    if (dirty) {
      setPassword("");
      setServer(props.serverUrl);
      setUser(props.username);
    }
    action.setError("");
    setSection(parent === "close" ? "home" : parent);
  };
  /** Escape and the backdrop: a section goes back to the list first. */
  const dismiss = () => {
    if (busy) return;
    if (parent === "close") close();
    else back();
  };
  const titles: Record<SettingsSection, string> = {
    home: t("settings.title"),
    general: t("settings.sectionGeneral"),
    account: t("settings.sectionAccount"),
    gateway: t("settings.sectionGateway"),
    agent: t("agentLinks.title"),
    about: t("settings.sectionAbout"),
    shortcuts: t("shortcuts.title"),
  };
  const update = updateNote(t, props.updater?.phase);
  const languageLabel =
    props.locale === "pt-BR"
      ? t("settings.langPt")
      : props.locale === "zh-CN"
        ? t("settings.langZh")
        : t("settings.langEn");
  const themeLabel =
    theme === "light"
      ? t("settings.themeLight")
      : theme === "dark"
        ? t("settings.themeDark")
        : t("settings.themeSystem");
  const showFooterSave = section === "account" && accountFields;

  let content: ReactNode;
  if (section === "home") {
    content = (
      <>
        <nav className="settings-nav" aria-label={t("settings.title")}>
          <SectionRow
            testId="settings-open-general"
            title={titles.general}
            summary={generalSummary({ language: languageLabel, theme: themeLabel })}
            onOpen={() => setSection("general")}
          />
          <SectionRow
            testId="settings-open-account"
            title={titles.account}
            summary={accountSummary({ connection: active?.name, who, host })}
            onOpen={() => setSection("account")}
          />
          <SectionRow
            testId="settings-open-gateway"
            title={titles.gateway}
            summary={
              multiGateway
                ? t("settings.sectionGatewayMany").replace("{name}", gatewayName ?? host)
                : t("settings.sectionGatewayHint")
            }
            onOpen={() => setSection("gateway")}
          />
        </nav>
        {props.onAccess ? (
          <nav className="settings-nav" aria-label={t("access.open")}>
            <SectionRow
              testId="settings-access"
              title={t("access.open")}
              summary={t("access.openHint").replace("{bot}", props.botName ?? "")}
              onOpen={props.onAccess}
            />
          </nav>
        ) : null}
        {props.serverUrl.trim() ? (
          <nav className="settings-nav" aria-label={t("agentLinks.title")}>
            <SectionRow
              testId="settings-open-agent"
              title={t("agentLinks.open")}
              summary={t("agentLinks.openHint")}
              onOpen={() => setSection("agent")}
            />
          </nav>
        ) : null}
        <nav className="settings-nav" aria-label={t("settings.about")}>
          <SectionRow
            testId="settings-about"
            title={t("about.open")}
            summary={aboutSummary({
              version: t("about.version").replace("{version}", version.app),
              available: update,
            })}
            badge={Boolean(update)}
            onOpen={() => setSection("about")}
          />
        </nav>
      </>
    );
  } else if (section === "general") {
    content = (
      <div className="settings-page" data-testid="settings-general">
        <div className="field">
          <span id="settings-language">{t("onboarding.language")}</span>
          <Segmented
            labelledBy="settings-language"
            value={props.locale}
            options={[
              { value: "pt-BR", label: t("settings.langPt") },
              { value: "en", label: t("settings.langEn") },
              { value: "zh-CN", label: t("settings.langZh") },
            ]}
            onChange={(value) => props.setLocale(value as Locale)}
          />
        </div>
        <div className="field">
          <span id="settings-theme-label">{t("settings.theme")}</span>
          <Segmented
            labelledBy="settings-theme-label"
            testId="settings-theme"
            value={theme}
            options={[
              { value: "system", label: t("settings.themeSystem") },
              { value: "light", label: t("settings.themeLight") },
              { value: "dark", label: t("settings.themeDark") },
            ]}
            onChange={(value) => setTheme(value as Theme)}
          />
        </div>
        <SwitchRow
          label={t("settings.notify")}
          checked={props.notifyEnabled}
          testId="settings-notify"
          onChange={props.onNotify}
        />
        <SwitchRow
          label={t("debug.enable")}
          checked={props.debugEnabled}
          onChange={props.onDebug}
        />
        {props.debugEnabled ? (
          <p className="note">
            {t("debug.hint")} {props.debugPath}
          </p>
        ) : null}
        <p className="note">{t("settings.preferencesNote")}</p>
        {phoneApp() ? null : (
          <nav className="settings-nav" aria-label={t("settings.shortcutsRow")}>
            <SectionRow
              testId="settings-open-shortcuts"
              title={t("settings.shortcutsRow")}
              summary={t("settings.shortcutsHint")}
              onOpen={() => setSection("shortcuts")}
            />
          </nav>
        )}
      </div>
    );
  } else if (section === "about") {
    content = (
      <AboutSection
        t={t}
        locale={props.locale}
        serverUrl={props.serverUrl}
        gatewayName={gatewayName}
        connected={props.connected}
        updater={props.updater}
      />
    );
  } else if (section === "shortcuts") {
    content = <ShortcutSheet t={t} />;
  } else if (section === "agent") {
    content = <AgentPages t={t} serverUrl={props.serverUrl} />;
  } else if (section === "gateway") {
    content = (
      <div className="settings-page" data-testid="settings-gateway">
        <ProviderConnection
          t={t}
          serverUrl={props.serverUrl}
          profile={props.profile}
          onBusy={setProviderBusy}
          gatewayName={gatewayName}
        />
        {multiGateway && props.gateways ? (
          <GatewaysSection
            t={t}
            list={props.gateways}
            current={props.gatewayRoute ?? ""}
            disabled={busy}
            onSwitch={(id) => props.onSwitchGateway?.(id)}
          />
        ) : null}
      </div>
    );
  } else {
    content = (
      <div className="settings-page" data-testid="settings-account">
        {book && props.connections ? (
          <>
            <section className="connections-section">
              <div className="connections-head">
                <h3>{t("settings.account")}</h3>
              </div>
              <div className="settings-signed-in" data-testid="settings-signed-in">
                <span>
                  <strong>{cloud ? t("onboarding.modeCloud") : props.username}</strong>
                  <small>{host}</small>
                </span>
                {cloud ? (
                  <button
                    type="button"
                    className="quiet small"
                    data-testid="settings-cloud-again"
                    disabled={busy}
                    onClick={() =>
                      void action.run(async () => {
                        const result = await props.onCloudSignIn(props.serverUrl);
                        if (result === "cancelled") action.finish();
                      }, t("error.http"))
                    }
                  >
                    {t("settings.cloudAgain")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="quiet small"
                  data-testid="settings-sign-out"
                  disabled={busy}
                  onClick={props.connections.onSignOut}
                >
                  {t("nav.logout")}
                </button>
              </div>
              <p className="note">{t("settings.accountChange")}</p>
            </section>
            <ConnectionsSection
              t={t}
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
          </>
        ) : cloud ? (
          <>
            <label>
              {t("onboarding.dashboard")}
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
            <InsecureServerNote t={t} serverUrl={server} message="onboarding.insecureCloud" />
            <p className="note">{t("settings.cloudNote")}</p>
          </>
        ) : (
          <>
            <label>
              {t("onboarding.server")}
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
            <InsecureServerNote t={t} serverUrl={server} />
            <label>
              {t("onboarding.username")}
              <input
                value={user}
                data-testid="settings-username"
                onChange={(event) => setUser(event.target.value)}
                required
              />
            </label>
            <label>
              {t("onboarding.password")}
              <input
                value={password}
                data-testid="settings-password"
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                autoComplete="current-password"
              />
            </label>
            <p className="note">{t("settings.accountNote")}</p>
          </>
        )}
      </div>
    );
  }

  return (
    <Modal
      labelledBy="settings-title"
      testId="settings"
      className="settings-modal"
      closeOnBackdrop={!dirty && !busy}
      locked={busy}
      onClose={dismiss}
    >
      <form
        data-section={section}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !showFooterSave) return;
          if (cloud) {
            void action.run(async () => {
              const result = await props.onCloudSignIn(server.trim());
              if (result === "cancelled") action.finish();
            }, t("error.http"));
            return;
          }
          if (!password) return;
          void action.run(
            () => props.onSave({ serverUrl: server.trim(), username: user.trim(), password }),
            t("error.http"),
          );
        }}
      >
        <header className="sheet-head settings-head">
          {section === "home" ? null : (
            <div className="settings-backrow">
              <button
                type="button"
                className="ghost panel-back"
                data-testid="settings-back"
                disabled={busy}
                onClick={back}
              >
                <ChevronLeftIcon />
                <span>{parent === "close" ? titles.home : titles[parent]}</span>
              </button>
            </div>
          )}
          <h2 id="settings-title">{titles[section]}</h2>
          <button
            type="button"
            className="ghost modal-close"
            aria-label={t("nav.close")}
            title={t("nav.close")}
            data-testid="settings-close"
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </header>
        <LockedFields locked={busy}>{content}</LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={t("pending.slowSaveSettings")} />
        {showFooterSave ? (
          <div className="choices">
            <button className="quiet" type="button" disabled={busy} onClick={back}>
              {dirty ? t("nav.cancel") : t("panel.back")}
            </button>
            <PendingButton
              pending={action.pending}
              disabled={cloud ? !server.trim() : !password}
              label={cloud ? t("settings.cloudAgain") : t("settings.save")}
              pendingLabel={t("pending.saving")}
              testId="settings-save"
            />
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

/**
 * The About row's note while an update waits: available, downloading or
 * installed. Hidden with "Later" on the sidebar card, it still shows here.
 */
function updateNote(
  t: (key: MessageKey) => string,
  phase: UpdatePhase | undefined,
): string | undefined {
  if (!phase) return undefined;
  if (phase.kind === "available")
    return t("settings.updateAvailable").replace("{version}", phase.version);
  if (phase.kind === "downloading")
    return t("settings.updateDownloading").replace("{version}", phase.version);
  if (phase.kind === "ready") return t("settings.updateReady").replace("{version}", phase.version);
  return undefined;
}

/** Settings > General > Keyboard shortcuts, also on Ctrl+/. */
function ShortcutSheet(props: { t: (key: MessageKey) => string }) {
  const { t } = props;
  const mac =
    detectPlatform(typeof navigator === "undefined" ? "" : navigator.userAgent, false).os ===
    "macos";
  return (
    <div className="settings-page shortcut-sheet" data-testid="settings-shortcuts">
      {SHORTCUTS.map((group) => (
        <section key={group.group} aria-labelledby={`shortcuts-${group.group}`}>
          <h3 id={`shortcuts-${group.group}`}>{t(group.group)}</h3>
          <dl>
            {group.items.map((item) => (
              <div key={item.label}>
                <dt>{t(item.label)}</dt>
                <dd>
                  {keyLabels(item.keys, mac).map((key, index) => (
                    <kbd key={index}>{key}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

const AGENT_PAGE_TEXT: Record<AgentPage, { title: MessageKey; hint: MessageKey }> = {
  plugins: { title: "agentLinks.plugins", hint: "agentLinks.pluginsHint" },
  market: { title: "agentLinks.market", hint: "agentLinks.marketHint" },
  messaging: { title: "agentLinks.messaging", hint: "agentLinks.messagingHint" },
  safety: { title: "agentLinks.safety", hint: "agentLinks.safetyHint" },
  server: { title: "agentLinks.server", hint: "agentLinks.serverHint" },
  backup: { title: "agentLinks.backup", hint: "agentLinks.backupHint" },
  billing: { title: "agentLinks.billing", hint: "agentLinks.billingHint" },
};

/**
 * Settings > Open in Hermes: the administration the Bot leaves to the Hermes
 * Agent web app. Each row opens its page there, in the system browser.
 */
function AgentPages(props: { t: (key: MessageKey) => string; serverUrl: string }) {
  const { t } = props;
  return (
    <div className="settings-page" data-testid="settings-agent">
      <p className="note">{t("agentLinks.note")}</p>
      <nav className="settings-nav" aria-label={t("agentLinks.title")}>
        {AGENT_PAGES.map((page) => {
          const url = agentPageUrl(props.serverUrl, page);
          return (
            <SectionRow
              key={page}
              testId={`settings-agent-${page}`}
              title={t(AGENT_PAGE_TEXT[page].title)}
              summary={t(AGENT_PAGE_TEXT[page].hint)}
              external
              label={t("agentLinks.opensInBrowser")}
              onOpen={() => {
                if (url) void openExternal(url).catch(() => undefined);
              }}
            />
          );
        })}
      </nav>
    </div>
  );
}

/** One row of the Settings list: a section, the bot's access, or a page in the Hermes Agent. */
function SectionRow(props: {
  testId: string;
  title: string;
  summary: string;
  /** An accent dot, as on the update card, for something new. */
  badge?: boolean;
  /** Opens outside the app: an external-link mark instead of the chevron. */
  external?: boolean;
  /** Extra words for screen readers, such as "opens in the browser". */
  label?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="settings-nav-row"
      data-testid={props.testId}
      aria-label={props.label ? `${props.title}, ${props.label}` : undefined}
      onClick={props.onOpen}
    >
      <span>
        <strong>{props.title}</strong>
        <small>{props.summary}</small>
      </span>
      <span className="settings-nav-go">
        {props.badge ? <i className="unread-dot" aria-hidden="true" /> : null}
        {props.external ? <ExternalIcon /> : <span aria-hidden="true">›</span>}
      </span>
    </button>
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

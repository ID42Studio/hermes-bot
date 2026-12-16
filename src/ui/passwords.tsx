import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import { isMethodNotFound } from "../protocol/frames";
import { modalErrorText } from "../bots/edit-dialog";
import {
  EMPTY_LOGIN,
  IDENTIFIER_TYPES,
  isLocal,
  loginFormFor,
  loginProblem,
  managerSources,
  managerState,
  matchesQuery,
  siteOf,
  vaultApi,
  type IdentifierType,
  type LoginForm,
  type VaultItem,
  type VaultRequest,
  type VaultSource,
} from "../vault/vault";
import { labelFor } from "./app-shared";
import { ConfirmDialog } from "./dialogs";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import type { ProfileRow } from "./useChat";

type T = (key: MessageKey) => string;

type Load =
  | { state: "loading" }
  | { state: "offline" }
  | { state: "unsupported" }
  | { state: "failed"; error: string }
  | { state: "ready"; items: VaultItem[]; sources: VaultSource[] };

type View =
  | { kind: "list" }
  | { kind: "login"; editing: VaultItem | null }
  | { kind: "unlock"; source: VaultSource };

function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, value), text);
}

/**
 * Settings > Passwords & Logins: the saved sign-ins of one bot on the open
 * gateway. Each Hermes profile keeps its own vault, so the window works on one
 * bot at a time and starts on the bot that is open. Passwords never come back
 * from the gateway; a password typed here goes out in one call and is dropped.
 */
export function PasswordsWindow(props: {
  t: T;
  request: VaultRequest;
  connected: boolean;
  /** Name of the open gateway. */
  gatewayName: string;
  profiles: ProfileRow[];
  profile: string;
  onClose: () => void;
}) {
  const { t } = props;
  const [profile, setProfile] = useState(props.profile);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [view, setView] = useState<View>({ kind: "list" });
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<VaultItem | null>(null);
  const [busy, setBusy] = useState(false);
  const manager = usePendingAction();
  const tRef = useRef(t);
  tRef.current = t;
  const requestRef = useRef(props.request);
  requestRef.current = props.request;
  const generation = useRef(0);

  const api = useCallback(
    () => vaultApi((method, params) => requestRef.current(method, params), profile),
    [profile],
  );

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    if (!props.connected) {
      setLoad({ state: "offline" });
      return;
    }
    setLoad((current) => (current.state === "ready" ? current : { state: "loading" }));
    try {
      const calls = api();
      const [items, sources] = await Promise.all([
        calls.list(),
        calls.sources().catch(() => [] as VaultSource[]),
      ]);
      if (mine === generation.current) setLoad({ state: "ready", items, sources });
    } catch (failure) {
      if (mine !== generation.current) return;
      if (isMethodNotFound(failure)) setLoad({ state: "unsupported" });
      else setLoad({ state: "failed", error: modalErrorText(failure, tRef.current) });
    }
  }, [api, props.connected]);

  useEffect(() => {
    setLoad({ state: "loading" });
    setView({ kind: "list" });
    setQuery("");
    void reload();
  }, [reload]);

  const locked = busy || manager.pending;
  const botName = (() => {
    const row = props.profiles.find((item) => item.name === profile);
    return row ? labelFor(row) : profile;
  })();
  const close = () => {
    if (locked) return;
    if (view.kind !== "list") {
      setView({ kind: "list" });
      return;
    }
    props.onClose();
  };

  async function managerAction(work: () => Promise<void>) {
    const done = await manager.run(work, t("passwords.managerFailed"), {
      describe: (failure) => modalErrorText(failure, t),
    });
    if (done) {
      manager.finish();
      await reload();
    }
  }

  return (
    <>
      <Modal
        labelledBy="passwords-title"
        testId="passwords"
        className="passwords-modal"
        closeOnBackdrop={view.kind === "list" && !locked}
        locked={locked}
        onClose={close}
      >
        {view.kind === "login" ? (
          <LoginEditor
            t={t}
            editing={view.editing}
            gatewayName={props.gatewayName}
            botName={botName}
            onBusy={setBusy}
            onCancel={() => setView({ kind: "list" })}
            onSave={async (form) => {
              await api().saveLogin(form, view.editing);
              setView({ kind: "list" });
              await reload();
            }}
          />
        ) : view.kind === "unlock" ? (
          <UnlockManager
            t={t}
            source={view.source}
            onBusy={setBusy}
            onCancel={() => setView({ kind: "list" })}
            onUnlock={async (password) => {
              await api().unlock(view.source.name, password);
              setView({ kind: "list" });
              await reload();
            }}
          />
        ) : (
          <form className="passwords" onSubmit={(event) => event.preventDefault()}>
            <ModalHead
              id="passwords-title"
              title={t("passwords.title")}
              closeLabel={t("nav.close")}
              closeTestId="passwords-close"
              closeDisabled={locked}
              onClose={close}
            />
            <p className="note">{t("passwords.lead")}</p>
            <div className="passwords-scope">
              <div className="passwords-scope-row">
                <span>{t("passwords.gateway")}</span>
                <strong data-testid="passwords-gateway">{props.gatewayName}</strong>
              </div>
              {props.profiles.length > 1 ? (
                <label className="passwords-scope-row">
                  <span>{t("passwords.bot")}</span>
                  <select
                    data-testid="passwords-bot"
                    value={profile}
                    disabled={locked}
                    onChange={(event) => setProfile(event.target.value)}
                  >
                    {props.profiles.map((row) => (
                      <option key={row.name} value={row.name}>
                        {labelFor(row)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="passwords-scope-row">
                  <span>{t("passwords.bot")}</span>
                  <strong>{botName}</strong>
                </div>
              )}
              <small>{t("passwords.botNote")}</small>
            </div>
            <PasswordsBody
              t={t}
              load={load}
              query={query}
              setQuery={setQuery}
              locked={locked}
              onRetry={() => {
                setLoad({ state: "loading" });
                void reload();
              }}
              onAdd={() => setView({ kind: "login", editing: null })}
              onEdit={(item) => setView({ kind: "login", editing: item })}
              onRemove={setRemoving}
            />
            {load.state === "ready" && managerSources(load.sources).length > 0 ? (
              <section className="passwords-managers" data-testid="passwords-managers">
                <h3 className="form-section">{t("passwords.managers")}</h3>
                <ul className="gateway-list">
                  {managerSources(load.sources).map((source) => (
                    <ManagerRow
                      key={source.name}
                      t={t}
                      source={source}
                      disabled={locked}
                      onUnlock={() => {
                        manager.setError("");
                        setView({ kind: "unlock", source });
                      }}
                      onLock={() => void managerAction(() => api().lock(source.name))}
                      onToggle={(enabled) =>
                        void managerAction(() => api().setSource(source.name, enabled))
                      }
                    />
                  ))}
                </ul>
                <p className="note">{t("passwords.managersNote")}</p>
                <FormError text={manager.error} testId="passwords-manager-error" />
              </section>
            ) : null}
            <div className="choices">
              <button type="button" className="quiet" disabled={locked} onClick={close}>
                {t("nav.close")}
              </button>
            </div>
          </form>
        )}
      </Modal>
      {removing ? (
        <ConfirmDialog
          title={fill(t("passwords.removeTitle"), { name: removing.label })}
          body={fill(t("passwords.removeBody"), {
            site: siteOf(removing.origin) || removing.label,
          })}
          confirmLabel={t("passwords.remove")}
          cancelLabel={t("nav.cancel")}
          pendingLabel={t("passwords.removing")}
          slowText={t("passwords.removing")}
          errorFallback={t("passwords.removeFailed")}
          danger
          testId="passwords-confirm-remove"
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            await api().remove(removing.id);
            setRemoving(null);
            await reload();
          }}
        />
      ) : null}
    </>
  );
}

function PasswordsBody(props: {
  t: T;
  load: Load;
  query: string;
  setQuery: (value: string) => void;
  locked: boolean;
  onRetry: () => void;
  onAdd: () => void;
  onEdit: (item: VaultItem) => void;
  onRemove: (item: VaultItem) => void;
}) {
  const { t, load } = props;
  if (load.state === "loading") {
    return (
      <p className="note" role="status" data-testid="passwords-loading">
        {t("passwords.loading")}
      </p>
    );
  }
  if (load.state === "offline") {
    return (
      <p className="note" data-testid="passwords-offline">
        {t("passwords.offline")}
      </p>
    );
  }
  if (load.state === "unsupported") {
    return (
      <p className="note passwords-unsupported" data-testid="passwords-unsupported">
        {t("passwords.unsupported")}
      </p>
    );
  }
  if (load.state === "failed") {
    return (
      <div className="passwords-failed">
        <FormError text={`${t("passwords.loadFailed")} ${load.error}`} testId="passwords-error" />
        <button type="button" className="quiet" onClick={props.onRetry}>
          {t("passwords.retry")}
        </button>
      </div>
    );
  }
  const shown = load.items.filter((item) => matchesQuery(item, props.query));
  return (
    <section className="passwords-list" data-testid="passwords-list">
      <div className="passwords-toolbar">
        {load.items.length > 4 ? (
          <input
            type="search"
            className="passwords-search"
            placeholder={t("passwords.search")}
            aria-label={t("passwords.search")}
            data-testid="passwords-search"
            value={props.query}
            onChange={(event) => props.setQuery(event.target.value)}
          />
        ) : (
          <span className="passwords-count">
            {load.items.length > 0
              ? fill(t("passwords.count"), { count: String(load.items.length) })
              : ""}
          </span>
        )}
        <button
          type="button"
          className="primary small"
          data-testid="passwords-add"
          disabled={props.locked}
          onClick={props.onAdd}
        >
          {t("passwords.add")}
        </button>
      </div>
      {load.items.length === 0 ? (
        <p className="note" data-testid="passwords-empty">
          {t("passwords.empty")}
        </p>
      ) : shown.length === 0 ? (
        <p className="note">{t("passwords.noMatch")}</p>
      ) : (
        <ul className="gateway-list">
          {shown.map((item) => (
            <ItemRow
              key={`${item.backend}:${item.id}`}
              t={t}
              item={item}
              sourceName={sourceName(load.sources, item.backend)}
              disabled={props.locked}
              onEdit={() => props.onEdit(item)}
              onRemove={() => props.onRemove(item)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function sourceName(sources: VaultSource[], backend: string): string {
  return sources.find((source) => source.name === backend)?.displayName ?? backend;
}

function ItemRow(props: {
  t: T;
  item: VaultItem;
  sourceName: string;
  disabled: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t, item } = props;
  const site = siteOf(item.origin);
  const detail = [item.kind === "login" ? item.identifier : t(`passwords.kind.${item.kind}`), site]
    .filter(Boolean)
    .join(" · ");
  const local = isLocal(item);
  return (
    <li className="gateway-row passwords-item" data-testid={`passwords-item-${item.id}`}>
      <span className="passwords-icon" aria-hidden="true">
        {(site.replace(/^www\./, "") || item.label).slice(0, 1).toUpperCase()}
      </span>
      <span className="gateway-text">
        <strong>
          {item.label}
          {item.hasOtp ? (
            <span className="gateway-badge passwords-otp">{t("passwords.otpBadge")}</span>
          ) : null}
        </strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      {local ? (
        <span className="passwords-actions">
          {item.kind === "login" ? (
            <button
              type="button"
              className="quiet small"
              disabled={props.disabled}
              aria-label={fill(t("passwords.editLabel"), { name: item.label })}
              data-testid={`passwords-edit-${item.id}`}
              onClick={props.onEdit}
            >
              {t("passwords.edit")}
            </button>
          ) : null}
          <button
            type="button"
            className="quiet small danger-text"
            disabled={props.disabled}
            aria-label={fill(t("passwords.removeLabel"), { name: item.label })}
            data-testid={`passwords-remove-${item.id}`}
            onClick={props.onRemove}
          >
            {t("passwords.remove")}
          </button>
        </span>
      ) : (
        <span className="gateway-badge">
          {fill(t("passwords.fromSource"), { name: props.sourceName })}
        </span>
      )}
    </li>
  );
}

function ManagerRow(props: {
  t: T;
  source: VaultSource;
  disabled: boolean;
  onUnlock: () => void;
  onLock: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const { t, source } = props;
  const state = managerState(source);
  return (
    <li className="gateway-row" data-testid={`passwords-manager-${source.name}`}>
      <span className="gateway-text">
        <strong>{source.displayName}</strong>
        <small>{t(`passwords.manager.${state}`)}</small>
      </span>
      {state === "locked" ? (
        <button
          type="button"
          className="quiet small"
          disabled={props.disabled}
          data-testid={`passwords-unlock-${source.name}`}
          onClick={props.onUnlock}
        >
          {t("passwords.unlock")}
        </button>
      ) : null}
      {state === "unlocked" ? (
        <button
          type="button"
          className="quiet small"
          disabled={props.disabled}
          data-testid={`passwords-lock-${source.name}`}
          onClick={props.onLock}
        >
          {t("passwords.lock")}
        </button>
      ) : null}
      {state !== "missing" ? (
        <button
          type="button"
          className="quiet small"
          disabled={props.disabled}
          data-testid={`passwords-toggle-${source.name}`}
          onClick={() => props.onToggle(!source.enabled)}
        >
          {source.enabled ? t("passwords.turnOff") : t("passwords.turnOn")}
        </button>
      ) : null}
    </li>
  );
}

function LoginEditor(props: {
  t: T;
  editing: VaultItem | null;
  gatewayName: string;
  botName: string;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSave: (form: LoginForm) => Promise<void>;
}) {
  const { t, editing } = props;
  const [form, setForm] = useState<LoginForm>(() =>
    editing ? loginFormFor(editing) : { ...EMPTY_LOGIN },
  );
  const [problem, setProblem] = useState("");
  const action = usePendingAction();
  const onBusy = props.onBusy;
  useEffect(() => {
    onBusy(action.pending);
    return () => onBusy(false);
  }, [action.pending, onBusy]);
  const set = (patch: Partial<LoginForm>) => setForm((current) => ({ ...current, ...patch }));
  const cancel = () => {
    if (!action.pending) props.onCancel();
  };
  return (
    <form
      autoComplete="off"
      data-testid="passwords-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (action.pending) return;
        const found = loginProblem(form, Boolean(editing));
        setProblem(found ? t(`passwords.problem.${found}`) : "");
        if (found) return;
        void action
          .run(() => props.onSave(form), t("passwords.saveFailed"), {
            describe: (failure) => modalErrorText(failure, t),
          })
          .then((done) => {
            if (done) setForm({ ...EMPTY_LOGIN });
          });
      }}
    >
      <ModalHead
        id="passwords-title"
        title={editing ? t("passwords.editTitle") : t("passwords.addTitle")}
        closeLabel={t("nav.close")}
        closeTestId="passwords-form-close"
        closeDisabled={action.pending}
        onClose={cancel}
      />
      <p className="note">
        {fill(t("passwords.formLead"), { name: props.gatewayName, bot: props.botName })}
      </p>
      <LockedFields locked={action.pending}>
        <label>
          {t("passwords.site")}
          <input
            value={form.origin}
            placeholder={t("passwords.sitePlaceholder")}
            data-testid="passwords-origin"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            onChange={(event) => set({ origin: event.target.value })}
          />
        </label>
        <p className="note">{t("passwords.siteNote")}</p>
        <label>
          {t("passwords.label")}
          <input
            value={form.label}
            placeholder={t("passwords.labelPlaceholder")}
            data-testid="passwords-label"
            onChange={(event) => set({ label: event.target.value })}
          />
        </label>
        <label>
          {t("passwords.identifierType")}
          <select
            value={form.identifierType}
            data-testid="passwords-identifier-type"
            onChange={(event) => set({ identifierType: event.target.value as IdentifierType })}
          >
            {IDENTIFIER_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`passwords.identifierType.${type}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("passwords.identifier")}
          <input
            value={form.identifier}
            data-testid="passwords-identifier"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => set({ identifier: event.target.value })}
          />
        </label>
        <label>
          {t("passwords.password")}
          <input
            type="password"
            value={form.password}
            placeholder={editing ? t("passwords.keepPlaceholder") : ""}
            data-testid="passwords-password"
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => set({ password: event.target.value })}
          />
        </label>
        <label>
          {t("passwords.otp")}
          <input
            type="password"
            value={form.otpSecret}
            placeholder={
              editing?.hasOtp ? t("passwords.keepPlaceholder") : t("passwords.otpPlaceholder")
            }
            data-testid="passwords-otp"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => set({ otpSecret: event.target.value })}
          />
        </label>
        <p className="note">{t("passwords.otpNote")}</p>
      </LockedFields>
      <FormError text={problem || action.error} testId="passwords-form-error" />
      <PendingNote show={action.slow} text={t("passwords.slowSave")} />
      <div className="choices">
        <button type="button" className="quiet" disabled={action.pending} onClick={cancel}>
          {t("nav.cancel")}
        </button>
        <PendingButton
          pending={action.pending}
          label={t("passwords.save")}
          pendingLabel={t("passwords.saving")}
          testId="passwords-save"
        />
      </div>
    </form>
  );
}

function UnlockManager(props: {
  t: T;
  source: VaultSource;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onUnlock: (password: string) => Promise<void>;
}) {
  const { t, source } = props;
  const [password, setPassword] = useState("");
  const action = usePendingAction();
  const onBusy = props.onBusy;
  useEffect(() => {
    onBusy(action.pending);
    return () => onBusy(false);
  }, [action.pending, onBusy]);
  const cancel = () => {
    if (!action.pending) props.onCancel();
  };
  return (
    <form
      autoComplete="off"
      data-testid="passwords-unlock-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (action.pending || !password) return;
        void action
          .run(() => props.onUnlock(password), t("passwords.managerFailed"), {
            describe: (failure) => modalErrorText(failure, t),
          })
          .then(() => setPassword(""));
      }}
    >
      <ModalHead
        id="passwords-title"
        title={fill(t("passwords.unlockTitle"), { name: source.displayName })}
        closeLabel={t("nav.close")}
        closeDisabled={action.pending}
        onClose={cancel}
      />
      <p className="note">{fill(t("passwords.unlockLead"), { name: source.displayName })}</p>
      <LockedFields locked={action.pending}>
        <label>
          {t("passwords.masterPassword")}
          <input
            type="password"
            value={password}
            data-testid="passwords-master"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      </LockedFields>
      <FormError text={action.error} testId="passwords-unlock-error" />
      <div className="choices">
        <button type="button" className="quiet" disabled={action.pending} onClick={cancel}>
          {t("nav.cancel")}
        </button>
        <PendingButton
          pending={action.pending}
          disabled={!password}
          label={t("passwords.unlock")}
          pendingLabel={t("passwords.unlocking")}
          testId="passwords-unlock-submit"
        />
      </div>
    </form>
  );
}

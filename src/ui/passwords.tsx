import { useCallback, useEffect, useId, useRef, useState } from "react";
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
  normalizeOrigin,
  siteOf,
  vaultApi,
  type IdentifierType,
  type LoginForm,
  type VaultItem,
  type VaultRequest,
  type VaultSource,
} from "../vault/vault";
import { ConfirmDialog } from "./dialogs";
import {
  AccessSection,
  AccessSubHead,
  IntegrationRow,
  LetterMark,
  type RowAction,
  type StatusTone,
} from "./integration-row";
import type { MenuItem } from "./menu";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import { SecretInput } from "./secret-input";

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
 * Edit bot > Access > Passwords & Logins: the saved sign-ins of this bot on
 * the open gateway. Each Hermes profile keeps its own vault. Passwords never
 * come back from the gateway; a password typed here goes out in one call and
 * is dropped. The login form and the unlock open in place of the list.
 */
export function PasswordsSection(props: {
  t: T;
  request: VaultRequest;
  connected: boolean;
  /** Name of the open gateway. */
  gatewayName: string;
  profile: string;
  botName: string;
  /** Told when a child screen opens or closes, so the tab can show it alone. */
  onFocus?: (open: boolean) => void;
}) {
  const { t, profile, botName } = props;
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
  const focusRef = useRef(props.onFocus);
  focusRef.current = props.onFocus;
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

  const childOpen = view.kind !== "list";
  useEffect(() => {
    focusRef.current?.(childOpen);
  }, [childOpen]);
  useEffect(() => () => focusRef.current?.(false), []);

  const locked = busy || manager.pending;

  async function managerAction(work: () => Promise<void>) {
    const done = await manager.run(work, t("passwords.managerFailed"), {
      describe: (failure) => modalErrorText(failure, t),
    });
    if (done) {
      manager.finish();
      await reload();
    }
  }

  const managers = load.state === "ready" ? managerSources(load.sources) : [];
  let body;
  if (view.kind === "login") {
    body = (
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
    );
  } else if (view.kind === "unlock") {
    body = (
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
    );
  } else {
    body = (
      <AccessSection
        title={t("passwords.title")}
        testId="passwords"
        add={
          load.state === "ready"
            ? {
                label: t("passwords.add"),
                testId: "passwords-add",
                disabled: locked,
                onClick: () => setView({ kind: "login", editing: null }),
              }
            : null
        }
      >
        <p className="note access-lead">{t("passwords.lead")}</p>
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
          onEdit={(item) => setView({ kind: "login", editing: item })}
          onRemove={setRemoving}
        />
        {managers.length > 0 ? (
          <div className="access-list-wrap" data-testid="passwords-managers">
            <h4 className="access-subtitle">{t("passwords.managers")}</h4>
            <ul className="access-list">
              {managers.map((source) => (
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
          </div>
        ) : null}
      </AccessSection>
    );
  }

  return (
    <>
      {body}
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
      <p className="note access-unsupported" data-testid="passwords-unsupported">
        {t("passwords.unsupported")}
      </p>
    );
  }
  if (load.state === "failed") {
    return (
      <div className="access-failed">
        <FormError text={`${t("passwords.loadFailed")} ${load.error}`} testId="passwords-error" />
        <button type="button" className="quiet" onClick={props.onRetry}>
          {t("passwords.retry")}
        </button>
      </div>
    );
  }
  const shown = load.items.filter((item) => matchesQuery(item, props.query));
  return (
    <div className="access-list-wrap" data-testid="passwords-list">
      {load.items.length > 4 ? (
        <input
          type="search"
          className="access-search"
          placeholder={t("passwords.search")}
          aria-label={t("passwords.search")}
          data-testid="passwords-search"
          value={props.query}
          onChange={(event) => props.setQuery(event.target.value)}
        />
      ) : null}
      {load.items.length === 0 ? (
        <p className="note" data-testid="passwords-empty">
          {t("passwords.empty")}
        </p>
      ) : shown.length === 0 ? (
        <p className="note">{t("passwords.noMatch")}</p>
      ) : (
        <ul className="access-list">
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
    </div>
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
  const items: MenuItem[] = [];
  if (local && item.kind === "login") {
    items.push({
      label: t("passwords.edit"),
      testId: `passwords-edit-${item.id}`,
      onSelect: props.onEdit,
    });
  }
  if (local) {
    items.push({
      label: t("passwords.remove"),
      danger: true,
      testId: `passwords-remove-${item.id}`,
      onSelect: props.onRemove,
    });
  }
  return (
    <IntegrationRow
      testId={`passwords-item-${item.id}`}
      mark={<LetterMark name={site.replace(/^www\./, "") || item.label} />}
      title={item.label}
      status={
        local
          ? undefined
          : { tone: "neutral", label: fill(t("passwords.fromSource"), { name: props.sourceName }) }
      }
      tags={item.hasOtp ? <span className="access-tag">{t("passwords.otpBadge")}</span> : null}
      detail={detail || undefined}
      menu={{
        label: fill(t("access.moreFor"), { name: item.label }),
        testId: `passwords-more-${item.id}`,
        disabled: props.disabled,
        items,
      }}
    />
  );
}

const MANAGER_TONE: Record<ReturnType<typeof managerState>, StatusTone> = {
  locked: "warn",
  unlocked: "ok",
  off: "off",
  missing: "error",
};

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
  const action: RowAction | null =
    state === "locked"
      ? {
          label: t("passwords.unlock"),
          testId: `passwords-unlock-${source.name}`,
          disabled: props.disabled,
          onClick: props.onUnlock,
        }
      : state === "unlocked"
        ? {
            label: t("passwords.lock"),
            testId: `passwords-lock-${source.name}`,
            disabled: props.disabled,
            onClick: props.onLock,
          }
        : null;
  return (
    <IntegrationRow
      testId={`passwords-manager-${source.name}`}
      mark={<LetterMark name={source.displayName} />}
      title={source.displayName}
      dimmed={state === "off"}
      status={{ tone: MANAGER_TONE[state] ?? "neutral", label: t(`passwords.manager.${state}`) }}
      action={action}
      menu={{
        label: fill(t("access.moreFor"), { name: source.displayName }),
        testId: `passwords-manager-more-${source.name}`,
        disabled: props.disabled,
        items:
          state === "missing"
            ? []
            : [
                {
                  label: source.enabled ? t("passwords.turnOff") : t("passwords.turnOn"),
                  testId: `passwords-toggle-${source.name}`,
                  onSelect: () => props.onToggle(!source.enabled),
                },
              ],
      }}
    />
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
  const siteNoteId = useId();
  const savedOrigin = normalizeOrigin(form.origin);
  const set = (patch: Partial<LoginForm>) => setForm((current) => ({ ...current, ...patch }));
  const cancel = () => {
    if (!action.pending) props.onCancel();
  };
  return (
    <form
      className="access-child"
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
      <AccessSubHead
        title={editing ? t("passwords.editTitle") : t("passwords.addTitle")}
        backLabel={t("passwords.title")}
        testId="passwords-form-close"
        disabled={action.pending}
        onBack={cancel}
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
            aria-describedby={siteNoteId}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            onChange={(event) => set({ origin: event.target.value })}
          />
        </label>
        <p className="note" id={siteNoteId} data-testid="passwords-site-note">
          {savedOrigin
            ? fill(t("passwords.siteSavedAs"), { origin: savedOrigin })
            : t("passwords.siteNote")}
        </p>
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
          <SecretInput
            t={t}
            name={t("passwords.password")}
            value={form.password}
            placeholder={editing ? t("passwords.keepPlaceholder") : ""}
            data-testid="passwords-password"
            autoComplete="new-password"
            onChange={(event) => set({ password: event.target.value })}
          />
        </label>
        <label>
          {t("passwords.otp")}
          <SecretInput
            t={t}
            name={t("passwords.otp")}
            value={form.otpSecret}
            placeholder={
              editing?.hasOtp ? t("passwords.keepPlaceholder") : t("passwords.otpPlaceholder")
            }
            data-testid="passwords-otp"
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
      className="access-child"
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
      <AccessSubHead
        title={fill(t("passwords.unlockTitle"), { name: source.displayName })}
        backLabel={t("passwords.title")}
        disabled={action.pending}
        onBack={cancel}
      />
      <p className="note">{fill(t("passwords.unlockLead"), { name: source.displayName })}</p>
      <LockedFields locked={action.pending}>
        <label>
          {t("passwords.masterPassword")}
          <SecretInput
            t={t}
            name={t("passwords.masterPassword")}
            value={password}
            data-testid="passwords-master"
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

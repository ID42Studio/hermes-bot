import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import { isMethodNotFound } from "../protocol/frames";
import { modalErrorText } from "../bots/edit-dialog";
import {
  accountName,
  connectLink,
  connectorsApi,
  isMine,
  matchesQuery,
  normalizeAlias,
  operationOutcome,
  refusalReason,
  type ConnectOperation,
  type ConnectorAccount,
  type ConnectorCard,
  type ConnectorRequest,
} from "../connectors/connectors";
import { labelFor } from "./app-shared";
import { ConfirmDialog } from "./dialogs";
import { Modal, ModalHead } from "./modal";
import { openExternal } from "./open-external";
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
  | { state: "unavailable" }
  | { state: "failed"; error: string }
  | { state: "ready"; cards: ConnectorCard[]; canToggle: boolean };

type SignIn = {
  card: ConnectorCard;
  operation: ConnectOperation;
  outcome: "waiting" | "connected" | "failed";
};

type View =
  | { kind: "list" }
  | { kind: "catalog" }
  | { kind: "signin"; signIn: SignIn }
  | { kind: "rename"; card: ConnectorCard; account: ConnectorAccount };

/** How often an open sign-in is read back while the browser leg runs. */
export const SIGN_IN_POLL_MS = 2000;

function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, value), text);
}

/**
 * Settings > Connectors: the hosted apps one bot can use on the open gateway.
 * Each Hermes profile keeps its own accounts and on/off rules, so the window
 * works on one bot at a time and starts on the bot that is open. Signing in
 * to an app opens the system browser; the window follows the sign-in until
 * the gateway reports the account.
 */
export function ConnectorsWindow(props: {
  t: T;
  request: ConnectorRequest;
  connected: boolean;
  /** Name of the open gateway. */
  gatewayName: string;
  profiles: ProfileRow[];
  profile: string;
  onClose: () => void;
  /** Opens a sign-in link. The system browser by default. */
  openLink?: (url: string) => Promise<void>;
}) {
  const { t } = props;
  const [profile, setProfile] = useState(props.profile);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [view, setView] = useState<View>({ kind: "list" });
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<{
    card: ConnectorCard;
    account: ConnectorAccount;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const action = usePendingAction();
  const tRef = useRef(t);
  tRef.current = t;
  const requestRef = useRef(props.request);
  requestRef.current = props.request;
  const openRef = useRef(props.openLink ?? openExternal);
  openRef.current = props.openLink ?? openExternal;
  const generation = useRef(0);

  const api = useCallback(
    () => connectorsApi((method, params) => requestRef.current(method, params), profile),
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
      const result = await api().load();
      if (mine !== generation.current) return;
      setLoad(
        result.available
          ? { state: "ready", cards: result.cards, canToggle: result.canToggle }
          : { state: "unavailable" },
      );
    } catch (failure) {
      if (mine !== generation.current) return;
      if (isMethodNotFound(failure)) setLoad({ state: "unsupported" });
      else if (refusalReason(failure) === "CONNECTORS_UNAVAILABLE")
        setLoad({ state: "unavailable" });
      else setLoad({ state: "failed", error: modalErrorText(failure, tRef.current) });
    }
  }, [api, props.connected]);

  useEffect(() => {
    setLoad({ state: "loading" });
    setView({ kind: "list" });
    setQuery("");
    action.setError("");
    void reload();
  }, [reload]);

  // Follow an open sign-in until the gateway settles it.
  const signInOp = view.kind === "signin" ? view.signIn : null;
  useEffect(() => {
    if (!signInOp || signInOp.outcome !== "waiting") return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void api()
        .status(signInOp.operation.opId)
        .then((operation) => {
          if (stopped || !operation) return;
          const outcome = operationOutcome(operation, signInOp.card.slug);
          if (outcome === "waiting") return;
          setView({
            kind: "signin",
            signIn: {
              ...signInOp,
              operation: { ...operation, targets: keepLinks(signInOp.operation, operation) },
              outcome,
            },
          });
          void reload();
        })
        .catch(() => undefined);
    }, SIGN_IN_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [api, reload, signInOp]);

  const locked = busy || action.pending;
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

  async function run(work: () => Promise<void>, fallback: MessageKey) {
    const done = await action.run(work, t(fallback), {
      describe: (failure) => describeRefusal(failure, t),
    });
    if (done) action.finish();
    return done;
  }

  async function startSignIn(card: ConnectorCard, reconnect: boolean, account?: ConnectorAccount) {
    await run(async () => {
      const operation = await api().connect(card.slug, { reconnect, account });
      const outcome = operationOutcome(operation, card.slug);
      setView({ kind: "signin", signIn: { card, operation, outcome } });
      const link = connectLink(operation, card.slug);
      if (link && outcome === "waiting") await openRef.current(link).catch(() => undefined);
      if (outcome !== "waiting") await reload();
    }, "connectors.connectFailed");
  }

  const ready = load.state === "ready" ? load : null;
  const mine = ready ? ready.cards.filter(isMine) : [];
  const others = ready ? ready.cards.filter((card) => !isMine(card)) : [];

  return (
    <>
      <Modal
        labelledBy="connectors-title"
        testId="connectors"
        className="passwords-modal connectors-modal"
        closeOnBackdrop={view.kind === "list" && !locked}
        locked={locked}
        onClose={close}
      >
        {view.kind === "rename" ? (
          <RenameAccount
            t={t}
            card={view.card}
            account={view.account}
            onBusy={setBusy}
            onCancel={() => setView({ kind: "list" })}
            onSave={async (alias) => {
              await api().rename(view.account.connectionId, alias);
              setView({ kind: "list" });
              await reload();
            }}
          />
        ) : view.kind === "signin" ? (
          <SignInView
            t={t}
            signIn={view.signIn}
            botName={botName}
            onOpen={(url) => void openRef.current(url).catch(() => undefined)}
            onRetry={() => void startSignIn(view.signIn.card, view.signIn.card.accounts.length > 0)}
            retrying={action.pending}
            error={action.error}
            onDone={() => setView({ kind: "list" })}
          />
        ) : (
          <form className="passwords connectors" onSubmit={(event) => event.preventDefault()}>
            <ModalHead
              id="connectors-title"
              title={view.kind === "catalog" ? t("connectors.addTitle") : t("connectors.title")}
              closeLabel={t("nav.close")}
              closeTestId="connectors-close"
              closeDisabled={locked}
              onClose={close}
            />
            {view.kind === "list" ? (
              <>
                <p className="note">{t("connectors.lead")}</p>
                <div className="passwords-scope">
                  <div className="passwords-scope-row">
                    <span>{t("passwords.gateway")}</span>
                    <strong data-testid="connectors-gateway">{props.gatewayName}</strong>
                  </div>
                  {props.profiles.length > 1 ? (
                    <label className="passwords-scope-row">
                      <span>{t("passwords.bot")}</span>
                      <select
                        data-testid="connectors-bot"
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
                  <small>{t("connectors.botNote")}</small>
                </div>
              </>
            ) : (
              <p className="note">{fill(t("connectors.addLead"), { bot: botName })}</p>
            )}
            <StateNote
              t={t}
              load={load}
              onRetry={() => {
                setLoad({ state: "loading" });
                void reload();
              }}
            />
            {ready && view.kind === "list" ? (
              <section className="passwords-list" data-testid="connectors-list">
                <div className="passwords-toolbar">
                  <span className="passwords-count">
                    {mine.length > 0
                      ? fill(t("connectors.count"), { count: String(mine.length) })
                      : ""}
                  </span>
                  <button
                    type="button"
                    className="primary small"
                    data-testid="connectors-add"
                    disabled={locked || others.length === 0}
                    onClick={() => {
                      action.setError("");
                      setQuery("");
                      setView({ kind: "catalog" });
                    }}
                  >
                    {t("connectors.add")}
                  </button>
                </div>
                {mine.length === 0 ? (
                  <p className="note" data-testid="connectors-empty">
                    {t("connectors.empty")}
                  </p>
                ) : (
                  <ul className="gateway-list">
                    {mine.map((card) => (
                      <AppRow
                        key={card.slug}
                        t={t}
                        card={card}
                        canToggle={ready.canToggle}
                        disabled={locked}
                        onConnect={(reconnect, account) =>
                          void startSignIn(card, reconnect, account)
                        }
                        onToggle={(enabled) =>
                          void run(async () => {
                            await api().setEnabled(card.slug, enabled);
                            await reload();
                          }, "connectors.toggleFailed")
                        }
                        onRename={(account) => {
                          action.setError("");
                          setView({ kind: "rename", card, account });
                        }}
                        onRemove={(account) => setRemoving({ card, account })}
                      />
                    ))}
                  </ul>
                )}
                <FormError text={action.error} testId="connectors-error" />
              </section>
            ) : null}
            {ready && view.kind === "catalog" ? (
              <Catalog
                t={t}
                cards={others}
                query={query}
                setQuery={setQuery}
                disabled={locked}
                error={action.error}
                onConnect={(card) => void startSignIn(card, false)}
              />
            ) : null}
            <div className="choices">
              <button type="button" className="quiet" disabled={locked} onClick={close}>
                {view.kind === "catalog" ? t("panel.back") : t("nav.close")}
              </button>
            </div>
          </form>
        )}
      </Modal>
      {removing ? (
        <ConfirmDialog
          title={fill(t("connectors.removeTitle"), {
            name: `${removing.card.name} (${accountName(removing.account)})`,
          })}
          body={fill(t("connectors.removeBody"), { bot: botName, app: removing.card.name })}
          confirmLabel={t("connectors.remove")}
          cancelLabel={t("nav.cancel")}
          pendingLabel={t("connectors.removing")}
          slowText={t("connectors.removing")}
          errorFallback={t("connectors.removeFailed")}
          danger
          testId="connectors-confirm-remove"
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            await api().remove(removing.account.connectionId);
            setRemoving(null);
            await reload();
          }}
        />
      ) : null}
    </>
  );
}

/** A status read can drop the link the first reply carried; keep it for "Open again". */
function keepLinks(before: ConnectOperation, after: ConnectOperation) {
  return after.targets.map((target) => ({
    ...target,
    connectUrl:
      target.connectUrl || before.targets.find((row) => row.name === target.name)?.connectUrl || "",
  }));
}

function describeRefusal(failure: unknown, t: T): string {
  const reason = refusalReason(failure);
  if (reason === "NEEDS_NOUS_AUTH") return t("connectors.needsNous");
  if (reason === "CONNECTORS_UNAVAILABLE") return t("connectors.unavailable");
  if (reason === "ALIAS_TAKEN") return t("connectors.aliasTaken");
  if (reason === "POLICY_CONFLICT") return t("connectors.policyConflict");
  if (reason === "ORG_REQUIRED" || reason === "ORG_ACCESS_DENIED" || reason === "FORBIDDEN_SCOPE")
    return t("connectors.forbidden");
  return modalErrorText(failure, t);
}

function StateNote(props: { t: T; load: Load; onRetry: () => void }) {
  const { t, load } = props;
  if (load.state === "loading") {
    return (
      <p className="note" role="status" data-testid="connectors-loading">
        {t("connectors.loading")}
      </p>
    );
  }
  if (load.state === "offline") {
    return (
      <p className="note" data-testid="connectors-offline">
        {t("connectors.offline")}
      </p>
    );
  }
  if (load.state === "unsupported" || load.state === "unavailable") {
    return (
      <p className="note passwords-unsupported" data-testid={`connectors-${load.state}`}>
        {t(`connectors.${load.state}`)}
      </p>
    );
  }
  if (load.state === "failed") {
    return (
      <div className="passwords-failed">
        <FormError
          text={`${t("connectors.loadFailed")} ${load.error}`}
          testId="connectors-load-error"
        />
        <button type="button" className="quiet" onClick={props.onRetry}>
          {t("passwords.retry")}
        </button>
      </div>
    );
  }
  return null;
}

function AppMark(props: { card: ConnectorCard }) {
  const [broken, setBroken] = useState(false);
  if (props.card.logoUrl && !broken) {
    return (
      <img
        className="passwords-icon connectors-logo"
        src={props.card.logoUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className="passwords-icon" aria-hidden="true">
      {props.card.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function AppRow(props: {
  t: T;
  card: ConnectorCard;
  canToggle: boolean;
  disabled: boolean;
  onConnect: (reconnect: boolean, account?: ConnectorAccount) => void;
  onToggle: (enabled: boolean) => void;
  onRename: (account: ConnectorAccount) => void;
  onRemove: (account: ConnectorAccount) => void;
}) {
  const { t, card } = props;
  const off = card.state === "off" || card.state === "blocked";
  return (
    <li
      className={`gateway-row passwords-item connectors-app${off ? " is-off" : ""}`}
      data-testid={`connectors-app-${card.slug}`}
    >
      <AppMark card={card} />
      <span className="gateway-text">
        <strong>
          {card.name}
          <span
            className={`gateway-badge connectors-state state-${card.state}`}
            data-testid={`connectors-state-${card.slug}`}
          >
            {t(`connectors.state.${card.state}`)}
          </span>
        </strong>
        <small>
          {card.state === "attention" && card.statusReason
            ? card.statusReason
            : card.description || card.category}
        </small>
      </span>
      <span className="passwords-actions">
        {card.state === "off" && props.canToggle ? (
          <button
            type="button"
            className="quiet small"
            disabled={props.disabled}
            data-testid={`connectors-on-${card.slug}`}
            onClick={() => props.onToggle(true)}
          >
            {t("passwords.turnOn")}
          </button>
        ) : null}
        {!off && props.canToggle ? (
          <button
            type="button"
            className="quiet small"
            disabled={props.disabled}
            data-testid={`connectors-off-${card.slug}`}
            onClick={() => props.onToggle(false)}
          >
            {t("passwords.turnOff")}
          </button>
        ) : null}
        {!off ? (
          <button
            type="button"
            className="quiet small"
            disabled={props.disabled}
            data-testid={`connectors-connect-${card.slug}`}
            onClick={() => props.onConnect(false)}
          >
            {card.accounts.length > 0 ? t("connectors.addAccount") : t("connectors.connect")}
          </button>
        ) : null}
      </span>
      {card.accounts.length > 0 ? (
        <ul className="connectors-accounts">
          {card.accounts.map((account) => (
            <li
              key={account.connectionId}
              data-testid={`connectors-account-${account.connectionId}`}
            >
              <span className="gateway-text">
                <strong>{accountName(account)}</strong>
                <small>
                  {t(`connectors.account.${account.status}`)}
                  {account.alias && account.label && account.label !== account.alias
                    ? ` · ${account.label}`
                    : ""}
                </small>
              </span>
              <span className="passwords-actions">
                {account.status !== "active" && !off ? (
                  <button
                    type="button"
                    className="quiet small"
                    disabled={props.disabled}
                    data-testid={`connectors-reconnect-${account.connectionId}`}
                    onClick={() => props.onConnect(true, account)}
                  >
                    {t("connectors.reconnect")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="quiet small"
                  disabled={props.disabled}
                  aria-label={fill(t("connectors.renameLabel"), { name: accountName(account) })}
                  data-testid={`connectors-rename-${account.connectionId}`}
                  onClick={() => props.onRename(account)}
                >
                  {t("connectors.rename")}
                </button>
                <button
                  type="button"
                  className="quiet small danger-text"
                  disabled={props.disabled}
                  aria-label={fill(t("connectors.removeLabel"), { name: accountName(account) })}
                  data-testid={`connectors-remove-${account.connectionId}`}
                  onClick={() => props.onRemove(account)}
                >
                  {t("connectors.remove")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Catalog(props: {
  t: T;
  cards: ConnectorCard[];
  query: string;
  setQuery: (value: string) => void;
  disabled: boolean;
  error: string;
  onConnect: (card: ConnectorCard) => void;
}) {
  const { t } = props;
  const shown = props.cards.filter((card) => matchesQuery(card, props.query));
  return (
    <section className="passwords-list" data-testid="connectors-catalog">
      <input
        type="search"
        className="passwords-search"
        placeholder={t("connectors.search")}
        aria-label={t("connectors.search")}
        data-testid="connectors-search"
        value={props.query}
        onChange={(event) => props.setQuery(event.target.value)}
      />
      {shown.length === 0 ? (
        <p className="note">{t("connectors.noMatch")}</p>
      ) : (
        <ul className="gateway-list connectors-catalog-list">
          {shown.map((card) => (
            <li
              key={card.slug}
              className="gateway-row passwords-item"
              data-testid={`connectors-catalog-${card.slug}`}
            >
              <AppMark card={card} />
              <span className="gateway-text">
                <strong>{card.name}</strong>
                {card.description || card.category ? (
                  <small>{card.description || card.category}</small>
                ) : null}
              </span>
              <span className="passwords-actions">
                <button
                  type="button"
                  className="quiet small"
                  disabled={props.disabled}
                  data-testid={`connectors-pick-${card.slug}`}
                  onClick={() => props.onConnect(card)}
                >
                  {t("connectors.connect")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <FormError text={props.error} testId="connectors-error" />
    </section>
  );
}

function SignInView(props: {
  t: T;
  signIn: SignIn;
  botName: string;
  retrying: boolean;
  error: string;
  onOpen: (url: string) => void;
  onRetry: () => void;
  onDone: () => void;
}) {
  const { t, signIn } = props;
  const link = connectLink(signIn.operation, signIn.card.slug);
  const target =
    signIn.operation.targets.find((row) => row.name === signIn.card.slug) ??
    signIn.operation.targets[0];
  const names = { app: signIn.card.name, bot: props.botName };
  return (
    <form
      className="connectors-signin"
      data-testid="connectors-signin"
      onSubmit={(event) => {
        event.preventDefault();
        props.onDone();
      }}
    >
      <ModalHead
        id="connectors-title"
        title={fill(t("connectors.signInTitle"), names)}
        closeLabel={t("nav.close")}
        closeDisabled={props.retrying}
        onClose={props.onDone}
      />
      {signIn.outcome === "waiting" ? (
        <>
          <p className="note" role="status" data-testid="connectors-signin-waiting">
            {fill(t("connectors.signInWaiting"), names)}
          </p>
          {link ? (
            <button
              type="button"
              className="quiet"
              data-testid="connectors-open-link"
              onClick={() => props.onOpen(link)}
            >
              {t("connectors.openAgain")}
            </button>
          ) : null}
        </>
      ) : signIn.outcome === "connected" ? (
        <p className="note" role="status" data-testid="connectors-signin-done">
          {fill(t("connectors.signInDone"), names)}
        </p>
      ) : (
        <>
          <FormError
            text={target?.detail || fill(t("connectors.signInFailed"), names)}
            testId="connectors-signin-failed"
          />
          <PendingButton
            type="button"
            className="quiet"
            pending={props.retrying}
            label={t("passwords.retry")}
            pendingLabel={t("connectors.starting")}
            onClick={props.onRetry}
          />
        </>
      )}
      <FormError text={props.error} testId="connectors-signin-error" />
      <div className="choices">
        <button
          type="submit"
          className={signIn.outcome === "waiting" ? "quiet" : "primary"}
          data-testid="connectors-signin-close"
          disabled={props.retrying}
        >
          {signIn.outcome === "waiting" ? t("connectors.stopWaiting") : t("connectors.done")}
        </button>
      </div>
    </form>
  );
}

function RenameAccount(props: {
  t: T;
  card: ConnectorCard;
  account: ConnectorAccount;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSave: (alias: string) => Promise<void>;
}) {
  const { t, account } = props;
  const [name, setName] = useState(account.alias || "");
  const [problem, setProblem] = useState("");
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
      data-testid="connectors-rename-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (action.pending) return;
        const alias = normalizeAlias(name);
        setProblem(alias ? "" : t("connectors.aliasInvalid"));
        if (!alias) return;
        void action.run(() => props.onSave(alias), t("connectors.renameFailed"), {
          describe: (failure) => describeRefusal(failure, t),
        });
      }}
    >
      <ModalHead
        id="connectors-title"
        title={fill(t("connectors.renameTitle"), { app: props.card.name })}
        closeLabel={t("nav.close")}
        closeDisabled={action.pending}
        onClose={cancel}
      />
      <p className="note">{t("connectors.renameLead")}</p>
      <LockedFields locked={action.pending}>
        <label>
          {t("connectors.alias")}
          <input
            value={name}
            placeholder={t("connectors.aliasPlaceholder")}
            data-testid="connectors-alias"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="note">{t("connectors.aliasNote")}</p>
      </LockedFields>
      <FormError text={problem || action.error} testId="connectors-rename-error" />
      <PendingNote show={action.slow} text={t("passwords.slowSave")} />
      <div className="choices">
        <button type="button" className="quiet" disabled={action.pending} onClick={cancel}>
          {t("nav.cancel")}
        </button>
        <PendingButton
          pending={action.pending}
          label={t("passwords.save")}
          pendingLabel={t("passwords.saving")}
          testId="connectors-rename-save"
        />
      </div>
    </form>
  );
}

import { connectorAbout, connectorCategory, connectorProblem } from "../gateway-text";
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
import { ConfirmDialog } from "./dialogs";
import {
  AccessSection,
  AccessSubHead,
  IntegrationRow,
  type RowAction,
  type StatusTone,
} from "./integration-row";
import type { MenuItem } from "./menu";
import { openExternal } from "./open-external";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";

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
 * Edit bot > Access > Connectors: the hosted apps this bot can use on the open
 * gateway. Each Hermes profile keeps its own accounts and on/off rules.
 * Signing in to an app opens the system browser; the section follows the
 * sign-in until the gateway reports the account. The catalog, the sign-in and
 * the rename open in place of the list, with a way back.
 */
export function ConnectorsSection(props: {
  t: T;
  request: ConnectorRequest;
  connected: boolean;
  /** The bot whose apps these are. */
  profile: string;
  botName: string;
  /** Opens a sign-in link. The system browser by default. */
  openLink?: (url: string) => Promise<void>;
  /** Told when a child screen opens or closes, so the tab can show it alone. */
  onFocus?: (open: boolean) => void;
}) {
  const { t, profile, botName } = props;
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
  const focusRef = useRef(props.onFocus);
  focusRef.current = props.onFocus;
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

  const childOpen = view.kind !== "list";
  useEffect(() => {
    focusRef.current?.(childOpen);
  }, [childOpen]);
  useEffect(() => () => focusRef.current?.(false), []);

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
  const back = () => {
    if (!locked) setView({ kind: "list" });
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

  let body;
  if (view.kind === "rename") {
    body = (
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
    );
  } else if (view.kind === "signin") {
    body = (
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
    );
  } else if (view.kind === "catalog") {
    body = (
      <div className="access-child" data-testid="connectors-add-view">
        <AccessSubHead
          title={t("connectors.addTitle")}
          backLabel={t("connectors.title")}
          testId="connectors-back"
          disabled={locked}
          onBack={back}
        />
        <p className="note">{fill(t("connectors.addLead"), { bot: botName })}</p>
        {ready ? (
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
      </div>
    );
  } else {
    body = (
      <AccessSection
        title={t("connectors.title")}
        testId="connectors"
        add={
          ready
            ? {
                label: t("connectors.add"),
                testId: "connectors-add",
                disabled: locked || others.length === 0,
                onClick: () => {
                  action.setError("");
                  setQuery("");
                  setView({ kind: "catalog" });
                },
              }
            : null
        }
      >
        <p className="note access-lead">{t("connectors.lead")}</p>
        <StateNote
          t={t}
          load={load}
          onRetry={() => {
            setLoad({ state: "loading" });
            void reload();
          }}
        />
        {ready ? (
          <div className="access-list-wrap" data-testid="connectors-list">
            {mine.length === 0 ? (
              <p className="note" data-testid="connectors-empty">
                {t("connectors.empty")}
              </p>
            ) : (
              <ul className="access-list">
                {mine.map((card) => (
                  <AppRow
                    key={card.slug}
                    t={t}
                    card={card}
                    canToggle={ready.canToggle}
                    disabled={locked}
                    onConnect={(reconnect, account) => void startSignIn(card, reconnect, account)}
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
      <p className="note access-unsupported" data-testid={`connectors-${load.state}`}>
        {t(`connectors.${load.state}`)}
      </p>
    );
  }
  if (load.state === "failed") {
    return (
      <div className="access-failed">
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
        className="access-mark connectors-logo"
        src={props.card.logoUrl}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className="access-mark" aria-hidden="true">
      {props.card.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const APP_TONE: Record<ConnectorCard["state"], StatusTone> = {
  connected: "ok",
  attention: "warn",
  pending: "warn",
  off: "off",
  blocked: "error",
  available: "neutral",
};

const ACCOUNT_TONE: Record<ConnectorAccount["status"], StatusTone> = {
  active: "ok",
  pending: "warn",
  failed: "error",
  expired: "warn",
  revoked: "error",
  inactive: "off",
};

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
  const hasAccounts = card.accounts.length > 0;
  const action: RowAction | null =
    card.state === "off" && props.canToggle
      ? {
          label: t("passwords.turnOn"),
          testId: `connectors-on-${card.slug}`,
          disabled: props.disabled,
          onClick: () => props.onToggle(true),
        }
      : !off && !hasAccounts
        ? {
            label: t("connectors.connect"),
            testId: `connectors-connect-${card.slug}`,
            disabled: props.disabled,
            onClick: () => props.onConnect(false),
          }
        : null;
  const items: MenuItem[] = [];
  if (!off && hasAccounts) {
    items.push({
      label: t("connectors.addAccount"),
      testId: `connectors-connect-${card.slug}`,
      onSelect: () => props.onConnect(false),
    });
  }
  if (!off && props.canToggle) {
    items.push({
      label: t("passwords.turnOff"),
      testId: `connectors-off-${card.slug}`,
      onSelect: () => props.onToggle(false),
    });
  }
  return (
    <IntegrationRow
      testId={`connectors-app-${card.slug}`}
      mark={<AppMark card={card} />}
      title={card.name}
      dimmed={off}
      status={{
        tone: APP_TONE[card.state] ?? "neutral",
        label: t(`connectors.state.${card.state}`),
        testId: `connectors-state-${card.slug}`,
      }}
      detail={
        card.state === "attention" && (card.statusCode || card.statusReason)
          ? connectorProblem(t, card.statusCode, card.name, card.statusReason)
          : connectorAbout(t, card.slug, card.description) || connectorCategory(t, card.category)
      }
      detailTitle={card.state === "attention" ? card.statusReason || undefined : undefined}
      action={action}
      menu={{
        label: fill(t("access.moreFor"), { name: card.name }),
        testId: `connectors-more-${card.slug}`,
        disabled: props.disabled,
        items,
      }}
    >
      {hasAccounts ? (
        <ul className="access-sublist">
          {card.accounts.map((account) => (
            <IntegrationRow
              key={account.connectionId}
              compact
              testId={`connectors-account-${account.connectionId}`}
              title={accountName(account)}
              status={{
                tone: ACCOUNT_TONE[account.status] ?? "neutral",
                label: t(`connectors.account.${account.status}`),
              }}
              detail={
                account.alias && account.label && account.label !== account.alias
                  ? account.label
                  : undefined
              }
              action={
                account.status !== "active" && !off
                  ? {
                      label: t("connectors.reconnect"),
                      testId: `connectors-reconnect-${account.connectionId}`,
                      disabled: props.disabled,
                      onClick: () => props.onConnect(true, account),
                    }
                  : null
              }
              menu={{
                label: fill(t("access.moreFor"), { name: accountName(account) }),
                testId: `connectors-account-more-${account.connectionId}`,
                disabled: props.disabled,
                items: [
                  {
                    label: t("connectors.rename"),
                    testId: `connectors-rename-${account.connectionId}`,
                    onSelect: () => props.onRename(account),
                  },
                  {
                    label: t("connectors.remove"),
                    danger: true,
                    testId: `connectors-remove-${account.connectionId}`,
                    onSelect: () => props.onRemove(account),
                  },
                ],
              }}
            />
          ))}
        </ul>
      ) : null}
    </IntegrationRow>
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
    <section className="access-list-wrap" data-testid="connectors-catalog">
      <input
        type="search"
        className="access-search"
        placeholder={t("connectors.search")}
        aria-label={t("connectors.search")}
        data-testid="connectors-search"
        value={props.query}
        onChange={(event) => props.setQuery(event.target.value)}
      />
      {shown.length === 0 ? (
        <p className="note">{t("connectors.noMatch")}</p>
      ) : (
        <ul className="access-list connectors-catalog-list">
          {shown.map((card) => (
            <IntegrationRow
              key={card.slug}
              testId={`connectors-catalog-${card.slug}`}
              mark={<AppMark card={card} />}
              title={card.name}
              detail={
                connectorAbout(t, card.slug, card.description) ||
                connectorCategory(t, card.category) ||
                undefined
              }
              action={{
                label: t("connectors.connect"),
                testId: `connectors-pick-${card.slug}`,
                disabled: props.disabled,
                onClick: () => props.onConnect(card),
              }}
            />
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
      className="access-child connectors-signin"
      data-testid="connectors-signin"
      onSubmit={(event) => {
        event.preventDefault();
        props.onDone();
      }}
    >
      <AccessSubHead
        title={fill(t("connectors.signInTitle"), names)}
        backLabel={t("connectors.title")}
        disabled={props.retrying}
        onBack={props.onDone}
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
      className="access-child"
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
      <AccessSubHead
        title={fill(t("connectors.renameTitle"), { app: props.card.name })}
        backLabel={t("connectors.title")}
        disabled={action.pending}
        onBack={cancel}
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

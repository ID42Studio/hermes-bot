import { useEffect, useRef, useState } from "react";
import { modalErrorText } from "../bots/edit-dialog";
import type { ActionConfig, ActionProvider, ProviderPick } from "../bots/toolset-config";
import { gatewayFailure } from "../gateway-text";
import type { MessageKey } from "../i18n";
import { StatusChip, type StatusTone } from "./integration-row";
import { openExternal } from "./open-external";
import { PendingButton } from "./pending-action";
import { SecretInput } from "./secret-input";

/** The gateway calls behind one bot's action providers. */
export interface ActionProvidersApi {
  load: (toolset: string) => Promise<ActionConfig>;
  select: (toolset: string, provider: string) => Promise<ProviderPick>;
  saveKeys: (toolset: string, values: Record<string, string>) => Promise<unknown>;
}

type Load =
  | { state: "loading" }
  | { state: "error"; text: string }
  | { state: "ready"; config: ActionConfig };

const STATUS: Record<string, { tone: StatusTone; label: MessageKey }> = {
  ready: { tone: "ok", label: "provider.ready" },
  needs_keys: { tone: "warn", label: "provider.needsKeys" },
  needs_auth: { tone: "warn", label: "provider.needsAuth" },
  needs_setup: { tone: "warn", label: "provider.needsSetup" },
};

/** Settings such as a URL or an id are typed in the clear; keys and tokens are not. */
function isSecret(key: string): boolean {
  return !/(?:_URL|_ID|_HOST|_PORT|_REGION|_MODEL)$/.test(key);
}

/**
 * Edit bot > Tools > an action's providers: which service runs it, and the
 * keys that service needs. Picking a provider goes to the gateway at once;
 * keys are typed here and never shown again.
 */
export function ActionProviders(props: {
  t: (key: MessageKey) => string;
  api: ActionProvidersApi;
  toolset: string;
  /** The Hermes Agent's Actions page, for sign-in and installs. Empty hides the link. */
  agentUrl: string;
  /** Told after a pick or a key save, so the action list can read readiness again. */
  onChanged: () => void;
  /** Opens Access > Keys, for an action whose keys are not tied to a provider. */
  onOpenKeys?: () => void;
  /** Keys typed but not saved, kept by the parent so a "keep editing" brings them back. */
  draft?: Record<string, string>;
  /** Told each time the typed keys change, so closing can warn before losing them. */
  onDraft?: (values: Record<string, string>) => void;
}) {
  const { t, api, toolset } = props;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState("");
  const [values, setValues] = useState<Record<string, string>>(() => props.draft ?? {});
  const [replacing, setReplacing] = useState<Set<string>>(
    () => new Set(Object.keys(props.draft ?? {})),
  );
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const onDraft = props.onDraft;
  useEffect(() => {
    onDraft?.(values);
  }, [values, onDraft]);

  const refresh = async () => {
    const config = await api.load(toolset);
    if (alive.current) setLoad({ state: "ready", config });
  };

  useEffect(() => {
    setLoad({ state: "loading" });
    refresh().catch((failure: unknown) => {
      if (alive.current)
        setLoad({ state: "error", text: gatewayFailure(t, modalErrorText(failure, t)) });
    });
    // Read again only on Retry or for another action.
  }, [toolset, attempt]);

  const fail = (failure: unknown) => {
    if (alive.current) setNote({ ok: false, text: gatewayFailure(t, modalErrorText(failure, t)) });
  };

  const pick = async (provider: ActionProvider) => {
    if (provider.active || picking) return;
    setPicking(provider.name);
    setNote(null);
    setValues({});
    setReplacing(new Set());
    try {
      const result = await api.select(toolset, provider.name);
      if (!alive.current) return;
      setNote(
        result.needsNousSignIn
          ? { ok: false, text: t("provider.nousSignIn") }
          : { ok: true, text: t("provider.picked").replace("{name}", provider.name) },
      );
      await refresh().catch(() => undefined);
      props.onChanged();
    } catch (failure) {
      fail(failure);
    } finally {
      if (alive.current) setPicking("");
    }
  };

  const saveKeys = async (provider: ActionProvider) => {
    const typed = Object.fromEntries(
      provider.keys.map((key) => [key.key, values[key.key] ?? ""]).filter(([, v]) => v.trim()),
    );
    if (Object.keys(typed).length === 0) {
      setNote({ ok: false, text: t("provider.typeKey") });
      return;
    }
    setSaving(true);
    setNote(null);
    try {
      await api.saveKeys(toolset, typed);
      if (!alive.current) return;
      setValues({});
      setReplacing(new Set());
      setNote({ ok: true, text: t("provider.keysSaved") });
      await refresh().catch(() => undefined);
      props.onChanged();
    } catch (failure) {
      fail(failure);
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  if (load.state === "loading") {
    return (
      <div className="action-providers" data-testid={`providers-${toolset}`}>
        <p className="note">{t("bot.modelLoading")}</p>
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div className="action-providers" data-testid={`providers-${toolset}`}>
        <p className="field-error" role="alert" data-testid={`providers-error-${toolset}`}>
          {load.text}{" "}
          <button type="button" className="quiet small" onClick={() => setAttempt((n) => n + 1)}>
            {t("bot.modelRetry")}
          </button>
        </p>
      </div>
    );
  }
  const { config } = load;
  if (!config.hasProviders) {
    return (
      <div className="action-providers" data-testid={`providers-${toolset}`}>
        <p className="note" data-testid={`providers-none-${toolset}`}>
          {t("provider.none")}
          {props.onOpenKeys ? (
            <>
              {" "}
              <button
                type="button"
                className="quiet small"
                data-testid={`providers-open-keys-${toolset}`}
                onClick={props.onOpenKeys}
              >
                {t("provider.openKeys")}
              </button>
            </>
          ) : null}
        </p>
      </div>
    );
  }

  const openAgent = () => {
    if (props.agentUrl) void openExternal(props.agentUrl).catch(() => undefined);
  };

  return (
    <div
      className="action-providers"
      role="radiogroup"
      aria-label={t("provider.title")}
      data-testid={`providers-${toolset}`}
    >
      {config.providers.map((provider) => {
        const status = STATUS[provider.status];
        const editing = provider.keys.filter((key) => !key.set || replacing.has(key.key));
        const id = `${toolset}-${provider.name}`;
        return (
          <div
            key={provider.name}
            className={provider.active ? "action-provider is-active" : "action-provider"}
            data-testid={`provider-${id}`}
          >
            <label className="action-provider-pick">
              <input
                type="radio"
                name={`provider-${toolset}`}
                checked={provider.active}
                disabled={!!picking}
                data-testid={`provider-pick-${id}`}
                onChange={() => void pick(provider)}
              />
              <span className="action-provider-text">
                <span className="action-provider-title">
                  <strong>{provider.name}</strong>
                  {provider.active ? (
                    <StatusChip tone="neutral" label={t("provider.inUse")} />
                  ) : null}
                  {status ? (
                    <StatusChip
                      tone={status.tone}
                      label={t(status.label)}
                      testId={`provider-status-${id}`}
                    />
                  ) : null}
                </span>
                {provider.tag || provider.badge ? (
                  <small>{[provider.badge, provider.tag].filter(Boolean).join(" · ")}</small>
                ) : null}
              </span>
            </label>
            {provider.active && provider.keys.length > 0 ? (
              <div
                className="action-provider-keys"
                data-testid={`provider-keys-${id}`}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  void saveKeys(provider);
                }}
              >
                {provider.keys
                  .filter((key) => key.set && !replacing.has(key.key))
                  .map((key) => (
                    <div
                      key={key.key}
                      className="action-provider-key-set"
                      data-testid={`provider-key-set-${key.key}`}
                    >
                      <span>
                        {key.prompt} <code>{key.key}</code>
                      </span>
                      <StatusChip tone="ok" label={t("provider.keySet")} />
                      <button
                        type="button"
                        className="quiet small"
                        data-testid={`provider-replace-${key.key}`}
                        onClick={() => setReplacing((current) => new Set(current).add(key.key))}
                      >
                        {t("provider.replaceKey")}
                      </button>
                    </div>
                  ))}
                {editing.map((key) => (
                  <label key={key.key}>
                    <span>
                      {key.prompt} <code>{key.key}</code>
                    </span>
                    {isSecret(key.key) ? (
                      <SecretInput
                        t={t}
                        name={key.prompt || key.key}
                        value={values[key.key] ?? ""}
                        data-testid={`provider-key-${key.key}`}
                        onChange={(event) =>
                          setValues((current) => ({ ...current, [key.key]: event.target.value }))
                        }
                      />
                    ) : (
                      <input
                        value={values[key.key] ?? ""}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        data-testid={`provider-key-${key.key}`}
                        onChange={(event) =>
                          setValues((current) => ({ ...current, [key.key]: event.target.value }))
                        }
                      />
                    )}
                    {key.url ? (
                      <button
                        type="button"
                        className="quiet small"
                        onClick={() => void openExternal(key.url).catch(() => undefined)}
                      >
                        {t("keys.getKey")}
                      </button>
                    ) : null}
                  </label>
                ))}
                {editing.length > 0 ? (
                  <>
                    <p className="note">{t("keys.valueHint")}</p>
                    <PendingButton
                      type="button"
                      testId={`provider-save-${id}`}
                      pending={saving}
                      label={t("keys.save")}
                      pendingLabel={t("pending.saving")}
                      onClick={() => void saveKeys(provider)}
                    />
                  </>
                ) : null}
              </div>
            ) : null}
            {provider.active &&
            (provider.status === "needs_auth" || provider.status === "needs_setup") ? (
              <p className="note" data-testid={`provider-agent-${id}`}>
                {t(
                  provider.status === "needs_auth"
                    ? "provider.authInAgent"
                    : "provider.setupInAgent",
                )}
                {props.agentUrl ? (
                  <>
                    {" "}
                    <button type="button" className="quiet small" onClick={openAgent}>
                      {t("provider.openAgent")}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        );
      })}
      {note ? (
        <p
          className={note.ok ? "note" : "field-error"}
          role={note.ok ? "status" : "alert"}
          data-testid={`providers-note-${toolset}`}
        >
          {note.text}
        </p>
      ) : null}
    </div>
  );
}

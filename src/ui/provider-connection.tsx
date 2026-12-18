import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { providerLabel } from "./model-menu";
import type { MessageKey } from "../i18n";
import { modalErrorText } from "../bots/edit-dialog";
import {
  acceptsApiKey,
  CUSTOM_ENDPOINT,
  hideSecret,
  loadProviderConnection,
  planProviderSave,
  ProviderPlanError,
  ProviderSaveError,
  providerKeyState,
  removeProviderKey,
  saveProviderConnection,
  type CatalogProvider,
  type EnvVarStatus,
  type ProviderCatalog,
  type ProviderPlanCode,
} from "../provider/connection";
import { FormError, PendingButton, PendingNote, usePendingAction } from "./pending-action";

/**
 * Gateway provider and main model. The key lives in this component only until
 * the save request finishes, then the field is cleared. Nothing here is written
 * to local storage.
 */
export function ProviderConnection(props: {
  t: (key: MessageKey) => string;
  serverUrl: string;
  profile: string;
  onBusy: (busy: boolean) => void;
  /** Name of the gateway the provider settings are written to, on a multi-gateway host. */
  gatewayName?: string;
}) {
  const { pending, slow, error, setError, run, finish } = usePendingAction();
  const tRef = useRef(props.t);
  tRef.current = props.t;
  const [catalog, setCatalog] = useState<ProviderCatalog | null>(null);
  const [env, setEnv] = useState<EnvVarStatus[]>([]);
  const [providerSlug, setProviderSlug] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [loading, setLoading] = useState(true);
  const providerSlugRef = useRef("");
  const modelRef = useRef("");
  providerSlugRef.current = providerSlug;
  modelRef.current = model;

  const applyLoaded = useCallback(
    (
      next: { catalog: ProviderCatalog; env: EnvVarStatus[] },
      mode: "initial" | "keep" | "fill",
      slug = "",
      preferred = "",
    ) => {
      setCatalog(next.catalog);
      setEnv(next.env);
      if (mode === "keep") return;
      if (mode === "fill") {
        const row = next.catalog.providers.find((item) => item.slug === slug);
        const listed = row?.models ?? [];
        const preferredId = preferred.trim();
        const keepPreferred = listed.some((item) => item.id === preferredId);
        const catalogModel =
          next.catalog.provider === slug && listed.some((item) => item.id === next.catalog.model)
            ? next.catalog.model
            : "";
        setModel(keepPreferred ? preferredId : catalogModel || listed[0]?.id || "");
        return;
      }
      const match =
        next.catalog.providers.find(
          (item) =>
            item.slug === next.catalog.provider || item.aliases.includes(next.catalog.provider),
        ) ?? next.catalog.providers[0];
      const nextSlug = match?.slug ?? CUSTOM_ENDPOINT;
      setProviderSlug(nextSlug);
      setBaseUrl(match?.baseUrl ?? "");
      const listed = match?.models.some((item) => item.id === next.catalog.model) ?? false;
      setModel(listed ? next.catalog.model : (match?.models[0]?.id ?? ""));
    },
    [],
  );

  const reload = useCallback(
    async (mode: "keep" | "fill") => {
      const slug = providerSlugRef.current;
      const preferred = modelRef.current;
      const next = await loadProviderConnection(props.serverUrl, props.profile);
      applyLoaded(next, mode, slug, preferred);
    },
    [applyLoaded, props.profile, props.serverUrl],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void loadProviderConnection(props.serverUrl, props.profile)
      .then((next) => {
        if (!cancelled) applyLoaded(next, "initial");
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(modalErrorText(failure, tRef.current));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyLoaded, props.profile, props.serverUrl, setError]);

  useEffect(() => {
    props.onBusy(pending);
    return () => props.onBusy(false);
  }, [pending, props.onBusy]);

  const custom = providerSlug === CUSTOM_ENDPOINT;
  const selected: CatalogProvider | null = custom
    ? null
    : (catalog?.providers.find((item) => item.slug === providerSlug) ?? null);
  const endpoint = custom || Boolean(selected?.endpoint);
  const keyField = acceptsApiKey(selected, custom);
  const keyState = providerKeyState(selected, env);
  const models = selected?.models ?? [];
  const modelOptions =
    model && !models.some((item) => item.id === model)
      ? [{ id: model, label: model }, ...models]
      : models;
  const keyOnly = !custom && models.length === 0 && keyField && apiKey.trim().length > 0;
  const canSave =
    !pending && (keyOnly || (model.trim().length > 0 && (!endpoint || baseUrl.trim().length > 0)));

  function planMessage(code: ProviderPlanCode): string {
    if (code === "url") return props.t("error.invalid_url");
    if (code === "model") return props.t("settings.providerModelRequired");
    if (code === "masked") return props.t("settings.providerKeyMasked");
    if (code === "key") return props.t("settings.providerKeyUnknown");
    return props.t("settings.providerFailed");
  }

  function touch() {
    setSaved(false);
    setConfirmMessage("");
    setError("");
  }

  function chooseProvider(slug: string) {
    setProviderSlug(slug);
    setApiKey("");
    setConfirmRemove(false);
    touch();
    if (slug === CUSTOM_ENDPOINT) {
      setModel("");
      setBaseUrl("");
      return;
    }
    const row = catalog?.providers.find((item) => item.slug === slug);
    setBaseUrl(row?.baseUrl ?? "");
    const current = catalog && catalog.provider === slug ? catalog.model : "";
    const listed = row?.models.some((item) => item.id === current) ?? false;
    setModel(listed ? current : (row?.models[0]?.id ?? ""));
  }

  async function save(confirm: boolean) {
    if (!catalog) return;
    setSaved(false);
    const secret = apiKey;
    let plan;
    try {
      plan = planProviderSave(catalog, env, {
        providerSlug,
        model,
        baseUrl,
        apiKey,
        confirmExpensive: confirm,
      });
    } catch (failure) {
      setError(
        failure instanceof ProviderPlanError
          ? planMessage(failure.code)
          : props.t("settings.providerFailed"),
      );
      return;
    }
    const ok = await run(
      async () => {
        try {
          const result = await saveProviderConnection(props.serverUrl, props.profile, plan);
          if (result.confirmRequired) {
            if (plan.envKey) setApiKey("");
            setConfirmMessage(result.confirmMessage || props.t("settings.providerConfirm"));
            return;
          }
          setApiKey("");
          setConfirmMessage("");
          setSaved(true);
          await reload(plan.assignment ? "keep" : "fill");
        } catch (failure) {
          if (failure instanceof ProviderSaveError && failure.keyStored) {
            setApiKey("");
            try {
              await reload("fill");
            } catch {
              // The model error is the one to show. The key is already on the gateway.
            }
          }
          throw failure instanceof ProviderSaveError ? failure : hideSecret(failure, secret);
        }
      },
      props.t("settings.providerFailed"),
      { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
    );
    if (ok) finish();
  }

  async function removeKey() {
    if (!keyState.key) return;
    const ok = await run(
      async () => {
        await removeProviderKey(props.serverUrl, props.profile, keyState.key);
        setConfirmRemove(false);
        setApiKey("");
        setSaved(true);
        await reload("keep");
      },
      props.t("settings.providerFailed"),
      { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
    );
    if (ok) finish();
  }

  function onEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    event.stopPropagation();
    if (canSave) void save(false);
  }

  return (
    <fieldset
      className="plain provider-fields"
      disabled={pending}
      data-testid="provider-section"
      onKeyDown={onEnter}
    >
      <h3 className="form-section">{props.t("settings.provider")}</h3>
      <p className="note">{props.t("settings.providerNote")}</p>
      {props.gatewayName ? (
        <p className="note" data-testid="provider-target">
          {props.t("gateways.providerFor").replace("{name}", props.gatewayName)}
        </p>
      ) : null}
      {loading ? <p className="note">{props.t("settings.providerLoading")}</p> : null}
      {catalog ? (
        <>
          <label>
            {props.t("settings.providerField")}
            <select
              value={providerSlug}
              data-testid="provider-select"
              onChange={(event) => chooseProvider(event.target.value)}
            >
              {catalog.providers.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.label === item.slug ? providerLabel(item.slug) : item.label}
                </option>
              ))}
              <option value={CUSTOM_ENDPOINT}>{props.t("settings.providerCustom")}</option>
            </select>
          </label>
          {endpoint ? <p className="note">{props.t("settings.providerCustomHint")}</p> : null}
          {endpoint ? (
            <label>
              {props.t("settings.providerBaseUrl")}
              <input
                value={baseUrl}
                data-testid="provider-base-url"
                placeholder={props.t("settings.providerBaseUrlPlaceholder")}
                inputMode="url"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  touch();
                }}
              />
            </label>
          ) : null}
          {keyField ? (
            <label>
              {props.t("settings.providerKey")}
              <input
                value={apiKey}
                data-testid="provider-key"
                type="password"
                placeholder={props.t("settings.providerKeyPlaceholder")}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  touch();
                }}
              />
            </label>
          ) : (
            <p className="note">{props.t("settings.providerOauth")}</p>
          )}
          {keyField && !custom ? (
            <p className="note" data-testid="provider-key-status">
              {keyState.set
                ? props.t("settings.providerKeySaved")
                : props.t("settings.providerKeyMissing")}
              {keyState.set ? ` ${props.t("settings.providerKeyKeep")}` : ""}
            </p>
          ) : null}
          {keyField && keyState.set && keyState.key ? (
            confirmRemove ? (
              <div className="inline-confirm" data-testid="provider-remove-confirm">
                <span>{props.t("settings.providerRemoveConfirm")}</span>
                <button type="button" className="quiet" onClick={() => setConfirmRemove(false)}>
                  {props.t("nav.cancel")}
                </button>
                <PendingButton
                  className="danger"
                  type="button"
                  pending={pending}
                  label={props.t("settings.providerRemove")}
                  pendingLabel={props.t("settings.providerSaving")}
                  testId="provider-remove-yes"
                  onClick={() => void removeKey()}
                />
              </div>
            ) : (
              <button
                type="button"
                className="quiet danger-text"
                data-testid="provider-remove"
                onClick={() => setConfirmRemove(true)}
              >
                {props.t("settings.providerRemove")}
              </button>
            )
          ) : null}
          <label>
            {props.t("settings.providerModel")}
            {modelOptions.length > 0 ? (
              <select
                value={model}
                data-testid="provider-model"
                onChange={(event) => {
                  setModel(event.target.value);
                  touch();
                }}
              >
                {modelOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={model}
                data-testid="provider-model"
                placeholder={props.t("settings.providerModelPlaceholder")}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) => {
                  setModel(event.target.value);
                  touch();
                }}
              />
            )}
          </label>
          {keyField && models.length === 0 ? (
            <p className="note">{props.t("settings.providerModelHint")}</p>
          ) : null}
          {confirmMessage ? (
            <div className="inline-confirm" data-testid="provider-confirm">
              <span>{confirmMessage}</span>
              <button type="button" className="quiet" onClick={() => setConfirmMessage("")}>
                {props.t("nav.cancel")}
              </button>
              <PendingButton
                type="button"
                pending={pending}
                label={props.t("settings.providerConfirm")}
                pendingLabel={props.t("settings.providerSaving")}
                testId="provider-confirm-yes"
                onClick={() => void save(true)}
              />
            </div>
          ) : null}
          <FormError text={error} testId="provider-error" />
          <PendingNote show={slow} text={props.t("pending.slowSaveProvider")} />
          {saved && !error ? (
            <p className="note" data-testid="provider-saved">
              {props.t("settings.providerSaved")}
            </p>
          ) : null}
          <div className="choices">
            <PendingButton
              type="button"
              pending={pending}
              disabled={!canSave}
              label={props.t("settings.providerSave")}
              pendingLabel={props.t("settings.providerSaving")}
              testId="provider-save"
              onClick={() => void save(false)}
            />
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

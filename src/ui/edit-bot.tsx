import { Fragment, useEffect, useRef, useState } from "react";
import { Modal } from "./modal";
import { PendingButton, PendingNote, useSlowFlag } from "./pending-action";
import { ColorSwatches } from "./swatches";
import { BotAvatar } from "./bot-avatar";
import { ChevronLeftIcon } from "./icons";
import { ModelList } from "./model-list";
import type { McpApi } from "./mcp-servers";
import type { KeysApi } from "./keys-section";
import { BotAccess, type AccessApi } from "./bot-access";
import { StatusChip } from "./integration-row";
import { openExternal } from "./open-external";
import { ActionProviders, type ActionProvidersApi } from "./action-providers";
import { labelFor } from "./app-shared";
import { profileNameField } from "../bots/edit";
import {
  TOOL_SEARCH_MIN,
  canDeleteProfile,
  deleteConfirmed,
  filterNamed,
  modalErrorText,
  persistPersona,
  profileDirty,
  saveMode,
  profileNameLiveProblem,
  soulDirty,
  type ModelChoice,
} from "../bots/edit-dialog";
import { needsKey, type BotSettings } from "../bots/settings";
import type { MessageKey } from "../i18n";
import type { ProfileRow } from "./useChat";

/** The tabs a footer note can name. */
const TAB_LABEL = {
  profile: "bot.tabProfile",
  soul: "bot.tabSoul",
} as const satisfies Record<string, MessageKey>;

function liveNameError(
  isDefault: boolean,
  value: string,
  taken: boolean,
  t: (key: MessageKey) => string,
): string {
  const problem = profileNameLiveProblem(isDefault, value);
  if (problem === "empty") return value.trim() ? "" : t("bot.nameEmpty");
  if (problem === "invalid") return t("bot.nameInvalid");
  if (problem === "reserved") return t("bot.nameReserved");
  if (problem === "long") return t("bot.nameLong");
  if (taken) return t("bot.nameTaken");
  return "";
}

export function EditBotDialog(props: {
  t: (key: MessageKey) => string;
  profile: ProfileRow;
  taken: Set<string>;
  color: string;
  onClose: () => void;
  onSave: (input: {
    name: string;
    description: string;
    color: string;
  }) => Promise<ProfileRow | null>;
  onLoadSettings: () => Promise<BotSettings>;
  onToggleSkill: (name: string, enabled: boolean) => Promise<unknown>;
  onToggleToolset: (name: string, enabled: boolean) => Promise<unknown>;
  mcp: McpApi;
  keys: KeysApi;
  /** The web app's Skills page, where skills are installed and archived. Empty hides the link. */
  skillsUrl?: string;
  /** One action's providers and their keys. */
  providers?: ActionProvidersApi;
  /** The Hermes Agent's Actions page for this bot, for sign-ins and installs. */
  actionsUrl?: string;
  /** The gateway calls behind the Access tab. */
  access: AccessApi;
  /** A new value opens the Access tab; 0 leaves the dialog on Profile. */
  accessNonce?: number;
  onSaveSoul: (content: string) => Promise<unknown>;
  onSaveModel: (assignment: { provider: string; model: string }) => Promise<unknown>;
  onLoadModels: () => Promise<{ models: ModelChoice[]; current: string }>;
  onDuplicate: (name: string) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
  /** Render inside the side panel instead of a modal. */
  embedded?: boolean;
  /** Panel close asks this before discarding unsaved edits. */
  bindLeave?: (ask: () => boolean) => void;
  /** Bring this form into view when a confirmation has to be seen. */
  onReveal?: () => void;
}) {
  const { t } = props;
  const isDefault = props.profile.name === "default";
  const [name, setName] = useState(profileNameField(props.profile));
  const [savedName, setSavedName] = useState(profileNameField(props.profile));
  const [description, setDescription] = useState(props.profile.description ?? "");
  const [savedDescription, setSavedDescription] = useState(props.profile.description ?? "");
  const [color, setColor] = useState(props.color);
  const [savedColor, setSavedColor] = useState(props.color);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"idle" | "saving" | "saved">("idle");
  const [busy, setBusy] = useState<"save" | "delete" | "duplicate" | null>(null);
  const slow = useSlowFlag(phase === "saving");
  const [tab, setTab] = useState<"profile" | "tools" | "soul" | "access">(
    props.accessNonce ? "access" : "profile",
  );
  /** Set by an action's "Add the key": Access shows only Keys until its Back. */
  const [keysOnly, setKeysOnly] = useState(false);
  /** The action whose providers are open under its row. */
  const [openAction, setOpenAction] = useState("");
  useEffect(() => {
    if (tab !== "access") setKeysOnly(false);
  }, [tab]);
  useEffect(() => {
    if (!props.accessNonce) return;
    setTab("access");
    setKeysOnly(false);
  }, [props.accessNonce]);
  /** A child screen of the Access tab (a login form, the app catalog) stands alone. */
  const [accessChild, setAccessChild] = useState(false);
  const childScreen = tab === "access" && accessChild;
  const [settings, setSettings] = useState<BotSettings | null>(null);
  const [soul, setSoul] = useState("");
  const [savedSoul, setSavedSoul] = useState("");
  const [model, setModel] = useState(props.profile.model || "");
  const [savedModel, setSavedModel] = useState(props.profile.model || "");
  const [provider, setProvider] = useState(props.profile.provider || "");
  const [savedProvider, setSavedProvider] = useState(props.profile.provider || "");
  const [modelError, setModelError] = useState("");
  const [catalog, setCatalog] = useState<ModelChoice[]>([]);
  const [modelState, setModelState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [modelOpen, setModelOpen] = useState(false);
  const [modelAttempt, setModelAttempt] = useState(0);
  const loadedProfile = useRef("");
  const modelTouched = useRef(false);
  const pinnedModel = useRef(false);
  const [toolQuery, setToolQuery] = useState("");
  const [copyName, setCopyName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [typedDelete, setTypedDelete] = useState("");
  const note = isDefault ? "bot.nameDefault" : "bot.nameHint";
  const letter = (name.trim() || props.profile.display_name || props.profile.name)
    .slice(0, 1)
    .toUpperCase();
  const nameTaken = !isDefault && props.taken.has(name.trim());
  const nameError = liveNameError(isDefault, name, nameTaken, t);
  // While a rename is saving, the refreshed roster already lists the new name
  // before this dialog learns it was ours, so "taken" would flash for our own bot.
  const showNameError = name !== savedName && !!nameError && phase !== "saving";
  const profileChanged = profileDirty({
    name,
    savedName,
    description,
    savedDescription,
    color,
    savedColor,
  });
  const personaChanged = soulDirty(model, savedModel, soul, savedSoul, provider, savedProvider);
  const copyProblem = copyName.trim() ? profileNameLiveProblem(false, copyName) : "empty";

  useEffect(() => {
    if (tab === "profile" || loadedProfile.current === props.profile.name) return;
    let cancelled = false;
    void props
      .onLoadSettings()
      .then((loaded) => {
        if (cancelled) return;
        loadedProfile.current = props.profile.name;
        setSettings(loaded);
        setSoul(loaded.soul);
        setSavedSoul(loaded.soul);
        const next = loaded.model || props.profile.model || "";
        const nextProvider = loaded.provider || props.profile.provider || "";
        if (!modelTouched.current) {
          if (next) {
            pinnedModel.current = true;
            setModel(next);
            setSavedModel(next);
          }
          if (nextProvider) {
            setProvider(nextProvider);
            setSavedProvider(nextProvider);
          }
        }
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(modalErrorText(failure, t));
      });
    return () => {
      cancelled = true;
    };
    // The loaders are recreated each render. The tab and profile are the trigger.
  }, [tab, props.profile.name]);

  useEffect(() => {
    if (tab !== "soul") return;
    let cancelled = false;
    setModelState("loading");
    void props
      .onLoadModels()
      .then((parsed) => {
        if (cancelled) return;
        setCatalog(parsed.models);
        setModelState("ready");
        if (!modelTouched.current && !pinnedModel.current && parsed.current) {
          setModel(parsed.current);
          setSavedModel(parsed.current);
        }
      })
      .catch(() => {
        if (!cancelled) setModelState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [tab, props.profile.name, modelAttempt]);

  const fail = (failure: unknown) => {
    setError(modalErrorText(failure, t));
    setPhase("idle");
    setBusy(null);
  };

  const stopBusy = () => {
    setPhase("idle");
    setBusy(null);
  };

  const touch = () => {
    if (phase === "saved") setPhase("idle");
    setError("");
  };

  const mode = saveMode(tab, { profile: profileChanged, soul: personaChanged });
  const profileReady = profileChanged && !nameError;
  // A key typed under an action's provider but not saved yet also counts.
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const keyDraft = Object.values(keyDrafts).some((value) => value.trim() !== "");
  const dirty = profileChanged || personaChanged;
  const unsaved = dirty || keyDraft;
  const canSave =
    phase !== "saving" && (profileReady || personaChanged) && !(profileChanged && nameError);

  const saveProfile = async (): Promise<boolean> => {
    await props.onSave({ name: name.trim(), description, color });
    setSavedName(name.trim());
    setSavedDescription(description);
    setSavedColor(color);
    return true;
  };

  const savePersona = async (): Promise<boolean> => {
    setModelError("");
    const result = await persistPersona({
      model,
      savedModel,
      provider,
      savedProvider,
      soul,
      savedSoul,
      catalog,
      saveModel: (assignment) => props.onSaveModel(assignment),
      saveSoul: (content) => props.onSaveSoul(content),
    });
    if (result.status === "missing") {
      setModelError(t("bot.providerRequired"));
      setTab("soul");
      return false;
    }
    setModel(result.model);
    setSavedModel(result.model);
    setProvider(result.provider);
    setSavedProvider(result.provider);
    setSavedSoul(soul);
    return true;
  };

  /** Saves every tab that has changes, so a switch of tab never drops an edit. */
  const saveAll = () => {
    if (!canSave) return;
    setPhase("saving");
    setBusy("save");
    setError("");
    void (async () => {
      if (profileChanged && !(await saveProfile())) return stopBusy();
      if (personaChanged && !(await savePersona())) return stopBusy();
      setPhase("saved");
      setBusy(null);
    })().catch(fail);
  };

  const requestClose = () => {
    if (phase === "saving") return;
    if (unsaved) {
      setConfirmDiscard(true);
      return;
    }
    props.onClose();
  };

  const onEscape = () => {
    if (phase === "saving") return;
    if (confirmDiscard) setConfirmDiscard(false);
    else if (confirmDelete) setConfirmDelete(false);
    else requestClose();
  };

  const askRef = useRef<() => boolean>(() => true);
  askRef.current = () => {
    if (phase === "saving") return false;
    if (confirmDiscard || confirmDelete) {
      setConfirmDiscard(false);
      setConfirmDelete(false);
      props.onReveal?.();
      return false;
    }
    if (unsaved) {
      setConfirmDiscard(true);
      props.onReveal?.();
      return false;
    }
    return true;
  };
  const bindLeave = props.bindLeave;
  const embedded = props.embedded;
  useEffect(() => {
    if (!embedded || !bindLeave) return;
    bindLeave(() => askRef.current());
    return () => bindLeave(() => true);
  }, [embedded, bindLeave]);

  const manyTools =
    !!settings && settings.skills.length + settings.toolsets.length >= TOOL_SEARCH_MIN;
  const skills = settings ? filterNamed(settings.skills, toolQuery) : [];
  const toolsets = settings
    ? settings.toolsets.filter(
        (row) =>
          filterNamed([row], toolQuery).length > 0 ||
          row.label.toLowerCase().includes(toolQuery.trim().toLowerCase()),
      )
    : [];
  const currentModel = catalog.find((item) => item.id === model);
  const renaming = !isDefault && name.trim() !== props.profile.name;

  const reloadToolsets = () => {
    void props
      .onLoadSettings()
      .then((next) =>
        setSettings((current) => (current ? { ...current, toolsets: next.toolsets } : current)),
      )
      .catch(() => undefined);
  };
  const openKeys = () => {
    setKeysOnly(true);
    setTab("access");
  };

  const form = (
    <div className="edit-sheet">
      <header className="edit-head">
        {props.embedded ? (
          <button
            type="button"
            className="ghost panel-back"
            data-testid="panel-back"
            aria-label={t("panel.back")}
            title={t("panel.back")}
            disabled={phase === "saving"}
            onClick={requestClose}
          >
            <ChevronLeftIcon />
            <span>{t("panel.back")}</span>
          </button>
        ) : null}
        {/* In the panel the header's pressed Edit bot button already names this view. */}
        <h2 id="edit-bot-title" className={props.embedded ? "sr-only" : undefined}>
          {t("bot.editTitle")}
        </h2>
        <button
          type="button"
          className="ghost modal-close"
          aria-label={t("nav.close")}
          title={t("nav.close")}
          data-testid="edit-bot-close"
          disabled={phase === "saving"}
          onClick={requestClose}
        >
          ×
        </button>
      </header>
      {confirmDiscard ? (
        <div className="edit-body" data-testid="confirm-discard">
          <h3>{t("bot.discardTitle")}</h3>
          {dirty ? <p className="note">{t("bot.discardBody")}</p> : null}
          {keyDraft ? <p className="note">{t("provider.discardKey")}</p> : null}
        </div>
      ) : confirmDelete ? (
        <div className="edit-body" data-testid="confirm-delete-bot">
          <h3>{t("bot.deleteConfirm")}</h3>
          <p className="note">{t("bot.deleteBody")}</p>
          <label>
            {t("bot.deleteType").replace("{name}", props.profile.name)}
            <input
              value={typedDelete}
              data-testid="delete-confirm-name"
              autoCapitalize="none"
              autoComplete="off"
              disabled={phase === "saving"}
              onChange={(event) => setTypedDelete(event.target.value)}
            />
          </label>
          {error ? (
            <p className="banner" data-testid="edit-error" role="alert">
              {error}
            </p>
          ) : null}
          <PendingNote show={phase === "saving" && slow} text={t("pending.slowDeleteBot")} />
        </div>
      ) : (
        <div className="edit-body">
          <fieldset className="plain" disabled={phase === "saving"}>
            <div className="edit-tabs" role="tablist" hidden={childScreen}>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "profile"}
                data-testid="settings-profile"
                onClick={() => setTab("profile")}
              >
                {t("bot.tabProfile")}
                {profileChanged ? (
                  <i className="tab-dirty" aria-label={t("bot.unsaved")} title={t("bot.unsaved")} />
                ) : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "tools"}
                data-testid="settings-tools"
                onClick={() => setTab("tools")}
              >
                {t("bot.tabTools")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "soul"}
                data-testid="settings-soul"
                onClick={() => setTab("soul")}
              >
                {t("bot.tabSoul")}
                {personaChanged ? (
                  <i className="tab-dirty" aria-label={t("bot.unsaved")} title={t("bot.unsaved")} />
                ) : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "access"}
                data-testid="settings-access"
                onClick={() => setTab("access")}
              >
                {t("bot.tabAccess")}
              </button>
            </div>
            {tab === "access" ? (
              <BotAccess
                t={t}
                profile={props.profile.name}
                botName={labelFor(props.profile)}
                access={props.access}
                mcp={props.mcp}
                keys={props.keys}
                keysOnly={keysOnly}
                onKeysBack={() => {
                  setTab("tools");
                  // A key saved meanwhile can make an action ready.
                  reloadToolsets();
                }}
                servers={settings ? settings.servers : null}
                onServers={(next) =>
                  setSettings((current) => (current ? { ...current, servers: next } : current))
                }
                onChild={setAccessChild}
              />
            ) : (
              <form
                className="edit-tab-form"
                data-testid="edit-bot-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (confirmDelete || confirmDiscard) return;
                  saveAll();
                }}
              >
                {tab === "profile" ? (
                  <>
                    <div className="edit-preview">
                      <BotAvatar
                        profile={
                          !isDefault && name.trim() && !nameError
                            ? { ...props.profile, name: name.trim() }
                            : props.profile
                        }
                        color={color}
                        label={name || letter}
                        size={72}
                        testId="edit-avatar"
                      />
                      <p className="note">{t("bot.shapeNote")}</p>
                    </div>
                    <label>
                      {t("bot.name")}
                      <input
                        value={name}
                        data-testid="edit-bot-name"
                        autoCapitalize="none"
                        aria-invalid={showNameError}
                        onChange={(event) => {
                          touch();
                          setName(event.target.value);
                        }}
                      />
                    </label>
                    {showNameError ? (
                      <p className="field-error" data-testid="edit-name-error">
                        {nameError}
                      </p>
                    ) : (
                      <p className="note">{t(note)}</p>
                    )}
                    <label>
                      {t("bot.description")}
                      <textarea
                        value={description}
                        data-testid="edit-bot-description"
                        rows={3}
                        onChange={(event) => {
                          touch();
                          setDescription(event.target.value);
                        }}
                      />
                    </label>
                    <ColorSwatches
                      value={color}
                      label={t("bot.color")}
                      onChange={(next) => {
                        touch();
                        setColor(next);
                      }}
                    />
                    <section className="copy-zone" data-testid="copy-zone">
                      <h3>{t("bot.copySection")}</h3>
                      <div className="inline-action">
                        <label>
                          {t("bot.duplicateName")}
                          <input
                            data-testid="duplicate-name"
                            value={copyName}
                            autoCapitalize="none"
                            onChange={(event) => {
                              setCopyName(event.target.value);
                              setError("");
                            }}
                          />
                        </label>
                        <PendingButton
                          className="quiet"
                          type="button"
                          testId="duplicate-bot"
                          pending={phase === "saving" && busy === "duplicate"}
                          disabled={
                            !!copyProblem ||
                            props.taken.has(copyName.trim()) ||
                            (phase === "saving" && busy !== "duplicate")
                          }
                          label={t("bot.duplicate")}
                          pendingLabel={t("pending.duplicating")}
                          onClick={() => {
                            setPhase("saving");
                            setBusy("duplicate");
                            setError("");
                            void props
                              .onDuplicate(copyName.trim())
                              .then(() => props.onClose())
                              .catch(fail);
                          }}
                        />
                      </div>
                      {copyName.trim() && copyProblem ? (
                        <p className="field-error">
                          {t(
                            copyProblem === "invalid"
                              ? "bot.nameInvalid"
                              : copyProblem === "reserved"
                                ? "bot.nameReserved"
                                : copyProblem === "empty"
                                  ? "bot.nameEmpty"
                                  : "bot.nameInvalid",
                          )}
                        </p>
                      ) : null}
                    </section>
                    <section className="danger-zone" data-testid="danger-zone">
                      <h3>{t("bot.danger")}</h3>
                      {canDeleteProfile(props.profile.name) ? (
                        <button
                          type="button"
                          className="danger"
                          data-testid="delete-bot"
                          onClick={() => {
                            setConfirmDelete(true);
                            setTypedDelete("");
                          }}
                        >
                          {t("bot.delete")}
                        </button>
                      ) : (
                        <p className="note">{t("bot.deleteDefault")}</p>
                      )}
                    </section>
                  </>
                ) : null}
                {tab === "tools" ? (
                  <div data-testid="settings-tools-panel">
                    {!settings ? <p className="note">{t("bot.modelLoading")}</p> : null}
                    {manyTools ? (
                      <label>
                        {t("bot.searchTools")}
                        <input
                          value={toolQuery}
                          data-testid="tools-search"
                          onChange={(event) => setToolQuery(event.target.value)}
                        />
                      </label>
                    ) : null}
                    {settings ? (
                      <>
                        <h3>{t("bot.toolsets")}</h3>
                        <p className="note">{t("bot.toolsetsLead")}</p>
                        {toolsets.length === 0 ? (
                          <p className="note">{t("bot.toolsEmpty")}</p>
                        ) : null}
                        {toolsets.map((toolset) => {
                          const missing = needsKey(toolset);
                          const detail = toolset.description || toolset.tools.join(", ");
                          return (
                            <Fragment key={toolset.name}>
                              <div
                                className={missing ? "tool-row needs-key" : "tool-row"}
                                data-testid={`toolset-row-${toolset.name}`}
                              >
                                <span>
                                  <strong>
                                    {toolset.label || toolset.name}
                                    {missing ? (
                                      <StatusChip
                                        tone="warn"
                                        label={t("bot.toolsetNeedsKey")}
                                        testId={`toolset-needs-key-${toolset.name}`}
                                      />
                                    ) : null}
                                  </strong>
                                  {detail ? <small>{detail}</small> : null}
                                  {missing && !props.providers ? (
                                    <button
                                      type="button"
                                      className="quiet small tool-row-key"
                                      data-testid={`toolset-add-key-${toolset.name}`}
                                      onClick={openKeys}
                                    >
                                      {t("bot.toolsetAddKey")}
                                    </button>
                                  ) : null}
                                  {props.providers && toolset.enabled ? (
                                    <button
                                      type="button"
                                      className="quiet small tool-row-key"
                                      aria-expanded={openAction === toolset.name}
                                      data-testid={`toolset-providers-${toolset.name}`}
                                      onClick={() => {
                                        setKeyDrafts({});
                                        setOpenAction((current) =>
                                          current === toolset.name ? "" : toolset.name,
                                        );
                                      }}
                                    >
                                      {t(
                                        openAction === toolset.name
                                          ? "provider.close"
                                          : missing
                                            ? "bot.toolsetAddKey"
                                            : "provider.open",
                                      )}
                                    </button>
                                  ) : null}
                                </span>
                                <button
                                  type="button"
                                  className={toolset.enabled ? "switch on" : "switch"}
                                  role="switch"
                                  aria-checked={toolset.enabled}
                                  aria-label={toolset.label || toolset.name}
                                  data-testid={`toolset-${toolset.name}`}
                                  onClick={() => {
                                    const enabled = !toolset.enabled;
                                    void props
                                      .onToggleToolset(toolset.name, enabled)
                                      .then(() => {
                                        setSettings((current) =>
                                          current
                                            ? {
                                                ...current,
                                                toolsets: current.toolsets.map((row) =>
                                                  row.name === toolset.name
                                                    ? { ...row, enabled }
                                                    : row,
                                                ),
                                              }
                                            : current,
                                        );
                                        if (enabled) {
                                          // The gateway works out again whether the action has its keys.
                                          void props
                                            .onLoadSettings()
                                            .then((next) =>
                                              setSettings((current) =>
                                                current
                                                  ? { ...current, toolsets: next.toolsets }
                                                  : current,
                                              ),
                                            )
                                            .catch(() => undefined);
                                        }
                                      })
                                      .catch(fail);
                                  }}
                                />
                              </div>
                              {props.providers && toolset.enabled && openAction === toolset.name ? (
                                <ActionProviders
                                  t={t}
                                  api={props.providers}
                                  toolset={toolset.name}
                                  agentUrl={props.actionsUrl ?? ""}
                                  onChanged={reloadToolsets}
                                  onOpenKeys={openKeys}
                                  draft={keyDrafts}
                                  onDraft={setKeyDrafts}
                                />
                              ) : null}
                            </Fragment>
                          );
                        })}
                        <h3>{t("bot.skills")}</h3>
                        <p className="note">
                          {t("bot.skillsLead")}
                          {props.skillsUrl ? (
                            <>
                              {" "}
                              <button
                                type="button"
                                className="quiet small"
                                data-testid="skills-open-web"
                                onClick={() =>
                                  void openExternal(props.skillsUrl ?? "").catch(() => undefined)
                                }
                              >
                                {t("bot.skillsManage")}
                              </button>
                            </>
                          ) : null}
                        </p>
                        {skills.length === 0 ? <p className="note">{t("bot.toolsEmpty")}</p> : null}
                        {skills.map((skill) => (
                          <div className="tool-row" key={skill.name}>
                            <span>
                              <strong>{skill.name}</strong>
                              <small>{skill.description}</small>
                            </span>
                            <button
                              type="button"
                              className={skill.enabled ? "switch on" : "switch"}
                              role="switch"
                              aria-checked={skill.enabled}
                              aria-label={skill.name}
                              data-testid={`skill-${skill.name}`}
                              onClick={() => {
                                const enabled = !skill.enabled;
                                void props
                                  .onToggleSkill(skill.name, enabled)
                                  .then(() => {
                                    setSettings({
                                      ...settings,
                                      skills: settings.skills.map((row) =>
                                        row.name === skill.name ? { ...row, enabled } : row,
                                      ),
                                    });
                                  })
                                  .catch(fail);
                              }}
                            />
                          </div>
                        ))}
                      </>
                    ) : null}
                  </div>
                ) : null}
                {tab === "soul" ? (
                  <div data-testid="settings-soul-panel">
                    <div className="model-field" data-testid="profile-model">
                      <span>{t("bot.model")}</span>
                      <button
                        type="button"
                        className="model-field-button"
                        data-testid="profile-model-open"
                        aria-expanded={modelOpen}
                        onClick={() => setModelOpen((open) => !open)}
                      >
                        {currentModel ? currentModel.label : model || t("bot.model")}
                      </button>
                      {modelState === "loading" ? (
                        <p className="note">{t("bot.modelLoading")}</p>
                      ) : null}
                      {modelState === "error" ? (
                        <p className="field-error">
                          {t("bot.modelError")}
                          <button
                            type="button"
                            className="quiet"
                            onClick={() => setModelAttempt((attempt) => attempt + 1)}
                          >
                            {t("bot.modelRetry")}
                          </button>
                        </p>
                      ) : null}
                      {modelError ? (
                        <p className="field-error" data-testid="profile-model-error">
                          {modelError}
                        </p>
                      ) : null}
                      {modelOpen && modelState === "ready" && catalog.length === 0 ? (
                        <p className="note">{t("bot.modelEmpty")}</p>
                      ) : null}
                      {modelOpen ? (
                        <ModelList
                          models={catalog}
                          selected={model}
                          label={t("bot.model")}
                          testIdPrefix="profile-model-"
                          onPick={(item) => {
                            modelTouched.current = true;
                            touch();
                            setModelError("");
                            setModel(item.id);
                            setProvider(item.provider ?? "");
                            setModelOpen(false);
                          }}
                        />
                      ) : null}
                    </div>
                    <label>
                      {t("bot.soul")}
                      <textarea
                        className="soul-input"
                        data-testid="soul-input"
                        value={soul}
                        rows={10}
                        onChange={(event) => {
                          touch();
                          setSoul(event.target.value);
                        }}
                      />
                    </label>
                    <p className="note">{t("bot.soulHelp")}</p>
                  </div>
                ) : null}
              </form>
            )}
          </fieldset>
          {error ? (
            <p className="banner" data-testid="edit-error" role="alert">
              {error}
            </p>
          ) : null}
          <PendingNote
            show={phase === "saving" && slow}
            text={
              busy === "duplicate"
                ? t("pending.slowDuplicateBot")
                : renaming
                  ? t("bot.renamingNote")
                  : t("pending.slowSaveBot")
            }
          />
        </div>
      )}
      <footer className="choices edit-footer" hidden={childScreen}>
        {confirmDiscard ? (
          <>
            <button
              type="button"
              className="quiet"
              data-testid="keep-editing"
              onClick={() => setConfirmDiscard(false)}
            >
              {t("bot.keepEditing")}
            </button>
            <button
              type="button"
              className="danger"
              data-testid="discard-changes"
              onClick={props.onClose}
            >
              {t("bot.discard")}
            </button>
          </>
        ) : confirmDelete ? (
          <>
            <button
              type="button"
              className="quiet"
              disabled={phase === "saving"}
              onClick={() => {
                if (phase === "saving") return;
                setConfirmDelete(false);
              }}
            >
              {t("nav.cancel")}
            </button>
            <PendingButton
              className="danger"
              type="button"
              testId="delete-bot-confirm"
              pending={phase === "saving" && busy === "delete"}
              disabled={
                !deleteConfirmed(typedDelete, props.profile.name) ||
                (phase === "saving" && busy !== "delete")
              }
              label={t("bot.delete")}
              pendingLabel={t("pending.deleting")}
              onClick={() => {
                setPhase("saving");
                setBusy("delete");
                setError("");
                void props
                  .onDelete()
                  .then(() => props.onClose())
                  .catch(fail);
              }}
            />
          </>
        ) : (
          <>
            <p
              className={
                mode.kind === "instant" && !mode.pending.length ? "footer-note ok" : "footer-note"
              }
              data-testid="edit-save-mode"
              data-mode={mode.kind}
            >
              {mode.kind === "form"
                ? t("bot.saveForm")
                : mode.pending.length
                  ? t("bot.savePending").replace(
                      "{tabs}",
                      mode.pending.map((key) => t(TAB_LABEL[key])).join(", "),
                    )
                  : t("bot.saveInstant")}
            </p>
            <button
              type="button"
              className="quiet"
              disabled={phase === "saving"}
              onClick={requestClose}
            >
              {dirty ? t("nav.cancel") : t("nav.close")}
            </button>
            {mode.showSave || phase === "saving" ? (
              <PendingButton
                type="button"
                pending={phase === "saving" && busy === "save"}
                disabled={!canSave && !(phase === "saving" && busy === "save")}
                label={phase === "saved" && !dirty ? t("bot.saved") : t("bot.save")}
                pendingLabel={t("pending.saving")}
                testId="save-bot"
                onClick={saveAll}
              />
            ) : null}
          </>
        )}
      </footer>
    </div>
  );

  if (props.embedded) {
    return (
      <div className="panel-edit" data-testid="edit-bot-dialog">
        {form}
      </div>
    );
  }

  return (
    <Modal
      className="sheet"
      labelledBy="edit-bot-title"
      testId="edit-bot-dialog"
      locked={phase === "saving"}
      onClose={onEscape}
    >
      {form}
    </Modal>
  );
}

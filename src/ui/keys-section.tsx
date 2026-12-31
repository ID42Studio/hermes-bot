import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { modalErrorText } from "../bots/edit-dialog";
import { gatewayFailure } from "../gateway-text";
import type { MessageKey } from "../i18n";
import { keyNameProblem, type KeyNameProblem, type KeyRow, type KeysListing } from "../keys/keys";
import { ConfirmDialog } from "./dialogs";
import { AccessSection, IntegrationRow } from "./integration-row";
import type { MenuItem } from "./menu";
import { openExternal } from "./open-external";
import { PendingButton } from "./pending-action";
import { SecretInput } from "./secret-input";

/** The gateway calls for one bot's keys. */
export interface KeysApi {
  list: () => Promise<KeysListing>;
  save: (key: string, value: string) => Promise<unknown>;
  remove: (key: string) => Promise<unknown>;
}

type Load = { state: "loading" } | { state: "error"; text: string } | { state: "ready" };

/** The key being set: an existing row, or a new custom name typed in the form. */
type Editing = { key: string; isNew: boolean; password: boolean };

const NAME_PROBLEM: Record<KeyNameProblem, MessageKey> = {
  empty: "keys.nameEmpty",
  shape: "keys.nameShape",
  taken: "keys.nameTaken",
};

/** A long env name wraps after an underscore, not in the middle of a word. */
function breakable(name: string) {
  return name.split("_").map((part, index, parts) => (
    <span key={index}>
      {part}
      {index < parts.length - 1 ? (
        <>
          _<wbr />
        </>
      ) : null}
    </span>
  ));
}

/** Enter in a field saves; it never submits a form around the section. */
function keepEnter(event: KeyboardEvent<HTMLElement>, save: () => void) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  if ((event.target as HTMLElement).tagName !== "INPUT") return;
  event.preventDefault();
  save();
}

/**
 * Access > Keys: the `.env` keys of one bot that its actions and its own
 * scripts read. A value goes to the gateway in one call and is never shown or
 * read back; a row only says whether its key is set.
 */
export function KeysSection(props: {
  t: (key: MessageKey) => string;
  api: KeysApi;
  /** Lists the advanced action keys too, without "Show more". */
  showAll?: boolean;
}) {
  const { t, api } = props;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [rows, setRows] = useState<KeyRow[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [newName, setNewName] = useState("");
  const [value, setValue] = useState("");
  const [showProblem, setShowProblem] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [saved, setSaved] = useState("");
  const [confirmRemove, setConfirmRemove] = useState("");
  const [showAll, setShowAll] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = async () => {
    const next = await api.list();
    if (!alive.current) return;
    setRows(next.rows);
    setNames(next.names);
    setLoad({ state: "ready" });
  };

  useEffect(() => {
    setLoad({ state: "loading" });
    refresh().catch((failure: unknown) => {
      if (alive.current)
        setLoad({ state: "error", text: gatewayFailure(t, modalErrorText(failure, t)) });
    });
    // Read again only on Retry; the api object is rebuilt on every render.
  }, [attempt]);

  const open = (next: Editing) => {
    setEditing(next);
    setNewName("");
    setValue("");
    setShowProblem(false);
    setFormError("");
    setSaved("");
  };

  const close = () => {
    setEditing(null);
    setValue("");
    setFormError("");
  };

  const nameProblem = editing?.isNew ? keyNameProblem(newName, names) : null;
  const key = editing ? (editing.isNew ? newName.trim() : editing.key) : "";

  const save = async () => {
    if (!editing || saving) return;
    if (nameProblem || !value.trim()) {
      setShowProblem(true);
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      await api.save(key, value);
      if (!alive.current) return;
      setValue("");
      setEditing(null);
      setSaved(key);
      await refresh().catch(() => undefined);
    } catch (failure) {
      if (alive.current) setFormError(gatewayFailure(t, modalErrorText(failure, t)));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const remove = async (name: string) => {
    await api.remove(name);
    if (!alive.current) return;
    setConfirmRemove("");
    setSaved("");
    await refresh().catch(() => undefined);
  };

  const form = editing ? (
    <div
      className="mcp-form keys-form"
      data-testid="keys-form"
      role="group"
      aria-labelledby="keys-form-title"
      onKeyDown={(event) => keepEnter(event, () => void save())}
    >
      <h4 id="keys-form-title">
        {editing.isNew ? t("keys.addTitle") : t("keys.setTitle").replace("{name}", editing.key)}
      </h4>
      {editing.isNew ? (
        <label>
          {t("keys.name")}
          <input
            value={newName}
            data-testid="keys-name"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            placeholder="MY_SERVICE_API_KEY"
            aria-invalid={showProblem && !!nameProblem}
            onChange={(event) => {
              setNewName(event.target.value);
              setFormError("");
            }}
          />
        </label>
      ) : null}
      <label>
        {t("keys.value")}
        {editing.password ? (
          <SecretInput
            t={t}
            name={t("keys.value")}
            value={value}
            data-testid="keys-value"
            autoFocus={!editing.isNew}
            onChange={(event) => {
              setValue(event.target.value);
              setFormError("");
            }}
          />
        ) : (
          <input
            value={value}
            data-testid="keys-value"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            autoFocus={!editing.isNew}
            onChange={(event) => {
              setValue(event.target.value);
              setFormError("");
            }}
          />
        )}
      </label>
      <p className="note">{t("keys.valueHint")}</p>
      {showProblem && (nameProblem || !value.trim()) ? (
        <p className="field-error" data-testid="keys-problem">
          {t(nameProblem ? NAME_PROBLEM[nameProblem] : "keys.valueEmpty")}
        </p>
      ) : null}
      {formError ? (
        <p className="banner" role="alert" data-testid="keys-error">
          {formError}
        </p>
      ) : null}
      <div className="mcp-form-actions">
        <button type="button" className="quiet" disabled={saving} onClick={close}>
          {t("nav.cancel")}
        </button>
        <PendingButton
          type="button"
          testId="keys-save"
          pending={saving}
          label={t("keys.save")}
          pendingLabel={t("pending.saving")}
          onClick={() => void save()}
        />
      </div>
    </div>
  ) : null;

  const menuFor = (row: KeyRow): MenuItem[] => {
    const items: MenuItem[] = [];
    if (row.url) {
      items.push({
        label: t("keys.getKey"),
        testId: `keys-get-${row.key}`,
        onSelect: () => void openExternal(row.url).catch(() => undefined),
      });
    }
    if (row.set) {
      items.push({
        label: t("keys.remove"),
        danger: true,
        testId: `keys-remove-${row.key}`,
        onSelect: () => setConfirmRemove(row.key),
      });
    }
    return items;
  };

  const detail = (row: KeyRow): string => {
    const usedBy = row.tools.length
      ? t("keys.usedBy").replace("{tools}", row.tools.join(", "))
      : "";
    return [row.description, usedBy].filter(Boolean).join(" · ");
  };

  const rowFor = (row: KeyRow) => {
    if (editing && !editing.isNew && editing.key === row.key) {
      return <li key={row.key}>{form}</li>;
    }
    return (
      <IntegrationRow
        key={row.key}
        testId={`keys-row-${row.key}`}
        title={<code>{breakable(row.key)}</code>}
        status={{
          tone: row.set ? "ok" : "off",
          label: t(row.set ? "keys.state.set" : "keys.state.unset"),
          testId: `keys-state-${row.key}`,
        }}
        detail={detail(row) || undefined}
        detailTitle={detail(row) || undefined}
        action={{
          label: t(row.set ? "keys.replace" : "keys.set"),
          disabled: !!editing,
          testId: `keys-set-${row.key}`,
          onClick: () => open({ key: row.key, isNew: false, password: row.password }),
        }}
        menu={{
          label: t("access.moreFor").replace("{name}", row.key),
          testId: `keys-more-${row.key}`,
          disabled: !!editing,
          items: menuFor(row),
        }}
      >
        {saved === row.key ? (
          <p className="note access-row-note" role="status" data-testid={`keys-saved-${row.key}`}>
            {t("keys.saved")}
          </p>
        ) : null}
      </IntegrationRow>
    );
  };

  const toolRows = rows.filter((row) => row.group === "tool");
  // Keys that are set, and the common ones, show at once; the rest wait behind "Show all".
  const shownTools =
    showAll || props.showAll ? toolRows : toolRows.filter((row) => row.set || !row.advanced);
  const hiddenTools = toolRows.length - shownTools.length;
  const customRows = rows.filter((row) => row.group === "custom");

  return (
    <AccessSection
      title={t("keys.title")}
      testId="keys-section"
      add={
        editing || load.state !== "ready"
          ? null
          : {
              label: t("keys.add"),
              testId: "keys-add",
              onClick: () => open({ key: "", isNew: true, password: true }),
            }
      }
    >
      <p className="note access-lead">{t("keys.lead")}</p>
      {load.state === "loading" ? <p className="note">{t("bot.modelLoading")}</p> : null}
      {load.state === "error" ? (
        <p className="field-error" role="alert" data-testid="keys-load-error">
          {load.text}{" "}
          <button type="button" className="quiet small" onClick={() => setAttempt((n) => n + 1)}>
            {t("bot.modelRetry")}
          </button>
        </p>
      ) : null}
      {load.state === "ready" ? (
        <>
          <h4 className="access-subtitle">{t("keys.tools")}</h4>
          {toolRows.length === 0 ? (
            <p className="note" data-testid="keys-tools-empty">
              {t("keys.toolsEmpty")}
            </p>
          ) : (
            <ul className="access-list keys-list" data-testid="keys-tools">
              {shownTools.map(rowFor)}
            </ul>
          )}
          {hiddenTools > 0 ? (
            <button
              type="button"
              className="quiet small keys-show-all"
              data-testid="keys-show-all"
              onClick={() => setShowAll(true)}
            >
              {t("keys.showAll").replace("{count}", String(hiddenTools))}
            </button>
          ) : null}
          <h4 className="access-subtitle">{t("keys.custom")}</h4>
          {editing?.isNew ? form : null}
          {customRows.length === 0 && !editing?.isNew ? (
            <p className="note" data-testid="keys-custom-empty">
              {t("keys.customEmpty")}
            </p>
          ) : null}
          {customRows.length > 0 ? (
            <ul className="access-list keys-list" data-testid="keys-custom">
              {customRows.map(rowFor)}
            </ul>
          ) : null}
        </>
      ) : null}
      {confirmRemove ? (
        <ConfirmDialog
          title={t("keys.removeTitle").replace("{name}", confirmRemove)}
          body={t("keys.removeConfirm")}
          confirmLabel={t("keys.remove")}
          cancelLabel={t("nav.cancel")}
          pendingLabel={t("pending.deleting")}
          slowText={t("pending.deleting")}
          errorFallback={t("keys.removeFailed")}
          danger
          testId="keys-confirm-remove"
          onCancel={() => setConfirmRemove("")}
          onConfirm={() => remove(confirmRemove)}
        />
      ) : null}
    </AccessSection>
  );
}

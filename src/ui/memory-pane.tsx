import { useCallback, useEffect, useState } from "react";
import type { MessageKey } from "../i18n";
import { modalErrorText } from "../bots/edit-dialog";
import {
  groupMemory,
  memoryEditProblem,
  memoryUnsupported,
  type MemoryApi,
  type MemoryEntry,
  type MemorySource,
} from "../bots/memory";
import { FormError, PendingButton, PendingNote, usePendingAction } from "./pending-action";
import { useOverlay } from "./overlays";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; entries: MemoryEntry[]; provider: string }
  | { kind: "unsupported" }
  | { kind: "failed"; message: string };

const SECTIONS: { source: MemorySource; title: MessageKey; empty: MessageKey }[] = [
  { source: "profile", title: "memory.aboutYou", empty: "memory.aboutYouEmpty" },
  { source: "memory", title: "memory.notes", empty: "memory.notesEmpty" },
];

/**
 * Memory tab of the conversation panel: what the open bot keeps between
 * conversations, in the two groups Hermes keeps (about the person, and the
 * bot's own notes). Each entry opens to its full text and can be edited or
 * deleted on its own, or everything deleted at once from the foot of the tab.
 *
 * Hermes reads memory into the prompt when a conversation starts, so a delete
 * takes effect from the next conversation. The intro says so.
 */
export function MemoryPane(props: { t: (key: MessageKey) => string; api: MemoryApi }) {
  const { t, api } = props;
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [full, setFull] = useState<Record<string, string>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const action = usePendingAction();

  const reload = useCallback(() => {
    return api.load().then(
      (overview) => {
        setLoad({ kind: "ready", entries: overview.entries, provider: overview.provider });
        setFull({});
      },
      (failure: unknown) => {
        setLoad(
          memoryUnsupported(failure)
            ? { kind: "unsupported" }
            : { kind: "failed", message: modalErrorText(failure, t) },
        );
      },
    );
  }, [api, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const describe = (error: unknown, fallback: string) => {
    const text = error instanceof Error ? error.message : String(error ?? "");
    if (isStale(error)) return t(editId ? "memory.staleEdit" : "memory.stale");
    // memory_tool's budget refusal: "Replacement would put memory at N/M chars."
    if (text.includes("Replacement would put memory")) return t("memory.tooLong");
    if (text.includes("empty memory")) return t("memory.editEmpty");
    return modalErrorText(error, t) || fallback;
  };

  /**
   * Runs one change. A refused delete still refreshes: a stale entry is gone or
   * moved. A refused edit keeps the list and the draft so the text can be
   * shortened, unless the entry changed on the gateway: then the draft names an
   * entry that no longer exists, so the editor closes and the list reloads.
   */
  const run = (
    work: () => Promise<void>,
    done: () => void,
    refreshOnFailure = true,
    onStale?: () => void,
  ) => {
    setNotice("");
    let stale = false;
    const tracked = async () => {
      try {
        await work();
      } catch (error) {
        stale = isStale(error);
        throw error;
      }
    };
    void action.run(tracked, t("error.http"), { describe }).then((ok) => {
      if (ok) {
        action.finish();
        done();
      } else if (stale) {
        onStale?.();
      }
      if (ok || refreshOnFailure || stale) void reload();
    });
  };

  const cancelEdit = () => {
    setEditId(null);
    action.setError("");
  };
  // Escape (and Android back) cancels an open edit before it closes the panel.
  useOverlay("inline", editId !== null, cancelEdit);

  /** Opens the editor on the whole entry, reading it first when the card was cut. */
  const startEdit = (entry: MemoryEntry) => {
    setConfirmId(null);
    setConfirmAll(false);
    action.setError("");
    const known = full[entry.id] ?? (entry.truncated ? null : entry.body);
    if (known !== null) {
      setDraft(known);
      setEditId(entry.id);
      return;
    }
    void api.read(entry.id).then(
      (content) => {
        setFull((current) => ({ ...current, [entry.id]: content }));
        setDraft(content);
        setEditId(entry.id);
      },
      (failure: unknown) => action.setError(describe(failure, t("error.http"))),
    );
  };

  const problem = editId ? memoryEditProblem(draft) : null;

  const showAll = (entry: MemoryEntry) => {
    void api.read(entry.id).then(
      (content) => setFull((current) => ({ ...current, [entry.id]: content })),
      (failure: unknown) => action.setError(describe(failure, t("error.http"))),
    );
  };

  const busy = action.pending;
  const entries = load.kind === "ready" ? load.entries : [];
  const groups = groupMemory(entries);

  return (
    <div className="memory-pane activity-stack" data-testid="memory-pane">
      <div className="memory-intro">
        <p className="note">{t("memory.intro")}</p>
        <button
          type="button"
          className="quiet small-action"
          data-testid="memory-refresh"
          disabled={busy || load.kind === "loading"}
          onClick={() => {
            setNotice("");
            action.setError("");
            setLoad({ kind: "loading" });
            void reload();
          }}
        >
          {t("memory.refresh")}
        </button>
      </div>
      {load.kind === "loading" ? <p className="note">{t("memory.loading")}</p> : null}
      {load.kind === "unsupported" ? (
        <p className="note" data-testid="memory-unsupported">
          {t("memory.unsupported")}
        </p>
      ) : null}
      {load.kind === "failed" ? <FormError text={load.message} testId="memory-load-error" /> : null}
      {load.kind === "ready" && load.provider ? (
        <p className="note" data-testid="memory-provider">
          {t("memory.provider").replace("{name}", load.provider)}
        </p>
      ) : null}
      {load.kind === "ready"
        ? SECTIONS.map((section) => (
            <section
              key={section.source}
              className="info-card"
              data-testid={`memory-section-${section.source}`}
            >
              <header className="info-card-head">
                <h3>{t(section.title)}</h3>
                {groups[section.source].length > 0 ? (
                  <span className="memory-count">{groups[section.source].length}</span>
                ) : null}
              </header>
              {groups[section.source].length === 0 ? (
                <p className="note">{t(section.empty)}</p>
              ) : (
                <ul className="memory-list">
                  {groups[section.source].map((entry) => (
                    <MemoryRow
                      key={entry.id}
                      t={t}
                      entry={entry}
                      text={full[entry.id] ?? entry.body}
                      open={openId === entry.id}
                      complete={!entry.truncated || entry.id in full}
                      busy={busy}
                      confirming={confirmId === entry.id}
                      onToggle={() => {
                        if (editId === entry.id) return;
                        setOpenId(openId === entry.id ? null : entry.id);
                      }}
                      editing={editId === entry.id}
                      draft={draft}
                      problem={problem}
                      onDraft={setDraft}
                      onEdit={() => startEdit(entry)}
                      onCancelEdit={cancelEdit}
                      onSave={() => {
                        if (problem) return;
                        run(
                          () => api.edit(entry.id, draft),
                          () => {
                            setEditId(null);
                            setOpenId(null);
                            setNotice(t("memory.saved"));
                          },
                          false,
                          () => setEditId(null),
                        );
                      }}
                      onShowAll={() => showAll(entry)}
                      onDelete={() => {
                        setEditId(null);
                        setConfirmAll(false);
                        setConfirmId(entry.id);
                      }}
                      onCancel={() => setConfirmId(null)}
                      onConfirm={() =>
                        run(
                          () => api.remove(entry.id),
                          () => {
                            setConfirmId(null);
                            setOpenId(null);
                            setNotice(t("memory.deleted"));
                          },
                        )
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
          ))
        : null}
      {notice ? (
        <p className="note" role="status" data-testid="memory-notice">
          {notice}
        </p>
      ) : null}
      <FormError text={action.error} testId="memory-error" />
      <PendingNote show={action.slow} text={t(editId ? "memory.slowSave" : "memory.slow")} />
      {load.kind === "ready" && entries.length > 0 ? (
        <div className="memory-foot">
          {confirmAll ? (
            <div className="inline-confirm" role="alert" data-testid="memory-clear-confirm">
              <span>{t("memory.clearConfirm")}</span>
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={() => setConfirmAll(false)}
              >
                {t("nav.cancel")}
              </button>
              <PendingButton
                type="button"
                className="danger"
                testId="memory-clear-yes"
                pending={busy}
                label={t("memory.clearAll")}
                pendingLabel={t("pending.deleting")}
                onClick={() =>
                  run(
                    () => api.reset("all"),
                    () => {
                      setConfirmAll(false);
                      setOpenId(null);
                      setNotice(t("memory.cleared"));
                    },
                  )
                }
              />
            </div>
          ) : (
            <button
              type="button"
              className="quiet danger-text"
              data-testid="memory-clear"
              disabled={busy}
              onClick={() => {
                setConfirmId(null);
                setConfirmAll(true);
              }}
            >
              {t("memory.clearAll")}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The gateway's refusal when an entry changed since the list was drawn. */
function isStale(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return text.includes("stale");
}

function MemoryRow(props: {
  t: (key: MessageKey) => string;
  entry: MemoryEntry;
  text: string;
  open: boolean;
  complete: boolean;
  busy: boolean;
  confirming: boolean;
  editing: boolean;
  draft: string;
  problem: "empty" | "delimiter" | null;
  onDraft: (text: string) => void;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: () => void;
  onToggle: () => void;
  onShowAll: () => void;
  onDelete: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, entry } = props;
  const lines = props.text.split("\n");
  // The title is the entry's first line. Opened, the text goes on from there.
  const titled = (lines[0] ?? "").replace(/^#+\s*/, "").trim() === entry.title;
  const detail = titled ? lines.slice(1).join("\n").trim() : props.text;
  const rest = detail.replace(/\s+/g, " ").trim();
  return (
    <li className="memory-row" data-testid={`memory-entry-${entry.source}`}>
      <button
        type="button"
        className="history-open-row memory-open-row"
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <strong>{entry.title}</strong>
        {!props.open && rest ? <small>{rest}</small> : null}
      </button>
      {props.editing ? (
        <div className="memory-detail memory-edit">
          <textarea
            value={props.draft}
            rows={Math.min(12, Math.max(4, props.draft.split("\n").length + 1))}
            data-testid="memory-edit-input"
            aria-label={t("memory.editLabel")}
            disabled={props.busy}
            onChange={(event) => props.onDraft(event.target.value)}
          />
          {props.problem === "delimiter" ? (
            <p className="note" role="alert" data-testid="memory-edit-problem">
              {t("memory.editDelimiter")}
            </p>
          ) : null}
          <span className="memory-actions">
            <button
              type="button"
              className="quiet"
              disabled={props.busy}
              onClick={props.onCancelEdit}
            >
              {t("nav.cancel")}
            </button>
            <PendingButton
              type="button"
              className="primary"
              testId="memory-edit-save"
              pending={props.busy}
              disabled={props.problem !== null}
              label={t("memory.save")}
              pendingLabel={t("memory.saving")}
              onClick={props.onSave}
            />
          </span>
        </div>
      ) : props.open ? (
        <div className="memory-detail">
          {detail ? (
            <p className="memory-body" data-testid="memory-body">
              {detail}
            </p>
          ) : null}
          <span className="memory-actions">
            {props.complete ? null : (
              <button type="button" className="quiet" onClick={props.onShowAll}>
                {t("memory.showAll")}
              </button>
            )}
            {props.confirming ? null : (
              <button
                type="button"
                className="quiet"
                data-testid="memory-edit"
                disabled={props.busy}
                onClick={props.onEdit}
              >
                {t("memory.edit")}
              </button>
            )}
            {props.confirming ? null : (
              <button
                type="button"
                className="quiet danger-text"
                data-testid="memory-delete"
                disabled={props.busy}
                onClick={props.onDelete}
              >
                {t("memory.delete")}
              </button>
            )}
          </span>
        </div>
      ) : null}
      {props.confirming ? (
        <div className="inline-confirm" role="alert" data-testid="memory-delete-confirm">
          <span>{t("memory.deleteConfirm")}</span>
          <button type="button" className="quiet" disabled={props.busy} onClick={props.onCancel}>
            {t("nav.cancel")}
          </button>
          <PendingButton
            type="button"
            className="danger"
            testId="memory-delete-yes"
            pending={props.busy}
            label={t("memory.delete")}
            pendingLabel={t("pending.deleting")}
            onClick={props.onConfirm}
          />
        </div>
      ) : null}
    </li>
  );
}

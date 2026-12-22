import { useEffect, useRef, useState } from "react";
import { modalErrorText } from "../bots/edit-dialog";
import { Modal, ModalHead } from "./modal";
import { PlusIcon } from "./icons";
import { FormError, PendingButton, PendingNote, usePendingAction } from "./pending-action";
import type { MessageKey } from "../i18n";
import { orderSessions, type StoredSession } from "../bots/history";

export function HistorySheet(props: {
  t: (key: MessageKey) => string;
  onClose: () => void;
  onLoad: (query: string) => Promise<StoredSession[]>;
  onOpen: (row: StoredSession) => void;
  onPin: (row: StoredSession) => Promise<void>;
  onArchive: (row: StoredSession) => Promise<void>;
  onRename: (row: StoredSession, title: string) => Promise<void>;
  onDelete: (row: StoredSession) => Promise<void>;
  onExport: (row: StoredSession) => Promise<string>;
  onCreate?: (title: string) => Promise<void>;
  /** Render inside the side panel instead of a modal. */
  embedded?: boolean;
  /** Compact card: a few conversations, the open one first. */
  card?: boolean;
  activeId?: string | null;
  /** Profile whose chats this sheet is showing. A change reloads the list. */
  profile?: string;
  /** False while the gateway socket is down. The list loads once it is open. */
  connected?: boolean;
  /** Increments when the gateway reports `sessions.changed` for this profile. */
  listEpoch?: number;
}) {
  const { t } = props;
  const profile = props.profile ?? "";
  const connected = props.connected !== false;
  const listEpoch = props.listEpoch ?? 0;
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<StoredSession[]>([]);
  const [notice, setNotice] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [loadTick, setLoadTick] = useState(0);
  const [loading, setLoading] = useState(connected);
  const action = usePendingAction();
  const setLoadError = action.setError;
  const createAction = usePendingAction();
  const busy = action.pending || createAction.pending;
  const ordered = orderSessions(rows, "");
  const showEmpty =
    !loading && !action.error && ordered.active.length === 0 && ordered.archived.length === 0;
  const [moreChats, setMoreChats] = useState(false);
  const generation = useRef(0);
  const shownProfile = useRef(profile);
  const queryRef = useRef(query);
  const rowsRef = useRef(rows);
  const seenProfile = useRef<string | null>(null);
  const loadedProfile = useRef<string | null>(null);
  /** One follow-up load per profile and active id, so a missing id cannot loop. */
  const followedActive = useRef<string | null>(null);
  queryRef.current = query;
  rowsRef.current = rows;

  const reload = (next = queryRef.current) => {
    const id = ++generation.current;
    const asked = shownProfile.current;
    setLoading(true);
    void props
      .onLoad(next)
      .then((loaded) => {
        if (id !== generation.current || asked !== shownProfile.current) return;
        loadedProfile.current = asked;
        setRows(loaded);
        setLoadError("");
        setLoading(false);
        setLoadTick((tick) => tick + 1);
      })
      .catch((failure: unknown) => {
        if (id !== generation.current || asked !== shownProfile.current) return;
        setLoadError(modalErrorText(failure, t));
        setLoading(false);
      });
  };

  useEffect(() => {
    shownProfile.current = profile;
    if (!connected) {
      setLoading(false);
      return () => {
        generation.current += 1;
      };
    }
    if (seenProfile.current !== null && seenProfile.current !== profile) {
      setRows([]);
      setLoadError("");
      loadedProfile.current = null;
      followedActive.current = null;
    }
    seenProfile.current = profile;
    reload("");
    return () => {
      generation.current += 1;
    };
  }, [profile, connected, listEpoch]);

  useEffect(() => {
    if (!connected) return;
    const active = props.activeId;
    if (!active || loadedProfile.current !== profile) return;
    if (rowsRef.current.some((row) => row.id === active)) return;
    const mark = `${profile}:${active}`;
    if (followedActive.current === mark) return;
    followedActive.current = mark;
    reload();
  }, [props.activeId, connected, profile, loadTick]);

  const act = (work: Promise<void>, done?: () => void) => {
    if (busy) return;
    void action
      .run(
        async () => {
          await work;
          done?.();
        },
        t("error.http"),
        {
          describe: (error, fallback) => modalErrorText(error, t) || fallback,
        },
      )
      .then((ok) => {
        if (!ok) return;
        action.finish();
        reload();
      });
  };

  const close = () => {
    if (busy) return;
    if (deleteId) setDeleteId(null);
    else props.onClose();
  };

  const create = () => {
    if (!props.onCreate || busy) return;
    void createAction
      .run(
        async () => {
          await props.onCreate?.(t("history.new"));
        },
        t("error.http"),
        { describe: (error, fallback) => modalErrorText(error, t) || fallback },
      )
      .then((ok) => {
        if (!ok) return;
        createAction.finish();
        reload();
      });
  };

  const form = (
    <form
      className={props.embedded ? "panel-form" : "wide"}
      onSubmit={(event) => {
        event.preventDefault();
        reload(query);
      }}
    >
      {props.embedded ? null : (
        <ModalHead
          title={t("history.open")}
          closeLabel={t("nav.close")}
          closeTestId="history-close"
          closeDisabled={busy}
          onClose={close}
        />
      )}
      {props.onCreate ? (
        <PendingButton
          type="button"
          className="primary history-new"
          testId="history-new"
          pending={createAction.pending}
          disabled={action.pending}
          label={t("history.new")}
          icon={<PlusIcon />}
          pendingLabel={t("pending.creating")}
          onClick={create}
        />
      ) : null}
      <PendingNote
        show={createAction.slow}
        text={t("pending.slowNewChat")}
        testId="history-new-status"
      />
      <FormError text={createAction.error} testId="history-new-error" />
      <label>
        {t("history.search")}
        <input
          value={query}
          data-testid="history-search"
          disabled={busy}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            reload(next);
          }}
        />
      </label>
      {showEmpty ? <p className="note">{t("history.empty")}</p> : null}
      <ul className="history-list" data-testid="history-list">
        {ordered.active.map((row) => (
          <SessionRow
            key={row.id}
            t={t}
            row={row}
            renaming={renameId === row.id}
            rename={rename}
            onRenameChange={setRename}
            onOpen={() => props.onOpen(row)}
            pending={busy}
            onPin={() => act(props.onPin(row))}
            onArchive={() => act(props.onArchive(row))}
            onStartRename={() => {
              setRenameId(row.id);
              setRename(row.title);
            }}
            onCommitRename={() => {
              act(props.onRename(row, rename.trim()), () => setRenameId(null));
            }}
            confirming={deleteId === row.id}
            onDelete={() => setDeleteId(row.id)}
            onCancelDelete={() => setDeleteId(null)}
            onConfirmDelete={() => {
              act(props.onDelete(row), () => setDeleteId(null));
            }}
            onExport={() => {
              void props
                .onExport(row)
                .then((text) => {
                  setNotice(text ? t("history.exported") : t("error.http"));
                })
                .catch((failure: unknown) => action.setError(modalErrorText(failure, t)));
            }}
          />
        ))}
      </ul>
      {ordered.archived.length > 0 ? (
        <>
          <h3>{t("history.archived")}</h3>
          <ul className="history-list">
            {ordered.archived.map((row) => (
              <SessionRow
                key={row.id}
                t={t}
                row={row}
                renaming={false}
                rename=""
                onRenameChange={() => undefined}
                onOpen={() => props.onOpen(row)}
                pending={busy}
                onPin={() => act(props.onPin(row))}
                onArchive={() => act(props.onArchive(row))}
                onStartRename={() => undefined}
                onCommitRename={() => undefined}
                confirming={deleteId === row.id}
                onDelete={() => setDeleteId(row.id)}
                onCancelDelete={() => setDeleteId(null)}
                onConfirmDelete={() => {
                  act(props.onDelete(row), () => setDeleteId(null));
                }}
                onExport={() => {
                  void props.onExport(row).then(() => setNotice(t("history.exported")));
                }}
              />
            ))}
          </ul>
        </>
      ) : null}
      {notice ? (
        <p className="note" data-testid="history-exported">
          {notice}
        </p>
      ) : null}
      <FormError text={action.error} />
      <PendingNote
        show={action.slow}
        text={deleteId ? t("pending.slowDeleteChat") : t("pending.slowHistory")}
      />
    </form>
  );

  if (props.card) {
    const preview = 4;
    const active = ordered.active;
    const current = active.find((row) => row.id === props.activeId);
    const ranked = current ? [current, ...active.filter((row) => row.id !== current.id)] : active;
    const shown = moreChats ? ranked : ranked.slice(0, preview);
    return (
      <section className="info-card" data-testid="history-sheet">
        <header className="info-card-head">
          <h3>{t("panel.conversations")}</h3>
          {props.onCreate ? (
            <PendingButton
              type="button"
              className="quiet small-action"
              testId="history-new"
              pending={createAction.pending}
              disabled={action.pending}
              label={t("history.new")}
              icon={<PlusIcon />}
              pendingLabel={t("pending.creating")}
              onClick={create}
            />
          ) : null}
        </header>
        <PendingNote
          show={createAction.slow}
          text={t("pending.slowNewChat")}
          testId="history-new-status"
        />
        <FormError text={createAction.error} testId="history-new-error" />
        {action.error ? (
          <p className="banner" role="alert" data-testid="history-load-error">
            {action.error}{" "}
            <button type="button" data-testid="history-load-retry" onClick={() => reload()}>
              {t("history.retry")}
            </button>
          </p>
        ) : showEmpty ? (
          <p className="note" data-testid="history-empty">
            {t("history.empty")}
          </p>
        ) : null}
        <ul className="history-list" data-testid="history-list">
          {shown.map((row) => (
            <li key={row.id} data-testid={`session-${row.id}`}>
              <button
                type="button"
                className={
                  row.id === props.activeId ? "history-open-row selected" : "history-open-row"
                }
                disabled={busy}
                onClick={() => props.onOpen(row)}
              >
                <strong>{row.botChat ? t("bot.continuous") : row.title}</strong>
                {row.preview ? <small>{row.preview}</small> : null}
              </button>
            </li>
          ))}
        </ul>
        {ranked.length > preview ? (
          <button
            type="button"
            className="text-more"
            onClick={() => setMoreChats((value) => !value)}
          >
            {moreChats ? t("panel.showLess") : t("panel.showMore")}
          </button>
        ) : null}
        {ordered.archived.length > 0 ? (
          <>
            <h4 className="history-archived">{t("history.archived")}</h4>
            <ul className="history-list">
              {ordered.archived.map((row) => (
                <li key={row.id} data-testid={`session-${row.id}`}>
                  <button
                    type="button"
                    className="history-open-row"
                    disabled={busy}
                    onClick={() => props.onOpen(row)}
                  >
                    <strong>{row.title}</strong>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    );
  }

  if (props.embedded) {
    return (
      <div className="panel-fill" data-testid="history-sheet">
        {form}
      </div>
    );
  }

  return (
    <Modal
      className="sheet"
      label={t("history.open")}
      testId="history-sheet"
      locked={busy}
      onClose={close}
    >
      {form}
    </Modal>
  );
}

function SessionRow(props: {
  t: (key: MessageKey) => string;
  row: StoredSession;
  renaming: boolean;
  rename: string;
  onRenameChange: (value: string) => void;
  onOpen: () => void;
  pending: boolean;
  onPin: () => void;
  onArchive: () => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  confirming: boolean;
  onDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onExport: () => void;
}) {
  const { t, row } = props;
  return (
    <li data-testid={`session-${row.id}`}>
      <button
        type="button"
        className="history-open-row"
        disabled={props.pending}
        onClick={props.onOpen}
      >
        <strong>{row.botChat ? t("bot.continuous") : row.title}</strong>
        {row.preview ? <small>{row.preview}</small> : null}
      </button>
      <span className="history-actions">
        <button type="button" className="quiet" disabled={props.pending} onClick={props.onPin}>
          {row.pinned ? t("history.unpin") : t("history.pin")}
        </button>
        {row.botChat ? null : (
          <button
            type="button"
            className="quiet"
            disabled={props.pending}
            onClick={props.onArchive}
          >
            {row.archived ? t("history.unarchive") : t("history.archive")}
          </button>
        )}
        {row.botChat ? null : (
          <button
            type="button"
            className="quiet"
            disabled={props.pending}
            onClick={props.onStartRename}
          >
            {t("history.rename")}
          </button>
        )}
        <button type="button" className="quiet" disabled={props.pending} onClick={props.onExport}>
          {t("history.export")}
        </button>
        {row.botChat ? null : (
          <button
            type="button"
            className="quiet danger-text"
            data-testid={`history-delete-${row.id}`}
            disabled={props.pending}
            onClick={props.onDelete}
          >
            {t("history.delete")}
          </button>
        )}
      </span>
      {props.confirming ? (
        <div className="inline-confirm" role="alert" data-testid="history-delete-confirm">
          <span>{t("history.deleteConfirm")}</span>
          <button
            type="button"
            className="quiet"
            disabled={props.pending}
            onClick={props.onCancelDelete}
          >
            {t("nav.cancel")}
          </button>
          <PendingButton
            className="danger"
            type="button"
            testId="history-delete-yes"
            pending={props.pending}
            label={t("history.delete")}
            pendingLabel={t("pending.deleting")}
            onClick={props.onConfirmDelete}
          />
        </div>
      ) : null}
      {props.renaming ? (
        <label>
          {t("history.rename")}
          <input
            value={props.rename}
            data-testid="history-rename-input"
            disabled={props.pending}
            onChange={(event) => props.onRenameChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                props.onCommitRename();
              }
            }}
          />
        </label>
      ) : null}
    </li>
  );
}

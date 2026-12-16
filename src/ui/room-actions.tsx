import { Fragment, useState } from "react";
import type { RoomSupport } from "../bots/rooms";
import type { MessageKey } from "../i18n";
import { ChevronLeftIcon } from "./icons";
import { modalErrorText } from "../bots/edit-dialog";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import type { MenuItem } from "./menu";
import { ConfirmDialog } from "./dialogs";

export function RoomActions(props: {
  t: (key: MessageKey) => string;
  support: RoomSupport;
  name: string;
  onBack: () => void;
  onRename: (name: string) => Promise<void>;
  onDisband: () => Promise<void>;
  onAct: (method: string, params?: Record<string, unknown>) => Promise<string>;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [confirmDisband, setConfirmDisband] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [notes, setNotes] = useState("");
  const renameAction = usePendingAction();
  const contextAction = usePendingAction();

  const startRename = () => {
    setName(props.name);
    setRenaming(true);
  };

  if (renaming) {
    return (
      <form
        className="room-panel inline-rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (renameAction.pending) return;
          void renameAction
            .run(
              async () => {
                await props.onRename(name);
                setRenaming(false);
              },
              props.t("error.http"),
              { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
            )
            .then((ok) => {
              if (ok) renameAction.finish();
            });
        }}
      >
        <input
          value={name}
          autoFocus
          disabled={renameAction.pending}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setName(event.target.value)}
          aria-label={props.t("room.name")}
          required
        />
        <PendingButton
          pending={renameAction.pending}
          label={props.t("room.rename")}
          pendingLabel={props.t("pending.saving")}
        />
        <button
          className="quiet"
          type="button"
          disabled={renameAction.pending}
          onClick={() => setRenaming(false)}
        >
          {props.t("nav.cancel")}
        </button>
        <FormError text={renameAction.error} />
        <PendingNote show={renameAction.slow} text={props.t("pending.slowRenameRoom")} />
      </form>
    );
  }
  // Only the actions this gateway advertises. A method the server does not serve
  // must not be on screen: the tap would die in a notice the user cannot act on.
  const roomMenuItems = (): MenuItem[] => {
    const items: MenuItem[] = [];
    if (props.support.stop) {
      items.push({
        label: props.t("room.stop"),
        testId: "room-stop",
        onSelect: () => props.onAct("groups.stop"),
      });
    }
    if (props.support.retry) {
      items.push({
        label: props.t("room.retry"),
        testId: "room-retry",
        onSelect: () => props.onAct("groups.retry"),
      });
    }
    if (props.support.continue) {
      items.push({
        label: props.t("room.continue"),
        testId: "room-continue",
        onSelect: () => props.onAct("groups.continue"),
      });
    }
    if (props.support.discard) {
      items.push({
        label: props.t("room.discard"),
        testId: "room-discard",
        onSelect: () => props.onAct("groups.discard"),
      });
    }
    if (props.support.context) {
      items.push({
        label: props.t("room.context"),
        testId: "room-context",
        onSelect: () => setContextOpen(true),
      });
    }
    if (props.support.download) {
      items.push({
        label: props.t("room.download"),
        testId: "room-download",
        onSelect: () => props.onAct("groups.attachment.download", { attachment_id: "latest" }),
      });
    }
    items.push({ label: props.t("room.rename"), testId: "room-rename", onSelect: startRename });
    items.push({
      label: props.t("room.disband"),
      testId: "disband",
      danger: true,
      separated: true,
      onSelect: () => setConfirmDisband(true),
    });
    return items;
  };

  return (
    <div className="room-panel" data-testid="room-menu">
      <button
        type="button"
        className="ghost panel-back"
        data-testid="panel-back"
        aria-label={props.t("panel.back")}
        title={props.t("panel.back")}
        onClick={props.onBack}
      >
        <ChevronLeftIcon />
        <span>{props.t("panel.back")}</span>
      </button>
      {/* The panel header already names the room. The actions read as one list,
          with the destructive one last, under a rule, in red. */}
      <div className="room-panel-actions">
        {roomMenuItems().map((item) => (
          <Fragment key={item.testId ?? item.label}>
            {item.separated ? <hr className="room-panel-sep" /> : null}
            <button
              type="button"
              className={item.danger ? "room-action danger-text" : "room-action"}
              data-testid={item.testId}
              onClick={item.onSelect}
            >
              {item.label}
            </button>
          </Fragment>
        ))}
      </div>
      {contextOpen ? (
        <Modal
          label={props.t("room.context")}
          closeOnBackdrop={false}
          locked={contextAction.pending}
          onClose={() => {
            if (!contextAction.pending) setContextOpen(false);
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (contextAction.pending) return;
              void contextAction
                .run(
                  async () => {
                    const message = await props.onAct("groups.context", { purpose, notes });
                    if (message) throw new Error(message);
                    setContextOpen(false);
                  },
                  props.t("error.http"),
                  { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
                )
                .then((ok) => {
                  if (ok) contextAction.finish();
                });
            }}
          >
            <ModalHead
              title={props.t("room.context")}
              closeLabel={props.t("nav.close")}
              closeDisabled={contextAction.pending}
              onClose={() => {
                if (!contextAction.pending) setContextOpen(false);
              }}
            />
            <LockedFields locked={contextAction.pending}>
              <p className="note">{props.t("room.contextNote")}</p>
              <label>
                {props.t("room.purpose")}
                <input value={purpose} onChange={(event) => setPurpose(event.target.value)} />
              </label>
              <label>
                {props.t("room.notes")}
                <textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={3}
                />
              </label>
            </LockedFields>
            <FormError text={contextAction.error} />
            <PendingNote show={contextAction.slow} text={props.t("pending.slowSaveContext")} />
            <div className="choices">
              <button
                className="quiet"
                type="button"
                disabled={contextAction.pending}
                onClick={() => setContextOpen(false)}
              >
                {props.t("nav.cancel")}
              </button>
              <PendingButton
                pending={contextAction.pending}
                label={props.t("room.contextSave")}
                pendingLabel={props.t("pending.saving")}
              />
            </div>
          </form>
        </Modal>
      ) : null}
      {confirmDisband ? (
        <ConfirmDialog
          title={props.t("room.disbandConfirm")}
          body={props.t("room.disbandBody")}
          confirmLabel={props.t("room.disband")}
          cancelLabel={props.t("nav.cancel")}
          pendingLabel={props.t("pending.disbanding")}
          slowText={props.t("pending.slowDisbandRoom")}
          errorFallback={props.t("error.http")}
          danger
          testId="confirm-disband"
          onCancel={() => setConfirmDisband(false)}
          onConfirm={async () => {
            await props.onDisband();
            setConfirmDisband(false);
          }}
        />
      ) : null}
    </div>
  );
}

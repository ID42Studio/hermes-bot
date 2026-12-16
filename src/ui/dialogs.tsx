import { useState } from "react";
import { canonicalProfileName, profileNameProblem } from "../bots/names";
import { roomDraftProblem } from "../bots/rooms";
import type { MessageKey } from "../i18n";
import { modalErrorText } from "../bots/edit-dialog";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import { ColorSwatches } from "./swatches";
import type { NewBotInput, ProfileRow } from "./useChat";
import { labelFor } from "./app-shared";

export function ConfirmDialog(props: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  pendingLabel: string;
  slowText: string;
  errorFallback: string;
  danger?: boolean;
  testId: string;
  /** The confirm button stays off until this exact text is typed. */
  typeToConfirm?: { label: string; value: string; testId?: string };
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const action = usePendingAction();
  const [typed, setTyped] = useState("");
  const typedOk = !props.typeToConfirm || typed === props.typeToConfirm.value;
  const close = () => {
    if (action.pending) return;
    props.onCancel();
  };
  return (
    <Modal label={props.title} locked={action.pending} onClose={close}>
      <form
        className="confirm"
        data-testid={props.testId}
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending || !typedOk) return;
          void action.run(
            async () => {
              await props.onConfirm();
            },
            props.errorFallback,
            {
              describe: (error, fallback) => modalErrorText(error, () => fallback) || fallback,
            },
          );
        }}
      >
        <h2>{props.title}</h2>
        <p className="note">{props.body}</p>
        {props.typeToConfirm ? (
          <label className="field">
            {props.typeToConfirm.label}
            <input
              value={typed}
              data-testid={props.typeToConfirm.testId}
              autoCapitalize="none"
              autoComplete="off"
              disabled={action.pending}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
        ) : null}
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.slowText} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.cancelLabel}
          </button>
          <PendingButton
            className={props.danger ? "danger" : "primary"}
            pending={action.pending}
            disabled={!typedOk}
            label={props.confirmLabel}
            pendingLabel={props.pendingLabel}
          />
        </div>
      </form>
    </Modal>
  );
}

export function NewBotDialog(props: {
  t: (key: MessageKey) => string;
  taken: Set<string>;
  onClose: () => void;
  onCreate: (input: NewBotInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [soul, setSoul] = useState("");
  const [color, setColor] = useState("");
  const action = usePendingAction();
  const typed = Boolean(name || description || soul);
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      label={props.t("bot.createTitle")}
      closeOnBackdrop={!typed && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="new-bot-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          const problem = profileNameProblem(name);
          const canonical = canonicalProfileName(name);
          if (problem === "empty") {
            action.setError(props.t("bot.nameEmpty"));
            return;
          }
          if (problem === "invalid") {
            action.setError(props.t("bot.nameInvalid"));
            return;
          }
          if (problem === "reserved") {
            action.setError(props.t("bot.nameReserved"));
            return;
          }
          if (props.taken.has(canonical)) {
            action.setError(props.t("bot.nameTaken"));
            return;
          }
          void action.run(
            () => props.onCreate({ name: canonical, description, soul, color }),
            props.t("error.http"),
            { describe: (error, fallback) => modalErrorText(error, props.t) || fallback },
          );
        }}
      >
        <ModalHead
          title={props.t("bot.createTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("bot.name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoCapitalize="none"
              required
              data-testid="new-bot-name"
            />
          </label>
          <p className="note">{props.t("bot.nameHint")}</p>
          <label>
            {props.t("bot.description")}
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              data-testid="new-bot-description"
            />
          </label>
          <label>
            {props.t("bot.soul")}
            <textarea
              value={soul}
              onChange={(event) => setSoul(event.target.value)}
              rows={4}
              data-testid="new-bot-soul"
            />
          </label>
          <div className="field">
            <span>{props.t("bot.color")}</span>
            <ColorSwatches
              value={color}
              label={props.t("bot.color")}
              autoLabel={props.t("bot.colorAuto")}
              onChange={setColor}
            />
          </div>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowCreateBot")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={props.t("bot.create")}
            pendingLabel={props.t("pending.creating")}
            testId="create-bot-submit"
          />
        </div>
      </form>
    </Modal>
  );
}

export function NewRoomDialog(props: {
  t: (key: MessageKey) => string;
  profiles: ProfileRow[];
  onClose: () => void;
  onCreate: (name: string, members: string[]) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  return (
    <Modal
      label={props.t("room.createTitle")}
      closeOnBackdrop={!name && picked.length === 0 && !action.pending}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="new-room-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          const problem = roomDraftProblem(name, picked.length);
          if (problem === "name") {
            action.setError(props.t("bot.nameEmpty"));
            return;
          }
          if (problem === "count") {
            action.setError(props.t("room.count"));
            return;
          }
          void action.run(() => props.onCreate(name, picked), props.t("error.http"), {
            describe: (error, fallback) => modalErrorText(error, props.t) || fallback,
          });
        }}
      >
        <ModalHead
          title={props.t("room.createTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("room.name")}
            <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <fieldset>
            <legend>{props.t("room.members")}</legend>
            {props.profiles.map((profile) => (
              <label key={profile.name} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(profile.name)}
                  onChange={(event) =>
                    setPicked((current) =>
                      event.target.checked
                        ? [...current, profile.name]
                        : current.filter((item) => item !== profile.name),
                    )
                  }
                />
                {labelFor(profile)}
              </label>
            ))}
          </fieldset>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowCreateRoom")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={props.t("room.create")}
            pendingLabel={props.t("pending.creating")}
            testId="create-room-submit"
          />
        </div>
      </form>
    </Modal>
  );
}

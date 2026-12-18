import { useEffect, useState } from "react";
import {
  contextProblem,
  editedRoster,
  isPeerMember,
  rosterProblem,
  type RoomContext,
  type RoomMember,
  type RoomRouting,
  type RoomSummary,
} from "../bots/rooms";
import { modalErrorText } from "../bots/edit-dialog";
import type { MessageKey } from "../i18n";
import { labelFor } from "./app-shared";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import { RoomLinkError, type PeerBot } from "./useRoomActions";
import type { ProfileRow } from "./useChat";

type T = (key: MessageKey) => string;

function memberLabel(member: RoomMember): string {
  return member.display_name || member.profile;
}

function describe(t: T) {
  return (error: unknown, fallback: string) => {
    if (error instanceof RoomLinkError) {
      const key = `room.link.${error.reason}` as MessageKey;
      return t(key) === key ? t("room.link.other") : t(key);
    }
    return modalErrorText(error, t) || fallback;
  };
}

/** Add and remove bots of a room that already exists (`groups.members.update`). */
export function RoomMembersDialog(props: {
  t: T;
  room: RoomSummary;
  profiles: ProfileRow[];
  onClose: () => void;
  onSave: (members: RoomMember[]) => Promise<void>;
}) {
  const { t, room } = props;
  const [keep, setKeep] = useState(() => new Set(room.members.map((member) => member.member_id)));
  const [add, setAdd] = useState<string[]>([]);
  const action = usePendingAction();
  const seated = new Set(room.members.filter((m) => !isPeerMember(m)).map((m) => m.profile));
  const candidates = props.profiles.filter((profile) => !seated.has(profile.name));
  const next = editedRoster(
    room.members,
    keep,
    candidates.filter((profile) => add.includes(profile.name)),
  );
  const close = () => {
    if (!action.pending) props.onClose();
  };
  const toggle = (id: string, on: boolean) =>
    setKeep((current) => {
      const copy = new Set(current);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  return (
    <Modal
      label={t("room.membersEdit")}
      closeOnBackdrop={false}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="room-members-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending) return;
          if (rosterProblem(next)) {
            action.setError(t("room.count"));
            return;
          }
          void action
            .run(
              async () => {
                await props.onSave(next);
                props.onClose();
              },
              t("error.http"),
              { describe: describe(t) },
            )
            .then((ok) => {
              if (ok) action.finish();
            });
        }}
      >
        <ModalHead
          title={t("room.membersEdit")}
          closeLabel={t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <p className="note">{t("room.membersNote")}</p>
          <fieldset>
            <legend>{t("room.membersHere")}</legend>
            {room.members.map((member) => (
              <label key={member.member_id} className="check">
                <input
                  type="checkbox"
                  data-testid={`room-member-${member.member_id}`}
                  checked={keep.has(member.member_id)}
                  onChange={(event) => toggle(member.member_id, event.target.checked)}
                />
                {memberLabel(member)}
                {isPeerMember(member) ? (
                  <span className="note room-peer-badge">{t("room.peerBadge")}</span>
                ) : null}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>{t("room.membersAdd")}</legend>
            {candidates.length === 0 ? <p className="note">{t("room.membersNone")}</p> : null}
            {candidates.map((profile) => (
              <label key={profile.name} className="check">
                <input
                  type="checkbox"
                  data-testid={`room-add-${profile.name}`}
                  checked={add.includes(profile.name)}
                  onChange={(event) =>
                    setAdd((current) =>
                      event.target.checked
                        ? [...current, profile.name]
                        : current.filter((name) => name !== profile.name),
                    )
                  }
                />
                {labelFor(profile)}
              </label>
            ))}
          </fieldset>
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={t("pending.slowRoomMembers")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={t("room.membersSave")}
            pendingLabel={t("pending.saving")}
            testId="room-members-save"
          />
        </div>
      </form>
    </Modal>
  );
}

/**
 * Purpose, notes and who answers an unaddressed message. It opens with what the
 * gateway keeps now, so saving the lead never blanks the purpose.
 */
export function RoomContextDialog(props: {
  t: T;
  members: RoomMember[];
  onClose: () => void;
  onLoad: () => Promise<RoomContext>;
  onSave: (context: RoomContext) => Promise<void>;
}) {
  const { t } = props;
  const [context, setContext] = useState<RoomContext | null>(null);
  const action = usePendingAction();
  // Read once when the form opens: a later render must not drop what the user typed.
  const [onLoad] = useState(() => props.onLoad);
  useEffect(() => {
    let live = true;
    onLoad()
      .then((value) => {
        if (live) setContext(value);
      })
      .catch((error) => {
        if (!live) return;
        // Nothing to prefill: start blank, as the form did before, and say why.
        setContext({
          purpose: "",
          notes: "",
          routing: "everyone",
          lead_member_id: "",
          routable: false,
        });
        action.setError(describe(t)(error, t("error.http")));
      });
    return () => {
      live = false;
    };
  }, [onLoad]);
  const close = () => {
    if (!action.pending) props.onClose();
  };
  const patch = (next: Partial<RoomContext>) =>
    setContext((current) => (current ? { ...current, ...next } : current));
  const routings: [RoomRouting, MessageKey][] = [
    ["everyone", "room.routingEveryone"],
    ["lead", "room.routingLead"],
    ["auto", "room.routingAuto"],
  ];
  return (
    <Modal
      label={t("room.context")}
      closeOnBackdrop={false}
      locked={action.pending}
      onClose={close}
    >
      <form
        data-testid="room-context-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending || !context) return;
          if (contextProblem(context)) {
            action.setError(t("room.leadMissing"));
            return;
          }
          void action
            .run(
              async () => {
                await props.onSave(context);
                props.onClose();
              },
              t("error.http"),
              { describe: describe(t) },
            )
            .then((ok) => {
              if (ok) action.finish();
            });
        }}
      >
        <ModalHead
          title={t("room.context")}
          closeLabel={t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        {context ? (
          <LockedFields locked={action.pending}>
            <p className="note">{t("room.contextNote")}</p>
            <label>
              {t("room.purpose")}
              <input
                data-testid="room-purpose"
                value={context.purpose}
                onChange={(event) => patch({ purpose: event.target.value })}
              />
            </label>
            <label>
              {t("room.notes")}
              <textarea
                value={context.notes}
                onChange={(event) => patch({ notes: event.target.value })}
                rows={3}
              />
            </label>
            {context.routable ? (
              <fieldset data-testid="room-routing">
                <legend>{t("room.routing")}</legend>
                {routings.map(([mode, key]) => (
                  <label key={mode} className="check">
                    <input
                      type="radio"
                      name="room-routing"
                      value={mode}
                      data-testid={`room-routing-${mode}`}
                      checked={context.routing === mode}
                      onChange={() =>
                        patch({
                          routing: mode,
                          lead_member_id:
                            mode === "lead"
                              ? context.lead_member_id || props.members[0]?.member_id || ""
                              : "",
                        })
                      }
                    />
                    {t(key)}
                  </label>
                ))}
                {context.routing === "lead" ? (
                  <label>
                    {t("room.lead")}
                    <select
                      data-testid="room-lead"
                      value={context.lead_member_id}
                      onChange={(event) => patch({ lead_member_id: event.target.value })}
                    >
                      <option value="" disabled>
                        {t("room.leadPick")}
                      </option>
                      {props.members.map((member) => (
                        <option key={member.member_id} value={member.member_id}>
                          {memberLabel(member)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </fieldset>
            ) : null}
          </LockedFields>
        ) : (
          <p className="note">{t("room.contextLoading")}</p>
        )}
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={t("pending.slowSaveContext")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={t("room.contextSave")}
            pendingLabel={t("pending.saving")}
            testId="room-context-save"
          />
        </div>
      </form>
    </Modal>
  );
}

/** Seat a bot of another gateway of this host. */
export function RoomInviteDialog(props: {
  t: T;
  room: RoomSummary;
  gateways: { id: string; label: string }[];
  onClose: () => void;
  onListBots: (route: string) => Promise<PeerBot[]>;
  onInvite: (bot: {
    route: string;
    gateway: string;
    profile: string;
    label: string;
  }) => Promise<void>;
}) {
  const { t } = props;
  const [route, setRoute] = useState(props.gateways[0]?.id ?? "");
  const [bots, setBots] = useState<PeerBot[] | null>(null);
  const [bot, setBot] = useState("");
  const [loadError, setLoadError] = useState("");
  const action = usePendingAction();
  const full = props.room.members.length >= 6;
  const [onListBots] = useState(() => props.onListBots);
  useEffect(() => {
    let live = true;
    setBots(null);
    setBot("");
    setLoadError("");
    onListBots(route)
      .then((rows) => {
        if (!live) return;
        setBots(rows);
        setBot(rows[0]?.name ?? "");
      })
      .catch((error) => {
        if (!live) return;
        setBots([]);
        setLoadError(describe(t)(error, t("error.http")));
      });
    return () => {
      live = false;
    };
  }, [route, onListBots]);
  const close = () => {
    if (!action.pending) props.onClose();
  };
  const gateway = props.gateways.find((row) => row.id === route);
  const picked = bots?.find((row) => row.name === bot);
  return (
    <Modal label={t("room.invite")} closeOnBackdrop={false} locked={action.pending} onClose={close}>
      <form
        data-testid="room-invite-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.pending || !picked || !gateway) return;
          if (full) {
            action.setError(t("room.inviteFull"));
            return;
          }
          void action
            .run(
              async () => {
                await props.onInvite({
                  route,
                  gateway: gateway.label || gateway.id || "host",
                  profile: picked.name,
                  label: picked.label,
                });
                props.onClose();
              },
              t("error.http"),
              { describe: describe(t) },
            )
            .then((ok) => {
              if (ok) action.finish();
            });
        }}
      >
        <ModalHead
          title={t("room.invite")}
          closeLabel={t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <p className="note">{t("room.inviteNote")}</p>
          {full ? <p className="note">{t("room.inviteFull")}</p> : null}
          <label>
            {t("room.inviteGateway")}
            <select
              data-testid="room-invite-gateway"
              value={route}
              onChange={(event) => setRoute(event.target.value)}
            >
              {props.gateways.map((row) => (
                <option key={row.id || "host"} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </label>
          {bots === null ? <p className="note">{t("room.inviteLoading")}</p> : null}
          {bots && bots.length === 0 && !loadError ? (
            <p className="note">{t("room.inviteEmpty")}</p>
          ) : null}
          {bots && bots.length > 0 ? (
            <label>
              {t("room.inviteBot")}
              <select
                data-testid="room-invite-bot"
                value={bot}
                onChange={(event) => setBot(event.target.value)}
              >
                {bots.map((row) => (
                  <option key={row.name} value={row.name}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </LockedFields>
        <FormError text={action.error || loadError} />
        <PendingNote show={action.slow} text={t("pending.slowInvite")} />
        <div className="choices">
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending}
            label={t("room.inviteSend")}
            pendingLabel={t("pending.inviting")}
            disabled={!picked || full}
            testId="room-invite-send"
          />
        </div>
      </form>
    </Modal>
  );
}

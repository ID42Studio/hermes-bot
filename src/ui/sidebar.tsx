import { Fragment, useState, type PointerEvent } from "react";
import {
  AVATAR_LABEL_KEY,
  AVATAR_ROW_KEY,
  avatarRowText,
  type AvatarVisual,
} from "../bots/avatar-state";
import type { ColorBook } from "../bots/colors";
import { gatewayColor, type HostGateways } from "../gateways";
import { allGateways, ConnectionMark, GatewayDot, named } from "./gateways-ui";
import { switchTargets, type SavedConnection } from "../connections";
import { BotAvatar, SIDEBAR_AVATAR_PX } from "./bot-avatar";
import { canFollowPointer, pointerFollow, prefersReducedMotion } from "./avatar-motion";
import { GROUP_MAX_LENGTH, botGroup, groupRoster } from "../bots/groups";
import { inSentence, type MessageKey } from "../i18n";
import { GearIcon, PlusIcon } from "./icons";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  actionErrorText,
  usePendingAction,
} from "./pending-action";
import { Menu } from "./menu";
import { useRowMenuGestures } from "./row-menu";
import { canDeleteProfile } from "../bots/edit-dialog";
import { PendingBox, type Attention } from "./attention-ui";
import type { ProfileRow } from "./useChat";
import { colorFor, labelFor, roomSubtitle, Wing, hostOf } from "./app-shared";
import { ConfirmDialog } from "./dialogs";
import { UpdateCard } from "./update-card";
import type { Updater } from "./useUpdater";

function botStateText(
  props: {
    t: (key: MessageKey) => string;
    visuals: Record<string, AvatarVisual>;
    connected: boolean;
    locale: string;
  },
  profile: ProfileRow,
): string {
  const visual = props.visuals[profile.name] ?? "idle";
  const description = profile.description || profile.model || profile.name;
  const live = visual === "idle" ? description : props.t(AVATAR_ROW_KEY[visual]);
  const label = inSentence(props.t(AVATAR_LABEL_KEY[visual]), props.locale);
  return avatarRowText({
    connected: props.connected,
    visual,
    description,
    live,
    lastState: props.t("avatar.lastState").replace("{state}", label),
  });
}

function followRow(
  event: PointerEvent<HTMLButtonElement>,
  props: { connected: boolean; visuals: Record<string, AvatarVisual> },
  name: string,
): void {
  const row = event.currentTarget;
  const visual = props.visuals[name] ?? "idle";
  if (!props.connected || prefersReducedMotion() || !canFollowPointer(visual)) {
    delete row.dataset.pointer;
    return;
  }
  const icon = row.querySelector(".bot-avatar");
  if (!(icon instanceof HTMLElement)) return;
  const pose = pointerFollow(
    { clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType },
    icon.getBoundingClientRect(),
  );
  if (!pose) {
    delete row.dataset.pointer;
    return;
  }
  row.style.setProperty("--hover-yaw", pose.yaw);
  row.style.setProperty("--hover-pitch", pose.pitch);
  row.style.setProperty("--eye-x", pose.eyeX);
  row.style.setProperty("--eye-y", pose.eyeY);
  row.dataset.pointer = "active";
}

export function Sidebar(props: {
  t: (key: MessageKey) => string;
  profiles: ProfileRow[];
  profile: string;
  rooms: { room_id: string; name: string; members: { display_name?: string; profile: string }[] }[];
  roomsEnabled: boolean;
  roomId: string | null;
  surface: "bot" | "room";
  open: boolean;
  username: string;
  serverUrl: string;
  botPreviews: Record<string, { text: string; unread: boolean }>;
  visuals: Record<string, AvatarVisual>;
  connected: boolean;
  locale: string;
  busy: Record<string, boolean>;
  roomPreviews: Record<string, { speaker: string; text: string; unread: boolean }>;
  avatarColors: ColorBook;
  onProfile: (name: string) => void;
  onRoom: (id: string) => void;
  onEditBot: (profile: ProfileRow) => void;
  onNewBot: () => void;
  onNewRoom: () => void;
  onSettings: () => void;
  onAbout: () => void;
  onLogout: () => Promise<void> | void;
  /** The host's gateways; null until read, or on a host without a list. */
  gateways: HostGateways | null;
  /** The open gateway on the host; empty is the host's own. */
  gatewayRoute: string;
  onSwitchGateway: (id: string) => void;
  /** Saved connections of the installed app; empty in the browser preview. */
  connections?: SavedConnection[];
  activeConnection?: string;
  onSwitchConnection?: (id: string) => void;
  onNewConnection?: () => void;
  /** Chats that moved while another gateway was open. */
  news?: { bots: string[]; rooms: string[] };
  onDismissNews?: () => void;
  /** The desktop app's updater; absent in tests that do not need it. */
  updater?: Updater;
  onDeleteBot: (name: string) => Promise<void>;
  attention: Attention;
  waitingByBot: Record<string, number>;
  onOpenTasks: (name: string) => void;
  onBotGroup: (name: string, group: string | null) => Promise<void>;
  onOpenHistory: (name: string) => void;
  onOpenFiles: (name: string) => void;
  onDisbandRoom: (id: string) => Promise<void>;
}) {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [disbandId, setDisbandId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [groupFor, setGroupFor] = useState<ProfileRow | null>(null);
  const [deleteFor, setDeleteFor] = useState<ProfileRow | null>(null);
  const rowMenu = useRowMenuGestures();
  const grouped = groupRoster(props.profiles, botGroup);
  const knownGroups = grouped.sections.map((section) => section.name);
  const nameOf = (bot: string) => {
    const row = props.profiles.find((item) => item.name === bot);
    return row ? labelFor(row) : bot;
  };
  const initial = (props.username || props.t("app.name")).slice(0, 1).toUpperCase();
  const multiGateway = Boolean(props.gateways && props.gateways.others.length > 0);
  const gatewayRows = props.gateways ? allGateways(props.gateways) : [];
  const openGateway = gatewayRows.find((item) => item.id === props.gatewayRoute) ?? null;
  const savedConnections = props.connections ?? [];
  const current = savedConnections.find((item) => item.id === props.activeConnection) ?? null;
  const multiConnection = savedConnections.length > 1;
  const targets = switchTargets(savedConnections, multiGateway ? gatewayRows : []);
  const hintFor = (kind: "connection" | "gateway", id: string) =>
    gatewayHint(targets.findIndex((target) => target.kind === kind && target.item.id === id));
  const otherConnections = multiConnection
    ? savedConnections.filter((item) => item.id !== props.activeConnection)
    : [];
  const whereConnection = multiConnection && current ? current : null;
  const whereGateway = multiGateway && openGateway ? openGateway : null;
  const whereLabel = [
    whereConnection ? named(props.t("account.whereConnection"), whereConnection.name) : "",
    whereGateway ? named(props.t("account.whereGateway"), whereGateway.label) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const switchable = multiGateway
    ? gatewayRows.filter((item) => item.id !== props.gatewayRoute)
    : [];
  const newsNames = [
    ...(props.news?.bots ?? []).map(nameOf),
    ...(props.news?.rooms ?? []).map(
      (id) => props.rooms.find((room) => room.room_id === id)?.name ?? id,
    ),
  ];
  return (
    <aside className={props.open ? "sidebar open" : "sidebar"} data-testid="sidebar">
      <div className="brand" data-tauri-drag-region>
        <Wing />
        <div data-tauri-drag-region>
          <strong data-tauri-drag-region>{props.t("app.name")}</strong>
          <span data-tauri-drag-region>{props.t("app.tagline")}</span>
        </div>
      </div>
      <div className="nav-scroll">
        <PendingBox
          t={props.t}
          attention={props.attention}
          labelFor={nameOf}
          onOpenBot={props.onProfile}
          onOpenTasks={() => props.onOpenTasks(props.profile)}
        />
        {props.updater ? <UpdateCard t={props.t} updater={props.updater} /> : null}
        {newsNames.length > 0 ? (
          <div className="gateway-news" role="status" data-testid="gateway-news">
            <p>
              <strong>{props.t("gateways.newsTitle")}</strong>
              <span>{newsNames.join(", ")}</span>
            </p>
            <button
              className="ghost"
              type="button"
              aria-label={props.t("gateways.newsDismiss")}
              title={props.t("gateways.newsDismiss")}
              data-testid="gateway-news-dismiss"
              onClick={props.onDismissNews}
            >
              ×
            </button>
          </div>
        ) : null}
        <div className="section-head">
          <h2>{props.t("nav.bots")}</h2>
          <button
            className="ghost"
            type="button"
            data-testid="new-bot"
            aria-label={props.t("nav.newBot")}
            title={props.t("nav.newBot")}
            onClick={props.onNewBot}
          >
            <PlusIcon />
          </button>
        </div>
        {(() => {
          const botLine = (profile: ProfileRow) => (
            <li key={profile.name}>
              <div
                className={menuFor === profile.name ? "bot-line menu-open" : "bot-line"}
                {...rowMenu}
              >
                <button
                  type="button"
                  data-testid={`bot-${profile.name}`}
                  data-state={props.visuals[profile.name] ?? "idle"}
                  className={
                    props.surface === "bot" && profile.name === props.profile
                      ? "bot-main selected"
                      : "bot-main"
                  }
                  onClick={() => props.onProfile(profile.name)}
                  onPointerEnter={(event) => followRow(event, props, profile.name)}
                  onPointerMove={(event) => followRow(event, props, profile.name)}
                  onPointerLeave={(event) => {
                    delete event.currentTarget.dataset.pointer;
                  }}
                  onPointerCancel={(event) => {
                    delete event.currentTarget.dataset.pointer;
                  }}
                >
                  <BotAvatar
                    profile={profile}
                    color={colorFor(profile, props.serverUrl, props.avatarColors)}
                    label={labelFor(profile)}
                    visual={props.visuals[profile.name] ?? "idle"}
                    size={SIDEBAR_AVATAR_PX}
                    interactive={
                      props.connected && canFollowPointer(props.visuals[profile.name] ?? "idle")
                    }
                    testId={`avatar-${profile.name}`}
                  />
                  <span>
                    <strong>{labelFor(profile)}</strong>
                    <small>{botStateText(props, profile)}</small>
                  </span>
                  {props.busy[profile.name] ? (
                    <i
                      className="busy-dot"
                      data-testid={`busy-${profile.name}`}
                      title={props.t("tasks.busy")}
                      aria-label={props.t("tasks.busy")}
                    />
                  ) : null}
                  {props.waitingByBot[profile.name] ? (
                    <i
                      className="needs-you"
                      data-testid={`needs-${profile.name}`}
                      title={props.t("attention.needsYou")}
                    >
                      {props.waitingByBot[profile.name]}
                    </i>
                  ) : null}
                  {props.botPreviews[profile.name]?.unread ? (
                    <i
                      className="unread-dot"
                      data-testid={`unread-${profile.name}`}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
                <Menu
                  label={props.t("bot.more")}
                  testId={`edit-bot-${profile.name}`}
                  triggerClassName="bot-more"
                  popClassName="bot-menu"
                  onOpenChange={(open) =>
                    setMenuFor((current) =>
                      open ? profile.name : current === profile.name ? null : current,
                    )
                  }
                  items={[
                    {
                      label: props.t("history.open"),
                      testId: `bot-history-${profile.name}`,
                      onSelect: () => props.onOpenHistory(profile.name),
                    },
                    {
                      label: props.t("files.menu"),
                      testId: `bot-files-${profile.name}`,
                      onSelect: () => props.onOpenFiles(profile.name),
                    },
                    {
                      label: props.t("tasks.open"),
                      testId: `bot-tasks-${profile.name}`,
                      onSelect: () => props.onOpenTasks(profile.name),
                    },
                    {
                      label: props.t("bot.group"),
                      testId: `bot-group-${profile.name}`,
                      onSelect: () => setGroupFor(profile),
                    },
                    {
                      label: props.t("bot.edit"),
                      testId: `edit-bot-action-${profile.name}`,
                      onSelect: () => props.onEditBot(profile),
                    },
                    ...(canDeleteProfile(profile.name)
                      ? [
                          {
                            label: props.t("bot.delete"),
                            testId: `bot-delete-${profile.name}`,
                            danger: true,
                            separated: true,
                            onSelect: () => setDeleteFor(profile),
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
            </li>
          );
          if (grouped.sections.length === 0) {
            return <ul className="bots">{grouped.ungrouped.map(botLine)}</ul>;
          }
          return (
            <>
              {grouped.ungrouped.length > 0 ? (
                <ul className="bots">{grouped.ungrouped.map(botLine)}</ul>
              ) : null}
              {grouped.sections.map((section) => (
                <Fragment key={section.name}>
                  <div className="section-head" data-testid={`group-${section.name}`}>
                    <h2>{section.name}</h2>
                  </div>
                  <ul className="bots">{section.bots.map(botLine)}</ul>
                </Fragment>
              ))}
            </>
          );
        })()}
        {props.roomsEnabled ? (
          <>
            <div className="section-head">
              <h2>{props.t("nav.rooms")}</h2>
              <button
                className="ghost"
                type="button"
                data-testid="new-room"
                aria-label={props.t("nav.newRoom")}
                title={props.t("nav.newRoom")}
                onClick={props.onNewRoom}
              >
                <PlusIcon />
              </button>
            </div>
            <ul className="bots">
              {props.rooms.map((room) => (
                <li key={room.room_id} className="bot-line" {...rowMenu}>
                  <button
                    type="button"
                    data-testid={`room-${room.room_id}`}
                    className={
                      props.surface === "room" && room.room_id === props.roomId ? "selected" : ""
                    }
                    onClick={() => props.onRoom(room.room_id)}
                  >
                    <i className="room-mark">#</i>
                    <span>
                      <strong>{room.name}</strong>
                      <small>
                        {roomSubtitle(
                          room,
                          props.roomPreviews[room.room_id],
                          props.t("preview.you"),
                        )}
                      </small>
                    </span>
                    {props.roomPreviews[room.room_id]?.unread ? (
                      <i className="unread-dot" aria-hidden="true" />
                    ) : null}
                  </button>
                  <Menu
                    label={props.t("room.more")}
                    testId={`room-more-${room.room_id}`}
                    triggerClassName="bot-more"
                    popClassName="bot-menu"
                    items={[
                      {
                        label: props.t("room.open"),
                        onSelect: () => props.onRoom(room.room_id),
                      },
                      {
                        label: props.t("room.disband"),
                        testId: `room-disband-${room.room_id}`,
                        danger: true,
                        separated: true,
                        onSelect: () => setDisbandId(room.room_id),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <footer className="account">
        <div className="account-id" data-testid="account-id" title={hostOf(props.serverUrl)}>
          {multiGateway || (multiConnection && current) ? (
            <i
              aria-hidden="true"
              className="gateway-mark"
              style={{
                background:
                  multiConnection && current?.color && !props.gatewayRoute
                    ? current.color
                    : gatewayColor(props.gatewayRoute, props.gateways?.others),
              }}
            >
              {initial}
            </i>
          ) : (
            <i aria-hidden="true">{initial}</i>
          )}
          <span>
            <strong>{props.username || props.t("app.name")}</strong>
            {whereConnection || whereGateway ? (
              <small
                className="account-where"
                data-testid="account-gateway"
                aria-label={whereLabel}
                title={whereLabel}
              >
                {whereConnection ? (
                  <span className="account-where-part" data-testid="account-where-connection">
                    <ConnectionMark color={whereConnection.color} />
                    <span>{whereConnection.name}</span>
                  </span>
                ) : null}
                {whereConnection && whereGateway ? (
                  <span className="account-where-sep" aria-hidden="true">
                    {" › "}
                  </span>
                ) : null}
                {whereGateway ? (
                  <span className="account-where-part" data-testid="account-where-gateway">
                    <GatewayDot color={gatewayColor(whereGateway.id, props.gateways?.others)} />
                    <span>{whereGateway.label}</span>
                  </span>
                ) : null}
              </small>
            ) : (
              <small data-testid="account-gateway">{hostOf(props.serverUrl)}</small>
            )}
          </span>
        </div>
        <div className="account-actions">
          <button
            className="ghost"
            type="button"
            aria-label={props.t("nav.settings")}
            title={props.t("nav.settings")}
            onClick={props.onSettings}
          >
            <GearIcon />
          </button>
          <Menu
            label={props.t("nav.account")}
            testId="account-menu"
            popClassName="account-menu"
            items={[
              ...otherConnections.map((item) => ({
                label: named(props.t("connections.switchTo"), item.name),
                testId: `account-connection-${item.id}`,
                swatch: item.color,
                swatchShape: "square" as const,
                hint: hintFor("connection", item.id),
                onSelect: () => props.onSwitchConnection?.(item.id),
              })),
              ...switchable.map((gateway, index) => ({
                separated: index === 0 && otherConnections.length > 0,
                label: named(props.t("gateways.switchTo"), gateway.label),
                testId: `account-gateway-${gateway.id || "own"}`,
                swatch: gatewayColor(gateway.id, props.gateways?.others),
                hint: hintFor("gateway", gateway.id),
                onSelect: () => props.onSwitchGateway(gateway.id),
              })),
              ...(props.onNewConnection && savedConnections.length > 0
                ? [
                    {
                      label: props.t("connections.new"),
                      testId: "account-new-connection",
                      separated: switchable.length + otherConnections.length > 0,
                      onSelect: props.onNewConnection,
                    },
                  ]
                : []),
              {
                label: props.t("nav.settings"),
                testId: "account-settings",
                separated:
                  switchable.length + otherConnections.length > 0 &&
                  !(props.onNewConnection && savedConnections.length > 0),
                onSelect: props.onSettings,
              },
              {
                label: props.t("about.open"),
                testId: "account-about",
                onSelect: props.onAbout,
              },
              {
                label: props.t("nav.logout"),
                testId: "logout",
                danger: true,
                separated: true,
                onSelect: () => setConfirmLogout(true),
              },
            ]}
          />
        </div>
      </footer>
      {confirmLogout ? (
        <ConfirmDialog
          title={props.t("nav.logoutConfirm")}
          body={props.t("nav.logoutBody")}
          confirmLabel={props.t("nav.logout")}
          cancelLabel={props.t("nav.cancel")}
          danger
          testId="confirm-logout"
          pendingLabel={props.t("pending.signingOut")}
          slowText={props.t("pending.slowSignOut")}
          errorFallback={props.t("error.http")}
          onCancel={() => setConfirmLogout(false)}
          onConfirm={async () => {
            await props.onLogout();
            setConfirmLogout(false);
          }}
        />
      ) : null}
      {disbandId ? (
        <ConfirmDialog
          title={props.t("room.disbandConfirm")}
          body={props.t("room.disbandBody")}
          confirmLabel={props.t("room.disband")}
          cancelLabel={props.t("nav.cancel")}
          danger
          testId="confirm-disband-sidebar"
          pendingLabel={props.t("pending.disbanding")}
          slowText={props.t("pending.slowDisbandRoom")}
          errorFallback={props.t("error.http")}
          onCancel={() => setDisbandId(null)}
          onConfirm={async () => {
            await props.onDisbandRoom(disbandId);
            setDisbandId(null);
          }}
        />
      ) : null}
      {deleteFor ? (
        <ConfirmDialog
          title={props.t("bot.deleteConfirm")}
          body={props.t("bot.deleteBody")}
          confirmLabel={props.t("bot.delete")}
          cancelLabel={props.t("nav.cancel")}
          danger
          testId="confirm-delete-bot-sidebar"
          typeToConfirm={{
            label: props.t("bot.deleteType").replace("{name}", deleteFor.name),
            value: deleteFor.name,
            testId: "delete-confirm-name-sidebar",
          }}
          pendingLabel={props.t("pending.deleting")}
          slowText={props.t("pending.slowDeleteBot")}
          errorFallback={props.t("error.http")}
          onCancel={() => setDeleteFor(null)}
          onConfirm={async () => {
            await props.onDeleteBot(deleteFor.name);
            setDeleteFor(null);
          }}
        />
      ) : null}
      {groupFor ? (
        <BotGroupDialog
          t={props.t}
          bot={groupFor}
          known={knownGroups}
          onClose={() => setGroupFor(null)}
          onSave={(group) => props.onBotGroup(groupFor.name, group)}
        />
      ) : null}
    </aside>
  );
}

/**
 * Move a bot to a roster section, or out of one.
 *
 * The value is a single string in the same `ui_meta` block the avatar color uses,
 * so a group set here is the group the desktop plugin shows, and the other way
 * round. Quick picks list the sections that already exist so a typo does not
 * create a near-duplicate heading.
 */
function groupErrorText(error: unknown, t: (key: MessageKey) => string, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "group_unsupported") return t("bot.groupUnsupported");
  if (message === "group_failed") return t("bot.groupFailed");
  return actionErrorText(error, fallback);
}

function BotGroupDialog(props: {
  t: (key: MessageKey) => string;
  bot: ProfileRow;
  known: string[];
  onClose: () => void;
  onSave: (group: string | null) => Promise<void>;
}) {
  const current = botGroup(props.bot);
  const [name, setName] = useState(current ?? "");
  const [intent, setIntent] = useState<"save" | "clear">("save");
  const action = usePendingAction();
  const close = () => {
    if (action.pending) return;
    props.onClose();
  };
  const save = (group: string | null) => {
    if (action.pending) return;
    setIntent(group === null ? "clear" : "save");
    void action.run(
      async () => {
        await props.onSave(group);
        props.onClose();
      },
      props.t("error.http"),
      { describe: (error, fallback) => groupErrorText(error, props.t, fallback) },
    );
  };
  return (
    <Modal
      label={props.t("bot.groupTitle")}
      testId="bot-group-dialog"
      closeOnBackdrop={false}
      locked={action.pending}
      onClose={close}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save(name.trim() ? name : null);
        }}
      >
        <ModalHead
          title={props.t("bot.groupTitle")}
          closeLabel={props.t("nav.close")}
          closeDisabled={action.pending}
          onClose={close}
        />
        <LockedFields locked={action.pending}>
          <label>
            {props.t("bot.groupName")}
            <input
              value={name}
              autoFocus
              maxLength={GROUP_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {props.known.length > 0 ? (
            <div className="choices">
              {props.known.map((group) => (
                <button key={group} className="quiet" type="button" onClick={() => setName(group)}>
                  {group}
                </button>
              ))}
            </div>
          ) : null}
        </LockedFields>
        <FormError text={action.error} />
        <PendingNote show={action.slow} text={props.t("pending.slowSaveGroup")} />
        <div className="choices">
          {current ? (
            <PendingButton
              className="quiet"
              type="button"
              pending={action.pending && intent === "clear"}
              disabled={action.pending && intent !== "clear"}
              label={props.t("bot.groupRemove")}
              pendingLabel={props.t("pending.saving")}
              onClick={() => save(null)}
            />
          ) : null}
          <button className="quiet" type="button" disabled={action.pending} onClick={close}>
            {props.t("nav.cancel")}
          </button>
          <PendingButton
            pending={action.pending && intent === "save"}
            disabled={action.pending && intent !== "save"}
            label={props.t("bot.save")}
            pendingLabel={props.t("pending.saving")}
          />
        </div>
      </form>
    </Modal>
  );
}

/** Ctrl+Shift+1 to 9 open the host's gateways in list order. */
function gatewayHint(index: number): string | undefined {
  return index >= 0 && index < 9 ? `Ctrl+Shift+${index + 1}` : undefined;
}

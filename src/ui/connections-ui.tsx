import { useState } from "react";
import { connectionHost, type ConnectionInfo } from "../connections";
import type { MessageKey } from "../i18n";
import { ConfirmDialog } from "./dialogs";
import { FormError, PendingButton, usePendingAction } from "./pending-action";

type T = (key: MessageKey) => string;

export function fill(text: string, name: string): string {
  return text.replace("{name}", name);
}

/** The colored mark that tells one gateway from another. */
export function ConnectionDot(props: { color: string; size?: "sm" | "md" }) {
  return (
    <i
      aria-hidden="true"
      className={props.size === "md" ? "connection-dot md" : "connection-dot"}
      style={{ background: props.color || "var(--accent)" }}
    />
  );
}

function detail(t: T, connection: ConnectionInfo): string {
  const who = connection.auth === "oauth" ? t("connections.cloud") : connection.username;
  return [connectionHost(connection), who].filter(Boolean).join(" · ");
}

/** Saved connections on the sign-in screen: one tap signs in to that gateway. */
export function SavedConnections(props: {
  t: T;
  connections: ConnectionInfo[];
  busy: boolean;
  onPick: (id: string) => void;
}) {
  if (props.connections.length === 0) return null;
  return (
    <section className="saved-connections" data-testid="saved-connections">
      <h2>{props.t("connections.saved")}</h2>
      <ul>
        {props.connections.map((connection) => (
          <li key={connection.id}>
            <button
              type="button"
              className="connection-card"
              data-testid={`saved-connection-${connection.id}`}
              disabled={props.busy}
              onClick={() => props.onPick(connection.id)}
            >
              <ConnectionDot color={connection.color} size="md" />
              <span>
                <strong>{connection.name}</strong>
                <small>{detail(props.t, connection)}</small>
              </span>
              <span aria-hidden="true" className="connection-go">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Settings > Connections: switch, rename, recolor and remove saved gateways. */
export function ConnectionsSection(props: {
  t: T;
  active: string;
  connections: ConnectionInfo[];
  palette: string[];
  disabled: boolean;
  onSwitch: (id: string) => void;
  onNew: () => void;
  onSave: (id: string, name: string, color: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ConnectionInfo | null>(null);
  const t = props.t;
  return (
    <section className="connections-section" data-testid="connections-section">
      <h3 className="form-section">{t("connections.title")}</h3>
      <ul className="connection-list">
        {props.connections.map((connection) =>
          editing === connection.id ? (
            <li key={connection.id}>
              <ConnectionEditor
                t={t}
                connection={connection}
                palette={props.palette}
                onCancel={() => setEditing(null)}
                onSave={async (name, color) => {
                  await props.onSave(connection.id, name, color);
                  setEditing(null);
                }}
                onRemove={() => setRemoving(connection)}
              />
            </li>
          ) : (
            <li key={connection.id} className="connection-row">
              <ConnectionDot color={connection.color} size="md" />
              <span className="connection-text">
                <strong>{connection.name}</strong>
                <small>{detail(t, connection)}</small>
              </span>
              {connection.id === props.active ? (
                <span className="connection-badge">{t("connections.current")}</span>
              ) : (
                <button
                  type="button"
                  className="quiet small"
                  data-testid={`connection-switch-${connection.id}`}
                  disabled={props.disabled}
                  onClick={() => props.onSwitch(connection.id)}
                >
                  {t("connections.switch")}
                </button>
              )}
              <button
                type="button"
                className="quiet small"
                data-testid={`connection-edit-${connection.id}`}
                disabled={props.disabled}
                onClick={() => setEditing(connection.id)}
              >
                {t("connections.edit")}
              </button>
            </li>
          ),
        )}
      </ul>
      <button
        type="button"
        className="quiet connection-new"
        data-testid="connection-new"
        disabled={props.disabled}
        onClick={props.onNew}
      >
        + {t("connections.new")}
      </button>
      <p className="note">{t("connections.note")}</p>
      {removing ? (
        <ConfirmDialog
          title={fill(t("connections.removeConfirm"), removing.name)}
          body={t("connections.removeBody")}
          confirmLabel={t("connections.remove")}
          cancelLabel={t("nav.cancel")}
          pendingLabel={t("pending.saving")}
          slowText={t("pending.slowSaveSettings")}
          errorFallback={t("error.http")}
          danger
          testId="confirm-remove-connection"
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            await props.onRemove(removing.id);
            setRemoving(null);
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

function ConnectionEditor(props: {
  t: T;
  connection: ConnectionInfo;
  palette: string[];
  onCancel: () => void;
  onSave: (name: string, color: string) => Promise<void>;
  onRemove: () => void;
}) {
  const t = props.t;
  const [name, setName] = useState(props.connection.name);
  const [color, setColor] = useState(props.connection.color);
  const action = usePendingAction();
  const save = () => {
    if (!name.trim() || action.pending) return;
    void action.run(() => props.onSave(name.trim(), color), t("error.http"));
  };
  return (
    <div className="connection-editor" data-testid={`connection-editor-${props.connection.id}`}>
      <label>
        {t("connections.name")}
        <input
          value={name}
          maxLength={40}
          data-testid="connection-name"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            // The settings form must not submit the account fields.
            event.preventDefault();
            event.stopPropagation();
            save();
          }}
        />
      </label>
      <div className="field">
        <span id={`connection-color-${props.connection.id}`}>{t("connections.color")}</span>
        <div
          className="connection-swatches"
          role="radiogroup"
          aria-labelledby={`connection-color-${props.connection.id}`}
        >
          {props.palette.map((swatch) => (
            <button
              key={swatch}
              type="button"
              role="radio"
              aria-checked={swatch === color}
              aria-label={swatch}
              className="connection-swatch"
              style={{ background: swatch }}
              onClick={() => setColor(swatch)}
            />
          ))}
        </div>
      </div>
      <FormError text={action.error} />
      <div className="choices">
        <button
          type="button"
          className="quiet danger-text"
          data-testid="connection-remove"
          disabled={action.pending}
          onClick={props.onRemove}
        >
          {t("connections.remove")}
        </button>
        <span className="spacer" />
        <button type="button" className="quiet" disabled={action.pending} onClick={props.onCancel}>
          {t("nav.cancel")}
        </button>
        <PendingButton
          type="button"
          pending={action.pending}
          disabled={!name.trim()}
          label={t("settings.save")}
          pendingLabel={t("pending.saving")}
          testId="connection-save"
          onClick={save}
        />
      </div>
    </div>
  );
}

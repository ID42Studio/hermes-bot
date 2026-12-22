import { useState } from "react";
import type { SavedConnection } from "../connections";
import type { MessageKey } from "../i18n";
import { hostOf } from "./app-shared";
import { ConnectionMark, named } from "./gateways-ui";
import { PlusIcon } from "./icons";
import { StatusChip } from "./integration-row";
import { Menu } from "./menu";

type T = (key: MessageKey) => string;

/** "casa.example · ada", or "casa.example · Hermes Cloud". */
export function connectionWhere(t: T, item: SavedConnection): string {
  const who = item.auth === "oauth" ? t("onboarding.modeCloud") : item.username;
  return [hostOf(item.server_url), who].filter(Boolean).join(" · ");
}

type RowMode = "view" | "edit" | "remove";

function ConnectionRow(props: {
  t: T;
  item: SavedConnection;
  active: boolean;
  palette: string[];
  disabled: boolean;
  onSwitch: (id: string) => void;
  onEdit: (id: string, name: string, color: string) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSignOut: () => void;
}) {
  const { t, item } = props;
  const [mode, setMode] = useState<RowMode>("view");
  const [name, setName] = useState(item.name);
  const [color, setColor] = useState(item.color);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = props.disabled || working;
  const run = async (work: () => Promise<void>) => {
    setWorking(true);
    setFailed(false);
    try {
      await work();
      setMode("view");
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  };
  const id = `connection-${item.id}`;
  return (
    <li className="gateway-row connection-row" data-testid={id}>
      <ConnectionMark color={mode === "edit" ? color : item.color} size="md" />
      {mode === "edit" ? (
        <span className="connection-edit">
          <input
            aria-label={t("connections.name")}
            value={name}
            maxLength={60}
            data-testid={`${id}-name`}
            onChange={(event) => setName(event.target.value)}
          />
          <span className="connection-colors" role="radiogroup" aria-label={t("connections.color")}>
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
          </span>
          <span className="connection-actions">
            <button
              type="button"
              className="small"
              data-testid={`${id}-save`}
              disabled={busy || !name.trim()}
              onClick={() => void run(() => props.onEdit(item.id, name.trim(), color))}
            >
              {t("connections.save")}
            </button>
            <button
              type="button"
              className="quiet small"
              disabled={busy}
              onClick={() => {
                setName(item.name);
                setColor(item.color);
                setMode("view");
              }}
            >
              {t("nav.cancel")}
            </button>
          </span>
        </span>
      ) : (
        <span className="gateway-text">
          <strong>{item.name}</strong>
          <small>{connectionWhere(t, item)}</small>
        </span>
      )}
      {mode === "view" ? (
        <span className="connection-actions">
          {props.active ? (
            <StatusChip tone="ok" label={t("gateways.current")} testId={`${id}-current`} />
          ) : item.signed_out ? (
            <StatusChip tone="off" label={t("connections.signedOut")} />
          ) : null}
          {item.in_file && !item.signed_out ? (
            <StatusChip tone="warn" label={t("connections.inFile")} testId={`${id}-in-file`} />
          ) : null}
          {props.active ? null : (
            <button
              type="button"
              className="quiet small"
              data-testid={`${id}-switch`}
              disabled={busy}
              onClick={() => props.onSwitch(item.id)}
            >
              {t("gateways.switch")}
            </button>
          )}
          <span className="access-menu">
            <Menu
              label={t("access.moreFor").replace("{name}", item.name)}
              testId={`${id}-more`}
              triggerClassName="access-more"
              disabled={busy}
              items={[
                {
                  label: t("connections.edit"),
                  testId: `${id}-edit`,
                  onSelect: () => setMode("edit"),
                },
                ...(item.signed_out && !props.active
                  ? []
                  : [
                      {
                        label: t("connections.disconnect"),
                        testId: `${id}-disconnect`,
                        onSelect: () =>
                          props.active
                            ? props.onSignOut()
                            : void run(() => props.onDisconnect(item.id)),
                      },
                    ]),
                ...(props.active
                  ? []
                  : [
                      {
                        label: t("connections.remove"),
                        testId: `${id}-remove`,
                        danger: true,
                        separated: true,
                        onSelect: () => setMode("remove"),
                      },
                    ]),
              ]}
            />
          </span>
        </span>
      ) : null}
      {mode === "remove" ? (
        <span className="connection-confirm" role="alert">
          <span>{named(t("connections.removeConfirm"), item.name)}</span>
          <span className="connection-actions">
            <button
              type="button"
              className="small danger"
              data-testid={`${id}-remove-confirm`}
              disabled={busy}
              onClick={() => void run(() => props.onRemove(item.id))}
            >
              {t("connections.remove")}
            </button>
            <button
              type="button"
              className="quiet small"
              disabled={busy}
              onClick={() => setMode("view")}
            >
              {t("nav.cancel")}
            </button>
          </span>
        </span>
      ) : null}
      {failed ? <p className="banner">{t("connections.failed")}</p> : null}
    </li>
  );
}

/** Settings > Connections: the saved hosts of the installed app. */
export function ConnectionsSection(props: {
  t: T;
  connections: SavedConnection[];
  active: string;
  palette: string[];
  disabled: boolean;
  onSwitch: (id: string) => void;
  onNew: () => void;
  onEdit: (id: string, name: string, color: string) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSignOut: () => void;
}) {
  const { t } = props;
  const inFile = props.connections.some((item) => item.in_file && !item.signed_out);
  return (
    <section className="gateways-section connections-section" data-testid="connections-section">
      <div className="connections-head">
        <h3>{t("connections.title")}</h3>
        <button
          type="button"
          className="quiet small"
          data-testid="connections-new"
          disabled={props.disabled}
          onClick={props.onNew}
        >
          <PlusIcon />
          {t("connections.add")}
        </button>
      </div>
      {inFile ? (
        <p className="notice" role="status" data-testid="connections-in-file">
          {t("connections.inFileNote")}
        </p>
      ) : null}
      <ul className="gateway-list">
        {props.connections.map((item) => (
          <ConnectionRow
            key={item.id}
            t={t}
            item={item}
            active={item.id === props.active}
            palette={props.palette}
            disabled={props.disabled}
            onSwitch={props.onSwitch}
            onEdit={props.onEdit}
            onDisconnect={props.onDisconnect}
            onRemove={props.onRemove}
            onSignOut={props.onSignOut}
          />
        ))}
      </ul>
      <p className="note">{t("connections.note")}</p>
    </section>
  );
}

/** Saved connections on the sign-in screen, to pick one instead of typing. */
export function SavedConnectionCards(props: {
  t: T;
  connections: SavedConnection[];
  active: string;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const { t } = props;
  return (
    <div className="saved-connections" data-testid="saved-connections">
      <p className="form-section">{t("connections.saved")}</p>
      <ul>
        {props.connections.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={item.id === props.active ? "connection-card current" : "connection-card"}
              aria-current={item.id === props.active || undefined}
              data-testid={`saved-connection-${item.id}`}
              disabled={props.disabled || item.id === props.active}
              onClick={() => props.onPick(item.id)}
            >
              <ConnectionMark color={item.color} size="md" />
              <span className="gateway-text">
                <strong>{item.name}</strong>
                <small>{connectionWhere(t, item)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

import type { ReactNode } from "react";
import { ChevronLeftIcon } from "./icons";
import { Menu, type MenuItem } from "./menu";

/** What a status says, by color: working, needs a look, failed, turned off, or plain. */
export type StatusTone = "ok" | "warn" | "error" | "off" | "neutral";

/** The one status pill of the access lists (connectors, logins, MCP, connections). */
export function StatusChip(props: { tone: StatusTone; label: string; testId?: string }) {
  return (
    <span className={`status-chip tone-${props.tone}`} data-testid={props.testId}>
      {props.label}
    </span>
  );
}

/**
 * The first letter of a name in a small tile: the mark of a row without a
 * logo, so logins, password managers and MCP servers line up the same way.
 */
export function LetterMark(props: { name: string }) {
  return (
    <span className="access-mark" aria-hidden="true">
      {props.name.trim().slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The one visible action of a row: a small quiet button. */
export type RowAction = {
  label: string;
  onClick: () => void;
  testId?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Shown while the action runs. */
  pendingLabel?: string;
  pending?: boolean;
};

/**
 * One row of an access list: a mark, the name with its status, one line of
 * detail, at most one visible action, and everything else in the ⋯ menu.
 * Destructive items go last in the menu, set apart and in red.
 */
export function IntegrationRow(props: {
  testId?: string;
  mark?: ReactNode;
  title: ReactNode;
  status?: { tone: StatusTone; label: string; testId?: string };
  /** Small pills after the status, such as "2FA". */
  tags?: ReactNode;
  detail?: ReactNode;
  detailTitle?: string;
  action?: RowAction | null;
  menu?: { label: string; testId?: string; items: MenuItem[]; disabled?: boolean };
  /** Dims the name and mark, for something turned off. */
  dimmed?: boolean;
  /** Nested rows or notes under the row, such as the accounts of an app. */
  children?: ReactNode;
  compact?: boolean;
}) {
  const items = props.menu?.items ?? [];
  const classes = ["access-row"];
  if (props.dimmed) classes.push("is-off");
  if (props.compact) classes.push("compact");
  return (
    <li className={classes.join(" ")} data-testid={props.testId}>
      <div className="access-row-main">
        {props.mark ?? null}
        <span className="access-row-text">
          <span className="access-row-title">
            <strong>{props.title}</strong>
            {props.status ? (
              <StatusChip
                tone={props.status.tone}
                label={props.status.label}
                testId={props.status.testId}
              />
            ) : null}
            {props.tags ?? null}
          </span>
          {props.detail ? <small title={props.detailTitle}>{props.detail}</small> : null}
        </span>
        <span className="access-row-actions">
          {props.action ? (
            <button
              type="button"
              className="quiet small"
              disabled={props.action.disabled || props.action.pending}
              aria-label={props.action.ariaLabel}
              aria-busy={props.action.pending || undefined}
              data-testid={props.action.testId}
              onClick={props.action.onClick}
            >
              {props.action.pending && props.action.pendingLabel
                ? props.action.pendingLabel
                : props.action.label}
            </button>
          ) : null}
          {items.length > 0 && props.menu ? (
            <span className="access-menu">
              <Menu
                label={props.menu.label}
                testId={props.menu.testId}
                triggerClassName="access-more"
                disabled={props.menu.disabled}
                items={markLastDanger(items)}
              />
            </span>
          ) : null}
        </span>
      </div>
      {props.children ?? null}
    </li>
  );
}

/** A destructive item is always last and set apart, whatever order the caller used. */
function markLastDanger(items: MenuItem[]): MenuItem[] {
  const safe = items.filter((item) => !item.danger);
  const danger = items.filter((item) => item.danger);
  return [
    ...safe,
    ...danger.map((item, index) => ({ ...item, separated: index === 0 && safe.length > 0 })),
  ];
}

/** A section of the Access tab: a heading with its add button, then the list. */
export function AccessSection(props: {
  title: string;
  testId?: string;
  add?: { label: string; onClick: () => void; testId?: string; disabled?: boolean } | null;
  children: ReactNode;
}) {
  return (
    <section className="access-section" data-testid={props.testId}>
      <div className="access-section-head">
        <h3>{props.title}</h3>
        {props.add ? (
          <button
            type="button"
            className="quiet small"
            data-testid={props.add.testId}
            disabled={props.add.disabled}
            onClick={props.add.onClick}
          >
            {props.add.label}
          </button>
        ) : null}
      </div>
      {props.children}
    </section>
  );
}

/** The head of a child screen inside the Access tab: back, then its title. */
export function AccessSubHead(props: {
  title: string;
  backLabel: string;
  onBack: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <div className="access-subhead">
      <button
        type="button"
        className="ghost panel-back"
        data-testid={props.testId}
        disabled={props.disabled}
        onClick={props.onBack}
      >
        <ChevronLeftIcon />
        <span>{props.backLabel}</span>
      </button>
      <h3>{props.title}</h3>
    </div>
  );
}

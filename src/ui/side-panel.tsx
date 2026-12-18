import type { ReactNode } from "react";
import type { MessageKey } from "../i18n";
import { PencilIcon } from "./icons";
import { useOverlay } from "./overlays";

/**
 * The conversation panel. Its head names the open bot or room in one compact
 * row, so Activity starts near the top instead of under a second large avatar.
 *
 * The edit button carries a pencil and a word: the gear in the sidebar footer
 * is the app's settings, and two gears for two different things read as one.
 * While Edit bot is open the button hides: the form's Back and its footer
 * are the ways out, and a button that does nothing there is one exit too many.
 *
 * In a frameless desktop window the window buttons sit above the panel's
 * top-right corner. There the panel's own × is hidden (see styles.css) and the
 * header's panel toggle, Escape or the shortcut close it, so a close aimed at
 * the panel cannot land on the window.
 */
export function SidePanel(props: {
  t: (key: MessageKey) => string;
  open: boolean;
  settings: boolean;
  settingsLabel: string;
  identity?: ReactNode;
  /** Phone layouts cover the window with this panel. Ignore it while a preview is on top. */
  inert?: boolean;
  onSettings: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = props;
  useOverlay("tasks", props.open, props.onClose);
  if (!props.open) return null;
  return (
    <aside
      className="side-panel open"
      data-testid="side-panel"
      aria-label={t("panel.label")}
      inert={props.inert ? true : undefined}
    >
      <header className="side-head" data-tauri-drag-region>
        <div className="side-identity" data-testid="panel-identity" data-tauri-drag-region>
          {props.identity}
        </div>
        {props.settings ? null : (
          <button
            type="button"
            className="ghost side-edit"
            data-testid="panel-settings"
            aria-label={props.settingsLabel}
            title={props.settingsLabel}
            onClick={props.onSettings}
          >
            <PencilIcon />
            <span>{props.settingsLabel}</span>
          </button>
        )}
        <button
          type="button"
          className="ghost panel-close"
          data-testid="panel-close"
          aria-label={t("panel.close")}
          title={t("panel.close")}
          onClick={props.onClose}
        >
          ×
        </button>
      </header>
      {props.children}
    </aside>
  );
}

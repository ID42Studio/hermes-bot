import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { MoreIcon } from "./icons";
import { useOverlay } from "./overlays";

export type MenuItem = {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  /** Draw a rule above this item, to set it apart (a destructive action last). */
  separated?: boolean;
  testId?: string;
  /** A colored mark before the label: a gateway's dot, or a connection's square. */
  swatch?: string;
  swatchShape?: "dot" | "square";
  /** A keyboard shortcut shown at the end of the item. */
  hint?: string;
};

/**
 * The one ⋯ menu: toggles from a ghost button, closes on outside click, Escape
 * or Tab, moves with the arrow keys, and returns focus to its button.
 * It renders inline, so the parent decides where the popup anchors.
 */
export function Menu(props: {
  label: string;
  items: MenuItem[];
  testId?: string;
  triggerClassName?: string;
  popClassName?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const onOpenChange = useRef(props.onOpenChange);
  onOpenChange.current = props.onOpenChange;

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange.current?.(next);
  };
  useOverlay("menu", open, () => {
    setOpenState(false);
    onOpenChange.current?.(false);
    trigger.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (pop.current?.contains(target) || trigger.current?.contains(target)) return;
      setOpenState(false);
      onOpenChange.current?.(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpenState(false);
        onOpenChange.current?.(false);
        trigger.current?.focus();
        return;
      }
      if (event.key === "Tab") {
        setOpenState(false);
        onOpenChange.current?.(false);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = [...(pop.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      if (!items.length) return;
      event.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    };
    document.addEventListener("mousedown", onPointer);
    // Capture so Escape closes the menu before an enclosing dialog sees it.
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={props.triggerClassName ? `ghost ${props.triggerClassName}` : "ghost"}
        data-testid={props.testId}
        aria-label={props.label}
        title={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        {props.icon ?? <MoreIcon />}
      </button>
      {open ? (
        <div
          ref={pop}
          className={props.popClassName ? `menu-pop ${props.popClassName}` : "menu-pop"}
          role="menu"
        >
          {props.items.map((item) => (
            <Fragment key={item.testId ?? item.label}>
              {item.separated ? <hr className="menu-sep" /> : null}
              <button
                type="button"
                role="menuitem"
                className={item.danger ? "danger" : item.swatch ? "connection-item" : undefined}
                data-testid={item.testId}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.swatch ? (
                  <>
                    <i
                      aria-hidden="true"
                      className={
                        item.swatchShape === "square" ? "connection-dot square" : "connection-dot"
                      }
                      style={{ background: item.swatch }}
                    />
                    <span>{item.label}</span>
                    {item.hint ? <kbd className="menu-hint">{item.hint}</kbd> : null}
                  </>
                ) : (
                  item.label
                )}
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </>
  );
}

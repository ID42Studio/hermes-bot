import { useEffect, useId, useRef, type ReactNode } from "react";
import { useOverlay } from "./overlays";
import { coarsePointer } from "./pointer";

/**
 * Publish the visual viewport height only when the keyboard covers the layout
 * viewport. When the layout already shrinks (interactive-widget=resizes-content,
 * or the Android webview padded by the IME), 100dvh is enough and subtracting
 * both would make the dialog tiny.
 */
export function installViewportHeight(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const apply = () => {
    const covered = window.innerHeight - viewport.height - viewport.offsetTop;
    if (covered > 80) {
      document.documentElement.style.setProperty("--vv-height", `${Math.round(viewport.height)}px`);
    } else {
      document.documentElement.style.removeProperty("--vv-height");
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".modal")) {
      active.scrollIntoView({ block: "nearest" });
    }
  };
  viewport.addEventListener("resize", apply);
  viewport.addEventListener("scroll", apply);
  apply();
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (node) => !node.closest("[hidden]") && node.getClientRects().length > 0,
  );
}

/** Only the last-opened dialog reacts to Escape and Tab. */
function isTopmost(node: HTMLElement): boolean {
  const open = document.querySelectorAll(".modal");
  return open[open.length - 1] === node;
}

/**
 * Shared dialog shell: backdrop click and Escape call onClose, Tab stays inside,
 * the first field gets focus, and focus returns to the opener on close.
 * A phone does not focus that field, so opening the dialog does not raise the keyboard.
 * onClose decides what closing means, so a dirty form can ask before it goes.
 */
export function Modal(props: {
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  className?: string;
  testId?: string;
  /** Close when the backdrop is clicked. Off for forms where a stray click loses typing. */
  closeOnBackdrop?: boolean;
  /** Ignore Escape, the backdrop, and the Android back key while a submit is in flight. */
  locked?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;
  const locked = useRef(false);
  locked.current = props.locked === true;
  useOverlay("modal", true, () => {
    if (locked.current) return;
    onClose.current();
  });

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!node.contains(document.activeElement)) {
      if (coarsePointer()) {
        node.tabIndex = -1;
        node.focus();
      } else {
        const items = focusables(node);
        const preferred =
          items.find((item) => item.hasAttribute("autofocus")) ??
          items.find((item) => /^(INPUT|TEXTAREA|SELECT)$/.test(item.tagName)) ??
          items.find((item) => !item.classList.contains("modal-close")) ??
          items[0];
        preferred?.focus();
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (!isTopmost(node)) return;
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        if (!locked.current) onClose.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(node);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      target.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("keydown", onKey);
    node.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      node.removeEventListener("focusin", onFocusIn);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  return (
    <div
      ref={ref}
      className={props.className ? `modal ${props.className}` : "modal"}
      role="dialog"
      aria-modal="true"
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      data-testid={props.testId}
      onMouseDown={(event) => {
        if (locked.current) return;
        if (props.closeOnBackdrop !== false && event.target === event.currentTarget) {
          onClose.current();
        }
      }}
    >
      {props.children}
    </div>
  );
}

/** Title row with the × close button, used at the top of every dialog. */
export function ModalHead(props: {
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  id?: string;
  closeTestId?: string;
  closeDisabled?: boolean;
  children?: ReactNode;
}) {
  const fallback = useId();
  return (
    <header className="sheet-head">
      <h2 id={props.id ?? fallback}>{props.title}</h2>
      {props.children}
      <button
        type="button"
        className="ghost modal-close"
        aria-label={props.closeLabel}
        title={props.closeLabel}
        data-testid={props.closeTestId}
        disabled={props.closeDisabled}
        onClick={() => {
          if (!props.closeDisabled) props.onClose();
        }}
      >
        ×
      </button>
    </header>
  );
}

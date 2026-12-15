import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "../bridge/link";
import type { MessageKey } from "../i18n";

/**
 * Desktop chrome around the webview.
 *
 * `rounded` is the Linux and Windows window: decorations off, transparent,
 * with a CSS border, radius, and shadow. GTK does not hit-test the edges of
 * an undecorated window once the webview covers them (the press never reaches
 * `gtk_window_begin_resize_drag`), so the margin hosts resize handles that
 * call `startResizeDragging`.
 *
 * `overlay` is macOS: a native overlay title bar and hidden title, so the
 * traffic lights stay and the window keeps the system radius and shadow.
 * Transparent windows are not required there.
 *
 * `system` is the browser and every mobile webview. Android and iOS ignore
 * the frame even if `?frameless` is present.
 */
export type FrameMode = "system" | "rounded" | "overlay";

const MOBILE_UA = /android|iphone|ipad|ipod/i;
const MAC_UA = /mac os x|macintosh/i;

export function frameMode(input: { tauri: boolean; userAgent: string; search: string }): FrameMode {
  if (MOBILE_UA.test(input.userAgent)) return "system";
  if (input.tauri && MAC_UA.test(input.userAgent)) return "overlay";
  if (input.tauri || new URLSearchParams(input.search).has("frameless")) return "rounded";
  return "system";
}

export function readFrameMode(): FrameMode {
  if (typeof window === "undefined") return "system";
  return frameMode({
    tauri: isTauri(),
    userAgent: navigator.userAgent,
    search: window.location.search,
  });
}

/** `?frameless` previews the rounded frame in a desktop browser. */
export function framelessWindow(): boolean {
  return readFrameMode() !== "system";
}

export function frameClasses(mode: FrameMode, maximized: boolean): string[] {
  if (mode === "system") return [];
  const names = ["frameless", mode === "rounded" ? "frame-rounded" : "frame-overlay"];
  if (maximized) names.push("maximized");
  return names;
}

const FRAME_CLASS_NAMES = ["frameless", "frame-rounded", "frame-overlay", "maximized"];

export function applyFrameClasses(root: HTMLElement, mode: FrameMode, maximized: boolean): void {
  for (const name of FRAME_CLASS_NAMES) root.classList.remove(name);
  for (const name of frameClasses(mode, maximized)) root.classList.add(name);
}

/** Apply the frame before the first paint so the square window does not flash. */
export function installWindowFrame(): void {
  if (typeof document === "undefined") return;
  applyFrameClasses(document.documentElement, readFrameMode(), false);
}

type ResizeDirection =
  "East" | "North" | "NorthEast" | "NorthWest" | "South" | "SouthEast" | "SouthWest" | "West";

export const RESIZE_EDGES: readonly {
  direction: ResizeDirection;
  edge: string;
  label: MessageKey;
}[] = [
  { direction: "North", edge: "n", label: "window.resizeNorth" },
  { direction: "South", edge: "s", label: "window.resizeSouth" },
  { direction: "East", edge: "e", label: "window.resizeEast" },
  { direction: "West", edge: "w", label: "window.resizeWest" },
  { direction: "NorthEast", edge: "ne", label: "window.resizeNorthEast" },
  { direction: "NorthWest", edge: "nw", label: "window.resizeNorthWest" },
  { direction: "SouthEast", edge: "se", label: "window.resizeSouthEast" },
  { direction: "SouthWest", edge: "sw", label: "window.resizeSouthWest" },
];

type WindowApi = {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  startResizeDragging: (direction: ResizeDirection) => Promise<void>;
  onResized: (handler: () => void) => Promise<() => void>;
};

async function currentWindow(): Promise<WindowApi | null> {
  if (!isTauri()) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export function useWindowFrame(): FrameMode {
  const mode = readFrameMode();
  useEffect(() => {
    const root = document.documentElement;
    applyFrameClasses(root, mode, root.classList.contains("maximized"));
    if (mode === "system" || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void currentWindow().then(async (win) => {
      if (!win || cancelled) return;
      const sync = () => {
        void win.isMaximized().then((maximized) => {
          if (!cancelled) root.classList.toggle("maximized", maximized);
        });
      };
      sync();
      const stop = await win.onResized(() => sync());
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [mode]);
  return mode;
}

function Glyph(props: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path
        d={props.d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function WindowControls(props: { t: (key: MessageKey) => string }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void currentWindow().then(async (win) => {
      if (!win || cancelled) return;
      const sync = () => {
        void win.isMaximized().then((value) => {
          if (!cancelled) setMaximized(value);
        });
      };
      sync();
      const stop = await win.onResized(() => sync());
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  const run = (action: "minimize" | "toggleMaximize" | "close") => {
    void currentWindow().then((win) => win?.[action]());
  };
  return (
    <div className="window-controls" data-testid="window-controls">
      <button
        type="button"
        aria-label={props.t("window.minimize")}
        title={props.t("window.minimize")}
        onClick={() => run("minimize")}
      >
        <Glyph d="M3.5 8h9" />
      </button>
      <button
        type="button"
        aria-label={props.t(maximized ? "window.restore" : "window.maximize")}
        title={props.t(maximized ? "window.restore" : "window.maximize")}
        onClick={() => {
          const next = !maximized;
          setMaximized(next);
          document.documentElement.classList.toggle("maximized", next);
          run("toggleMaximize");
        }}
      >
        {maximized ? (
          <Glyph d="M5.5 5.5V3.5h7v7h-2M3.5 5.5h7v7h-7z" />
        ) : (
          <Glyph d="M3.5 3.5h9v9h-9z" />
        )}
      </button>
      <button
        type="button"
        className="close"
        aria-label={props.t("window.close")}
        title={props.t("window.close")}
        onClick={() => run("close")}
      >
        <Glyph d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      </button>
    </div>
  );
}

function ResizeHandles(props: { t: (key: MessageKey) => string }) {
  const start = (direction: ResizeDirection) => (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    void currentWindow().then((win) => win?.startResizeDragging(direction));
  };
  return (
    <div className="resize-handles" data-testid="resize-handles">
      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge.direction}
          role="button"
          tabIndex={-1}
          className={`resize-handle ${edge.edge}`}
          data-testid={`resize-${edge.edge}`}
          aria-label={props.t(edge.label)}
          onMouseDown={start(edge.direction)}
        />
      ))}
    </div>
  );
}

/**
 * Title-bar chrome for a desktop frame. Portaled to `document.body` so the
 * rounded root can clip its own contents without clipping the margin.
 * Close goes through the window close request, which hides to the tray.
 */
export function WindowChrome(props: {
  mode: FrameMode;
  t: (key: MessageKey) => string;
  dragStrip?: boolean;
}): ReactNode {
  if (props.mode === "system" || typeof document === "undefined") return null;
  return createPortal(
    <>
      {props.mode === "rounded" ? <ResizeHandles t={props.t} /> : null}
      {props.dragStrip ? (
        <div className="drag-strip" data-tauri-drag-region aria-hidden="true" />
      ) : null}
      {props.mode === "rounded" ? <WindowControls t={props.t} /> : null}
    </>,
    document.body,
  );
}

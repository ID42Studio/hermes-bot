import { useCallback, useRef, useState } from "react";
import { saveLoadedFile, type LoadedFile } from "../files/load";
import type { MessageKey } from "../i18n";
import { parseFailure } from "../protocol/failure";

type T = (key: MessageKey) => string;

export type DownloadState =
  | { kind: "busy" }
  | { kind: "saved"; path: string }
  | { kind: "failed"; message: MessageKey }
  | null;

/** What went wrong, for the user. `null` is their own Cancel in the save dialog. */
export function downloadFailure(error: unknown): MessageKey | null {
  const { code } = parseFailure(error);
  if (code === "cancelled") return null;
  if (code === "too_large") return "file.tooLarge";
  if (code === "save") {
    return onAndroid() ? "file.saveFailedAndroid" : "file.saveFailed";
  }
  return "file.downloadFailed";
}

function onAndroid(): boolean {
  return document.documentElement.classList.contains("android");
}

/** One download at a time, and what became of the last one. */
export function useDownload() {
  const [state, setState] = useState<DownloadState>(null);
  const busy = useRef(false);

  const start = useCallback(async (load: () => LoadedFile | Promise<LoadedFile>) => {
    if (busy.current) return;
    busy.current = true;
    setState({ kind: "busy" });
    try {
      const path = await saveLoadedFile(await load());
      // The browser preview shows its own downloads.
      setState(path ? { kind: "saved", path } : null);
    } catch (error) {
      const message = downloadFailure(error);
      setState(message ? { kind: "failed", message } : null);
    } finally {
      busy.current = false;
    }
  }, []);
  const clear = useCallback(() => setState(null), []);

  return { state, start, clear };
}

/** The line under a file, or under the viewer's bar, about its download. */
export function DownloadNote(props: { t: T; state: DownloadState; onClose: () => void }) {
  const { t, state } = props;
  const [revealFailed, setRevealFailed] = useState(false);
  if (!state) return null;
  if (state.kind === "busy") {
    return (
      <p className="download-note" role="status" data-testid="download-busy">
        <span>{t("file.downloading")}</span>
      </p>
    );
  }
  const failed = state.kind === "failed";
  const name = failed ? "" : (state.path.split(/[/\\]/).pop() ?? "");
  const reveal = async (path: string) => {
    setRevealFailed(false);
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(path);
    } catch {
      setRevealFailed(true);
    }
  };
  return (
    <p
      className={failed ? "download-note failed" : "download-note"}
      role={failed ? "alert" : "status"}
      data-testid={failed ? "download-failed" : "download-saved"}
    >
      <span title={failed ? undefined : state.path}>
        {failed
          ? t(state.message)
          : t(onAndroid() ? "file.savedAndroid" : "file.saved").replace("{name}", () => name)}
        {revealFailed ? ` ${t("file.revealFailed")}` : ""}
      </span>
      {!failed && !onAndroid() ? (
        <button
          type="button"
          className="quiet small"
          data-testid="download-reveal"
          onClick={() => void reveal(state.path)}
        >
          {t("file.reveal")}
        </button>
      ) : null}
      <button
        type="button"
        className="ghost download-note-close"
        data-testid="download-note-close"
        aria-label={t("file.dismissNote")}
        title={t("file.dismissNote")}
        onClick={props.onClose}
      >
        ×
      </button>
    </p>
  );
}

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { highlightKindFor, highlightLines, highlightSource } from "../files/highlight";
import { HTML_SANDBOX, previewExternalUrl } from "../files/html-preview";
import { usePreviewFrame } from "../files/preview-frame";
import { formatBytes } from "../files/refs";
import { viewerControls } from "../files/viewer-select";
import type { MessageKey } from "../i18n";
import { fileTypeLabel, reduceDocumentPanel, stepZoom, type OpenDocument } from "./document-panel";
import { DownloadNote, useDownload } from "./download-note";
import { DownloadIcon, FileIcon } from "./icons";
import { Markdown } from "./markdown";
import { openExternal } from "./open-external";
import { useOverlay } from "./overlays";
import { PdfStage } from "./pdf-pages";

interface PanelApi {
  doc: OpenDocument | null;
  /** Latest document, including opens that happened after this object was created. */
  current: () => OpenDocument | null;
  open: (doc: OpenDocument) => void;
  close: () => void;
}

const PanelContext = createContext<PanelApi | null>(null);

export function useDocumentPanel(): PanelApi | null {
  return useContext(PanelContext);
}

/**
 * Holds the document that replaced the conversation. A new bot or session
 * clears it. The panel itself is rendered inside the chat column.
 * The library sits outside that column, so it has to render under this
 * provider too. Without it, a library tap never reaches the preview.
 */
export function DocumentSession(props: { scope: string; children: (open: boolean) => ReactNode }) {
  const [state, dispatch] = useReducer(reduceDocumentPanel, { scope: props.scope, doc: null });
  useEffect(() => {
    dispatch({ type: "scope", scope: props.scope });
  }, [props.scope]);
  const docRef = useRef(state.doc);
  docRef.current = state.doc;
  const api = useMemo<PanelApi>(
    () => ({
      doc: state.doc,
      current() {
        return docRef.current;
      },
      open(doc) {
        dispatch({ type: "open", doc });
      },
      close() {
        dispatch({ type: "close" });
      },
    }),
    [state.doc],
  );
  return (
    <PanelContext.Provider value={api}>{props.children(state.doc !== null)}</PanelContext.Provider>
  );
}

export function DocumentPanel(props: { t: (key: MessageKey) => string }) {
  const panel = useDocumentPanel();
  const doc = panel?.doc ?? null;
  useOverlay("document", doc !== null, () => panel?.close());
  const saving = useDownload();
  const clearSaving = saving.clear;
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<"view" | "code">("view");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setZoom(1);
    setMode("view");
    clearSaving();
  }, [doc?.key, clearSaving]);
  const showHtml = doc?.kind === "html" && doc.status === "ready" && mode === "view";
  const frame = usePreviewFrame(showHtml && doc ? doc.srcdoc : "");
  const highlighted = useMemo(
    () => (doc?.kind === "html" && mode === "code" ? highlightSource(doc.source, "html") : ""),
    [doc, mode],
  );
  useEffect(() => {
    if (!showHtml) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "null") return;
      const frameWindow = frameRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;
      const data = event.data as {
        source?: string;
        kind?: string;
        href?: string;
        hash?: string;
      } | null;
      if (!data || data.source !== "hermes-html-preview") return;
      if (data.kind === "scroll") {
        const node = frameRef.current;
        if (node) node.dataset.previewScroll = typeof data.hash === "string" ? data.hash : "";
        return;
      }
      const href = typeof data.href === "string" ? data.href : "";
      const safe = previewExternalUrl(href);
      if (!safe) return;
      void openExternal(safe);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [showHtml]);
  if (!doc || !panel) return null;
  const controls = viewerControls(doc.kind);
  const ready = doc.status === "ready";
  const typeName = fileTypeLabel(doc.name, doc.kind === "unknown" ? "file" : "html");
  const meta = [typeName, ready ? formatBytes(doc.size) : ""].filter(Boolean).join(" · ");
  const download = () => {
    if (ready) void saving.start(() => doc.loaded);
  };
  return (
    <div
      className="document-panel"
      data-testid="document-panel"
      data-kind={doc.kind}
      role="region"
      aria-label={doc.title}
      ref={rootRef}
    >
      <header className="document-bar" data-tauri-drag-region="deep">
        <div className="document-id">
          <strong data-testid="document-title" title={doc.title}>
            {doc.title}
          </strong>
          {meta ? <span data-testid="document-meta">{meta}</span> : null}
        </div>
        <div className="document-tools">
          {controls.viewCode ? (
            <div className="segment" role="group" aria-label={props.t("file.view")}>
              <button
                type="button"
                aria-pressed={mode === "view"}
                data-testid="document-view"
                onClick={() => setMode("view")}
              >
                {props.t("file.view")}
              </button>
              <button
                type="button"
                aria-pressed={mode === "code"}
                data-testid="document-code"
                onClick={() => setMode("code")}
              >
                {props.t("file.code")}
              </button>
            </div>
          ) : null}
          {controls.zoom ? (
            <span className="document-zoom">
              <button
                type="button"
                className="ghost"
                data-testid="document-zoom-out"
                aria-label={props.t("file.zoomOut")}
                onClick={() => setZoom((value) => stepZoom(value, -1))}
              >
                −
              </button>
              <button
                type="button"
                className="document-zoom-label"
                data-testid="document-zoom"
                aria-label={props.t("file.zoomReset")}
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="ghost"
                data-testid="document-zoom-in"
                aria-label={props.t("file.zoomIn")}
                onClick={() => setZoom((value) => stepZoom(value, 1))}
              >
                +
              </button>
            </span>
          ) : null}
          <button
            type="button"
            className="ghost"
            data-testid="document-download"
            aria-label={props.t("file.download")}
            title={props.t("file.download")}
            disabled={!ready}
            onClick={download}
          >
            <DownloadIcon />
          </button>
        </div>
        <button
          type="button"
          className="ghost"
          data-testid="document-close"
          aria-label={props.t("file.close")}
          title={props.t("file.close")}
          onClick={() => panel.close()}
        >
          ×
        </button>
      </header>
      <DownloadNote t={props.t} state={saving.state} onClose={saving.clear} />
      <div className="document-stage" data-kind={doc.kind}>
        {doc.status === "loading" ? (
          <p className="document-status" data-testid="document-loading">
            {props.t("file.loading")}
          </p>
        ) : null}
        {doc.status === "error" ? (
          <p className="document-status" data-testid="document-error">
            {props.t("file.unavailable")}
          </p>
        ) : null}
        {ready && doc.kind === "html" ? (
          <div
            className="document-page"
            data-testid="document-page"
            style={{ zoom, height: `${100 / zoom}%` }}
          >
            {mode === "code" ? (
              <pre
                className="document-source source-code wrap"
                data-testid="document-source"
                dangerouslySetInnerHTML={{ __html: highlighted }}
              />
            ) : frame ? (
              <iframe
                ref={frameRef}
                title={doc.title}
                sandbox={HTML_SANDBOX}
                referrerPolicy="no-referrer"
                {...frame}
                data-testid="document-frame"
              />
            ) : null}
          </div>
        ) : null}
        {ready && doc.kind === "markdown" ? (
          <div
            className="document-page"
            data-testid="document-page"
            style={{ zoom, height: `${100 / zoom}%` }}
          >
            {mode === "code" ? (
              <CodeSheet text={doc.source} name={doc.name} />
            ) : (
              <div className="document-read" data-testid="markdown-view">
                <Markdown text={doc.source} />
              </div>
            )}
          </div>
        ) : null}
        {ready && doc.kind === "pdf" ? (
          <PdfStage
            bytes={doc.loaded.bytes}
            zoom={zoom}
            pageLabel={props.t("file.page")}
            onPaint={(page, scale, width) => {
              const node = rootRef.current;
              if (!node) return;
              const renders = Number(node.dataset.renders || "0");
              const key = `${page}@${scale}@${width}`;
              const seen = node.dataset.paintKeys || "";
              if (seen.split(" ").includes(key)) return;
              node.dataset.paintKeys = `${seen} ${key}`.trim();
              node.dataset.renders = String(renders + 1);
            }}
            onError={() => {
              panel.open({ ...doc, status: "error" });
            }}
          />
        ) : null}
        {ready && doc.kind === "image" ? (
          <ImageStage
            name={doc.name}
            bytes={doc.loaded.bytes}
            mime={doc.loaded.mime}
            zoom={zoom}
            fitLabel={props.t("file.fit")}
            enlargeLabel={props.t("file.enlarge")}
            onToggle={() => setZoom((value) => (value > 1 ? 1 : 2))}
          />
        ) : null}
        {ready && doc.kind === "code" ? <CodeSheet text={doc.source} name={doc.name} /> : null}
        {ready && doc.kind === "unknown" ? (
          <div className="file-unknown" data-testid="file-unknown">
            <FileIcon />
            <strong>{doc.name}</strong>
            <span>{formatBytes(doc.size)}</span>
            <p>{props.t("file.downloadOnly")}</p>
            <button type="button" className="primary" onClick={download}>
              {props.t("file.download")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CodeSheet(props: { text: string; name: string }) {
  const lines = useMemo(
    () => highlightLines(props.text, highlightKindFor(props.name), props.name),
    [props.text, props.name],
  );
  return (
    <div className="code-sheet" data-testid="code-sheet">
      {lines.map((line, index) => (
        <div className="code-row" key={index}>
          <span className="code-n" aria-hidden="true">
            {index + 1}
          </span>
          <code dangerouslySetInnerHTML={{ __html: line.length ? line : " " }} />
        </div>
      ))}
    </div>
  );
}

function ImageStage(props: {
  name: string;
  bytes: Uint8Array;
  mime: string;
  zoom: number;
  fitLabel: string;
  enlargeLabel: string;
  onToggle: () => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const type = props.name.toLowerCase().endsWith(".svg")
      ? "image/svg+xml"
      : props.mime || "application/octet-stream";
    const next = URL.createObjectURL(new Blob([Uint8Array.from(props.bytes)], { type }));
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl("");
    };
  }, [props.bytes, props.mime, props.name]);
  if (!url) return null;
  const fitted = props.zoom <= 1;
  return (
    <div className="image-stage" data-testid="image-stage">
      <button
        type="button"
        className="image-frame"
        aria-label={fitted ? props.enlargeLabel : props.fitLabel}
        onClick={props.onToggle}
      >
        <img
          src={url}
          alt={props.name}
          style={
            fitted
              ? undefined
              : { width: `${Math.round(props.zoom * 100)}%`, maxWidth: "none", maxHeight: "none" }
          }
        />
      </button>
    </div>
  );
}

/** The latest bot line, collapsed above the composer while a document is open. */
export function LatestReply(props: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!props.text) return null;
  return (
    <button
      type="button"
      className={open ? "document-latest open" : "document-latest"}
      data-testid="document-latest"
      aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
    >
      {props.text}
    </button>
  );
}

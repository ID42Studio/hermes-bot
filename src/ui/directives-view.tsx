import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  isHtmlFile,
  splitDirectives,
  type Directive,
  type TranscriptBlock,
} from "../chat/directives";
import { fetchGatewayFile, type LoadedFile } from "../files/load";
import { HTML_SANDBOX, MAX_ASSET_BYTES, loadHtmlPreview } from "../files/html-preview";
import { previewSummary, withMeasure } from "../files/inline-preview";
import { usePreviewFrame } from "../files/preview-frame";
import { stripFileMentions, type ChatFile } from "../files/refs";
import type { MessageKey } from "../i18n";
import { useDocumentPanel } from "./document-panel-view";
import { FileCards } from "./files-view";
import { ExpandIcon } from "./icons";
import { Markdown } from "./markdown";
import { Modal } from "./modal";

export { withMeasure };

export function AssistantContent(props: {
  t: (key: MessageKey) => string;
  text: string;
  serverUrl: string;
  profile: string;
}) {
  const blocks = splitDirectives(props.text);
  return (
    <>
      {blocks.map((block, index) => (
        <BlockView
          key={index}
          t={props.t}
          block={block}
          serverUrl={props.serverUrl}
          profile={props.profile}
        />
      ))}
    </>
  );
}

function BlockView(props: {
  t: (key: MessageKey) => string;
  block: TranscriptBlock;
  serverUrl: string;
  profile: string;
}) {
  if (props.block.kind === "text") {
    const shown = stripFileMentions(props.block.text).trim();
    if (!shown) return null;
    return <Markdown text={shown} />;
  }
  return (
    <DirectiveView
      t={props.t}
      directive={props.block.directive}
      serverUrl={props.serverUrl}
      profile={props.profile}
    />
  );
}

function DirectiveView(props: {
  t: (key: MessageKey) => string;
  directive: Directive;
  serverUrl: string;
  profile: string;
}) {
  if (props.directive.name === "preview") {
    const path = props.directive.attrs.file?.trim() ?? "";
    if (path) {
      const file: ChatFile = {
        path,
        name: path.split("/").pop() || path,
        source: "media",
      };
      if (isHtmlFile(path)) {
        return (
          <InlineHtml t={props.t} file={file} serverUrl={props.serverUrl} profile={props.profile} />
        );
      }
      return (
        <FileCards t={props.t} files={[file]} serverUrl={props.serverUrl} profile={props.profile} />
      );
    }
  }
  return (
    <span className="directive-chip" data-testid="directive-chip">
      {props.directive.name}
    </span>
  );
}

function InlineHtml(props: {
  t: (key: MessageKey) => string;
  file: ChatFile;
  serverUrl: string;
  profile: string;
}) {
  const token = useId();
  const tRef = useRef(props.t);
  tRef.current = props.t;
  const [srcdoc, setSrcdoc] = useState("");
  const source = usePreviewFrame(srcdoc);
  const [title, setTitle] = useState(props.file.name);
  const [excerpt, setExcerpt] = useState("");
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const [raw, setRaw] = useState("");
  const [loadedFile, setLoadedFile] = useState<LoadedFile | null>(null);
  const panel = useDocumentPanel();
  const pendingOpen = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setSrcdoc("");
    setRaw("");
    setLoadedFile(null);
    setTitle(props.file.name);
    setExcerpt("");
    pendingOpen.current = false;
    void (async () => {
      try {
        const loaded = await fetchGatewayFile(props.serverUrl, props.file.path, props.profile);
        const source = new TextDecoder().decode(loaded.bytes);
        const summary = previewSummary(source, props.file.name);
        setTitle(summary.title);
        setExcerpt(summary.excerpt);
        setRaw(source);
        setLoadedFile(loaded);
        const built = await loadHtmlPreview(
          source,
          props.file.path,
          async (path) => {
            try {
              const asset = await fetchGatewayFile(props.serverUrl, path, props.profile);
              if (asset.bytes.byteLength > MAX_ASSET_BYTES) return null;
              return { mime: asset.mime, bytes: asset.bytes };
            } catch {
              return null;
            }
          },
          {
            localFile: tRef.current("file.previewLocal"),
            form: tRef.current("file.previewForm"),
          },
        );
        if (!cancelled) setSrcdoc(withMeasure(built.srcdoc, token));
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.file.path, props.profile, props.serverUrl, token]);

  useEffect(() => {
    if (!pendingOpen.current || !panel || !srcdoc || !loadedFile) return;
    pendingOpen.current = false;
    panel.open({
      key: props.file.path,
      title,
      name: loadedFile.name || props.file.name,
      size: loadedFile.size,
      kind: "html",
      source: raw,
      srcdoc,
      loaded: loadedFile,
      status: "ready",
    });
  }, [loadedFile, panel, props.file.name, props.file.path, raw, srcdoc, title]);

  const openDocument = () => {
    if (!panel) {
      setFull(true);
      return;
    }
    if (!srcdoc || !loadedFile) {
      pendingOpen.current = true;
      return;
    }
    pendingOpen.current = false;
    panel.open({
      key: props.file.path,
      title,
      name: loadedFile.name || props.file.name,
      size: loadedFile.size,
      kind: "html",
      source: raw,
      srcdoc,
      loaded: loadedFile,
      status: "ready",
    });
  };

  if (failed) {
    return (
      <FileCards
        t={props.t}
        files={[props.file]}
        serverUrl={props.serverUrl}
        profile={props.profile}
      />
    );
  }

  return (
    <>
      <figure className="inline-preview" data-testid="inline-preview">
        <button type="button" className="inline-preview-card" onClick={openDocument}>
          <span className="inline-preview-kicker">{props.t("directive.document")}</span>
          <strong title={title}>{title}</strong>
          {excerpt ? <span className="inline-preview-excerpt">{excerpt}</span> : null}
          <span className="open-preview" data-testid="inline-preview-open">
            <ExpandIcon />
            {props.t("directive.open")}
          </span>
        </button>
      </figure>
      {full
        ? createPortal(
            <Modal
              className="document-preview"
              testId="document-preview"
              label={title}
              onClose={() => setFull(false)}
            >
              <div className="inline-full">
                <header data-tauri-drag-region="deep">
                  <strong>{title}</strong>
                  <button
                    type="button"
                    className="ghost modal-close"
                    data-testid="inline-preview-close"
                    aria-label={props.t("file.close")}
                    title={props.t("file.close")}
                    onClick={() => setFull(false)}
                  >
                    ×
                  </button>
                </header>
                <iframe
                  title={title}
                  sandbox={HTML_SANDBOX}
                  referrerPolicy="no-referrer"
                  {...source}
                  data-testid="inline-frame"
                />
              </div>
            </Modal>,
            document.body,
          )
        : null}
    </>
  );
}

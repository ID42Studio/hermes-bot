import { useId, useRef } from "react";
import type { PreviewNotices } from "../files/html-preview";
import { fetchGatewayFile, saveLoadedFile } from "../files/load";
import { fileKind, type ChatFile } from "../files/refs";
import type { MessageKey } from "../i18n";
import { useDocumentPanel } from "./document-panel-view";
import { ExpandIcon, FileIcon, ImageIcon } from "./icons";
import { Menu } from "./menu";
import { failedDocument, loadOpenDocument, loadingDocument } from "./open-document";

export function FileCards(props: {
  t: (key: MessageKey) => string;
  files: ChatFile[];
  serverUrl: string;
  profile: string;
  onOpened?: () => void;
}) {
  const panel = useDocumentPanel();
  const token = useId();
  const ticket = useRef(0);
  const tRef = useRef(props.t);
  tRef.current = props.t;

  const open = (file: ChatFile) => {
    if (!panel) return;
    props.onOpened?.();
    const mine = ++ticket.current;
    panel.open(loadingDocument(file));
    const notices: PreviewNotices = {
      localFile: tRef.current("file.previewLocal"),
      form: tRef.current("file.previewForm"),
    };
    void loadOpenDocument({
      file,
      serverUrl: props.serverUrl,
      profile: props.profile,
      token,
      notices,
    })
      .then((doc) => {
        if (ticket.current !== mine) return;
        if (panel.current()?.key !== file.path) return;
        panel.open(doc);
      })
      .catch(() => {
        if (ticket.current !== mine) return;
        if (panel.current()?.key !== file.path) return;
        panel.open(failedDocument(file));
      });
  };

  if (props.files.length === 0) return null;
  return (
    <>
      {props.files.map((file) => {
        const kind = fileKind(file.name);
        const ext = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toUpperCase() : "";
        const face = (
          <>
            {file.previewUrl && kind === "image" ? (
              <img className="file-thumb" src={file.previewUrl} alt="" />
            ) : (
              <i className="file-mark" aria-hidden="true">
                {kind === "image" ? <ImageIcon /> : <FileIcon />}
                {ext && ext.length <= 4 ? <b>{ext}</b> : null}
              </i>
            )}
            <span className="file-text">
              <strong>{file.name}</strong>
              <small>
                {props.t(`file.${kind}` as MessageKey)}
                {ext && ext !== props.t(`file.${kind}` as MessageKey) ? ` · ${ext}` : ""}
              </small>
            </span>
          </>
        );
        return (
          <article key={file.path} className="file-card" data-kind={kind} data-testid="file-card">
            <button
              type="button"
              className="file-face"
              title={props.t("file.preview")}
              onClick={() => open(file)}
            >
              {face}
            </button>
            <span className="file-actions">
              <button
                type="button"
                className="ghost icon-btn"
                data-testid="file-preview"
                title={props.t("file.preview")}
                aria-label={props.t("file.preview")}
                onClick={() => open(file)}
              >
                <ExpandIcon />
              </button>
              <span className="file-menu">
                <Menu
                  label={props.t("file.more")}
                  items={[
                    { label: props.t("file.preview"), onSelect: () => open(file) },
                    {
                      label: props.t("file.download"),
                      testId: "file-download",
                      onSelect: () => void download(props.serverUrl, props.profile, file),
                    },
                  ]}
                />
              </span>
            </span>
          </article>
        );
      })}
    </>
  );
}

async function download(serverUrl: string, profile: string, file: ChatFile) {
  const loaded = await fetchGatewayFile(serverUrl, file.path, profile);
  await saveLoadedFile(loaded);
}

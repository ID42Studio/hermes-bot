import type { ChatFile } from "../files/refs";
import { MAX_ASSET_BYTES, loadHtmlPreview, type PreviewNotices } from "../files/html-preview";
import { previewSummary, withMeasure } from "../files/inline-preview";
import { fetchGatewayFile, type LoadedFile } from "../files/load";
import { viewerKind, viewerTitle } from "../files/viewer-select";
import type { OpenDocument } from "./document-panel";

function emptyFile(name: string): LoadedFile {
  return { name, mime: "application/octet-stream", size: 0, bytes: new Uint8Array() };
}

export function loadingDocument(file: ChatFile): OpenDocument {
  const kind = viewerKind(file.name);
  return {
    key: file.path,
    title: viewerTitle(kind, file.name),
    name: file.name,
    size: 0,
    kind,
    source: "",
    srcdoc: "",
    loaded: emptyFile(file.name),
    status: "loading",
  };
}

export function failedDocument(file: ChatFile): OpenDocument {
  return { ...loadingDocument(file), status: "error" };
}

/** Fetch a chat file and shape it for the conversation-pane viewer. */
export async function loadOpenDocument(input: {
  file: ChatFile;
  serverUrl: string;
  profile: string;
  token: string;
  notices: PreviewNotices;
}): Promise<OpenDocument> {
  const kind = viewerKind(input.file.name);
  const loaded = await fetchGatewayFile(input.serverUrl, input.file.path, input.profile);
  const name = loaded.name || input.file.name;
  const file = { ...loaded, name };
  if (kind === "html") {
    const source = new TextDecoder().decode(file.bytes);
    const summary = previewSummary(source, name);
    const built = await loadHtmlPreview(
      source,
      input.file.path,
      async (path) => {
        try {
          const asset = await fetchGatewayFile(input.serverUrl, path, input.profile);
          if (asset.bytes.byteLength > MAX_ASSET_BYTES) return null;
          return { mime: asset.mime, bytes: asset.bytes };
        } catch {
          return null;
        }
      },
      input.notices,
    );
    return {
      key: input.file.path,
      title: viewerTitle("html", name, summary.title),
      name,
      size: file.size,
      kind,
      source,
      srcdoc: withMeasure(built.srcdoc, input.token),
      loaded: file,
      status: "ready",
    };
  }
  const textual = kind === "markdown" || kind === "code";
  return {
    key: input.file.path,
    title: viewerTitle(kind, name),
    name,
    size: file.size,
    kind,
    source: textual ? new TextDecoder().decode(file.bytes) : "",
    srcdoc: "",
    loaded: file,
    status: "ready",
  };
}

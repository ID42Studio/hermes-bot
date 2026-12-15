import { documentKind } from "./refs";

/** Which conversation-pane body opens for a file name. */
export type ViewerKind = "html" | "markdown" | "pdf" | "image" | "code" | "unknown";

export function viewerKind(name: string): ViewerKind {
  const kind = documentKind(name);
  if (kind === "html" || kind === "markdown" || kind === "pdf" || kind === "image") return kind;
  if (kind === "text") return "code";
  return "unknown";
}

/** Controls that belong on the shared bar for this kind. Download and close are always there. */
export interface ViewerControls {
  viewCode: boolean;
  zoom: boolean;
}

export function viewerControls(kind: ViewerKind): ViewerControls {
  if (kind === "html" || kind === "markdown") return { viewCode: true, zoom: true };
  if (kind === "pdf" || kind === "image") return { viewCode: false, zoom: true };
  return { viewCode: false, zoom: false };
}

/**
 * HTML keeps the page title from the document. Every other kind shows the filename,
 * so an image title pill is the file name rather than a caption.
 */
export function viewerTitle(kind: ViewerKind, filename: string, documentTitle = ""): string {
  if (kind === "html" && documentTitle.trim()) return documentTitle.trim();
  return filename;
}

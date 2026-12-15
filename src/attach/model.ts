/**
 * Composer attachments follow the Hermes Webapp upload contract.
 * Bot files go to POST /api/chat/file-upload (16 MiB) then file.attach.
 * Bot images go to POST /api/chat/image-upload (25 MB) then image.attach.
 * Room files go through groups.attachment.upload (15_000_000 bytes) and a
 * groups.send manifest of exactly attachment_id, kind, name, size, mime.
 */

export const FILE_MAX_BYTES = 16 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const ROOM_MAX_BYTES = 15_000_000;

export const ATTACH_ACTIONS = ["files", "folder", "images", "paste", "url", "snippets"] as const;
export type AttachAction = (typeof ATTACH_ACTIONS)[number];

export type DraftKind = "file" | "folder" | "image" | "url";

export interface StagedUpload {
  install_id: string;
  path: string;
  profile_home: string;
}

export interface ComposerDraft {
  id: string;
  kind: DraftKind;
  name: string;
  size: number;
  mime: string;
  progress: number;
  error: string;
  bytes?: Uint8Array;
  previewUrl?: string;
  folderPath?: string;
  url?: string;
  uploadedPath?: string;
  stagedUpload?: StagedUpload | null;
}

export interface RoomManifestItem {
  attachment_id: string;
  kind: "image" | "pdf" | "file";
  name: string;
  size: number;
  mime: string;
}

export interface Snippet {
  id: "review" | "plan" | "explain";
  labelKey: "attach.snippet.review" | "attach.snippet.plan" | "attach.snippet.explain";
  textKey: "attach.snippet.reviewText" | "attach.snippet.planText" | "attach.snippet.explainText";
}

export const PROMPT_SNIPPETS: Snippet[] = [
  { id: "review", labelKey: "attach.snippet.review", textKey: "attach.snippet.reviewText" },
  { id: "plan", labelKey: "attach.snippet.plan", textKey: "attach.snippet.planText" },
  { id: "explain", labelKey: "attach.snippet.explain", textKey: "attach.snippet.explainText" },
];

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function mimeFor(name: string, fallback = "application/octet-stream"): string {
  const ext = extensionOf(name);
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "bmp") return "image/bmp";
  if (ext === "txt" || ext === "md") return "text/plain";
  if (ext === "json") return "application/json";
  return fallback;
}

export function isImageName(name: string, mime = ""): boolean {
  return mime.startsWith("image/") || IMAGE_EXT.has(extensionOf(name));
}

export function roomKind(name: string, mime: string): RoomManifestItem["kind"] {
  if (isImageName(name, mime)) return "image";
  if (extensionOf(name) === "pdf" || mime === "application/pdf") return "pdf";
  return "file";
}

export function maxBytes(kind: "file" | "image", room: boolean): number {
  if (room) return ROOM_MAX_BYTES;
  return kind === "image" ? IMAGE_MAX_BYTES : FILE_MAX_BYTES;
}

export type SizeProblem = "" | "file" | "image" | "room";

export function sizeProblem(size: number, kind: "file" | "image", room: boolean): SizeProblem {
  if (!Number.isFinite(size) || size < 0) return kind === "image" ? "image" : "file";
  if (size <= maxBytes(kind, room)) return "";
  if (room) return "room";
  return kind === "image" ? "image" : "file";
}

/** Quote the value the way the gateway's _format_ref_value does. */
export function formatRef(kind: "file" | "folder" | "url", value: string): string {
  const needsQuote = /[\s()[\]{}<>"'`]/.test(value);
  return `@${kind}:${needsQuote ? `\`${value}\`` : value}`;
}

export function httpUrl(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

/** Append refs the user has not already typed. */
export function outgoingText(text: string, refs: string[]): string {
  const lines = refs.map((ref) => ref.trim()).filter((ref) => ref && !text.includes(ref));
  const body = text.trim();
  return [body, ...lines].filter(Boolean).join("\n");
}

/** The word under the caret when it starts with @. Null when completion should hide. */
export function atQuery(text: string, caret: number): string | null {
  const upto = text.slice(0, Math.max(0, caret));
  const match = /(?:^|\s)(@[^\s]*)$/.exec(upto);
  if (!match) return null;
  return match[1];
}

export function insertCompletion(
  text: string,
  caret: number,
  completion: string,
): { text: string; caret: number } {
  const upto = text.slice(0, Math.max(0, caret));
  const match = /(?:^|\s)(@[^\s]*)$/.exec(upto);
  if (!match || match.index == null) {
    const next = `${text.slice(0, caret)}${completion}${text.slice(caret)}`;
    return { text: next, caret: caret + completion.length };
  }
  const start = match.index + match[0].length - match[1].length;
  const next = `${text.slice(0, start)}${completion} ${text.slice(caret)}`;
  return { text: next, caret: start + completion.length + 1 };
}

export function manifestOf(
  upload: { attachment_id?: string; kind?: string; name?: string; size?: number; mime?: string },
  fallbackName: string,
  fallbackMime: string,
  fallbackSize: number,
): RoomManifestItem | null {
  const id = typeof upload.attachment_id === "string" ? upload.attachment_id : "";
  if (!id.startsWith("att_")) return null;
  const kind =
    upload.kind === "image" || upload.kind === "pdf" || upload.kind === "file"
      ? upload.kind
      : roomKind(fallbackName, fallbackMime);
  return {
    attachment_id: id,
    kind,
    name: typeof upload.name === "string" && upload.name ? upload.name : fallbackName,
    size: typeof upload.size === "number" ? upload.size : fallbackSize,
    mime: typeof upload.mime === "string" && upload.mime ? upload.mime : fallbackMime,
  };
}

export function readyToSend(text: string, drafts: ComposerDraft[]): boolean {
  if (drafts.some((draft) => draft.error || draft.progress < 100)) return false;
  return Boolean(text.trim()) || drafts.length > 0;
}

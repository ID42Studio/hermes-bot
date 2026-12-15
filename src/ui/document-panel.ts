import type { LoadedFile } from "../files/load";
import type { ViewerKind } from "../files/viewer-select";

/** One opened file, kept above the conversation until it is dismissed. */
export interface OpenDocument {
  key: string;
  title: string;
  name: string;
  size: number;
  kind: ViewerKind;
  /** Original text for HTML, Markdown, and code. Empty for binary files. */
  source: string;
  /** Sandboxed HTML document. Empty unless kind is html. */
  srcdoc: string;
  loaded: LoadedFile;
  status: "loading" | "ready" | "error";
}

export interface PanelState {
  scope: string;
  doc: OpenDocument | null;
}

export type PanelEvent =
  { type: "open"; doc: OpenDocument } | { type: "close" } | { type: "scope"; scope: string };

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.25;

/** Identity of the open conversation. A change closes the document panel. */
export function conversationScope(input: {
  surface: string;
  profile: string;
  roomId: string | null;
  sessionId: string | null;
}): string {
  return [input.surface, input.profile, input.roomId ?? "", input.sessionId ?? ""].join("\0");
}

export function reduceDocumentPanel(state: PanelState, event: PanelEvent): PanelState {
  if (event.type === "open") return { ...state, doc: event.doc };
  if (event.type === "close") return { scope: state.scope, doc: null };
  if (event.scope === state.scope) return state;
  return { scope: event.scope, doc: null };
}

export function stepZoom(current: number, direction: -1 | 1): number {
  const stepped = Math.round((current + direction * ZOOM_STEP) * 4) / 4;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped));
}

/** File type shown next to the size, such as HTML or PDF. */
export function fileTypeLabel(name: string, fallback = "html"): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1) : "";
  return (ext || fallback).toUpperCase();
}

/** Plain one-line reading of an assistant message, without markup or directives. */
export function assistantExcerpt(text: string, limit = 220): string {
  const plain = text
    .replace(/::[a-z][a-z0-9_-]*\{[^}]*\}/gi, " ")
    .replace(/MEDIA:\s*\S+/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[#>*_~`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= limit) return plain;
  return `${plain.slice(0, limit - 1).trimEnd()}…`;
}

export function latestAssistantExcerpt(
  items: { kind: string; role?: string; text: string; notice?: boolean }[],
  limit = 220,
): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind !== "message" || item.role !== "assistant" || item.notice) continue;
    const excerpt = assistantExcerpt(item.text, limit);
    if (excerpt) return excerpt;
  }
  return "";
}

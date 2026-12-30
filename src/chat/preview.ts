/** Sidebar snippets. Plain text, one or two lines, never raw markdown. */

export interface PreviewEntry {
  text: string;
  sessionId: string;
  unread: boolean;
}

export interface RoomPreview {
  speaker: string;
  text: string;
}

export function plainPreview(source: string): string {
  let text = source.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[[^\]]*]\([^)]*\)/g, " ");
  text = text.replace(/\[([^\]]*)]\([^)]*\)/g, "$1");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*([-*+]|\d+\.)\s+/gm, "");
  text = text.replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, " ");
  text = text.replace(/\|/g, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > 180) text = `${text.slice(0, 177).trimEnd()}…`;
  return text;
}

export function previewText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const plain = plainPreview(value);
    if (plain) return plain;
  }
  return "";
}

export function lastAssistantPreview(rows: { role?: string; text?: string | null }[]): string {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if ((row?.role ?? "").toLowerCase() !== "assistant") continue;
    const text = typeof row?.text === "string" ? plainPreview(row.text) : "";
    if (text) return text;
  }
  return "";
}

export function roomPreview(
  events: {
    kind: string;
    actor?: { display_name?: string | null; profile?: string | null };
    payload?: Record<string, unknown> | null;
  }[],
): RoomPreview | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || (event.kind !== "message.user" && event.kind !== "message.member")) continue;
    const raw = event.payload?.text;
    const text = typeof raw === "string" ? plainPreview(raw) : "";
    if (!text) continue;
    if (event.kind === "message.user") return { speaker: "", text };
    return { speaker: event.actor?.display_name || event.actor?.profile || "", text };
  }
  return null;
}

/** The sessions that are some bot's own chat. */
export function botSessionIds(entries: Record<string, PreviewEntry>): string[] {
  return Object.values(entries).map((entry) => entry.sessionId);
}

export function noteReply(
  entries: Record<string, PreviewEntry>,
  sessionId: string,
  text: string,
  viewingName: string | null,
): Record<string, PreviewEntry> {
  const plain = plainPreview(text);
  if (!plain || !sessionId) return entries;
  const match = Object.entries(entries).find(([, entry]) => entry.sessionId === sessionId);
  if (!match) return entries;
  const [name, entry] = match;
  const unread = viewingName !== name;
  if (entry.text === plain && entry.unread === unread) return entries;
  return { ...entries, [name]: { ...entry, text: plain, unread } };
}

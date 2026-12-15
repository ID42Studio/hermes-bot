/**
 * Hermes re-injects some machine turns as role=user so the model sees them.
 * Those rows carry display_kind internal_notification (or auto_continue) and a
 * footer that starts with "[INTERNAL NOTIFICATION". Cron and live delivery
 * sometimes store the human sentence inside a JSON object next to delivery_id,
 * with literal \n and \uXXXX escapes. None of that belongs in a chat bubble.
 */

const NOTICE_KINDS = new Set(["internal_notification", "auto_continue"]);
const FOOTER_MARK = "[INTERNAL NOTIFICATION";
const TEXT_KEYS = ["text", "content", "message", "body", "output", "result"] as const;

export interface PresentedText {
  text: string;
  notice: boolean;
}

/** Chat text, a collapsed notice, or null when the row should stay hidden. */
export function presentStoredText(raw: string, displayKind?: string | null): PresentedText | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!isMachineTurn(trimmed, displayKind)) return { text: trimmed, notice: false };

  const body = stripFooter(trimmed).trim();
  const decoded = decodeHuman(body);
  if (decoded) return { text: decoded, notice: true };
  if (!body || looksLikePayload(body)) return null;
  return { text: body, notice: true };
}

function isMachineTurn(text: string, displayKind?: string | null): boolean {
  if (displayKind && NOTICE_KINDS.has(displayKind)) return true;
  if (text.includes(FOOTER_MARK)) return true;
  const start = text.trimStart();
  if (start.startsWith("[System:") || start.startsWith("[System note:")) return true;
  if (start.startsWith("[Cronjob ") && text.includes("not the user")) return true;
  return looksLikePayload(text);
}

function looksLikePayload(text: string): boolean {
  const start = text.trimStart();
  if (!start.startsWith("{") && !start.startsWith("[") && !start.startsWith('"')) return false;
  return /"delivery_id"\s*:/.test(text);
}

function stripFooter(text: string): string {
  const at = text.indexOf(FOOTER_MARK);
  if (at < 0) return text;
  return text.slice(0, at).replace(/\s+$/, "");
}

function decodeHuman(body: string): string | null {
  const parsed = parseJsonValue(body);
  if (parsed == null) return null;
  const text = humanFrom(parsed, 0);
  return text?.trim() || null;
}

function parseJsonValue(body: string): unknown | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  const first = trimmed[0];
  if (first !== "{" && first !== "[" && first !== '"') return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function humanFrom(value: unknown, depth: number): string | null {
  if (depth > 4 || value == null) return null;
  if (typeof value === "string") {
    const nested = parseJsonValue(value);
    if (nested != null && typeof nested !== "string") {
      const inner = humanFrom(nested, depth + 1);
      if (inner) return inner;
    }
    const plain = stripFooter(value).trim();
    return plain || null;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((part) => humanFrom(part, depth + 1))
      .filter((part): part is string => Boolean(part));
    return parts.length ? parts.join("\n\n") : null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of TEXT_KEYS) {
      if (!(key in record)) continue;
      const inner = humanFrom(record[key], depth + 1);
      if (inner) return inner;
    }
  }
  return null;
}

import { plainPreview } from "./preview";

/** A reply the composer is holding. Rooms mention the bot; Bot Chat does not. */
export interface QuoteDraft {
  author: string;
  excerpt: string;
  targetId: string;
  mention?: string;
}

export interface QuotedMessage {
  author: string;
  excerpt: string;
  body: string;
}

const QUOTED = /^> ([^:\n]{1,80}): ([^\n]*)\n\n([\s\S]*)$/;

/** Reply belongs on someone else's message, never on the user's own bubble. */
export function canReply(item: { role?: string; text: string; streaming?: boolean }): boolean {
  return item.role === "assistant" && item.streaming !== true && item.text.trim().length > 0;
}

/**
 * A long-press or a short left swipe quotes the message under the pointer.
 * A drag that is mostly vertical is a scroll and is ignored.
 */
export function replyGesture(
  start: { x: number; y: number },
  end: { x: number; y: number },
  elapsedMs: number,
): "reply" | "ignore" {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (elapsedMs >= 450 && Math.hypot(dx, dy) < 12) return "reply";
  if (dx <= -48 && Math.abs(dy) < 28 && elapsedMs < 700) return "reply";
  return "ignore";
}

export function quoteExcerpt(text: string, limit = 300): string {
  const plain = plainPreview(text);
  if (plain.length <= limit) return plain;
  return `${plain.slice(0, limit - 1).trimEnd()}…`;
}

export function composeOutgoing(body: string, quote: QuoteDraft | null): string {
  const trimmed = body.trim();
  if (!quote) return trimmed;
  const author = quote.author.replace(/[\n:]/g, " ").trim().slice(0, 80) || "…";
  const excerpt = quoteExcerpt(quote.excerpt);
  let reply = trimmed;
  const mention = quote.mention?.trim();
  if (
    mention &&
    !new RegExp(`(?:^|\\s)@${mention.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`).test(reply)
  ) {
    reply = `@${mention} ${reply}`.trim();
  }
  return `> ${author}: ${excerpt}\n\n${reply}`;
}

export function splitQuoted(text: string): QuotedMessage | null {
  const match = text.match(QUOTED);
  if (!match) return null;
  return { author: match[1] ?? "", excerpt: match[2] ?? "", body: match[3] ?? "" };
}

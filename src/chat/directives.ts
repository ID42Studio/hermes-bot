/** Inline transcript directives (`::preview{file="page.html"}` and plugin `::name{...}`). */

export interface Directive {
  name: string;
  attrs: Record<string, string>;
}

export type TranscriptBlock =
  { kind: "text"; text: string } | { kind: "directive"; directive: Directive };

const NAME = /^[a-z][a-z0-9-]{0,63}/;
const KEY = /^[A-Za-z_][A-Za-z0-9_-]*/;
const BODY_MAX = 2048;

/** HTML files render live. Anything else stays an attachment card. */
export function isHtmlFile(path: string): boolean {
  const clean = path.trim().split(/[?#]/)[0] ?? "";
  return /\.(?:html?|xhtml)$/i.test(clean);
}

function atBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  return /[\s([{]/.test(text[index - 1] ?? "");
}

type Read =
  | { kind: "directive"; directive: Directive; end: number }
  | { kind: "pending"; end: number }
  | { kind: "skip" };

function readDirective(text: string, start: number): Read {
  let index = start + 2;
  const nameMatch = NAME.exec(text.slice(index));
  if (!nameMatch) return { kind: "skip" };
  const name = nameMatch[0];
  index += name.length;
  if (text[index] !== "{") {
    if (index >= text.length) return { kind: "pending", end: text.length };
    return { kind: "skip" };
  }
  index += 1;
  const bodyStart = index;
  const attrs: Record<string, string> = {};
  while (index < text.length && index - bodyStart <= BODY_MAX) {
    const char = text[index] ?? "";
    if (char === "}") {
      return { kind: "directive", directive: { name, attrs }, end: index + 1 };
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    const keyMatch = KEY.exec(text.slice(index));
    if (!keyMatch || text[index + keyMatch[0].length] !== "=") {
      return closeOrPending(text, index, name, attrs);
    }
    const key = keyMatch[0].toLowerCase();
    index += key.length + 1;
    const quote = text[index];
    if (quote === '"' || quote === "'") {
      const end = text.indexOf(quote, index + 1);
      if (end < 0) return { kind: "pending", end: text.length };
      attrs[key] = text.slice(index + 1, end);
      index = end + 1;
      continue;
    }
    const valueStart = index;
    while (index < text.length && text[index] !== "}" && !/\s/.test(text[index] ?? "")) index += 1;
    if (index >= text.length) return { kind: "pending", end: text.length };
    attrs[key] = text.slice(valueStart, index);
  }
  if (index - bodyStart > BODY_MAX) return { kind: "skip" };
  return { kind: "pending", end: text.length };
}

function closeOrPending(
  text: string,
  from: number,
  name: string,
  attrs: Record<string, string>,
): Read {
  let quote: string | null = null;
  for (let index = from; index < text.length && index - from <= BODY_MAX; index += 1) {
    const char = text[index] ?? "";
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "}") {
      return { kind: "directive", directive: { name, attrs }, end: index + 1 };
    }
  }
  if (from + BODY_MAX < text.length) return { kind: "skip" };
  return { kind: "pending", end: text.length };
}

/**
 * Pull complete directives out of assistant text.
 * An unclosed `::name{` at the end is dropped so a live stream never flashes the raw line.
 * Fenced code is left untouched. `std::vector` is not a directive.
 */
export function splitDirectives(text: string): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  let cursor = 0;
  let index = 0;
  let inFence = false;
  while (index < text.length) {
    const lineStart = index === 0 || text[index - 1] === "\n";
    if (!inFence && lineStart && text.startsWith("```", index)) {
      inFence = true;
      const lineEnd = text.indexOf("\n", index);
      index = lineEnd === -1 ? text.length : lineEnd + 1;
      continue;
    }
    if (inFence) {
      if (lineStart && text.startsWith("```", index)) {
        inFence = false;
        const lineEnd = text.indexOf("\n", index);
        index = lineEnd === -1 ? text.length : lineEnd + 1;
      } else {
        index += 1;
      }
      continue;
    }
    if (text.startsWith("::", index) && atBoundary(text, index)) {
      const parsed = readDirective(text, index);
      if (parsed.kind === "directive") {
        if (index > cursor) blocks.push({ kind: "text", text: text.slice(cursor, index) });
        blocks.push({ kind: "directive", directive: parsed.directive });
        index = parsed.end;
        cursor = index;
        continue;
      }
      if (parsed.kind === "pending") {
        if (index > cursor) blocks.push({ kind: "text", text: text.slice(cursor, index) });
        return blocks;
      }
    }
    index += 1;
  }
  if (cursor < text.length) blocks.push({ kind: "text", text: text.slice(cursor) });
  return blocks;
}

export function directiveProse(blocks: TranscriptBlock[]): string {
  return blocks
    .filter((block): block is { kind: "text"; text: string } => block.kind === "text")
    .map((block) => block.text)
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Turn source into HTML spans. The input is escaped before any markup is added. */

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function highlightSource(text: string, kind: "html" | "markdown" | "plain"): string {
  if (kind === "html") return highlightHtml(text);
  if (kind === "markdown") return highlightMarkdown(text);
  return escapeHtml(text);
}

function highlightHtml(text: string): string {
  const re = /<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>/g;
  let out = "";
  let last = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    out += escapeHtml(text.slice(last, index));
    const token = match[0];
    out += token.startsWith("<!--")
      ? `<span class="tok-com">${escapeHtml(token)}</span>`
      : colorTag(token);
    last = index + token.length;
  }
  return out + escapeHtml(text.slice(last));
}

function colorTag(token: string): string {
  const match = token.match(/^(<\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?>)$/);
  if (!match) return escapeHtml(token);
  return `${escapeHtml(match[1])}<span class="tok-tag">${escapeHtml(match[2])}</span>${colorAttrs(match[3])}${escapeHtml(match[4])}`;
}

function colorAttrs(raw: string): string {
  const re = /([A-Za-z_:][\w:.-]*)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'=<>`]+)/g;
  let out = "";
  let last = 0;
  for (const match of raw.matchAll(re)) {
    const index = match.index ?? 0;
    out += escapeHtml(raw.slice(last, index));
    out += `<span class="tok-attr">${escapeHtml(match[1])}</span>${escapeHtml(match[2])}<span class="tok-str">${escapeHtml(match[3])}</span>`;
    last = index + match[0].length;
  }
  return out + escapeHtml(raw.slice(last));
}

function highlightMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const escaped = escapeHtml(line);
      if (/^#{1,6}\s/.test(line)) return `<span class="tok-tag">${escaped}</span>`;
      return escaped
        .replace(/(`[^`]*`)/g, '<span class="tok-str">$1</span>')
        .replace(/(\[[^\]]+\]\([^)]+\))/g, '<span class="tok-attr">$1</span>');
    })
    .join("\n");
}

export type HighlightKind = "html" | "markdown" | "code" | "plain";

const CODE_EXT = new Set([
  "json",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "py",
  "css",
  "sql",
  "rs",
  "go",
  "sh",
  "yml",
  "yaml",
  "toml",
]);

const HASH_COMMENT = new Set(["py", "sh", "yml", "yaml", "toml", "rb"]);

function extensionOf(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** How a code or text file should be colored. XML reuses the HTML highlighter. */
export function highlightKindFor(name: string): HighlightKind {
  const ext = extensionOf(name);
  if (ext === "html" || ext === "htm" || ext === "xml") return "html";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (CODE_EXT.has(ext)) return "code";
  return "plain";
}

const KEYWORD =
  /^(?:const|let|var|function|return|if|else|elif|for|while|class|import|from|export|async|await|def|try|except|finally|with|as|None|True|False|true|false|null|SELECT|FROM|WHERE|AND|OR|INSERT|UPDATE|DELETE|CREATE|TABLE|JOIN|ON|NOT|IN|public|private|new|this|yield|break|continue|switch|case|default|interface|type|extends|implements)$/;

/**
 * One escaped HTML string per source line, safe to drop into a line-number row.
 * Block comments stay open across lines. Hash comments are only for languages that use them.
 */
export function highlightLines(text: string, kind: HighlightKind, name = ""): string[] {
  if (kind === "code") return highlightCodeLines(text, HASH_COMMENT.has(extensionOf(name)));
  const colored =
    kind === "html" || kind === "markdown" ? highlightSource(text, kind) : escapeHtml(text);
  return colored.split("\n");
}

function highlightCodeLines(text: string, hashComments: boolean): string[] {
  let block = false;
  return text.split("\n").map((line) => {
    const colored = colorCodeLine(line, hashComments, block);
    block = colored.block;
    return colored.html;
  });
}

function colorCodeLine(
  line: string,
  hashComments: boolean,
  block: boolean,
): { html: string; block: boolean } {
  let html = "";
  let index = 0;
  let inBlock = block;
  while (index < line.length) {
    if (inBlock) {
      const end = line.indexOf("*/", index);
      if (end < 0) {
        html += `<span class="tok-com">${escapeHtml(line.slice(index))}</span>`;
        return { html, block: true };
      }
      html += `<span class="tok-com">${escapeHtml(line.slice(index, end + 2))}</span>`;
      index = end + 2;
      inBlock = false;
      continue;
    }
    if (line.startsWith("/*", index)) {
      const end = line.indexOf("*/", index + 2);
      if (end < 0) {
        html += `<span class="tok-com">${escapeHtml(line.slice(index))}</span>`;
        return { html, block: true };
      }
      html += `<span class="tok-com">${escapeHtml(line.slice(index, end + 2))}</span>`;
      index = end + 2;
      continue;
    }
    if (line.startsWith("//", index) || (hashComments && line[index] === "#")) {
      html += `<span class="tok-com">${escapeHtml(line.slice(index))}</span>`;
      return { html, block: false };
    }
    const quote = line[index];
    if (quote === '"' || quote === "'" || quote === "`") {
      let end = index + 1;
      while (end < line.length) {
        if (line[end] === "\\") {
          end += 2;
          continue;
        }
        if (line[end] === quote) {
          end += 1;
          break;
        }
        end += 1;
      }
      html += `<span class="tok-str">${escapeHtml(line.slice(index, end))}</span>`;
      index = end;
      continue;
    }
    if (/[0-9]/.test(line[index]) && (index === 0 || /[^A-Za-z0-9_]/.test(line[index - 1]))) {
      const match = /^[0-9]+(?:\.[0-9]+)?/.exec(line.slice(index));
      if (match) {
        html += `<span class="tok-attr">${escapeHtml(match[0])}</span>`;
        index += match[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(line[index])) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(index));
      const word = match?.[0] ?? line[index];
      html += KEYWORD.test(word)
        ? `<span class="tok-tag">${escapeHtml(word)}</span>`
        : escapeHtml(word);
      index += word.length;
      continue;
    }
    html += escapeHtml(line[index]);
    index += 1;
  }
  return { html, block: false };
}

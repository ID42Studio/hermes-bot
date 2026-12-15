/**
 * Build a sandboxed HTML preview.
 *
 * The iframe must use HTML_SANDBOX and must not add allow-same-origin,
 * allow-top-navigation, or allow-popups-to-escape-sandbox. Without
 * allow-same-origin the document is an opaque origin: it cannot read the
 * app, Tauri IPC, or cookies. Hash links scroll inside the frame. Only
 * http, https and mailto are posted to the parent, which checks the scheme
 * again before opening the system browser.
 */

export const HTML_SANDBOX = "allow-scripts allow-forms allow-popups";

export const HTML_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

export const MAX_ASSETS = 12;
export const MAX_ASSET_BYTES = 1_500_000;

export type PreviewDevice = "desktop" | "tablet" | "mobile";

/** The stage always fills the modal. Tablet and phone only narrow the width. */
export function htmlPreviewFrame(device: PreviewDevice): { width: string; height: "100%" } {
  if (device === "tablet") return { width: "768px", height: "100%" };
  if (device === "mobile") return { width: "390px", height: "100%" };
  return { width: "100%", height: "100%" };
}

export type PreviewClick =
  | { kind: "scroll"; id: string }
  | { kind: "open"; href: string }
  | { kind: "local" }
  | { kind: "blocked" };

/** Decide what a preview click may do. Hash targets never become a navigation. */
export function classifyPreviewHref(raw: string): PreviewClick {
  const href = raw.trim();
  if (!href || href === "#") return { kind: "scroll", id: "" };
  const hashAt = href.indexOf("#");
  const before = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.test(before);
  if (hashAt === 0 || (hashAt > 0 && !scheme && !before.startsWith("//"))) {
    return { kind: "scroll", id: decodeHash(href.slice(hashAt + 1)) };
  }
  if (/^mailto:/i.test(href)) return { kind: "open", href };
  if (/^https?:\/\//i.test(href)) return { kind: "open", href };
  if (scheme || before.startsWith("//")) return { kind: "blocked" };
  return { kind: "local" };
}

/** Parent-side check. javascript:, data:, file: and protocol-relative URLs stay closed. */
export function previewExternalUrl(raw: string): string | null {
  const action = classifyPreviewHref(raw);
  if (action.kind !== "open") return null;
  if (/^mailto:/i.test(action.href)) {
    // NUL through space are rejected so a mailto link cannot hide extra fields.
    // eslint-disable-next-line no-control-regex
    if (action.href.length > 2000 || /[\u0000-\u0020]/.test(action.href)) return null;
    return action.href;
  }
  try {
    const url = new URL(action.href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export interface HtmlAsset {
  mime: string;
  bytes: Uint8Array;
}

const BRIDGE = `<script>
(function () {
  var SOURCE = "hermes-html-preview";
  var lastHash = "";
  function post(message) {
    try { parent.postMessage(Object.assign({ source: SOURCE }, message), "*"); } catch (e) {}
  }
  function classify(raw) {
    var href = String(raw || "").trim();
    if (!href || href === "#") return { kind: "scroll", id: "" };
    var hashAt = href.indexOf("#");
    var before = hashAt >= 0 ? href.slice(0, hashAt) : href;
    var scheme = /^[a-z][a-z0-9+.-]*:/i.test(before);
    if (hashAt === 0 || (hashAt > 0 && !scheme && before.indexOf("//") !== 0)) {
      var id = href.slice(hashAt + 1);
      try { id = decodeURIComponent(id); } catch (e) {}
      return { kind: "scroll", id: id };
    }
    if (/^mailto:/i.test(href)) return { kind: "open", href: href };
    if (/^https?:\\/\\//i.test(href)) return { kind: "open", href: href };
    if (scheme || before.indexOf("//") === 0) return { kind: "blocked" };
    return { kind: "local" };
  }
  function findTarget(id) {
    if (!id) return document.body || document.documentElement;
    var byId = document.getElementById(id);
    if (byId) return byId;
    var named = document.getElementsByName(id);
    return named && named.length ? named[0] : null;
  }
  function scrollToId(id) {
    lastHash = id || "";
    var el = findTarget(id);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
  }
  function showNote(text) {
    var note = document.getElementById("hermes-preview-note");
    if (!note) {
      note = document.createElement("div");
      note.id = "hermes-preview-note";
      note.setAttribute("role", "status");
      note.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;background:#1c1e26;color:#fff;font:13px/1.4 sans-serif;padding:10px 12px;border-radius:10px;";
      (document.body || document.documentElement).appendChild(note);
    }
    note.textContent = text;
    clearTimeout(note._timer);
    note._timer = setTimeout(function () { if (note.parentNode) note.parentNode.removeChild(note); }, 2800);
  }
  document.addEventListener("click", function (event) {
    var node = event.target;
    var link = null;
    while (node && node !== document) {
      if (node.tagName === "A" && node.hasAttribute("href")) { link = node; break; }
      node = node.parentElement;
    }
    if (!link) return;
    var action = classify(link.getAttribute("href") || "");
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    if (action.kind === "scroll") {
      post({ kind: "scroll", hash: action.id });
      scrollToId(action.id);
    } else if (action.kind === "open") {
      post({ kind: "open", href: action.href });
    } else if (action.kind === "local") {
      showNote("__HERMES_LOCAL_FILE__");
    }
  }, true);
  document.addEventListener("submit", function (event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    showNote("__HERMES_FORM__");
  }, true);
  window.open = function (url) {
    var action = classify(String(url || ""));
    if (action.kind === "open") post({ kind: "open", href: action.href });
    return null;
  };
  var boot = String(window.name || "");
  if (boot.indexOf("hermes-scroll:") === 0) {
    var bootId = boot.slice("hermes-scroll:".length);
    window.name = "";
    var go = function () { scrollToId(bootId); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
  // Bot-made pages often style buttons with CSS variables from a design system
  // that is not here, which leaves white text on no background. Give those a fill.
  function rgba(value) {
    var m = String(value || "").match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    var p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum(c) {
    function ch(v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function backdrop(el) {
    for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
      var style = getComputedStyle(node);
      if (style.backgroundImage && style.backgroundImage !== "none") return null;
      var bg = rgba(style.backgroundColor);
      if (bg && bg.a > 0.5) return bg;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }
  function repairButtons() {
    var picks = document.querySelectorAll(
      'button, [role="button"], input[type="submit"], input[type="button"], a[class*="btn"], a[class*="button"]'
    );
    for (var i = 0; i < picks.length && i < 200; i++) {
      var el = picks[i];
      var fg = rgba(getComputedStyle(el).color);
      var bg = backdrop(el);
      if (!fg || !bg) continue;
      var a = lum(fg), b = lum(bg);
      var ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio >= 1.6) continue;
      el.style.setProperty("background-color", a > 0.5 ? "#2a3cc7" : "#eef0f5", "important");
      el.style.setProperty("border-color", "transparent", "important");
      el.dataset.hermesRepaired = "true";
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", repairButtons);
  else repairButtons();
  window.addEventListener("load", repairButtons);
})();
</script>`;

export function directoryOf(filePath: string): string {
  const clean = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const slash = clean.lastIndexOf("/");
  return slash >= 0 ? clean.slice(0, slash) : "";
}

/** Resolve a relative URL against the HTML file's directory. `..` that leaves that directory is unresolved. */
export function resolveSibling(filePath: string, ref: string): string | null {
  const value = stripQuery(ref.trim());
  if (!value || !isRelativePath(value)) return null;
  const base = directoryOf(filePath);
  const stack = base ? base.split("/") : [];
  const root = stack.length;
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length <= root) return null;
      stack.pop();
      continue;
    }
    if (part.includes("\0") || part.includes("\\")) return null;
    stack.push(part);
  }
  if (stack.length <= root) return null;
  const resolved = stack.join("/");
  const prefix = base ? `${base}/` : "";
  if (!prefix || !resolved.startsWith(prefix)) return null;
  return resolved;
}

export function collectRelativeRefs(
  text: string,
  filePath: string,
  mode: "html" | "css" = "html",
): { fetch: string[]; missing: string[] } {
  const fetch: string[] = [];
  const missing: string[] = [];
  const consider = (ref: string | null | undefined) => {
    if (!ref) return;
    const value = ref.trim();
    if (!value || !isLocalRef(value)) return;
    const resolved = resolveSibling(filePath, value);
    if (!resolved) missing.push(value);
    else fetch.push(resolved);
  };
  if (mode === "css") {
    for (const match of text.matchAll(/url\(\s*(['"]?)([^"')]+)\1\s*\)/gi)) consider(match[2]);
    for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(['"])([^"']+)\1/gi))
      consider(match[2]);
  } else {
    for (const match of text.matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi))
      consider(stylesheetHref(match[0]));
    for (const match of text.matchAll(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi))
      consider(attr(match[0], "src"));
    for (const match of text.matchAll(
      /<(?:img|source|video|audio)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi,
    ))
      consider(attr(match[0], "src"));
  }
  const uniqueFetch = unique(fetch);
  return {
    fetch: uniqueFetch.slice(0, MAX_ASSETS),
    missing: unique([...missing, ...uniqueFetch.slice(MAX_ASSETS)]),
  };
}

export interface PreviewNotices {
  localFile: string;
  form: string;
}

/** English copy used when a caller does not pass the active locale. */
export const PREVIEW_NOTICES_EN: PreviewNotices = {
  localFile: "This file does not open in this preview.",
  form: "This form is not submitted in this preview.",
};

export function buildSrcdoc(
  html: string,
  filePath: string,
  assets: ReadonlyMap<string, HtmlAsset>,
  notices: PreviewNotices = PREVIEW_NOTICES_EN,
): { srcdoc: string; missing: string[] } {
  const missing: string[] = [];
  const rewritten = rewriteHtml(stripDangerous(html), filePath, assets, missing);
  return { srcdoc: inject(rewritten, notices), missing: unique(missing) };
}

export async function loadHtmlPreview(
  html: string,
  filePath: string,
  fetchAsset: (path: string) => Promise<HtmlAsset | null>,
  notices: PreviewNotices = PREVIEW_NOTICES_EN,
): Promise<{ srcdoc: string; missing: string[] }> {
  const assets = new Map<string, HtmlAsset>();
  const seen = new Set<string>();
  const queue = [...collectRelativeRefs(html, filePath).fetch];
  while (queue.length > 0 && assets.size < MAX_ASSETS) {
    const path = queue.shift();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const asset = await fetchAsset(path);
    if (!asset || asset.bytes.byteLength > MAX_ASSET_BYTES) continue;
    assets.set(path, asset);
    if (!isCss(path, asset.mime)) continue;
    const nested = collectRelativeRefs(decode(asset.bytes), path, "css");
    for (const next of nested.fetch) {
      if (!seen.has(next) && assets.size + queue.length < MAX_ASSETS) queue.push(next);
    }
  }
  return buildSrcdoc(html, filePath, assets, notices);
}

function rewriteHtml(
  html: string,
  filePath: string,
  assets: ReadonlyMap<string, HtmlAsset>,
  missing: string[],
): string {
  let next = html.replace(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
    const href = stylesheetHref(tag);
    if (!href) return tag;
    const asset = take(href, filePath, assets, missing);
    if (!asset) return tag;
    const cssPath = resolveSibling(filePath, href) || filePath;
    const css = rewriteCss(decode(asset.bytes), cssPath, assets, missing).replace(
      /<\/style/gi,
      "<\\/style",
    );
    return `<style>${css}</style>`;
  });
  next = next.replace(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\b[^>]*>/gi, (tag) => {
    const src = attr(tag, "src");
    if (!src) return tag;
    const asset = take(src, filePath, assets, missing);
    if (!asset) return tag;
    const js = decode(asset.bytes).replace(/<\/script/gi, "<\\/script");
    return `<script>${js}</script>`;
  });
  next = next.replace(/<(?:img|source|video|audio)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
    const src = attr(tag, "src");
    if (!src) return tag;
    const asset = take(src, filePath, assets, missing);
    if (!asset) return tag;
    const resolved = resolveSibling(filePath, src) || filePath;
    const url = bytesToDataUrl(mimeFor(resolved, asset.mime), asset.bytes);
    const withoutSet = tag.replace(/\ssrcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "");
    return withoutSet.replace(/(\ssrc\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${url}"`);
  });
  return next;
}

function rewriteCss(
  css: string,
  cssPath: string,
  assets: ReadonlyMap<string, HtmlAsset>,
  missing: string[],
  depth = 0,
): string {
  const withUrls = css.replace(/url\(\s*(['"]?)([^"')]+)\1\s*\)/gi, (full, _quote, ref: string) => {
    const asset = take(ref.trim(), cssPath, assets, missing);
    if (!asset) return full;
    const resolved = resolveSibling(cssPath, ref.trim()) || cssPath;
    return `url("${bytesToDataUrl(mimeFor(resolved, asset.mime), asset.bytes)}")`;
  });
  if (depth > 3) return withUrls;
  return withUrls.replace(
    /@import\s+(?:url\(\s*)?(['"])([^"']+)\1[^;]*;/gi,
    (full, _quote, ref: string) => {
      const asset = take(ref.trim(), cssPath, assets, missing);
      if (!asset) return full;
      const resolved = resolveSibling(cssPath, ref.trim()) || cssPath;
      return rewriteCss(decode(asset.bytes), resolved, assets, missing, depth + 1);
    },
  );
}

function take(
  ref: string,
  filePath: string,
  assets: ReadonlyMap<string, HtmlAsset>,
  missing: string[],
): HtmlAsset | null {
  if (!isLocalRef(ref)) return null;
  const resolved = resolveSibling(filePath, ref);
  if (!resolved) {
    missing.push(ref.trim());
    return null;
  }
  const asset = assets.get(resolved);
  if (!asset || asset.bytes.byteLength > MAX_ASSET_BYTES) {
    missing.push(ref.trim());
    return null;
  }
  return asset;
}

function noticeScript(notices: PreviewNotices): string {
  const localFile = JSON.stringify(notices.localFile).slice(1, -1);
  const form = JSON.stringify(notices.form).slice(1, -1);
  return BRIDGE.replace("__HERMES_LOCAL_FILE__", localFile).replace("__HERMES_FORM__", form);
}

function inject(html: string, notices: PreviewNotices): string {
  const block = `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP}">${noticeScript(notices)}`;
  if (/<head\b/i.test(html)) return html.replace(/<head\b[^>]*>/i, (tag) => `${tag}${block}`);
  if (/<html\b/i.test(html))
    return html.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${block}</head>`);
  return `<!doctype html><html><head>${block}</head><body>${html}</body></html>`;
}

function stripDangerous(html: string): string {
  return html.replace(/<(?:meta|base)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
    if (/^<base\b/i.test(tag)) return "";
    if (/http-equiv\s*=\s*(['"])?\s*(?:content-security-policy|refresh)\1/i.test(tag)) return "";
    return tag;
  });
}

function stylesheetHref(tag: string): string | null {
  const href = attr(tag, "href");
  if (!href) return null;
  const rel = (attr(tag, "rel") || "").toLowerCase();
  if (rel.split(/\s+/).includes("stylesheet") || /\.css(?:[?#]|$)/i.test(href)) return href;
  return null;
}

function attr(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i"),
  );
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? "";
}

function isLocalRef(ref: string): boolean {
  const value = ref.trim();
  if (!value || value.startsWith("#") || value.startsWith("//")) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return false;
  return true;
}

function isRelativePath(ref: string): boolean {
  return isLocalRef(ref) && !ref.startsWith("/");
}

function stripQuery(ref: string): string {
  return ref.split("#")[0]?.split("?")[0] ?? "";
}

function decodeHash(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isCss(path: string, mime: string): boolean {
  return path.toLowerCase().endsWith(".css") || mime.toLowerCase().includes("css");
}

function mimeFor(path: string, mime: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg") || mime.includes("svg")) return "image/svg+xml";
  if (mime.startsWith("image/")) return mime.split(";")[0] || mime;
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function bytesToDataUrl(mime: string, bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

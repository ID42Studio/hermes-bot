/** Files a bot message can offer, limited to what the gateway is willing to serve. */

export interface ChatFile {
  path: string;
  name: string;
  source: "media" | "path" | "attachment";
  /** Local thumbnail kept on the just-sent bubble. Never a gateway URL. */
  previewUrl?: string;
}

export type FileKind = "pdf" | "image" | "text" | "other";

const TEXT_EXT = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "log",
  "ts",
  "tsx",
  "js",
  "jsx",
  "py",
  "rs",
  "go",
  "css",
  "html",
  "htm",
  "yml",
  "yaml",
  "toml",
  "sh",
  "xml",
  "sql",
]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function fileNameOf(path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return clean.split("/").pop() || clean;
}

export function fileKind(name: string): FileKind {
  const ext = extension(name);
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXT.has(ext)) return "image";
  if (TEXT_EXT.has(ext)) return "text";
  return "other";
}

export type DocumentKind = FileKind | "html" | "markdown";

/** How the viewer should present the file. HTML and Markdown stay previewable text on the card. */
export function documentKind(name: string): DocumentKind {
  const ext = extension(name);
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "md" || ext === "markdown") return "markdown";
  return fileKind(name);
}

export function canPreview(kind: FileKind): boolean {
  return kind === "pdf" || kind === "image" || kind === "text";
}

function withoutFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ");
}

function escapeReg(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A bare path is only a candidate when it sits inside a Hermes home. MEDIA tags are explicit. */
export function servablePath(path: string, source: ChatFile["source"]): boolean {
  const trimmed = path.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("\0")) return false;
  if (source === "path") return trimmed.includes("/.hermes/") || trimmed.startsWith("~/.hermes/");
  return trimmed.startsWith("/") || trimmed.startsWith("~/") || trimmed.startsWith("file:");
}

export function filesInMessage(
  text: string,
  attachments?: { path?: string; name?: string }[],
): ChatFile[] {
  const found: ChatFile[] = [];
  const seen = new Set<string>();
  const push = (path: string, source: ChatFile["source"]) => {
    const trimmed = path.trim().replace(/[.,;:!?)]+$/, "");
    if (!servablePath(trimmed, source) || seen.has(trimmed)) return;
    if (source !== "attachment" && !extension(fileNameOf(trimmed))) return;
    seen.add(trimmed);
    found.push({ path: trimmed, name: fileNameOf(trimmed), source });
  };
  for (const row of attachments ?? []) {
    if (typeof row.path === "string") push(row.path, "attachment");
  }
  const body = withoutFences(text);
  const media = /MEDIA:\s*(?:'([^'\n]+)'|"([^"\n]+)"|(\S+))/g;
  for (const match of body.matchAll(media)) {
    push(match[1] || match[2] || match[3] || "", "media");
  }
  const bare =
    /(?:^|[\s`(])(\/(?:[\w.+-]+\/)*\.hermes\/(?:[\w.+-]+\/)*[\w.+-]+\.[A-Za-z0-9]{1,12})/g;
  for (const match of body.matchAll(bare)) push(match[1] ?? "", "path");
  const ref = /@file:(?:`([^`]+)`|(\S+))/g;
  for (const match of body.matchAll(ref)) push(match[1] || match[2] || "", "attachment");
  return found;
}

/** Prefer the copy that already has a local thumbnail. */
export function mergeFiles(local: ChatFile[], parsed: ChatFile[]): ChatFile[] {
  const byPath = new Map<string, ChatFile>();
  for (const file of [...parsed, ...local]) {
    const prev = byPath.get(file.path);
    byPath.set(
      file.path,
      prev?.previewUrl
        ? { ...file, previewUrl: prev.previewUrl }
        : { ...file, previewUrl: file.previewUrl ?? prev?.previewUrl },
    );
  }
  return [...byPath.values()];
}

export function stripFileMentions(text: string): string {
  let next = text;
  for (const file of filesInMessage(text)) {
    next = next.replace(new RegExp(`MEDIA:\\s*['"]?${escapeReg(file.path)}['"]?`), "");
    if (file.source !== "media") next = next.split(file.path).join("");
  }
  return next
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

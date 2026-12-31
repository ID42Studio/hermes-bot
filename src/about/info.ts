/**
 * What the About dialog shows, and the plain-text report its Copy button
 * writes. Kept free of React and Tauri so it can be tested on its own.
 */

export const REPO_URL = "https://github.com/ID42Studio/hermes-bot";
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
export const ISSUES_URL = `${REPO_URL}/issues/new/choose`;

export type OperatingSystem = "linux" | "windows" | "macos" | "android" | "ios" | "other";

export interface PlatformInfo {
  os: OperatingSystem;
  /** The installed Tauri app, or the browser preview. */
  shell: "app" | "browser";
}

export interface GatewayStatus {
  version: string;
  releaseDate: string | null;
}

export interface AboutInfo {
  appVersion: string;
  /** Development build from `npm run dev` or `tauri dev`. */
  devBuild: boolean;
  tauriVersion: string | null;
  platform: PlatformInfo;
  /** null while loading or when the gateway does not say. */
  gateway: GatewayStatus | null;
  locale: string;
  /** How this copy was installed ("deb", "nsis"…), when the app knows. */
  installPackage?: string;
  /** The updater's last error, word for word. */
  updateError?: string;
}

/** Android before Linux: an Android user agent also says Linux. */
export function detectPlatform(userAgent: string, isApp: boolean): PlatformInfo {
  const agent = userAgent.toLowerCase();
  let os: OperatingSystem = "other";
  if (agent.includes("android")) os = "android";
  else if (/iphone|ipad|ipod/.test(agent)) os = "ios";
  else if (agent.includes("windows")) os = "windows";
  else if (agent.includes("mac os") || agent.includes("macintosh")) os = "macos";
  else if (agent.includes("linux") || agent.includes("x11")) os = "linux";
  return { os, shell: isApp ? "app" : "browser" };
}

const OS_NAME: Record<OperatingSystem, string> = {
  linux: "Linux",
  windows: "Windows",
  macos: "macOS",
  android: "Android",
  ios: "iOS",
  other: "",
};

export function osName(os: OperatingSystem): string {
  return OS_NAME[os];
}

/**
 * The gateway's `GET /api/status` reply. Only `version` and `release_date`
 * are read; anything else, or a version that is not short text, is ignored.
 */
export function parseGatewayStatus(body: unknown): GatewayStatus | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const version = typeof record.version === "string" ? record.version.trim() : "";
  if (!version || version.length > 64 || /[\s<>]/.test(version)) return null;
  const date = typeof record.release_date === "string" ? record.release_date.trim() : "";
  return { version, releaseDate: date && date.length <= 32 ? date : null };
}

/** The APK that the release publishes for this version (scripts/release-assets.mjs). */
export function apkUrl(version: string): string {
  return `${REPO_URL}/releases/download/v${version}/hermes-bot-${version}-android-arm64.apk`;
}

/** Release notes for a tagged build. A dev or unknown version opens the list. */
export function releaseNotesUrl(version: string): string {
  if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    return `${REPO_URL}/releases/tag/v${version}`;
  }
  return `${REPO_URL}/releases`;
}

/** The host, without the scheme or credentials. Empty when the URL does not parse. */
export function serverHost(serverUrl: string): string {
  try {
    return new URL(serverUrl).host;
  } catch {
    return "";
  }
}

/**
 * English on purpose: the report is pasted into public GitHub issues.
 * The server address stays out of it, so a private host is not published.
 */
export function aboutReport(info: AboutInfo): string {
  const platform = [
    osName(info.platform.os) || "Unknown OS",
    info.platform.shell === "app" ? "app" : "browser preview",
  ].join(", ");
  const lines = [
    `Hermes Bot ${info.appVersion}${info.devBuild ? " (development build)" : ""}`,
    `Platform: ${platform}`,
  ];
  if (info.tauriVersion) lines.push(`Tauri: ${info.tauriVersion}`);
  const gateway = info.gateway
    ? `${info.gateway.version}${info.gateway.releaseDate ? ` (${info.gateway.releaseDate})` : ""}`
    : "unknown";
  lines.push(`Gateway: ${gateway}`);
  lines.push(`Language: ${info.locale}`);
  if (info.installPackage) lines.push(`Package: ${info.installPackage}`);
  if (info.updateError) lines.push(`Last update error: ${info.updateError}`);
  return lines.join("\n");
}

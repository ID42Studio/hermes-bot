/**
 * Text that comes from the gateway in English, put in the app's language
 * where its meaning is known: a connector account's status code, a catalog
 * app's slug and category, and the common failures of an MCP server test.
 * Anything not recognized passes through as the gateway wrote it.
 */
import type { MessageKey } from "./i18n";

type T = (key: MessageKey) => string;

const PROBLEM: Record<string, MessageKey> = {
  expired: "connectors.problem.expired",
  revoked: "connectors.problem.revoked",
  failed: "connectors.problem.failed",
  pending: "connectors.problem.pending",
  inactive: "connectors.problem.inactive",
};

const ABOUT: Record<string, MessageKey> = {
  gmail: "connectors.about.gmail",
  google_calendar: "connectors.about.google_calendar",
  google_drive: "connectors.about.google_drive",
  google_docs: "connectors.about.google_docs",
  google_sheets: "connectors.about.google_sheets",
  outlook: "connectors.about.outlook",
  notion: "connectors.about.notion",
  slack: "connectors.about.slack",
  github: "connectors.about.github",
  linear: "connectors.about.linear",
  jira: "connectors.about.jira",
  dropbox: "connectors.about.dropbox",
};

const CATEGORY: Record<string, MessageKey> = {
  email: "connectors.category.Email",
  calendar: "connectors.category.Calendar",
  docs: "connectors.category.Docs",
  chat: "connectors.category.Chat",
  dev: "connectors.category.Dev",
  files: "connectors.category.Files",
};

/**
 * Why a connector needs a look, from its account's status code ("The Gmail
 * sign-in expired. Sign in again."). The gateway's own reason is only the
 * fallback for a status this app does not know.
 */
export function connectorProblem(t: T, status: string, app: string, raw: string): string {
  const key = PROBLEM[status];
  return key ? t(key).replace("{app}", app) : raw;
}

/** A catalog app's one-line description, by slug; the gateway's text otherwise. */
export function connectorAbout(t: T, slug: string, raw: string): string {
  const key = ABOUT[slug.toLowerCase().replace(/-/g, "_")];
  return key ? t(key) : raw;
}

/** A catalog category ("Email", "Dev"), by name; the gateway's text otherwise. */
export function connectorCategory(t: T, raw: string): string {
  const key = CATEGORY[raw.trim().toLowerCase()];
  return key ? t(key) : raw;
}

const FAILURES: [RegExp, MessageKey][] = [
  [/\b401\b|unauthori[sz]ed|sign in first|authentication required/i, "gatewayText.unauthorized"],
  [/\b403\b|forbidden/i, "gatewayText.forbidden"],
  [/\b404\b/, "gatewayText.notFound"],
  [/econnrefused|connection refused/i, "gatewayText.refused"],
  [/timed? ?out|timeout|etimedout/i, "gatewayText.timeout"],
  [/enotfound|getaddrinfo|name or service not known|could not resolve/i, "gatewayText.unreachable"],
  [
    /enoent|command not found|no such file or directory|not recognized as/i,
    "gatewayText.commandMissing",
  ],
  [/certificate|ssl|tls/i, "gatewayText.tls"],
];

/**
 * An MCP server test or sign-in failure in the app's language when it is a
 * common one ("Sign in first (401 Unauthorized)" → "The server asked for a
 * sign-in (401)."), or the gateway's text as it came.
 */
export function gatewayFailure(t: T, raw: string): string {
  const text = raw.trim();
  if (!text) return text;
  for (const [pattern, key] of FAILURES) {
    if (pattern.test(text)) return t(key);
  }
  const server = text.match(/\b(5\d\d)\b/);
  if (server) return t("gatewayText.serverError").replace("{status}", server[1]);
  return text;
}

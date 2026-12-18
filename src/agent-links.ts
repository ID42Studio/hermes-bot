/**
 * Deep links into the Hermes Agent web app for the administration the Bot
 * leaves there: plugins, messaging, the safety policy, server settings, the
 * Market, backup and billing. They are rare, so Settings only points to them.
 *
 * The web app routes on the hash (`{origin}/#/settings?tab=plugins`), with
 * the query inside the hash, the same shape as the Tasks panel's links.
 */

export type AgentPage =
  "plugins" | "messaging" | "safety" | "server" | "market" | "backup" | "billing";

/** The order Settings lists them in: the bot's capabilities first, the account last. */
export const AGENT_PAGES: readonly AgentPage[] = [
  "plugins",
  "market",
  "messaging",
  "safety",
  "server",
  "backup",
  "billing",
];

/** Route and query of each page in the Agent's router. */
const ROUTES: Record<AgentPage, { path: string; query?: Record<string, string> }> = {
  plugins: { path: "/settings", query: { tab: "plugins" } },
  market: { path: "/capabilities" },
  messaging: { path: "/messaging" },
  safety: { path: "/settings", query: { tab: "config:safety" } },
  server: { path: "/settings", query: { tab: "keys", kview: "settings" } },
  backup: { path: "/settings", query: { tab: "backup" } },
  billing: { path: "/settings", query: { tab: "billing" } },
};

/** The page's address on the gateway at `serverUrl`; empty without a server. */
export function agentPageUrl(serverUrl: string, page: AgentPage): string {
  const origin = serverUrl.trim().replace(/\/+$/, "");
  if (!origin) return "";
  const route = ROUTES[page];
  const query = route.query ? `?${new URLSearchParams(route.query).toString()}` : "";
  return `${origin}/#${route.path}${query}`;
}

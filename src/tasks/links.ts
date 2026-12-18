/**
 * Deep links into the official Hermes Webapp.
 *
 * A live subagent, delegation, or background run opens as
 * `{origin}/?win=secondary&profile={profile}&watch=1#{child_session_id}`.
 * Query params come before the hash. Chat sessions and finished runs use the
 * same shape without `watch=1`. `#/agents` and `#/cron` are only the fallback
 * when no session id exists.
 */

function origin(serverUrl: string): string {
  return serverUrl.replace(/\/+$/, "");
}

function hash(serverUrl: string, path: string): string {
  const route = path.startsWith("/") ? path : `/${path}`;
  return `${origin(serverUrl)}/#${route}`;
}

/** Session page. `watch` follows a run that is still live. */
export function sessionWebappUrl(
  serverUrl: string,
  sessionId: string,
  profile: string,
  options?: { watch?: boolean },
): string {
  const query = new URLSearchParams();
  query.set("win", "secondary");
  if (profile) query.set("profile", profile);
  if (options?.watch) query.set("watch", "1");
  return `${origin(serverUrl)}/?${query.toString()}#/${encodeURIComponent(sessionId)}`;
}

/** Subagent tree. The page shows the active session; it does not take an id. */
export function agentsWebappUrl(serverUrl: string): string {
  return hash(serverUrl, "/agents");
}

/** Cron section. The page does not select a job from the query string. */
export function cronWebappUrl(serverUrl: string): string {
  return hash(serverUrl, "/cron");
}

/**
 * One bot's Skills page in the Hermes Agent app, where skills are installed
 * and archived: the same `#/settings?agentProfile=…&panel=capabilities&tab=…`
 * shape the Agent uses for an agent's Actions.
 */
export function skillsWebappUrl(serverUrl: string, profile: string): string {
  return capabilityUrl(serverUrl, profile, "skills");
}

/** One bot's Actions page in the Hermes Agent app: provider sign-ins and installs. */
export function actionsWebappUrl(serverUrl: string, profile: string): string {
  return capabilityUrl(serverUrl, profile, "toolsets");
}

function capabilityUrl(serverUrl: string, profile: string, tab: string): string {
  const query = new URLSearchParams({
    agentProfile: profile || "default",
    panel: "capabilities",
    tab,
  });
  return hash(serverUrl, `/settings?${query.toString()}`);
}

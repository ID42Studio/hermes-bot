import { gatewayRest } from "../protocol/rest";

/** How a remote (HTTP) server signs in. Local servers take their keys as variables. */
export type McpAuth = "none" | "header" | "oauth";

export interface McpRow {
  name: string;
  enabled: boolean;
  transport: "stdio" | "http" | "unknown";
  url: string;
  command: string;
  args: string[];
  /** Variable names with the gateway's masked values. The real values never come back. */
  env: Record<string, string>;
  auth: McpAuth;
  /** Set when a plugin provides the server: the gateway refuses edits to it. */
  plugin: string;
}

export interface McpEnvRow {
  key: string;
  value: string;
}

/** The add and edit form. */
export interface McpDraft {
  name: string;
  kind: "local" | "remote";
  commandLine: string;
  env: McpEnvRow[];
  url: string;
  auth: McpAuth;
  token: string;
}

export interface McpCreateBody {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  auth?: McpAuth;
  bearer_token?: string;
}

export type McpDraftProblem =
  "name" | "nameTaken" | "command" | "quote" | "url" | "token" | "envKey" | "envValue";

export interface McpOAuthFlow {
  id: string;
  status: "starting" | "authorization_required" | "approved" | "error";
  url: string;
  error: string;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function parseMcp(value: unknown): McpRow[] {
  const list = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.servers)
      ? value.servers
      : [];
  return list.filter(isRecord).flatMap((row) => {
    const name = text(row.name);
    if (!name) return [];
    const url = text(row.url);
    const command = text(row.command);
    const transport =
      row.transport === "http" || row.transport === "stdio"
        ? row.transport
        : url
          ? "http"
          : command
            ? "stdio"
            : "unknown";
    const env: Record<string, string> = {};
    if (isRecord(row.env)) {
      for (const [key, masked] of Object.entries(row.env)) env[key] = String(masked ?? "");
    }
    const auth: McpAuth = row.auth === "oauth" || row.auth === "header" ? row.auth : "none";
    return [
      {
        name,
        enabled: row.enabled !== false,
        transport,
        url,
        command,
        args: Array.isArray(row.args) ? row.args.map((arg) => String(arg)) : [],
        env,
        auth,
        plugin: row.source === "plugin" ? text(row.plugin) || "plugin" : "",
      },
    ];
  });
}

/** Splits a typed command line into words. Quotes keep spaces; a backslash escapes one character. */
export function splitCommandLine(line: string): string[] | null {
  const words: string[] = [];
  let word = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < line.length) {
        index += 1;
        word += line[index];
      } else word += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < line.length) {
      index += 1;
      word += line[index];
      started = true;
    } else if (/\s/.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) return null;
  if (started) words.push(word);
  return words;
}

function quoteWord(word: string): string {
  if (word && !/[\s"'\\]/.test(word)) return word;
  return `"${word.replace(/(["\\])/g, "\\$1")}"`;
}

export function joinCommandLine(command: string, args: string[]): string {
  return [command, ...args]
    .filter((word, index) => index > 0 || word)
    .map(quoteWord)
    .join(" ");
}

export function emptyDraft(): McpDraft {
  return { name: "", kind: "local", commandLine: "", env: [], url: "", auth: "none", token: "" };
}

/** The form for an existing server. Secret values come back masked, so they start empty. */
export function draftFromServer(server: McpRow): McpDraft {
  return {
    name: server.name,
    kind: server.transport === "http" ? "remote" : "local",
    commandLine: server.command ? joinCommandLine(server.command, server.args) : "",
    env: Object.keys(server.env).map((key) => ({ key, value: "" })),
    url: server.url,
    auth: server.auth,
    token: "",
  };
}

export function draftProblem(draft: McpDraft, taken: ReadonlySet<string>): McpDraftProblem | null {
  const name = draft.name.trim();
  if (!NAME.test(name)) return "name";
  if (taken.has(name)) return "nameTaken";
  if (draft.kind === "local") {
    const words = splitCommandLine(draft.commandLine);
    if (!words) return "quote";
    if (words.length === 0) return "command";
    for (const row of draft.env) {
      if (!row.key.trim() && !row.value) continue;
      if (!ENV_KEY.test(row.key.trim())) return "envKey";
      if (!row.value) return "envValue";
    }
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(draft.url.trim());
  } catch {
    return "url";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "url";
  if (draft.auth === "header" && !draft.token.trim()) return "token";
  return null;
}

/** The body for POST /api/mcp/servers. Call only once draftProblem is null. */
export function createBody(draft: McpDraft): McpCreateBody {
  const name = draft.name.trim();
  if (draft.kind === "local") {
    const [command = "", ...args] = splitCommandLine(draft.commandLine) ?? [];
    const env: Record<string, string> = {};
    for (const row of draft.env) if (row.key.trim()) env[row.key.trim()] = row.value;
    return {
      name,
      command,
      ...(args.length ? { args } : {}),
      ...(Object.keys(env).length ? { env } : {}),
    };
  }
  return {
    name,
    url: draft.url.trim(),
    auth: draft.auth,
    ...(draft.auth === "header" ? { bearer_token: draft.token.trim() } : {}),
  };
}

/**
 * The body that puts a removed server back as it was, for when its edit
 * could not be added. The gateway never returns secret values, so each one
 * comes from the form, where an edit has to type them all again. Null when a
 * secret of the old server is not in the form, so it cannot be put back whole.
 */
export function restoreBody(original: McpRow, draft: McpDraft): McpCreateBody | null {
  const typed = new Map<string, string>();
  if (draft.kind === "local") {
    for (const row of draft.env)
      if (row.key.trim() && row.value) typed.set(row.key.trim(), row.value);
  }
  if (original.transport === "http") {
    if (!original.url) return null;
    const token = draft.kind === "remote" && draft.auth === "header" ? draft.token.trim() : "";
    if (original.auth === "header" && !token) return null;
    return {
      name: original.name,
      url: original.url,
      auth: original.auth,
      ...(original.auth === "header" ? { bearer_token: token } : {}),
    };
  }
  if (!original.command) return null;
  const env: Record<string, string> = {};
  for (const key of Object.keys(original.env)) {
    const value = typed.get(key);
    if (value === undefined) return null;
    env[key] = value;
  }
  return {
    name: original.name,
    command: original.command,
    ...(original.args.length ? { args: [...original.args] } : {}),
    ...(Object.keys(env).length ? { env } : {}),
  };
}

export function parseOAuthFlow(value: unknown): McpOAuthFlow {
  const body = isRecord(value) ? value : {};
  const status =
    body.status === "authorization_required" ||
    body.status === "approved" ||
    body.status === "error"
      ? body.status
      : "starting";
  return {
    id: text(body.flow_id),
    status,
    url: text(body.authorization_url),
    error: text(body.error) || text(body.discovery_error),
  };
}

function profileQuery(profile: string): string {
  return `profile=${encodeURIComponent(profile)}`;
}

function serverPath(name: string, tail = ""): string {
  return `/api/mcp/servers/${encodeURIComponent(name)}${tail}`;
}

export async function listMcpServers(base: string, profile: string): Promise<McpRow[]> {
  return parseMcp(await gatewayRest(base, "GET", `/api/mcp/servers?${profileQuery(profile)}`));
}

export function addMcpServer(base: string, profile: string, body: McpCreateBody): Promise<unknown> {
  return gatewayRest(base, "POST", `/api/mcp/servers?${profileQuery(profile)}`, body);
}

export function removeMcpServer(base: string, profile: string, name: string): Promise<unknown> {
  return gatewayRest(base, "DELETE", `${serverPath(name)}?${profileQuery(profile)}`);
}

export async function startMcpOAuth(
  base: string,
  profile: string,
  name: string,
): Promise<McpOAuthFlow> {
  return parseOAuthFlow(
    await gatewayRest(base, "POST", `${serverPath(name, "/auth")}?${profileQuery(profile)}`),
  );
}

export async function readMcpOAuth(
  base: string,
  profile: string,
  flowId: string,
): Promise<McpOAuthFlow> {
  return parseOAuthFlow(
    await gatewayRest(
      base,
      "GET",
      `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}?${profileQuery(profile)}`,
    ),
  );
}

export function cancelMcpOAuth(base: string, profile: string, flowId: string): Promise<unknown> {
  return gatewayRest(
    base,
    "DELETE",
    `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}?${profileQuery(profile)}`,
  );
}

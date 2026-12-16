import {
  GATEWAY_PROTOCOL,
  GATEWAY_SOCKET_PATH,
  PASSWORD_LOGIN_PATH,
  SOCKET_TICKET_PATH,
  TICKET_PROTOCOL_PREFIX,
  WS_TICKET_PATH,
} from "../config";

/**
 * Header policy for the Hermes Webapp cookie gate.
 *
 * `cookie_origin_is_allowed` (hermes_cli/dashboard_auth/request_utils.py) refuses
 * a cookie write when the request carries a foreign Origin. A write with no
 * Origin and no Sec-Fetch-Site is accepted: that shape is what a non-browser
 * client produces, and a webview cannot omit Origin.
 *
 * The Tauri webview origin is `http://tauri.localhost` (Linux/Android) or
 * `tauri://localhost` (macOS). The http form fails both this check and the
 * WebSocket origin check. Login, the ticket mint, and the socket therefore
 * run outside the webview and must not attach Origin or Sec-Fetch-*.
 */
export function nativeAuthHeaders(cookieHeader?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (cookieHeader) headers.Cookie = cookieHeader;
  return headers;
}

export function assertNativeAuthHeaders(headers: Record<string, string>): void {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === "origin" || lower === "sec-fetch-site" || lower.startsWith("sec-fetch-")) {
      throw new ProtocolError(
        "forbidden_origin",
        "Native Hermes auth must not send Origin or Sec-Fetch metadata.",
      );
    }
  }
}

export class ProtocolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}

export class CookieJar {
  /**
   * Chrome stores HttpOnly Set-Cookie but does not expose it to fetch().
   * When this is set, later requests use credentials: "include" and let the
   * browser attach the cookie. Node tests still read Set-Cookie themselves.
   */
  browserManaged = false;
  private readonly cookies = new Map<string, string>();

  absorb(setCookie: string): void {
    const pair = setCookie.split(";", 1)[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq <= 0) return;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name || name.toLowerCase() === "expires" || name.toLowerCase() === "max-age") return;
    this.cookies.set(name, value);
  }

  absorbAll(headers: string[]): void {
    for (const header of headers) this.absorb(header);
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  get size(): number {
    return this.cookies.size;
  }

  names(): string[] {
    return [...this.cookies.keys()];
  }
}

export function parseServerUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new ProtocolError("invalid_url", "Server URL is not a valid absolute URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ProtocolError("invalid_url", "Server URL must use http or https.");
  }
  if (url.username || url.password) {
    throw new ProtocolError("invalid_url", "Server URL must not embed credentials.");
  }
  url.search = "";
  url.hash = "";
  return url;
}

/** Normalize a gateway base URL. Callers must pass the address the user entered. */
export function serverBase(input: string): string {
  const url = parseServerUrl(input);
  const path = url.pathname.replace(/\/$/, "");
  return `${url.origin}${path}`;
}

export function joinServer(base: string, path: string): string {
  const url = parseServerUrl(base.endsWith("/") ? base : `${base}/`);
  const prefix = url.pathname.replace(/\/$/, "");
  url.pathname = `${prefix}${path.startsWith("/") ? path : `/${path}`}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function gatewayWebSocketUrl(base: string): string {
  const url = new URL(joinServer(base, GATEWAY_SOCKET_PATH));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export function websocketProtocols(ticket: string): [string, string] {
  if (!ticket || /[\s,]/.test(ticket)) {
    throw new ProtocolError("ticket", "Refusing to dial with an empty or malformed ticket.");
  }
  return [GATEWAY_PROTOCOL, `${TICKET_PROTOCOL_PREFIX}${ticket}`];
}

export interface TicketResponse {
  ticket: string;
  ttlSeconds: number;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function setCookieHeaders(response: Response): string[] {
  const extended = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof extended.getSetCookie === "function") return extended.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

async function readDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown; message?: unknown };
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.message === "string") return body.message;
  } catch {
    // Ignore a non-JSON error body. Status is enough.
  }
  return "";
}

function statusError(response: Response, detail: string): ProtocolError {
  if (response.status === 401)
    return new ProtocolError("invalid_credentials", detail || "Invalid credentials");
  if (response.status === 403) return new ProtocolError("forbidden", detail || "Forbidden");
  if (response.status === 404) return new ProtocolError("not_found", detail || "Not found");
  if (response.status === 429)
    return new ProtocolError("rate_limited", detail || "Too many attempts");
  return new ProtocolError("http", detail || `HTTP ${response.status}`);
}

export async function passwordLogin(
  base: string,
  username: string,
  password: string,
  fetchImpl: FetchLike = fetch,
): Promise<CookieJar> {
  const headers = nativeAuthHeaders();
  assertNativeAuthHeaders(headers);
  const inBrowser = typeof document !== "undefined";
  let response: Response;
  try {
    response = await fetchImpl(joinServer(base, PASSWORD_LOGIN_PATH), {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "basic", username, password, next: "" }),
      redirect: "manual",
      credentials: inBrowser ? "include" : "omit",
    });
  } catch (error) {
    throw new ProtocolError("network", error instanceof Error ? error.message : "Network error");
  }
  if (!response.ok) throw statusError(response, await readDetail(response));
  const jar = new CookieJar();
  jar.absorbAll(setCookieHeaders(response));
  if (jar.size === 0) {
    if (inBrowser) {
      jar.browserManaged = true;
      return jar;
    }
    throw new ProtocolError("no_cookie", "Login succeeded but the server set no session cookie.");
  }
  return jar;
}

async function postTicket(
  url: string,
  jar: CookieJar,
  fetchImpl: FetchLike,
): Promise<TicketResponse> {
  const headers = nativeAuthHeaders(jar.browserManaged ? undefined : jar.header());
  assertNativeAuthHeaders(headers);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      redirect: "manual",
      credentials: jar.browserManaged ? "include" : "omit",
    });
  } catch (error) {
    throw new ProtocolError("network", error instanceof Error ? error.message : "Network error");
  }
  if (!response.ok) {
    const error = statusError(response, await readDetail(response));
    if (response.status === 401) {
      throw new ProtocolError("unauthorized", error.message);
    }
    throw error;
  }
  const body = (await response.json()) as { ticket?: unknown; ttl_seconds?: unknown };
  if (typeof body.ticket !== "string" || !body.ticket) {
    throw new ProtocolError("ticket", "Ticket response did not include a ticket.");
  }
  return {
    ticket: body.ticket,
    ttlSeconds: typeof body.ttl_seconds === "number" ? body.ttl_seconds : 30,
  };
}

/** Webapp socket ticket, falling back to the dashboard ws-ticket route. */
export interface ProfileRenameResult {
  name: string;
  display_name?: string;
}

/**
 * `PATCH {base}/api/profiles/{name}` with exactly one slash before the name.
 * A trailing slash on the collection path must not become `//name`, which
 * misses the FastAPI route and hits the static webapp (HTTP 405).
 */
export function profilePatchUrl(base: string, name: string): string {
  if (
    !name ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes("..")
  ) {
    throw new ProtocolError("invalid_profile", "Refused profile");
  }
  const url = new URL(joinServer(base, "/api/profiles"));
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${encodeURIComponent(name)}`;
  url.search = "";
  url.hash = "";
  if (url.pathname.includes("//") || url.pathname.endsWith("/")) {
    throw new ProtocolError("invalid_url", "Profile URL was not a single path");
  }
  return url.toString();
}

/** Dashboard rename: `PATCH /api/profiles/{name}` with `{ new_name }`. */
export async function patchProfileName(
  base: string,
  jar: CookieJar,
  name: string,
  newName: string,
  fetchImpl: FetchLike = fetch,
): Promise<ProfileRenameResult> {
  const headers = nativeAuthHeaders(jar.browserManaged ? undefined : jar.header());
  assertNativeAuthHeaders(headers);
  const url = profilePatchUrl(base, name);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ new_name: newName }),
      redirect: "manual",
      credentials: jar.browserManaged ? "include" : "omit",
    });
  } catch (error) {
    throw new ProtocolError("network", error instanceof Error ? error.message : "Network error");
  }
  if (!response.ok) throw statusError(response, await readDetail(response));
  const body = (await response.json()) as { name?: unknown; display_name?: unknown };
  return {
    name: typeof body.name === "string" && body.name ? body.name : name,
    display_name: typeof body.display_name === "string" ? body.display_name : undefined,
  };
}

/** The host's one-use ticket for a socket on its relay to another saved gateway. */
export async function mintRelayTicket(
  base: string,
  jar: CookieJar,
  fetchImpl: FetchLike = fetch,
): Promise<TicketResponse> {
  const url = new URL(joinServer(base, SOCKET_TICKET_PATH));
  url.searchParams.set("socket", "relay");
  return postTicket(url.toString(), jar, fetchImpl);
}

export async function mintGatewayTicket(
  base: string,
  jar: CookieJar,
  fetchImpl: FetchLike = fetch,
): Promise<TicketResponse> {
  const socketUrl = new URL(joinServer(base, SOCKET_TICKET_PATH));
  socketUrl.searchParams.set("socket", "gateway");
  try {
    return await postTicket(socketUrl.toString(), jar, fetchImpl);
  } catch (error) {
    if (!(error instanceof ProtocolError) || error.code !== "not_found") throw error;
    return postTicket(joinServer(base, WS_TICKET_PATH), jar, fetchImpl);
  }
}

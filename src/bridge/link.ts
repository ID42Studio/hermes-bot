import {
  gatewayWebSocketUrl,
  mintGatewayTicket,
  mintRelayTicket,
  passwordLogin,
  patchProfileName,
  websocketProtocols,
  ProtocolError,
  type CookieJar,
  type ProfileRenameResult,
} from "../protocol/auth";
import type { FrameHandlers, FrameSocket } from "../protocol/socket";
import { openBrowserSocket } from "../protocol/socket";
import { apiBase, relayRoute } from "../protocol/relay";
import { GATEWAY_PROTOCOL } from "../config";
import { RpcError } from "../protocol/frames";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let sessionBase = "";
let sessionJar: CookieJar | null = null;

export function rememberSession(baseUrl: string, jar: CookieJar): void {
  sessionBase = baseUrl;
  sessionJar = jar;
}

export async function openBrowserGateway(
  baseUrl: string,
  username: string,
  password: string,
): Promise<FrameSocket> {
  const jar = await passwordLogin(baseUrl, username, password);
  rememberSession(baseUrl, jar);
  const route = relayRoute();
  if (route) {
    // Another gateway on this host: the host admits the socket with its own
    // relay ticket in the query and adds that gateway's credential itself.
    const { ticket } = await mintRelayTicket(baseUrl, jar);
    const url = new URL(gatewayWebSocketUrl(apiBase(baseUrl, route)));
    url.searchParams.set("relay_ticket", ticket);
    return openBrowserSocket(url.toString(), [GATEWAY_PROTOCOL]);
  }
  const { ticket } = await mintGatewayTicket(baseUrl, jar);
  return openBrowserSocket(gatewayWebSocketUrl(baseUrl), websocketProtocols(ticket));
}

export async function renameProfileOnServer(
  name: string,
  newName: string,
): Promise<ProfileRenameResult> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      const body = await invoke<{ name?: string; display_name?: string }>("profile_rename", {
        name,
        newName,
      });
      return {
        name: typeof body?.name === "string" && body.name ? body.name : name,
        display_name: typeof body?.display_name === "string" ? body.display_name : undefined,
      };
    } catch (error) {
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Rename failed";
      throw new ProtocolError("http", message);
    }
  }
  if (!sessionJar || !sessionBase) throw new ProtocolError("unauthorized", "Sign in first.");
  return patchProfileName(apiBase(sessionBase), sessionJar, name, newName);
}

/**
 * Rust owns the cookie jar and the socket. This adapter only carries JSON-RPC
 * text. `close` drops the listeners; it does not tear down a newer Rust socket.
 */
export async function openTauriGateway(): Promise<FrameSocket> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const buffer: string[] = [];
  let handlers: FrameHandlers | null = null;
  let closed: { code: number } | null = null;
  let disposed = false;

  const unframe = await listen<string>("gateway://frame", (event) => {
    if (disposed) return;
    if (handlers) handlers.onFrame(event.payload);
    else buffer.push(event.payload);
  });
  const unstate = await listen<string>("gateway://state", (event) => {
    if (disposed) return;
    if (event.payload === "closed" || event.payload.startsWith("error")) {
      closed = { code: 1006 };
      handlers?.onClose(closed);
    }
  });

  try {
    await invoke("gateway_connect");
  } catch (error) {
    unframe();
    unstate();
    throw error;
  }

  return {
    send(frame: string) {
      void invoke("gateway_send", { frame });
    },
    close() {
      if (disposed) return;
      disposed = true;
      unframe();
      unstate();
    },
    subscribe(next) {
      handlers = next;
      if (disposed) return;
      for (const text of buffer.splice(0)) next.onFrame(text);
      if (closed) next.onClose(closed);
    },
  };
}

export async function disconnectTauri(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("gateway_disconnect");
}

/**
 * One call on another gateway of the signed-in host, on a socket of its own
 * that closes with the answer. The app's own socket stays on its gateway: a
 * room on this one can seat a bot of that one without switching. `route` is
 * the host's id for that gateway; empty is the host's own.
 */
export async function sideCall<T = unknown>(
  route: string,
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<T>("gateway_side_call", { route, method, params });
    } catch (error) {
      throw sideError(error);
    }
  }
  if (!sessionJar || !sessionBase) throw new ProtocolError("unauthorized", "Sign in first.");
  let socket: FrameSocket;
  if (route) {
    const { ticket } = await mintRelayTicket(sessionBase, sessionJar);
    const url = new URL(gatewayWebSocketUrl(apiBase(sessionBase, route)));
    url.searchParams.set("relay_ticket", ticket);
    socket = openBrowserSocket(url.toString(), [GATEWAY_PROTOCOL]);
  } else {
    const { ticket } = await mintGatewayTicket(sessionBase, sessionJar);
    socket = openBrowserSocket(gatewayWebSocketUrl(sessionBase), websocketProtocols(ticket));
  }
  const { HermesClient } = await import("../protocol/client");
  const client = new HermesClient(30000);
  try {
    await client.attach(socket);
    return await client.request<T>(method, params);
  } finally {
    client.close();
  }
}

/** Rust answers `rpc|<code>|<message>` for a refused call; the page reads it as an RPC error. */
export function sideError(error: unknown): Error {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  const match = /^rpc\|(-?\d+)\|([\s\S]*)$/.exec(text);
  if (match) return new RpcError({ code: Number(match[1]), message: match[2] });
  return error instanceof Error ? error : new Error(text || "The other gateway did not answer");
}

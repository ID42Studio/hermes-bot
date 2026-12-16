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

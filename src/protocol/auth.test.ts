import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import { EXAMPLE_SERVER_URL } from "../config";
import {
  assertNativeAuthHeaders,
  gatewayWebSocketUrl,
  mintGatewayTicket,
  nativeAuthHeaders,
  parseServerUrl,
  passwordLogin,
  ProtocolError,
  serverBase,
  websocketProtocols,
} from "./auth";

describe("auth header policy", () => {
  it("never puts a ticket in the websocket url and omits Origin", () => {
    const headers = nativeAuthHeaders("hermes_session_at=abc");
    assertNativeAuthHeaders(headers);
    expect(headers.Origin).toBeUndefined();
    expect(headers.origin).toBeUndefined();
    expect(headers.Cookie).toBe("hermes_session_at=abc");

    const url = gatewayWebSocketUrl("https://hermes.example/hermes/");
    expect(url).toBe("https://hermes.example/hermes/api/ws".replace("https://", "wss://"));
    expect(url.includes("ticket")).toBe(false);
    expect(websocketProtocols("one-time")[1]).toBe("hermes-gateway-ticket.one-time");
    expect(() => parseServerUrl("https://user:secret@hermes.example")).toThrow(ProtocolError);
    expect(() => parseServerUrl("tauri://localhost")).toThrow(ProtocolError);
  });

  it("requires an explicit server and treats the example as an ordinary URL", () => {
    expect(serverBase.length).toBe(1);
    expect(EXAMPLE_SERVER_URL).toBe("https://hermes.example.com");
    expect(new URL(EXAMPLE_SERVER_URL).hostname).toBe("hermes.example.com");
    expect(serverBase(EXAMPLE_SERVER_URL)).toBe("https://hermes.example.com");
    expect(serverBase("https://hermes.example.com/hermes/")).toBe(
      "https://hermes.example.com/hermes",
    );
    expect(() => serverBase("")).toThrow(ProtocolError);
  });
});

describe("password login and tickets", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;

  beforeAll(async () => {
    mock = await startMock();
  });

  afterAll(async () => {
    await mock.close();
  });

  it("logs in without Origin, stores cookies, and mints a gateway ticket", async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return fetch(input, init);
    };

    const jar = await passwordLogin(mock.url, "demo", "demo", fetchImpl);
    expect(jar.names()).toContain("hermes_session_at");
    expect(jar.header()).not.toContain("demo");

    const ticket = await mintGatewayTicket(mock.url, jar, fetchImpl);
    expect(ticket.ticket.length).toBeGreaterThan(10);
    expect(ticket.ttlSeconds).toBe(30);

    for (const headers of seen) assertNativeAuthHeaders(headers);
    expect(seen.some((headers) => headers.Cookie?.includes("hermes_session_at="))).toBe(true);
  });

  it("rejects a bad password without echoing it", async () => {
    await expect(passwordLogin(mock.url, "demo", "wrong-password")).rejects.toMatchObject({
      code: "invalid_credentials",
    });
  });

  it("rejects a ticket request that presents a foreign Origin", async () => {
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const response = await fetch(`${mock.url}/api/webapp/socket-ticket?socket=gateway`, {
      method: "POST",
      headers: {
        ...nativeAuthHeaders(jar.header()),
        Origin: "https://evil.example",
      },
    });
    expect(response.status).toBe(403);
  });

  it("rejects a ticket request without a session cookie and blocks the host terminal", async () => {
    const missing = await fetch(`${mock.url}/api/auth/ws-ticket`, { method: "POST" });
    expect(missing.status).toBe(401);
    const terminal = await fetch(`${mock.url}/api/webapp/socket-ticket?socket=host-terminal`, {
      method: "POST",
    });
    expect(terminal.status).toBe(403);
    const host = await fetch(`${mock.url}/api/host-terminal`);
    expect(host.status).toBe(403);
  });
});

describe("browser cookie jar", () => {
  it("lets the browser keep an HttpOnly cookie that fetch cannot read", async () => {
    Object.defineProperty(globalThis, "document", { value: {}, configurable: true });
    const seen: RequestInit[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push(init ?? {});
      const url = String(input);
      if (url.includes("password-login")) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ticket: "browser-ticket", ttl_seconds: 30 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const jar = await passwordLogin("http://127.0.0.1:8787", "demo", "demo", fetchImpl);
      expect(jar.browserManaged).toBe(true);
      expect(jar.size).toBe(0);
      const ticket = await mintGatewayTicket("http://127.0.0.1:8787", jar, fetchImpl);
      expect(ticket.ticket).toBe("browser-ticket");
      const minted = seen[1] ?? {};
      expect(minted.credentials).toBe("include");
      expect((minted.headers as Record<string, string>).Cookie).toBeUndefined();
      assertNativeAuthHeaders(minted.headers as Record<string, string>);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });
});

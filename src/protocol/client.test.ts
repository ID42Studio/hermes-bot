import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WS from "ws";
import { startMock } from "../../mock/gateway.mjs";
import { gatewayWebSocketUrl, mintGatewayTicket, passwordLogin, websocketProtocols } from "./auth";
import { HermesClient } from "./client";
import type { GatewayEvent } from "./frames";
import { adaptSocket, type FrameHandlers, type FrameSocket } from "./socket";

function dial(url: string, protocols: string[], origin?: string): FrameSocket {
  const ws = new WS(url, protocols, origin ? { origin } : undefined);
  return adaptSocket(ws as unknown as Parameters<typeof adaptSocket>[0]);
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30));
}

describe("gateway client", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;

  beforeAll(async () => {
    mock = await startMock();
  });

  afterAll(async () => {
    await mock.close();
  });

  async function connect(origin?: string): Promise<HermesClient> {
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    const client = new HermesClient();
    const socket = dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket), origin);
    const ready = await client.attach(socket);
    expect(ready.sessionAuthority).toBe(true);
    expect(gatewayWebSocketUrl(mock.url).includes(ticket)).toBe(false);
    return client;
  }

  it("refuses a foreign websocket origin and a reused ticket", async () => {
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    const url = gatewayWebSocketUrl(mock.url);
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WS(url, websocketProtocols(ticket), { origin: "https://evil.example" });
        ws.once("open", () => reject(new Error("foreign origin was accepted")));
        ws.once("unexpected-response", () => resolve());
        ws.once("error", () => resolve());
      }),
    ).resolves.toBeUndefined();

    const again = new WS(url, websocketProtocols(ticket));
    await new Promise<void>((resolve) => {
      again.once("unexpected-response", () => resolve());
      again.once("error", () => resolve());
    });
    again.close();
  });

  it("lists profiles and stored sessions, then streams a prompt", async () => {
    const client = await connect();
    const profiles = await client.request<{
      profiles: Array<{ name: string; ui_meta?: { "hermes-bots"?: { color?: string } } }>;
    }>("profiles.list", {});
    expect(profiles.profiles.map((profile) => profile.name)).toEqual(["default", "pesquisa"]);
    expect(profiles.profiles[1]?.ui_meta?.["hermes-bots"]?.color).toBe("#e06a1f");

    await expect(
      client.request("session.list", { profile: "default", scope: "live" }),
    ).rejects.toThrow(/stored/);
    const listed = await client.request<{ sessions: Array<{ session_id: string; title: string }> }>(
      "session.list",
      {
        profile: "default",
        scope: "stored",
        picker: true,
        limit: 50,
      },
    );
    expect(listed.sessions[0]?.title).toBe("Welcome");

    const resumed = await client.request<{
      messages: unknown[];
      last_sequence: number;
      replay_epoch: string;
    }>("session.resume", { profile: "default", session_id: "s-welcome" });
    expect(resumed.messages.length).toBeGreaterThan(0);
    expect(client.cursor("s-welcome")?.seq).toBe(resumed.last_sequence);
    expect(client.cursor("s-welcome")?.epoch).toBe(resumed.replay_epoch);

    const events: GatewayEvent[] = [];
    client.onEvent((event) => events.push(event));
    await client.submitPrompt({
      profile: "default",
      session_id: "s-welcome",
      text: "listar tarefas",
    });
    await expect
      .poll(() => events.some((event) => event.type === "message.complete"), { timeout: 4000 })
      .toBe(true);
    expect(events.some((event) => event.type === "tool.start")).toBe(true);
    expect(events.some((event) => event.type === "message.delta")).toBe(true);

    const calls = (await fetch(`${mock.url}/mock/calls`).then((response) =>
      response.json(),
    )) as Array<{
      method: string;
      params: { submission_id?: string; scope?: string };
    }>;
    const submit = calls.filter((call) => call.method === "prompt.submit").at(-1);
    expect(submit?.params.submission_id).toMatch(/.+/);
    expect(
      calls.some((call) => call.method === "session.list" && call.params.scope === "stored"),
    ).toBe(true);
    client.close();
  });

  it("answers an approval request", async () => {
    const client = await connect();
    await client.request("session.resume", { profile: "default", session_id: "s-welcome" });
    const requests: Array<{
      id: string | number;
      method: string;
      params: Record<string, unknown>;
    }> = [];
    client.onServerRequest((request) => requests.push(request));
    const events: GatewayEvent[] = [];
    client.onEvent((event) => events.push(event));
    const pending = client.submitPrompt({
      profile: "default",
      session_id: "s-welcome",
      text: "NEEDS_APPROVAL deploy",
    });
    await expect.poll(() => requests.length, { timeout: 4000 }).toBeGreaterThan(0);
    const approval = requests[0];
    expect(approval?.method).toBe("approval");
    expect(approval?.params.command).toBe("echo approved");
    client.answer(approval!.id, { choice: "once" });
    await pending;
    await expect
      .poll(() => events.some((event) => event.type === "message.complete"), { timeout: 4000 })
      .toBe(true);
    client.close();
  });

  it("cancels an unknown server request and records a clarify result", async () => {
    const client = await connect();
    await client.request("session.resume", { profile: "default", session_id: "s-welcome" });
    await fetch(`${mock.url}/mock/replies?clear=1`);
    const events: GatewayEvent[] = [];
    client.onEvent((event) => events.push(event));
    const unknown = client.submitPrompt({
      profile: "default",
      session_id: "s-welcome",
      text: "NEEDS_UNKNOWN",
    });
    await unknown;
    await expect
      .poll(
        async () => {
          const replies = (await fetch(`${mock.url}/mock/replies`).then((response) =>
            response.json(),
          )) as Array<{ error?: { code?: number; message?: string } }>;
          return replies.some(
            (reply) =>
              reply.error?.code === -32601 &&
              String(reply.error?.message).includes("widget.mystery"),
          );
        },
        { timeout: 4000 },
      )
      .toBe(true);
    await expect
      .poll(() => events.some((event) => event.type === "message.complete"), { timeout: 4000 })
      .toBe(true);

    await fetch(`${mock.url}/mock/replies?clear=1`);
    client.onServerRequest((request) => {
      if (request.method !== "clarify") return;
      client.answer(request.id, {
        answers: { tone: "Warm", sections: null, q1: "Friday" },
        outcome: "submitted",
      });
    });
    const clarify = client.submitPrompt({
      profile: "default",
      session_id: "s-welcome",
      text: "NEEDS_CLARIFY",
    });
    await clarify;
    await expect
      .poll(
        async () => {
          const replies = (await fetch(`${mock.url}/mock/replies`).then((response) =>
            response.json(),
          )) as Array<{ result?: { outcome?: string; answers?: { tone?: string } } }>;
          return replies.some(
            (reply) =>
              reply.result?.outcome === "submitted" && reply.result.answers?.tone === "Warm",
          );
        },
        { timeout: 4000 },
      )
      .toBe(true);
    await expect
      .poll(() => events.filter((event) => event.type === "message.complete").length >= 2, {
        timeout: 4000,
      })
      .toBe(true);

    const cancelEvents: GatewayEvent[] = [];
    client.onEvent((event) => cancelEvents.push(event));
    const cancel = client.submitPrompt({
      profile: "default",
      session_id: "s-welcome",
      text: "NEEDS_CANCEL",
    });
    await cancel;
    await expect
      .poll(
        () =>
          cancelEvents.some(
            (event) => event.type === "request.cancel" && event.payload?.reason === "timeout",
          ),
        { timeout: 4000 },
      )
      .toBe(true);
    await expect
      .poll(() => cancelEvents.some((event) => event.type === "message.complete"), {
        timeout: 4000,
      })
      .toBe(true);
    client.close();
  });

  it("replays with last_sequence and replay_epoch and keeps live frames in order", async () => {
    const client = await connect();
    const resumed = await client.request<{ last_sequence: number; replay_epoch: string }>(
      "session.resume",
      {
        profile: "pesquisa",
        session_id: "s-viagem",
      },
    );
    const seen: string[] = [];
    client.onEvent((event) => {
      if (event.type === "message.delta" && typeof event.payload?.text === "string")
        seen.push(event.payload.text);
    });
    client.close();
    await settle();

    await fetch(`${mock.url}/mock/inject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile: "pesquisa",
        session_id: "s-viagem",
        type: "message.delta",
        payload: { text: "perdido" },
        live: false,
      }),
    });
    await fetch(`${mock.url}/mock/hold`, { method: "POST" });

    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    const attaching = client.attach(
      dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket)),
    );

    await expect
      .poll(async () => {
        const calls = (await fetch(`${mock.url}/mock/calls`).then((response) =>
          response.json(),
        )) as Array<{
          method: string;
          params: { last_sequence?: number; replay_epoch?: string; session_id?: string };
        }>;
        return calls.some(
          (call) =>
            call.method === "session.events.since" &&
            call.params.session_id === "s-viagem" &&
            call.params.last_sequence === resumed.last_sequence &&
            call.params.replay_epoch === resumed.replay_epoch,
        );
      })
      .toBe(true);

    await fetch(`${mock.url}/mock/inject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile: "pesquisa",
        session_id: "s-viagem",
        type: "message.delta",
        payload: { text: "ao-vivo" },
        live: true,
      }),
    });
    await fetch(`${mock.url}/mock/release`, { method: "POST" });
    await attaching;
    await settle();
    expect(seen).toEqual(["perdido", "ao-vivo"]);
    client.close();
  });

  it("asks for a fresh snapshot when the replay epoch changed", async () => {
    const client = await connect();
    await client.request("session.resume", { profile: "default", session_id: "s-welcome" });
    const gaps: string[] = [];
    client.onEvent((event) => {
      if (event.type === "session.replay_gap" && event.session_id) gaps.push(event.session_id);
    });
    client.close();
    await settle();
    await fetch(`${mock.url}/mock/epoch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: "default", session_id: "s-welcome", epoch: "epoch-2" }),
    });
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    await client.attach(dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket)));
    expect(gaps).toContain("s-welcome");
    expect(client.cursor("s-welcome")).toBeUndefined();
    client.close();
  });

  it("fails the attach when the socket drops before the handshake ends", async () => {
    const handlers: FrameHandlers[] = [];
    const socket: FrameSocket = {
      send: () => handlers[0]?.onClose({ code: 1006 }),
      close: () => undefined,
      subscribe(next) {
        handlers.push(next);
        next.onFrame(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "event",
            params: { type: "gateway.ready", payload: {} },
          }),
        );
      },
    };
    await expect(new HermesClient().attach(socket)).rejects.toThrow("socket closed");
  });

  it("ends an attach that waits for ready when the client closes", async () => {
    const client = new HermesClient();
    const attaching = client.attach({
      send: () => undefined,
      close: () => undefined,
      subscribe: () => undefined,
    });
    client.close();
    await expect(attaching).rejects.toThrow("socket closed");
  });
});

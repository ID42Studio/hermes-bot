import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WS from "ws";
import { startMock } from "../../mock/gateway.mjs";
import { openBotChat } from "../bots/bot-chat";
import {
  gatewayWebSocketUrl,
  mintGatewayTicket,
  passwordLogin,
  websocketProtocols,
} from "../protocol/auth";
import { HermesClient } from "../protocol/client";
import { RpcError, type GatewayEvent } from "../protocol/frames";
import { adaptSocket, type FrameSocket } from "../protocol/socket";
import {
  idleTurn,
  interruptParams,
  isStaleGeneration,
  onGatewayEvent,
  onUserSend,
  onUserStop,
} from "./turn";

function dial(url: string, protocols: string[]): FrameSocket {
  const ws = new WS(url, protocols);
  return adaptSocket(ws as unknown as Parameters<typeof adaptSocket>[0]);
}

describe("stop then idle", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let client: HermesClient;
  const events: GatewayEvent[] = [];

  beforeAll(async () => {
    mock = await startMock();
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    client = new HermesClient();
    client.onEvent((event) => events.push(event));
    await client.attach(dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket)));
  });

  afterAll(async () => {
    client.close();
    await mock.close();
  });

  it("refuses generation 0, stops the live generation, and ignores late status", async () => {
    const opened = await openBotChat<{ session_id?: string }>(client, "default");
    const sessionId = opened.sessionId;
    await client.submitPrompt({ profile: "default", session_id: sessionId, text: "STATUS espera" });
    const started = await waitFor(() =>
      events.find((event) => event.type === "message.start" && event.session_id === sessionId),
    );
    const generation = started.execution_generation ?? 0;
    expect(generation).toBeGreaterThan(0);

    await expect(
      client.request("session.interrupt", {
        session_id: sessionId,
        profile: "default",
        execution_generation: 0,
      }),
    ).rejects.toThrow(/stale_generation/);
    const still = await client.request<{ running?: boolean }>("session.resume", {
      profile: "default",
      session_id: sessionId,
    });
    expect(still.running).toBe(true);

    await client.request("session.interrupt", interruptParams(sessionId, "default", generation));
    const idle = await client.request<{ running?: boolean }>("session.resume", {
      profile: "default",
      session_id: sessionId,
    });
    expect(idle.running).toBe(false);

    let view = onUserSend(idleTurn());
    view = { ...view, generation };
    view = onUserStop(view, sessionId);
    const late = onGatewayEvent(view, {
      type: "reasoning.delta",
      session_id: sessionId,
      execution_generation: generation,
      payload: { text: "ainda pensando" },
    });
    expect(late.view.streaming).toBe(false);
    expect(late.showLive).toBe(false);
    const again = onGatewayEvent(late.view, {
      type: "message.delta",
      session_id: sessionId,
      execution_generation: generation,
      payload: { text: "tarde" },
    });
    expect(again.view.streaming).toBe(false);
    expect(again.showLive).toBe(false);

    const next = onGatewayEvent(again.view, {
      type: "message.start",
      session_id: sessionId,
      execution_generation: generation + 1,
      payload: {},
    });
    expect(next.view.streaming).toBe(true);
    expect(next.view.held).toBeNull();
    expect(next.showLive).toBe(true);
    expect(
      isStaleGeneration(
        new RpcError({
          code: 4094,
          message: "stale_generation",
          data: { reason: "stale_generation" },
        }),
      ),
    ).toBe(true);
  });
});

function waitFor<T>(read: () => T | undefined): Promise<T> {
  const deadline = Date.now() + 4_000;
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const value = read();
      if (value) {
        clearInterval(timer);
        resolve(value);
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error("timed out waiting for the turn"));
      }
    }, 15);
  });
}

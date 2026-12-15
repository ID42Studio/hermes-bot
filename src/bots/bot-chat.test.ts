import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveHermesColor } from "./avatar-sync";
import WS from "ws";
import { startMock } from "../../mock/gateway.mjs";
import {
  gatewayWebSocketUrl,
  mintGatewayTicket,
  passwordLogin,
  websocketProtocols,
} from "../protocol/auth";
import { HermesClient } from "../protocol/client";
import { FeatureError, isTransportFailure } from "../protocol/failure";
import { RpcError } from "../protocol/frames";
import { adaptSocket, type FrameSocket } from "../protocol/socket";
import { openBotChat, type RpcCaller } from "./bot-chat";
import {
  mergeRoomEvents,
  roomDraftProblem,
  roomMember,
  roomSendParams,
  roomsEnabled,
  type RoomLogEvent,
} from "./rooms";
import { timelineFromRoom } from "../chat/reduce";

function dial(url: string, protocols: string[]): FrameSocket {
  const ws = new WS(url, protocols);
  return adaptSocket(ws as unknown as Parameters<typeof adaptSocket>[0]);
}

describe("bot chat and rooms", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let client: HermesClient;

  beforeAll(async () => {
    mock = await startMock();
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    client = new HermesClient();
    await client.attach(dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket)));
  });

  afterAll(async () => {
    client.close();
    await mock.close();
  });

  it("opens the hidden Bot Chat instead of the visible session list", async () => {
    const opened = await openBotChat<{ messages: Array<{ text: string }> }>(client, "default");
    expect(opened.sessionId).toBe("s-bot-default");
    expect(opened.snapshot.messages.some((row) => row.text?.includes("I can chat"))).toBe(true);
  });

  it("rejects a title lookup that also sends scope, matching the session authority", async () => {
    await expect(
      client.request("session.list", {
        profile: "default",
        title: "Bot Chat",
        scope: "stored",
        include_hidden: true,
        limit: 200,
      }),
    ).rejects.toMatchObject({ code: 4001 });
  });

  it("creates a Bot Chat for a new profile and refuses a second one", async () => {
    const created = await client.request<{ name: string }>("profiles.create", {
      name: "Helper",
      description: "Helps with the day to day",
      soul: "Be brief.",
      share_auth: true,
    });
    expect(created.name).toBe("helper");
    await client.request("profiles.configure", {
      name: "helper",
      ui_meta: { "hermes-bots": { color: "#0f9d78" } },
    });
    const listed = await client.request<{
      profiles: Array<{ name: string; ui_meta?: { "hermes-bots"?: { color?: string } } }>;
    }>("profiles.list");
    expect(
      listed.profiles.find((profile) => profile.name === "helper")?.ui_meta?.["hermes-bots"]?.color,
    ).toBe("#0f9d78");
    expect(await saveHermesColor(client, "helper", "#d64545")).toBe("saved");
    const recolored = await client.request<{
      profiles: Array<{ name: string; ui_meta?: { "hermes-bots"?: { color?: string } } }>;
    }>("profiles.list");
    expect(
      recolored.profiles.find((profile) => profile.name === "helper")?.ui_meta?.["hermes-bots"]
        ?.color,
    ).toBe("#d64545");

    const opened = await openBotChat<{ session_id: string }>(client, "helper");
    expect(opened.sessionId.startsWith("s-")).toBe(true);
    await expect(
      client.request("session.create", {
        profile: "helper",
        title: "Bot Chat",
        hidden: true,
        source: "gui",
      }),
    ).rejects.toThrow(/already in use/);
    const again = await openBotChat(client, "helper");
    expect(again.sessionId).toBe(opened.sessionId);
  });

  it("updates a profile description and has no rename method on the socket", async () => {
    await client.request("profiles.configure", {
      name: "pesquisa",
      description: "Procura notas e comparativos.",
    });
    const listed = await client.request<{
      profiles: Array<{ name: string; description?: string }>;
    }>("profiles.list");
    expect(listed.profiles.find((profile) => profile.name === "pesquisa")?.description).toBe(
      "Procura notas e comparativos.",
    );
    await expect(
      client.request("profiles.rename", { name: "pesquisa", new_name: "novo" }),
    ).rejects.toThrow(/method not found/i);
    await expect(
      client.request("profiles.rename", { name: "default", new_name: "harumesu" }),
    ).rejects.toThrow(/method not found/i);
  });

  it("rejects an invalid profile name", async () => {
    await expect(client.request("profiles.create", { name: "Bad Name" })).rejects.toThrow(
      /not a valid profile name/,
    );
  });

  it("lists rooms only when groups.capabilities advertises them", async () => {
    const caps = await client.request<{ methods: string[] }>("groups.capabilities");
    expect(roomsEnabled(caps.methods)).toBe(true);
    expect(roomsEnabled(["groups.list"])).toBe(false);
    const listed = await client.request<{ rooms: Array<{ room_id: string; name: string }> }>(
      "groups.list",
    );
    expect(listed.rooms.map((room) => room.name)).toContain("Planning");
  });

  it("creates a room, sends a message, and hears the member reply", async () => {
    expect(roomDraftProblem("", 2)).toBe("name");
    expect(roomDraftProblem("Sala", 1)).toBe("count");
    const members = [
      roomMember({ name: "default", display_name: "Hermes" }),
      roomMember({ name: "pesquisa" }),
    ];
    const roomId = `room-${crypto.randomUUID()}`;
    await client.request("groups.create", { room_id: roomId, name: "Entrega", members });
    const eventId = crypto.randomUUID();
    const sent = await client.request<{ accepted: boolean }>(
      "groups.send",
      roomSendParams(roomId, "Hello room", eventId),
    );
    expect(sent.accepted).toBe(true);
    const log = await client.request<{
      events: Array<{ kind: string; event_id?: string; payload?: { text?: string } }>;
    }>("groups.log", {
      room_id: roomId,
      since_seq: 0,
    });
    expect(log.events.map((event) => event.kind)).toEqual([
      "message.user",
      "reasoning.available",
      "tool.complete",
      "message.member",
    ]);
    expect(log.events.at(-1)?.payload?.text).toContain("Hello room");
    expect(log.events[0]?.event_id).toMatch(/^user:/);
    expect(log.events[0]?.event_id).not.toBe(eventId);
    await client.request("groups.rename", {
      room_id: roomId,
      event_id: crypto.randomUUID(),
      name: "Entrega final",
    });
    await client.request("groups.disband", { room_id: roomId });
    const after = await client.request<{ rooms: Array<{ room_id: string }> }>("groups.list");
    expect(after.rooms.some((room) => room.room_id === roomId)).toBe(false);
  });

  it("replaces the optimistic bubble when the gateway echoes a rewritten user event", async () => {
    const members = [
      roomMember({ name: "default", display_name: "Hermes" }),
      roomMember({ name: "pesquisa" }),
    ];
    const roomId = `room-${crypto.randomUUID()}`;
    await client.request("groups.create", { room_id: roomId, name: "Eco", members });
    const eventId = crypto.randomUUID();
    const pending: RoomLogEvent = {
      seq: 1,
      event_id: eventId,
      kind: "message.user",
      actor: { kind: "user", id: "local" },
      payload: { text: "terminaram ?", thread_id: eventId },
      created_at: Date.now() / 1000,
      pending: true,
    };
    const sent = await client.request<{ event: RoomLogEvent; client_event_id: string }>(
      "groups.send",
      roomSendParams(roomId, "terminaram ?", eventId),
    );
    expect(sent.client_event_id).toBe(eventId);
    expect(sent.event.event_id.startsWith("user:")).toBe(true);
    const log = await client.request<{ events: RoomLogEvent[] }>("groups.log", {
      room_id: roomId,
      since_seq: 0,
    });
    const merged = mergeRoomEvents([pending], log.events);
    const timeline = timelineFromRoom(merged);
    expect(timeline.filter((item) => item.role === "user").map((item) => item.text)).toEqual([
      "terminaram ?",
    ]);
    expect(timeline.filter((item) => item.role === "assistant")).toHaveLength(1);
  });
});

function scripted(
  handler: (method: string, params: Record<string, unknown>) => unknown,
): RpcCaller & { calls: Array<{ method: string; params: Record<string, unknown> }> } {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  return {
    calls,
    async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push({ method, params });
      const value = handler(method, params);
      if (value instanceof Error) throw value;
      return value as T;
    },
  };
}

const rpc = (code: number, message: string) => new RpcError({ code, message });

describe("Bot Chat lookup against the v0.23.6 shapes", () => {
  it("lists by title with no scope and resumes the runtime id", async () => {
    const client = scripted((method) => {
      if (method === "session.list") {
        return { sessions: [{ session_id: "stored-1", title: "Bot Chat" }] };
      }
      if (method === "session.resume") {
        return { session_id: "live-1", messages: [] };
      }
      throw new Error(`unexpected ${method}`);
    });
    const opened = await openBotChat(client, "default");
    expect(client.calls[0]).toEqual({
      method: "session.list",
      params: { profile: "default", title: "Bot Chat", include_hidden: true, limit: 200 },
    });
    expect(client.calls[0]?.params).not.toHaveProperty("scope");
    expect(opened.sessionId).toBe("live-1");
    expect(client.calls[1]?.method).toBe("session.resume");
  });

  it("falls back to a stored page without title when the authority returns 4001", async () => {
    const client = scripted((method, params) => {
      if (method === "session.list" && "title" in params) throw rpc(4001, "invalid_params");
      if (method === "session.list") {
        return {
          sessions: [
            { session_id: "stored-9", title: "Bot Chat" },
            { session_id: "other", title: "Notes" },
          ],
        };
      }
      if (method === "session.resume") return { session_id: "live-9", messages: [{ text: "oi" }] };
      throw new Error(`unexpected ${method}`);
    });
    const opened = await openBotChat<{ messages: unknown[] }>(client, "demo");
    expect(client.calls[1]).toEqual({
      method: "session.list",
      params: { profile: "demo", scope: "stored", include_hidden: true, limit: 200 },
    });
    expect(opened.sessionId).toBe("live-9");
  });

  it("does not create or open another chat when the lookup fails", async () => {
    const emptyStored = scripted((method, params) => {
      if (method === "session.list" && "title" in params) throw rpc(4001, "invalid_params");
      if (method === "session.list") return { sessions: [] };
      if (method === "session.create") return { session_id: "duplicate" };
      throw new Error(`unexpected ${method}`);
    });
    await expect(openBotChat(emptyStored, "default")).rejects.toBeInstanceOf(FeatureError);
    expect(emptyStored.calls.map((call) => call.method)).toEqual(["session.list", "session.list"]);

    const dead = scripted((method) => {
      if (method === "session.list") throw rpc(-32601, "method not found");
      throw rpc(-32601, "method not found");
    });
    await expect(openBotChat(dead, "default")).rejects.toBeInstanceOf(FeatureError);
    expect(
      dead.calls.some(
        (call) => call.method === "session.create" || call.method === "session.most_recent",
      ),
    ).toBe(false);
    try {
      await openBotChat(dead, "default");
    } catch (error) {
      expect(isTransportFailure(error)).toBe(false);
      expect(error).toBeInstanceOf(FeatureError);
    }
    expect(isTransportFailure(new Error("network|reset"))).toBe(true);
    expect(isTransportFailure(new Error("request timed out: session.list"))).toBe(false);
  });
});

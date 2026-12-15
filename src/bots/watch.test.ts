import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WS from "ws";
import { startMock } from "../../mock/gateway.mjs";
import {
  gatewayWebSocketUrl,
  mintGatewayTicket,
  passwordLogin,
  websocketProtocols,
} from "../protocol/auth";
import { HermesClient } from "../protocol/client";
import { adaptSocket, type FrameSocket } from "../protocol/socket";
import { openBotChat } from "./bot-chat";
import { SessionWatcher, watchPeer } from "./watch";

function dial(url: string, protocols: string[]): FrameSocket {
  const ws = new WS(url, protocols);
  return adaptSocket(ws as unknown as Parameters<typeof adaptSocket>[0]);
}

describe("watching a peer session", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let client: HermesClient;
  let defaultChat: string;
  let pesquisaChat: string;

  beforeAll(async () => {
    mock = await startMock();
    const jar = await passwordLogin(mock.url, "demo", "demo");
    const { ticket } = await mintGatewayTicket(mock.url, jar);
    client = new HermesClient();
    await client.attach(dial(gatewayWebSocketUrl(mock.url), websocketProtocols(ticket)));
    defaultChat = (await openBotChat(client, "default")).sessionId;
    pesquisaChat = (await openBotChat(client, "pesquisa")).sessionId;
  });

  afterAll(async () => {
    client.close();
    await mock.close();
  });

  it("delivers a turn that landed on another bot's chat", async () => {
    const watcher = await watchPeer(client, "pesquisa", pesquisaChat);
    try {
      await client.submitPrompt({
        profile: "pesquisa",
        session_id: pesquisaChat,
        text: "Message from Hermes (@hermes): summarize the quote",
      });
      const message = await watcher.next(5000);
      expect(message.profile).toBe("pesquisa");
      expect(message.status).toBe("complete");
      expect(message.text).toContain("summarize the quote");
      expect(watcher.watched()).toEqual([{ profile: "pesquisa", sessionId: pesquisaChat }]);
    } finally {
      watcher.dispose();
    }
  });

  it("keeps two peers apart when both turns run at once", async () => {
    const watcher = await SessionWatcher.open(client, [
      { profile: "default", sessionId: defaultChat },
      { profile: "pesquisa", sessionId: pesquisaChat },
    ]);
    try {
      expect(watcher.missing).toEqual([]);
      await Promise.all([
        client.submitPrompt({ profile: "default", session_id: defaultChat, text: "para o hermes" }),
        client.submitPrompt({
          profile: "pesquisa",
          session_id: pesquisaChat,
          text: "para a pesquisa",
        }),
      ]);
      const first = await watcher.next(5000);
      const second = await watcher.next(5000);
      expect(new Set([first.profile, second.profile])).toEqual(new Set(["default", "pesquisa"]));
      expect([first.text, second.text].join(" ")).toContain("para o hermes");
      expect([first.text, second.text].join(" ")).toContain("para a pesquisa");
    } finally {
      watcher.dispose();
    }
  });

  it("stays quiet for a bot it was not asked to watch", async () => {
    const watcher = await watchPeer(client, "pesquisa", pesquisaChat);
    try {
      await client.submitPrompt({
        profile: "default",
        session_id: defaultChat,
        text: "turno do hermes, ninguem observa",
      });
      await expect(watcher.next(400)).rejects.toThrow(/no peer message/);
    } finally {
      watcher.dispose();
    }
  });

  it("keeps the live peers when one target is refused", async () => {
    const watcher = await SessionWatcher.open(client, [
      { profile: "pesquisa", sessionId: "s-nao-existe" },
      { profile: "pesquisa", sessionId: pesquisaChat },
    ]);
    try {
      expect(watcher.missing).toEqual([{ profile: "pesquisa", sessionId: "s-nao-existe" }]);
      await client.submitPrompt({
        profile: "pesquisa",
        session_id: pesquisaChat,
        text: "o alvo vivo responde",
      });
      const message = await watcher.next(5000);
      expect(message.sessionId).toBe(pesquisaChat);
      expect(message.text).toContain("o alvo vivo responde");
    } finally {
      watcher.dispose();
    }
  });

  it("stops delivering once disposed", async () => {
    const watcher = await watchPeer(client, "pesquisa", pesquisaChat);
    const seen: string[] = [];
    watcher.onMessage((message) => seen.push(message.text));
    watcher.dispose();
    await client.submitPrompt({
      profile: "pesquisa",
      session_id: pesquisaChat,
      text: "depois do descarte",
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(seen).toEqual([]);
    await expect(watcher.next(200)).rejects.toThrow(/disposed/);
  });

  it("refuses a second waiter instead of queueing one silently", async () => {
    const watcher = await watchPeer(client, "pesquisa", pesquisaChat);
    try {
      const first = watcher.next(5000);
      await expect(watcher.next(5000)).rejects.toThrow(/already waiting/);
      first.catch(() => {});
    } finally {
      watcher.dispose();
    }
  });
});

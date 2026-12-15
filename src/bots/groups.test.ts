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
import { GROUP_MAX_LENGTH, botGroup, groupRoster, normalizeGroup, saveBotGroup } from "./groups";

function dial(url: string, protocols: string[]): FrameSocket {
  const ws = new WS(url, protocols);
  return adaptSocket(ws as unknown as Parameters<typeof adaptSocket>[0]);
}

function bot(name: string, group?: string): { name: string; ui_meta?: Record<string, unknown> } {
  return {
    name,
    ui_meta: group === undefined ? {} : { "hermes-bots": { group, color: "#2a3cc7" } },
  };
}

describe("reading a bot's group", () => {
  it("reads the group from the same block the color lives in", () => {
    expect(botGroup(bot("pesquisa", "Notas"))).toBe("Notas");
  });

  it("treats a missing, blank or non-string group as no group", () => {
    expect(botGroup(bot("a"))).toBeNull();
    expect(botGroup(bot("a", "   "))).toBeNull();
    expect(
      botGroup({ name: "a", ui_meta: { "hermes-bots": { group: 42 as unknown as string } } }),
    ).toBeNull();
  });

  it("collapses whitespace and caps the length", () => {
    expect(normalizeGroup("  Notas   ativos ")).toBe("Notas ativos");
    expect(normalizeGroup("x".repeat(GROUP_MAX_LENGTH + 10))?.length).toBe(GROUP_MAX_LENGTH);
    expect(normalizeGroup("")).toBeNull();
    expect(normalizeGroup("   ")).toBeNull();
  });
});

describe("grouping the roster", () => {
  const roster = [
    bot("hermes"),
    bot("pesquisa", "Notas"),
    bot("birch", "Planos"),
    bot("cedar", "Planos"),
    bot("dev", "  "),
  ];
  const groupOf = (row: { name: string }) => botGroup(row as Parameters<typeof botGroup>[0]);

  it("puts ungrouped bots first, in roster order", () => {
    const grouped = groupRoster(roster, groupOf);
    expect(grouped.ungrouped.map((row) => row.name)).toEqual(["hermes", "dev"]);
  });

  it("orders sections alphabetically", () => {
    const grouped = groupRoster(roster, groupOf);
    expect(grouped.sections.map((section) => section.name)).toEqual(["Notas", "Planos"]);
    expect(grouped.sections[1]?.bots.map((row) => row.name)).toEqual(["birch", "cedar"]);
  });

  it("drops nothing from the roster and never repeats a bot", () => {
    const grouped = groupRoster(roster, groupOf);
    const seen = [...grouped.ungrouped, ...grouped.sections.flatMap((section) => section.bots)];
    expect(seen.map((row) => row.name).sort()).toEqual(roster.map((row) => row.name).sort());
  });

  it("has no sections when nobody is grouped", () => {
    const grouped = groupRoster([bot("a"), bot("b", "")], () => null);
    expect(grouped.sections).toEqual([]);
    expect(grouped.ungrouped).toHaveLength(2);
  });
});

describe("saving a group", () => {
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

  async function metaOf(name: string) {
    const listed = await client.request<{
      profiles: Array<{ name: string; ui_meta?: Record<string, Record<string, unknown>> }>;
    }>("profiles.list", { include_sessions: false });
    return listed.profiles.find((profile) => profile.name === name)?.ui_meta?.["hermes-bots"];
  }

  it("writes the group and keeps the color that was already there", async () => {
    expect(await saveBotGroup(client, "pesquisa", "Notas")).toBe("saved");
    const meta = await metaOf("pesquisa");
    expect(meta?.group).toBe("Notas");
    expect(meta?.color).toBe("#e06a1f");
  });

  it("clears the group without touching anything else", async () => {
    expect(await saveBotGroup(client, "pesquisa", null)).toBe("saved");
    const meta = await metaOf("pesquisa");
    expect(meta?.group).toBeUndefined();
    expect(meta?.color).toBe("#e06a1f");
  });

  it("normalizes what it stores", async () => {
    expect(await saveBotGroup(client, "pesquisa", "  Notas   ativos ")).toBe("saved");
    expect((await metaOf("pesquisa"))?.group).toBe("Notas ativos");
  });

  it("reports a profile the gateway does not have", async () => {
    expect(await saveBotGroup(client, "nao-existe", "Notas")).toBe("failed");
  });
});

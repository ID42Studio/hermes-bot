import { describe, expect, it } from "vitest";
import {
  ROOM_DOT_COLOR,
  ROOM_SHAPE_PATH,
  TRAY_RECENT_LIMIT,
  conversationsForOrder,
  nextRecentOrder,
  parseTrayTarget,
  readRecentOrder,
  storeRecentOrder,
  trayItemLabel,
  trayPublishKey,
  type TrayCandidate,
} from "./recent";

const shape = "M16 4H16Z";

const bots: TrayCandidate[] = [
  { id: "bot:alpha", title: "Alpha", color: "#2a3cc7", shape },
  { id: "bot:beta", title: "Beta", color: "#d64545", shape: "M4 4H4Z" },
  { id: "room:one", title: "Sala", color: ROOM_DOT_COLOR, shape: ROOM_SHAPE_PATH },
  { id: "bot:gamma", title: "Gamma", color: "#2f9e62", shape },
  { id: "bot:delta", title: "Delta", color: "#7a4db3", shape },
  { id: "bot:epsilon", title: "Epsilon", color: "#e06a1f", shape },
];

describe("recent tray conversations", () => {
  it("puts the focused conversation first and fills up to five from the sidebar", () => {
    const order = nextRecentOrder([], "room:one", bots);
    expect(order).toEqual(["room:one", "bot:alpha", "bot:beta", "bot:gamma", "bot:delta"]);
    expect(order).toHaveLength(TRAY_RECENT_LIMIT);
    const again = nextRecentOrder(order, "bot:epsilon", bots);
    expect(again[0]).toBe("bot:epsilon");
    expect(again).toHaveLength(TRAY_RECENT_LIMIT);
    expect(again).not.toContain("bot:delta");
  });

  it("drops a conversation that left the sidebar and keeps titles in sync", () => {
    const order = nextRecentOrder(["bot:missing", "bot:beta"], "bot:alpha", bots);
    expect(order[0]).toBe("bot:alpha");
    expect(order).not.toContain("bot:missing");
    const rows = conversationsForOrder(order, [
      { id: "bot:alpha", title: "Alpha renamed", color: "#2a3cc7", shape },
      { id: "bot:beta", title: "Beta", color: "#d64545", shape: "M4 4H4Z" },
    ]);
    expect(rows[0]).toEqual({
      id: "bot:alpha",
      title: "Alpha renamed",
      color: "#2a3cc7",
      shape,
    });
    expect(rows.some((row) => row.id === "room:one")).toBe(false);
  });

  it("remembers the order and ignores a broken store", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
    };
    expect(readRecentOrder(storage)).toEqual([]);
    storeRecentOrder(["bot:alpha", "room:one"], storage);
    expect(readRecentOrder(storage)).toEqual(["bot:alpha", "room:one"]);
    memory.set("hermes-bot.tray-recent", "{");
    expect(readRecentOrder(storage)).toEqual([]);
    memory.set("hermes-bot.tray-recent", JSON.stringify(["ok", "", 4, "x".repeat(200)]));
    expect(readRecentOrder(storage)).toEqual(["ok"]);
  });

  it("keeps the name as the label and republishes when the avatar changes", () => {
    expect(trayItemLabel("  Hermes   Bot  ")).toBe("Hermes Bot");
    expect(trayItemLabel("   ")).toBe("…");
    const long = trayItemLabel("A".repeat(50));
    expect(long.endsWith("…")).toBe(true);
    expect([...long].filter((ch) => ch === "A")).toHaveLength(40);
    const row = { id: "bot:atlas", title: "Atlas", color: "#2a3cc7", shape };
    const key = trayPublishKey("pt-BR", [row]);
    expect(trayPublishKey("pt-BR", [{ ...row, color: "#d64545" }])).not.toBe(key);
    expect(trayPublishKey("pt-BR", [{ ...row, shape: "M1 1" }])).not.toBe(key);
    expect(trayPublishKey("en", [row])).not.toBe(key);
    expect(ROOM_SHAPE_PATH.length).toBeGreaterThan(8);
  });

  it("reads a bot or room id", () => {
    expect(parseTrayTarget("bot:default")).toEqual({ kind: "bot", name: "default" });
    expect(parseTrayTarget("room:abc")).toEqual({ kind: "room", id: "abc" });
    expect(parseTrayTarget("bot:")).toBeNull();
    expect(parseTrayTarget("session:1")).toBeNull();
  });
});

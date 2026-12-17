import { afterEach, describe, expect, it } from "vitest";
import {
  activeConnection,
  adoptLegacyKeys,
  scopedKey,
  scopedKeyFor,
  setActiveConnection,
} from "./connection-scope";

function memory(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("connection scope", () => {
  afterEach(() => setActiveConnection("", null));

  it("keeps the old key names when no connection is active", () => {
    expect(activeConnection()).toBe("");
    expect(scopedKey("tray-recent")).toBe("hermes-bot.tray-recent");
  });

  it("prefixes keys with the active connection", () => {
    setActiveConnection("c_a", null);
    expect(scopedKey("recent-models")).toBe("hermes-bot.c_a.recent-models");
    setActiveConnection("c_b", null);
    expect(scopedKey("recent-models")).toBe("hermes-bot.c_b.recent-models");
  });

  it("hands old values to the first connection only", () => {
    const storage = memory({
      "hermes-bot.tray-recent": '["bot:alpha"]',
      "hermes-bot.failed-seen": '["job:1"]',
      "hermes-bot.theme": "dark",
    });
    setActiveConnection("c_a", storage);
    expect(storage.getItem("hermes-bot.c_a.tray-recent")).toBe('["bot:alpha"]');
    expect(storage.getItem("hermes-bot.c_a.failed-seen")).toBe('["job:1"]');
    expect(storage.getItem("hermes-bot.tray-recent")).toBeNull();
    expect(storage.getItem("hermes-bot.theme")).toBe("dark");

    setActiveConnection("c_b", storage);
    expect(storage.getItem("hermes-bot.c_b.tray-recent")).toBeNull();
  });

  it("never overwrites a value the connection already has", () => {
    const storage = memory({
      "hermes-bot.recent-models": '["old"]',
      [scopedKeyFor("c_a", "recent-models")]: '["new"]',
    });
    adoptLegacyKeys("c_a", storage);
    expect(storage.getItem("hermes-bot.c_a.recent-models")).toBe('["new"]');
    expect(storage.getItem("hermes-bot.recent-models")).toBeNull();
  });
});

describe("purgeConnection", () => {
  it("removes a connection's keys and its gateways', and nothing else", async () => {
    const { purgeConnection } = await import("./connection-scope");
    const data = new Map<string, string>([
      ["hermes-bot.a.tray-recent", "1"],
      ["hermes-bot.a@homelab.recent-models", "1"],
      ["hermes-bot.gateway-left.a", "{}"],
      ["hermes-bot.gateway-left.a@homelab", "{}"],
      ["hermes-bot.ab.tray-recent", "keep"],
      ["hermes-bot.gateway-left.ab", "keep"],
      ["hermes-bot.theme", "keep"],
    ]);
    const storage = {
      get length() {
        return data.size;
      },
      key: (index: number) => [...data.keys()][index] ?? null,
      removeItem: (key: string) => void data.delete(key),
    };
    purgeConnection("a", storage);
    expect([...data.keys()].sort()).toEqual([
      "hermes-bot.ab.tray-recent",
      "hermes-bot.gateway-left.ab",
      "hermes-bot.theme",
    ]);
  });
});

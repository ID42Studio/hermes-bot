import { describe, expect, it } from "vitest";
import {
  botMark,
  changedSince,
  marksKey,
  roomMark,
  saveLeftMarks,
  takeLeftMarks,
} from "./gateway-news";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("gateway news", () => {
  it("reads the marks of a gateway once", () => {
    const storage = memory();
    saveLeftMarks("conn-1@homelab", { bots: { atlas: botMark(3, "hi") }, rooms: {} }, storage);
    expect(storage.data.has(marksKey("conn-1@homelab"))).toBe(true);
    expect(takeLeftMarks("conn-1", storage)).toBeNull();
    expect(takeLeftMarks("conn-1@homelab", storage)?.bots).toEqual({ atlas: "3|hi" });
    expect(takeLeftMarks("conn-1@homelab", storage)).toBeNull();
  });

  it("keeps the host's own scope apart from an empty one", () => {
    expect(marksKey("")).toBe("hermes-bot.gateway-left.host");
  });

  it("names what moved and what is new, not what is gone or unknown", () => {
    const before = { a: botMark(2, "x"), b: botMark(5, "y"), gone: botMark(1, "z") };
    const now = { a: botMark(2, "x"), b: botMark(6, "later"), fresh: botMark(1, "hello"), c: "" };
    expect(changedSince(before, now)).toEqual(["b", "fresh"]);
    expect(changedSince({ r: roomMark(10) }, { r: roomMark(12) })).toEqual(["r"]);
  });

  it("ignores broken storage", () => {
    const storage = memory();
    storage.data.set(marksKey("x"), "{not json");
    expect(takeLeftMarks("x", storage)).toBeNull();
  });
});

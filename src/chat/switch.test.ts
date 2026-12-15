import { describe, expect, it } from "vitest";
import { beginSwap, commitSwap, emptySwap, eventMatches } from "./switch";

describe("conversation switch", () => {
  it("drops A's history when the user already moved to B", () => {
    const start = emptySwap<string>();
    const loadingA = beginSwap(start, "bot:A", undefined);
    expect(loadingA.items).toBeNull();
    const loadingB = beginSwap(loadingA, "bot:B", undefined);
    expect(loadingB.generation).toBe(loadingA.generation + 1);
    expect(commitSwap(loadingB, loadingA.generation, "bot:A", ["mensagem da A"])).toBeNull();
    expect(commitSwap(loadingB, loadingB.generation, "bot:B", ["mensagem da B"])?.items).toEqual([
      "mensagem da B",
    ]);
  });

  it("shows the cached transcript immediately and ignores another session's stream", () => {
    const cached = beginSwap(emptySwap<string>(), "bot:A", ["oi"]);
    expect(cached.items).toEqual(["oi"]);
    expect(eventMatches("session-b", "session-a")).toBe(false);
    expect(eventMatches("session-b", "session-b")).toBe(true);
    expect(eventMatches(null, "session-a")).toBe(false);
  });
});

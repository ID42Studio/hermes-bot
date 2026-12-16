import { describe, expect, it } from "vitest";
import type { ModelOption } from "../chat/native";
import {
  arrangeModelMenu,
  placeModelMenu,
  providerLabel,
  revealScrollDelta,
  readRecentModelIds,
  reasoningChoices,
  rememberRecentModel,
} from "./model-menu";

const labels = { current: "Current", recent: "Recent" };

function model(id: string, provider: string, extra: Partial<ModelOption> = {}): ModelOption {
  return {
    id,
    label: extra.label ?? id,
    provider,
    reasoning: extra.reasoning ?? ["low", "medium", "high"],
    supportsFast: extra.supportsFast ?? null,
  };
}

describe("model menu arrangement", () => {
  const catalog = [
    model("zeta", "ollama-cloud", { label: "Zeta" }),
    model("alpha", "ollama-cloud", { label: "Alpha" }),
    model("mock-model", "mock", { label: "Mock" }),
    model("other-model", "other", { label: "Other" }),
  ];

  it("pins the current model, lists recents, and groups the rest with the current provider first", () => {
    const { rows, options } = arrangeModelMenu({
      models: catalog,
      currentId: "mock-model",
      query: "",
      recentIds: ["other-model", "mock-model", "missing"],
      labels,
    });
    expect(rows.map((row) => (row.kind === "heading" ? row.label : row.model.id))).toEqual([
      "Current",
      "mock-model",
      "Recent",
      "other-model",
      "Ollama Cloud",
      "alpha",
      "zeta",
      "Other",
      "other-model",
    ]);
    expect(options[0]?.id).toBe("mock-model");
    expect(providerLabel("ollama-cloud")).toBe("Ollama Cloud");
    expect(providerLabel("custom-lab")).toBe("Custom Lab");
  });

  it("filters by name, id, or provider and hides the pinned sections while searching", () => {
    const named = arrangeModelMenu({
      models: catalog,
      currentId: "mock-model",
      query: "alp",
      recentIds: ["other-model"],
      labels,
    });
    expect(named.options.map((item) => item.id)).toEqual(["alpha"]);
    const byProvider = arrangeModelMenu({
      models: catalog,
      currentId: "mock-model",
      query: "ollama",
      recentIds: [],
      labels,
    });
    expect(byProvider.options.map((item) => item.id)).toEqual(["alpha", "zeta"]);
    const none = arrangeModelMenu({
      models: catalog,
      currentId: "mock-model",
      query: "nope",
      recentIds: [],
      labels,
    });
    expect(none.options).toEqual([]);
  });

  it("keeps a single provider as one sorted list", () => {
    const { rows } = arrangeModelMenu({
      models: [model("b", "mock", { label: "Bee" }), model("a", "mock", { label: "Aye" })],
      currentId: "b",
      query: "",
      recentIds: [],
      labels,
    });
    expect(rows.filter((row) => row.kind === "heading").map((row) => row.label)).toEqual([
      "Current",
    ]);
    expect(
      rows.flatMap((row) => (row.kind === "model" && !row.pinned ? [row.model.label] : [])),
    ).toEqual(["Aye"]);
  });

  it("remembers recent ids and offers reasoning only when there is a real choice", () => {
    const storage = new Map<string, string>();
    const box = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };
    expect(rememberRecentModel(box, "alpha")).toEqual(["alpha"]);
    expect(rememberRecentModel(box, "zeta")).toEqual(["zeta", "alpha"]);
    expect(rememberRecentModel(box, "zeta")).toEqual(["zeta", "alpha"]);
    expect(readRecentModelIds(box)).toEqual(["zeta", "alpha"]);
    expect(readRecentModelIds({ getItem: () => "not-json" })).toEqual([]);
    expect(reasoningChoices(["high", "low", "nope"])).toEqual(["low", "high"]);
    expect(reasoningChoices(["medium"])).toEqual([]);
    expect(reasoningChoices([])).toEqual([]);
  });

  it("clamps the popover to the viewport and flips above a chip near the bottom", () => {
    const below = placeModelMenu({
      anchor: { top: 40, right: 900, bottom: 72, left: 760 },
      viewport: { width: 1280, height: 800 },
    });
    expect(below.placement).toBe("below");
    expect(below.left + below.width).toBeLessThanOrEqual(1280);
    expect(below.top).toBeGreaterThan(72);

    const above = placeModelMenu({
      anchor: { top: 700, right: 40, bottom: 732, left: 8 },
      viewport: { width: 390, height: 760 },
      width: 340,
    });
    expect(above.placement).toBe("above");
    expect(above.left).toBeGreaterThanOrEqual(8);
    expect(above.bottom).toBeGreaterThan(0);
    expect(above.width).toBeLessThanOrEqual(390 - 16);
  });

  it("scrolls a chip row only far enough to reveal the selection", () => {
    const view = { left: 10, right: 350 };
    expect(revealScrollDelta(view, { left: 20, right: 80 })).toBe(0);
    expect(revealScrollDelta(view, { left: -40, right: 30 })).toBe(-50);
    expect(revealScrollDelta(view, { left: 300, right: 420 })).toBe(70);
  });
});

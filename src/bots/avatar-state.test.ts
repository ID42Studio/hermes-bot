import { describe, expect, it } from "vitest";
import { avatarRowText, avatarVisualState, strongerVisual } from "./avatar-state";

describe("avatar visual state", () => {
  it("ranks error above waiting, working, background, and idle", () => {
    expect(
      avatarVisualState({ failed: true, waiting: true, streaming: true, delegations: ["a"] }),
    ).toBe("error");
    expect(avatarVisualState({ status: "failed", streaming: true })).toBe("error");
    expect(avatarVisualState({ waiting: true, streaming: true, delegations: ["a"] })).toBe(
      "waiting",
    );
    expect(avatarVisualState({ status: "answer", delegations: ["a"] })).toBe("waiting");
    expect(avatarVisualState({ streaming: true, delegations: ["a"] })).toBe("working");
    expect(avatarVisualState({ status: "streaming" })).toBe("working");
    expect(avatarVisualState({ status: "working" })).toBe("working");
    expect(avatarVisualState({ delegations: ["rev"] })).toBe("background");
    expect(avatarVisualState({ delegations: [] })).toBe("idle");
    expect(avatarVisualState()).toBe("idle");
    expect(strongerVisual("background", "working")).toBe("working");
    expect(strongerVisual("error", "waiting")).toBe("error");
  });

  it("keeps the description for an idle bot and the last state once the gateway drops", () => {
    const description = "Notas do litoral";
    expect(
      avatarRowText({
        connected: true,
        visual: "idle",
        description,
        live: "Trabalhando nisso",
        lastState: "Último estado: disponível",
      }),
    ).toBe(description);
    expect(
      avatarRowText({
        connected: false,
        visual: "idle",
        description,
        live: "Trabalhando nisso",
        lastState: "Último estado: disponível",
      }),
    ).toBe(description);
    expect(
      avatarRowText({
        connected: true,
        visual: "working",
        description,
        live: "Trabalhando nisso",
        lastState: "Último estado: trabalhando",
      }),
    ).toBe("Trabalhando nisso");
    expect(
      avatarRowText({
        connected: false,
        visual: "working",
        description,
        live: "Trabalhando nisso",
        lastState: "Último estado: trabalhando",
      }),
    ).toBe("Último estado: trabalhando");
    expect(
      avatarRowText({
        connected: false,
        visual: "error",
        description,
        live: "Erro do bot",
        lastState: "Último estado: erro do bot",
      }),
    ).toBe("Último estado: erro do bot");
  });
});

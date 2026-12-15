import { describe, expect, it } from "vitest";
import { SLOW_AFTER_MS, actionErrorText } from "./pending-action";

describe("server action errors", () => {
  it("shows the thrown message", () => {
    expect(actionErrorText(new Error("Não foi possível criar este bot."), "fallback")).toBe(
      "Não foi possível criar este bot.",
    );
    expect(actionErrorText("sala recusada", "fallback")).toBe("sala recusada");
  });

  it("falls back when the failure has no text", () => {
    expect(actionErrorText(new Error("   "), "O servidor respondeu com um erro.")).toBe(
      "O servidor respondeu com um erro.",
    );
    expect(actionErrorText(undefined, "O servidor respondeu com um erro.")).toBe(
      "O servidor respondeu com um erro.",
    );
  });

  it("collapses whitespace so a multiline gateway error stays one line", () => {
    expect(actionErrorText(new Error("nome\n\ninválido"), "x")).toBe("nome inválido");
  });

  it("waits three seconds before describing a slow step", () => {
    expect(SLOW_AFTER_MS).toBe(3000);
  });
});

import { describe, expect, it } from "vitest";
import { accountSummary, generalSummary, nextSection } from "./settings-sections";

describe("settings sections", () => {
  it("goes back to the list from a section, and closes from the list", () => {
    expect(nextSection("general")).toBe("home");
    expect(nextSection("account")).toBe("home");
    expect(nextSection("gateway")).toBe("home");
    expect(nextSection("home")).toBe("close");
  });

  it("sums up each section on its row", () => {
    expect(generalSummary({ language: "Português (Brasil)", theme: "Claro" })).toBe(
      "Português (Brasil) · Claro",
    );
    expect(accountSummary({ connection: "Casa", who: "ada", host: "casa.example" })).toBe(
      "Casa · ada@casa.example",
    );
    expect(accountSummary({ who: "ada", host: "casa.example" })).toBe("ada@casa.example");
  });
});

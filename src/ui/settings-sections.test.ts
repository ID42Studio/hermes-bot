import { describe, expect, it } from "vitest";
import { aboutSummary, accountSummary, generalSummary, parentSection } from "./settings-sections";

describe("settings sections", () => {
  it("goes back to the list from a section, and closes from the list", () => {
    expect(parentSection("general")).toBe("home");
    expect(parentSection("account")).toBe("home");
    expect(parentSection("gateway")).toBe("home");
    expect(parentSection("about")).toBe("home");
    expect(parentSection("agent")).toBe("home");
    expect(parentSection("shortcuts")).toBe("general");
    expect(parentSection("home")).toBe("close");
  });

  it("sums up each section on its row", () => {
    expect(generalSummary({ language: "Português (Brasil)", theme: "Claro" })).toBe(
      "Português (Brasil) · Claro",
    );
    expect(accountSummary({ connection: "Casa", who: "ada", host: "casa.example" })).toBe(
      "Casa · ada@casa.example",
    );
    expect(accountSummary({ who: "ada", host: "casa.example" })).toBe("ada@casa.example");
    expect(aboutSummary({ version: "Version 0.16.0" })).toBe("Version 0.16.0");
    expect(aboutSummary({ version: "Version 0.16.0", available: "0.16.1 available" })).toBe(
      "Version 0.16.0 · 0.16.1 available",
    );
  });
});

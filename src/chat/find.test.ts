import { describe, expect, it } from "vitest";
import { findMatches, stepMatch } from "./find";

describe("conversation search", () => {
  it("matches without case or accents", () => {
    expect(findMatches(["Relatório final", "outro", "RELATORIO"], "relatorio")).toEqual([0, 2]);
    expect(findMatches(["a"], "  ")).toEqual([]);
  });

  it("starts at the newest hit and wraps around", () => {
    expect(stepMatch(-1, 3, 1)).toBe(2);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});

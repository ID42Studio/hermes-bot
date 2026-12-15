import { describe, expect, it } from "vitest";
import { groupLibraryFiles, selectLibraryFiles } from "./library";

const now = new Date(2026, 5, 15, 12).getTime();
const day = 24 * 60 * 60 * 1000;

const files = [
  { name: "notas.md", kind: "text" as const, at: now },
  { name: "atlas.svg", kind: "image" as const, at: now - 2 * day },
  { name: "old.pdf", kind: "pdf" as const, at: now - 20 * day },
];

describe("library files", () => {
  it("filters by name and by media or files", () => {
    expect(selectLibraryFiles(files, "notas", "all").map((file) => file.name)).toEqual([
      "notas.md",
    ]);
    expect(selectLibraryFiles(files, "", "media").map((file) => file.name)).toEqual(["atlas.svg"]);
    expect(selectLibraryFiles(files, "", "files").map((file) => file.name)).toEqual([
      "notas.md",
      "old.pdf",
    ]);
  });

  it("groups files into today, this week, and older", () => {
    expect(groupLibraryFiles(files, now).map((group) => group.bucket)).toEqual([
      "today",
      "week",
      "older",
    ]);
  });
});

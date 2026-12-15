import { describe, expect, it } from "vitest";
import { directiveProse, isHtmlFile, splitDirectives } from "./directives";

const landing = "/home/hermes/.hermes/profiles/teste123/cache/scratch/marca-landing.html";

describe("transcript directives", () => {
  it("parses quoted and unquoted attributes and drops the line from the prose", () => {
    const quoted = splitDirectives(`Hello\n::preview{file="${landing}"}\nDone`);
    expect(quoted).toEqual([
      { kind: "text", text: "Hello\n" },
      { kind: "directive", directive: { name: "preview", attrs: { file: landing } } },
      { kind: "text", text: "\nDone" },
    ]);
    expect(directiveProse(quoted)).toBe("Hello\n\nDone");
    expect(directiveProse(quoted)).not.toContain("::preview");

    const unquoted = splitDirectives("::preview{file=demo.html theme=light}");
    expect(unquoted).toEqual([
      {
        kind: "directive",
        directive: { name: "preview", attrs: { file: "demo.html", theme: "light" } },
      },
    ]);
    expect(directiveProse(unquoted)).toBe("");
  });

  it("hides a partial directive while the line is still streaming", () => {
    const partial = splitDirectives('Sure.\n::preview{file="/tmp/marca');
    expect(partial).toEqual([{ kind: "text", text: "Sure.\n" }]);
    expect(directiveProse(partial)).not.toContain("::");
  });

  it("keeps an unknown name out of the prose and ignores std::vector", () => {
    const unknown = splitDirectives("See\n::widget{kind=chart}\nstd::vector<int> stays");
    expect(unknown.find((block) => block.kind === "directive")).toEqual({
      kind: "directive",
      directive: { name: "widget", attrs: { kind: "chart" } },
    });
    expect(directiveProse(unknown)).toContain("std::vector<int> stays");
    expect(directiveProse(unknown)).not.toContain("::widget");
  });

  it("leaves directives inside fenced code as text", () => {
    const fenced = splitDirectives("```\n::preview{file=demo.html}\n```\nAfter");
    expect(fenced.every((block) => block.kind === "text")).toBe(true);
    expect(directiveProse(fenced)).toContain("::preview{file=demo.html}");
  });

  it("treats html and xhtml as live previews", () => {
    expect(isHtmlFile(landing)).toBe(true);
    expect(isHtmlFile("notes.xhtml")).toBe(true);
    expect(isHtmlFile("notes.md")).toBe(false);
  });
});

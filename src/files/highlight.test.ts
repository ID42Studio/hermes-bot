import { describe, expect, it } from "vitest";
import { highlightKindFor, highlightLines } from "./highlight";

describe("code highlight", () => {
  it("picks a highlighter from the file name", () => {
    expect(highlightKindFor("page.html")).toBe("html");
    expect(highlightKindFor("feed.xml")).toBe("html");
    expect(highlightKindFor("notas.md")).toBe("markdown");
    expect(highlightKindFor("estimate.py")).toBe("code");
    expect(highlightKindFor("rows.csv")).toBe("plain");
    expect(highlightKindFor("run.log")).toBe("plain");
    expect(highlightKindFor("notes.txt")).toBe("plain");
  });

  it("escapes markup and colors keywords, strings, and comments per line", () => {
    const lines = highlightLines(
      'def lasts(hours):\n    return "<b>full day</b>"\n',
      "code",
      "estimate.py",
    );
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("tok-tag");
    expect(lines[0]).toContain("def");
    expect(lines[1]).not.toContain("<b>");
    expect(lines[1]).toContain("&lt;b&gt;");
    expect(lines[1]).toContain("tok-str");
    const comment = highlightLines("# keep the estimate\nprint(1)", "code", "estimate.py");
    expect(comment[0]).toContain("tok-com");
    expect(comment[1]).toContain("tok-attr");
  });
});

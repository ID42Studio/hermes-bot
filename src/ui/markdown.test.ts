import { describe, expect, it } from "vitest";
import { tableOverflow, wrapTables } from "./markdown";

describe("markdown tables", () => {
  it("wraps each table in a scroller and gives cells a width cap", () => {
    const html = wrapTables(
      "<p>Antes</p><table><tr><th>A</th><td>longo</td></tr></table><p>Depois</p>",
    );
    expect(html).toContain('<div class="table-frame"><div class="table-scroll"><table>');
    expect(html).toContain('<th><div class="cell">A</div></th>');
    expect(html).toContain('<td><div class="cell">longo</div></td>');
    expect(html.startsWith("<p>Antes</p>")).toBe(true);
    expect(html.endsWith("<p>Depois</p>")).toBe(true);
  });

  it("wraps two tables separately and leaves a long word in a paragraph alone", () => {
    const html = wrapTables(
      "<p>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</p><table><tr><td>1</td></tr></table><table><tr><td>2</td></tr></table>",
    );
    expect(html.match(/table-scroll/g)?.length).toBe(2);
    expect(html).toContain("<p>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</p>");
  });

  it("marks a fade on the edges that still hide columns", () => {
    expect(tableOverflow(0, 400, 400)).toBe("none");
    expect(tableOverflow(0, 800, 400)).toBe("end");
    expect(tableOverflow(400, 800, 400)).toBe("start");
    expect(tableOverflow(120, 800, 400)).toBe("both");
  });
});

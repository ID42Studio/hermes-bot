import { describe, expect, it } from "vitest";
import { viewerControls, viewerKind, viewerTitle } from "./viewer-select";

describe("viewer selection", () => {
  it("picks one viewer for each attachment type", () => {
    expect(viewerKind("page.html")).toBe("html");
    expect(viewerKind("page.htm")).toBe("html");
    expect(viewerKind("notes.md")).toBe("markdown");
    expect(viewerKind("notes.markdown")).toBe("markdown");
    expect(viewerKind("notebooks.pdf")).toBe("pdf");
    expect(viewerKind("atlas.png")).toBe("image");
    expect(viewerKind("atlas.jpg")).toBe("image");
    expect(viewerKind("atlas.jpeg")).toBe("image");
    expect(viewerKind("atlas.gif")).toBe("image");
    expect(viewerKind("atlas.webp")).toBe("image");
    expect(viewerKind("atlas.svg")).toBe("image");
    for (const name of [
      "data.xml",
      "data.json",
      "app.py",
      "app.js",
      "app.ts",
      "app.tsx",
      "theme.css",
      "query.sql",
      "rows.csv",
      "notes.txt",
      "run.log",
    ]) {
      expect(viewerKind(name)).toBe("code");
    }
    expect(viewerKind("bundle.zip")).toBe("unknown");
    expect(viewerKind("sheet.xlsx")).toBe("unknown");
    expect(viewerKind("no-extension")).toBe("unknown");
  });

  it("chooses the bar controls for that viewer", () => {
    expect(viewerControls("html")).toEqual({ viewCode: true, zoom: true });
    expect(viewerControls("markdown")).toEqual({ viewCode: true, zoom: true });
    expect(viewerControls("pdf")).toEqual({ viewCode: false, zoom: true });
    expect(viewerControls("image")).toEqual({ viewCode: false, zoom: true });
    expect(viewerControls("code")).toEqual({ viewCode: false, zoom: false });
    expect(viewerControls("unknown")).toEqual({ viewCode: false, zoom: false });
  });

  it("uses the document title for HTML and the filename for everything else", () => {
    expect(viewerTitle("html", "comparativo.html", "Comparativo de notebooks")).toBe(
      "Comparativo de notebooks",
    );
    expect(viewerTitle("html", "page.html", "  ")).toBe("page.html");
    expect(viewerTitle("image", "atlas.svg", "Atlas")).toBe("atlas.svg");
    expect(viewerTitle("markdown", "notas.md", "Field notes")).toBe("notas.md");
    expect(viewerTitle("code", "estimate.py")).toBe("estimate.py");
    expect(viewerTitle("unknown", "bundle.zip")).toBe("bundle.zip");
  });
});

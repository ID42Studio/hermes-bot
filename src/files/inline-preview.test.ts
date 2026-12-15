import { describe, expect, it } from "vitest";
import {
  DOCUMENT_BASE_CSS,
  INLINE_PREVIEW_CSS,
  previewSummary,
  scriptJson,
  withMeasure,
} from "./inline-preview";

describe("inline preview layout", () => {
  it("reads a title and excerpt without scripts or tags", () => {
    const html = `<!doctype html><html><head><title>Notebooks &amp; viagens</title>
      <script>alert("x")</script><style>body{color:red}</style></head>
      <body><h1>Ignored when a title exists</h1><p>Mesmo peso: 1,1 kg.</p></body></html>`;
    const summary = previewSummary(html, "comparativo.html");
    expect(summary.title).toBe("Notebooks & viagens");
    expect(summary.excerpt).toContain("Mesmo peso");
    expect(summary.excerpt).not.toContain("alert");
    const withTable = previewSummary(
      "<p>Intro only.</p><table><tr><td>Should stay out</td></tr></table>",
      "nota.html",
    );
    expect(withTable.excerpt).toBe("Intro only.");
    expect(withTable.excerpt).not.toContain("Should stay out");
    expect(summary.excerpt).not.toContain("<p>");
    expect(summary.excerpt).not.toContain("color:red");
  });

  it("falls back to the file name and clips a long excerpt", () => {
    const html = `<p>${"palavra ".repeat(80)}</p>`;
    const summary = previewSummary(html, "notas.html");
    expect(summary.title).toBe("notas.html");
    expect(summary.excerpt.endsWith("…")).toBe(true);
    expect(summary.excerpt.length).toBeLessThanOrEqual(280);
  });

  it("injects the fit script before the closing body", () => {
    const html = withMeasure("<html><body><p>Hi</p></body></html>", "tok");
    expect(html.indexOf("hermes-table-scroll")).toBeGreaterThan(0);
    expect(html.indexOf("hermesFit")).toBeGreaterThan(0);
    expect(html.indexOf("</body>")).toBeGreaterThan(html.indexOf("hermes-table-scroll"));
    expect(html).toContain(INLINE_PREVIEW_CSS.slice(0, 24));
    expect(html).toContain("hermes-table-frame");
    expect(html).toContain("data-overflow");
    expect(html).toContain("position:sticky");
    expect(html).toContain('"tok"');
    expect(html).not.toContain("allow-same-origin");
  });

  it("puts a neutral type base ahead of the document's own rules", () => {
    const html = withMeasure(
      "<html><head><style>h1{color:#0b6e4f} body{font-weight:600}</style></head><body><p>Hi</p></body></html>",
      "tok",
    );
    const baseAt = html.indexOf("data-hermes-base");
    const authorAt = html.indexOf("color:#0b6e4f");
    expect(baseAt).toBeGreaterThan(0);
    expect(authorAt).toBeGreaterThan(baseAt);
    expect(html).toContain(DOCUMENT_BASE_CSS);
    expect(DOCUMENT_BASE_CSS).toContain("font-weight:400");
    expect(DOCUMENT_BASE_CSS).toContain("line-height:1.5");
    expect(DOCUMENT_BASE_CSS).toContain("ui-sans-serif");
    expect(DOCUMENT_BASE_CSS).toContain(":where(h1,h2,h3,h4,h5,h6,th,strong,b){font-weight:700}");
    expect(DOCUMENT_BASE_CSS).toContain(":where(p,li,blockquote){max-width:68ch}");
    expect(DOCUMENT_BASE_CSS).not.toMatch(/(^|[{;])color\s*:/);
    expect(DOCUMENT_BASE_CSS).not.toContain("background");
    expect(DOCUMENT_BASE_CSS).not.toContain("!important");
    expect(html).toContain("font-weight:600");
  });
});

describe("inline preview script data", () => {
  it("keeps the summary clear of scripts whose end tag has spaces", () => {
    const html =
      "<title>Nota</title><body><p>Texto</p><script>secret()</script ><noscript>n</noscript >fim</body>";
    const summary = previewSummary(html, "a.html");
    expect(summary.excerpt).toBe("Texto fim");
  });

  it("escapes values that would close the inline script", () => {
    const value = "</script><script>alert(1)</script><!-- & \u2028";
    const json = scriptJson(value);
    expect(json).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(json)).toBe(value);
  });

  it("puts an escaped token in the measure script", () => {
    const out = withMeasure("<p>x</p>", "</script><b>");
    expect(out).not.toContain("</script><b>");
    expect(out.match(/<\/script>/g)?.length).toBe(1);
  });
});

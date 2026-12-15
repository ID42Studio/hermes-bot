import { describe, expect, it } from "vitest";
import { highlightSource } from "./highlight";
import {
  HTML_CSP,
  HTML_SANDBOX,
  buildSrcdoc,
  classifyPreviewHref,
  collectRelativeRefs,
  htmlPreviewFrame,
  loadHtmlPreview,
  previewExternalUrl,
  resolveSibling,
  type HtmlAsset,
} from "./html-preview";

const file = "/home/hermes/.hermes/profiles/ceo/cache/scratch/index.html";
const dir = "/home/hermes/.hermes/profiles/ceo/cache/scratch";

function asset(text: string, mime: string): HtmlAsset {
  return { mime, bytes: new TextEncoder().encode(text) };
}

describe("html preview sandbox", () => {
  it("allows scripts, forms and popups without same-origin or top navigation", () => {
    const flags = HTML_SANDBOX.split(/\s+/);
    expect(flags).toEqual(["allow-scripts", "allow-forms", "allow-popups"]);
    expect(HTML_SANDBOX).not.toContain("allow-same-origin");
    expect(HTML_SANDBOX).not.toContain("allow-top-navigation");
    expect(HTML_SANDBOX).not.toContain("allow-popups-to-escape-sandbox");
    expect(HTML_CSP).toContain("default-src 'none'");
    expect(HTML_CSP).toContain("connect-src 'none'");
    expect(HTML_CSP).toContain("form-action 'none'");
    expect(HTML_CSP).toContain("base-uri 'none'");
  });

  it("resolves siblings and subpaths, and refuses to leave the directory", () => {
    expect(resolveSibling(file, "landing.css")).toBe(`${dir}/landing.css`);
    expect(resolveSibling(file, "./assets/hero.png")).toBe(`${dir}/assets/hero.png`);
    expect(resolveSibling(file, "assets/../landing.css")).toBe(`${dir}/landing.css`);
    expect(resolveSibling(file, "landing.css?v=2")).toBe(`${dir}/landing.css`);
    expect(resolveSibling(file, "../secret.css")).toBeNull();
    expect(resolveSibling(file, "/etc/passwd")).toBeNull();
    expect(resolveSibling(file, "https://cdn.example/app.js")).toBeNull();
    expect(resolveSibling(file, "//cdn.example/app.js")).toBeNull();
    expect(resolveSibling(file, "javascript:alert(1)")).toBeNull();
    expect(resolveSibling(file, "data:text/html,hi")).toBeNull();
    expect(resolveSibling(file, "#top")).toBeNull();
    expect(resolveSibling(file, "mailto:a@b.c")).toBeNull();
  });

  it("inlines same-directory css, js and images and lists what it could not embed", () => {
    const html = [
      "<!doctype html><html><head>",
      '<link rel="stylesheet" href="landing.css">',
      '<link rel="stylesheet" href="../secret.css">',
      '<script src="https://cdn.example/app.js"></script>',
      "</head><body>",
      "<h1>Página do Hermes</h1>",
      '<img src="./hero.png" alt="">',
      '<script src="landing.js"></script>',
      "</body></html>",
    ].join("");
    const collected = collectRelativeRefs(html, file);
    expect(collected.fetch).toEqual([`${dir}/landing.css`, `${dir}/landing.js`, `${dir}/hero.png`]);
    expect(collected.fetch.some((path) => path.includes("..") || path.startsWith("http"))).toBe(
      false,
    );
    expect(collected.missing).toContain("../secret.css");

    const assets = new Map<string, HtmlAsset>([
      [`${dir}/landing.css`, asset("h1{color:#2a3cc7} body{background:url(mark.png)}", "text/css")],
      [`${dir}/mark.png`, asset("png", "image/png")],
      [
        `${dir}/landing.js`,
        asset("var end = '</script><script>alert(1)</script>';", "text/javascript"),
      ],
      [`${dir}/hero.png`, asset("img", "image/png")],
    ]);
    const built = buildSrcdoc(html, file, assets);
    expect(built.srcdoc).toContain("Content-Security-Policy");
    expect(built.srcdoc).toContain(HTML_CSP);
    expect(built.srcdoc).toContain("hermes-html-preview");
    expect(built.srcdoc).toContain("Página do Hermes");
    expect(built.srcdoc).toContain("color:#2a3cc7");
    expect(built.srcdoc).toContain("data:image/png;base64,");
    expect(built.srcdoc).not.toContain('src="https://cdn.example/app.js"></script><script');
    expect(built.srcdoc).toContain("https://cdn.example/app.js");
    expect(built.srcdoc).toContain("<\\/script>");
    expect(built.srcdoc).not.toMatch(/<script>alert\(1\)<\/script>/);
    expect(built.missing).toContain("../secret.css");
    expect(built.missing.some((ref) => ref.startsWith("http"))).toBe(false);
  });

  it("fetches only resolved siblings through the provided loader", async () => {
    const html =
      '<link rel="stylesheet" href="landing.css"><img src="../hero.png"><img src="hero.png">';
    const calls: string[] = [];
    const built = await loadHtmlPreview(html, file, async (path) => {
      calls.push(path);
      if (path.endsWith(".css")) return asset("h1{color:#2a3cc7}", "text/css");
      return null;
    });
    expect(calls).toEqual([`${dir}/landing.css`, `${dir}/hero.png`]);
    expect(calls.every((path) => !path.split("/").includes(".."))).toBe(true);
    expect(built.srcdoc).toContain("color:#2a3cc7");
    expect(built.missing.length).toBeGreaterThan(0);
  });

  it("scrolls hash anchors inside the frame and does not treat them as navigation", () => {
    expect(classifyPreviewHref("#servicos")).toEqual({ kind: "scroll", id: "servicos" });
    expect(classifyPreviewHref("#processo")).toEqual({ kind: "scroll", id: "processo" });
    expect(classifyPreviewHref("index.html#servicos")).toEqual({ kind: "scroll", id: "servicos" });
    expect(classifyPreviewHref("#")).toEqual({ kind: "scroll", id: "" });
    expect(previewExternalUrl("#servicos")).toBeNull();
    const built = buildSrcdoc(
      '<a href="#servicos">Serviços</a><a href="#processo">Processo</a>',
      file,
      new Map(),
    );
    expect(built.srcdoc).toContain("scrollIntoView");
    expect(built.srcdoc).toContain("preventDefault");
    expect(built.srcdoc).toContain("hermes-scroll:");
    expect(built.srcdoc).not.toContain("allow-same-origin");
    expect(built.srcdoc).not.toContain("location.hash");
  });

  it("opens only http, https and mailto, and keeps relative files inside the preview", () => {
    expect(classifyPreviewHref("https://example.com/docs")).toEqual({
      kind: "open",
      href: "https://example.com/docs",
    });
    expect(previewExternalUrl("http://example.com/a")).toBe("http://example.com/a");
    expect(previewExternalUrl("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(previewExternalUrl("javascript:alert(1)")).toBeNull();
    expect(previewExternalUrl("data:text/html,hi")).toBeNull();
    expect(previewExternalUrl("file:///etc/passwd")).toBeNull();
    expect(previewExternalUrl("//evil.example/phish")).toBeNull();
    expect(classifyPreviewHref("contato.html")).toEqual({ kind: "local" });
    expect(classifyPreviewHref("./outro.html")).toEqual({ kind: "local" });
    const built = buildSrcdoc(
      '<a href="https://example.com">Docs</a><form action="send.html"></form>',
      file,
      new Map(),
    );
    expect(built.srcdoc).toContain("mailto:");
    expect(built.srcdoc).toContain('kind: "open"');
    expect(built.srcdoc).toContain("This file does not open in this preview.");
    expect(built.srcdoc).toContain("This form is not submitted in this preview.");
    expect(built.srcdoc).toContain('addEventListener("submit"');
  });

  it("fills the modal height on desktop, tablet and phone", () => {
    expect(htmlPreviewFrame("desktop")).toEqual({ width: "100%", height: "100%" });
    expect(htmlPreviewFrame("tablet")).toEqual({ width: "768px", height: "100%" });
    expect(htmlPreviewFrame("mobile")).toEqual({ width: "390px", height: "100%" });
    for (const device of ["desktop", "tablet", "mobile"] as const) {
      expect(htmlPreviewFrame(device).height).toBe("100%");
    }
  });
});

describe("source highlight", () => {
  it("escapes markup before coloring it", () => {
    const html = highlightSource('<script>alert(1)</script><h1 class="t">Oi</h1>', "html");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<h1");
    expect(html).toContain("tok-tag");
    expect(html).toContain("tok-str");
    expect(html).toContain("&lt;");
    expect(html).toContain(">script</span>");
    const markdown = highlightSource("# Título\n`<img onerror=alert(1)>`", "markdown");
    expect(markdown).not.toContain("<img");
    expect(markdown).toContain("tok-tag");
    expect(markdown).toContain("&lt;img onerror=alert(1)&gt;");
  });
});

describe("html preview script inlining", () => {
  it("inlines a script whose end tag has a space", () => {
    const assets = new Map([[`${dir}/app.js`, asset("window.ok = 1;", "text/javascript")]]);
    const html =
      '<html><head></head><body><script src="app.js"></script ><p>depois</p></body></html>';
    const built = buildSrcdoc(html, file, assets);
    expect(built.srcdoc).toContain("<script>window.ok = 1;</script>");
    expect(built.srcdoc).toContain("<p>depois</p>");
    expect(built.missing).toEqual([]);
  });
});

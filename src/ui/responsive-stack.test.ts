import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** z-index values declared on an exact selector, ignoring rules that omit one. */
function zIndex(css: string, selector: string): number[] {
  const found: number[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const prelude = match[1].replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = prelude
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (!selectors.includes(selector)) continue;
    const value = match[2].match(/z-index:\s*(\d+)/);
    if (value) found.push(Number(value[1]));
  }
  return found;
}

describe("phone document stacking", () => {
  const css = readFileSync(new URL("./styles/responsive.css", import.meta.url), "utf8");

  it("paints the preview above the full-screen side panel", () => {
    const narrowPreview = zIndex(css, ".document-panel");
    const narrowPanel = zIndex(css, ".side-panel");
    expect(narrowPreview.length).toBeGreaterThan(0);
    expect(narrowPanel.length).toBeGreaterThan(0);
    expect(Math.min(...narrowPreview)).toBeGreaterThan(Math.max(...narrowPanel));

    const phonePreview = zIndex(css, "html.phone-app .document-panel");
    const phonePanel = zIndex(css, "html.phone-app .side-panel");
    expect(phonePreview.length).toBeGreaterThan(0);
    expect(phonePanel.length).toBeGreaterThan(0);
    expect(Math.min(...phonePreview)).toBeGreaterThan(Math.max(...phonePanel));
  });
});

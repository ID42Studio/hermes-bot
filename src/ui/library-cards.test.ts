import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("library file cards", () => {
  const panel = readFileSync(new URL("./styles/side-panel.css", import.meta.url), "utf8");
  const cards = readFileSync(new URL("./styles/file-card.css", import.meta.url), "utf8");

  it("lets the library track shrink to the panel", () => {
    expect(panel).toMatch(/\.library-pane\s*\{[^}]*min-width:\s*0;/s);
    expect(panel).toMatch(/\.library-group\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/s);
    expect(panel).toMatch(/\.library-group > \*\s*\{[^}]*min-width:\s*0;/s);
  });

  it("keeps a library card inside its track and leaves chat cards capped at 420px", () => {
    expect(cards).toMatch(/\.file-card\s*\{[^}]*max-width:\s*420px;/s);
    expect(cards).toMatch(
      /\.library-pane \.file-card\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*min\(420px,\s*100%\);[^}]*min-width:\s*0;/s,
    );
  });
});

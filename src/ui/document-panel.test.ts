import { describe, expect, it } from "vitest";
import type { LoadedFile } from "../files/load";
import {
  assistantExcerpt,
  conversationScope,
  fileTypeLabel,
  latestAssistantExcerpt,
  reduceDocumentPanel,
  stepZoom,
  type OpenDocument,
  type PanelState,
} from "./document-panel";

const loaded: LoadedFile = {
  name: "comparativo.html",
  mime: "text/html",
  size: 1200,
  bytes: new Uint8Array(),
};

const doc: OpenDocument = {
  key: "/tmp/comparativo.html",
  title: "Comparativo de notebooks",
  name: "comparativo.html",
  size: 1200,
  kind: "html",
  source: "<h1>Notebooks</h1>",
  srcdoc: "<h1>Notebooks</h1>",
  loaded,
  status: "ready",
};

function opened(): PanelState {
  return reduceDocumentPanel({ scope: "bot\0ceo\0\0s-1", doc: null }, { type: "open", doc });
}

describe("document panel", () => {
  it("opens over the current conversation and closes on demand", () => {
    const state = opened();
    expect(state.doc?.title).toBe("Comparativo de notebooks");
    expect(reduceDocumentPanel(state, { type: "close" }).doc).toBeNull();
  });

  it("closes when the bot or conversation changes and stays for the same one", () => {
    const state = opened();
    const same = conversationScope({
      surface: "bot",
      profile: "ceo",
      roomId: null,
      sessionId: "s-1",
    });
    expect(reduceDocumentPanel(state, { type: "scope", scope: same }).doc?.key).toBe(doc.key);
    const next = conversationScope({
      surface: "bot",
      profile: "writer",
      roomId: null,
      sessionId: "s-2",
    });
    expect(reduceDocumentPanel(state, { type: "scope", scope: next }).doc).toBeNull();
    expect(reduceDocumentPanel(state, { type: "scope", scope: next }).scope).toBe(next);
  });

  it("steps zoom and keeps it inside the reading range", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    expect(stepZoom(2, 1)).toBe(2);
  });

  it("labels the file type and keeps the latest reply as plain text", () => {
    expect(fileTypeLabel("notes/comparativo.html")).toBe("HTML");
    expect(fileTypeLabel("page")).toBe("HTML");
    const excerpt = latestAssistantExcerpt([
      { kind: "message", role: "user", text: "compare them" },
      {
        kind: "message",
        role: "assistant",
        text: "Here is the page.\n\n::preview{file=/tmp/comparativo.html}\n\nMEDIA:/tmp/atlas.svg\n\n**Atlas** leads.",
      },
      { kind: "message", role: "assistant", text: "   ", notice: true },
    ]);
    expect(excerpt).toContain("Atlas");
    expect(excerpt).not.toContain("::preview");
    expect(excerpt).not.toContain("MEDIA:");
    expect(excerpt).not.toContain("**");
  });
});

describe("assistant excerpt markup", () => {
  it("drops script and style blocks whose end tag has spaces or attributes", () => {
    const text =
      'Antes <script>alert("x")</script >meio<style>p{}</style\n> depois <script>x()</script foo="bar">fim';
    expect(assistantExcerpt(text)).toBe("Antes meio depois fim");
  });
});

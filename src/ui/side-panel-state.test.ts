import { describe, expect, it } from "vitest";
import {
  readSidePanelOpen,
  readSidePanelTab,
  resolveSideTab,
  sideTabs,
  storeSidePanel,
} from "./side-panel-state";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("side panel memory", () => {
  it("starts closed on Activity", () => {
    const storage = memory();
    expect(readSidePanelOpen(storage)).toBe(false);
    expect(readSidePanelTab(storage)).toBe("activity");
  });

  it("remembers open and the last pane", () => {
    const storage = memory();
    storeSidePanel(true, "library", storage);
    expect(readSidePanelOpen(storage)).toBe(true);
    expect(readSidePanelTab(storage)).toBe("library");
    storeSidePanel(false, "activity", storage);
    expect(readSidePanelOpen(storage)).toBe(false);
    expect(readSidePanelTab(storage)).toBe("activity");
  });

  it("folds the old tab names into the two panes", () => {
    const storage = memory();
    storage.setItem("hermes.sidePanel.tab", "files");
    expect(readSidePanelTab(storage)).toBe("library");
    storage.setItem("hermes.sidePanel.tab", "tasks");
    expect(readSidePanelTab(storage)).toBe("activity");
    storage.setItem("hermes.sidePanel.tab", "nope");
    expect(readSidePanelTab(storage)).toBe("activity");
  });

  it("uses the same panes in a room and in a chat", () => {
    expect(resolveSideTab("room", "library")).toBe("library");
    expect(resolveSideTab("room", "activity")).toBe("activity");
    expect(resolveSideTab("bot", "library")).toBe("library");
  });

  it("shows Memory only in a bot chat and remembers it", () => {
    expect(sideTabs("bot")).toEqual(["activity", "library", "memory"]);
    expect(sideTabs("room")).toEqual(["activity", "library"]);
    expect(resolveSideTab("bot", "memory")).toBe("memory");
    expect(resolveSideTab("room", "memory")).toBe("activity");
    const storage = memory();
    storeSidePanel(true, "memory", storage);
    expect(readSidePanelTab(storage)).toBe("memory");
  });
});

/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { MemoryApi, MemoryEntry } from "../bots/memory";
import { MemoryPane } from "./memory-pane";
import { installOverlayEscape, resetOverlayState, useOverlay } from "./overlays";

/** The side panel around the tab: Escape closes it unless something above it takes the key. */
function Panel(props: { api: MemoryApi; onClose: () => void }) {
  useOverlay("tasks", true, props.onClose);
  return <MemoryPane t={t} api={props.api} />;
}

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

describe("Memory tab", () => {
  let host: HTMLDivElement;
  let root: Root;
  let entries: MemoryEntry[];
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (element: HTMLElement | null) => act(async () => element!.click());

  function makeApi(overrides: Partial<MemoryApi> = {}): MemoryApi {
    return {
      load: vi.fn(async () => ({ entries: [...entries], provider: "" })),
      read: vi.fn(async () => "Long note\nThe whole text."),
      remove: vi.fn(async (id: string) => {
        entries = entries.filter((entry) => entry.id !== id);
      }),
      edit: vi.fn(async (id: string, content: string) => {
        entries = entries.map((entry) =>
          entry.id === id
            ? { ...entry, body: content, title: content.split("\n")[0] ?? "", truncated: false }
            : entry,
        );
      }),
      reset: vi.fn(async () => {
        entries = [];
      }),
      ...overrides,
    };
  }

  async function render(api: MemoryApi) {
    await act(async () => root.render(<MemoryPane t={t} api={api} />));
  }

  beforeEach(() => {
    resetOverlayState();
    installOverlayEscape();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    entries = [
      {
        id: "memory:memory:0:a",
        source: "memory",
        title: "Long note",
        body: "Long note\nThe start",
        truncated: true,
      },
      {
        id: "memory:profile:1:b",
        source: "profile",
        title: "Name: Ada",
        body: "Name: Ada\nShort answers.",
        truncated: false,
      },
    ];
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows about-you first, then the bot's notes", async () => {
    await render(makeApi());
    const sections = [...host.querySelectorAll("[data-testid^='memory-section-']")];
    expect(sections.map((section) => section.getAttribute("data-testid"))).toEqual([
      "memory-section-profile",
      "memory-section-memory",
    ]);
    expect(find("memory-section-profile")!.textContent).toContain("Name: Ada");
    expect(find("memory-section-profile")!.textContent).toContain("Short answers.");
  });

  it("opens an entry, loads its whole text, and deletes it after a confirm", async () => {
    const api = makeApi();
    await render(api);
    const row = find("memory-entry-memory")!;
    await click(row.querySelector("button"));
    expect(find("memory-body")!.textContent).toBe("The start");
    await click([...row.querySelectorAll("button")].find((b) => b.textContent === "Show all")!);
    expect(api.read).toHaveBeenCalledWith("memory:memory:0:a");
    expect(find("memory-body")!.textContent).toBe("The whole text.");
    await click(find("memory-delete"));
    expect(api.remove).not.toHaveBeenCalled();
    expect(find("memory-delete-confirm")).not.toBeNull();
    await click(find("memory-delete-yes"));
    expect(api.remove).toHaveBeenCalledWith("memory:memory:0:a");
    expect(find("memory-notice")!.textContent).toBe(t("memory.deleted"));
    expect(find("memory-section-memory")!.textContent).toContain(t("memory.notesEmpty"));
  });

  const type = async (id: string, value: string) =>
    act(async () => {
      const input = find(id) as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        value,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("edits the whole text of a cut entry and saves it", async () => {
    const api = makeApi();
    await render(api);
    await click(find("memory-entry-memory")!.querySelector("button"));
    await click(find("memory-edit"));
    // The card was cut, so the editor opens on the entry read in full.
    expect(api.read).toHaveBeenCalledWith("memory:memory:0:a");
    expect((find("memory-edit-input") as HTMLTextAreaElement).value).toBe(
      "Long note\nThe whole text.",
    );
    await type("memory-edit-input", "Long note\nShorter now.");
    await click(find("memory-edit-save"));
    expect(api.edit).toHaveBeenCalledWith("memory:memory:0:a", "Long note\nShorter now.");
    expect(find("memory-edit-input")).toBeNull();
    expect(find("memory-notice")!.textContent).toBe(t("memory.saved"));
  });

  it("keeps the editor and the draft when another memory opens", async () => {
    const api = makeApi();
    await render(api);
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-edit"));
    await type("memory-edit-input", "Name: Ada\nDraft in progress.");
    // Open another memory, then go back to the one being edited.
    await click(find("memory-entry-memory")!.querySelector("button"));
    expect((find("memory-edit-input") as HTMLTextAreaElement).value).toBe(
      "Name: Ada\nDraft in progress.",
    );
    expect(
      find("memory-entry-profile")!.querySelector("[data-testid=memory-edit-input]"),
    ).not.toBeNull();
    await click(find("memory-entry-profile")!.querySelector("button"));
    expect((find("memory-edit-input") as HTMLTextAreaElement).value).toBe(
      "Name: Ada\nDraft in progress.",
    );
    await click(find("memory-edit-save"));
    expect(api.edit).toHaveBeenCalledWith("memory:profile:1:b", "Name: Ada\nDraft in progress.");
  });

  it("reloads the list and closes the editor when the memory changed on the gateway", async () => {
    const api = makeApi({
      edit: vi.fn(async () => {
        throw new Error("http|HTTP 400: memory node id is stale — refresh the graph");
      }),
    });
    await render(api);
    expect(api.load).toHaveBeenCalledTimes(1);
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-edit"));
    await type("memory-edit-input", "Name: Ada\nNew text.");
    await click(find("memory-edit-save"));
    expect(find("memory-error")!.textContent).toBe(t("memory.staleEdit"));
    expect(api.load).toHaveBeenCalledTimes(2);
    expect(find("memory-edit-input")).toBeNull();
  });

  it("cancels only the edit on Escape and keeps the panel open", async () => {
    const api = makeApi();
    const onClose = vi.fn();
    await act(async () => root.render(<Panel api={api} onClose={onClose} />));
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-edit"));
    await type("memory-edit-input", "Name: Ada\nNot saved.");
    const escape = () =>
      act(async () => {
        find("memory-edit-input")!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      });
    await escape();
    expect(find("memory-edit-input")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(api.edit).not.toHaveBeenCalled();
    // With no edit open, Escape closes the panel as before.
    await new Promise((resolve) => setTimeout(resolve, 450));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("will not save an empty entry or one that splits in two", async () => {
    const api = makeApi();
    await render(api);
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-edit"));
    expect(api.read).not.toHaveBeenCalled();
    await type("memory-edit-input", "   ");
    expect((find("memory-edit-save") as HTMLButtonElement).disabled).toBe(true);
    await type("memory-edit-input", "One\n§\nTwo");
    expect(find("memory-edit-problem")!.textContent).toBe(t("memory.editDelimiter"));
    expect((find("memory-edit-save") as HTMLButtonElement).disabled).toBe(true);
    expect(api.edit).not.toHaveBeenCalled();
  });

  it("keeps the draft when the memory would be too long", async () => {
    const api = makeApi({
      edit: vi.fn(async () => {
        throw new Error(
          "http|HTTP 400: Replacement would put memory at 2,400/2,200 chars. Shorten the new content.",
        );
      }),
    });
    await render(api);
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-edit"));
    await type("memory-edit-input", "Name: Ada\nA much longer note.");
    await click(find("memory-edit-save"));
    expect(find("memory-error")!.textContent).toBe(t("memory.tooLong"));
    expect((find("memory-edit-input") as HTMLTextAreaElement).value).toBe(
      "Name: Ada\nA much longer note.",
    );
    expect(api.load).toHaveBeenCalledTimes(1);
  });

  it("clears everything only after a confirm", async () => {
    const api = makeApi();
    await render(api);
    await click(find("memory-clear"));
    expect(api.reset).not.toHaveBeenCalled();
    await click(find("memory-clear-yes"));
    expect(api.reset).toHaveBeenCalledWith("all");
    expect(find("memory-section-profile")!.textContent).toContain(t("memory.aboutYouEmpty"));
    expect(find("memory-clear")).toBeNull();
  });

  it("explains a stale entry and refreshes the list", async () => {
    const api = makeApi({
      remove: vi.fn(async () => {
        throw new Error("http|memory node id is stale — refresh the graph");
      }),
    });
    await render(api);
    await click(find("memory-entry-profile")!.querySelector("button"));
    await click(find("memory-delete"));
    await click(find("memory-delete-yes"));
    expect(find("memory-error")!.textContent).toBe(t("memory.stale"));
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it("says when the gateway has no memory routes", async () => {
    await render(
      makeApi({
        load: vi.fn(async () => {
          throw new Error("http|HTTP 404: Not Found");
        }),
      }),
    );
    expect(find("memory-unsupported")).not.toBeNull();
  });

  it("names an external memory provider", async () => {
    await render(makeApi({ load: vi.fn(async () => ({ entries: [], provider: "honcho" })) }));
    expect(find("memory-provider")!.textContent).toContain("honcho");
    expect(find("memory-clear")).toBeNull();
  });
});

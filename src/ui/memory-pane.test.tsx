/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { MemoryApi, MemoryEntry } from "../bots/memory";
import { MemoryPane } from "./memory-pane";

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

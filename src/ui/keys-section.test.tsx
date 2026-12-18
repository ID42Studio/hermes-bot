/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { parseKeys, type KeysListing } from "../keys/keys";
import { KeysSection, type KeysApi } from "./keys-section";

vi.mock("./open-external", () => ({ openExternal: vi.fn(async () => undefined) }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

function listing(set: string[]): KeysListing {
  const env: Record<string, unknown> = {
    BRAVE_API_KEY: { category: "tool", is_password: true, tools: ["web_search"] },
    ELEVENLABS_API_KEY: { category: "tool", is_password: true, advanced: true },
    OPENAI_API_KEY: { category: "provider" },
  };
  for (const key of set) {
    env[key] = { ...((env[key] as object) ?? { category: "custom", custom: true }), is_set: true };
  }
  return { rows: parseKeys(env), names: Object.keys(env) };
}

describe("Keys section", () => {
  let host: HTMLDivElement;
  let root: Root;
  let set: string[];
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => act(async () => find(id)!.click());
  const type = async (id: string, value: string) =>
    act(async () => {
      const input = find(id) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  function makeApi() {
    return {
      list: vi.fn(async () => listing(set)),
      save: vi.fn(async (key: string) => {
        set = [...set, key];
      }),
      remove: vi.fn(async (key: string) => {
        set = set.filter((item) => item !== key);
      }),
    } satisfies KeysApi;
  }

  async function render(api: KeysApi) {
    await act(async () => root.render(<KeysSection t={t} api={api} />));
  }

  beforeEach(() => {
    set = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("lists action keys, hides the advanced ones until asked, and sets a key", async () => {
    const api = makeApi();
    await render(api);
    expect(find("keys-state-BRAVE_API_KEY")!.textContent).toBe("Not set");
    expect(find("keys-row-ELEVENLABS_API_KEY")).toBeNull();
    await click("keys-show-all");
    expect(find("keys-row-ELEVENLABS_API_KEY")).not.toBeNull();

    await click("keys-set-BRAVE_API_KEY");
    expect((find("keys-value") as HTMLInputElement).type).toBe("password");
    await click("keys-save");
    expect(find("keys-problem")!.textContent).toBe("Type the value.");
    expect(api.save).not.toHaveBeenCalled();
    await type("keys-value", "sk-secret");
    await click("keys-save");
    expect(api.save).toHaveBeenCalledWith("BRAVE_API_KEY", "sk-secret");
    expect(find("keys-state-BRAVE_API_KEY")!.textContent).toBe("Set");
    expect(host.textContent).not.toContain("sk-secret");
  });

  it("adds a custom key and refuses a taken name", async () => {
    const api = makeApi();
    await render(api);
    expect(find("keys-custom-empty")).not.toBeNull();
    await click("keys-add");
    await type("keys-name", "openai_api_key");
    await type("keys-value", "x");
    await click("keys-save");
    expect(find("keys-problem")!.textContent).toBe("A key with this name already exists.");
    await type("keys-name", "MY_TOKEN");
    await click("keys-save");
    expect(api.save).toHaveBeenCalledWith("MY_TOKEN", "x");
    expect(find("keys-row-MY_TOKEN")).not.toBeNull();
  });

  it("removes a key after confirming", async () => {
    set = ["MY_TOKEN"];
    const api = makeApi();
    await render(api);
    await click("keys-more-MY_TOKEN");
    await click("keys-remove-MY_TOKEN");
    const confirm = find("keys-confirm-remove")!;
    const button = [...confirm.querySelectorAll("button")].find(
      (item) => item.textContent === "Remove",
    )!;
    await act(async () => button.click());
    expect(api.remove).toHaveBeenCalledWith("MY_TOKEN");
    expect(find("keys-row-MY_TOKEN")).toBeNull();
  });

  it("shows a load failure with retry", async () => {
    const api = makeApi();
    api.list.mockRejectedValueOnce(new Error("boom"));
    await render(api);
    expect(find("keys-load-error")).not.toBeNull();
    await act(async () => find("keys-load-error")!.querySelector("button")!.click());
    expect(find("keys-tools")).not.toBeNull();
  });
});

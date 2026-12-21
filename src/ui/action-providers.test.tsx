/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseActionConfig, type ActionConfig } from "../bots/toolset-config";
import { translate } from "../i18n";
import { ActionProviders, type ActionProvidersApi } from "./action-providers";

vi.mock("./open-external", () => ({ openExternal: vi.fn(async () => undefined) }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

describe("Action providers", () => {
  let host: HTMLDivElement;
  let root: Root;
  let active: string;
  let set: string[];
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => act(async () => find(id)!.click());
  const type = async (id: string, value: string) =>
    act(async () => {
      const input = find(id) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  const config = (): ActionConfig =>
    parseActionConfig({
      has_category: true,
      providers: [
        {
          name: "Brave",
          env_vars: [
            { key: "BRAVE_API_KEY", prompt: "API key", is_set: set.includes("BRAVE_API_KEY") },
          ],
          is_active: active === "Brave",
          status: set.includes("BRAVE_API_KEY") ? "ready" : "needs_keys",
        },
        {
          name: "Nous",
          managed_nous_feature: "web",
          is_active: active === "Nous",
          status: "needs_auth",
        },
      ],
    });

  function makeApi() {
    return {
      load: vi.fn(async () => config()),
      select: vi.fn(async (_toolset: string, provider: string) => {
        active = provider;
        return { needsNousSignIn: provider === "Nous" };
      }),
      saveKeys: vi.fn(async (_toolset: string, values: Record<string, string>) => {
        set = [...set, ...Object.keys(values)];
      }),
    } satisfies ActionProvidersApi;
  }

  async function render(
    api: ActionProvidersApi,
    onChanged = vi.fn(),
    draft?: { values?: Record<string, string>; onDraft?: (values: Record<string, string>) => void },
  ) {
    await act(async () =>
      root.render(
        <ActionProviders
          t={t}
          api={api}
          toolset="web"
          agentUrl="https://hermes.example/#/settings"
          onChanged={onChanged}
          draft={draft?.values}
          onDraft={draft?.onDraft}
        />,
      ),
    );
    return onChanged;
  }

  beforeEach(() => {
    active = "Brave";
    set = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("asks for the active provider's key and saves it", async () => {
    const api = makeApi();
    const onChanged = await render(api);
    expect(find("provider-status-web-Brave")!.textContent).toBe("Needs a key");
    expect((find("provider-key-BRAVE_API_KEY") as HTMLInputElement).type).toBe("password");
    await click("provider-save-web-Brave");
    expect(api.saveKeys).not.toHaveBeenCalled();
    expect(find("providers-note-web")!.textContent).toBe("Type the key first.");
    await type("provider-key-BRAVE_API_KEY", "bk-1");
    await click("provider-save-web-Brave");
    expect(api.saveKeys).toHaveBeenCalledWith("web", { BRAVE_API_KEY: "bk-1" });
    expect(find("provider-status-web-Brave")!.textContent).toBe("Ready");
    expect(find("provider-key-BRAVE_API_KEY")).toBeNull();
    expect(find("provider-key-set-BRAVE_API_KEY")).not.toBeNull();
    expect(find("provider-save-web-Brave")).toBeNull();
    expect(onChanged).toHaveBeenCalled();
    expect(host.textContent).not.toContain("bk-1");
  });

  it("picks another provider and says when it needs a Nous sign-in", async () => {
    const api = makeApi();
    await render(api);
    await click("provider-pick-web-Nous");
    expect(api.select).toHaveBeenCalledWith("web", "Nous");
    expect(find("providers-note-web")!.textContent).toContain("Nous");
    expect(find("provider-agent-web-Nous")).not.toBeNull();
  });

  it("says when an action has no providers", async () => {
    const api = makeApi();
    api.load.mockResolvedValueOnce(parseActionConfig({ has_category: false, providers: [] }));
    await render(api);
    expect(find("providers-none-web")).not.toBeNull();
  });

  it("replaces a key that is already set", async () => {
    set = ["BRAVE_API_KEY"];
    const api = makeApi();
    await render(api);
    expect(find("provider-key-BRAVE_API_KEY")).toBeNull();
    await click("provider-replace-BRAVE_API_KEY");
    await type("provider-key-BRAVE_API_KEY", "bk-2");
    await click("provider-save-web-Brave");
    expect(api.saveKeys).toHaveBeenCalledWith("web", { BRAVE_API_KEY: "bk-2" });
    expect(find("provider-key-BRAVE_API_KEY")).toBeNull();
    expect(host.textContent).not.toContain("bk-2");
  });

  it("reports a typed key and brings it back when shown again", async () => {
    const onDraft = vi.fn();
    const api = makeApi();
    await render(api, vi.fn(), { onDraft });
    await type("provider-key-BRAVE_API_KEY", "bk-3");
    expect(onDraft).toHaveBeenLastCalledWith({ BRAVE_API_KEY: "bk-3" });
    act(() => root.unmount());
    root = createRoot(host);
    set = ["BRAVE_API_KEY"];
    await render(api, vi.fn(), { values: { BRAVE_API_KEY: "bk-3" }, onDraft });
    expect((find("provider-key-BRAVE_API_KEY") as HTMLInputElement).value).toBe("bk-3");
  });

  it("shows a refusal the gateway sends in a success response", async () => {
    const api = makeApi();
    api.saveKeys.mockRejectedValueOnce(new Error("Key rejected"));
    await render(api);
    await type("provider-key-BRAVE_API_KEY", "bk-4");
    await click("provider-save-web-Brave");
    expect(find("providers-note-web")!.textContent).toContain("Key rejected");
  });
});

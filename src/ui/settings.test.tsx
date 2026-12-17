/**
 * @vitest-environment happy-dom
 */
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedConnection } from "../connections";
import { translate } from "../i18n";
import { Settings } from "./settings";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const conn = (id: string, name: string): SavedConnection => ({
  id,
  name,
  auth: "password",
  server_url: `https://${id}.example`,
  username: "ada",
  color: "#2a3cc7",
  last_used: 0,
  route: "",
  signed_out: false,
});

function props(overrides: Partial<ComponentProps<typeof Settings>> = {}) {
  const noop = () => undefined;
  return {
    t: (key: Parameters<typeof translate>[1]) => translate("en", key),
    locale: "en",
    setLocale: noop,
    serverUrl: "https://casa.example",
    profile: "default",
    username: "ada",
    authMode: "password",
    onCloudSignIn: async () => "connected",
    debugEnabled: false,
    debugPath: "",
    onDebug: noop,
    notifyEnabled: true,
    onNotify: noop,
    onAbout: noop,
    onClose: noop,
    onSave: async () => undefined,
    ...overrides,
  } as ComponentProps<typeof Settings>;
}

describe("Settings sections", () => {
  let host: HTMLDivElement;
  let root: Root;
  const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => act(async () => find(id)!.click());
  const escape = async () =>
    act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("opens on a list of sections, each in place with a way back", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<Settings {...props({ onClose })} />));
    expect(document.getElementById("settings-title")?.textContent).toBe("Settings");
    expect(find("settings-open-general")?.textContent).toContain("English · ");
    expect(find("settings-theme")).toBeNull();
    expect(find("settings-back")).toBeNull();

    await click("settings-open-general");
    expect(document.getElementById("settings-title")?.textContent).toBe("General");
    expect(find("settings-theme")).not.toBeNull();
    expect(find("settings-open-general")).toBeNull();

    // Escape steps back to the list first, then closes.
    await escape();
    expect(find("settings-open-general")).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("drops the address and user fields when the connections hold them", async () => {
    const onSignOut = vi.fn();
    await act(async () =>
      root.render(
        <Settings
          {...props({
            connections: {
              book: { active: "casa", connections: [conn("casa", "Casa")], palette: [] },
              onSwitch: vi.fn(),
              onNew: vi.fn(),
              onEdit: vi.fn(),
              onDisconnect: vi.fn(),
              onRemove: vi.fn(),
              onSignOut,
            },
          })}
        />,
      ),
    );
    expect(find("settings-open-account")?.textContent).toContain("Casa · ada@casa.example");
    await click("settings-open-account");
    expect(find("settings-server")).toBeNull();
    expect(find("settings-username")).toBeNull();
    expect(find("settings-save")).toBeNull();
    expect(find("connections-section")).not.toBeNull();
    expect(find("settings-signed-in")?.textContent).toContain("casa.example");
    await click("settings-sign-out");
    expect(onSignOut).toHaveBeenCalled();
  });

  it("keeps the account form where there are no saved connections", async () => {
    await act(async () => root.render(<Settings {...props({ initialSection: "account" })} />));
    expect((find("settings-server") as HTMLInputElement).value).toBe("https://casa.example");
    expect((find("settings-save") as HTMLButtonElement).disabled).toBe(true);
    await click("settings-back");
    expect(find("settings-server")).toBeNull();
  });
});

/**
 * @vitest-environment happy-dom
 */
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedConnection } from "../connections";
import { translate } from "../i18n";
import { Sidebar } from "./sidebar";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const conn = (id: string, name: string, color: string): SavedConnection => ({
  id,
  name,
  auth: "password",
  server_url: `https://${id}.example`,
  username: "ada",
  color,
  last_used: 0,
  route: "",
  signed_out: false,
});

function props(overrides: Partial<ComponentProps<typeof Sidebar>>) {
  const noop = () => undefined;
  const base = {
    t: (key: Parameters<typeof translate>[1]) => translate("en", key),
    profiles: [],
    profile: "default",
    rooms: [],
    roomsEnabled: false,
    roomId: null,
    surface: "bot",
    open: true,
    username: "ada",
    serverUrl: "https://casa.example",
    botPreviews: {},
    visuals: {},
    connected: true,
    locale: "en",
    busy: {},
    roomPreviews: {},
    avatarColors: {},
    onProfile: noop,
    onRoom: noop,
    onEditBot: noop,
    onNewBot: noop,
    onNewRoom: noop,
    onSettings: noop,
    onAbout: noop,
    onLogout: noop,
    gateways: null,
    gatewayRoute: "",
    onSwitchGateway: noop,
    onDeleteBot: async () => undefined,
    attention: { waiting: [], failed: [], dismissFailed: noop, count: 0 },
    waitingByBot: {},
    onOpenTasks: noop,
    onBotGroup: async () => undefined,
    onOpenHistory: noop,
    onOpenFiles: noop,
    onDisbandRoom: async () => undefined,
  };
  return { ...base, ...overrides } as ComponentProps<typeof Sidebar>;
}

describe("saved connections in the account menu", () => {
  let host: HTMLDivElement;
  let root: Root;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("offers the other connections, a new one, and names the active one", async () => {
    const onSwitchConnection = vi.fn();
    const onNewConnection = vi.fn();
    await act(async () =>
      root.render(
        <Sidebar
          {...props({
            connections: [conn("a", "Casa", "#2a3cc7"), conn("b", "Cliente X", "#1aa6a6")],
            activeConnection: "a",
            onSwitchConnection,
            onNewConnection,
          })}
        />,
      ),
    );
    expect(find("account-gateway")?.textContent).toBe("Casa");
    await act(async () => find("account-menu")!.click());
    expect(find("account-connection-a")).toBeNull();
    const other = find("account-connection-b")!;
    expect(other.textContent).toContain("Switch to Cliente X");
    expect(other.textContent).toContain("Ctrl+Shift+2");
    await act(async () => other.click());
    expect(onSwitchConnection).toHaveBeenCalledWith("b");
    await act(async () => find("account-menu")!.click());
    await act(async () => find("account-new-connection")!.click());
    expect(onNewConnection).toHaveBeenCalled();
  });

  it("stays as before with a single connection", async () => {
    await act(async () =>
      root.render(
        <Sidebar
          {...props({
            connections: [conn("a", "Casa", "#2a3cc7")],
            activeConnection: "a",
            onSwitchConnection: vi.fn(),
            onNewConnection: vi.fn(),
          })}
        />,
      ),
    );
    expect(find("account-gateway")?.textContent).toBe("casa.example");
    await act(async () => find("account-menu")!.click());
    expect(host.querySelector('[data-testid^="account-connection-"]')).toBeNull();
    expect(find("account-new-connection")).not.toBeNull();
  });

  it("says where it is as Connection › Gateway, each with its own mark", async () => {
    await act(async () =>
      root.render(
        <Sidebar
          {...props({
            connections: [conn("a", "Casa", "#2a3cc7"), conn("b", "Cliente X", "#1aa6a6")],
            activeConnection: "a",
            onSwitchConnection: vi.fn(),
            onNewConnection: vi.fn(),
            gateways: {
              own: { id: "", label: "This computer", kind: "local", where: "" },
              others: [{ id: "homelab", label: "Homelab", kind: "remote", where: "" }],
            },
            gatewayRoute: "homelab",
          })}
        />,
      ),
    );
    const where = find("account-gateway")!;
    expect(where.textContent).toBe("Casa › Homelab");
    expect(where.getAttribute("aria-label")).toBe("Connection “Casa”, Gateway “Homelab”");
    expect(find("account-where-connection")?.querySelector(".connection-mark")).not.toBeNull();
    expect(find("account-where-gateway")?.querySelector(".gateway-dot")).not.toBeNull();
    await act(async () => find("account-menu")!.click());
    expect(find("account-connection-b")?.querySelector(".connection-dot.square")).not.toBeNull();
    expect(find("account-gateway-own")?.querySelector(".connection-dot.square")).toBeNull();
    expect(find("account-gateway-own")?.querySelector(".connection-dot")).not.toBeNull();
  });
});

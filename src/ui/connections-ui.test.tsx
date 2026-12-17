/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedConnection } from "../connections";
import { translate } from "../i18n";
import { ConnectionsSection, SavedConnectionCards } from "./connections-ui";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);
const conn = (id: string, name: string, extra: Partial<SavedConnection> = {}): SavedConnection => ({
  id,
  name,
  auth: "password",
  server_url: `https://${id}.example`,
  username: "ada",
  color: "#2a3cc7",
  last_used: 0,
  route: "",
  signed_out: false,
  ...extra,
});

describe("connections UI", () => {
  let host: HTMLDivElement;
  let root: Root;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => act(async () => find(id)!.click());
  /** Opens a row's ⋯ menu and picks an item in it. */
  const pick = async (row: string, item: string) => {
    await click(`${row}-more`);
    await click(item);
  };

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function renderSection(overrides: Partial<Parameters<typeof ConnectionsSection>[0]> = {}) {
    const handlers = {
      onSwitch: vi.fn(),
      onNew: vi.fn(),
      onEdit: vi.fn(async () => undefined),
      onDisconnect: vi.fn(async () => undefined),
      onRemove: vi.fn(async () => undefined),
      onSignOut: vi.fn(),
    };
    await act(async () =>
      root.render(
        <ConnectionsSection
          t={t}
          connections={[
            conn("a", "Casa"),
            conn("b", "Cliente X", { auth: "oauth", username: "" }),
            conn("c", "Lab", { signed_out: true }),
          ]}
          active="a"
          palette={["#2a3cc7", "#1aa6a6"]}
          disabled={false}
          {...handlers}
          {...overrides}
        />,
      ),
    );
    return handlers;
  }

  it("lists each connection with what can be done to it", async () => {
    await renderSection();
    expect(find("connection-a-current")).not.toBeNull();
    expect(find("connection-a-switch")).toBeNull();
    await click("connection-a-more");
    expect(find("connection-a-edit")).not.toBeNull();
    expect(find("connection-a-remove")).toBeNull();
    await click("connection-a-more");
    expect(find("connection-b")?.textContent).toContain("b.example · Hermes Cloud");
    expect(find("connection-c")?.textContent).toContain("Signed out");
    await click("connection-c-more");
    expect(find("connection-c-remove")).not.toBeNull();
    expect(find("connection-c-disconnect")).toBeNull();
    await click("connection-c-more");
  });

  it("warns when a sign-in is kept in the fallback file", async () => {
    await renderSection();
    expect(find("connections-in-file")).toBeNull();
    await renderSection({
      connections: [
        conn("a", "Casa", { in_file: true }),
        conn("b", "Cliente X"),
        conn("c", "Lab", { signed_out: true, in_file: true }),
      ],
    });
    expect(find("connections-in-file")?.textContent).toContain("keychain");
    expect(find("connection-a-in-file")?.textContent).toBe("Saved in a file");
    expect(find("connection-b-in-file")).toBeNull();
    // A signed-out connection has no secret left to warn about.
    expect(find("connection-c-in-file")).toBeNull();
  });

  it("switches, disconnects, signs out and removes after asking", async () => {
    const handlers = await renderSection();
    await click("connection-b-switch");
    expect(handlers.onSwitch).toHaveBeenCalledWith("b");
    await pick("connection-b", "connection-b-disconnect");
    expect(handlers.onDisconnect).toHaveBeenCalledWith("b");
    await pick("connection-a", "connection-a-disconnect");
    expect(handlers.onSignOut).toHaveBeenCalled();
    await pick("connection-c", "connection-c-remove");
    expect(handlers.onRemove).not.toHaveBeenCalled();
    expect(find("connection-c")?.textContent).toContain("Remove Lab?");
    await click("connection-c-remove-confirm");
    expect(handlers.onRemove).toHaveBeenCalledWith("c");
    await click("connections-new");
    expect(handlers.onNew).toHaveBeenCalled();
  });

  it("renames and recolors a connection", async () => {
    const handlers = await renderSection();
    await pick("connection-b", "connection-b-edit");
    const input = find("connection-b-name") as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Cliente Y");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const teal = host.querySelector<HTMLElement>('[aria-label="#1aa6a6"]')!;
    await act(async () => teal.click());
    await click("connection-b-save");
    expect(handlers.onEdit).toHaveBeenCalledWith("b", "Cliente Y", "#1aa6a6");
  });

  it("shows saved connections on the sign-in screen", async () => {
    const onPick = vi.fn();
    await act(async () =>
      root.render(
        <SavedConnectionCards
          t={t}
          connections={[conn("a", "Casa"), conn("b", "Cliente X")]}
          active="a"
          disabled={false}
          onPick={onPick}
        />,
      ),
    );
    expect((find("saved-connection-a") as HTMLButtonElement).disabled).toBe(true);
    await click("saved-connection-b");
    expect(onPick).toHaveBeenCalledWith("b");
  });
});

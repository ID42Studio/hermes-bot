/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMcp, type McpRow } from "../bots/mcp";
import { translate } from "../i18n";
import { McpServers, OAUTH_POLL_MS, type McpApi } from "./mcp-servers";

vi.mock("./open-external", () => ({ openExternal: vi.fn(async () => undefined) }));
import { openExternal } from "./open-external";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

const docs = parseMcp([
  { name: "docs", command: "npx", args: ["-y", "docs-mcp"], env: { KEY: "***" } },
]);

describe("MCP servers section", () => {
  let host: HTMLDivElement;
  let root: Root;
  let servers: McpRow[];
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => act(async () => find(id)!.click());
  /** Opens a row's ⋯ menu and picks an item in it. */
  const pick = async (row: string, item: string) => {
    await click(`mcp-more-${row}`);
    await click(item);
  };
  const type = async (id: string, value: string) =>
    act(async () => {
      const input = find(id) as HTMLInputElement | HTMLSelectElement;
      const proto =
        input instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
      input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
      );
    });

  function makeApi(overrides: Partial<Record<keyof McpApi, unknown>> = {}) {
    const api = {
      list: vi.fn(async () => servers),
      toggle: vi.fn(async () => undefined),
      test: vi.fn(async () => ({ ok: true, error: "", tools: ["search", "read"] })),
      add: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      startAuth: vi.fn(async () => ({
        id: "f1",
        status: "authorization_required" as const,
        url: "https://auth.example/a",
        error: "",
      })),
      readAuth: vi.fn(async () => ({
        id: "f1",
        status: "approved" as const,
        url: "",
        error: "",
      })),
      cancelAuth: vi.fn(async () => undefined),
    };
    return { ...api, ...overrides } as typeof api;
  }

  async function render(api: McpApi, list: McpRow[]) {
    servers = list;
    const draw = () =>
      root.render(
        <McpServers
          t={t}
          servers={servers}
          api={api}
          onServers={(next) => {
            servers = next;
            draw();
          }}
        />,
      );
    await act(async () => draw());
  }

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("explains an empty list and adds a local server", async () => {
    const api = makeApi();
    await render(api, []);
    expect(find("mcp-empty")?.textContent).toContain("no MCP servers");
    await click("mcp-add");
    await type("mcp-name", "files");
    await type("mcp-command", `npx -y server-filesystem "/home/me/My Files"`);
    await click("mcp-env-add");
    await type("mcp-env-key-0", "API_KEY");
    await type("mcp-env-value-0", "secret");
    api.list.mockResolvedValueOnce(parseMcp([{ name: "files", command: "npx" }]));
    await click("mcp-save");
    expect(api.add).toHaveBeenCalledWith({
      name: "files",
      command: "npx",
      args: ["-y", "server-filesystem", "/home/me/My Files"],
      env: { API_KEY: "secret" },
    });
    expect(find("mcp-form")).toBeNull();
    expect(api.test).toHaveBeenCalledWith("files");
    expect(find("mcp-note-files")?.textContent).toBe("Connected. 2 tools: search, read");
  });

  it("shows the problem instead of saving a bad form", async () => {
    const api = makeApi();
    await render(api, docs);
    await click("mcp-add");
    await type("mcp-name", "docs");
    await type("mcp-command", "npx");
    await click("mcp-save");
    expect(find("mcp-problem")?.textContent).toContain("already has a server");
    expect(api.add).not.toHaveBeenCalled();
  });

  it("edits a server by removing and adding it again", async () => {
    const api = makeApi();
    await render(api, docs);
    await pick("docs", "mcp-edit-docs");
    expect((find("mcp-command") as HTMLInputElement).value).toBe("npx -y docs-mcp");
    await click("mcp-save");
    expect(find("mcp-problem")?.textContent).toContain("value for every variable");
    await type("mcp-env-value-0", "new");
    await click("mcp-save");
    expect(api.remove).toHaveBeenCalledWith("docs");
    expect(api.add).toHaveBeenCalledWith({
      name: "docs",
      command: "npx",
      args: ["-y", "docs-mcp"],
      env: { KEY: "new" },
    });
    expect(api.remove.mock.invocationCallOrder[0]).toBeLessThan(
      api.add.mock.invocationCallOrder[0],
    );
  });

  it("puts the old server back when the edit cannot be added", async () => {
    const add = vi
      .fn(async (_body: unknown) => undefined)
      .mockRejectedValueOnce(new Error("http|HTTP 400: nope"));
    const api = makeApi({ add });
    await render(api, [{ ...docs[0], enabled: false }]);
    await pick("docs", "mcp-edit-docs");
    await type("mcp-command", "npx -y docs-mcp@2");
    await type("mcp-env-value-0", "new");
    await click("mcp-save");
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[1][0]).toEqual({
      name: "docs",
      command: "npx",
      args: ["-y", "docs-mcp"],
      env: { KEY: "new" },
    });
    expect(api.toggle).toHaveBeenCalledWith("docs", false);
    expect(find("mcp-error")?.textContent).toBe("nope");
    // Still an edit of the server that is back: a retry replaces it again.
    expect(find("mcp-form")?.textContent).toContain("Edit docs");
  });

  it("keeps the form as a new server when the old one cannot be put back", async () => {
    const api = makeApi({
      add: vi.fn(async () => Promise.reject(new Error("http|HTTP 400: nope"))),
    });
    await render(api, docs);
    await pick("docs", "mcp-edit-docs");
    await type("mcp-env-value-0", "new");
    await click("mcp-save");
    expect(api.add).toHaveBeenCalledTimes(2);
    expect(find("mcp-error")?.textContent).toBe(`nope ${t("mcp.editLost")}`);
    expect(find("mcp-form")?.textContent).toContain("New MCP server");
  });

  it("removes a server after a confirmation", async () => {
    const api = makeApi();
    await render(api, docs);
    await pick("docs", "mcp-remove-docs");
    expect(api.remove).not.toHaveBeenCalled();
    expect(find("mcp-confirm-remove")?.textContent).toContain("Remove docs?");
    await act(async () => {
      find("mcp-confirm-remove")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(api.remove).toHaveBeenCalledWith("docs");
    expect(find("mcp-row-docs")).toBeNull();
  });

  it("keeps one action on the row and the rest, Remove last, in the menu", async () => {
    const api = makeApi();
    await render(api, docs);
    expect(find("mcp-state-docs")?.textContent).toBe("On");
    expect(find("mcp-edit-docs")).toBeNull();
    await click("mcp-test-docs");
    expect(find("mcp-state-docs")?.textContent).toBe("Working");
    await click("mcp-more-docs");
    const items = [...host.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent);
    expect(items).toEqual(["Turn off", "Edit", "Remove"]);
    await click("mcp-docs");
    expect(api.toggle).toHaveBeenCalledWith("docs", false);
    expect(find("mcp-state-docs")?.textContent).toBe("Off");
  });

  it("adds an OAuth server and signs in through the browser", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    await render(api, []);
    await click("mcp-add");
    await type("mcp-name", "linear");
    await click("mcp-kind-remote");
    await type("mcp-url", "https://mcp.linear.app/mcp");
    await type("mcp-auth", "oauth");
    const added = parseMcp([{ name: "linear", url: "https://mcp.linear.app/mcp", auth: "oauth" }]);
    api.list.mockResolvedValue(added);
    await click("mcp-save");
    expect(api.add).toHaveBeenCalledWith({
      name: "linear",
      url: "https://mcp.linear.app/mcp",
      auth: "oauth",
    });
    expect(api.startAuth).toHaveBeenCalledWith("linear");
    expect(openExternal).toHaveBeenCalledWith("https://auth.example/a");
    expect(find("mcp-waiting-linear")?.textContent).toContain("Finish signing in");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(OAUTH_POLL_MS);
    });
    expect(api.readAuth).toHaveBeenCalledWith("f1");
    expect(find("mcp-waiting-linear")).toBeNull();
    expect(api.test).toHaveBeenCalledWith("linear");
  });

  it("cancels an open sign-in when the section closes", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    await render(api, parseMcp([{ name: "gh", url: "https://x.dev/mcp", auth: "oauth" }]));
    await pick("gh", "mcp-signin-gh");
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(api.cancelAuth).toHaveBeenCalledWith("f1");
  });
});

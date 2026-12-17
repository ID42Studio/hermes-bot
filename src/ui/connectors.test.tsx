/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "http://127.0.0.1:18771/"}
 */
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import { Root } from "./root";
import { carryPreviewSignIn } from "../gateways";

const PORT = 18771;

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLDivElement;

function find(testId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function get(testId: string): HTMLElement {
  const node = find(testId);
  if (!node) throw new Error(`missing [data-testid="${testId}"]`);
  return node;
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 5000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

async function click(node: HTMLElement) {
  await act(async () => {
    node.click();
  });
}

async function submit(testId: string) {
  await act(async () => {
    get(testId).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

async function type(testId: string, value: string) {
  const input = get(testId) as HTMLInputElement | HTMLSelectElement;
  const proto =
    input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(
      new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}

const listText = () => find("connectors-list")?.textContent ?? "";
const botName = () => find("bot-default")?.textContent ?? "";

async function openConnectors() {
  await click(get("account-menu"));
  await click(get("account-settings"));
  await waitFor(() => find("settings-access") !== null, "the Settings row");
  await click(get("settings-access"));
  await waitFor(() => find("settings-access-panel") !== null, "the Access tab");
  await waitFor(() => find("connectors") !== null, "the section");
}

/** Opens a row's ⋯ menu and picks an item in it. */
async function pick(more: string, item: string) {
  await click(get(more));
  await waitFor(() => find(item) !== null, item);
  await click(get(item));
}

const accessText = () => find("settings-access-panel")?.textContent ?? "";

describe("Connectors", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let root: ReactRoot;
  let opened: string[];

  beforeEach(async () => {
    localStorage.clear();
    delete process.env.HERMES_MOCK_NO_CONNECTORS;
    opened = [];
    vi.spyOn(window, "open").mockImplementation((url) => {
      opened.push(String(url));
      return null;
    });
    mock = await startMock({ port: PORT });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Root />));
    await waitFor(() => find("demo-login") !== null, "the sign-in form");
    await click(get("demo-login"));
    await waitFor(() => botName().includes("Hermes"), "the host's bots");
  });

  afterEach(async () => {
    delete process.env.HERMES_MOCK_NO_CONNECTORS;
    vi.restoreAllMocks();
    const account = find("account-menu");
    if (account) {
      await click(account);
      await click(get("logout"));
      if (find("confirm-logout")) await submit("confirm-logout");
      await waitFor(() => find("demo-login") !== null, "sign-out");
    }
    carryPreviewSignIn(null);
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    await mock.close();
  });

  it("lists the open bot's apps with their accounts and state", async () => {
    await openConnectors();
    await waitFor(() => listText().includes("Gmail"), "the connected apps");
    expect(accessText()).toContain("Este computador");
    expect(get("connectors-state-gmail").textContent).toBe("Connected");
    expect(get("connectors-account-conn_gmail_work").textContent).toContain("work");
    expect(get("connectors-state-google_calendar").textContent).toBe("Needs sign-in");
    expect(find("connectors-reconnect-conn_calendar")).not.toBeNull();
    // The gateway's English reason gives way to one from the status code.
    const calendar = get("connectors-app-google_calendar").textContent ?? "";
    expect(calendar).toContain("The Google Calendar sign-in expired. Sign in again.");
    expect(calendar).not.toContain("The Google sign-in expired.");
    // The Access tab saves each change at once: the footer says so, with no Save.
    expect(get("edit-save-mode").dataset.mode).toBe("instant");
    expect(get("edit-save-mode").textContent).toBe("This tab saves each change right away.");
    expect(find("save-bot")).toBeNull();
    // Slack is turned off for this bot, so it shows with a way back on.
    expect(get("connectors-state-slack").textContent).toBe("Off");
    expect(find("connectors-on-slack")).not.toBeNull();
    // Apps the bot never used stay in the catalog.
    expect(find("connectors-app-notion")).toBeNull();
    const call = mock.state.calls.find((row) => row.method === "connectors.list");
    expect(call?.params).toEqual({ owner: { type: "account" }, profile: "default" });
  });

  it("connects an app in the browser and follows the sign-in to the end", async () => {
    await openConnectors();
    await waitFor(() => find("connectors-add") !== null, "the list");
    await click(get("connectors-add"));
    await waitFor(() => find("connectors-catalog") !== null, "the catalog");
    await type("connectors-search", "not");
    expect(find("connectors-catalog-github")).toBeNull();
    await click(get("connectors-pick-notion"));
    await waitFor(() => find("connectors-signin-waiting") !== null, "the waiting step");
    expect(opened).toEqual([expect.stringMatching(/^https:\/\/connect\.example\/notion\?op=/)]);
    await waitFor(() => find("connectors-signin-done") !== null, "the finished sign-in", 6000);
    await click(get("connectors-signin-close"));
    await waitFor(() => listText().includes("Notion"), "the new app in the list");
    expect(get("connectors-state-notion").textContent).toBe("Connected");
    expect(mock.state.connectorAccounts.default.some((row) => row.connector === "notion")).toBe(
      true,
    );
  });

  it("signs an expired account in again by its id", async () => {
    await openConnectors();
    await waitFor(() => find("connectors-reconnect-conn_calendar") !== null, "the expired account");
    await click(get("connectors-reconnect-conn_calendar"));
    await waitFor(() => find("connectors-signin") !== null, "the sign-in");
    const call = mock.state.calls.find((row) => row.method === "connectors.connect");
    expect(call?.params).toMatchObject({
      connectors: ["google_calendar"],
      reconnect: true,
      connection_id: "conn_calendar",
      profile: "default",
    });
    await waitFor(() => find("connectors-signin-done") !== null, "the repaired account", 6000);
    expect(
      mock.state.connectorAccounts.default.find((row) => row.connection_id === "conn_calendar")
        ?.status,
    ).toBe("active");
  });

  it("turns an app on and off for the bot, renames and removes an account", async () => {
    await openConnectors();
    await waitFor(() => find("connectors-on-slack") !== null, "the list");
    await click(get("connectors-on-slack"));
    // Back on with no account, Slack returns to the catalog.
    await waitFor(() => find("connectors-app-slack") === null, "Slack back on");
    expect(mock.state.connectorPolicy.default.disabled).not.toContain("slack");
    await pick("connectors-more-gmail", "connectors-off-gmail");
    await waitFor(() => get("connectors-state-gmail").textContent === "Off", "Gmail off");
    expect(mock.state.connectorPolicy.default.disabled).toContain("gmail");

    await pick("connectors-account-more-conn_gmail_work", "connectors-rename-conn_gmail_work");
    await waitFor(() => find("connectors-rename-form") !== null, "the rename form");
    await type("connectors-alias", "Conta Pessoal");
    await submit("connectors-rename-form");
    await waitFor(() => listText().includes("conta-pessoal"), "the new name");

    await pick("connectors-account-more-conn_gmail_work", "connectors-remove-conn_gmail_work");
    await waitFor(() => find("connectors-confirm-remove") !== null, "the confirmation");
    await submit("connectors-confirm-remove");
    await waitFor(() => find("connectors-account-conn_gmail_work") === null, "the removal");
    expect(
      mock.state.connectorAccounts.default.some((row) => row.connection_id === "conn_gmail_work"),
    ).toBe(false);
  });

  it("works on the bot that is open", async () => {
    await click(get("bot-pesquisa"));
    await waitFor(() => get("bot-pesquisa").className.includes("selected"), "the other bot");
    await openConnectors();
    await waitFor(() => find("connectors-empty") !== null, "the other bot's empty list");
    expect(find("connectors-bot")).toBeNull();
    expect(
      mock.state.calls.some(
        (call) => call.method === "connectors.accounts" && call.params.profile === "pesquisa",
      ),
    ).toBe(true);
  });

  it("says so when connectors are off on the gateway", async () => {
    mock.state.connectorsAvailable = false;
    await openConnectors();
    await waitFor(() => find("connectors-unavailable") !== null, "the notice");
    expect(find("connectors-add")).toBeNull();
  });

  it("says so when the gateway's Hermes has no connectors", async () => {
    process.env.HERMES_MOCK_NO_CONNECTORS = "1";
    await openConnectors();
    await waitFor(() => find("connectors-unsupported") !== null, "the notice");
  });
});

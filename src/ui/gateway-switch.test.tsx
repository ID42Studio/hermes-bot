/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "http://127.0.0.1:18751/"}
 */
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import { Root } from "./root";
import { carryPreviewSignIn } from "../gateways";

// The demo button signs in to window.location.origin, so the page origin and
// the mock port match.
const PORT = 18751;

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLDivElement;

function find(testId: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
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

const text = () => host.textContent ?? "";
const page = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

async function submitForm(form: HTMLElement) {
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
const botName = () => find("bot-default")?.textContent ?? "";

describe("switching gateways on the Hermes host", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let root: ReactRoot;

  beforeEach(async () => {
    localStorage.clear();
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
    const account = find("account-menu");
    if (account) {
      await click(account);
      await click(get("logout"));
      const confirm = find("confirm-logout");
      if (confirm) {
        await act(async () => {
          confirm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
      }
      await waitFor(() => find("demo-login") !== null, "sign-out");
    }
    carryPreviewSignIn(null);
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    await mock.close();
  });

  it("lists the host's gateways and opens another one through the relay", async () => {
    await waitFor(() => find("account-gateway") !== null, "the account line");
    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-homelab") !== null, "the gateway in the menu");
    expect(get("account-gateway").textContent).toBe("Este computador");
    await click(get("account-gateway-homelab"));

    // The mock's default bot has delegated work running, so the switch asks first.
    await waitFor(() => page("confirm-switch-gateway") !== null, "the busy confirmation");
    expect(page("confirm-switch-gateway")?.textContent).toContain("busy");
    await submitForm(page("confirm-switch-gateway")!);

    await waitFor(() => botName().includes("Atlas"), "the relayed gateway's bots");
    expect(text()).not.toContain("Pesquisa");
    await waitFor(() => get("account-gateway").textContent === "Homelab", "the open gateway");
    expect(localStorage.getItem("hermes-bot.preview-gateway")).toBe("homelab");

    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-own") !== null, "the way back");
    await click(get("account-gateway-own"));
    await waitFor(() => page("confirm-switch-gateway") !== null, "the busy confirmation");
    await submitForm(page("confirm-switch-gateway")!);
    await waitFor(() => botName().includes("Hermes"), "the host's bots again");
    expect(localStorage.getItem("hermes-bot.preview-gateway")).toBeNull();
  });

  it("offers a retry and the way back when a gateway of the host does not answer", async () => {
    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-office") !== null, "the unreachable gateway");
    expect(get("account-gateway-office").textContent).toContain("Ctrl+Shift+3");
    await click(get("account-gateway-office"));
    await waitFor(() => page("confirm-switch-gateway") !== null, "the busy confirmation");
    await submitForm(page("confirm-switch-gateway")!);

    await waitFor(() => find("gateway-unavailable") !== null, "the unreachable notice");
    await waitFor(() => text().includes("Escritório did not answer"), "the gateway's name");
    expect(find("onboarding-server")).toBeNull();

    await click(get("gateway-retry"));
    await waitFor(() => find("gateway-unavailable") === null, "the retry to start", 2000).catch(
      () => undefined,
    );
    await waitFor(() => find("gateway-retry") !== null, "the notice after the retry");
    await waitFor(() => !(get("gateway-retry") as HTMLButtonElement).disabled, "the retry to end");

    await click(get("gateway-back"));
    await waitFor(() => botName().includes("Hermes"), "the host's bots again");
    expect(localStorage.getItem("hermes-bot.preview-gateway")).toBeNull();
  });

  it("switches gateways with Ctrl+Shift and a number", async () => {
    await waitFor(() => find("account-gateway") !== null, "the account line");
    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-homelab") !== null, "the gateway list");
    await click(get("account-menu"));
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "@",
          code: "Digit2",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await waitFor(() => page("confirm-switch-gateway") !== null, "the busy confirmation");
    await submitForm(page("confirm-switch-gateway")!);
    await waitFor(() => botName().includes("Atlas"), "the relayed gateway's bots");
    expect(localStorage.getItem("hermes-bot.preview-gateway")).toBe("homelab");
  });

  it("names the chats that moved on a gateway while another one was open", async () => {
    await waitFor(() => find("account-gateway") !== null, "the account line");
    expect(find("gateway-news")).toBeNull();
    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-homelab") !== null, "the gateway list");
    await click(get("account-gateway-homelab"));
    await waitFor(() => page("confirm-switch-gateway") !== null, "the busy confirmation");
    await submitForm(page("confirm-switch-gateway")!);
    await waitFor(() => botName().includes("Atlas"), "the relayed gateway's bots");
    // Atlas has no marks from an earlier visit, so nothing is news yet.
    expect(find("gateway-news")).toBeNull();

    // Meanwhile, on the host, Pesquisa answers.
    const chat = mock.state.sessions.pesquisa?.find((row) => row.title === "Bot Chat");
    if (!chat) throw new Error("the mock has no Pesquisa chat");
    chat.messages.push({ role: "assistant", text: "Found three sources while you were away." });

    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-own") !== null, "the way back");
    await click(get("account-gateway-own"));
    const confirm = page("confirm-switch-gateway");
    if (confirm) await submitForm(confirm);
    await waitFor(() => botName().includes("Hermes"), "the host's bots again");
    await waitFor(() => find("gateway-news") !== null, "the news");
    expect(get("gateway-news").textContent).toContain("Pesquisa");
    expect(get("gateway-news").textContent).not.toContain("Hermes");
    expect(find("unread-pesquisa")).not.toBeNull();

    await click(get("gateway-news-dismiss"));
    expect(find("gateway-news")).toBeNull();
  });

  it("shows the gateways in Settings and names the provider's gateway", async () => {
    await click(get("account-menu"));
    await click(get("account-settings"));
    expect(get("settings-open-gateway").textContent).toContain("Este computador");
    await click(get("settings-open-gateway"));
    await waitFor(
      () => document.querySelector('[data-testid="gateways-section"]') !== null,
      "the section",
    );
    const section = document.querySelector<HTMLElement>('[data-testid="gateways-section"]')!;
    expect(section.textContent).toContain("Este computador");
    expect(section.textContent).toContain("Homelab");
    expect(section.querySelector('[data-testid="gateway-current"]')).not.toBeNull();
    expect(section.querySelector('[data-testid="gateway-switch-homelab"]')).not.toBeNull();
    await waitFor(
      () => document.querySelector('[data-testid="provider-target"]') !== null,
      "the provider's gateway",
    );
    expect(document.querySelector('[data-testid="provider-target"]')?.textContent).toContain(
      "Este computador",
    );
    await click(document.querySelector<HTMLElement>('[data-testid="settings-close"]')!);
  });
});

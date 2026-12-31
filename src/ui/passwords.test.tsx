/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "http://127.0.0.1:18761/"}
 */
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import { Root } from "./root";
import { carryPreviewSignIn } from "../gateways";

const PORT = 18761;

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

const listText = () => find("passwords-list")?.textContent ?? "";
const botName = () => find("bot-default")?.textContent ?? "";

async function openPasswords() {
  await click(get("account-menu"));
  await click(get("account-settings"));
  await waitFor(() => find("settings-access") !== null, "the Settings row");
  await click(get("settings-access"));
  await waitFor(() => find("settings-access-panel") !== null, "the Access tab");
  await waitFor(() => find("passwords") !== null, "the section");
}

/** Opens a row's ⋯ menu and picks an item in it. */
async function pick(more: string, item: string) {
  await click(get(more));
  await waitFor(() => find(item) !== null, item);
  await click(get(item));
}

const accessText = () => find("settings-access-panel")?.textContent ?? "";

describe("Passwords & Logins", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let root: ReactRoot;

  beforeEach(async () => {
    localStorage.clear();
    delete process.env.HERMES_MOCK_NO_VAULT;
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
    delete process.env.HERMES_MOCK_NO_VAULT;
    // Sign out first, so the app is not still dialing when the mock closes.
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

  it("lists, adds, edits and removes the open bot's logins without a password coming back", async () => {
    await openPasswords();
    await waitFor(() => listText().includes("GitHub"), "the saved logins");
    expect(accessText()).toContain("Este computador");
    expect(listText()).toContain("demo@example.com · github.com");
    expect(listText()).toContain("2FA");
    const listCall = mock.state.calls.find((call) => call.method === "vault.list");
    expect(listCall?.params.profile).toBe("default");

    await click(get("passwords-add"));
    await waitFor(() => find("passwords-form") !== null, "the add form");
    await submit("passwords-form");
    expect(get("passwords-form-error").textContent).toContain("github.com");

    await type("passwords-origin", "gitlab");
    await submit("passwords-form");
    expect(get("passwords-form-error").textContent).toContain("github.com");
    expect(get("passwords-site-note").textContent).not.toContain("https://");

    await type("passwords-origin", "gitlab.com/users/sign_in");
    expect(get("passwords-site-note").textContent).toContain("https://gitlab.com ");
    await type("passwords-identifier", "me@example.com");
    await type("passwords-password", "hunter2-secret");
    const password = get("passwords-password") as HTMLInputElement;
    const eye = () => password.parentElement!.querySelector("button")!;
    expect(password.type).toBe("password");
    expect(eye().getAttribute("aria-label")).toBe("Show Password");
    await click(eye());
    expect(password.type).toBe("text");
    expect(password.value).toBe("hunter2-secret");
    expect(eye().getAttribute("aria-label")).toBe("Hide Password");
    await click(eye());
    expect(password.type).toBe("password");
    await submit("passwords-form");
    await waitFor(() => listText().includes("me@example.com"), "the new login");
    const added = mock.state.vault.default.find((item) => item.origin === "https://gitlab.com");
    expect(added?.label).toBe("gitlab.com");
    expect(mock.state.vaultSecrets.get(added!.id)?.password).toBe("hunter2-secret");
    expect(document.body.innerHTML).not.toContain("hunter2-secret");

    await pick(`passwords-more-${added!.id}`, `passwords-edit-${added!.id}`);
    await waitFor(() => find("passwords-form") !== null, "the edit form");
    expect((get("passwords-password") as HTMLInputElement).value).toBe("");
    await type("passwords-label", "GitLab");
    await submit("passwords-form");
    await waitFor(() => listText().includes("GitLab"), "the renamed login");
    const update = mock.state.calls.find((call) => call.method === "vault.update");
    expect(update?.params.secret).toEqual({
      identifier_type: "email",
      identifier: "me@example.com",
    });
    expect(mock.state.vaultSecrets.get(added!.id)?.password).toBe("hunter2-secret");

    await pick(`passwords-more-${added!.id}`, `passwords-remove-${added!.id}`);
    await waitFor(() => find("passwords-confirm-remove") !== null, "the confirmation");
    await submit("passwords-confirm-remove");
    await waitFor(() => !listText().includes("GitLab"), "the removal");
    expect(mock.state.vault.default.some((item) => item.id === added!.id)).toBe(false);
  });

  it("works on the bot that is open", async () => {
    await click(get("bot-pesquisa"));
    await waitFor(() => get("bot-pesquisa").className.includes("selected"), "the other bot");
    await openPasswords();
    await waitFor(() => find("passwords-empty") !== null, "the other bot's empty vault");
    expect(find("passwords-bot")).toBeNull();
    expect(
      mock.state.calls.some(
        (call) => call.method === "vault.list" && call.params.profile === "pesquisa",
      ),
    ).toBe(true);
  });

  it("unlocks a password manager on the gateway and shows its logins as read-only", async () => {
    await openPasswords();
    await waitFor(() => find("passwords-manager-onepassword") !== null, "the manager row");
    expect(find("passwords-manager-bitwarden")).toBeNull();
    await click(get("passwords-unlock-onepassword"));
    await type("passwords-master", "wrong");
    await submit("passwords-unlock-form");
    await waitFor(() => find("passwords-unlock-error") !== null, "the refusal");
    expect(get("passwords-unlock-error").textContent).toContain("Wrong master password");

    await type("passwords-master", "demo");
    await submit("passwords-unlock-form");
    await waitFor(() => listText().includes("Netflix"), "the manager's logins");
    expect(find("passwords-edit-op_netflix")).toBeNull();
    expect(find("passwords-remove-op_netflix")).toBeNull();
    expect(get("passwords-item-op_netflix").textContent).toContain("1Password");
    expect(get("passwords-manager-onepassword").textContent).toContain("Unlocked");
  });

  it("shows the logins of the gateway that is open", async () => {
    await click(get("account-menu"));
    await waitFor(() => find("account-gateway-homelab") !== null, "the gateway in the menu");
    await click(get("account-gateway-homelab"));
    // The mock's default bot has delegated work running, so the switch asks first.
    await waitFor(() => find("confirm-switch-gateway") !== null, "the busy confirmation");
    await submit("confirm-switch-gateway");
    await waitFor(() => botName().includes("Atlas"), "the relayed gateway's bots");
    await openPasswords();
    await waitFor(() => find("passwords-empty") !== null, "Homelab's own, empty vault");
    expect(accessText()).toContain("Homelab");
    expect(find("passwords-managers")).toBeNull();
  });

  it("says so when the gateway has no Passwords & Logins", async () => {
    process.env.HERMES_MOCK_NO_VAULT = "1";
    await openPasswords();
    await waitFor(() => find("passwords-unsupported") !== null, "the notice");
    expect(find("passwords-add")).toBeNull();
  });
});

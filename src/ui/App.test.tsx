/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "http://127.0.0.1:18743/"}
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import { App } from "./App";
import { installOverlayEscape, resetOverlayState } from "./overlays";

// The page origin above and the mock port must match: the demo button signs in
// to window.location.origin, as it does in the browser preview.
const PORT = 18743;
const ORIGIN = `http://127.0.0.1:${PORT}`;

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

function page(testId: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!node) throw new Error(`missing [data-testid="${testId}"]`);
  return node;
}

function byLabel(label: string): HTMLElement {
  const node = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!node) throw new Error(`missing [aria-label="${label}"]`);
  return node;
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 4000) {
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

/** Set a controlled field the way a keystroke does, so React sees the change. */
async function type(node: HTMLElement, value: string) {
  const proto =
    node instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : node instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    setter?.call(node, value);
    node.dispatchEvent(
      new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}

async function submit(form: HTMLElement) {
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

const text = () => host.textContent ?? "";

describe("App against the mock gateway", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let root: Root;

  beforeEach(async () => {
    localStorage.clear();
    mock = await startMock({ port: PORT });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<App />));
    await waitFor(() => find("onboarding-server") !== null, "the sign-in form");
  });

  afterEach(async () => {
    // Sign out first so the reconnect loop stops before the gateway goes away.
    const account = find("account-menu");
    if (account) {
      await click(account);
      await click(get("logout"));
      const confirm = find("confirm-logout");
      if (confirm) await submit(confirm);
      await waitFor(() => find("onboarding-server") !== null, "sign-out");
    }
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    await mock.close();
  });

  async function demoSignIn() {
    await click(get("demo-login"));
    await waitFor(() => find("bot-default") !== null, "the bot list");
    await waitFor(() => text().includes("Hi, what can you do?"), "the default transcript");
  }

  it("shows the sign-in form with the demo shortcut in the browser", () => {
    expect(text()).toContain("Sign in to Hermes");
    expect(find("demo-login")).not.toBeNull();
    expect(find("sidebar")).toBeNull();
  });

  it("switches the sign-in form to Portuguese", async () => {
    const select = host.querySelector<HTMLSelectElement>("details.advanced select");
    if (!select) throw new Error("missing language select");
    await type(select, "pt-BR");
    expect(text()).toContain("Entrar no Hermes");
    expect(document.documentElement.lang).toBe("pt-BR");
  });

  it("switches the sign-in form to Simplified Chinese", async () => {
    const select = host.querySelector<HTMLSelectElement>("details.advanced select");
    if (!select) throw new Error("missing language select");
    await type(select, "zh-CN");
    expect(text()).toContain("登录 Hermes");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("loads a language on demand and keeps the last one picked", async () => {
    const select = host.querySelector<HTMLSelectElement>("details.advanced select");
    if (!select) throw new Error("missing language select");
    await type(select, "de");
    await type(select, "ja");
    await vi.waitFor(() => expect(document.documentElement.lang).toBe("ja"));
    expect(text()).toContain("Hermes にサインイン");
    await type(select, "en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("offers Hermes Cloud on the sign-in card and keeps that path in the installed app", async () => {
    await click(get("cloud-mode"));
    expect(find("onboarding-server")).toBeNull();
    expect(find("demo-login")).toBeNull();
    const dashboard = get("onboarding-dashboard") as HTMLInputElement;
    await type(dashboard, "http://hermes.example.com");
    expect(find("insecure-server")?.textContent).toContain("unencrypted");
    await type(dashboard, "https://hermes.example.com");
    expect(find("insecure-server")).toBeNull();
    await submit(host.querySelector("main.onboarding form")!);
    await waitFor(() => host.querySelector("main.onboarding .banner") !== null, "the banner");
    expect(text()).toContain("installed app");
    expect(find("sidebar")).toBeNull();
    await click(get("gateway-mode"));
    expect(find("onboarding-server")).not.toBeNull();
    expect(find("demo-login")).not.toBeNull();
  });

  it("warns about a plain http gateway on another machine", async () => {
    const server = get("onboarding-server") as HTMLInputElement;
    await type(server, "http://hermes.example.com");
    expect(find("insecure-server")?.textContent).toContain("unencrypted");
    await type(server, "https://hermes.example.com");
    expect(find("insecure-server")).toBeNull();
    await type(server, ORIGIN);
    expect(find("insecure-server")).toBeNull();
  });

  it("keeps the form and shows a banner on a wrong password", async () => {
    const [server, user, password] = Array.from(
      host.querySelectorAll<HTMLInputElement>("main.onboarding input:not([type=checkbox])"),
    );
    await type(server!, ORIGIN);
    await type(user!, "demo");
    await type(password!, "nope");
    await submit(host.querySelector("main.onboarding form")!);
    await waitFor(() => host.querySelector("main.onboarding .banner") !== null, "the banner");
    expect(find("sidebar")).toBeNull();
    expect(find("onboarding-server")).not.toBeNull();
  });

  it("signs in with the form and opens the default bot", async () => {
    const [server, user, password] = Array.from(
      host.querySelectorAll<HTMLInputElement>("main.onboarding input:not([type=checkbox])"),
    );
    await type(server!, ORIGIN);
    await type(user!, "demo");
    await type(password!, "demo");
    await submit(host.querySelector("main.onboarding form")!);
    await waitFor(() => find("bot-default") !== null, "the bot list");
    expect(get("bot-default").className).toContain("selected");
    expect(get("connection").textContent).toContain("Connected");
    expect(host.querySelector(".topbar .titles strong")?.textContent).toBe("Hermes");
    expect(get("sidebar").classList.contains("open")).toBe(false);
  });

  it("opens the desktop drawer over the chat and Escape closes it", async () => {
    await demoSignIn();
    await click(get("menu"));
    expect(get("sidebar").classList.contains("open")).toBe(true);
    await press("Escape");
    expect(get("sidebar").classList.contains("open")).toBe(false);
  });

  it("moves the selection when another bot is picked", async () => {
    await demoSignIn();
    await click(get("bot-pesquisa"));
    await waitFor(
      () => host.querySelector(".topbar .titles strong")?.textContent === "Pesquisa",
      "the Pesquisa title",
    );
    expect(get("bot-pesquisa").className).toContain("selected");
    expect(get("bot-default").className).not.toContain("selected");
  });

  it("sends from the composer and shows the reply", async () => {
    await demoSignIn();
    const composer = get("composer") as HTMLTextAreaElement;
    await waitFor(() => !composer.disabled, "the composer to enable");
    await type(composer, "summarize the notes");
    await submit(composer.form!);
    await waitFor(
      () => get("message-list").textContent?.includes("Got it: summarize the notes") ?? false,
      "the reply",
    );
    expect(get("message-list").textContent).toContain("summarize the notes");
    expect((get("composer") as HTMLTextAreaElement).value).toBe("");
  });

  it("opens, switches and closes the side panel, and remembers it", async () => {
    await demoSignIn();
    expect(find("side-panel")).toBeNull();
    const toggle = get("panel-toggle");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await click(toggle);
    expect(find("side-panel")).not.toBeNull();
    expect(get("panel-toggle").getAttribute("aria-pressed")).toBe("true");
    expect(get("panel-tab-activity").getAttribute("aria-selected")).toBe("true");
    expect(localStorage.getItem("hermes.sidePanel.open")).toBe("1");

    await click(get("panel-tab-library"));
    expect(get("panel-tab-library").getAttribute("aria-selected")).toBe("true");
    expect(localStorage.getItem("hermes.sidePanel.tab")).toBe("library");

    await click(get("panel-close"));
    expect(find("side-panel")).toBeNull();
    expect(localStorage.getItem("hermes.sidePanel.open")).toBe("0");
  });

  it("closes the side panel with Escape", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    expect(find("side-panel")).not.toBeNull();
    await press("Escape");
    expect(find("side-panel")).toBeNull();
  });

  it("opens the bot settings from the panel and goes back with Back", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    await click(get("panel-settings"));
    await waitFor(() => find("edit-bot-form") !== null, "the bot settings");
    expect(find("panel-tab-activity")).toBeNull();
    // Back and the footer are the ways out; the Edit bot button hides.
    expect(find("panel-settings")).toBeNull();

    await click(get("panel-back"));
    expect(find("edit-bot-form")).toBeNull();
    expect(find("panel-tab-activity")).not.toBeNull();
  });

  it("names the bot in one compact row with a labeled edit button", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    const identity = get("panel-identity");
    expect(identity.textContent).toBe("Hermes");
    expect(identity.children.length).toBe(2);
    expect(get("panel-settings").textContent).toBe("Edit bot");
    // The panel body opens on the tabs, not on a second large avatar.
    expect(get("side-panel").querySelector(".side-body")?.previousElementSibling?.className).toBe(
      "segmented",
    );
  });

  it("titles the header with the conversation opened from the panel", async () => {
    await demoSignIn();
    expect(host.querySelector(".topbar .titles span")?.textContent).toBe("Continuous chat");
    await click(get("panel-toggle"));
    await waitFor(() => find("history-list") !== null, "the conversation list");
    await click(get("session-s-files").querySelector("button")!);
    await waitFor(() => find("history-back") !== null, "the stored conversation");
    expect(host.querySelector(".topbar .titles span")?.textContent).toBe("Notebook files");

    await click(get("history-back"));
    await waitFor(() => find("history-back") === null, "the bot chat");
    expect(host.querySelector(".topbar .titles span")?.textContent).toBe("Continuous chat");
  });

  it("keeps a scheduled task to its switch and run, with the rest in a menu", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    await waitFor(() => find("job-job-briefing") !== null, "the scheduled task");
    expect(find("cron-run-job-briefing")).not.toBeNull();
    expect(find("cron-job-briefing")?.getAttribute("role")).toBe("switch");
    expect(find("cron-edit-job-briefing")).toBeNull();

    await click(get("cron-more-job-briefing"));
    expect(find("cron-edit-job-briefing")).not.toBeNull();
    expect(find("cron-history-job-briefing")).not.toBeNull();
    expect(find("cron-open-job-briefing")).not.toBeNull();
  });

  it("keeps Duplicate out of the danger zone", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    await click(get("panel-settings"));
    await waitFor(() => find("edit-bot-form") !== null, "the bot settings");
    expect(get("copy-zone").contains(get("duplicate-bot"))).toBe(true);
    expect(get("danger-zone").contains(get("duplicate-bot"))).toBe(false);
  });

  it("explains the library before the search, with one search label", async () => {
    await demoSignIn();
    await click(get("panel-toggle"));
    await click(get("panel-tab-library"));
    const pane = get("files-sheet");
    expect(pane.firstElementChild?.className).toBe("note");
    const search = get("library-search") as HTMLInputElement;
    expect(search.getAttribute("aria-label")).toBe("Search files");
    expect(pane.textContent).not.toContain("Search files");
  });

  it("opens a library file in the preview and leaves the panel open", async () => {
    installOverlayEscape();
    await demoSignIn();
    await click(get("panel-toggle"));
    await click(get("panel-tab-library"));
    const search = get("library-search") as HTMLInputElement;
    await type(search, "index");
    const libraryCard = get("side-panel").querySelector("[data-testid=file-card]")!;
    await click(libraryCard.querySelector("[data-testid=file-preview]")!);
    await waitFor(() => find("document-panel") !== null, "the document preview");
    expect(find("side-panel")).not.toBeNull();
    expect(get("panel-tab-library").getAttribute("aria-selected")).toBe("true");
    expect(search.value).toBe("index");

    await press("Escape");
    await waitFor(() => find("document-panel") === null, "the preview to close");
    expect(find("side-panel")).not.toBeNull();
    expect((get("library-search") as HTMLInputElement).value).toBe("index");

    await click(get("side-panel").querySelector("button.file-face")!);
    await waitFor(() => find("document-panel") !== null, "the preview from the row");
    expect(find("side-panel")).not.toBeNull();
    await click(get("document-close"));
    expect(find("document-panel")).toBeNull();
    expect(find("side-panel")).not.toBeNull();
  });

  it("creates a bot from the sidebar dialog", async () => {
    await demoSignIn();
    await click(get("new-bot"));
    await type(get("new-bot-name"), "notas");
    await type(get("new-bot-description"), "Keeps notes");
    await submit(get("new-bot-form"));
    await waitFor(() => find("bot-notas") !== null, "the new bot");
    expect(find("new-bot-form")).toBeNull();
    expect(get("bot-notas").className).toContain("selected");
  });

  it("deletes a bot from its sidebar menu, opened with a right click", async () => {
    await demoSignIn();
    await waitFor(() => find("bot-pesquisa") !== null, "the second bot");
    const row = get("bot-pesquisa").parentElement!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    const remove = get("bot-delete-pesquisa");
    expect(remove.className).toBe("danger");
    expect(remove.previousElementSibling?.className).toBe("menu-sep");
    await click(remove);
    const dialog = get("confirm-delete-bot-sidebar");
    const confirm = dialog.querySelector<HTMLButtonElement>("button.danger")!;
    expect(confirm.disabled).toBe(true);
    await type(get("delete-confirm-name-sidebar"), "pesquisa");
    expect(confirm.disabled).toBe(false);
    await submit(dialog);
    await waitFor(() => find("bot-pesquisa") === null, "the bot to go away");
    expect(find("confirm-delete-bot-sidebar")).toBeNull();
  });

  it("offers no delete for the default bot", async () => {
    await demoSignIn();
    await click(get("edit-bot-default"));
    expect(find("edit-bot-action-default")).not.toBeNull();
    expect(find("bot-delete-default")).toBeNull();
  });

  it("opens a room from the sidebar", async () => {
    await demoSignIn();
    await waitFor(() => find("room-room-planejamento") !== null, "the room list");
    await click(get("room-room-planejamento"));
    await waitFor(() => find("room-log") !== null, "the room log");
    expect(host.querySelector(".topbar .titles strong")?.textContent).toBe("Planning");
    expect(host.querySelector(".topbar .titles span")?.textContent).toContain("Pesquisa");
  });

  async function openRoomSettings(extraBot = "") {
    await demoSignIn();
    if (extraBot) {
      await click(get("new-bot"));
      await type(get("new-bot-name"), extraBot);
      await submit(get("new-bot-form"));
      await waitFor(() => find(`bot-${extraBot}`) !== null, "the new bot");
    }
    await waitFor(() => find("room-room-planejamento") !== null, "the room list");
    await click(get("room-room-planejamento"));
    await waitFor(() => find("room-log") !== null, "the room log");
    await click(get("panel-toggle"));
    await click(get("panel-settings"));
    await waitFor(() => find("room-menu") !== null, "the room settings");
  }

  async function hostCalls(method: string): Promise<Array<{ params: Record<string, unknown> }>> {
    const calls = (await fetch(`${ORIGIN}/mock/calls`).then((response) =>
      response.json(),
    )) as Array<{
      method: string;
      params: Record<string, unknown>;
    }>;
    return calls.filter((call) => call.method === method);
  }

  it("adds and removes bots of an existing room", async () => {
    await openRoomSettings("notas");
    await click(get("room-members"));
    await waitFor(() => find("room-members-form") !== null, "the room bots form");
    // Leaving one bot is refused before the gateway is asked.
    await click(get("room-member-pesquisa"));
    await submit(get("room-members-form"));
    expect(get("room-members-form").textContent).toContain("2 to 6");
    await click(get("room-member-pesquisa"));
    await click(get("room-add-notas"));
    await submit(get("room-members-form"));
    await waitFor(() => find("room-members-form") === null, "the saved roster");
    const [update] = await hostCalls("groups.members.update");
    expect(update.params.expected_revision).toBe(1);
    expect((update.params.members as Array<{ profile: string }>).map((m) => m.profile)).toEqual([
      "default",
      "pesquisa",
      "notas",
    ]);
  });

  it("chooses the room's lead without blanking its purpose", async () => {
    await openRoomSettings();
    await click(get("room-context"));
    await waitFor(() => find("room-routing") !== null, "the routing choice");
    await type(get("room-purpose"), "Plan the trip");
    await click(get("room-routing-lead"));
    await type(get("room-lead"), "pesquisa");
    await submit(get("room-context-form"));
    await waitFor(() => find("room-context-form") === null, "the saved context");
    const [saved] = await hostCalls("groups.context");
    expect(saved.params).toMatchObject({
      purpose: "Plan the trip",
      routing: "lead",
      lead_member_id: "pesquisa",
    });
    expect(typeof saved.params.event_id).toBe("string");

    // Reopening reads it back from the gateway.
    await click(get("room-context"));
    await waitFor(() => find("room-lead") !== null, "the saved lead");
    expect((get("room-lead") as HTMLSelectElement).value).toBe("pesquisa");
    expect((get("room-purpose") as HTMLInputElement).value).toBe("Plan the trip");
  });

  it("invites a bot from another gateway of the host", async () => {
    await openRoomSettings();
    await click(get("room-invite"));
    await waitFor(() => find("room-invite-bot") !== null, "the other gateway's bots");
    await submit(get("room-invite-form"));
    await waitFor(() => find("room-invite-form") === null, "the invited bot");
    const [seat] = await hostCalls("groups.members.update");
    const members = seat.params.members as Array<{ target?: { kind?: string } }>;
    expect(members.at(-1)?.target?.kind).toBe("peer");
    const [bind] = await hostCalls("groups.peer.register");
    expect(bind.params).toMatchObject({ room_id: "room-planejamento", target_profile: "default" });
  });

  it("opens and closes the account settings", async () => {
    await demoSignIn();
    await click(byLabel("Settings"));
    await waitFor(() => find("settings") !== null, "the settings dialog");
    // Settings opens on its list of sections; the account opens in place.
    expect(find("settings-server")).toBeNull();
    expect(get("settings-open-account").textContent).toContain("demo@");
    await click(get("settings-open-account"));
    expect((get("settings-server") as HTMLInputElement).value).toBe(ORIGIN);
    expect((get("settings-username") as HTMLInputElement).value).toBe("demo");
    await click(get("settings-back"));
    expect(find("settings-server")).toBeNull();
    expect(find("settings-open-general")).not.toBeNull();
    await click(get("settings-close"));
    expect(find("settings")).toBeNull();
  });

  it("saves a provider key before the model list, then the chosen model", async () => {
    await demoSignIn();
    await click(byLabel("Settings"));
    await click(get("settings-open-gateway"));
    await waitFor(() => {
      const select = find("provider-select");
      return (
        select instanceof HTMLSelectElement &&
        Array.from(select.options).some((option) => option.value === "openai-api")
      );
    }, "the provider list");
    // The Gateway section has only the provider's own Save, no account form.
    expect(find("settings-save")).toBeNull();
    await type(get("provider-select"), "openai-api");
    await waitFor(() => find("provider-model") instanceof HTMLInputElement, "the model name field");
    expect((get("provider-save") as HTMLButtonElement).disabled).toBe(true);
    await type(get("provider-key"), "fixture-key");
    expect((get("provider-save") as HTMLButtonElement).disabled).toBe(false);
    await click(get("provider-save"));
    await waitFor(
      () => find("provider-model") instanceof HTMLSelectElement,
      "the model list after the key",
    );
    const model = get("provider-model") as HTMLSelectElement;
    expect(Array.from(model.options).map((option) => option.value)).toEqual([
      "example-small",
      "example-large",
    ]);
    expect(model.value).toBe("example-small");
    expect((get("provider-key") as HTMLInputElement).value).toBe("");
    expect(find("settings-password")).toBeNull();
    expect(text()).not.toContain("fixture-key");
    expect(JSON.stringify(localStorage)).not.toContain("fixture-key");
    expect(get("provider-key-status").textContent).toContain("A key is saved on the gateway.");
    expect(text()).not.toContain("This provider signs in on the gateway.");

    const savedKey = await fetch(`${ORIGIN}/mock/provider`, { credentials: "include" }).then(
      (response) => response.json(),
    );
    expect(savedKey).toMatchObject({
      provider: "mock",
      model: "mock-model",
      keys: { OPENAI_API_KEY: true },
    });

    await click(get("provider-save"));
    const modelStarted = Date.now();
    let stored = await fetch(`${ORIGIN}/mock/provider`, { credentials: "include" }).then(
      (response) => response.json(),
    );
    while (stored.model !== "example-small") {
      if (Date.now() - modelStarted > 4000) throw new Error("timed out waiting for the main model");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
      stored = await fetch(`${ORIGIN}/mock/provider`, { credentials: "include" }).then((response) =>
        response.json(),
      );
    }
    const env = await fetch(`${ORIGIN}/api/env`, { credentials: "include" }).then((response) =>
      response.json(),
    );
    expect(env.OPENAI_API_KEY.is_set).toBe(true);
    expect(JSON.stringify(env)).not.toContain("fixture-key");
    expect(stored).toMatchObject({
      provider: "openai-api",
      model: "example-small",
      keys: { OPENAI_API_KEY: true },
    });
    expect(JSON.stringify(stored)).not.toContain("fixture-key");
    await waitFor(() => {
      const close = find("settings-close");
      return close instanceof HTMLButtonElement && !close.disabled;
    }, "the settings dialog to unlock");

    await click(get("settings-close"));
    expect(find("settings")).toBeNull();
    installOverlayEscape();
    await click(get("model-open"));
    await waitFor(
      () => document.querySelector("[data-testid='model-pin-mock-model']") !== null,
      "the session model in the menu",
    );
    await press("Escape");
    expect(document.querySelector("[data-testid='model-menu']")).toBeNull();
    resetOverlayState();
  });

  it("reloads the model list when the key is stored and the model save fails", async () => {
    await demoSignIn();
    await click(byLabel("Settings"));
    await click(get("settings-open-gateway"));
    await waitFor(() => {
      const select = find("provider-select");
      return (
        select instanceof HTMLSelectElement &&
        Array.from(select.options).some((option) => option.value === "example-listed")
      );
    }, "the provider list");
    await type(get("provider-select"), "example-listed");
    await waitFor(() => find("provider-model") instanceof HTMLSelectElement, "the listed models");
    expect(get("provider-key-status").textContent).toContain("No key saved yet.");
    await type(get("provider-model"), "example-broken");
    await type(get("provider-key"), "fixture-key");
    await click(get("provider-save"));
    await waitFor(
      () => (find("provider-error")?.textContent ?? "").includes("cannot be selected"),
      "the model error",
    );
    expect(find("provider-model")).toBeInstanceOf(HTMLSelectElement);
    expect(
      Array.from((get("provider-model") as HTMLSelectElement).options).map(
        (option) => option.value,
      ),
    ).toEqual(["example-small", "example-broken"]);
    expect(get("provider-key-status").textContent).toContain("A key is saved on the gateway.");
    expect(text()).not.toContain("This provider signs in on the gateway.");
    expect(text()).not.toContain("fixture-key");
    const stored = await fetch(`${ORIGIN}/mock/provider`, { credentials: "include" }).then(
      (response) => response.json(),
    );
    expect(stored).toMatchObject({
      provider: "mock",
      model: "mock-model",
      keys: { EXAMPLE_LISTED_API_KEY: true },
    });
    expect(JSON.stringify(stored)).not.toContain("fixture-key");
  });

  it("replaces a saved provider key from the field and can remove it", async () => {
    const nextKey = "fixture-key-next";
    async function envLog(): Promise<Array<{ op: string; key: string; value?: string }>> {
      return fetch(`${ORIGIN}/mock/env-log`, { credentials: "include" }).then((response) =>
        response.json(),
      );
    }

    await demoSignIn();
    await click(byLabel("Settings"));
    await click(get("settings-open-gateway"));
    await waitFor(() => {
      const select = find("provider-select");
      return (
        select instanceof HTMLSelectElement &&
        Array.from(select.options).some((option) => option.value === "openai-api")
      );
    }, "the provider list");
    await type(get("provider-select"), "openai-api");
    await waitFor(() => find("provider-model") instanceof HTMLInputElement, "the model name field");
    await type(get("provider-key"), "fixture-key");
    await click(get("provider-save"));
    await waitFor(
      () => find("provider-model") instanceof HTMLSelectElement,
      "the model list after the key",
    );
    expect(find("provider-key")).not.toBeNull();
    expect(text()).not.toContain("This provider signs in on the gateway.");
    expect(get("provider-key-status").textContent).toContain("A key is saved on the gateway.");
    expect(get("provider-key-status").textContent).toContain("Leave blank to keep the saved key.");
    expect(find("provider-remove")).not.toBeNull();
    expect((get("provider-key") as HTMLInputElement).value).toBe("");
    expect(text()).not.toContain("fixture-key");

    await type(get("provider-key"), nextKey);
    await click(get("provider-save"));
    const started = Date.now();
    let log = await envLog();
    const replaced = () =>
      log.some(
        (entry) => entry.op === "set" && entry.key === "OPENAI_API_KEY" && entry.value === nextKey,
      ) && (get("provider-key") as HTMLInputElement).value === "";
    while (!replaced()) {
      if (Date.now() - started > 4000) throw new Error("timed out waiting for the replacement key");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
      log = await envLog();
    }
    expect((get("provider-key") as HTMLInputElement).value).toBe("");
    expect(text()).not.toContain(nextKey);
    expect(text()).not.toContain("fixture-key");
    expect(get("provider-key-status").textContent).toContain("A key is saved on the gateway.");
    expect(find("provider-remove")).not.toBeNull();
    const stored = await fetch(`${ORIGIN}/mock/provider`, { credentials: "include" }).then(
      (response) => response.json(),
    );
    expect(stored).toMatchObject({
      provider: "openai-api",
      model: "example-small",
      keys: { OPENAI_API_KEY: true },
    });
    expect(JSON.stringify(stored)).not.toContain(nextKey);

    const beforeBlank = await envLog();
    await click(get("provider-save"));
    await waitFor(() => get("provider-save").textContent === "Save provider", "the blank save");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(await envLog()).toEqual(beforeBlank);

    await click(get("provider-remove"));
    await click(get("provider-remove-yes"));
    await waitFor(
      () => (find("provider-key-status")?.textContent ?? "").includes("No key saved yet."),
      "the removed key",
    );
    const removed = await envLog();
    expect(removed.at(-1)).toEqual({ op: "delete", key: "OPENAI_API_KEY" });
    expect(find("provider-remove")).toBeNull();
    expect(text()).not.toContain(nextKey);

    await click(get("settings-close"));
    expect(find("settings")).toBeNull();
  });

  it("shows the app and gateway versions in About, from the account menu and Settings", async () => {
    await demoSignIn();
    await click(get("account-menu"));
    await click(get("account-about"));
    await waitFor(() => find("about") !== null, "the about dialog");
    expect(get("about-version").textContent).toContain(`Version ${__APP_VERSION__}`);
    expect(get("about-platform").textContent).toContain("browser preview");
    await waitFor(() => get("about-gateway").textContent === "0.13.0 · 2026-12-01", "the gateway");
    expect(get("about-notes").getAttribute("href")).toBe(
      `https://github.com/ID42Studio/hermes-bot/releases/tag/v${__APP_VERSION__}`,
    );
    // About opens as a section of Settings, with a way back to the list.
    expect(document.getElementById("settings-title")?.textContent).toBe("About");
    await click(get("settings-back"));
    expect(find("about")).toBeNull();
    expect(find("settings-about")?.textContent).toContain(`Version ${__APP_VERSION__}`);
    await click(get("settings-about"));
    await waitFor(() => find("about") !== null, "About again");
    await click(get("settings-close"));
    expect(find("settings")).toBeNull();
  });

  it("lists the shortcuts on Ctrl+/ and starts a conversation on Ctrl+N", async () => {
    await demoSignIn();
    await press("/", { ctrlKey: true, code: "Slash" });
    await waitFor(() => find("settings-shortcuts") !== null, "the shortcut list");
    expect(document.getElementById("settings-title")?.textContent).toBe("Keyboard shortcuts");
    await click(get("settings-close"));

    expect(host.querySelector(".topbar .titles span")?.textContent).toBe("Continuous chat");
    await press("n", { ctrlKey: true });
    await waitFor(
      () => host.querySelector(".topbar .titles span")?.textContent === "New conversation",
      "the new conversation",
    );
  });

  it("asks before signing out, and cancel keeps the session", async () => {
    await demoSignIn();
    await click(get("account-menu"));
    await click(get("logout"));
    const dialog = get("confirm-logout");
    const cancel = Array.from(dialog.querySelectorAll("button")).find(
      (button) => button.textContent === "Cancel",
    );
    await click(cancel!);
    expect(find("confirm-logout")).toBeNull();
    expect(find("sidebar")).not.toBeNull();

    await click(get("account-menu"));
    await click(get("logout"));
    await submit(get("confirm-logout"));
    await waitFor(() => find("onboarding-server") !== null, "the sign-in form");
    expect(find("sidebar")).toBeNull();
  });

  async function sendChat(value: string) {
    await waitFor(() => get("send").getAttribute("aria-label") === "Send", "the send button");
    await type(get("composer"), value);
    await click(get("send"));
  }

  it("answers a vault login and a secret in secure windows", async () => {
    await demoSignIn();
    await sendChat("NEEDS_VAULT_SAVE");
    await waitFor(() => document.querySelector("[data-testid=vault-save]") !== null, "save login");
    expect(document.body.textContent).toContain("notes");
    expect(document.body.textContent).toContain("http://127.0.0.1:9");
    expect((page("vault-save-password") as HTMLInputElement).type).toBe("password");
    expect((page("vault-save-submit") as HTMLButtonElement).disabled).toBe(true);
    await type(page("vault-save-identifier"), "ada@example.test");
    await type(page("vault-save-password"), "fixture-pw");
    expect(document.body.textContent).not.toContain("fixture-pw");
    await click(page("vault-save-submit"));
    await waitFor(
      () =>
        document.querySelector("[data-testid=vault-save]") === null &&
        text().includes("Got it: NEEDS_VAULT_SAVE"),
      "the reply after saving",
    );
    expect(document.body.textContent).not.toContain("fixture-pw");
    expect(text()).not.toContain("fixture-pw");
    const replies = (await fetch(`${ORIGIN}/mock/replies`).then((response) =>
      response.json(),
    )) as Array<{ result?: { value?: string } }>;
    const saved = replies.find(
      (reply) =>
        typeof reply.result?.value === "string" && reply.result.value.includes("fixture-pw"),
    );
    expect(JSON.parse(saved?.result?.value ?? "{}")).toEqual({
      identifier: "ada@example.test",
      password: "fixture-pw",
    });
    const calls = JSON.stringify(
      await fetch(`${ORIGIN}/mock/calls`).then((response) => response.json()),
    );
    expect(calls).not.toContain("fixture-pw");

    await sendChat("NEEDS_SECRET");
    await waitFor(() => document.querySelector("[data-testid=secret-env]") !== null, "the secret");
    expect(page("secret-env").textContent).toBe("SERVICE_TOKEN");
    expect(document.body.textContent).toContain("Enter the service token.");
    expect(host.querySelector("[data-testid=secret]")).toBeNull();
    await type(page("secret-input"), "fixture-token");
    expect(document.body.textContent).not.toContain("fixture-token");
    await click(page("secret-input").closest("form")!.querySelector("button.primary")!);
    await waitFor(
      () =>
        document.querySelector("[data-testid=secret]") === null &&
        text().includes("Got it: NEEDS_SECRET"),
      "the reply after the secret",
    );
    expect(document.body.textContent).not.toContain("fixture-token");
  });

  it("keeps a sudo prompt inline and can leave a vault locked", async () => {
    await demoSignIn();
    await sendChat("NEEDS_SUDO");
    await waitFor(() => find("sudo") !== null, "the sudo card");
    expect(get("sudo").tagName).toBe("ARTICLE");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await type(get("sudo-input"), "fixture-sudo");
    await click(get("sudo").querySelector("button.primary")!);
    await waitFor(() => text().includes("Got it: NEEDS_SUDO"), "the reply after sudo");
    expect(text()).not.toContain("fixture-sudo");

    await sendChat("NEEDS_VAULT_UNLOCK");
    await waitFor(() => document.querySelector("[data-testid=vault-unlock]") !== null, "unlock");
    expect(document.body.textContent).toContain("Unlock Notes");
    const keep = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Keep locked",
    );
    if (!(keep instanceof HTMLButtonElement)) throw new Error("missing keep locked");
    await click(keep);
    await waitFor(
      () => document.querySelector("[data-testid=vault-unlock]") === null,
      "unlock closed",
    );
    const replies = (await fetch(`${ORIGIN}/mock/replies`).then((response) =>
      response.json(),
    )) as Array<{ result?: { value?: string } }>;
    expect(replies.some((reply) => reply.result?.value === "")).toBe(true);

    await sendChat("NEEDS_VAULT_CODE");
    await waitFor(() => document.querySelector("[data-testid=vault-code]") !== null, "the code");
    expect(document.body.textContent).toContain("Code from the sign-in message.");
    expect((page("vault-code-input") as HTMLInputElement).type).toBe("password");
    await type(page("vault-code-input"), "123456");
    expect(document.body.textContent).not.toContain("123456");
    await click(page("vault-code-submit"));
    await waitFor(() => text().includes("Got it: NEEDS_VAULT_CODE"), "the reply after the code");
    expect(document.body.textContent).not.toContain("123456");
    expect(text()).not.toContain("123456");
  });

  it("lands on the bots list after a phone cold start and returns there from a chat", async () => {
    installOverlayEscape();
    document.documentElement.classList.add("android");
    try {
      await act(async () => root.unmount());
      root = createRoot(host);
      await act(async () => root.render(<App />));
      await waitFor(() => find("onboarding-server") !== null, "the sign-in form");
      await demoSignIn();
      expect(get("sidebar").classList.contains("open")).toBe(true);

      await press("Escape");
      expect(get("sidebar").classList.contains("open")).toBe(true);

      await click(get("bot-pesquisa"));
      await waitFor(
        () => host.querySelector(".topbar .titles strong")?.textContent === "Pesquisa",
        "the Pesquisa title",
      );
      expect(get("sidebar").classList.contains("open")).toBe(false);

      await press("Escape");
      expect(get("sidebar").classList.contains("open")).toBe(true);

      await waitFor(() => find("room-room-planejamento") !== null, "the room list");
      await click(get("room-room-planejamento"));
      await waitFor(() => find("room-log") !== null, "the room log");
      expect(get("sidebar").classList.contains("open")).toBe(false);
      await click(get("menu"));
      expect(get("sidebar").classList.contains("open")).toBe(true);
    } finally {
      document.documentElement.classList.remove("android");
    }
  });
});

/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "../i18n";
import type { FoundUpdate } from "../updater/client";
import { FIRST_CHECK_DELAY_MS } from "../updater/policy";
import { UpdateCard, UpdateStatus } from "./update-card";
import { useUpdater, type Updater, type UpdaterClient } from "./useUpdater";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: MessageKey) => translate("en", key);

function fakeClient(options: { enabled?: boolean; update?: FoundUpdate | null; fail?: boolean }) {
  const calls = { find: 0, restart: 0 };
  const client: UpdaterClient = {
    enabled: async () => options.enabled ?? true,
    find: async () => {
      calls.find += 1;
      if (options.fail) throw new Error("offline");
      return options.update ?? null;
    },
    restart: async () => {
      calls.restart += 1;
    },
  };
  return { client, calls };
}

const hook: { current: Updater | null } = { current: null };
function Harness(props: { client: UpdaterClient }) {
  const updater = useUpdater(props.client);
  hook.current = updater;
  return (
    <>
      <UpdateCard t={t} updater={updater} />
      <UpdateStatus t={t} updater={updater} />
    </>
  );
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function mount(client: UpdaterClient) {
  await act(async () => {
    root.render(<Harness client={client} />);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function click(id: string) {
  await act(async () => {
    find(id)!.click();
  });
}

describe("automatic updates", () => {
  it("shows nothing in a build without the updater", async () => {
    const { client, calls } = fakeClient({ enabled: false });
    await mount(client);
    await advance(FIRST_CHECK_DELAY_MS * 2);
    expect(calls.find).toBe(0);
    expect(find("update-card")).toBeNull();
    expect(find("about-update")).toBeNull();
  });

  it("checks after start, installs with progress and offers a restart", async () => {
    let finish: () => void = () => undefined;
    const update: FoundUpdate = {
      version: "0.16.0",
      install: (onProgress) =>
        new Promise<void>((resolve) => {
          onProgress(0, 200);
          onProgress(50, 200);
          finish = resolve;
        }),
    };
    const { client, calls } = fakeClient({ update });
    await mount(client);
    expect(find("about-update-status")!.textContent).toBe("Not checked yet");
    await advance(FIRST_CHECK_DELAY_MS);
    expect(calls.find).toBe(1);
    expect(find("update-card")!.textContent).toContain("Version 0.16.0 is available");

    await click("update-install");
    expect(find("update-card")!.textContent).toContain("Downloading version 0.16.0");
    expect(find("about-update-status")!.textContent).toContain("25%");
    await act(async () => finish());
    expect(find("update-card")!.textContent).toContain("Version 0.16.0 is installed");

    await click("update-restart");
    expect(calls.restart).toBe(1);
  });

  it("hides a version for a day on Later, and keeps it in About", async () => {
    const update: FoundUpdate = { version: "0.16.0", install: async () => undefined };
    const { client } = fakeClient({ update });
    await mount(client);
    await advance(FIRST_CHECK_DELAY_MS);
    await click("update-later");
    expect(find("update-card")).toBeNull();
    expect(find("about-update-install")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("hermes-bot.update-snooze")!).version).toBe("0.16.0");
  });

  it("stays quiet when a scheduled check fails, and says so in About", async () => {
    const { client } = fakeClient({ fail: true });
    await mount(client);
    await advance(FIRST_CHECK_DELAY_MS);
    expect(find("update-card")).toBeNull();
    expect(find("about-update-status")!.textContent).toBe("Could not check right now");
    expect(find("about-update-check")).not.toBeNull();
  });

  it("lets the person retry a failed install", async () => {
    let attempts = 0;
    const update: FoundUpdate = {
      version: "0.16.0",
      install: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("signature");
      },
    };
    const { client } = fakeClient({ update });
    await mount(client);
    await advance(FIRST_CHECK_DELAY_MS);
    await click("update-install");
    expect(find("update-card")!.textContent).toContain("Could not install version 0.16.0");
    await click("update-retry");
    expect(attempts).toBe(2);
    expect(find("update-card")!.textContent).toContain("is installed");
  });

  it("reports the latest version after a manual check", async () => {
    const { client, calls } = fakeClient({ update: null });
    await mount(client);
    await click("about-update-check");
    expect(calls.find).toBe(1);
    expect(find("about-update-status")!.textContent).toBe("You have the latest version");
    expect(hook.current!.showCard).toBe(false);
  });
});

/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredSession } from "../bots/history";
import { translate } from "../i18n";
import { HistorySheet } from "./history-sheet";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

function row(id: string, title: string): StoredSession {
  return { id, title, preview: "", pinned: false, archived: false, botChat: false };
}

const north = [row("n1", "Field notes"), row("n2", "Route plan")];
const south = [row("s1", "Harbor log")];

describe("conversation card", () => {
  let host: HTMLDivElement;
  let root: Root;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function render(props: {
    profile?: string;
    connected?: boolean;
    listEpoch?: number;
    activeId?: string | null;
    onLoad: (query: string) => Promise<StoredSession[]>;
  }) {
    return act(async () => {
      root.render(
        <HistorySheet
          card
          t={t}
          profile={props.profile ?? "north"}
          connected={props.connected ?? true}
          listEpoch={props.listEpoch ?? 0}
          activeId={props.activeId}
          onClose={() => undefined}
          onLoad={props.onLoad}
          onOpen={() => undefined}
          onPin={async () => undefined}
          onArchive={async () => undefined}
          onRename={async () => undefined}
          onDelete={async () => undefined}
          onExport={async () => ""}
        />,
      );
    });
  }

  it("reloads when the bot changes and when the connection opens", async () => {
    const onLoad = vi.fn(async (query: string) => {
      expect(query).toBe("");
      return onLoad.mock.calls.length === 1 ? north : south;
    });
    await render({ profile: "north", connected: false, onLoad });
    expect(onLoad).not.toHaveBeenCalled();
    expect(find("history-empty")?.textContent).toBe("This bot has no other chats.");

    await render({ profile: "north", connected: true, onLoad });
    expect(find("session-n1")).not.toBeNull();
    expect(onLoad).toHaveBeenCalledTimes(1);

    await render({ profile: "south", connected: true, onLoad });
    expect(find("session-s1")).not.toBeNull();
    expect(find("session-n1")).toBeNull();
    expect(onLoad).toHaveBeenCalledTimes(2);
  });

  it("drops a stale list when the bot changes before the first request returns", async () => {
    let releaseNorth: (rows: StoredSession[]) => void = () => undefined;
    const onLoad = vi.fn(
      () =>
        new Promise<StoredSession[]>((resolve) => {
          if (onLoad.mock.calls.length === 1) releaseNorth = resolve;
          else resolve(south);
        }),
    );
    await render({ profile: "north", onLoad });
    await render({ profile: "south", onLoad });
    expect(find("session-s1")).not.toBeNull();

    await act(async () => {
      releaseNorth(north);
    });
    expect(find("session-s1")).not.toBeNull();
    expect(find("session-n1")).toBeNull();
    expect(onLoad).toHaveBeenCalledTimes(2);
  });

  it("reloads when the session list epoch changes and once when the open chat is missing", async () => {
    const pages = [north, [row("n3", "New chart"), ...north], north];
    const onLoad = vi.fn(async () => pages.shift() ?? north);
    await render({ profile: "north", listEpoch: 0, activeId: "n1", onLoad });
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(find("session-n1")).not.toBeNull();

    await render({ profile: "north", listEpoch: 1, activeId: "n1", onLoad });
    expect(onLoad).toHaveBeenCalledTimes(2);
    expect(find("session-n3")).not.toBeNull();

    await render({ profile: "north", listEpoch: 1, activeId: "n9", onLoad });
    expect(onLoad).toHaveBeenCalledTimes(3);
    expect(find("session-n9")).toBeNull();

    await render({ profile: "north", listEpoch: 1, activeId: "n9", onLoad });
    expect(onLoad).toHaveBeenCalledTimes(3);
  });

  it("shows a load error and retries instead of the empty state", async () => {
    let fail = true;
    const onLoad = vi.fn(async () => {
      if (fail) throw new Error("The session list failed.");
      return north;
    });
    await render({ profile: "north", onLoad });
    expect(find("history-empty")).toBeNull();
    expect(find("history-load-error")?.textContent).toContain("The session list failed.");
    expect(find("history-load-retry")?.textContent).toBe("Try again");

    fail = false;
    await act(async () => {
      find("history-load-retry")!.click();
    });
    expect(find("history-load-error")).toBeNull();
    expect(find("session-n1")).not.toBeNull();
    expect(onLoad).toHaveBeenCalledTimes(2);
  });
});

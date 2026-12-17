/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearReturnTo, setReturnTo } from "../connections";
import { useChat } from "./useChat";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Chat = ReturnType<typeof useChat>;
const hook: { current: Chat | null } = { current: null };
function Probe() {
  hook.current = useChat();
  return null;
}
const chat = () => hook.current!;

async function waitFor(check: () => boolean, label: string) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 3000) throw new Error(`timed out waiting for ${label}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

/** The installed app, with two saved hosts and none signed in. */
function fakeApp() {
  const calls: { cmd: string; args: unknown }[] = [];
  const book = {
    active: "a",
    connections: [
      {
        id: "a",
        name: "Casa",
        auth: "password",
        server_url: "https://casa.example",
        username: "ada",
        color: "#2a3cc7",
        last_used: 2,
        route: "",
        signed_out: true,
      },
      {
        id: "b",
        name: "Cliente X",
        auth: "password",
        server_url: "https://x.example",
        username: "bob",
        color: "#1aa6a6",
        last_used: 1,
        route: "",
        signed_out: true,
      },
    ],
    palette: ["#2a3cc7", "#1aa6a6"],
  };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args });
    const active = book.connections.find((item) => item.id === book.active)!;
    switch (cmd) {
      case "credentials_status":
        return {
          server_url: active.server_url,
          username: active.username,
          has_password: false,
          auth: "password",
          has_session: false,
          connection_id: active.id,
          route: "",
          name: active.name,
          color: active.color,
        };
      case "connections_list":
        return book;
      case "connections_activate":
        book.active = (args as { id: string }).id;
        return null;
      case "debug_status":
        return { enabled: false, path: "" };
      default:
        return null;
    }
  });
  return { calls, book };
}

describe("switching saved connections", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    clearMocks();
    clearReturnTo();
  });

  it("opens the sign-in of a connection without its secret, with a way back", async () => {
    const app = fakeApp();
    setReturnTo("b");
    await act(async () => root.render(<Probe />));
    await waitFor(() => chat().phase === "onboarding", "the sign-in form");
    expect(chat().serverUrl).toBe("https://casa.example");
    expect(chat().username).toBe("ada");
    await waitFor(() => chat().connectionBook.connections.length === 2, "the saved list");
    expect(chat().returnConnection?.name).toBe("Cliente X");

    await act(async () => chat().backToConnection());
    expect(app.calls.find((call) => call.cmd === "connections_activate")?.args).toEqual({
      id: "b",
    });
  });

  it("starts a new connection from an empty form and can go back", async () => {
    const app = fakeApp();
    setReturnTo("a", { blankForm: true });
    await act(async () => root.render(<Probe />));
    await waitFor(() => chat().phase === "onboarding", "the sign-in form");
    expect(chat().serverUrl).toBe("");
    expect(chat().username).toBe("");
    await waitFor(() => chat().returnConnection !== null, "the way back");
    expect(chat().returnConnection?.name).toBe("Casa");
    await act(async () => chat().backToConnection());
    expect(app.calls.some((call) => call.cmd === "connections_activate")).toBe(true);
  });

  it("switches by activating the other connection", async () => {
    const app = fakeApp();
    await act(async () => root.render(<Probe />));
    await waitFor(() => chat().phase === "onboarding", "the sign-in form");
    expect(chat().returnConnection).toBeNull();
    await act(async () => chat().switchConnection("b"));
    expect(app.calls.map((call) => call.cmd)).toEqual(
      expect.arrayContaining(["gateway_disconnect", "connections_activate"]),
    );
    expect(app.book.active).toBe("b");
  });
});

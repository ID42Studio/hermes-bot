/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "http://127.0.0.1:18741/"}
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startMock } from "../../mock/gateway.mjs";
import type { ComposerDraft } from "../attach/model";
import { declinedValue, saveLoginAnswer } from "../chat/native";
import { translate } from "../i18n";
import { useChat } from "./useChat";

// The page origin above and the mock port must match: the browser build talks to
// the gateway same-origin, with the session cookie held by the page.
const PORT = 18741;
const ORIGIN = `http://127.0.0.1:${PORT}`;

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

type Chat = ReturnType<typeof useChat>;

const hook: { current: Chat | null } = { current: null };

/** Every transcript line and sidebar preview that reached the screen. */
let shown: string[] = [];

function Probe() {
  hook.current = useChat();
  shown.push(...messages(hook.current, "user"), ...messages(hook.current, "assistant"));
  shown.push(...Object.values(hook.current.botPreviews).map((row) => row.text));
  return null;
}

function chat(): Chat {
  if (!hook.current) throw new Error("useChat did not render");
  return hook.current;
}

async function waitFor(check: (chat: Chat) => boolean, label: string, timeoutMs = 4000) {
  const started = Date.now();
  while (!check(chat())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

async function waitUntil(check: () => Promise<boolean>, label: string, timeoutMs = 4000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

async function run<T>(work: (chat: Chat) => Promise<T> | T): Promise<T> {
  let out: T | undefined;
  await act(async () => {
    out = await work(chat());
  });
  return out as T;
}

function messages(chat: Chat, role: "user" | "assistant"): string[] {
  return chat.items
    .filter((item) => item.kind === "message" && item.role === role)
    .map((item) => item.text);
}

describe("useChat against the mock gateway", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    localStorage.clear();
    mock = await startMock({ port: PORT });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
    await waitFor((chat) => chat.phase !== "boot", "boot to settle");
  });

  afterEach(async () => {
    // Sign out first so the reconnect loop stops before the gateway goes away.
    if (hook.current?.phase === "chat") await run((chat) => chat.logout());
    await act(async () => root.unmount());
    host.remove();
    hook.current = null;
    await mock.close();
  });

  async function signIn(password = "demo") {
    return run((chat) => chat.connectWith({ serverUrl: ORIGIN, username: "demo", password }));
  }

  it("boots into onboarding when no login is saved", () => {
    expect(chat().phase).toBe("onboarding");
    expect(chat().status).toBe("idle");
    expect(chat().tauri).toBe(false);
    expect(chat().drawerOpen).toBe(false);
  });

  it("keeps onboarding and reports the failure on a wrong password", async () => {
    const failure = await signIn("wrong");
    expect(failure?.code).toBe("invalid_credentials");
    expect(chat().phase).toBe("onboarding");
    expect(chat().status).toBe("closed");
    expect(chat().failure?.code).toBe("invalid_credentials");
    expect(chat().serverUrl).toBe(ORIGIN);
    expect(chat().username).toBe("demo");
  });

  it("signs in, lists the bots and opens the default bot's chat", async () => {
    expect(await signIn()).toBeNull();
    expect(chat().phase).toBe("chat");
    expect(chat().status).toBe("open");
    expect(chat().failure).toBeNull();
    expect(chat().profiles.map((row) => row.name)).toEqual(["default", "pesquisa"]);
    expect(chat().profile).toBe("default");
    expect(chat().surface).toBe("bot");
    expect(chat().sessionId).toBeTruthy();
    await waitFor((chat) => !chat.historyPending, "history");
    expect(messages(chat(), "user")).toContain("Hi, what can you do?");
  });

  it("switches bots and keeps each bot's transcript apart", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "default history");
    const defaultSession = chat().sessionId;
    const defaultItems = chat().items.map((item) => item.id);

    await run((chat) => chat.selectProfile("pesquisa"));
    await waitFor((chat) => !chat.historyPending, "pesquisa history");
    expect(chat().profile).toBe("pesquisa");
    expect(chat().sessionId).toBeTruthy();
    expect(chat().sessionId).not.toBe(defaultSession);
    expect(chat().drawerOpen).toBe(false);

    await run((chat) => chat.selectProfile("default"));
    await waitFor((chat) => !chat.historyPending, "default history again");
    expect(chat().sessionId).toBe(defaultSession);
    expect(chat().items.map((item) => item.id)).toEqual(defaultItems);
  });

  it("sends a message and shows the streamed reply", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    const sent = await run((chat) => chat.send("plan the week"));
    expect(sent).toBe(true);
    expect(messages(chat(), "user")).toContain("plan the week");
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: plan the week") && !chat.streaming,
      "the streamed reply",
    );
    expect(chat().actionError).toBe("");
  });

  it("refuses an empty message", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    const before = chat().items.length;
    expect(await run((chat) => chat.send("   "))).toBe(false);
    expect(chat().items.length).toBe(before);
  });

  it("stops a running reply", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    // STATUS makes the mock hold the turn for over a second.
    await run((chat) => chat.send("STATUS slow job"));
    await waitFor((chat) => chat.streaming, "the turn to start");
    await run((chat) => chat.interrupt());
    await waitFor(
      (chat) => !chat.streaming && messages(chat, "assistant").includes("Interrompido."),
      "the turn to stop",
    );
    expect(messages(chat(), "assistant")).not.toContain("Got it: STATUS slow job");
  });

  it("shows an approval prompt and continues after the answer", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    await run((chat) => chat.send("NEEDS_APPROVAL deploy"));
    await waitFor((chat) => chat.prompts.some((p) => p.status === "open"), "the approval prompt");
    const prompt = chat().prompts.find((p) => p.status === "open")!;
    expect(prompt.request.method).toBe("approval");
    expect(chat().waiting.length).toBe(1);

    await run((chat) => chat.answer(prompt.request.id, { choice: "once" }));
    expect(chat().waiting.length).toBe(0);
    expect(chat().prompts.find((p) => p.request.id === prompt.request.id)?.status).not.toBe("open");
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_APPROVAL deploy"),
      "the reply after approval",
    );
  });

  it("keeps an approval with its own bot while another chat is open", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    await run((chat) => chat.send("NEEDS_APPROVAL deploy"));
    await waitFor((chat) => chat.prompts.length === 1, "the approval prompt");
    await run((chat) => chat.selectProfile("pesquisa"));
    await waitFor((chat) => !chat.historyPending, "the other bot");
    expect(chat().prompts).toEqual([]);
    expect(chat().waiting).toHaveLength(1);

    await run((chat) => chat.selectProfile("default"));
    await waitFor((chat) => chat.prompts.length === 1, "the approval again");
    await run((chat) => chat.answer(chat.prompts[0]!.request.id, { choice: "deny" }));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Step denied. Nothing ran."),
      "the denied step",
    );
    expect(chat().prompts).toEqual([]);
    expect(chat().waiting).toEqual([]);
    expect(chat().actionError).toBe("");
  });

  it("brings an approval back when its answer is refused", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    await run((chat) => chat.send("NEEDS_APPROVAL deploy"));
    await waitFor((chat) => chat.prompts.length === 1, "the approval prompt");
    const id = chat().prompts[0]!.request.id;
    await run((chat) => chat.answer(id, { choice: "unknown" }));
    await waitFor((chat) => chat.prompts.length === 1 && !!chat.actionError, "the card again");
    expect(chat().waiting).toHaveLength(1);
    await run((chat) => chat.answer(id, { choice: "once" }));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_APPROVAL deploy"),
      "the reply",
    );
  });

  it("sends the picks of a lone question as a list", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    await run((chat) => chat.send("NEEDS_ONE_QUESTION"));
    await waitFor((chat) => chat.prompts.length === 1, "the question");
    const id = String(chat().prompts[0]!.request.id);
    const picks = '["Services, prices","Team"]';
    await run((chat) => chat.answer(id, { answers: { [id]: picks }, outcome: "submitted" }));
    await waitFor(
      (chat) => messages(chat, "assistant").includes(`Answer: ${picks}`),
      "the answer in the reply",
    );
    expect(chat().prompts.map((prompt) => prompt.status)).toEqual(["answered"]);
  });

  it("accepts vault prompts and answers them without writing the secret into the chat", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");

    await run((chat) => chat.send("NEEDS_VAULT_SAVE"));
    await waitFor(
      (chat) => chat.prompts.some((prompt) => prompt.request.method === "vault.save_login"),
      "the save-login prompt",
    );
    const save = chat().prompts.find((prompt) => prompt.request.method === "vault.save_login")!;
    expect(save.request.params).toMatchObject({ origin: "http://127.0.0.1:9", site: "notes" });
    await run((chat) =>
      chat.answer(save.request.id, saveLoginAnswer("ada@example.test", "fixture-pw")),
    );
    expect(chat().waiting).toEqual([]);
    expect(chat().actionError).toBe("");
    await waitUntil(async () => {
      const replies = (await fetch(`${ORIGIN}/mock/replies`).then((response) =>
        response.json(),
      )) as Array<{ result?: { value?: string } }>;
      return replies.some((reply) => {
        if (typeof reply.result?.value !== "string" || !reply.result.value.startsWith("{"))
          return false;
        const body = JSON.parse(reply.result.value) as { identifier?: string; password?: string };
        return body.password === "fixture-pw" && body.identifier === "ada@example.test";
      });
    }, "the save-login reply");
    const calls = (await fetch(`${ORIGIN}/mock/calls`).then((response) =>
      response.json(),
    )) as Array<{
      method: string;
      params: unknown;
    }>;
    expect(JSON.stringify(calls)).not.toContain("fixture-pw");
    expect(JSON.stringify(chat().items)).not.toContain("fixture-pw");
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_VAULT_SAVE"),
      "the reply after saving",
    );
    expect(messages(chat(), "assistant").join("\n")).not.toContain("fixture-pw");

    await fetch(`${ORIGIN}/mock/replies?clear=1`);
    await run((chat) => chat.send("NEEDS_VAULT_UNLOCK"));
    await waitFor(
      (chat) => chat.prompts.some((prompt) => prompt.request.method === "vault.unlock_prompt"),
      "the unlock prompt",
    );
    const unlock = chat().prompts.find(
      (prompt) => prompt.request.method === "vault.unlock_prompt",
    )!;
    expect(unlock.request.params).toMatchObject({ display_name: "Notes" });
    await run((chat) => chat.answer(unlock.request.id, declinedValue()));
    await waitUntil(async () => {
      const replies = (await fetch(`${ORIGIN}/mock/replies`).then((response) =>
        response.json(),
      )) as Array<{ result?: { value?: string } }>;
      return replies.some((reply) => reply.result?.value === "");
    }, "the unlock refusal");
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_VAULT_UNLOCK"),
      "the reply after keeping it locked",
    );

    await fetch(`${ORIGIN}/mock/replies?clear=1`);
    await run((chat) => chat.send("NEEDS_VAULT_CODE"));
    await waitFor(
      (chat) => chat.prompts.some((prompt) => prompt.request.method === "vault.code"),
      "the code prompt",
    );
    const code = chat().prompts.find((prompt) => prompt.request.method === "vault.code")!;
    await run((chat) => chat.answer(code.request.id, { value: "123456" }));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_VAULT_CODE"),
      "the reply after the code",
    );
    expect(JSON.stringify(chat().items)).not.toContain("123456");
    expect(chat().actionError).toBe("");
  });

  it("still answers a secret with the value and request.answer", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    await fetch(`${ORIGIN}/mock/calls?clear=1`);
    await run((chat) => chat.send("NEEDS_SECRET"));
    await waitFor(
      (chat) => chat.prompts.some((prompt) => prompt.request.method === "secret"),
      "the secret prompt",
    );
    const secret = chat().prompts.find((prompt) => prompt.request.method === "secret")!;
    expect(secret.request.params).toMatchObject({
      env_var: "SERVICE_TOKEN",
      prompt: "Enter the service token.",
    });
    await run((chat) => chat.answer(secret.request.id, { value: "fixture-token" }));
    await waitUntil(async () => {
      const calls = (await fetch(`${ORIGIN}/mock/calls`).then((response) =>
        response.json(),
      )) as Array<{ method: string; params: { result?: { value?: string } } }>;
      return calls.some(
        (call) => call.method === "request.answer" && call.params.result?.value === "fixture-token",
      );
    }, "request.answer");
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: NEEDS_SECRET"),
      "the reply after the secret",
    );
    expect(messages(chat(), "assistant").join("\n")).not.toContain("fixture-token");
    expect(chat().actionError).toBe("");
  });

  it("creates a bot and opens its chat", async () => {
    await signIn();
    await run((chat) =>
      chat.createBot({ name: "Notas", description: "Keeps notes", soul: "", color: "#4842b7" }),
    );
    expect(chat().profiles.map((row) => row.name)).toContain("notas");
    expect(chat().profile).toBe("notas");
    expect(chat().surface).toBe("bot");
  });

  it("opens a room and returns to a bot", async () => {
    await signIn();
    await waitFor((chat) => chat.rooms.length > 0, "the room list");
    const room = chat().rooms[0]!;
    await run((chat) => chat.selectRoom(room.room_id));
    await waitFor((chat) => !chat.historyPending, "the room log");
    expect(chat().surface).toBe("room");
    expect(chat().roomId).toBe(room.room_id);
    expect(chat().activeRoom?.name).toBe(room.name);
    expect(chat().sessionId).toBeNull();

    await run((chat) => chat.selectProfile("default"));
    await waitFor((chat) => chat.surface === "bot" && !chat.historyPending, "back to the bot");
    expect(chat().roomId).toBeNull();
    expect(chat().sessionId).toBeTruthy();
  });

  it("loads the model list and path completions", async () => {
    await signIn();
    await run((chat) => chat.loadModels());
    expect(chat().models.length).toBeGreaterThan(0);
    const paths = await run((chat) => chat.completePath("@"));
    expect(paths.map((row) => row.text)).toEqual(["@file:", "@folder:", "@url:"]);
    expect(await run((chat) => chat.completePath(""))).toEqual([]);
  });

  it("remembers the language and the side panel choice", async () => {
    await run((chat) => chat.setLocale("pt-BR"));
    expect(chat().locale).toBe("pt-BR");
    expect(document.documentElement.lang).toBe("pt-BR");
    await run((chat) => chat.setLocale("en"));
    expect(document.documentElement.lang).toBe("en");

    await signIn();
    await run((chat) => chat.setTasksOpen(true));
    expect(chat().tasksOpen).toBe(true);
    await run((chat) => chat.setTasksOpen(false));
    expect(chat().tasksOpen).toBe(false);
  });

  it("reloads the panel once or twice for a burst of subagent events, and never closed", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    const session = chat().sessionId;
    const burst = async () => {
      await fetch(`${ORIGIN}/mock/calls?clear=1`);
      for (let index = 0; index < 20; index += 1) {
        await fetch(`${ORIGIN}/mock/inject`, {
          method: "POST",
          body: JSON.stringify({
            session_id: session,
            type: "subagent.progress",
            payload: { subagent_id: "sub-9", goal: "Compare prices", status: "running" },
          }),
        });
      }
      await waitFor((chat) => chat.board.subagents.some((row) => row.id === "sub-9"), "the row");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      });
      const calls = (await (await fetch(`${ORIGIN}/mock/calls`)).json()) as { method: string }[];
      // One per panel load, whatever number of chats it then asks about.
      return calls.filter((call) => call.method === "cron.manage").length;
    };

    await run((chat) => chat.setTasksOpen(false));
    expect(await burst()).toBe(0);
    await run((chat) => chat.setTasksOpen(true));
    const open = await burst();
    expect(open).toBeGreaterThan(0);
    expect(open).toBeLessThanOrEqual(3);
  });

  it("reconnects after the gateway drops the socket", async () => {
    await signIn();
    await waitFor((chat) => !chat.historyPending, "history");
    const session = chat().sessionId;
    const handshakes = async () => {
      const calls = (await (await fetch(`${ORIGIN}/mock/calls`)).json()) as { method: string }[];
      return calls.filter((call) => call.method === "client.capabilities").length;
    };
    const before = await handshakes();
    await act(async () => {
      await fetch(`${ORIGIN}/mock/drop`, { method: "POST" });
    });
    const started = Date.now();
    while ((await handshakes()) <= before) {
      if (Date.now() - started > 8000) throw new Error("the client never dialed again");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    }
    await waitFor((chat) => chat.status === "open", "the reconnect", 8000);
    expect(chat().phase).toBe("chat");
    expect(chat().failure).toBeNull();
    expect(chat().sessionId).toBe(session);
  });

  async function submitted(): Promise<Array<{ session: string; text: string }>> {
    const calls = (await (await fetch(`${ORIGIN}/mock/calls`)).json()) as Array<{
      method: string;
      params: { session_id: string; text: string };
    }>;
    return calls
      .filter((call) => call.method === "prompt.submit")
      .map((call) => ({ session: call.params.session_id, text: call.params.text }));
  }

  const queued = (chat: Chat) => chat.queue.map((item) => item.text);

  it("sends queued prompts in order when the turn ends", async () => {
    await signIn();
    await run((chat) => chat.send("STATUS first"));
    await run((chat) => chat.send("second", [], "queue"));
    await run((chat) => chat.send("third", [], "queue"));
    expect(queued(chat())).toEqual(["second", "third"]);
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: third") && !chat.streaming,
      "the last queued reply",
      8000,
    );
    expect((await submitted()).map((row) => row.text)).toEqual(["STATUS first", "second", "third"]);
    expect(chat().queue).toEqual([]);
  });

  /** Holds back the first frame of a method until `release` is called. */
  function holdFrame(method: string) {
    const original = WebSocket.prototype.send;
    let release: (() => void) | null = null;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      if (!release && String(data).includes(`"${method}"`)) {
        release = () => original.call(this, data);
        return;
      }
      original.call(this, data);
    };
    return {
      held: () => release !== null,
      release: () => release?.(),
      restore: () => {
        WebSocket.prototype.send = original;
      },
    };
  }

  it("sends a queued prompt when the turn ended while a steer was on its way", async () => {
    const frame = holdFrame("session.steer");
    try {
      await signIn();
      await run((chat) => chat.send("STATUS first"));
      await run((chat) => chat.send("second", [], "queue"));
      let steering: Promise<boolean> | undefined;
      await run((chat) => {
        steering = chat.send("go left", [], "steer");
      });
      expect(frame.held()).toBe(true);
      await waitFor((chat) => !chat.streaming, "the turn to end", 6000);
      expect(queued(chat())).toEqual(["second"]);
      await run(async () => {
        frame.release();
        await steering;
      });
      await waitFor(
        (chat) => messages(chat, "assistant").includes("Got it: second") && !chat.streaming,
        "the queued reply",
        8000,
      );
      expect((await submitted()).map((row) => row.text)).toEqual(["STATUS first", "second"]);
      expect(chat().queue).toEqual([]);
    } finally {
      frame.restore();
    }
  });

  it("keeps a held prompt with its bot when another chat opens before the steer returns", async () => {
    const frame = holdFrame("session.steer");
    try {
      await signIn();
      await run((chat) => chat.send("STATUS first"));
      await run((chat) => chat.send("only for default", [], "queue"));
      let steering: Promise<boolean> | undefined;
      await run((chat) => {
        steering = chat.send("go left", [], "steer");
      });
      await waitFor((chat) => !chat.streaming, "the turn to end", 6000);
      await run((chat) => chat.selectProfile("pesquisa"));
      await run(async () => {
        frame.release();
        await steering;
      });
      expect((await submitted()).map((row) => row.text)).toEqual(["STATUS first"]);
      await run((chat) => chat.selectProfile("default"));
      await waitFor(
        (chat) => messages(chat, "assistant").includes("Got it: only for default"),
        "the queued reply",
        8000,
      );
      const rows = await submitted();
      expect(rows.map((row) => row.text)).toEqual(["STATUS first", "only for default"]);
      expect(rows[1]?.session).toBe(rows[0]?.session);
    } finally {
      frame.restore();
    }
  });

  it("keeps a queued prompt with its bot and sends it on the way back", async () => {
    await signIn();
    const home = chat().sessionId!;
    await run((chat) => chat.send("STATUS report"));
    await run((chat) => chat.send("only for default", [], "queue"));

    await run((chat) => chat.selectProfile("pesquisa"));
    const other = chat().sessionId!;
    expect(chat().queue).toEqual([]);
    await run((chat) => chat.send("STATUS elsewhere"));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: STATUS elsewhere") && !chat.streaming,
      "the other bot's reply",
      6000,
    );
    expect(await submitted()).toEqual([
      { session: home, text: "STATUS report" },
      { session: other, text: "STATUS elsewhere" },
    ]);

    await run((chat) => chat.selectProfile("default"));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: only for default"),
      "the queued reply",
    );
    expect((await submitted()).at(-1)).toEqual({ session: home, text: "only for default" });
    expect(chat().queue).toEqual([]);
  });

  it("does not send a queue that a stop paused when its chat is opened again", async () => {
    await signIn();
    await run((chat) => chat.send("STATUS report"));
    await run((chat) => chat.send("later", [], "queue"));
    await run((chat) => chat.interrupt());
    await waitFor((chat) => messages(chat, "assistant").includes("Interrompido."), "the stop");
    await run((chat) => chat.selectProfile("pesquisa"));
    expect(chat().queue).toEqual([]);
    await run((chat) => chat.selectProfile("default"));
    expect(queued(chat())).toEqual(["later"]);
    expect((await submitted()).map((row) => row.text)).toEqual(["STATUS report"]);
  });

  it("keeps the queues of a bot's conversations apart", async () => {
    await signIn();
    const home = chat().sessionId!;
    await run((chat) => chat.send("STATUS report"));
    await run((chat) => chat.send("for the bot chat", [], "queue"));
    await run((chat) => chat.startConversation("Side topic"));
    expect(chat().sessionId).not.toBe(home);
    expect(chat().queue).toEqual([]);
    await run((chat) => chat.send("side note", [], "queue"));
    await run((chat) => chat.backToBotChat());
    expect(chat().sessionId).toBe(home);
    expect(queued(chat())).toEqual(["for the bot chat"]);
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: for the bot chat"),
      "the queued reply",
    );
    expect((await submitted()).every((row) => row.session === home)).toBe(true);
  });

  it("sends the queue after a reconnect when the turn ended offline", async () => {
    await signIn();
    const home = chat().sessionId!;
    await run((chat) => chat.send("STATUS report"));
    await run((chat) => chat.send("after the drop", [], "queue"));
    await act(async () => {
      await fetch(`${ORIGIN}/mock/drop`, { method: "POST" });
    });
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: after the drop"),
      "the queued reply",
      9000,
    );
    expect((await submitted()).at(-1)).toEqual({ session: home, text: "after the drop" });
    expect((await submitted()).length).toBe(2);
    expect(chat().queue).toEqual([]);
  });

  it("keeps the queue of a bot that is renamed", async () => {
    await signIn();
    await run((chat) => chat.selectProfile("pesquisa"));
    await run((chat) => chat.send("keep me", [], "queue"));
    await run((chat) =>
      chat.updateBot("pesquisa", { name: "estudos", description: "", color: "" }),
    );
    expect(chat().profile).toBe("estudos");
    expect(queued(chat())).toEqual(["keep me"]);
  });

  it("drops the queue on sign-out", async () => {
    await signIn();
    await run((chat) => chat.send("private note", [], "queue"));
    await run((chat) => chat.logout());
    expect(chat().queue).toEqual([]);
    await signIn();
    expect(chat().queue).toEqual([]);
  });

  const report: ComposerDraft = {
    id: "d1",
    kind: "file",
    name: "report.pdf",
    size: 3,
    mime: "application/pdf",
    progress: 100,
    error: "",
    uploadedPath: "/uploads/report.pdf",
  };

  /** Change or hold back the frames that call `method`. Undo it with the returned function. */
  function intercept(method: string, handle: (data: string, send: (data: string) => void) => void) {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data: string) {
      const out = (frame: string) => send.call(this, frame);
      if (String(data).includes(`"${method}"`)) handle(data, out);
      else out(data);
    };
    return () => {
      WebSocket.prototype.send = send;
    };
  }

  const refuse = (method: string) =>
    intercept(method, (data, send) => send(data.replace(`"${method}"`, '"no.such.method"')));

  /** Hold the next `method` call until the returned `release` runs. */
  function hold(method: string) {
    let release: (() => void) | null = null;
    const restore = intercept(method, (data, send) => {
      release = () => send(data);
    });
    return { held: () => release !== null, release: () => release?.(), restore };
  }

  it.each(["queue", "steer", "btw", "background"] as const)(
    "refuses to %s a message with an attachment instead of dropping the file",
    async (mode) => {
      await signIn();
      await run((chat) => chat.send("STATUS report"));
      expect(await run((chat) => chat.send("read this", [report], mode))).toBe(false);
      expect(chat().queue).toEqual([]);
      expect(chat().actionError).toBe(translate(chat().locale, "attach.sendOnly"));
    },
  );

  it("sends to the chat it was typed in when another opens during the attachment", async () => {
    await signIn();
    const home = chat().sessionId!;
    const attach = hold("file.attach");
    try {
      let sent: Promise<boolean> | undefined;
      await run((chat) => {
        sent = chat.send("read this", [report]);
      });
      await waitFor(() => attach.held(), "the attachment to be on its way");
      await run((chat) => chat.selectProfile("pesquisa"));
      const before = messages(chat(), "user");
      await run(async () => {
        attach.release();
        expect(await sent).toBe(true);
      });
      expect(messages(chat(), "user")).toEqual(before);
      expect(chat().streaming).toBe(false);
    } finally {
      attach.restore();
    }
    const calls = (await (await fetch(`${ORIGIN}/mock/calls`)).json()) as Array<{
      method: string;
      params: { session_id: string; profile: string };
    }>;
    expect(calls.find((call) => call.method === "prompt.submit")?.params).toMatchObject({
      session_id: home,
      profile: "default",
    });
  });

  it("does not mark the open chat as failed when a send from another one fails", async () => {
    await signIn();
    const submit = hold("prompt.submit");
    let sent: Promise<boolean> | undefined;
    try {
      await run((chat) => {
        sent = chat.send("hello");
      });
      await waitFor(() => submit.held(), "the message to be on its way");
      await run((chat) => chat.selectProfile("pesquisa"));
      submit.restore();
      await act(async () => {
        await fetch(`${ORIGIN}/mock/drop`, { method: "POST" });
        expect(await sent).toBe(false);
      });
      expect(chat().live.slots.some((slot) => slot.phase === "error")).toBe(false);
    } finally {
      submit.restore();
    }
  });

  it("offers no retry of an older message when the attachment fails", async () => {
    await signIn();
    await run((chat) => chat.send("older"));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: older") && !chat.streaming,
      "the first reply",
    );
    const restore = refuse("file.attach");
    try {
      expect(await run((chat) => chat.send("read this", [report]))).toBe(false);
    } finally {
      restore();
    }
    expect(chat().live.slots.some((slot) => slot.retry)).toBe(false);
    expect(await run((chat) => chat.retryLive())).toBe(false);
    expect((await submitted()).map((row) => row.text)).toEqual(["older"]);
  });

  it("retries a message only in the chat it failed in", async () => {
    await signIn();
    const restore = refuse("prompt.submit");
    try {
      expect(await run((chat) => chat.send("try me"))).toBe(false);
    } finally {
      restore();
    }
    expect(chat().live.slots.some((slot) => slot.retry)).toBe(true);
    await run((chat) => chat.selectProfile("pesquisa"));
    expect(await run((chat) => chat.retryLive())).toBe(false);
    await run((chat) => chat.selectProfile("default"));
    expect(await run((chat) => chat.retryLive())).toBe(true);
    expect((await submitted()).map((row) => row.text)).toEqual(["try me"]);
  });

  /** Drop the socket and wait for the client to be back on a new one. */
  async function dropLink() {
    const handshakes = async () =>
      ((await (await fetch(`${ORIGIN}/mock/calls`)).json()) as { method: string }[]).filter(
        (call) => call.method === "groups.capabilities",
      ).length;
    const before = await handshakes();
    await act(async () => {
      await fetch(`${ORIGIN}/mock/drop`, { method: "POST" });
    });
    await waitUntil(async () => (await handshakes()) > before, "the client to dial again", 8000);
    await waitFor((chat) => chat.status === "open" && !chat.historyPending, "the reconnect", 8000);
  }

  /** Drop the link, then once more while the redial is sending `method`. */
  async function dropTwice(method: string) {
    const send = WebSocket.prototype.send;
    let kills = 1;
    WebSocket.prototype.send = function (this: WebSocket, data: string) {
      if (kills > 0 && String(data).includes(`"${method}"`)) {
        kills -= 1;
        this.close();
        return;
      }
      send.call(this, data);
    };
    try {
      await act(async () => {
        await fetch(`${ORIGIN}/mock/drop`, { method: "POST" });
      });
      await waitFor(() => kills === 0, "the second drop", 8000);
    } finally {
      WebSocket.prototype.send = send;
    }
  }

  // The first call belongs to the handshake, the second to what the chat reads after it.
  it.each(["client.capabilities", "profiles.list"])(
    "dials again when the link drops during %s of a redial",
    async (method) => {
      await signIn();
      await dropTwice(method);
      const reached = async (text: string) => {
        if (chat().status !== "open" || chat().historyPending) return false;
        return run((chat) => chat.send(text));
      };
      await waitUntil(() => reached("back again"), "a message to go out", 8000);
      expect((await submitted()).at(-1)?.text).toBe("back again");
    },
    20000,
  );

  it("stays signed out when the sign-out comes during a redial", async () => {
    await signIn();
    const real = globalThis.fetch;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = false;
    globalThis.fetch = async (input, init) => {
      if (!held && String(input).includes("ticket")) {
        held = true;
        await gate;
      }
      return real(input, init);
    };
    try {
      await act(async () => {
        await real(`${ORIGIN}/mock/drop`, { method: "POST" });
      });
      await waitFor(() => held, "the redial", 8000);
      await run((chat) => chat.logout());
      release();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      expect(chat().phase).toBe("onboarding");
      expect(chat().status).toBe("closed");
      expect(chat().failure).toBeNull();
      // The abandoned dial must not block the next sign-in either.
      expect(await signIn()).toBeNull();
      expect(chat().phase).toBe("chat");
    } finally {
      release();
      globalThis.fetch = real;
    }
  }, 20000);

  it("signs in right away after a sign-out that left a dial hanging", async () => {
    await signIn();
    const real = globalThis.fetch;
    let held = false;
    globalThis.fetch = async (input, init) => {
      if (!held && String(input).includes("ticket")) {
        held = true;
        await new Promise(() => {});
      }
      return real(input, init);
    };
    try {
      await act(async () => {
        await real(`${ORIGIN}/mock/drop`, { method: "POST" });
      });
      await waitFor(() => held, "the redial", 8000);
      await run((chat) => chat.logout());
      expect(await signIn()).toBeNull();
      expect(chat().phase).toBe("chat");
      expect(chat().status).toBe("open");
    } finally {
      globalThis.fetch = real;
    }
  }, 20000);

  it("comes back to the stored conversation that was open after a reconnect", async () => {
    await signIn();
    const home = chat().sessionId;
    await run((chat) => chat.startConversation("Side topic"));
    const side = chat().sessionId;
    expect(side).not.toBe(home);
    await dropLink();
    expect(chat().sessionId).toBe(side);
    expect(chat().viewingStored).toBe(true);
    expect(chat().storedTitle).toBe("Side topic");
    await run((chat) => chat.send("still here"));
    expect((await submitted()).at(-1)).toEqual({ session: side, text: "still here" });

    await run((chat) => chat.backToBotChat());
    await dropLink();
    expect(chat().sessionId).toBe(home);
    expect(chat().viewingStored).toBe(false);
  });

  it("opens the bot chat when the stored conversation is gone after a reconnect", async () => {
    await signIn();
    const home = chat().sessionId;
    await run((chat) => chat.startConversation("Side topic"));
    const rows = mock.state.sessions.default!;
    rows.splice(
      rows.findIndex((row) => row.title === "Side topic"),
      1,
    );
    await dropLink();
    expect(chat().sessionId).toBe(home);
    expect(chat().viewingStored).toBe(false);
    expect(chat().actionError).toBe("");
  });

  it("stays in the open room after a reconnect", async () => {
    await signIn();
    await waitFor((chat) => chat.rooms.length > 0, "the room list");
    const room = chat().rooms[0]!;
    await run((chat) => chat.selectRoom(room.room_id));
    await dropLink();
    expect(chat().surface).toBe("room");
    expect(chat().roomId).toBe(room.room_id);
    expect(chat().roomEvents.length).toBeGreaterThan(0);
  });

  it("signs out and clears the chat state", async () => {
    await signIn();
    await run((chat) => chat.setTasksOpen(true));
    await run((chat) => chat.logout());
    expect(chat().phase).toBe("onboarding");
    expect(chat().status).toBe("closed");
    expect(chat().profiles).toEqual([]);
    expect(chat().items).toEqual([]);
    expect(chat().sessionId).toBeNull();
    expect(chat().tasksOpen).toBe(false);
  });

  /** Another account's gateway data behind the same address. */
  async function serveAccount(username: string) {
    await mock.close();
    mock = await startMock({ port: PORT, username });
  }

  it("shows nothing of the last account to the next one after a sign-out", async () => {
    await signIn();
    await run((chat) => chat.send("private plan"));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: private plan") && !chat.streaming,
      "the reply",
    );
    await run((chat) => chat.selectProfile("pesquisa"));
    await run((chat) => chat.logout());

    await serveAccount("ada");
    shown = [];
    await run((chat) => chat.connectWith({ serverUrl: ORIGIN, username: "ada", password: "demo" }));
    await waitFor((chat) => chat.items.length > 0 && !chat.historyPending, "the next history");
    // Look before the gateway answers: that is when a kept transcript would show.
    let opening: Promise<void> | undefined;
    await act(async () => {
      opening = chat().selectProfile("default");
    });
    await run(() => opening);
    expect(shown.some((text) => text.includes("private plan"))).toBe(false);
    expect(chat().profile).toBe("default");
    expect(chat().actionError).toBe("");
    const calls = (await (await fetch(`${ORIGIN}/mock/calls`)).json()) as { method: string }[];
    expect(calls.map((call) => call.method)).not.toContain("session.events.since");
  });

  it("shows nothing of the last account when another signs in without a sign-out", async () => {
    await signIn();
    await run((chat) => chat.send("private plan"));
    await waitFor(
      (chat) => messages(chat, "assistant").includes("Got it: private plan") && !chat.streaming,
      "the reply",
    );
    // The gateway no longer takes the saved sign-in, so the form comes back.
    await serveAccount("ada");
    await waitFor((chat) => chat.phase === "onboarding", "the sign-in form", 9000);
    shown = [];
    await run((chat) => chat.connectWith({ serverUrl: ORIGIN, username: "ada", password: "demo" }));
    await waitFor((chat) => chat.items.length > 0 && !chat.historyPending, "the next history");
    expect(shown.some((text) => text.includes("private plan"))).toBe(false);
  });

  it("shows the newest messages of a room longer than one page of its log", async () => {
    const { rooms } = mock.state as unknown as {
      rooms: { room_id: string; events: Record<string, unknown>[] }[];
    };
    const room = rooms[0]!;
    const first = Number(room.events.at(-1)?.seq ?? 0) + 1;
    const say = (seq: number) =>
      room.events.push({
        room_id: room.room_id,
        seq,
        event_id: `long-${seq}`,
        kind: "message.user",
        actor: { kind: "user", id: "u" },
        payload: { text: `line ${seq}`, thread_id: `long-${seq}` },
        created_at: 1,
      });
    const last = first + 449;
    for (let seq = first; seq <= last; seq += 1) say(seq);
    await signIn();
    await waitFor((chat) => chat.rooms.length > 0, "the rooms");
    await run((chat) => chat.selectRoom(room.room_id));
    await waitFor((chat) => !chat.historyPending, "the room log");
    const seqs = chat().roomEvents.map((event) => event.seq);
    expect(seqs.at(-1)).toBe(last);
    expect(seqs).toEqual(room.events.map((event) => event.seq));
  });

  it("opens the bots list on a phone cold start and keeps the screen across a resume", async () => {
    document.documentElement.classList.add("android");
    try {
      await act(async () => root.unmount());
      root = createRoot(host);
      await act(async () => root.render(<Probe />));
      await waitFor((chat) => chat.phase !== "boot", "boot to settle");
      expect(chat().drawerOpen).toBe(true);

      await signIn();
      expect(chat().drawerOpen).toBe(true);
      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(chat().drawerOpen).toBe(true);

      await run((chat) => chat.selectProfile("pesquisa"));
      expect(chat().drawerOpen).toBe(false);
      document.dispatchEvent(new Event("visibilitychange"));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(chat().drawerOpen).toBe(false);
      const stored: string[] = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key) stored.push(key);
      }
      expect(stored.some((key) => key.toLowerCase().includes("drawer"))).toBe(false);
    } finally {
      document.documentElement.classList.remove("android");
    }
  });
});

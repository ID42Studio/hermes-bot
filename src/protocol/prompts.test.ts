import { afterEach, describe, expect, it } from "vitest";
import { HermesClient } from "./client";
import type { GatewayEvent, ServerRequest } from "./frames";
import type { FrameHandlers } from "./socket";

type Call = { id: string; method: string; params: Record<string, unknown> };
type Reply = { result?: unknown; error?: { code: number; message: string } };

const approval = {
  kind: "approval",
  prompt_id: "p1",
  execution_generation: 7,
  command: "make deploy",
  description: "Deploy",
  choices: ["once", "deny"],
};
const question = {
  kind: "clarify",
  prompt_id: "c1",
  execution_generation: 7,
  question: "Which sections?",
  choices: ["Services, prices", "Team"],
  multi_select: true,
};

describe("prompts published as events", () => {
  const clients: HermesClient[] = [];
  afterEach(() => clients.splice(0).forEach((client) => client.close()));

  async function open(reply: (call: Call) => Reply | null, client = new HermesClient()) {
    clients.push(client);
    const calls: Call[] = [];
    let handlers!: FrameHandlers;
    const push = (frame: unknown) =>
      handlers.onFrame(JSON.stringify({ jsonrpc: "2.0", ...(frame as object) }));
    const event = (type: string, payload: unknown, seq?: number) =>
      push({
        method: "event",
        params: { type, session_id: "s1", payload, seq, replay_epoch: "e1" },
      });
    const attached = client.attach({
      subscribe: (given) => {
        handlers = given;
      },
      send: (text) => {
        const call = JSON.parse(text) as Call;
        calls.push(call);
        const answer = reply(call);
        if (answer) queueMicrotask(() => push({ id: call.id, ...answer }));
      },
      close: () => undefined,
    });
    push({
      method: "event",
      params: { type: "gateway.ready", payload: { session_authority: true } },
    });
    await attached;
    return { client, calls, event };
  }

  function watch(client: HermesClient) {
    const requests: ServerRequest[] = [];
    const cancelled: unknown[] = [];
    client.onServerRequest((request) => requests.push(request));
    client.onEvent((event: GatewayEvent) => {
      if (event.type === "request.cancel") cancelled.push(event.payload?.id);
    });
    return { requests, cancelled };
  }

  const snapshot = (prompts: unknown[], last = 5) => ({
    result: { session_id: "s1", last_sequence: last, replay_epoch: "e1", prompts },
  });

  it("shows an approval and answers it with its generation and the bot's profile", async () => {
    const { client, calls, event } = await open((call) =>
      call.method === "session.resume" ? snapshot([], 0) : { result: { status: "resolved" } },
    );
    const { requests, cancelled } = watch(client);
    await client.request("session.resume", { session_id: "s1", profile: "north" });
    event("approval.request", approval, 1);
    expect(requests).toMatchObject([
      {
        id: "p1",
        method: "approval",
        params: { command: "make deploy", choices: ["once", "deny"] },
      },
    ]);
    await client.answer("p1", { choice: "once" });
    expect(calls.at(-1)).toMatchObject({ method: "approval.respond" });
    expect(calls.at(-1)?.params).toEqual({
      session_id: "s1",
      profile: "north",
      execution_generation: 7,
      prompt_id: "p1",
      choice: "once",
    });
    event("approval.settled", { prompt_id: "p1", execution_generation: 7 }, 2);
    expect(cancelled).toEqual(["p1"]);
  });

  it("answers a question with its text, and a skip with the empty answer", async () => {
    const { client, calls, event } = await open(() => ({ result: {} }));
    const { requests } = watch(client);
    event("clarify.request", question, 1);
    expect(requests[0]?.params.questions).toEqual([
      {
        qid: "c1",
        question: "Which sections?",
        choices: ["Services, prices", "Team"],
        multi_select: true,
      },
    ]);
    await client.answer("c1", { answers: { c1: '["Team"]' }, outcome: "submitted" });
    expect(calls.at(-1)).toMatchObject({
      method: "clarify.respond",
      params: { answer: '["Team"]' },
    });
    event("clarify.request", { ...question, prompt_id: "c2" }, 2);
    await client.answer("c2", { outcome: "cancelled" });
    expect(calls.at(-1)?.params).toMatchObject({ prompt_id: "c2", answer: "" });
  });

  it("keeps every job of an allowed schedule approval, and names none when denied", async () => {
    const { client, calls, event } = await open(() => ({ result: {} }));
    const jobs = [{ index: 1, name: "Brief" }, { index: 2 }];
    event("approval.request", { ...approval, jobs }, 1);
    await client.answer("p1", { choice: "once" });
    expect(calls.at(-1)?.params.include).toEqual([1, 2]);
    await client.answer("p1", { choice: "deny" });
    expect(calls.at(-1)?.params).not.toHaveProperty("include");
  });

  it("takes the open prompts from a snapshot and closes the ones it no longer lists", async () => {
    let listed = snapshot([approval, question]);
    const { client, event } = await open((call) =>
      call.method === "session.resume" ? listed : { result: {} },
    );
    const { requests, cancelled } = watch(client);
    await client.request("session.resume", { session_id: "s1" });
    await client.request("session.resume", { session_id: "s1" });
    expect(requests.map((request) => request.id)).toEqual(["p1", "c1"]);
    event("clarify.request", { ...question, prompt_id: "late" }, 9);
    listed = snapshot([question], 8);
    await client.request("session.resume", { session_id: "s1" });
    expect(cancelled).toEqual(["p1"]);
  });

  it("opens the card again only when a failed answer left the prompt open", async () => {
    const { client, event } = await open((call) => {
      if (call.method === "session.resume") return snapshot([approval]);
      if (call.method.endsWith(".respond")) return { error: { code: 4001, message: "refused" } };
      return { result: {} };
    });
    const { requests, cancelled } = watch(client);
    event("approval.request", approval, 1);
    event("clarify.request", question, 2);
    await expect(client.answer("p1", { choice: "once" })).rejects.toThrow("refused");
    await expect.poll(() => requests.at(-1)).toMatchObject({ id: "p1", reopened: true });
    expect(requests).toHaveLength(3);
    expect(cancelled).toEqual(["c1"]);
  });

  it("asks for one card per set of questions only where the gateway offers it", async () => {
    const client = new HermesClient();
    const submit = { session_id: "s1", text: "hi" };
    const first = await open(
      (call) => ({
        result: call.method === "client.capabilities" ? { canonical_clarify_batch: true } : {},
      }),
      client,
    );
    await client.submitPrompt(submit);
    expect(first.calls.at(-1)?.params.clarify_batch).toBe(true);
    const older = await open(() => ({ result: {} }), client);
    await client.submitPrompt(submit);
    expect(older.calls.at(-1)?.params).not.toHaveProperty("clarify_batch");
  });
});

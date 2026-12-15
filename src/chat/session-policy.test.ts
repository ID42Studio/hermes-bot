import { describe, expect, it } from "vitest";
import { RpcError } from "../protocol/frames";
import {
  changeSessionPolicy,
  confirmToken,
  fastConfig,
  modelMutation,
  notePolicyEvent,
  notePolicySnapshot,
  reasoningMutation,
  selectionAfter,
} from "./session-policy";

describe("session model and reasoning", () => {
  it("adopts session.info revision and only a newer session.updated revision", () => {
    const info = notePolicyEvent(
      { revision: 2, generation: 1 },
      {
        type: "session.info",
        revision: 4,
        execution_generation: 3,
      },
    );
    expect(info).toEqual({ revision: 4, generation: 3 });
    const older = notePolicyEvent(info, { type: "session.updated", payload: { revision: 3 } });
    expect(older.revision).toBe(4);
    const newer = notePolicyEvent(older, { type: "session.updated", payload: { revision: 6 } });
    expect(newer.revision).toBe(6);
    expect(notePolicySnapshot(undefined, { revision: 8, execution_generation: 0 })).toEqual({
      revision: 8,
      generation: 0,
    });
  });

  it("builds the canonical mutate and fast payloads", () => {
    const fences = { revision: 4, generation: 9 };
    expect(
      modelMutation({
        sessionId: "s1",
        requestId: "req-1",
        fences,
        model: "claude",
        provider: "anthropic",
      }),
    ).toEqual({
      session_id: "s1",
      request_id: "req-1",
      expected_revision: 4,
      expected_generation: 9,
      operation: "model",
      payload: { model: "claude", provider: "anthropic" },
    });
    expect(
      reasoningMutation({
        sessionId: "s1",
        requestId: "req-2",
        fences,
        effort: "high",
        profile: "teste123",
      }),
    ).toEqual({
      session_id: "s1",
      request_id: "req-2",
      expected_revision: 4,
      expected_generation: 9,
      operation: "reasoning",
      payload: { effort: "high" },
      profile: "teste123",
    });
    const fast = fastConfig({ sessionId: "s1", enabled: true, profile: "teste123" });
    expect(fast).toEqual({ session_id: "s1", key: "fast", value: "fast", profile: "teste123" });
    expect(fast).not.toHaveProperty("scope");
    expect(fastConfig({ sessionId: "s1", enabled: false }).value).toBe("normal");
  });

  it("retries a fence conflict once and confirms an expensive model", async () => {
    const calls: { method: string; params: Record<string, unknown> }[] = [];
    let ids = 0;
    const client = {
      async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        calls.push({ method, params });
        if (method !== "session.mutate") throw new Error(method);
        const payload = params.payload as { model?: string; confirm?: string };
        if (params.expected_revision === 1) {
          throw new RpcError({
            code: 4093,
            message: "revision_conflict",
            data: { reason: "revision_conflict", revision: 4, execution_generation: 2 },
          });
        }
        if (payload.model === "big" && payload.confirm !== "tok-1") {
          return { status: "confirmation_required", confirm: "tok-1", confirm_required: true } as T;
        }
        return { status: "applied", revision: 5, execution_generation: 3 } as T;
      },
    };
    const fences = await changeSessionPolicy(client, {
      sessionId: "s1",
      profile: "teste123",
      fences: { revision: 1, generation: 0 },
      change: { kind: "model", model: "big", provider: "anthropic" },
      requestId: () => `req-${++ids}`,
    });
    expect(fences).toEqual({ revision: 5, generation: 3 });
    expect(calls.map((call) => call.method)).toEqual([
      "session.mutate",
      "session.mutate",
      "session.mutate",
    ]);
    expect(calls[0]?.params.expected_revision).toBe(1);
    expect(calls[1]?.params.request_id).toBe("req-2");
    expect(calls[1]?.params.expected_revision).toBe(4);
    expect(calls[1]?.params.expected_generation).toBe(2);
    expect(calls[2]?.params.payload).toEqual({
      model: "big",
      provider: "anthropic",
      confirm: "tok-1",
    });
    expect(calls.every((call) => call.method !== "config.set")).toBe(true);
    expect(confirmToken({ status: "confirmation_required", confirm: "tok-1" })).toBe("tok-1");
  });

  it("sets fast mode without scope and restores the previous selection when the apply fails", async () => {
    const calls: Record<string, unknown>[] = [];
    const client = {
      async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        calls.push({ method, ...params });
        if (params.value === "normal")
          throw new RpcError({ code: 4001, message: "invalid_params" });
        return { ok: true } as T;
      },
    };
    await changeSessionPolicy(client, {
      sessionId: "s1",
      fences: { revision: 2, generation: 1 },
      change: { kind: "fast", enabled: true },
      requestId: () => "unused",
    });
    expect(calls[0]).toEqual({
      method: "config.set",
      session_id: "s1",
      key: "fast",
      value: "fast",
    });
    expect(calls[0]).not.toHaveProperty("scope");
    const previous = { model: "mock-model", reasoning: "medium", fast: false };
    expect(selectionAfter(previous, { fast: true }, true)).toEqual({ ...previous, fast: true });
    expect(selectionAfter(previous, { model: "other", reasoning: "high" }, false)).toEqual(
      previous,
    );
    await expect(
      changeSessionPolicy(client, {
        sessionId: "s1",
        fences: { revision: 2, generation: 1 },
        change: { kind: "fast", enabled: false },
      }),
    ).rejects.toBeInstanceOf(RpcError);
  });
});

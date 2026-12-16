import { describe, expect, it } from "vitest";
import { RpcError } from "../protocol/frames";
import { createProfile, PROFILE_CREATE_TIMEOUT_MS, sameProfileRows } from "./create";

type Row = { name: string };

function fakeClient(script: { create: () => Promise<unknown>; lists: Array<Row[] | Error> }) {
  const calls: Array<{ method: string; timeoutMs?: number }> = [];
  return {
    calls,
    request<T>(method: string, _params?: Record<string, unknown>, timeoutMs?: number): Promise<T> {
      calls.push({ method, timeoutMs });
      if (method === "profiles.create") return script.create() as Promise<T>;
      const next = script.lists.shift() ?? [];
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve({ profiles: next } as T);
    },
  };
}

const noSleep = () => Promise.resolve();

describe("createProfile", () => {
  it("sends profiles.create with the longer timeout", async () => {
    const client = fakeClient({ create: () => Promise.resolve({ name: "teste" }), lists: [] });
    const outcome = await createProfile<Row>(client, { name: "teste" });
    expect(outcome).toEqual({ rows: null, recovered: false });
    expect(client.calls).toEqual([
      { method: "profiles.create", timeoutMs: PROFILE_CREATE_TIMEOUT_MS },
    ]);
  });

  it("counts a timed-out create as done when the profile is listed", async () => {
    const client = fakeClient({
      create: () => Promise.reject(new Error("request timed out: profiles.create")),
      lists: [[{ name: "default" }], [{ name: "default" }, { name: "teste" }]],
    });
    const outcome = await createProfile<Row>(client, { name: "teste" }, { sleep: noSleep });
    expect(outcome.recovered).toBe(true);
    expect(outcome.rows?.map((row) => row.name)).toEqual(["default", "teste"]);
  });

  it("keeps reading the list through a failed read", async () => {
    const client = fakeClient({
      create: () => Promise.reject(new Error("socket closed")),
      lists: [new Error("request timed out: profiles.list"), [{ name: "teste" }]],
    });
    const outcome = await createProfile<Row>(client, { name: "teste" }, { sleep: noSleep });
    expect(outcome.recovered).toBe(true);
  });

  it("throws the original error when the profile never shows up", async () => {
    const client = fakeClient({
      create: () => Promise.reject(new Error("request timed out: profiles.create")),
      lists: [[{ name: "default" }], [{ name: "default" }], [{ name: "default" }]],
    });
    await expect(createProfile<Row>(client, { name: "teste" }, { sleep: noSleep })).rejects.toThrow(
      "request timed out: profiles.create",
    );
    expect(client.calls.filter((call) => call.method === "profiles.list")).toHaveLength(3);
  });

  it("does not second-guess a refusal from the gateway", async () => {
    const client = fakeClient({
      create: () =>
        Promise.reject(new RpcError({ code: 4002, message: "not a valid profile name" })),
      lists: [[{ name: "teste" }]],
    });
    await expect(createProfile<Row>(client, { name: "teste" })).rejects.toBeInstanceOf(RpcError);
    expect(client.calls.map((call) => call.method)).toEqual(["profiles.create"]);
  });
});

describe("sameProfileRows", () => {
  it("compares rows by content and order", () => {
    expect(sameProfileRows([{ name: "a" }], [{ name: "a" }])).toBe(true);
    expect(sameProfileRows([{ name: "a" }], [{ name: "a" }, { name: "b" }])).toBe(false);
    expect(sameProfileRows([{ name: "a", description: "x" }], [{ name: "a" }])).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { RpcError } from "../protocol/frames";
import {
  fencesFromResume,
  mutateParams,
  orderSessions,
  parseSessions,
  runSessionChange,
  sessionMethodRefused,
  type SessionRpc,
  type StoredSession,
} from "./history";

const rows: StoredSession[] = [
  { id: "bot", title: "Bot Chat", preview: "oi", pinned: false, archived: false, botChat: true },
  {
    id: "a",
    title: "Orçamento antigo",
    preview: "valor",
    pinned: true,
    archived: false,
    botChat: false,
  },
  {
    id: "b",
    title: "Notas arquivadas",
    preview: "semana",
    pinned: false,
    archived: true,
    botChat: false,
  },
];

describe("session history", () => {
  it("parses pinned and archived rows and keeps the Bot Chat first", () => {
    const parsed = parseSessions({
      sessions: [
        { session_id: "a", title: "Orçamento antigo", preview: "valor", pinned: true },
        { id: "b", title: "Notas arquivadas", archived: true },
        { session_id: "bot", title: "Bot Chat", hidden: true },
      ],
    });
    expect(parsed.map((row) => row.id)).toEqual(["a", "b", "bot"]);
    expect(parsed[2]?.botChat).toBe(true);
    const ordered = orderSessions(rows, "orça");
    expect(ordered.active.map((row) => row.id)).toEqual(["a"]);
    expect(ordered.archived).toEqual([]);
    expect(orderSessions(rows, "").active.map((row) => row.id)).toEqual(["bot", "a"]);
  });

  it("omits expected_generation on rename and falls back to session.mutate", async () => {
    const rename = mutateParams({
      sessionId: "s1",
      requestId: "req-1",
      fences: { revision: 4, generation: 9 },
      operation: "rename",
      payload: { title: "Novo" },
    });
    expect(rename).not.toHaveProperty("expected_generation");
    expect(rename.expected_revision).toBe(4);
    const archived = mutateParams({
      sessionId: "s1",
      requestId: "req-2",
      fences: fencesFromResume({ last_sequence: 3, execution_generation: 2 }),
      operation: "archive",
      payload: { archived: true },
    });
    expect(archived.expected_generation).toBe(2);
    expect(archived.expected_revision).toBe(3);

    const calls: { method: string; params: Record<string, unknown> }[] = [];
    const client: SessionRpc = {
      async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        calls.push({ method, params });
        if (method === "session.title" || method === "session.archive")
          throw new RpcError({ code: -32601, message: "unknown_method" });
        if (method === "session.resume") return { revision: 7, execution_generation: 5 } as T;
        return { ok: true } as T;
      },
    };
    await runSessionChange(
      client,
      "default",
      "s1",
      { operation: "rename", title: "Novo" },
      "http://127.0.0.1:8787",
    );
    expect(calls.map((call) => call.method)).toEqual([
      "session.title",
      "session.resume",
      "session.mutate",
    ]);
    expect(calls[2]?.params.operation).toBe("rename");
    expect(calls[2]?.params).not.toHaveProperty("expected_generation");
    expect(sessionMethodRefused(new RpcError({ code: 4001, message: "invalid_params" }))).toBe(
      true,
    );
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { RpcError } from "../protocol/frames";
import {
  fencesFromResume,
  loadProfileSessions,
  mergeSessions,
  mutateParams,
  orderSessions,
  parseSessions,
  runSessionChange,
  sessionMethodRefused,
  type SessionRpc,
  type StoredSession,
} from "./history";

vi.mock("../protocol/rest", () => ({ gatewayRest: vi.fn() }));
import { gatewayRest } from "../protocol/rest";

const rest = vi.mocked(gatewayRest);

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

const base = "http://127.0.0.1:8642";

function row(id: string, title: string, preview = ""): StoredSession {
  return { id, title, preview, pinned: false, archived: false, botChat: title === "Bot Chat" };
}

function rpc(handler: (method: string, params: Record<string, unknown>) => unknown): SessionRpc {
  return {
    async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      const result = handler(method, params);
      if (result instanceof Error) throw result;
      return result as T;
    },
  };
}

describe("loadProfileSessions", () => {
  afterEach(() => rest.mockReset());

  it("merges open chats into a stored page and does not call REST", async () => {
    const calls: string[] = [];
    const client = rpc((_method, params) => {
      calls.push(String(params.scope));
      if (params.scope === "live") {
        return { sessions: [{ session_id: "live-1", title: "Field notes", preview: "open" }] };
      }
      return {
        sessions: [{ session_id: "stored-1", title: "Route plan", preview: "saved", pinned: true }],
      };
    });
    const listed = await loadProfileSessions(client, base, "north", "");
    expect(calls).toEqual(["stored", "live"]);
    expect(listed.map((item) => item.id)).toEqual(["stored-1", "live-1"]);
    expect(rest).not.toHaveBeenCalled();
    expect(mergeSessions([[row("a", "Field notes")], [row("a", "Field notes", "newer")]])).toEqual([
      row("a", "Field notes", "newer"),
    ]);
  });

  it("keeps the stored page when live is refused, matching Hermes v0.23.6", async () => {
    const client = rpc((_method, params) => {
      if (params.scope === "live") {
        throw new RpcError({ code: -32602, message: 'session.list requires scope "stored"' });
      }
      return { sessions: [{ session_id: "stored-1", title: "Route plan" }] };
    });
    const listed = await loadProfileSessions(client, base, "north", "");
    expect(listed.map((item) => item.title)).toEqual(["Route plan"]);
    expect(rest).not.toHaveBeenCalled();
  });

  it("reads REST history when the stored page is empty and keeps live rows if REST fails", async () => {
    const client = rpc((_method, params) => {
      if (params.scope === "live") {
        return { sessions: [{ session_id: "live-1", title: "Field notes" }] };
      }
      return { sessions: [] };
    });
    rest.mockResolvedValueOnce({
      sessions: [
        { id: "rest-1", title: "Route plan", preview: "from rest" },
        { id: "live-1", title: "Field notes", preview: "from rest" },
      ],
    });
    const listed = await loadProfileSessions(client, base, "north", "");
    expect(rest).toHaveBeenCalledWith(base, "GET", "/api/sessions?profile=north&limit=100");
    expect(listed.map((item) => [item.id, item.preview])).toEqual([
      ["live-1", "from rest"],
      ["rest-1", "from rest"],
    ]);

    rest.mockRejectedValueOnce(new Error("http|HTTP 503: busy"));
    const liveOnly = await loadProfileSessions(client, base, "north", "");
    expect(liveOnly.map((item) => item.id)).toEqual(["live-1"]);
  });

  it("surfaces a failed load when every page is empty or refused", async () => {
    const client = rpc(() => {
      throw new RpcError({ code: -32601, message: "unknown_method" });
    });
    rest.mockRejectedValueOnce(new Error("http|HTTP 503: busy"));
    await expect(loadProfileSessions(client, base, "north", "")).rejects.toThrow(/503/);
  });
});

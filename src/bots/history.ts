import { RpcError } from "../protocol/frames";
import { gatewayRest } from "../protocol/rest";

export interface StoredSession {
  id: string;
  title: string;
  preview: string;
  pinned: boolean;
  archived: boolean;
  botChat: boolean;
}

export interface SessionRpc {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export type SessionChange =
  | { operation: "rename"; title: string }
  | { operation: "delete" }
  | { operation: "archive"; archived: boolean }
  | { operation: "pin"; pinned: boolean };

export interface MutateFences {
  revision: number;
  generation?: number;
}

const BOT_CHAT = "Bot Chat";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseSessions(payload: unknown): StoredSession[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.sessions)
      ? payload.sessions
      : [];
  return list.flatMap((row) => {
    if (!isRecord(row)) return [];
    const id = String(row.session_id ?? row.id ?? "").trim();
    if (!id) return [];
    const title = String(row.title ?? "").trim() || "Conversa";
    return [
      {
        id,
        title,
        preview: String(row.preview ?? row.last_message ?? ""),
        pinned: row.pinned === true,
        archived: row.archived === true,
        botChat: title === BOT_CHAT,
      },
    ];
  });
}

export function orderSessions(
  rows: StoredSession[],
  query: string,
): { active: StoredSession[]; archived: StoredSession[] } {
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? rows.filter(
        (row) =>
          row.title.toLowerCase().includes(needle) || row.preview.toLowerCase().includes(needle),
      )
    : rows;
  const rank = (row: StoredSession) => (row.botChat ? 0 : row.pinned ? 1 : 2);
  return {
    active: matched
      .filter((row) => !row.archived)
      .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title)),
    archived: matched.filter((row) => row.archived).sort((a, b) => a.title.localeCompare(b.title)),
  };
}

export function sessionMethodRefused(error: unknown): boolean {
  return (
    error instanceof RpcError &&
    (error.code === -32601 || error.code === -32602 || error.code === 4001)
  );
}

export function fencesFromResume(snapshot: unknown): MutateFences {
  const body = isRecord(snapshot) ? snapshot : {};
  const revision =
    typeof body.revision === "number"
      ? body.revision
      : typeof body.last_sequence === "number"
        ? body.last_sequence
        : 0;
  const generation =
    typeof body.execution_generation === "number" ? body.execution_generation : undefined;
  return { revision, generation };
}

export function mutateParams(input: {
  sessionId: string;
  requestId: string;
  fences: MutateFences;
  operation: SessionChange["operation"];
  payload: Record<string, unknown>;
}): Record<string, unknown> {
  const params: Record<string, unknown> = {
    session_id: input.sessionId,
    request_id: input.requestId,
    expected_revision: input.fences.revision,
    operation: input.operation,
    payload: input.payload,
  };
  if (input.operation !== "rename" && typeof input.fences.generation === "number") {
    params.expected_generation = input.fences.generation;
  }
  return params;
}

function namedCall(
  sessionId: string,
  change: SessionChange,
): { method: string; params: Record<string, unknown> } {
  if (change.operation === "rename")
    return { method: "session.title", params: { session_id: sessionId, title: change.title } };
  if (change.operation === "delete")
    return { method: "session.delete", params: { session_id: sessionId } };
  if (change.operation === "archive")
    return {
      method: "session.archive",
      params: { session_id: sessionId, archived: change.archived },
    };
  return { method: "session.pin", params: { session_id: sessionId, pinned: change.pinned } };
}

function payloadOf(change: SessionChange): Record<string, unknown> {
  if (change.operation === "rename") return { title: change.title };
  if (change.operation === "archive") return { archived: change.archived };
  if (change.operation === "pin") return { pinned: change.pinned };
  return {};
}

/** Named session method first. A refused method falls back to session.mutate from a fresh resume. */
export async function runSessionChange(
  client: SessionRpc,
  profile: string,
  sessionId: string,
  change: SessionChange,
  base: string,
): Promise<void> {
  if (change.operation === "pin") {
    try {
      await gatewayRest(
        base,
        "PATCH",
        `/api/sessions/${encodeURIComponent(sessionId)}?profile=${encodeURIComponent(profile)}`,
        { pinned: change.pinned },
      );
      return;
    } catch {
      // The Webapp may not expose the REST pin. Try the named method, then mutate.
    }
  }
  try {
    const named = namedCall(sessionId, change);
    await client.request(named.method, { profile, ...named.params });
  } catch (error) {
    if (!sessionMethodRefused(error)) throw error;
    const snapshot = await client.request("session.resume", { profile, session_id: sessionId });
    await client.request("session.mutate", {
      profile,
      ...mutateParams({
        sessionId,
        requestId: `mut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        fences: fencesFromResume(snapshot),
        operation: change.operation,
        payload: payloadOf(change),
      }),
    });
  }
}

export async function loadProfileSessions(
  client: SessionRpc | null,
  base: string,
  profile: string,
  query: string,
): Promise<StoredSession[]> {
  const needle = query.trim();
  if (needle) {
    try {
      const found = await gatewayRest(
        base,
        "GET",
        `/api/sessions/search?profile=${encodeURIComponent(profile)}&q=${encodeURIComponent(needle)}`,
      );
      return parseSessions(found);
    } catch {
      // Search can fall back to the stored page filtered on the client.
    }
  }
  if (client) {
    try {
      const listed = await client.request("session.list", {
        profile,
        scope: "stored",
        include_hidden: true,
        limit: 100,
      });
      const rows = parseSessions(listed);
      return needle
        ? orderSessions(rows, needle).active.concat(orderSessions(rows, needle).archived)
        : rows;
    } catch (error) {
      if (!sessionMethodRefused(error)) throw error;
    }
  }
  const listed = await gatewayRest(
    base,
    "GET",
    `/api/sessions?profile=${encodeURIComponent(profile)}&limit=100`,
  );
  return parseSessions(listed);
}

export async function exportSessionText(
  base: string,
  profile: string,
  sessionId: string,
): Promise<string> {
  const body = await gatewayRest(
    base,
    "GET",
    `/api/sessions/${encodeURIComponent(sessionId)}/export?profile=${encodeURIComponent(profile)}`,
  );
  if (typeof body === "string") return body;
  if (isRecord(body) && typeof body.text === "string") return body.text;
  if (isRecord(body) && typeof body.markdown === "string") return body.markdown;
  return JSON.stringify(body, null, 2);
}

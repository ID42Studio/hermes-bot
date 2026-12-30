import { RpcError } from "../protocol/frames";
import { gatewayRest } from "../protocol/rest";

export interface StoredSession {
  id: string;
  title: string;
  preview: string;
  pinned: boolean;
  archived: boolean;
  botChat: boolean;
  source?: string;
  /** Recency in milliseconds, when the gateway sent a timestamp. */
  updatedAt?: number;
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

/** Activity fields first, then creation stamps used as a fallback. */
const RECENCY_KEYS = [
  "last_active_at",
  "last_active",
  "last_message_at",
  "updated_at",
  "timestamp",
  "started_at",
  "created_at",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Unix seconds stay below 1e12; values at or above that are already milliseconds. */
function timestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric < 1e12 ? Math.round(numeric * 1000) : Math.round(numeric);
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function sessionRecency(row: Record<string, unknown>): number | undefined {
  let latest: number | undefined;
  for (const key of RECENCY_KEYS) {
    const ms = timestampMs(row[key]);
    if (ms != null && (latest == null || ms > latest)) latest = ms;
  }
  return latest;
}

function laterStamp(left?: number, right?: number): number | undefined {
  if (left == null) return right;
  if (right == null) return left;
  return Math.max(left, right);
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
    const updatedAt = sessionRecency(row);
    return [
      {
        id,
        title,
        preview: String(row.preview ?? row.last_message ?? ""),
        pinned: row.pinned === true,
        archived: row.archived === true,
        botChat: row.source !== "cron" && title === BOT_CHAT,
        ...(typeof row.source === "string" ? { source: row.source } : {}),
        ...(updatedAt != null ? { updatedAt } : {}),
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
  const byRecency = (a: StoredSession, b: StoredSession) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  return {
    active: matched
      .filter((row) => !row.archived)
      .sort((a, b) => rank(a) - rank(b) || byRecency(a, b)),
    archived: matched.filter((row) => row.archived).sort(byRecency),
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

function blankTitle(title: string): boolean {
  return !title.trim() || title === "Conversa";
}

/** Keep one row per id. An explicit cron source takes precedence over the Bot Chat title. */
export function mergeSessions(pages: StoredSession[][]): StoredSession[] {
  const byId = new Map<string, StoredSession>();
  for (const page of pages) {
    for (const row of page) {
      const prev = byId.get(row.id);
      if (!prev) {
        byId.set(row.id, row);
        continue;
      }
      const title = blankTitle(row.title) ? prev.title : row.title;
      const source = prev.source === "cron" ? prev.source : (row.source ?? prev.source);
      const updatedAt = laterStamp(prev.updatedAt, row.updatedAt);
      byId.set(row.id, {
        id: row.id,
        title,
        preview: row.preview || prev.preview,
        pinned: prev.pinned || row.pinned,
        archived: prev.archived || row.archived,
        botChat: source !== "cron" && (prev.botChat || row.botChat),
        ...(source ? { source } : {}),
        ...(updatedAt != null ? { updatedAt } : {}),
      });
    }
  }
  return [...byId.values()];
}

function matching(rows: StoredSession[], query: string): StoredSession[] {
  const needle = query.trim();
  if (!needle) return rows;
  const ordered = orderSessions(rows, needle);
  return ordered.active.concat(ordered.archived);
}

async function listByScope(
  client: SessionRpc,
  profile: string,
  scope: "stored" | "live",
): Promise<StoredSession[]> {
  const listed = await client.request("session.list", {
    profile,
    scope,
    include_hidden: true,
    limit: 100,
  });
  return parseSessions(listed);
}

/**
 * Chats for one profile.
 *
 * `scope: "stored"` is the history page on Hermes v0.23.6. A dashboard socket is
 * not the native reader, so that page is empty even when the profile has history,
 * and open chats live on `scope: "live"`. When the stored page is missing or empty,
 * REST `/api/sessions` is the same history the desktop sidebar reads. A gateway
 * that only serves `stored` (the v0.23.6 mock) refuses `live`; that refusal keeps
 * the stored rows.
 */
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
  let stored: StoredSession[] | null = null;
  let live: StoredSession[] | null = null;
  if (client) {
    try {
      stored = await listByScope(client, profile, "stored");
    } catch (error) {
      if (!sessionMethodRefused(error)) throw error;
    }
    try {
      live = await listByScope(client, profile, "live");
    } catch (error) {
      if (stored === null && !sessionMethodRefused(error)) throw error;
    }
  }
  const rpc = mergeSessions([stored ?? [], live ?? []]);
  if (stored && stored.length > 0) return matching(rpc, needle);
  try {
    const listed = await gatewayRest(
      base,
      "GET",
      `/api/sessions?profile=${encodeURIComponent(profile)}&limit=100`,
    );
    return matching(mergeSessions([rpc, parseSessions(listed)]), needle);
  } catch (error) {
    if (rpc.length > 0) return matching(rpc, needle);
    throw error;
  }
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

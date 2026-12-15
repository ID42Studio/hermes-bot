/**
 * One continuous conversation per profile: the hidden session titled "Bot Chat".
 *
 * Hermes v0.23.6's session authority treats `title` as an identity lookup and
 * rejects it combined with `scope` (`4001 invalid_params`). Desktop therefore
 * lists with `{ title: "Bot Chat", include_hidden: true }` and no scope.
 * A failed lookup falls back to a stored page. If that still does not find
 * the Bot Chat, the caller retries. It does not create a second chat and it
 * does not open some other session. It never drops the socket.
 */

import { logRequestFailure } from "../debug";
import { RpcError } from "../protocol/frames";
import { FeatureError } from "../protocol/failure";

export const BOT_CHAT_TITLE = "Bot Chat";

export interface RpcCaller {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

interface ListedSession {
  session_id?: string;
  id?: string;
  resolved_id?: string;
  title?: string;
}

interface CreatedSession {
  session_id?: string;
  stored_session_id?: string;
  messages?: unknown;
}

function sessionKey(row: ListedSession): string {
  return row.resolved_id || row.session_id || row.id || "";
}

function softRpc(error: unknown): boolean {
  return (
    error instanceof RpcError &&
    (error.code === -32601 || error.code === -32602 || error.code === 4000 || error.code === 4001)
  );
}

function titleTaken(error: unknown): boolean {
  return /already in use/i.test(error instanceof Error ? error.message : String(error));
}

function liveId(snapshot: { session_id?: string }, fallback: string): string {
  return snapshot.session_id || fallback;
}

async function findByTitle(client: RpcCaller, profile: string): Promise<string | null> {
  const listed = await client.request<{ sessions?: ListedSession[] }>("session.list", {
    profile,
    title: BOT_CHAT_TITLE,
    include_hidden: true,
    limit: 200,
  });
  const match = (listed.sessions ?? []).find((row) => (row.title || "") === BOT_CHAT_TITLE);
  return match ? sessionKey(match) : null;
}

async function findInStored(client: RpcCaller, profile: string): Promise<string | null> {
  const listed = await client.request<{ sessions?: ListedSession[] }>("session.list", {
    profile,
    scope: "stored",
    include_hidden: true,
    limit: 200,
  });
  const match = (listed.sessions ?? []).find((row) => (row.title || "") === BOT_CHAT_TITLE);
  return match ? sessionKey(match) : null;
}

async function resume<T>(
  client: RpcCaller,
  profile: string,
  sessionId: string,
): Promise<{ sessionId: string; snapshot: T }> {
  const snapshot = await client.request<T & { session_id?: string }>("session.resume", {
    profile,
    session_id: sessionId,
  });
  return { sessionId: liveId(snapshot, sessionId), snapshot };
}

async function mostRecent<T>(
  client: RpcCaller,
  profile: string,
): Promise<{ sessionId: string; snapshot: T }> {
  const recent = await client.request<{ session_id?: string | null }>("session.most_recent", {
    profile,
  });
  if (!recent.session_id) throw new FeatureError("session.most_recent", new Error("no session"));
  return resume(client, profile, recent.session_id);
}

async function adoptTitle<T>(
  client: RpcCaller,
  profile: string,
): Promise<{ sessionId: string; snapshot: T } | null> {
  try {
    const winner = await findByTitle(client, profile);
    if (winner) return resume(client, profile, winner);
  } catch (error) {
    logRequestFailure("session.list", error);
  }
  return null;
}

/** Open the profile's Bot Chat, creating the hidden row only when the lookup proves it is absent. */
export async function openBotChat<T = unknown>(
  client: RpcCaller,
  profile: string,
): Promise<{ sessionId: string; snapshot: T }> {
  try {
    const existing = await findByTitle(client, profile);
    if (existing) return resume<T>(client, profile, existing);
  } catch (error) {
    logRequestFailure("session.list", error);
    if (softRpc(error)) {
      try {
        const stored = await findInStored(client, profile);
        if (stored) return resume<T>(client, profile, stored);
      } catch (storedError) {
        logRequestFailure("session.list", storedError);
        throw new FeatureError("session.list", storedError);
      }
    }
    // The title probe failed, so an empty stored page does not prove the Bot Chat
    // is absent. Creating one here would duplicate the permanent chat.
    throw new FeatureError("session.list", error);
  }

  try {
    const created = await client.request<CreatedSession>("session.create", {
      profile,
      title: BOT_CHAT_TITLE,
      hidden: true,
      follow_profile_config: true,
      source: "gui",
    });
    const runtime = created.session_id || "";
    const stored = created.stored_session_id || runtime;
    if (runtime) {
      try {
        await client.request("session.title", {
          profile,
          session_id: runtime,
          title: BOT_CHAT_TITLE,
        });
      } catch (error) {
        logRequestFailure("session.title", error);
        if (titleTaken(error)) {
          const adopted = await adoptTitle<T>(client, profile);
          if (adopted) return adopted;
        }
      }
    }
    if (runtime && Array.isArray(created.messages)) {
      return { sessionId: runtime, snapshot: created as T };
    }
    if (!stored) throw new FeatureError("session.create", new Error("no session id"));
    return resume<T>(client, profile, stored);
  } catch (error) {
    if (error instanceof FeatureError) throw error;
    logRequestFailure("session.create", error);
    if (titleTaken(error)) {
      const adopted = await adoptTitle<T>(client, profile);
      if (adopted) return adopted;
    }
    try {
      return await mostRecent<T>(client, profile);
    } catch (fallback) {
      logRequestFailure("session.most_recent", fallback);
      throw new FeatureError("session.create", error);
    }
  }
}

/**
 * Watch other profiles' sessions on the one socket.
 *
 * A bot on the gateway hands a message to a peer by running the CLI on its own
 * host: `hermes -p <peer> chat --in ~ -c "Bot Chat" --create-if-missing -Q -q "…"`.
 * Nothing in the app sends that handoff, so the app only has to notice that it
 * happened: a `message.complete` arriving on a session that is not the one on
 * screen. This module owns that "not the one on screen" part.
 *
 * No polling. `session.resume` registers the per-session cursor, so the
 * transport already replays whatever was missed while the socket was down
 * (`HermesClient.replayAll`), and the gateway emits `message.complete` once per
 * turn. Watch a session, get its turns.
 */

import type { GatewayEvent } from "../protocol/frames";

export interface WatchTarget {
  /** Profile name as `profiles.list` reports it. */
  profile: string;
  /** Stored session id. `openBotChat` returns the one to use. */
  sessionId: string;
}

export interface WatchedSession {
  profile: string;
  /** Live id the gateway returned on resume; the one events carry. */
  sessionId: string;
}

export interface PeerMessage extends WatchedSession {
  text: string;
  /** `complete`, `interrupted`, or whatever else the gateway sends. */
  status: string;
  seq?: number;
  /** A message that arrived while the socket was down and was replayed. */
  replayed: boolean;
}

export interface WatchClient {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  onEvent(handler: (event: GatewayEvent) => void): () => void;
}

/** Same ceiling the desktop plugin uses for one peer turn. */
export const PEER_TURN_TIMEOUT_MS = 180_000;

/** Messages kept while nobody is waiting. A peer loop that runs away must not
 * grow the heap; the cap is per watcher, not per session. */
const BACKLOG_LIMIT = 32;

interface Pending {
  resolve: (message: PeerMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function messageFrom(event: GatewayEvent, profile: string): PeerMessage | null {
  if (event.type !== "message.complete" || !event.session_id) return null;
  const text = event.payload?.text;
  if (typeof text !== "string") return null;
  const status = typeof event.payload?.status === "string" ? event.payload.status : "complete";
  return {
    profile,
    sessionId: event.session_id,
    text,
    status,
    seq: event.seq,
    replayed: event.replayed === true,
  };
}

export class SessionWatcher {
  private readonly routes = new Map<string, string>();
  private readonly lastSeq = new Map<string, number>();
  private readonly handlers = new Set<(message: PeerMessage) => void>();
  private readonly backlog: PeerMessage[] = [];
  private pending: Pending | null = null;
  private disposed = false;

  private constructor(readonly missing: WatchTarget[]) {}

  /** Assigned in `open`, where the subscription is made before the first resume. */
  private off: () => void = () => {};

  /**
   * Open every target and start routing its turns. A target the gateway refuses
   * (unknown profile, archived session) lands in `missing` instead of failing the
   * whole watch: one dead peer must not blind the others.
   */
  static async open(client: WatchClient, targets: WatchTarget[]): Promise<SessionWatcher> {
    const watcher = new SessionWatcher([]);
    // Subscribe before resuming. A turn that completes between the resume and the
    // subscription would otherwise be dropped, and the handoff would look dead.
    watcher.off = client.onEvent((event) => watcher.handle(event));

    for (const target of targets) {
      const requested = target.sessionId;
      watcher.routes.set(requested, target.profile);
      try {
        const snapshot = await client.request<{ session_id?: string }>("session.resume", {
          profile: target.profile,
          session_id: requested,
        });
        const live = snapshot?.session_id || requested;
        watcher.routes.set(live, target.profile);
      } catch {
        watcher.routes.delete(requested);
        watcher.missing.push(target);
      }
    }

    return watcher;
  }

  watched(): WatchedSession[] {
    const seen = new Map<string, WatchedSession>();
    for (const [sessionId, profile] of this.routes) {
      if (!seen.has(sessionId)) seen.set(sessionId, { profile, sessionId });
    }
    return [...seen.values()];
  }

  /** Resolves with the next turn from any watched session, oldest first. */
  next(timeoutMs = PEER_TURN_TIMEOUT_MS): Promise<PeerMessage> {
    if (this.disposed) return Promise.reject(new Error("watcher disposed"));
    const buffered = this.backlog.shift();
    if (buffered) return Promise.resolve(buffered);
    if (this.pending) return Promise.reject(new Error("a next() call is already waiting"));
    return new Promise<PeerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`no peer message within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending = { resolve, reject, timer };
    });
  }

  onMessage(handler: (message: PeerMessage) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.off();
    this.handlers.clear();
    this.backlog.length = 0;
    const waiting = this.pending;
    this.pending = null;
    if (waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error("watcher disposed"));
    }
  }

  private handle(event: GatewayEvent): void {
    if (this.disposed || !event.session_id) return;
    const profile = this.routes.get(event.session_id);
    if (!profile) return;
    const message = messageFrom(event, profile);
    if (!message) return;

    // Replay re-delivers frames the socket already applied. The transport drops
    // duplicates by watermark, but a handler must not trust that across a
    // re-attach, so the same guard lives here.
    const previous = this.lastSeq.get(message.sessionId) ?? 0;
    if (typeof message.seq === "number") {
      if (message.seq <= previous) return;
      this.lastSeq.set(message.sessionId, message.seq);
    }

    const waiting = this.pending;
    if (waiting) {
      this.pending = null;
      clearTimeout(waiting.timer);
      waiting.resolve(message);
      return;
    }

    this.backlog.push(message);
    if (this.backlog.length > BACKLOG_LIMIT) this.backlog.shift();

    for (const handler of this.handlers) {
      try {
        handler(message);
      } catch {
        // One listener must not silence the others, and this runs inside the
        // client's own event loop: throwing here would break the transport.
      }
    }
  }
}

/** Convenience: watch one peer's Bot Chat. */
export async function watchPeer(
  client: WatchClient,
  profile: string,
  sessionId: string,
): Promise<SessionWatcher> {
  return SessionWatcher.open(client, [{ profile, sessionId }]);
}

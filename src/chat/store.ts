/**
 * The gateway event fan-out, out of the hook.
 *
 * Every frame the socket delivers used to be sorted by one 150-line handler
 * inside `useChat`, where the order of the branches *was* the behaviour: some
 * events returned early, some fell through to the transcript, one only mattered
 * when the room surface was open. That ordering is the fragile part of the
 * screen, and it could not be tested without mounting React.
 *
 * This module keeps the ordering and nothing else. It decides what a frame is
 * and whether it is worth waking the screen for; the hook still owns every
 * `setState` behind a port. The context is read at dispatch time through a
 * getter, because the open surface and the open session change under the
 * subscription without it ever being re-created.
 */

import { cancelRequestId } from "./clarify";
import { eventMatches } from "./switch";
import type { GatewayEvent } from "../protocol/frames";

export interface StoreContext {
  surface: "bot" | "room";
  /** The bot session on screen; null while a room is open. */
  sessionId: string | null;
  /** The room on screen; null while a bot is open. Entering a room clears the
   * session, so the two never hold a value at the same time. */
  roomId: string | null;
}

export interface StorePorts {
  /** Every frame that carries a session id, before any routing. */
  notePolicy(event: GatewayEvent): void;
  /**
   * Every frame that carries a session id, including ones the transcript will
   * ignore because that conversation is not open. This is how the sidebar
   * learns that another bot is in a turn.
   */
  noteWork(event: GatewayEvent): void;
  cronChanged(): void;
  /** `sessions.changed`: a profile's stored chats were written. */
  sessionsChanged(event: GatewayEvent): void;
  task(event: GatewayEvent): void;
  /** `relevant` is true when the room on screen is one of the changed rooms. */
  roomsChanged(ids: string[] | null, relevant: boolean): void;
  turnComplete(sessionId: string, text: string): void;
  requestCancelled(requestId: string | number): void;
  replayGap(sessionId: string): void;
  /** The tail of the routing: transcript, live line, streaming state. */
  gatewayEvent(event: GatewayEvent): void;
  context(): StoreContext;
}

export interface StoreClient {
  onEvent(handler: (event: GatewayEvent) => void): () => void;
}

/** Frames that mean "this bot is working on something", for the tasks board. */
export function isTaskEvent(event: GatewayEvent): boolean {
  return (
    event.type.startsWith("subagent.") ||
    event.type.startsWith("background.") ||
    event.type === "async_delegation" ||
    event.type.startsWith("delegation") ||
    event.type === "todo.updated" ||
    event.type === "prompt.background" ||
    (event.type === "status.update" && event.payload?.kind === "process")
  );
}

/** The reply text of a completed turn, when the frame carries one. */
export function turnReply(event: GatewayEvent): { sessionId: string; text: string } | null {
  if (event.type !== "message.complete" || !event.session_id) return null;
  const text = event.payload?.text;
  if (typeof text !== "string") return null;
  return { sessionId: event.session_id, text };
}

/**
 * Route one frame to the ports it concerns. Exported so the routing can be
 * asserted directly, without a socket or a component.
 */
export function routeEvent(event: GatewayEvent, ports: StorePorts): void {
  if (event.session_id) {
    ports.notePolicy(event);
    ports.noteWork(event);
  }

  if (event.type === "cron.changed") {
    ports.cronChanged();
    return;
  }

  if (event.type === "sessions.changed") {
    ports.sessionsChanged(event);
    return;
  }

  if (isTaskEvent(event)) ports.task(event);

  if (event.type === "groups.changed") {
    const raw = event.payload?.room_ids;
    const ids = Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === "string")
      : null;
    const current = ports.context().roomId;
    // A room change with no list, or one that names the open room, is worth
    // reloading the log for. Any other room only refreshes the roster.
    const relevant = ids === null || (current !== null && ids.includes(current));
    ports.roomsChanged(ids, relevant);
    return;
  }

  const reply = turnReply(event);
  if (reply) ports.turnComplete(reply.sessionId, reply.text);

  if (event.type === "request.cancel") {
    const id = cancelRequestId(event.payload);
    if (id !== null) ports.requestCancelled(id);
  }

  const { surface, sessionId } = ports.context();
  // The room surface renders its own log; a bot frame must not touch it.
  if (surface !== "bot") return;

  if (event.type === "session.replay_gap" && event.session_id && event.session_id === sessionId) {
    ports.replayGap(event.session_id);
    return;
  }

  if (event.session_id && !eventMatches(sessionId, event.session_id)) return;

  ports.gatewayEvent(event);
}

/**
 * Subscribe `ports` to a client. Returns the unsubscribe, so the caller can
 * drop the fan-out without tearing down the socket.
 */
function profileNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((name): name is string => typeof name === "string" && name.length > 0);
}

/**
 * Whether `sessions.changed` is about this profile.
 * A notice with no profile list is the legacy full refresh and applies to every profile.
 */
export function sessionListAffects(event: GatewayEvent, profile: string): boolean {
  if (event.type !== "sessions.changed" || !profile) return false;
  const payload = event.payload;
  const names = new Set(profileNames(payload?.profiles));
  if (Array.isArray(payload?.changes)) {
    for (const change of payload.changes) {
      if (!change || typeof change !== "object" || Array.isArray(change)) continue;
      const name = (change as { profile?: unknown }).profile;
      if (typeof name === "string" && name) names.add(name);
    }
  }
  return names.size === 0 || names.has(profile);
}

export function openEventStore(client: StoreClient, ports: StorePorts): () => void {
  return client.onEvent((event) => routeEvent(event, ports));
}

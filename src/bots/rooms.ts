/** Hosted-room helpers. A room is a Hermes `groups.*` conversation, not a chat session. */

export interface RoomMember {
  member_id: string;
  profile: string;
  handle: string;
  display_name: string;
}

export interface RoomSummary {
  room_id: string;
  name: string;
  members: RoomMember[];
  disbanded_at?: number | null;
}

export interface RoomLogEvent {
  room_id?: string;
  seq: number;
  event_id: string;
  kind: string;
  actor?: { kind?: string; id?: string; profile?: string | null; display_name?: string | null };
  payload?: Record<string, unknown>;
  created_at?: number;
  /** Local bubble waiting for the gateway's rewritten event id. */
  pending?: boolean;
}

const REQUIRED_METHODS = [
  "groups.list",
  "groups.create",
  "groups.send",
  "groups.log",
  "groups.rename",
  "groups.disband",
];

/**
 * Which room actions this gateway actually serves.
 *
 * The room menu used to offer every action the client knows, so a gateway that
 * never implemented `groups.retry` still showed "Try again" and the tap died in
 * a notice. A missed method is not an error the user can act on: it should not be
 * on screen. `enabled` keeps the old meaning — the methods without which a room
 * cannot exist at all.
 */
export interface RoomSupport {
  enabled: boolean;
  stop: boolean;
  retry: boolean;
  continue: boolean;
  discard: boolean;
  context: boolean;
  download: boolean;
}

export function roomSupport(methods: unknown): RoomSupport {
  const list: string[] = Array.isArray(methods)
    ? methods.filter((method): method is string => typeof method === "string")
    : [];
  const has = (method: string) => list.includes(method);
  return {
    enabled: REQUIRED_METHODS.every(has),
    // Approvals are answered through the server-request flow, not a menu item,
    // so `groups.approve` is deliberately not surfaced here.
    stop: has("groups.stop"),
    retry: has("groups.retry"),
    continue: has("groups.continue"),
    discard: has("groups.discard"),
    context: has("groups.context"),
    download: has("groups.attachment.download"),
  };
}

export function roomsEnabled(methods: unknown): boolean {
  return roomSupport(methods).enabled;
}

export function roomMember(profile: { name: string; display_name?: string }): RoomMember {
  const label = profile.display_name?.trim() || profile.name;
  return {
    member_id: profile.name,
    profile: profile.name,
    handle: profile.name,
    display_name: label,
  };
}

export function roomSendParams(
  roomId: string,
  text: string,
  eventId: string,
  attachments?: { attachment_id: string; kind: string; name: string; size: number; mime: string }[],
): Record<string, unknown> {
  const payload: Record<string, unknown> = { text: text.trim(), thread_id: eventId };
  if (attachments && attachments.length > 0) payload.attachments = attachments;
  return {
    room_id: roomId,
    event_id: eventId,
    payload,
  };
}

export function roomDraftProblem(name: string, memberCount: number): "name" | "count" | null {
  if (!name.trim()) return "name";
  if (memberCount < 2 || memberCount > 6) return "count";
  return null;
}

export function roomEventText(event: RoomLogEvent): string {
  const payload = event.payload ?? {};
  return typeof payload.text === "string" ? payload.text : "";
}

function threadId(event: RoomLogEvent): string {
  const value = event.payload?.thread_id;
  return typeof value === "string" ? value : "";
}

function stampMs(event: RoomLogEvent): number | null {
  const value = event.created_at;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value > 1e12 ? value : value * 1000;
}

const USER_ECHO_MS = 8_000;

function isUser(event: RoomLogEvent): boolean {
  return event.kind === "message.user" && (event.actor?.kind ?? "user") === "user";
}

/** True when the incoming row is the gateway copy of a bubble we already show. */
export function roomEventsMatch(
  left: RoomLogEvent,
  right: RoomLogEvent,
  now = Date.now(),
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.event_id && right.event_id && left.event_id === right.event_id) return true;
  const leftThread = threadId(left);
  const rightThread = threadId(right);
  if (isUser(left) && isUser(right)) {
    if (
      leftThread &&
      (leftThread === right.event_id || leftThread === rightThread || left.event_id === rightThread)
    )
      return true;
    if (rightThread && (rightThread === left.event_id || rightThread === leftThread)) return true;
  }
  if (!isUser(left) || !isUser(right) || !(left.pending || right.pending)) return false;
  const text = roomEventText(left);
  if (!text || text !== roomEventText(right)) return false;
  const leftAt = stampMs(left) ?? now;
  const rightAt = stampMs(right) ?? now;
  return Math.abs(leftAt - rightAt) <= USER_ECHO_MS;
}

/**
 * Fold a groups.log page into the bubbles on screen.
 * The gateway rewrites the client event id to user:{sha256}, so the echo is
 * matched by thread_id (the id we sent) and replaces the pending bubble.
 */
export function mergeRoomEvents(
  current: RoomLogEvent[],
  incoming: RoomLogEvent[],
  now = Date.now(),
): RoomLogEvent[] {
  const next = current.map((event) => ({ ...event }));
  for (const event of incoming) {
    const index = next.findIndex((row) => roomEventsMatch(row, event, now));
    if (index >= 0) next[index] = event;
    else next.push(event);
  }
  return next;
}

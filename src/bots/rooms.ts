/** Hosted-room helpers. A room is a Hermes `groups.*` conversation, not a chat session. */

export interface RoomMember {
  member_id: string;
  profile: string;
  handle: string;
  display_name: string;
  /** `{kind: "local", profile}` or a pinned `{kind: "peer", …}` bot of another gateway. */
  target?: Record<string, unknown> | null;
}

export interface RoomSummary {
  room_id: string;
  name: string;
  members: RoomMember[];
  disbanded_at?: number | null;
  /** Moves on every rename, roster or authority edit; `groups.members.update` fences on it. */
  revision?: number;
  authority_gateway_id?: string;
  authority_epoch?: number;
}

/** Who answers an unaddressed message: every bot, the lead's pick, or the gateway's router. */
export type RoomRouting = "everyone" | "lead" | "auto";

export interface RoomContext {
  purpose: string;
  notes: string;
  routing: RoomRouting;
  lead_member_id: string;
  /** The gateway reported a routing at all. An older one only keeps purpose and notes. */
  routable: boolean;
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
  /** Add and remove bots of a room that already exists. */
  members: boolean;
  /** Seat a bot of another gateway on this host (it mints the grant, this one binds it). */
  peer: boolean;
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
    members: has("groups.members.update"),
    // The invite itself runs on the other gateway; that one is asked when the user picks it.
    peer: has("groups.members.update") && has("groups.peer.register"),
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

interface RoomLogPage {
  events?: RoomLogEvent[];
  cursor?: number;
  latest_seq?: number;
  has_more?: boolean;
}

/**
 * Every event after `since`. The gateway answers oldest first, one page at a
 * time, so a single page of a long room would leave out its newest messages.
 */
export async function readRoomLog(
  request: (params: Record<string, unknown>) => Promise<RoomLogPage>,
  roomId: string,
  since: number,
  stopped: () => boolean = () => false,
): Promise<{ events: RoomLogEvent[]; cursor: number }> {
  const events: RoomLogEvent[] = [];
  let cursor = since;
  for (;;) {
    const page = await request({ room_id: roomId, since_seq: cursor, limit: 200 });
    const rows = page.events ?? [];
    events.push(...rows);
    const next = rows.at(-1)?.seq ?? cursor;
    const latest = Math.max(next, page.latest_seq ?? next);
    if (!(page.has_more ?? latest > next)) return { events, cursor: latest };
    // A page that does not move forward would ask for itself again for good.
    if (next <= cursor || stopped()) return { events, cursor: next };
    cursor = next;
  }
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

const ROUTINGS: readonly RoomRouting[] = ["everyone", "lead", "auto"];

/** `groups.state`'s `context`, read defensively. */
export function roomContext(value: unknown): RoomContext {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const text = (key: string) => (typeof row[key] === "string" ? (row[key] as string) : "");
  const routing = ROUTINGS.find((mode) => mode === row.routing) ?? "everyone";
  return {
    purpose: text("purpose"),
    notes: text("notes"),
    routing,
    lead_member_id: routing === "lead" ? text("lead_member_id") : "",
    routable: typeof row.routing === "string",
  };
}

/**
 * `groups.context` params. The gateway needs an `event_id` (a retry of the same
 * save is idempotent). Routing goes only to a gateway that reported one: an older
 * gateway takes purpose and notes alone.
 */
export function roomContextParams(context: RoomContext, eventId: string): Record<string, unknown> {
  const params: Record<string, unknown> = {
    event_id: eventId,
    purpose: context.purpose,
    notes: context.notes,
  };
  if (context.routable) {
    params.routing = context.routing;
    params.lead_member_id = context.routing === "lead" ? context.lead_member_id : "";
  }
  return params;
}

export function contextProblem(context: RoomContext): "lead" | null {
  return context.routing === "lead" && !context.lead_member_id ? "lead" : null;
}

export function isPeerMember(member: RoomMember): boolean {
  return (member.target as { kind?: unknown } | null | undefined)?.kind === "peer";
}

/** The roster row as `groups.members.update` takes it: the five fields `validate_roster` knows. */
export function rosterRow(member: RoomMember): Record<string, unknown> {
  const row: Record<string, unknown> = {
    member_id: member.member_id,
    profile: member.profile,
    handle: member.handle,
  };
  if (member.display_name) row.display_name = member.display_name;
  if (member.target && typeof member.target === "object") row.target = { ...member.target };
  return row;
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** A room identifier from free text: what `validate_roster` accepts, or a fallback. */
function identifierFrom(value: string, fallback: string): string {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 48);
  return IDENTIFIER.test(cleaned) ? cleaned : fallback;
}

/** `base`, or `base-2`, `base-3`… when the room already uses it (case-insensitive, like the gateway). */
function unique(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((item) => item.toLowerCase()));
  used.add("all");
  used.add("everyone");
  if (!used.has(base.toLowerCase())) return base;
  for (let index = 2; ; index += 1) {
    const next = `${base}-${index}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/**
 * The roster after an edit: the members kept, in their order and with their ids
 * (a member's id names its turns in the log), then the local bots added. A new
 * seat never takes an id or handle another member already has.
 */
export function editedRoster(
  current: RoomMember[],
  keep: ReadonlySet<string>,
  add: { name: string; display_name?: string }[],
): RoomMember[] {
  const next = current.filter((member) => keep.has(member.member_id));
  for (const profile of add) {
    if (next.some((member) => !isPeerMember(member) && member.profile === profile.name)) continue;
    const seat = roomMember(profile);
    seat.member_id = unique(
      seat.member_id,
      next.map((member) => member.member_id),
    );
    seat.handle = unique(
      seat.handle,
      next.map((member) => member.handle),
    );
    next.push(seat);
  }
  return next;
}

export function rosterProblem(next: RoomMember[]): "count" | null {
  return next.length < 2 || next.length > 6 ? "count" : null;
}

/** What the other gateway's `groups.capabilities` says about lending one of its bots. */
export interface RoomLink {
  enabled: boolean;
  reason: string;
  catalog: Record<string, unknown> | null;
}

export function roomLink(value: unknown): RoomLink {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const catalog =
    row.catalog && typeof row.catalog === "object"
      ? (row.catalog as Record<string, unknown>)
      : null;
  const enabled =
    row.enabled === true &&
    catalog !== null &&
    typeof catalog.installation_id === "string" &&
    typeof catalog.catalog_digest === "string";
  return {
    enabled,
    reason: enabled ? "" : typeof row.reason === "string" ? row.reason : "",
    catalog: enabled ? catalog : null,
  };
}

/**
 * The pinned seat of another gateway's bot. The home binds the grant to exactly
 * this target, so it repeats that gateway's installation id and catalog digest.
 */
export function peerMember(
  current: RoomMember[],
  input: { gateway: string; profile: string; label: string; catalog: Record<string, unknown> },
): RoomMember {
  const base = identifierFrom(input.label || input.profile, identifierFrom(input.profile, "bot"));
  const gateway = identifierFrom(input.gateway, "gateway");
  return {
    member_id: unique(
      `${gateway}.${identifierFrom(input.profile, "bot")}`,
      current.map((m) => m.member_id),
    ),
    profile: input.profile,
    handle: unique(
      base,
      current.map((member) => member.handle),
    ),
    display_name: input.label || input.profile,
    target: {
      kind: "peer",
      peer_id: gateway,
      installation_id: String(input.catalog.installation_id),
      profile: input.profile,
      capability_digest: String(input.catalog.catalog_digest),
    },
  };
}

/** `groups.peer.invite` on the bot's gateway: a grant scoped to this room and seat. */
export function peerInviteParams(room: RoomSummary, member: RoomMember): Record<string, unknown> {
  return {
    profile: member.profile,
    room_id: room.room_id,
    member_id: member.member_id,
    home_install_id: room.authority_gateway_id ?? "",
    authority_gateway_id: room.authority_gateway_id ?? "",
    authority_epoch: room.authority_epoch ?? 0,
  };
}

/** `groups.peer.register` on the room's gateway, from the invitation's answer. */
export function peerRegisterParams(
  roomId: string,
  member: RoomMember,
  invitation: unknown,
): Record<string, unknown> {
  const row =
    invitation && typeof invitation === "object" ? (invitation as Record<string, unknown>) : {};
  const endpoint =
    row.endpoint && typeof row.endpoint === "object"
      ? (row.endpoint as Record<string, unknown>)
      : {};
  if (typeof row.grant !== "string" || !row.grant || typeof endpoint.url !== "string") {
    throw new Error("The other gateway did not return an invitation.");
  }
  return {
    room_id: roomId,
    member_id: member.member_id,
    target_url: endpoint.url,
    target_profile: typeof row.target_profile === "string" ? row.target_profile : member.profile,
    grant: row.grant,
    catalog: row.catalog,
  };
}

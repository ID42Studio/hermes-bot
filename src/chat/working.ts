import { mergeSignals, type AvatarSignal, type AvatarVisual } from "../bots/avatar-state";
import type { GatewayEvent } from "../protocol/frames";
import { isWorkPhase } from "./status";
import {
  idleTurn,
  onGatewayEvent,
  onSnapshot,
  onUserSend,
  onUserStop,
  type TurnView,
} from "./turn";

/**
 * Which bots are working, including chats that are not on screen.
 *
 * The gateway reports a turn per conversation (`message.start` / `delta` /
 * `interim`, `message.complete`, `turn.end`, `error`, `session.info.running`)
 * and background work per conversation (subagent, delegation, and process
 * events, plus the roster snapshot the app already loads). Those frames arrive
 * on the socket for every session. The transcript ignores the ones that are
 * not open; this book keeps them and folds them onto bots.
 *
 * A session is tied to a bot by the sidebar preview, the open chat, or a
 * `profile` field on the event. A bot is working when any of its conversations
 * has a live turn or background work. There is no extra poll: the roster
 * snapshot is the one the tasks board already requests.
 *
 * A sidebar listing is not that turn. `session.list` by title sets `running`
 * when the id is merely mounted, and an empty Bot Chat stays mounted after it
 * is created. The spinner and the avatar both read `workingBotNames`, so a
 * listing row only enters this book when `adoptListedSession` sees a live
 * status (`working`, `streaming`, or `waiting`).
 *
 * Rooms have no avatar of their own. While a room is open, member lines in
 * that room log are folded onto those bots with `botsForActors`, so a member's
 * sidebar avatar uses the same motion as the status line.
 *
 * User stop holds the conversation the same way the open chat does: late
 * events do not light it again until a newer generation, or the user sends.
 */

export interface WorkSession {
  bot: string | null;
  view: TurnView;
  subagents: number;
  processes: number;
  /** Ids of delegations that are still running. Empty as soon as the last one ends. */
  delegations: string[];
  /** The last turn on this conversation failed. Cleared when the next turn starts. */
  failed: boolean;
  /** The gateway listed this conversation as waiting on the user. */
  awaiting: boolean;
}

export interface WorkingState {
  sessions: Record<string, WorkSession>;
}

export function emptyWorking(): WorkingState {
  return { sessions: {} };
}

function emptySession(): WorkSession {
  return {
    bot: null,
    view: idleTurn(),
    subagents: 0,
    processes: 0,
    delegations: [],
    failed: false,
    awaiting: false,
  };
}

function sameView(left: TurnView, right: TurnView): boolean {
  return (
    left.streaming === right.streaming &&
    left.generation === right.generation &&
    left.held === right.held
  );
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function sameSession(left: WorkSession, right: WorkSession): boolean {
  return (
    left.bot === right.bot &&
    left.subagents === right.subagents &&
    left.processes === right.processes &&
    left.failed === right.failed &&
    left.awaiting === right.awaiting &&
    sameIds(left.delegations, right.delegations) &&
    sameView(left.view, right.view)
  );
}

function countOf(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function botFromEvent(event: GatewayEvent): string | null {
  const payload = event.payload ?? {};
  for (const key of ["profile", "profile_name"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

const SUBAGENT_ON = new Set(["subagent.spawn_requested", "subagent.start", "subagent.started"]);
const PROCESS_DONE = /exit|finished|conclu|parado|killed|stopped/i;
const DELEGATION_DONE = new Set([
  "complete",
  "completed",
  "done",
  "error",
  "failed",
  "cancelled",
  "canceled",
]);

function delegationActive(type: string, payload: Record<string, unknown>): boolean | null {
  if (type !== "async_delegation" && type !== "delegation" && !type.startsWith("delegation.")) {
    return null;
  }
  if (payload.done === true || payload.completed === true) return false;
  if (typeof payload.summary === "string" && payload.summary.trim()) return false;
  const status = String(payload.status ?? payload.state ?? "").toLowerCase();
  if (DELEGATION_DONE.has(status)) return false;
  return true;
}

function delegationKey(payload: Record<string, unknown>): string {
  for (const key of ["delegation_id", "delegationId", "id"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** Add or remove one delegation id. A finish with no id drops the anonymous ones. */
function withDelegations(session: WorkSession, event: GatewayEvent): WorkSession | null {
  const payload = event.payload ?? {};
  const active = delegationActive(event.type, payload);
  if (active === null) return null;
  const id = delegationKey(payload);
  if (active) {
    const key = id || `delegation:${session.delegations.length + 1}`;
    if (session.delegations.includes(key)) return session;
    return { ...session, delegations: [...session.delegations, key] };
  }
  if (!id) {
    const named = session.delegations.filter((item) => !item.startsWith("delegation:"));
    const delegations =
      named.length === session.delegations.length ? session.delegations.slice(0, -1) : named;
    return sameIds(delegations, session.delegations) ? session : { ...session, delegations };
  }
  const delegations = session.delegations.filter((item) => item !== id);
  return delegations.length === session.delegations.length ? session : { ...session, delegations };
}

function withBackground(session: WorkSession, event: GatewayEvent): WorkSession {
  const payload = event.payload ?? {};
  const delegated = withDelegations(session, event);
  if (delegated) return delegated;
  if (event.type === "subagent.complete") {
    const subagents = Math.max(0, session.subagents - 1);
    return subagents === session.subagents ? session : { ...session, subagents };
  }
  if (SUBAGENT_ON.has(event.type)) {
    return { ...session, subagents: session.subagents + 1 };
  }
  if (event.type === "subagent.progress") {
    return session.subagents > 0 ? session : { ...session, subagents: 1 };
  }
  if (event.type === "prompt.background") {
    return { ...session, processes: session.processes + 1 };
  }
  if (event.type === "background.complete") {
    return session.processes === 0 ? session : { ...session, processes: 0 };
  }
  if (event.type === "status.update" && payload.kind === "process") {
    const text = typeof payload.text === "string" ? payload.text : "";
    const processes = PROCESS_DONE.test(text) ? 0 : Math.max(1, session.processes);
    return processes === session.processes ? session : { ...session, processes };
  }
  return session;
}

function writeSession(state: WorkingState, sessionId: string, next: WorkSession): WorkingState {
  const current = state.sessions[sessionId];
  if (current && sameSession(current, next)) return state;
  return { sessions: { ...state.sessions, [sessionId]: next } };
}

/**
 * Fold one gateway frame into the book. Frames with no session, and frames
 * that do not start work on an unknown session, leave the book as it is.
 */
export function applyWorkingEvent(
  state: WorkingState,
  event: GatewayEvent,
  owners: Record<string, string> = {},
): WorkingState {
  const sessionId = event.session_id;
  if (!sessionId) return state;
  const current = state.sessions[sessionId] ?? emptySession();
  const view = onGatewayEvent(current.view, event).view;
  const background = withBackground(current, event);
  let next: WorkSession = {
    ...background,
    bot: botFromEvent(event) ?? owners[sessionId] ?? background.bot,
    view,
  };
  if (event.type === "error") {
    next = {
      ...next,
      failed: true,
      awaiting: false,
      delegations: [],
      subagents: 0,
      processes: 0,
    };
  } else if (event.type === "message.start") {
    next = { ...next, failed: false, awaiting: false };
  }
  if (
    !state.sessions[sessionId] &&
    !next.view.streaming &&
    next.subagents === 0 &&
    next.processes === 0 &&
    next.delegations.length === 0 &&
    !next.failed &&
    !next.awaiting
  ) {
    return state;
  }
  return writeSession(state, sessionId, next);
}

/** Attach bots to sessions we already know about. Does not invent idle rows. */
export function bindOwners(state: WorkingState, owners: Record<string, string>): WorkingState {
  let changed = false;
  const sessions = { ...state.sessions };
  for (const [sessionId, row] of Object.entries(sessions)) {
    const bot = owners[sessionId];
    if (!bot || row.bot === bot) continue;
    sessions[sessionId] = { ...row, bot };
    changed = true;
  }
  return changed ? { sessions } : state;
}

/**
 * The roster snapshot is authoritative for background counts. A live turn on
 * the same session is left alone. Sessions the roster does not mention drop
 * their background counts.
 */
export function applyRoster(
  state: WorkingState,
  counts: Record<string, { subagents: number; background: number }>,
  owners: Record<string, string>,
): WorkingState {
  const sessions = { ...state.sessions };
  const seen = new Set<string>();
  let changed = false;
  for (const [sessionId, count] of Object.entries(counts)) {
    seen.add(sessionId);
    const current = sessions[sessionId] ?? emptySession();
    const subagents = countOf(count.subagents);
    const processes = countOf(count.background);
    const bot = owners[sessionId] ?? current.bot;
    if (!sessions[sessionId] && subagents === 0 && processes === 0) continue;
    const idleBackground = subagents === 0 && processes === 0;
    const next: WorkSession = {
      ...current,
      bot,
      subagents,
      processes,
      delegations: idleBackground ? [] : current.delegations,
    };
    if (sessions[sessionId] && sameSession(sessions[sessionId], next)) continue;
    sessions[sessionId] = next;
    changed = true;
  }
  for (const [sessionId, row] of Object.entries(sessions)) {
    if (
      seen.has(sessionId) ||
      (row.subagents === 0 && row.processes === 0 && row.delegations.length === 0)
    )
      continue;
    sessions[sessionId] = { ...row, subagents: 0, processes: 0, delegations: [] };
    changed = true;
  }
  return changed ? { sessions } : state;
}

const LIVE_LIST_STATUS = new Set(["working", "streaming", "waiting"]);
const IDLE_LIST_STATUS = new Set(["starting", "idle", "stopped", "complete", "completed"]);

/**
 * A row from the sidebar's profile or `session.list` lookup.
 *
 * `running` on a title lookup means the session is mounted, not that a turn
 * is executing. `messageCount` and `hasDialogue` describe an empty chat.
 * `status` is the live turn status when the gateway sends one.
 */
export interface ListedSession {
  running?: boolean | null;
  status?: string | null;
  messageCount?: number | null;
  hasDialogue?: boolean;
}

/**
 * Whether a sidebar listing row is an in-flight run.
 *
 * `working`, `streaming`, and `waiting` are a turn, even before the first
 * stored message. `starting` is only the agent build. A boolean `running`
 * without one of those statuses is the mounted-session bit: an empty
 * conversation, or a chat that simply has no last message, stays idle.
 * `null` means the row did not say, so the book is left alone.
 */
export function listedSessionRunning(row: ListedSession): boolean | null {
  const status = (row.status ?? "").trim().toLowerCase();
  if (LIVE_LIST_STATUS.has(status)) return true;
  if (IDLE_LIST_STATUS.has(status)) return false;
  if (typeof row.running !== "boolean") return null;
  // `running: true` means the session is mounted. An empty chat
  // (`messageCount === 0`, `hasDialogue === false`) and an idle chat that
  // already has history are both not a turn until a live status arrives.
  if (row.running !== true || row.messageCount === 0 || row.hasDialogue === false) return false;
  return false;
}

/**
 * Fold a sidebar listing into the book. Only a proven in-flight run is
 * recorded. Anything else, including a mounted session with no messages,
 * leaves the book unchanged so a later real frame is not cleared.
 */
export function adoptListedSession(
  state: WorkingState,
  sessionId: string,
  bot: string,
  row: ListedSession,
): WorkingState {
  if (!sessionId.trim()) return state;
  const status = (row.status ?? "").trim().toLowerCase();
  if (status === "waiting") {
    const current = state.sessions[sessionId] ?? emptySession();
    return writeSession(state, sessionId, {
      ...current,
      bot,
      awaiting: true,
      failed: false,
      view: { ...current.view, streaming: false },
    });
  }
  if (listedSessionRunning(row) !== true) return state;
  return noteSessionRunning(state, sessionId, bot, true);
}

/** A resume/snapshot. A stop hold stays held, matching the open chat. */
export function noteSessionRunning(
  state: WorkingState,
  sessionId: string,
  bot: string | null,
  running: boolean,
  generation: number | null = null,
): WorkingState {
  if (!sessionId) return state;
  const current = state.sessions[sessionId] ?? emptySession();
  const next: WorkSession = {
    ...current,
    bot: bot ?? current.bot,
    failed: running ? false : current.failed,
    awaiting: running ? false : current.awaiting,
    view: onSnapshot(current.view, sessionId, running, generation),
  };
  if (!state.sessions[sessionId] && !next.view.streaming) return state;
  return writeSession(state, sessionId, next);
}

/** The quiet-turn check decided the run is over. Clears a stop hold too. */
export function forceSessionIdle(
  state: WorkingState,
  sessionId: string,
  generation: number | null = null,
): WorkingState {
  if (!sessionId) return state;
  const current = state.sessions[sessionId];
  if (!current) return state;
  const next: WorkSession = {
    ...current,
    view: onSnapshot({ ...current.view, held: null }, sessionId, false, generation),
  };
  return writeSession(state, sessionId, next);
}

/** The user sent. The sidebar can turn before the first gateway frame. */
export function beginTurn(state: WorkingState, sessionId: string, bot: string): WorkingState {
  if (!sessionId) return state;
  const current = state.sessions[sessionId] ?? emptySession();
  return writeSession(state, sessionId, {
    ...current,
    bot: bot || current.bot,
    view: onUserSend(current.view),
    failed: false,
    awaiting: false,
  });
}

/**
 * The user stopped. The turn hold matches the open chat, and background dots
 * for that conversation drop until the next roster snapshot, as they do today.
 */
export function stopTurn(state: WorkingState, sessionId: string): WorkingState {
  if (!sessionId) return state;
  const current = state.sessions[sessionId] ?? emptySession();
  return writeSession(state, sessionId, {
    ...current,
    view: onUserStop(current.view, sessionId),
    subagents: 0,
    processes: 0,
    delegations: [],
    failed: false,
    awaiting: false,
  });
}

/**
 * A prompt failed before the gateway could finish it. Drop the turn, the
 * delegation list, and any counted background so the row does not keep a timer.
 */
export function failSession(
  state: WorkingState,
  sessionId: string,
  bot: string | null = null,
): WorkingState {
  if (!sessionId) return state;
  const current = state.sessions[sessionId] ?? emptySession();
  return writeSession(state, sessionId, {
    ...current,
    bot: bot || current.bot,
    view: { ...current.view, streaming: false, held: null },
    subagents: 0,
    processes: 0,
    delegations: [],
    failed: true,
    awaiting: false,
  });
}

/** Delegation ids plus one stand-in per counted subagent or process. */
export function backgroundIds(session: WorkSession): string[] {
  const ids = [...session.delegations];
  for (let index = 0; index < session.subagents; index += 1) ids.push(`subagent:${index + 1}`);
  for (let index = 0; index < session.processes; index += 1) ids.push(`process:${index + 1}`);
  return ids;
}

/**
 * One visual per bot. Waiting from the attention list and room work are folded
 * in here so the sidebar and the chat read the same value.
 */
export function botAvatarVisuals(
  state: WorkingState,
  extras?: { waiting?: readonly string[]; working?: readonly string[] },
): Record<string, AvatarVisual> {
  const buckets = new Map<string, AvatarSignal[]>();
  const add = (bot: string, signal: AvatarSignal) => {
    const name = bot.trim();
    if (!name) return;
    const list = buckets.get(name) ?? [];
    list.push(signal);
    buckets.set(name, list);
  };
  for (const row of Object.values(state.sessions)) {
    if (!row.bot) continue;
    add(row.bot, {
      failed: row.failed,
      waiting: row.awaiting,
      streaming: row.view.streaming,
      delegations: backgroundIds(row),
    });
  }
  for (const name of extras?.waiting ?? []) add(name, { waiting: true });
  for (const name of extras?.working ?? []) add(name, { streaming: true });
  const visuals: Record<string, AvatarVisual> = {};
  for (const [bot, signals] of buckets) visuals[bot] = mergeSignals(signals);
  return visuals;
}

/** Preview session ids plus the open chat. An empty id is ignored. */
export function sessionOwners(
  previews: Record<string, { sessionId?: string } | undefined>,
  open: { bot: string; sessionId: string } | null,
): Record<string, string> {
  const owners: Record<string, string> = {};
  for (const [bot, preview] of Object.entries(previews)) {
    const sessionId = preview?.sessionId?.trim();
    if (sessionId) owners[sessionId] = bot;
  }
  const openId = open?.sessionId.trim();
  if (open?.bot && openId) owners[openId] = open.bot;
  return owners;
}

/** Bots with at least one live turn or background conversation. */
export function workingBotNames(state: WorkingState): string[] {
  const names = new Set<string>();
  for (const row of Object.values(state.sessions)) {
    if (!row.bot) continue;
    if (
      row.view.streaming ||
      row.subagents > 0 ||
      row.processes > 0 ||
      row.delegations.length > 0
    ) {
      names.add(row.bot);
    }
  }
  return [...names].sort();
}

/**
 * Room lines name a member, not a session. Work phases map onto bots; waiting
 * and an empty actor do not.
 */
export function botsForActors(
  slots: { actor: string; phase: string }[],
  profiles: { name: string; label: string }[],
): string[] {
  const names = new Set<string>();
  for (const slot of slots) {
    if (!isWorkPhase(slot.phase)) continue;
    const actor = slot.actor.trim().toLowerCase();
    if (!actor) continue;
    const match = profiles.find(
      (profile) =>
        profile.name.trim().toLowerCase() === actor || profile.label.trim().toLowerCase() === actor,
    );
    if (match) names.add(match.name);
  }
  return [...names].sort();
}

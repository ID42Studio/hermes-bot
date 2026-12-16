import type { GatewayEvent } from "../protocol/frames";
import { isVaultRequest } from "./native";

/** Ephemeral "what is happening now". Never written into the transcript. */
export type StatusPhase =
  | "thinking"
  | "writing"
  | "running"
  | "searching"
  | "reading"
  | "browsing"
  | "working"
  | "waiting"
  | "answer"
  | "error"
  | "stopped";

export interface StatusSlot {
  actor: string;
  phase: StatusPhase;
  at: number;
  /** Short file name or host. Never a command, a full path, or tool output. */
  target?: string;
  /** The turn can be sent again. */
  retry?: boolean;
}

/** Clock for one actor's current turn. Elapsed time and the long phrase read this. */
export interface TurnMeter {
  startedAt: number;
  steps: number;
  tools: string[];
}

/** Background work that can outlive the assistant turn. Not a transcript row. */
export interface LiveWork {
  subagentIds: string[];
  processes: number;
}

export function emptyWork(): LiveWork {
  return { subagentIds: [], processes: 0 };
}

export interface LiveActivity {
  slots: StatusSlot[];
  /**
   * Actors whose turn already finished. Late tool/reasoning events for those
   * actors must not bring the line back. An empty actor is the 1:1 chat.
   */
  settled: string[];
  work: LiveWork;
  meters: Record<string, TurnMeter>;
}

/** Replay of a room log drops a line that has had no event for this long. */
export const STATUS_IDLE_MS = 20_000;
/** Show " · 25 s" once the turn has been going at least this long. */
export const ELAPSED_AFTER_MS = 20_000;
/** Switch a working line to the long phrase after this, or after a second step. */
export const LONG_AFTER_MS = 8_000;
/** "Stopped by you" leaves on its own. */
export const STOPPED_VISIBLE_MS = 3_000;
export const TARGET_MAX = 32;

const WORK_PHASES = new Set<StatusPhase>([
  "thinking",
  "writing",
  "running",
  "searching",
  "reading",
  "browsing",
  "working",
]);

/** Thinking, tools, and background lines. Waiting, errors, and stops are not. */
export function isWorkPhase(phase: string): boolean {
  return WORK_PHASES.has(phase as StatusPhase);
}

export function idleActivity(): LiveActivity {
  return { slots: [], settled: [""], work: emptyWork(), meters: {} };
}

export function thinkingActivity(now = Date.now(), work: LiveWork = emptyWork()): LiveActivity {
  return {
    settled: [],
    slots: [{ actor: "", phase: "thinking", at: now }],
    work,
    meters: { "": { startedAt: now, steps: 0, tools: [] } },
  };
}

export function stoppedActivity(now = Date.now(), work: LiveWork = emptyWork()): LiveActivity {
  return {
    settled: [""],
    slots: [{ actor: "", phase: "stopped", at: now }],
    work,
    meters: {},
  };
}

export function errorActivity(
  now = Date.now(),
  work: LiveWork = emptyWork(),
  retry = false,
): LiveActivity {
  const slot: StatusSlot = { actor: "", phase: "error", at: now };
  if (retry) slot.retry = true;
  return { settled: [""], slots: [slot], work, meters: {} };
}

const WROTE = new Set([
  "write_file",
  "write",
  "create_file",
  "edit_file",
  "search_replace",
  "str_replace",
  "patch",
]);
const RAN = new Set([
  "terminal",
  "execute_code",
  "shell",
  "bash",
  "run",
  "run_command",
  "terminal_execute",
]);
const READ = new Set(["read_file", "read"]);
const SEARCH = new Set(["web_search", "search", "web"]);
const BROWSE = new Set([
  "browser",
  "browser_navigate",
  "browser_open",
  "open_page",
  "web_open",
  "browse",
  "visit_page",
]);

export function phaseForTool(name: string): StatusPhase {
  if (WROTE.has(name)) return "writing";
  if (RAN.has(name)) return "running";
  if (READ.has(name)) return "reading";
  if (SEARCH.has(name)) return "searching";
  if (BROWSE.has(name)) return "browsing";
  return "working";
}

/**
 * A label safe to put next to the verb. Basenames and hosts only.
 * Commands, full paths, and tool output are dropped.
 */
export function shortTarget(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || /[;&|`$<>]/.test(trimmed)) return undefined;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const host = new URL(trimmed).hostname.replace(/^www\./, "");
      if (!host || host.length > TARGET_MAX) return undefined;
      return host;
    } catch {
      return undefined;
    }
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const base = normalized.split("/").filter(Boolean).pop() ?? "";
  if (!base || base === "." || base === ".." || base.includes(" ") || base.length > TARGET_MAX) {
    return undefined;
  }
  return base;
}

function targetFromPayload(
  payload: Record<string, unknown>,
  phase: StatusPhase,
): string | undefined {
  if (phase !== "reading" && phase !== "writing" && phase !== "browsing") return undefined;
  const args = payload.args ?? payload.arguments ?? payload.input;
  const record =
    args && typeof args === "object" && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  const candidates = [
    record.path,
    record.file,
    record.file_path,
    record.filename,
    record.url,
    record.target,
    payload.path,
    payload.file,
    payload.url,
  ];
  for (const candidate of candidates) {
    const target = shortTarget(candidate);
    if (target) return target;
  }
  return undefined;
}

function payloadOf(event: GatewayEvent): Record<string, unknown> {
  return event.payload ?? {};
}

function stoppedByUser(event: GatewayEvent): boolean {
  const status = payloadOf(event).status;
  if (status !== "interrupted" && status !== "stopped") return false;
  return event.type === "message.complete" || event.type === "turn.end";
}

function isTerminal(event: GatewayEvent): boolean {
  return event.type === "message.complete" || event.type === "turn.end";
}

function clearActor(slots: StatusSlot[], actor: string): StatusSlot[] {
  if (!actor) return [];
  return slots.filter((slot) => slot.actor !== actor);
}

function upsert(
  slots: StatusSlot[],
  actor: string,
  phase: StatusPhase,
  now: number,
  extra?: { target?: string; retry?: boolean },
): StatusSlot[] {
  const slot: StatusSlot = { actor, phase, at: now };
  if (extra?.target) slot.target = extra.target;
  if (extra?.retry) slot.retry = true;
  return [...slots.filter((item) => item.actor !== actor), slot];
}

function dropMeter(meters: Record<string, TurnMeter>, actor: string): Record<string, TurnMeter> {
  if (!(actor in meters)) return meters;
  const next = { ...meters };
  delete next[actor];
  return next;
}

/**
 * One line per actor. Tool results and closed reasoning blocks are gaps inside
 * a run, so they keep the line. A terminal event (complete, end, error, stop)
 * clears or replaces it. After the turn settles, trailing reasoning and tool
 * events are ignored until the next turn.
 */
function settle(state: LiveActivity, actor: string): LiveActivity {
  return {
    slots: clearActor(state.slots, actor),
    settled: state.settled.includes(actor) ? state.settled : [...state.settled, actor],
    work: state.work,
    meters: dropMeter(state.meters, actor),
  };
}

function reopen(settled: string[], actor: string): string[] {
  return settled.filter((name) => name !== actor);
}

function resetMeter(state: LiveActivity, actor: string, now: number): Record<string, TurnMeter> {
  return { ...state.meters, [actor]: { startedAt: now, steps: 0, tools: [] } };
}

function ensureMeter(state: LiveActivity, actor: string, now: number): Record<string, TurnMeter> {
  if (state.meters[actor]) return state.meters;
  return resetMeter(state, actor, now);
}

function noteTool(
  state: LiveActivity,
  actor: string,
  id: string,
  now: number,
): Record<string, TurnMeter> {
  const current = state.meters[actor] ?? { startedAt: now, steps: 0, tools: [] };
  if (current.tools.includes(id)) return { ...state.meters, [actor]: current };
  return {
    ...state.meters,
    [actor]: {
      startedAt: current.startedAt,
      steps: current.steps + 1,
      tools: [...current.tools, id],
    },
  };
}

function retryOf(payload: Record<string, unknown>): boolean {
  return payload.retry === true || payload.can_retry === true;
}

function applyTurn(
  state: LiveActivity,
  event: GatewayEvent,
  actor: string,
  now: number,
): LiveActivity {
  if (event.type === "message.start") {
    return {
      settled: reopen(state.settled, actor),
      slots: upsert(state.slots, actor, "thinking", now),
      work: state.work,
      meters: resetMeter(state, actor, now),
    };
  }
  if (event.type === "error") {
    return {
      settled: state.settled.includes(actor) ? state.settled : [...state.settled, actor],
      slots: upsert(state.slots, actor, "error", now, { retry: retryOf(payloadOf(event)) }),
      // A failed query must not leave a delegating row or its elapsed timer up.
      work: emptyWork(),
      meters: dropMeter(state.meters, actor),
    };
  }
  if (stoppedByUser(event)) {
    return {
      settled: state.settled.includes(actor) ? state.settled : [...state.settled, actor],
      slots: upsert(state.slots, actor, "stopped", now),
      work: state.work,
      meters: dropMeter(state.meters, actor),
    };
  }
  if (isTerminal(event)) return settle(state, actor);
  if (state.settled.includes(actor)) return state;
  // A finished tool or reasoning block is not the end of the turn. Dropping the
  // line here left a blank gap until the next step, which jumped the pinned chat.
  if (event.type === "tool.complete" || event.type === "reasoning.available") {
    const current = state.slots.find((slot) => slot.actor === actor);
    if (!current || !WORK_PHASES.has(current.phase)) return state;
    return {
      ...state,
      slots: upsert(state.slots, actor, current.phase, now, {
        target: current.target,
        retry: current.retry,
      }),
    };
  }
  if (event.type === "reasoning.delta" || event.type === "thinking.delta") {
    const text = payloadOf(event).text;
    if (typeof text === "string" && !text) return state;
    return {
      settled: reopen(state.settled, actor),
      slots: upsert(state.slots, actor, "thinking", now),
      work: state.work,
      meters: ensureMeter(state, actor, now),
    };
  }
  if (
    event.type === "tool.generating" ||
    event.type === "tool.start" ||
    event.type === "tool.progress"
  ) {
    const payload = payloadOf(event);
    const name = payload.name;
    const phase = phaseForTool(typeof name === "string" ? name : "");
    const target = targetFromPayload(payload, phase);
    const toolId =
      typeof payload.tool_id === "string" && payload.tool_id
        ? payload.tool_id
        : typeof name === "string"
          ? name
          : phase;
    const meters =
      event.type === "tool.start"
        ? noteTool(state, actor, toolId, now)
        : ensureMeter(state, actor, now);
    return {
      settled: reopen(state.settled, actor),
      slots: upsert(state.slots, actor, phase, now, { target }),
      work: state.work,
      meters,
    };
  }
  return state;
}

const PROCESS_DONE = /exit|finished|conclu|parado|killed|stopped/i;

/** Subagent and background-process hints stay up after the turn settles. */
export function applyWork(state: LiveActivity, event: GatewayEvent): LiveActivity {
  const payload = payloadOf(event);
  if (event.type.startsWith("subagent.")) {
    const raw = typeof payload.subagent_id === "string" ? payload.subagent_id : "";
    const ids = [...state.work.subagentIds];
    if (event.type === "subagent.complete") {
      const next = raw ? ids.filter((id) => id !== raw) : ids.slice(0, -1);
      return { ...state, work: { ...state.work, subagentIds: next } };
    }
    if (
      event.type === "subagent.spawn_requested" ||
      event.type === "subagent.start" ||
      event.type === "subagent.progress"
    ) {
      const id = raw || `anon-${ids.length + 1}`;
      if (!ids.includes(id)) ids.push(id);
      const taskCount = typeof payload.task_count === "number" ? payload.task_count : 0;
      while (ids.length < taskCount) ids.push(`task-${ids.length + 1}`);
      return { ...state, work: { ...state.work, subagentIds: ids } };
    }
    return state;
  }
  if (event.type === "prompt.background") {
    return { ...state, work: { ...state.work, processes: state.work.processes + 1 } };
  }
  if (event.type === "background.complete") {
    return { ...state, work: { ...state.work, processes: 0 } };
  }
  if (event.type === "status.update" && payload.kind === "process") {
    const text = typeof payload.text === "string" ? payload.text : "";
    const processes = PROCESS_DONE.test(text) ? 0 : Math.max(1, state.work.processes);
    return { ...state, work: { ...state.work, processes } };
  }
  return state;
}

export function applyLive(
  state: LiveActivity,
  event: GatewayEvent,
  actor = "",
  now = Date.now(),
): LiveActivity {
  const base = state.meters ? state : { ...state, meters: {} };
  return applyWork(applyTurn(base, event, actor, now), event);
}

/** Approval and sudo wait for a decision. Clarify, secret and vault prompts wait for an answer. */
export function phaseForRequest(method: string): "waiting" | "answer" | null {
  if (method === "approval" || method === "sudo") return "waiting";
  if (method === "clarify" || method === "secret" || isVaultRequest(method)) return "answer";
  return null;
}

export function applyRequest(
  state: LiveActivity,
  method: string,
  now = Date.now(),
  actor = "",
): LiveActivity {
  const phase = phaseForRequest(method);
  if (!phase) return state;
  return {
    ...state,
    settled: reopen(state.settled, actor),
    slots: upsert(state.slots, actor, phase, now),
  };
}

export function clearRequest(state: LiveActivity, actor = ""): LiveActivity {
  const slot = state.slots.find((item) => item.actor === actor);
  if (!slot || (slot.phase !== "waiting" && slot.phase !== "answer")) return state;
  return { ...state, slots: clearActor(state.slots, actor) };
}

export function expireLive(
  state: LiveActivity,
  now: number,
  idleMs = STATUS_IDLE_MS,
): LiveActivity {
  const stale = state.slots.filter((slot) => now - slot.at >= idleMs);
  if (stale.length === 0) return state;
  let next = state;
  for (const slot of stale) next = settle(next, slot.actor);
  return next;
}

/** A stop line leaves after a few seconds. Working lines stay until the turn ends. */
export function expireStopped(state: LiveActivity, now: number): LiveActivity {
  const stale = state.slots.filter(
    (slot) => slot.phase === "stopped" && now - slot.at >= STOPPED_VISIBLE_MS,
  );
  if (stale.length === 0) return state;
  let next = state;
  for (const slot of stale) next = settle(next, slot.actor);
  return next;
}

export function visibleStatus(
  slots: StatusSlot[],
  limit = 2,
): { lines: StatusSlot[]; extra: number } {
  const ordered = [...slots].sort((a, b) => b.at - a.at);
  return { lines: ordered.slice(0, limit), extra: Math.max(0, ordered.length - limit) };
}

const PHASE_RANK: StatusPhase[] = ["error", "stopped", "waiting", "answer"];

/** One phase for the whole indicator. Waiting, errors, and stops win over tool lines. */
export function indicatorPhase(
  slots: StatusSlot[],
  fallback: StatusPhase | null = null,
): StatusPhase | null {
  for (const phase of PHASE_RANK) {
    if (slots.some((slot) => slot.phase === phase)) return phase;
  }
  const newest = [...slots].sort((a, b) => b.at - a.at)[0];
  return newest?.phase ?? fallback;
}

export function turnElapsedMs(meter: TurnMeter | undefined, now: number): number {
  if (!meter) return 0;
  return Math.max(0, now - meter.startedAt);
}

/** " · 25 s" once the turn has lasted at least 20 seconds. Empty before that. */
export function elapsedSuffix(elapsedMs: number): string {
  if (elapsedMs < ELAPSED_AFTER_MS) return "";
  return ` · ${Math.floor(elapsedMs / 1000)} s`;
}

export interface LivePhrase {
  key: string;
  values: Record<string, string>;
  showElapsed: boolean;
}

/**
 * The short gerund under the avatar.
 * Several steps, or more than 8s, becomes the long phrase.
 * A file name replaces "a file" only when it is a short safe target.
 */
export function livePhrase(input: {
  phase: StatusPhase;
  actor?: string;
  target?: string;
  steps: number;
  elapsedMs: number;
}): LivePhrase {
  const actor = input.actor?.trim() ?? "";
  const values: Record<string, string> = {};
  if (actor) values.name = actor;
  const named = (leaf: string) => (actor ? `live.actor.${leaf}` : `live.${leaf}`);

  if (input.phase === "error") return { key: named("error"), values, showElapsed: false };
  if (input.phase === "stopped") return { key: named("stopped"), values, showElapsed: false };
  if (input.phase === "waiting") return { key: "live.waitingApproval", values, showElapsed: false };
  if (input.phase === "answer") return { key: "live.waitingAnswer", values, showElapsed: false };

  const several = input.steps >= 2 || input.elapsedMs >= LONG_AFTER_MS;
  if (several && WORK_PHASES.has(input.phase)) {
    return { key: named("long"), values, showElapsed: true };
  }

  if (
    input.target &&
    (input.phase === "reading" || input.phase === "writing" || input.phase === "browsing")
  ) {
    values.target = input.target;
    const leaf =
      input.phase === "reading"
        ? "readingTarget"
        : input.phase === "writing"
          ? "writingTarget"
          : "browsingTarget";
    return { key: named(leaf), values, showElapsed: true };
  }
  return { key: named(input.phase), values, showElapsed: true };
}

export interface RoomStatusEvent {
  kind: string;
  actor?: { display_name?: string | null; profile?: string | null };
  payload?: Record<string, unknown>;
  created_at?: number;
}

function eventTime(value: number | undefined, now: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return now;
  if (value > 1e12) return value;
  if (value > 1e9) return value * 1000;
  return now;
}

/** Replay a room log into the bots that are still working. Finished turns leave no line. */
export function replayRoom(events: RoomStatusEvent[], now = Date.now()): LiveActivity {
  let state: LiveActivity = { slots: [], settled: [], work: emptyWork(), meters: {} };
  for (const event of events) {
    const actor = event.actor?.display_name || event.actor?.profile || "";
    const at = eventTime(event.created_at, now);
    if (event.kind === "message.user") {
      state = { ...state, settled: [] };
      continue;
    }
    if (event.kind === "message.member") {
      state = settle(state, actor);
      continue;
    }
    state = applyLive(state, { type: event.kind, payload: event.payload }, actor, at);
  }
  return expireLive(state, now);
}

export function activityFromRoom(events: RoomStatusEvent[], now = Date.now()): StatusSlot[] {
  return replayRoom(events, now).slots;
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

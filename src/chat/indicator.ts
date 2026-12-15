import type { GatewayEvent } from "../protocol/frames";
import {
  applyLive,
  idleActivity,
  thinkingActivity,
  type LiveActivity,
  type StatusPhase,
} from "./status";

/**
 * How long a working line may stay up after the run looks idle.
 * Terminal events hide it at once; a gap between steps must not.
 */
export const INDICATOR_GRACE_MS = 1_500;

export type IndicatorEnd = "final" | "done" | "error" | "cancel";

export type RunClass = "working" | "idle" | "ignore" | { terminal: IndicatorEnd };

export interface IndicatorHold {
  /** What the row paints. Frozen during the grace window. */
  activity: LiveActivity;
  /** The run is still producing steps. */
  working: boolean;
  /** When the run last looked idle, if the grace window is open. */
  idleSince: number | null;
  /** Set when a terminal event already decided the row. */
  ended: IndicatorEnd | null;
}

export type IndicatorEvent =
  | { type: "working"; activity: LiveActivity; now: number }
  | { type: "idle"; now: number }
  | { type: "terminal"; end: IndicatorEnd; activity: LiveActivity; now: number }
  | { type: "tick"; now: number }
  | { type: "reset" };

const STICKY: ReadonlySet<StatusPhase> = new Set(["error", "stopped", "waiting", "answer"]);

export function freshIndicator(activity: LiveActivity = idleActivity()): IndicatorHold {
  return { activity, working: false, idleSince: null, ended: null };
}

function sticky(activity: LiveActivity): boolean {
  return activity.slots.some((slot) => STICKY.has(slot.phase));
}

function visibleWork(activity: LiveActivity): boolean {
  return (
    activity.slots.length > 0 || activity.work.subagentIds.length > 0 || activity.work.processes > 0
  );
}

/**
 * Fold one signal into the held row.
 * Idle keeps the last paint until the grace elapses. A terminal event replaces
 * it immediately: a finish clears the row, an error or a cancel shows its line.
 */
export function reduceIndicator(
  state: IndicatorHold,
  event: IndicatorEvent,
  graceMs = INDICATOR_GRACE_MS,
): IndicatorHold {
  if (event.type === "reset") return freshIndicator();
  if (event.type === "terminal") {
    return { activity: event.activity, working: false, idleSince: null, ended: event.end };
  }
  if (event.type === "working") {
    return { activity: event.activity, working: true, idleSince: null, ended: null };
  }
  if (event.type === "idle") {
    if (state.ended === "final" || state.ended === "done") return state;
    if (sticky(state.activity)) return { ...state, working: false };
    if (!state.working && state.idleSince == null && !visibleWork(state.activity)) return state;
    return {
      ...state,
      working: false,
      idleSince: state.idleSince ?? event.now,
      ended: null,
    };
  }
  if (state.working || state.ended || state.idleSince == null) return state;
  if (event.now - state.idleSince >= graceMs) {
    return {
      activity: { ...idleActivity(), work: state.activity.work },
      working: false,
      idleSince: null,
      ended: null,
    };
  }
  return state;
}

/** Gateway events that mean the run is still going, looked idle, or really ended. */
export function classifyRunEvent(event: GatewayEvent): RunClass {
  if (event.type === "error") return { terminal: "error" };
  const status = event.payload?.status;
  const stopped = status === "interrupted" || status === "stopped";
  if (stopped && (event.type === "message.complete" || event.type === "turn.end")) {
    return { terminal: "cancel" };
  }
  if (event.type === "turn.end") return { terminal: "done" };
  if (event.type === "message.complete") return { terminal: "final" };
  if (
    event.type === "message.start" ||
    event.type === "message.delta" ||
    event.type === "message.interim" ||
    event.type === "reasoning.delta" ||
    event.type === "thinking.delta" ||
    event.type === "reasoning.available" ||
    event.type === "tool.generating" ||
    event.type === "tool.start" ||
    event.type === "tool.progress" ||
    event.type === "tool.complete"
  ) {
    return "working";
  }
  if (event.type === "session.info") {
    if (event.payload?.running === false) return "idle";
    if (event.payload?.running === true) return "working";
  }
  return "ignore";
}

/**
 * Apply one gateway event to the held row.
 * `showLive` is false when the turn is held after Stop, so a late tool event
 * cannot bring the line back.
 */
export function nextIndicator(
  state: IndicatorHold,
  event: GatewayEvent,
  showLive: boolean,
  now: number,
): IndicatorHold {
  const kind = classifyRunEvent(event);
  if (typeof kind === "object") {
    return reduceIndicator(state, {
      type: "terminal",
      end: kind.terminal,
      activity: applyLive(state.activity, event, "", now),
      now,
    });
  }
  if (kind === "working") {
    if (!showLive) return state;
    return reduceIndicator(state, {
      type: "working",
      activity: applyLive(state.activity, event, "", now),
      now,
    });
  }
  if (kind === "idle") return reduceIndicator(state, { type: "idle", now });
  const next = applyLive(state.activity, event, "", now);
  if (next === state.activity) return state;
  return { ...state, activity: next };
}

/**
 * After the user answers a card, keep a working line instead of leaving a hole
 * until the next model event.
 */
export function afterRequest(
  state: IndicatorHold,
  activity: LiveActivity,
  now: number,
): IndicatorHold {
  if (activity.slots.length > 0) return { ...state, activity };
  if (!state.working && state.idleSince == null) return { ...state, activity };
  return reduceIndicator(state, {
    type: "working",
    activity: thinkingActivity(now, activity.work),
    now,
  });
}

/**
 * The bottom row of a run.
 * Text and a live status share it, so the line stays under the reply until the
 * run ends. Clearing the status then leaves the reply in that same row.
 */
export function transcriptTailMode(
  draftText: string | null,
  statusVisible: boolean,
): "answer" | "status" | "both" | "idle" {
  const hasText = Boolean(draftText);
  if (hasText && statusVisible) return "both";
  if (hasText) return "answer";
  if (statusVisible) return "status";
  return "idle";
}

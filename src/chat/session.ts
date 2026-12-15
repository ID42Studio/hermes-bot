import { reduceIndicator, type IndicatorHold } from "./indicator";
import {
  applyInflight,
  timelineFromTranscript,
  type TimelineItem,
  type TranscriptRow,
} from "./reduce";
import { idleActivity, thinkingActivity } from "./status";
import type { StoredSession } from "../bots/history";
import type { TaskBoard } from "../tasks/model";

/**
 * Reading a session snapshot (`session.resume`, `session.create`, the bot
 * chat lookup) into what the chat screen shows. The hook applies these to its
 * state; the rules live here so they can be tested without React.
 */

export interface SessionSnapshot {
  session_id?: string;
  messages?: TranscriptRow[];
  inflight?: { user?: string; assistant?: string; streaming?: boolean } | null;
  running?: boolean;
  execution_generation?: number;
  todo_state?: unknown;
}

/** The transcript the snapshot describes, with any reply still streaming at the end. */
export function snapshotItems(snapshot: SessionSnapshot): TimelineItem[] {
  const rows = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  return applyInflight(timelineFromTranscript(rows), snapshot.inflight);
}

/** A turn is live when the server says so or a reply is still streaming. */
export function snapshotRunning(snapshot: SessionSnapshot): boolean {
  return snapshot.running === true || snapshot.inflight?.streaming === true;
}

/** The execution generation as reported, or `null` when the server sent none. */
export function snapshotGeneration(snapshot: SessionSnapshot): number | null {
  return typeof snapshot.execution_generation === "number" ? snapshot.execution_generation : null;
}

/**
 * The generation to stop a turn with. Zero means the server has not started
 * one, which `session.interrupt` would refuse, so it counts as unknown.
 */
export function interruptGeneration(snapshot: SessionSnapshot): number | null {
  const generation = snapshotGeneration(snapshot);
  return generation != null && generation > 0 ? generation : null;
}

/** The id a freshly created conversation answers with, or "" when it has none. */
export function createdSessionId(
  created: SessionSnapshot & { stored_session_id?: string },
): string {
  return created.session_id || created.stored_session_id || "";
}

/**
 * The live indicator after a snapshot lands. A streaming session shows the
 * thinking row unless it already has live rows; a quiet one settles to idle,
 * or to "done" when nothing was showing.
 */
export function indicatorAfterSnapshot(
  state: IndicatorHold,
  streaming: boolean,
  now: number,
): IndicatorHold {
  if (streaming) {
    if (state.working && state.activity.slots.length > 0) return state;
    return reduceIndicator(state, {
      type: "working",
      activity: thinkingActivity(now, state.activity.work),
      now,
    });
  }
  if (state.working || state.idleSince != null) {
    return reduceIndicator(state, { type: "idle", now });
  }
  return reduceIndicator(state, {
    type: "terminal",
    end: "done",
    activity: { ...idleActivity(), work: state.activity.work },
    now,
  });
}

/**
 * What the chat header shows for an opened session. The bot's own chat is the
 * default view; any other stored session is shown as one, with its title.
 */
export function storedView(row: Pick<StoredSession, "botChat" | "title">): {
  viewingStored: boolean;
  title: string;
} {
  return { viewingStored: !row.botChat, title: row.botChat ? "" : row.title };
}

/** The row that reopens a bot's own chat from the history sheet. */
export function botChatRow(id: string): StoredSession {
  return {
    id,
    title: "Bot Chat",
    preview: "",
    pinned: false,
    archived: false,
    botChat: true,
  };
}

/**
 * Drop a stopped session from the task roster. `busy` says whether any other
 * session still has subagents or background work.
 */
export function rosterWithout(
  board: TaskBoard,
  sessionId: string,
): { board: TaskBoard; busy: boolean | null } {
  if (!board.roster[sessionId]) return { board, busy: null };
  const roster = { ...board.roster };
  delete roster[sessionId];
  const busy = Object.values(roster).some((row) => row.subagents > 0 || row.background > 0);
  return { board: { ...board, roster }, busy };
}

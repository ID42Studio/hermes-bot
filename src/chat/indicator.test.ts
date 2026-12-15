import { describe, expect, it } from "vitest";
import {
  INDICATOR_GRACE_MS,
  afterRequest,
  freshIndicator,
  nextIndicator,
  reduceIndicator,
  transcriptTailMode,
  type IndicatorHold,
} from "./indicator";
import { applyRequest, thinkingActivity } from "./status";

function workingAt(now: number): IndicatorHold {
  return nextIndicator(freshIndicator(), { type: "message.start" }, true, now);
}

describe("working indicator visibility", () => {
  it("stays up across a tool result and a reasoning block, including a one second gap", () => {
    let state = workingAt(0);
    state = nextIndicator(
      state,
      { type: "tool.start", payload: { tool_id: "a", name: "read_file" } },
      true,
      100,
    );
    state = nextIndicator(state, { type: "tool.complete", payload: { tool_id: "a" } }, true, 1_100);
    expect(state.working).toBe(true);
    expect(state.activity.slots).toHaveLength(1);
    expect(state.activity.slots[0]?.phase).toBe("reading");
    state = nextIndicator(state, { type: "reasoning.available", payload: {} }, true, 1_200);
    expect(state.activity.slots).toHaveLength(1);
    state = reduceIndicator(state, { type: "tick", now: 2_200 });
    expect(state.activity.slots).toHaveLength(1);
    expect(state.working).toBe(true);
  });

  it("keeps the long phrase through that gap because the meter is not reset", () => {
    let state = workingAt(0);
    state = nextIndicator(
      state,
      { type: "tool.start", payload: { tool_id: "a", name: "read_file" } },
      true,
      1_000,
    );
    state = nextIndicator(
      state,
      { type: "tool.start", payload: { tool_id: "b", name: "terminal" } },
      true,
      2_000,
    );
    state = nextIndicator(state, { type: "tool.complete", payload: { tool_id: "b" } }, true, 3_000);
    expect(state.activity.meters[""]?.steps).toBe(2);
    expect(state.activity.slots[0]?.phase).toBe("running");
  });

  it("holds a false idle for the grace period, then hides", () => {
    let state = workingAt(0);
    state = nextIndicator(
      state,
      { type: "session.info", payload: { running: false } },
      false,
      1_000,
    );
    expect(state.working).toBe(false);
    expect(state.idleSince).toBe(1_000);
    expect(state.activity.slots).toHaveLength(1);
    state = reduceIndicator(state, { type: "tick", now: 1_000 + INDICATOR_GRACE_MS - 1 });
    expect(state.activity.slots).toHaveLength(1);
    state = reduceIndicator(state, { type: "tick", now: 1_000 + INDICATOR_GRACE_MS });
    expect(state.activity.slots).toEqual([]);
    expect(state.idleSince).toBeNull();
  });

  it("cancels the grace when the run resumes inside the window", () => {
    let state = workingAt(0);
    state = nextIndicator(
      state,
      { type: "session.info", payload: { running: false } },
      false,
      1_000,
    );
    state = reduceIndicator(state, { type: "tick", now: 2_000 });
    expect(state.activity.slots).toHaveLength(1);
    state = nextIndicator(
      state,
      { type: "tool.start", payload: { tool_id: "c", name: "web_search" } },
      true,
      2_200,
    );
    expect(state.working).toBe(true);
    expect(state.idleSince).toBeNull();
    expect(state.activity.slots[0]?.phase).toBe("searching");
    state = reduceIndicator(state, { type: "tick", now: 5_000 });
    expect(state.activity.slots).toHaveLength(1);
  });

  it("hides immediately on a final message, a turn end, an error, or a cancel", () => {
    const final = nextIndicator(
      workingAt(0),
      { type: "message.complete", payload: { text: "Pronto", status: "complete" } },
      false,
      500,
    );
    expect(final.ended).toBe("final");
    expect(final.activity.slots).toEqual([]);
    expect(final.idleSince).toBeNull();

    const done = nextIndicator(workingAt(0), { type: "turn.end", payload: {} }, false, 500);
    expect(done.ended).toBe("done");
    expect(done.activity.slots).toEqual([]);

    const failed = nextIndicator(
      workingAt(0),
      { type: "error", payload: { message: "falhou", retry: true } },
      false,
      500,
    );
    expect(failed.ended).toBe("error");
    expect(failed.activity.slots[0]).toMatchObject({ phase: "error", retry: true });

    const cancelled = nextIndicator(
      workingAt(0),
      { type: "message.complete", payload: { status: "interrupted" } },
      false,
      500,
    );
    expect(cancelled.ended).toBe("cancel");
    expect(cancelled.activity.slots[0]?.phase).toBe("stopped");
  });

  it("hides immediately when a terminal event arrives during the grace window", () => {
    let state = workingAt(0);
    state = nextIndicator(
      state,
      { type: "session.info", payload: { running: false } },
      false,
      1_000,
    );
    expect(state.activity.slots).toHaveLength(1);
    state = nextIndicator(
      state,
      { type: "message.complete", payload: { text: "Pronto", status: "complete" } },
      false,
      1_200,
    );
    expect(state.ended).toBe("final");
    expect(state.activity.slots).toEqual([]);
    state = reduceIndicator(state, { type: "tick", now: 1_400 });
    expect(state.activity.slots).toEqual([]);
  });

  it("does not let a late tool event revive a stopped turn", () => {
    const stopped = nextIndicator(
      workingAt(0),
      { type: "turn.end", payload: { status: "stopped" } },
      false,
      100,
    );
    const late = nextIndicator(
      stopped,
      { type: "tool.start", payload: { tool_id: "late", name: "terminal" } },
      false,
      200,
    );
    expect(late.activity.slots[0]?.phase).toBe("stopped");
    expect(late.working).toBe(false);
  });

  it("does not grace-hide an approval line", () => {
    const state = reduceIndicator(workingAt(0), {
      type: "working",
      activity: applyRequest(thinkingActivity(0), "approval", 50),
      now: 50,
    });
    const idle = reduceIndicator(state, { type: "idle", now: 100 });
    expect(idle.idleSince).toBeNull();
    expect(idle.activity.slots[0]?.phase).toBe("waiting");
    const later = reduceIndicator(idle, { type: "tick", now: 100 + INDICATOR_GRACE_MS });
    expect(later.activity.slots[0]?.phase).toBe("waiting");
  });

  it("replaces a cleared request with a working line instead of a hole", () => {
    const waiting = reduceIndicator(freshIndicator(), {
      type: "working",
      activity: applyRequest(thinkingActivity(0), "clarify", 10),
      now: 10,
    });
    const cleared = afterRequest(waiting, { ...waiting.activity, slots: [] }, 20);
    expect(cleared.working).toBe(true);
    expect(cleared.activity.slots[0]?.phase).toBe("thinking");
  });

  it("keeps the answer and the status in one row until the run clears the status", () => {
    expect(transcriptTailMode("", true)).toBe("status");
    expect(transcriptTailMode(null, true)).toBe("status");
    expect(transcriptTailMode("Pronto", true)).toBe("both");
    expect(transcriptTailMode("Pronto", false)).toBe("answer");
    expect(transcriptTailMode("", false)).toBe("idle");
    expect(transcriptTailMode(null, false)).toBe("idle");
  });
});

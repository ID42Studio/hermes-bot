import { describe, expect, it } from "vitest";
import { emptyBoard } from "../tasks/model";
import { freshIndicator } from "./indicator";
import {
  botChatRow,
  createdSessionId,
  indicatorAfterSnapshot,
  interruptGeneration,
  rosterWithout,
  snapshotGeneration,
  snapshotItems,
  snapshotRunning,
  storedView,
} from "./session";

describe("session snapshot", () => {
  it("reads no messages as an empty transcript", () => {
    expect(snapshotItems({})).toEqual([]);
    expect(snapshotItems({ messages: "nope" as unknown as [] })).toEqual([]);
  });

  it("is running when the server says so or a reply is streaming", () => {
    expect(snapshotRunning({ running: true })).toBe(true);
    expect(snapshotRunning({ inflight: { streaming: true } })).toBe(true);
    expect(snapshotRunning({ running: false, inflight: null })).toBe(false);
    expect(snapshotRunning({})).toBe(false);
  });

  it("keeps a zero generation for the turn view but not for an interrupt", () => {
    expect(snapshotGeneration({ execution_generation: 0 })).toBe(0);
    expect(interruptGeneration({ execution_generation: 0 })).toBeNull();
    expect(snapshotGeneration({ execution_generation: 4 })).toBe(4);
    expect(interruptGeneration({ execution_generation: 4 })).toBe(4);
    expect(snapshotGeneration({})).toBeNull();
    expect(interruptGeneration({})).toBeNull();
  });

  it("takes the stored id when a new conversation has no live one", () => {
    expect(createdSessionId({ session_id: "live", stored_session_id: "stored" })).toBe("live");
    expect(createdSessionId({ stored_session_id: "stored" })).toBe("stored");
    expect(createdSessionId({})).toBe("");
  });
});

describe("indicatorAfterSnapshot", () => {
  it("shows thinking for a streaming session that had nothing on screen", () => {
    const next = indicatorAfterSnapshot(freshIndicator(), true, 1_000);
    expect(next.working).toBe(true);
    expect(next.activity.slots.length).toBeGreaterThan(0);
  });

  it("keeps the live rows of a session already working", () => {
    const working = indicatorAfterSnapshot(freshIndicator(), true, 1_000);
    expect(indicatorAfterSnapshot(working, true, 2_000)).toBe(working);
  });

  it("starts the idle grace when a working session went quiet", () => {
    const working = indicatorAfterSnapshot(freshIndicator(), true, 1_000);
    const next = indicatorAfterSnapshot(working, false, 2_000);
    expect(next.idleSince).toBe(2_000);
  });

  it("ends a quiet session that was not showing anything as done", () => {
    const next = indicatorAfterSnapshot(freshIndicator(), false, 2_000);
    expect(next.working).toBe(false);
    expect(next.ended).toBe("done");
  });
});

describe("stored sessions", () => {
  it("shows the title only for a session other than the bot chat", () => {
    expect(storedView({ botChat: true, title: "Bot Chat" })).toEqual({
      viewingStored: false,
      title: "",
    });
    expect(storedView({ botChat: false, title: "Plano" })).toEqual({
      viewingStored: true,
      title: "Plano",
    });
  });

  it("builds the row that reopens the bot chat", () => {
    expect(botChatRow("s1")).toMatchObject({ id: "s1", botChat: true, archived: false });
  });
});

describe("rosterWithout", () => {
  it("leaves the board alone when the session is not in the roster", () => {
    const board = emptyBoard();
    expect(rosterWithout(board, "s1")).toEqual({ board, busy: null });
  });

  it("drops the session and reports whether others are still busy", () => {
    const board = {
      ...emptyBoard(),
      roster: { s1: { subagents: 1, background: 0 }, s2: { subagents: 0, background: 2 } },
    };
    const after = rosterWithout(board, "s1");
    expect(Object.keys(after.board.roster)).toEqual(["s2"]);
    expect(after.busy).toBe(true);
    expect(board.roster.s1).toBeDefined();
    const idle = rosterWithout(after.board, "s2");
    expect(idle.busy).toBe(false);
  });
});

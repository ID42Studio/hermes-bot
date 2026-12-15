import { describe, expect, it } from "vitest";
import type { GatewayEvent } from "../protocol/frames";
import {
  adoptListedSession,
  applyRoster,
  applyWorkingEvent,
  beginTurn,
  bindOwners,
  botAvatarVisuals,
  botsForActors,
  emptyWorking,
  failSession,
  forceSessionIdle,
  listedSessionRunning,
  noteSessionRunning,
  sessionOwners,
  stopTurn,
  workingBotNames,
  type WorkingState,
} from "./working";

const event = (frame: Partial<GatewayEvent> & { type: string }): GatewayEvent => frame;

function names(state: WorkingState): string[] {
  return workingBotNames(state);
}

describe("per-bot working state", () => {
  it("leaves a bot with no conversation idle", () => {
    const state = emptyWorking();
    expect(names(state)).toEqual([]);
    expect(
      adoptListedSession(state, "", "lumen", {
        running: true,
        messageCount: 0,
        hasDialogue: false,
      }),
    ).toBe(state);
    expect(names(state)).toEqual([]);
  });

  it("does not treat a mounted session with no messages as a turn", () => {
    const emptyChat = {
      running: true,
      messageCount: 0,
      hasDialogue: false,
    };
    expect(listedSessionRunning(emptyChat)).toBe(false);
    expect(listedSessionRunning({ ...emptyChat, status: "starting" })).toBe(false);
    const state = adoptListedSession(emptyWorking(), "s-northwind", "northwind", emptyChat);
    expect(names(state)).toEqual([]);
    const building = adoptListedSession(emptyWorking(), "s-northwind", "northwind", {
      ...emptyChat,
      status: "starting",
    });
    expect(names(building)).toEqual([]);
    const live = adoptListedSession(emptyWorking(), "s-northwind", "northwind", {
      running: true,
      status: "working",
      messageCount: 0,
      hasDialogue: false,
    });
    expect(names(live)).toEqual(["northwind"]);
    const started = applyWorkingEvent(
      emptyWorking(),
      event({
        type: "message.start",
        session_id: "s-northwind",
        payload: { profile: "northwind" },
      }),
    );
    expect(names(started)).toEqual(["northwind"]);
  });

  it("ignores a frame with no conversation", () => {
    const state = emptyWorking();
    expect(applyWorkingEvent(state, event({ type: "message.start" }))).toBe(state);
  });

  it("does not invent a row for a frame that is not work", () => {
    const state = emptyWorking();
    expect(applyWorkingEvent(state, event({ type: "session.updated", session_id: "s1" }))).toBe(
      state,
    );
  });

  it("marks a bot from a turn and clears it when that conversation ends", () => {
    let state = applyWorkingEvent(
      emptyWorking(),
      event({ type: "message.start", session_id: "s1", payload: { profile: "hermes" } }),
    );
    expect(names(state)).toEqual(["hermes"]);
    state = applyWorkingEvent(state, event({ type: "message.delta", session_id: "s1" }));
    expect(names(state)).toEqual(["hermes"]);
    state = applyWorkingEvent(state, event({ type: "message.complete", session_id: "s1" }));
    expect(names(state)).toEqual([]);
    state = beginTurn(state, "s1", "hermes");
    expect(names(applyWorkingEvent(state, event({ type: "turn.end", session_id: "s1" })))).toEqual(
      [],
    );
    state = beginTurn(emptyWorking(), "s1", "hermes");
    expect(names(applyWorkingEvent(state, event({ type: "error", session_id: "s1" })))).toEqual([]);
  });

  it("reads session.info running without touching another bot", () => {
    let state = beginTurn(emptyWorking(), "s-hermes", "hermes");
    state = beginTurn(state, "s-atlas", "atlas");
    state = applyWorkingEvent(
      state,
      event({ type: "session.info", session_id: "s-hermes", payload: { running: false } }),
    );
    expect(names(state)).toEqual(["atlas"]);
    state = applyWorkingEvent(
      state,
      event({
        type: "session.info",
        session_id: "s-pesquisa",
        payload: { running: true, profile: "pesquisa" },
      }),
    );
    expect(names(state)).toEqual(["atlas", "pesquisa"]);
  });

  it("keeps a bot working while any of its conversations is still in a turn", () => {
    let state = beginTurn(emptyWorking(), "s1", "hermes");
    state = beginTurn(state, "s2", "hermes");
    state = applyWorkingEvent(state, event({ type: "message.complete", session_id: "s1" }));
    expect(names(state)).toEqual(["hermes"]);
    state = applyWorkingEvent(state, event({ type: "message.complete", session_id: "s2" }));
    expect(names(state)).toEqual([]);
  });

  it("binds a conversation to a bot after the event arrives", () => {
    let state = applyWorkingEvent(
      emptyWorking(),
      event({ type: "message.delta", session_id: "s9" }),
    );
    expect(names(state)).toEqual([]);
    state = bindOwners(state, { s9: "atlas" });
    expect(names(state)).toEqual(["atlas"]);
  });

  it("maps preview sessions and lets the open chat win", () => {
    expect(
      sessionOwners(
        { hermes: { sessionId: "s1" }, atlas: { sessionId: "  " } },
        { bot: "pesquisa", sessionId: "s2" },
      ),
    ).toEqual({ s1: "hermes", s2: "pesquisa" });
    expect(
      sessionOwners({ hermes: { sessionId: "s1" } }, { bot: "hermes", sessionId: "s9" }),
    ).toEqual({ s1: "hermes", s9: "hermes" });
  });

  it("uses roster background when the turn itself is idle", () => {
    const state = applyRoster(
      emptyWorking(),
      { "s-pesquisa": { subagents: 0, background: 2 } },
      { "s-pesquisa": "pesquisa" },
    );
    expect(names(state)).toEqual(["pesquisa"]);
  });

  it("lets a roster snapshot replace event counts and leave the turn", () => {
    let state = applyWorkingEvent(
      emptyWorking(),
      event({ type: "subagent.start", session_id: "s1" }),
      { s1: "atlas" },
    );
    expect(names(state)).toEqual(["atlas"]);
    state = applyRoster(state, { s1: { subagents: 0, background: 0 } }, { s1: "atlas" });
    expect(names(state)).toEqual([]);

    state = beginTurn(emptyWorking(), "s1", "hermes");
    state = applyWorkingEvent(state, event({ type: "prompt.background", session_id: "s1" }));
    state = applyRoster(state, {}, {});
    expect(names(state)).toEqual(["hermes"]);
  });

  it("treats a live process and a finished process as background work", () => {
    let state = applyWorkingEvent(
      emptyWorking(),
      event({
        type: "status.update",
        session_id: "s1",
        payload: { kind: "process", text: "proc_1 running" },
      }),
      { s1: "atlas" },
    );
    expect(names(state)).toEqual(["atlas"]);
    state = applyWorkingEvent(
      state,
      event({
        type: "status.update",
        session_id: "s1",
        payload: { kind: "process", text: "proc_1 finished" },
      }),
    );
    expect(names(state)).toEqual([]);
  });

  it("holds a stopped conversation until a newer generation or a new send", () => {
    let state = beginTurn(emptyWorking(), "s1", "hermes");
    state = applyWorkingEvent(
      state,
      event({
        type: "session.info",
        session_id: "s1",
        execution_generation: 4,
        payload: { running: true },
      }),
    );
    state = stopTurn(state, "s1");
    expect(names(state)).toEqual([]);
    state = applyWorkingEvent(
      state,
      event({ type: "message.delta", session_id: "s1", execution_generation: 4 }),
    );
    expect(names(state)).toEqual([]);
    state = noteSessionRunning(state, "s1", "hermes", true, 4);
    expect(names(state)).toEqual([]);
    state = applyWorkingEvent(
      state,
      event({ type: "message.start", session_id: "s1", execution_generation: 5 }),
    );
    expect(names(state)).toEqual(["hermes"]);
    state = stopTurn(state, "s1");
    state = beginTurn(state, "s1", "hermes");
    expect(names(state)).toEqual(["hermes"]);
  });

  it("drops background on stop and can force the open turn idle", () => {
    let state = applyRoster(
      emptyWorking(),
      { s1: { subagents: 2, background: 1 } },
      { s1: "hermes" },
    );
    state = stopTurn(state, "s1");
    expect(names(state)).toEqual([]);
    state = beginTurn(emptyWorking(), "s1", "hermes");
    state = forceSessionIdle(state, "s1", 3);
    expect(names(state)).toEqual([]);
  });

  it("folds open room lines onto bots and skips waiting or unnamed actors", () => {
    expect(
      botsForActors(
        [
          { actor: "", phase: "thinking" },
          { actor: "Atlas", phase: "waiting" },
          { actor: "Pesquisa", phase: "writing" },
          { actor: "hermes", phase: "running" },
          { actor: "Pesquisa", phase: "reading" },
        ],
        [
          { name: "atlas", label: "Atlas" },
          { name: "pesquisa", label: "Pesquisa" },
          { name: "hermes", label: "Hermes" },
        ],
      ),
    ).toEqual(["hermes", "pesquisa"]);
  });

  it("clears the delegation list as soon as it is empty or the turn fails", () => {
    let state = applyWorkingEvent(
      emptyWorking(),
      event({
        type: "delegation.start",
        session_id: "s1",
        payload: { profile: "norte", delegation_id: "d1" },
      }),
    );
    expect(names(state)).toEqual(["norte"]);
    expect(botAvatarVisuals(state).norte).toBe("background");
    state = applyWorkingEvent(
      state,
      event({
        type: "delegation",
        session_id: "s1",
        payload: { delegation_id: "d1", status: "complete" },
      }),
    );
    expect(names(state)).toEqual([]);
    expect(botAvatarVisuals(state).norte).toBe("idle");

    state = applyWorkingEvent(
      emptyWorking(),
      event({
        type: "async_delegation",
        session_id: "s1",
        payload: { profile: "norte", id: "d2" },
      }),
    );
    state = applyWorkingEvent(state, event({ type: "error", session_id: "s1" }));
    expect(names(state)).toEqual([]);
    expect(state.sessions.s1?.delegations).toEqual([]);
    expect(botAvatarVisuals(state).norte).toBe("error");

    state = failSession(beginTurn(emptyWorking(), "s1", "norte"), "s1", "norte");
    expect(state.sessions.s1?.delegations).toEqual([]);
    expect(state.sessions.s1?.failed).toBe(true);
    expect(botAvatarVisuals(state).norte).toBe("error");
  });

  it("treats a listed waiting session as waiting, not as a live turn", () => {
    const state = adoptListedSession(emptyWorking(), "s1", "vale", {
      status: "waiting",
      running: true,
      messageCount: 2,
      hasDialogue: true,
    });
    expect(names(state)).toEqual([]);
    expect(state.sessions.s1?.view.streaming).toBe(false);
    expect(botAvatarVisuals(state).vale).toBe("waiting");
  });
});

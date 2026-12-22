import { describe, expect, it } from "vitest";
import type { GatewayEvent } from "../protocol/frames";
import {
  isTaskEvent,
  openEventStore,
  routeEvent,
  sessionListAffects,
  turnReply,
  type StorePorts,
} from "./store";

const OPEN_SESSION = "s-open";

/** Records which ports fired, in order, so the routing can be asserted as a
 * sequence and not just a set. */
interface Context {
  surface: "bot" | "room";
  sessionId: string | null;
  roomId: string | null;
}

function recorder(context: Context = { surface: "bot", sessionId: OPEN_SESSION, roomId: null }) {
  const seen: string[] = [];
  const ports: StorePorts = {
    notePolicy: (event) => seen.push(`policy:${event.session_id}`),
    noteWork: (event) => seen.push(`work:${event.session_id}`),
    cronChanged: () => seen.push("cron"),
    sessionsChanged: (event) => seen.push(`sessions:${event.payload?.profiles ?? "all"}`),
    task: (event) => seen.push(`task:${event.type}`),
    roomsChanged: (ids, relevant) => seen.push(`rooms:${ids?.join(",") ?? "all"}:${relevant}`),
    turnComplete: (id, text) => seen.push(`complete:${id}:${text}`),
    requestCancelled: (id) => seen.push(`cancel:${id}`),
    replayGap: (id) => seen.push(`gap:${id}`),
    gatewayEvent: (event) => seen.push(`tail:${event.type}`),
    context: () => context,
  };
  return { ports, seen, context };
}

const frame = (event: Partial<GatewayEvent> & { type: string }): GatewayEvent => event;

describe("routing a gateway frame", () => {
  it("sends a cron change to the board and stops there", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "cron.changed" }), ports);
    expect(seen).toEqual(["cron"]);
  });

  it("refreshes the conversation list for the named profile and ignores the others", () => {
    const { ports, seen } = recorder();
    const event = frame({
      type: "sessions.changed",
      payload: { profiles: ["north"], changes: [{ profile: "north", session_ids: ["s-1"] }] },
    });
    routeEvent(event, ports);
    expect(seen).toEqual(["sessions:north"]);
    expect(sessionListAffects(event, "north")).toBe(true);
    expect(sessionListAffects(event, "south")).toBe(false);
    expect(sessionListAffects(frame({ type: "sessions.changed" }), "north")).toBe(true);
    expect(sessionListAffects(frame({ type: "sessions.changed", payload: {} }), "north")).toBe(
      true,
    );
  });

  it("notes the policy fence on any frame that carries a session, then routes on", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "message.delta", session_id: OPEN_SESSION }), ports);
    expect(seen).toEqual([`policy:${OPEN_SESSION}`, `work:${OPEN_SESSION}`, "tail:message.delta"]);
  });

  it("records work for a conversation that is not on screen", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "message.start", session_id: "s-other" }), ports);
    expect(seen).toEqual(["policy:s-other", "work:s-other"]);
  });

  it("does not note a policy fence for a frame with no session", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "gateway.ready" }), ports);
    expect(seen).toEqual(["tail:gateway.ready"]);
  });

  it("feeds the tasks board and still reaches the transcript", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "subagent.started", session_id: OPEN_SESSION }), ports);
    expect(seen).toEqual([
      `policy:${OPEN_SESSION}`,
      `work:${OPEN_SESSION}`,
      "task:subagent.started",
      "tail:subagent.started",
    ]);
  });

  it("recognises every task frame and nothing else", () => {
    const taskTypes = [
      "subagent.started",
      "background.update",
      "async_delegation",
      "delegation.start",
      "todo.updated",
      "prompt.background",
    ];
    for (const type of taskTypes) expect(isTaskEvent(frame({ type }))).toBe(true);
    expect(isTaskEvent(frame({ type: "status.update", payload: { kind: "process" } }))).toBe(true);
    expect(isTaskEvent(frame({ type: "status.update", payload: { kind: "thinking" } }))).toBe(
      false,
    );
    expect(isTaskEvent(frame({ type: "message.delta" }))).toBe(false);
  });

  it("marks a room change relevant when it names the open room", () => {
    const { ports, seen } = recorder({ surface: "room", sessionId: null, roomId: "room-1" });
    routeEvent(
      frame({ type: "groups.changed", payload: { room_ids: ["room-1", "room-2"] } }),
      ports,
    );
    expect(seen).toEqual(["rooms:room-1,room-2:true"]);
  });

  it("refreshes the roster without claiming relevance for another room", () => {
    const { ports, seen } = recorder({ surface: "room", sessionId: null, roomId: "room-1" });
    routeEvent(frame({ type: "groups.changed", payload: { room_ids: ["room-9"] } }), ports);
    expect(seen).toEqual(["rooms:room-9:false"]);
  });

  it("treats a room change with no list as worth reloading", () => {
    const { ports, seen } = recorder({ surface: "room", sessionId: null, roomId: "room-1" });
    routeEvent(frame({ type: "groups.changed" }), ports);
    expect(seen).toEqual(["rooms:all:true"]);
  });

  it("updates the peer preview for a completed turn and stops at the session gate", () => {
    const { ports, seen } = recorder();
    routeEvent(
      frame({ type: "message.complete", session_id: "s-other", payload: { text: "done" } }),
      ports,
    );
    expect(seen).toEqual(["policy:s-other", "work:s-other", "complete:s-other:done"]);
  });

  it("ignores a completion that carries no text", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "message.complete", session_id: "s-other" }), ports);
    expect(seen).toEqual(["policy:s-other", "work:s-other"]);
    expect(turnReply(frame({ type: "message.complete", session_id: "s-other" }))).toBeNull();
  });

  it("keeps the room surface free of bot frames", () => {
    const { ports, seen } = recorder({ surface: "room", sessionId: null, roomId: "room-1" });
    routeEvent(
      frame({ type: "message.complete", session_id: "s-other", payload: { text: "x" } }),
      ports,
    );
    expect(seen).toEqual(["policy:s-other", "work:s-other", "complete:s-other:x"]);
  });

  it("reloads the snapshot only for a gap on the open session", () => {
    const open = recorder();
    routeEvent(frame({ type: "session.replay_gap", session_id: OPEN_SESSION }), open.ports);
    expect(open.seen).toEqual([
      `policy:${OPEN_SESSION}`,
      `work:${OPEN_SESSION}`,
      `gap:${OPEN_SESSION}`,
    ]);

    const other = recorder();
    routeEvent(frame({ type: "session.replay_gap", session_id: "s-other" }), other.ports);
    expect(other.seen).toEqual(["policy:s-other", "work:s-other"]);
  });

  it("clears a cancelled request", () => {
    const { ports, seen } = recorder();
    routeEvent(frame({ type: "request.cancel", payload: { id: 7 } }), ports);
    expect(seen).toEqual(["cancel:7", "tail:request.cancel"]);
  });

  it("reads relevance from the room, not from the session", () => {
    // Entering a room clears the session, so a room surface normally carries
    // sessionId null. Pin the rule anyway: the changed room must be matched
    // against the open room, never against a bot session that happens to be set.
    const room = recorder({ surface: "room", sessionId: "s-open", roomId: "room-1" });
    routeEvent(frame({ type: "groups.changed", payload: { room_ids: ["s-open"] } }), room.ports);
    expect(room.seen).toEqual(["rooms:s-open:false"]);

    const same = recorder({ surface: "room", sessionId: "s-open", roomId: "room-1" });
    routeEvent(frame({ type: "groups.changed", payload: { room_ids: ["room-1"] } }), same.ports);
    expect(same.seen).toEqual(["rooms:room-1:true"]);
  });

  it("subscribes and stops on the returned unsubscribe", () => {
    const handlers = new Set<(event: GatewayEvent) => void>();
    const client = {
      onEvent(handler: (event: GatewayEvent) => void) {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    };
    const { ports, seen } = recorder();
    const off = openEventStore(client, ports);
    for (const handler of handlers)
      handler(frame({ type: "message.delta", session_id: OPEN_SESSION }));
    expect(seen).toEqual([`policy:${OPEN_SESSION}`, `work:${OPEN_SESSION}`, "tail:message.delta"]);
    off();
    expect(handlers.size).toBe(0);
  });
});

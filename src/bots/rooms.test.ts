import { describe, expect, it } from "vitest";
import { mergeRoomEvents, type RoomLogEvent } from "./rooms";

const now = 1_700_000_000_000;

function user(eventId: string, text: string, extra: Partial<RoomLogEvent> = {}): RoomLogEvent {
  return {
    seq: 1,
    event_id: eventId,
    kind: "message.user",
    actor: { kind: "user", id: extra.pending ? "local" : "user" },
    payload: { text, thread_id: eventId },
    created_at: now / 1000,
    ...extra,
  };
}

describe("room echo merge", () => {
  it("replaces a pending bubble when the gateway rewrites the event id", () => {
    const clientId = "11111111-1111-1111-1111-111111111111";
    const pending = user(clientId, "terminaram ?", { pending: true });
    const echoed = user("user:abc123", "terminaram ?", {
      seq: 4,
      payload: { text: "terminaram ?", thread_id: clientId },
      pending: false,
    });
    const reply: RoomLogEvent = {
      seq: 5,
      event_id: "reply-1",
      kind: "message.member",
      actor: { display_name: "ceo" },
      payload: { text: "sim", thread_id: clientId },
    };
    const merged = mergeRoomEvents([pending], [echoed, reply], now);
    expect(merged.map((event) => event.event_id)).toEqual(["user:abc123", "reply-1"]);
    expect(merged.filter((event) => event.kind === "message.user")).toHaveLength(1);
  });

  it("keeps two real user messages that happen to share the same text", () => {
    const first = user("user:one", "ok", { seq: 1, pending: false });
    const second = user("user:two", "ok", {
      seq: 2,
      pending: false,
      payload: { text: "ok", thread_id: "other" },
    });
    expect(mergeRoomEvents([first], [second], now)).toHaveLength(2);
  });
});

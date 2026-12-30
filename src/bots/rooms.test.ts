import { describe, expect, it } from "vitest";
import { mergeRoomEvents, readRoomLog, type RoomLogEvent } from "./rooms";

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

describe("room log pages", () => {
  const page = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) =>
      user(`e${from + index}`, "x", { seq: from + index }),
    );

  it("asks for the next page until the gateway has no more", async () => {
    const asked: unknown[] = [];
    const log = await readRoomLog(
      async (params) => {
        asked.push(params.since_seq);
        return params.since_seq === 0
          ? { events: page(1, 200), latest_seq: 230, has_more: true }
          : { events: page(201, 230), latest_seq: 230, has_more: false };
      },
      "room",
      0,
    );
    expect(asked).toEqual([0, 200]);
    expect(log.events).toHaveLength(230);
    expect(log.cursor).toBe(230);
  });

  it("goes on by latest_seq when has_more is missing, and stops on a page with nothing new", async () => {
    let calls = 0;
    const log = await readRoomLog(
      async () => {
        calls += 1;
        return calls === 1 ? { events: page(1, 5), latest_seq: 9 } : { events: [], latest_seq: 9 };
      },
      "room",
      0,
    );
    expect(calls).toBe(2);
    expect(log.cursor).toBe(5);
  });

  it("stops when the room is no longer open", async () => {
    let calls = 0;
    await readRoomLog(
      async () => {
        calls += 1;
        return { events: page(1, 5), latest_seq: 9, has_more: true };
      },
      "room",
      0,
      () => true,
    );
    expect(calls).toBe(1);
  });
});

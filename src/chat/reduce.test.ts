import { describe, expect, it } from "vitest";
import {
  applyEvent,
  applyInflight,
  isRunDraft,
  timelineFromRoom,
  timelineFromTranscript,
} from "./reduce";

describe("timeline", () => {
  it("keeps only user and assistant text from history and from a live turn", () => {
    let items = timelineFromTranscript([
      { role: "user", text: "Oi", row_id: 1 },
      { role: "assistant", text: "", reasoning: "Pensando no arquivo.", duration_s: 2, row_id: 2 },
      { role: "tool", name: "write_file", text: '{"output":"ok"}', tool_call_id: "t0", row_id: 3 },
      { role: "assistant", text: "Olá", reasoning: "Pronto.", row_id: 4 },
      { role: "user", text: "hidden", display_kind: "hidden", row_id: 5 },
    ]);
    expect(items.map((item) => item.text)).toEqual(["Oi", "Olá"]);

    items = applyEvent(items, { type: "message.start", session_id: "s", seq: 5, payload: {} });
    items = applyEvent(items, {
      type: "tool.start",
      seq: 6,
      payload: { tool_id: "t1", name: "web_search", preview: "q" },
    });
    items = applyEvent(items, {
      type: "reasoning.delta",
      seq: 7,
      payload: { text: "Vou buscar." },
    });
    items = applyEvent(items, { type: "message.delta", seq: 8, payload: { text: "Enten" } });
    items = applyEvent(items, { type: "message.delta", seq: 9, payload: { text: "di" } });
    items = applyEvent(items, {
      type: "tool.complete",
      seq: 10,
      payload: { tool_id: "t1", name: "web_search", summary: "Consulta concluída." },
    });
    items = applyEvent(items, {
      type: "message.complete",
      seq: 11,
      payload: { text: "Entendi", status: "complete" },
    });

    expect(items.some((item) => item.kind !== "message")).toBe(false);
    const reply = items.filter((item) => item.role === "assistant").at(-1);
    expect(reply).toMatchObject({
      text: "Entendi",
      streaming: false,
    });
    expect(reply ? isRunDraft(reply) : false).toBe(true);
    expect(isRunDraft(items[0]!)).toBe(false);
    expect(
      items.some((item) => item.text.includes("Consulta") || item.text.includes("Vou buscar")),
    ).toBe(false);
  });

  it("projects room messages and skips tool and reasoning events", () => {
    const items = timelineFromRoom([
      { kind: "message.user", event_id: "u", seq: 1, payload: { text: "Oi" } },
      {
        kind: "reasoning.available",
        event_id: "r",
        seq: 2,
        actor: { display_name: "Hermes" },
        payload: { text: "Pensando" },
      },
      {
        kind: "tool.complete",
        event_id: "t",
        seq: 3,
        actor: { display_name: "Hermes" },
        payload: { name: "write_file" },
      },
      {
        kind: "message.member",
        event_id: "m",
        seq: 4,
        actor: { display_name: "Hermes" },
        payload: { text: "Pronto" },
      },
    ]);
    expect(items.map((item) => item.text)).toEqual(["Oi", "Pronto"]);
    expect(items[1]?.actor).toBe("Hermes");
  });

  it("does not repeat a user line already present when a snapshot still carries inflight text", () => {
    const items = applyInflight(
      [{ kind: "message", id: "u", role: "user", text: "terminaram ?" }],
      { user: "terminaram ?", streaming: false },
    );
    expect(items.filter((item) => item.role === "user")).toHaveLength(1);
  });
});

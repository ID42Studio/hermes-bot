import { describe, expect, it } from "vitest";
import {
  applyEvent,
  applyInflight,
  isRunDraft,
  timelineFromRoom,
  timelineFromTranscript,
} from "./reduce";

describe("timeline", () => {
  const retry =
    "\u26a0\ufe0f  deepseek-v4.1-flash-1214 rejected replayed reasoning — retrying without it for this model.";

  it.each(["agent.print", "status.update"])("hides only exact retry lines in %s", (type) => {
    const items = timelineFromTranscript([{ role: "user", text: retry }]);
    for (const text of [
      retry,
      retry.replace("reasoning", "reasoning_content"),
      "  org/model:1\trejected replayed reasoning, reasoning_content, reasoning_details — retrying without it for this model.  ",
      "\u26a0  model rejected replayed reasoning_details — retrying without it for this model.",
    ]) {
      expect(applyEvent(items, { type, seq: 2, payload: { text } })).toEqual(items);
    }
    for (const text of [
      "Out of quota",
      "Failure: " + retry,
      retry + " Retry failed.",
      retry + "\nGateway disconnected.",
      retry.replace("replayed ", "replayed\n"),
      retry.replace("reasoning", "reasoning_other"),
      retry.replace("reasoning", "reasoning, reasoning"),
      retry.replace("reasoning", "reasoning, failure"),
    ]) {
      expect(applyEvent(items, { type, seq: 3, payload: { text } })).toEqual([
        ...items,
        { kind: "status", id: "status-3", text },
      ]);
    }
  });

  it("preserves the same retry text in chat and error events", () => {
    let items = timelineFromTranscript([{ role: "user", text: retry }]);
    items = applyEvent(items, { type: "message.complete", seq: 4, payload: { text: retry } });
    items = applyEvent(items, { type: "error", seq: 5, payload: { message: retry } });
    expect(items).toMatchObject([
      { kind: "message", role: "user", text: retry },
      { kind: "message", role: "assistant", text: retry },
      { kind: "error", id: "error-5", text: retry },
    ]);
  });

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

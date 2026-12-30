import { describe, expect, it } from "vitest";
import type { ServerRequest } from "../protocol/frames";
import {
  cancelRequestId,
  clarifyAnswer,
  clarifyCancel,
  clarifyQuestions,
  clarifySubmit,
  clarifyText,
  expirePrompt,
  lockedAnswers,
  promptsOnScreen,
  settlePrompt,
  unsupportedRequestError,
  upsertPrompt,
} from "./clarify";

function clarifyRequest(id: string, extra: Record<string, unknown> = {}): ServerRequest {
  return {
    id,
    method: "clarify",
    params: {
      session_id: "s1",
      questions: [
        { qid: "tone", question: "Which tone?", choices: ["Direct", "Warm"], multi_select: false },
        {
          qid: "sections",
          question: "Which sections?",
          choices: ["Services", "Process"],
          multi_select: true,
        },
        { qid: "deadline", question: "What is the deadline?", choices: null, multi_select: false },
      ],
      ...extra,
    },
  };
}

describe("clarify replies", () => {
  it("builds a submitted result and a cancel-all result without answers", () => {
    expect(clarifySubmit({ tone: "Warm", sections: '["Services"]', deadline: null })).toEqual({
      answers: { tone: "Warm", sections: '["Services"]', deadline: null },
      outcome: "submitted",
    });
    expect(clarifyCancel()).toEqual({ outcome: "cancelled" });
    expect(clarifyCancel()).not.toHaveProperty("answers");
  });

  it("reads questions, a null choice list, and replay locks", () => {
    const questions = clarifyQuestions(clarifyRequest("c1").params);
    expect(questions).toHaveLength(3);
    expect(questions[1]?.multi).toBe(true);
    expect(questions[2]?.choices).toEqual([]);
    expect(lockedAnswers({ answers: { tone: "Direct", deadline: null, extra: 1 } })).toEqual({
      tone: "Direct",
      deadline: null,
    });
    const replay = upsertPrompt([], clarifyRequest("c1", { answers: { tone: "Direct" } }));
    expect(replay[0]?.status).toBe("open");
    expect(replay[0]?.locked).toEqual({ tone: "Direct" });
  });

  it("marks a withdrawn request expired and keeps a submitted card", () => {
    const open = upsertPrompt([], clarifyRequest("c1"));
    const expired = expirePrompt(open, "c1");
    expect(expired[0]?.status).toBe("expired");
    expect(cancelRequestId({ id: "c1", reason: "timeout" })).toBe("c1");
    const answered = settlePrompt(open, "c1", clarifySubmit({ tone: "Warm", deadline: null }));
    expect(answered[0]?.status).toBe("answered");
    expect(answered[0]?.locked.tone).toBe("Warm");
  });

  it("sends several picks as a JSON array and reads them back", () => {
    const answer = clarifyAnswer(["Services, prices", "Team"], "", true);
    expect(answer).toBe('["Services, prices","Team"]');
    expect(clarifyText(answer, true)).toBe("Services, prices · Team");
    expect(clarifyAnswer(["Team"], " Blog ", true)).toBe('["Team","Blog"]');
    expect(clarifyAnswer(["Warm"], "", false)).toBe("Warm");
    expect(clarifyAnswer([], " Friday ", false)).toBe("Friday");
    expect(clarifyAnswer([], "", true)).toBeNull();
    expect(clarifyAnswer([], "  ", false)).toBeNull();
    expect(clarifyText("plain, text", true)).toBe("plain, text");
    expect(clarifyText("[1]", false)).toBe("[1]");
  });

  it("drops a withdrawn approval and opens a question again when its answer failed", () => {
    const approval: ServerRequest = { id: "a1", method: "approval", params: { session_id: "s1" } };
    expect(expirePrompt(upsertPrompt([], approval), "a1")).toEqual([]);
    const answered = settlePrompt(upsertPrompt([], clarifyRequest("c1")), "c1", clarifyCancel());
    expect(upsertPrompt(answered, clarifyRequest("c1"))[0]?.status).toBe("answered");
    const again = upsertPrompt(answered, { ...clarifyRequest("c1"), reopened: true });
    expect(again.map((prompt) => prompt.status)).toEqual(["open"]);
  });

  it("shows a chat its own cards and a room those of no bot's chat", () => {
    const list = ["s1", "s2", "member"].flatMap((id) =>
      upsertPrompt([], { id, method: "approval", params: { session_id: id } }),
    );
    const ids = (surface: "bot" | "room", sessionId: string | null) =>
      promptsOnScreen(list, { surface, sessionId, botSessions: ["s1", "s2"] }).map(
        (prompt) => prompt.request.id,
      );
    expect(ids("bot", "s2")).toEqual(["s2"]);
    expect(ids("bot", null)).toEqual([]);
    expect(ids("room", null)).toEqual(["member"]);
  });

  it("replies to an unknown server request immediately", () => {
    expect(unsupportedRequestError("widget.mystery")).toEqual({
      code: -32601,
      message: "This client cannot answer widget.mystery.",
    });
  });
});

import { describe, expect, it } from "vitest";
import type { ServerRequest } from "../protocol/frames";
import {
  cancelRequestId,
  clarifyCancel,
  clarifyLockParams,
  clarifyQuestions,
  clarifySubmit,
  expirePrompt,
  lockedAnswers,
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
    expect(clarifySubmit({ tone: "Warm", sections: "Services, Process", deadline: null })).toEqual({
      answers: { tone: "Warm", sections: "Services, Process", deadline: null },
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

  it("locks one question with the gateway's clarify.lock params", () => {
    expect(clarifyLockParams("c1", "tone", "Warm")).toEqual({
      request_id: "c1",
      question_id: "tone",
      answer: "Warm",
    });
    expect(clarifyLockParams("c1", "deadline", null).answer).toBe("");
  });

  it("replies to an unknown server request immediately", () => {
    expect(unsupportedRequestError("widget.mystery")).toEqual({
      code: -32601,
      message: "This client cannot answer widget.mystery.",
    });
  });
});

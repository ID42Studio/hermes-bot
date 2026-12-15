import { describe, expect, it } from "vitest";
import { classifyFrame, decodeFrames, encodeFrame } from "./frames";

describe("frames", () => {
  it("round-trips one JSON object and accepts NDJSON", () => {
    const frame = { jsonrpc: "2.0", id: "c1", method: "profiles.list", params: {} };
    const encoded = encodeFrame(frame);
    expect(encoded.includes("\n")).toBe(false);
    expect(decodeFrames(`${encoded}\n`)).toEqual([frame]);

    const first = {
      jsonrpc: "2.0",
      method: "event",
      params: { type: "gateway.ready", payload: { session_authority: true } },
    };
    const second = { jsonrpc: "2.0", id: "c1", result: { ok: true } };
    const decoded = decodeFrames(`${JSON.stringify(first)}\n${JSON.stringify(second)}\n`);
    expect(decoded).toEqual([first, second]);
  });

  it("classifies events, server requests, and responses", () => {
    expect(
      classifyFrame({
        jsonrpc: "2.0",
        method: "event",
        params: {
          type: "message.delta",
          session_id: "s1",
          seq: 3,
          replay_epoch: "epoch-1",
          payload: { text: "oi" },
        },
      }),
    ).toEqual({
      kind: "event",
      event: {
        type: "message.delta",
        session_id: "s1",
        seq: 3,
        replay_epoch: "epoch-1",
        payload: { text: "oi" },
      },
    });

    expect(
      classifyFrame({
        jsonrpc: "2.0",
        id: "srq-1",
        method: "approval",
        params: { command: "echo hi" },
      }),
    ).toMatchObject({ kind: "request", request: { id: "srq-1", method: "approval" } });

    expect(classifyFrame({ jsonrpc: "2.0", id: "c1", result: { profiles: [] } })).toMatchObject({
      kind: "response",
      response: { id: "c1", result: { profiles: [] } },
    });
  });
});

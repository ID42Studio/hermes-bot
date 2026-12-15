import { describe, expect, it } from "vitest";
import { ProtocolError } from "../protocol/auth";
import { FeatureError } from "../protocol/failure";
import { RpcError } from "../protocol/frames";
import {
  classifyDialFailure,
  connectFailure,
  dialStatus,
  phaseAfterDialFailure,
  reconnectLoop,
  shouldRedial,
  type ReconnectDeps,
} from "./connection";

describe("connectFailure", () => {
  it("keeps the code of a sign-in refusal", () => {
    expect(connectFailure(new ProtocolError("needs_login", "Sign in first."))).toEqual({
      code: "needs_login",
      detail: "Sign in first.",
    });
  });

  it("reads a transport message as a network failure", () => {
    expect(connectFailure(new Error("socket closed"))).toEqual({
      code: "network",
      detail: "socket closed",
    });
  });
});

describe("dialStatus", () => {
  it("reads a dial over a live link as a reconnect", () => {
    expect(dialStatus("open")).toBe("reconnecting");
    expect(dialStatus("idle")).toBe("connecting");
    expect(dialStatus("closed")).toBe("connecting");
  });
});

describe("classifyDialFailure", () => {
  it("keeps the app in chat when a call fails on a live socket", () => {
    const error = new FeatureError(
      "profiles.list",
      new RpcError({ code: -32601, message: "nope" }),
    );
    const outcome = classifyDialFailure(error, "connect");
    expect(outcome.kind).toBe("feature");
    if (outcome.kind !== "feature") return;
    expect(outcome.method).toBe("profiles.list");
    expect(outcome.failure).toEqual({ code: "rpc", detail: error.message });
  });

  it("names the fallback method for a bare RPC error", () => {
    const outcome = classifyDialFailure(new RpcError({ code: 1, message: "boom" }), "reconnect");
    expect(outcome).toMatchObject({ kind: "feature", method: "reconnect" });
  });

  it("counts a timed-out request as a feature failure, not a dead link", () => {
    const outcome = classifyDialFailure(new Error("request timed out: groups.list"), "connect");
    expect(outcome.kind).toBe("feature");
  });

  it("flags a refused sign-in", () => {
    expect(classifyDialFailure(new ProtocolError("invalid_credentials", "no"), "connect")).toEqual({
      kind: "transport",
      failure: { code: "invalid_credentials", detail: "no" },
      auth: true,
    });
  });

  it("does not flag a network drop as a sign-in problem", () => {
    expect(classifyDialFailure(new Error("offline"), "connect")).toMatchObject({
      kind: "transport",
      auth: false,
    });
  });
});

describe("phaseAfterDialFailure", () => {
  it("returns to sign-in on an auth failure", () => {
    expect(phaseAfterDialFailure("chat", true)).toBe("onboarding");
  });

  it("keeps an open chat on screen when the network drops", () => {
    expect(phaseAfterDialFailure("chat", false)).toBe("chat");
    expect(phaseAfterDialFailure("boot", false)).toBe("onboarding");
  });
});

describe("shouldRedial", () => {
  it("dials only from the chat, when not stopped and not already open", () => {
    expect(shouldRedial({ phase: "chat", stopped: false, status: "reconnecting" })).toBe(true);
    expect(shouldRedial({ phase: "chat", stopped: false, status: "open" })).toBe(false);
    expect(shouldRedial({ phase: "chat", stopped: true, status: "closed" })).toBe(false);
    expect(shouldRedial({ phase: "onboarding", stopped: false, status: "closed" })).toBe(false);
  });
});

function deps(errors: unknown[], overrides: Partial<ReconnectDeps> = {}) {
  const waits: number[] = [];
  const retries: string[] = [];
  const logged: unknown[] = [];
  let dials = 0;
  const value: ReconnectDeps = {
    dial: async () => {
      dials += 1;
      const next = errors.shift();
      if (next) throw next;
    },
    stopped: () => false,
    wait: async (attempt) => {
      waits.push(attempt);
      return true;
    },
    onError: (error) => logged.push(error),
    onRetry: (failure) => retries.push(failure.code),
    ...overrides,
  };
  return { value, waits, retries, logged, dials: () => dials };
}

describe("reconnectLoop", () => {
  it("connects on the first try without waiting", async () => {
    const d = deps([]);
    expect(await reconnectLoop(d.value)).toEqual({ kind: "connected" });
    expect(d.waits).toEqual([]);
  });

  it("waits with a growing attempt count between network failures", async () => {
    const d = deps([new Error("down"), new Error("down")]);
    expect(await reconnectLoop(d.value)).toEqual({ kind: "connected" });
    expect(d.waits).toEqual([0, 1]);
    expect(d.retries).toEqual(["network", "network"]);
    expect(d.logged).toHaveLength(2);
    expect(d.dials()).toBe(3);
  });

  it("stops at a refused sign-in instead of retrying", async () => {
    const d = deps([new ProtocolError("needs_login", "Sign in first.")]);
    expect(await reconnectLoop(d.value)).toEqual({
      kind: "auth",
      failure: { code: "needs_login", detail: "Sign in first." },
    });
    expect(d.waits).toEqual([]);
    expect(d.retries).toEqual([]);
  });

  it("stops at a failed call on a live socket", async () => {
    const error = new FeatureError("profiles.list", new Error("boom"));
    const d = deps([error]);
    expect(await reconnectLoop(d.value)).toEqual({
      kind: "feature",
      method: "profiles.list",
      error,
    });
  });

  it("leaves when the user stops the link during a wait", async () => {
    const d = deps([new Error("down")], { wait: async () => false });
    expect(await reconnectLoop(d.value)).toEqual({ kind: "stopped" });
    expect(d.dials()).toBe(1);
  });

  it("does not dial at all once stopped", async () => {
    const d = deps([], { stopped: () => true });
    expect(await reconnectLoop(d.value)).toEqual({ kind: "stopped" });
    expect(d.dials()).toBe(0);
  });
});

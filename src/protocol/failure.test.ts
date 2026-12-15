import { describe, expect, it } from "vitest";
import { explainFailure, isAuthFailure, isTransportFailure, parseFailure } from "./failure";
import { RpcError } from "./frames";

describe("failure reporting", () => {
  it("keeps the method and the server message for a JSON-RPC error", () => {
    const error = new RpcError({ code: 4001, message: "invalid_params" });
    expect(explainFailure("session.list", error)).toBe("session.list: invalid_params (4001)");
    expect(parseFailure(error)).toEqual({ code: "rpc", detail: "rpc: invalid_params (4001)" });
    expect(isTransportFailure(error)).toBe(false);
  });

  it("still maps a transport string with a code prefix", () => {
    const parsed = parseFailure(new Error("invalid_credentials|wrong password"));
    expect(parsed.code).toBe("invalid_credentials");
    expect(isAuthFailure(parsed)).toBe(true);
    expect(parseFailure(new Error("connection reset")).code).toBe("network");
  });
});

/**
 * Connect failures versus feature failures.
 *
 * A JSON-RPC error (wrong params, unknown method, a domain refusal) means the
 * socket is up. It must not be reported as "the server could not be reached"
 * and must not send the user back to the login screen.
 */

import { redact } from "../debug";
import { RpcError } from "./frames";

export interface Failure {
  code: string;
  detail: string;
}

export class FeatureError extends Error {
  readonly method: string;
  readonly rpcCode: string;

  constructor(method: string, error: unknown) {
    super(explainFailure(method, error));
    this.name = "FeatureError";
    this.method = method;
    this.rpcCode = rpcCodeOf(error);
  }
}

export function rpcCodeOf(error: unknown): string {
  if (error instanceof FeatureError) return error.rpcCode;
  if (error instanceof RpcError) return String(error.code);
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code: unknown }).code != null
  ) {
    return String((error as { code: unknown }).code);
  }
  return "error";
}

export function explainFailure(method: string, error: unknown): string {
  const code = rpcCodeOf(error);
  const message = redact(error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, " ")
    .slice(0, 180);
  return `${method}: ${message} (${code})`;
}

/** True when the socket itself never became usable (or the credentials were refused). */
export function isTransportFailure(error: unknown): boolean {
  if (error instanceof RpcError || error instanceof FeatureError) return false;
  const message = error instanceof Error ? error.message : "";
  // An answered socket that simply did not reply in time is still an RPC failure.
  if (message.startsWith("request timed out:")) return false;
  return true;
}

export function parseFailure(error: unknown): Failure {
  if (error instanceof FeatureError) return { code: "rpc", detail: error.message };
  if (error instanceof RpcError) return { code: "rpc", detail: explainFailure("rpc", error) };
  const message = error instanceof Error ? error.message : String(error);
  const pipe = message.indexOf("|");
  if (pipe > 0) {
    return {
      code: message.slice(0, pipe),
      detail: redact(message.slice(pipe + 1))
        .replace(/\s+/g, " ")
        .slice(0, 180),
    };
  }
  return { code: "network", detail: redact(message).replace(/\s+/g, " ").slice(0, 180) };
}

export function isAuthFailure(failure: Failure): boolean {
  return (
    failure.code === "invalid_credentials" ||
    failure.code === "needs_login" ||
    failure.code === "invalid_url" ||
    failure.code === "unauthorized"
  );
}

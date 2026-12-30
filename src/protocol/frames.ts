/**
 * hermes-gateway-v1 frames.
 *
 * The WebSocket carries one JSON-RPC object per text message. The stdio
 * transport is newline-delimited, so a message that is not a single JSON
 * value is also accepted as NDJSON. Tickets never belong in these frames.
 */

export interface RpcErrorBody {
  code: number;
  message: string;
  data?: unknown;
}

export interface RpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: unknown;
}

export interface RpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: RpcErrorBody;
}

export interface GatewayEvent {
  type: string;
  session_id?: string;
  seq?: number;
  replay_epoch?: string;
  /** Live turn generation. Session authority refuses Stop when this does not match. */
  execution_generation?: number;
  /** CAS revision from session.info / session.updated. The next session.mutate must present it. */
  revision?: number;
  payload?: Record<string, unknown>;
  replayed?: boolean;
}

export interface ServerRequest {
  id: string | number;
  method: string;
  params: Record<string, unknown>;
  replayed?: boolean;
  /** Shown again because the answer given to it did not get through. */
  reopened?: boolean;
}

export type DecodedFrame =
  | { kind: "response"; response: RpcResponse }
  | { kind: "event"; event: GatewayEvent }
  | { kind: "request"; request: ServerRequest }
  | { kind: "ignore" };

export function encodeFrame(frame: unknown): string {
  return JSON.stringify(frame);
}

export function decodeFrames(raw: string): unknown[] {
  const text = raw.trim();
  if (!text) return [];
  try {
    return [JSON.parse(text) as unknown];
  } catch {
    const frames: unknown[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      frames.push(JSON.parse(trimmed) as unknown);
    }
    return frames;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function classifyFrame(value: unknown): DecodedFrame {
  if (!isRecord(value) || value.jsonrpc !== "2.0") return { kind: "ignore" };

  const method = value.method;
  if (method === "event" && isRecord(value.params) && typeof value.params.type === "string") {
    const params = value.params;
    const typeName = params.type as string;
    const event: GatewayEvent = { type: typeName };
    if (typeof params.session_id === "string") event.session_id = params.session_id;
    if (typeof params.seq === "number") event.seq = params.seq;
    if (typeof params.replay_epoch === "string") event.replay_epoch = params.replay_epoch;
    if (typeof params.execution_generation === "number")
      event.execution_generation = params.execution_generation;
    if (isRecord(params.payload)) event.payload = params.payload;
    const revision =
      typeof params.revision === "number"
        ? params.revision
        : isRecord(params.payload) && typeof params.payload.revision === "number"
          ? params.payload.revision
          : undefined;
    if (typeof revision === "number") event.revision = revision;
    return { kind: "event", event };
  }

  if (
    typeof method === "string" &&
    (typeof value.id === "string" || typeof value.id === "number")
  ) {
    return {
      kind: "request",
      request: {
        id: value.id,
        method,
        params: isRecord(value.params) ? value.params : {},
      },
    };
  }

  if ("result" in value || "error" in value) {
    const response: RpcResponse = {
      jsonrpc: "2.0",
      id: (value.id as string | number | null) ?? null,
    };
    if ("result" in value) response.result = value.result;
    if (isRecord(value.error) && typeof value.error.code === "number") {
      response.error = {
        code: value.error.code,
        message: typeof value.error.message === "string" ? value.error.message : "",
        data: value.error.data,
      };
    }
    return { kind: "response", response };
  }

  return { kind: "ignore" };
}

export class RpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(body: RpcErrorBody) {
    super(body.message || `JSON-RPC error ${body.code}`);
    this.name = "RpcError";
    this.code = body.code;
    this.data = body.data;
  }
}

export function isMethodNotFound(error: unknown): boolean {
  return error instanceof RpcError && error.code === -32601;
}

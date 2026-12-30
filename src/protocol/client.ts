import { unsupportedRequestError } from "../chat/clarify";
import { acceptsServerRequest } from "../chat/native";
import { classifyFrame, decodeFrames, encodeFrame, isMethodNotFound, RpcError } from "./frames";
import type { GatewayEvent, ServerRequest } from "./frames";
import type { FrameSocket } from "./socket";

export interface Cursor {
  seq: number;
  epoch: string;
  profile?: string;
}

export interface ReadyInfo {
  sessionAuthority: boolean;
  replayEpoch: string;
  heartbeat: boolean;
}

type EventHandler = (event: GatewayEvent) => void;
type RequestHandler = (request: ServerRequest) => void;
type CloseHandler = (info: { code: number }) => void;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * hermes-gateway-v1 session client.
 *
 * Reconnect is `attach` on a fresh socket (tickets are single-use). When this
 * client already has per-session cursors it parks live frames, asks
 * `session.events.since` with `last_sequence` and `replay_epoch`, then flushes
 * the parked frames, dropping sequence numbers it already applied.
 */
export class HermesClient {
  private socket: FrameSocket | null = null;
  private generation = 0;
  private nextId = 1;
  private readonly pending = new Map<string, Pending>();
  private readonly watermarks = new Map<string, Cursor>();
  private readonly eventHandlers = new Set<EventHandler>();
  private readonly requestHandlers = new Set<RequestHandler>();
  private readonly closeHandlers = new Set<CloseHandler>();
  private readonly deliveredRequests = new Set<string>();
  private replaying = new Set<string>();
  private parked = new Map<string, GatewayEvent[]>();
  private applyingReplay = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private processEpoch = "";
  private readyWait: ((info: ReadyInfo) => void) | null = null;
  private readyReject: ((error: Error) => void) | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly requestTimeoutMs = 30000) {}

  onEvent(handler: EventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  onServerRequest(handler: RequestHandler): () => void {
    this.requestHandlers.add(handler);
    return () => this.requestHandlers.delete(handler);
  }

  onClose(handler: CloseHandler): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  cursor(sessionId: string): Cursor | undefined {
    const cursor = this.watermarks.get(sessionId);
    return cursor ? { ...cursor } : undefined;
  }

  /**
   * Record a snapshot cursor (`session.resume` / `session.create`). A newer
   * sequence on the same epoch wins; a changed epoch replaces the cursor.
   */
  noteCursor(sessionId: string, seq: number, epoch: string, profile?: string): void {
    if (!sessionId || !Number.isFinite(seq)) return;
    const prev = this.watermarks.get(sessionId);
    const nextProfile = profile || prev?.profile;
    if (prev && prev.epoch === epoch && seq < prev.seq) {
      if (nextProfile && nextProfile !== prev.profile) {
        this.watermarks.set(sessionId, { ...prev, profile: nextProfile });
      }
      return;
    }
    this.watermarks.set(sessionId, { seq, epoch, profile: nextProfile });
  }

  async attach(socket: FrameSocket): Promise<ReadyInfo> {
    const generation = ++this.generation;
    this.clearHeartbeat();
    this.rejectPending(new Error("socket replaced"));
    const previous = this.socket;
    this.socket = socket;
    const replayIds = [...this.watermarks.keys()];
    if (replayIds.length > 0) {
      this.replaying = new Set(replayIds);
      this.parked = new Map();
    }
    const ready = this.waitForReady(generation);
    socket.subscribe({
      onFrame: (text) => {
        if (generation === this.generation) this.handleRaw(text);
      },
      onClose: (info) => {
        if (generation !== this.generation) return;
        this.handleClose(info);
      },
    });
    previous?.close();
    const info = await ready;
    try {
      await this.request("client.capabilities", { server_requests: true }, 5000);
    } catch (error) {
      if (!isMethodNotFound(error)) {
        // Advertising is required for server-driven prompts, but a timeout
        // here should not discard an otherwise usable socket.
      }
    }
    if (info.heartbeat && this.socket === socket) this.startHeartbeat(generation);
    if (replayIds.length > 0) await this.replayAll();
    // The calls above swallow their failures, so a socket that dropped
    // meanwhile must be reported here, or the caller would think it is up.
    if (this.socket !== socket) throw new Error("socket closed");
    return info;
  }

  close(): void {
    this.generation += 1;
    this.clearHeartbeat();
    this.socket?.close();
    this.socket = null;
    this.rejectReady();
    this.rejectPending(new Error("socket closed"));
  }

  request<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = this.requestTimeoutMs,
  ): Promise<T> {
    const id = `c${this.nextId++}`;
    const frame = encodeFrame({ jsonrpc: "2.0", id, method, params });
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.sendRaw(frame);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error("send failed"));
      }
    }).then((value) => {
      this.observeResult(method, params, value);
      return value;
    });
  }

  submitPrompt(params: { session_id: string; profile?: string; text: string }): Promise<unknown> {
    const submissionId = globalThis.crypto.randomUUID();
    return this.request("prompt.submit", { ...params, submission_id: submissionId });
  }

  answer(id: string | number, result: unknown): void {
    this.deliveredRequests.add(String(id));
    this.sendRaw(encodeFrame({ jsonrpc: "2.0", id, result }));
  }

  decline(id: string | number, method: string): void {
    this.deliveredRequests.add(String(id));
    this.sendRaw(
      encodeFrame({
        jsonrpc: "2.0",
        id,
        error: unsupportedRequestError(method),
      }),
    );
  }

  private observeResult(method: string, params: Record<string, unknown>, value: unknown): void {
    if (!value || typeof value !== "object") return;
    const body = value as Record<string, unknown>;
    if (method === "session.resume" || method === "session.create") {
      const sessionId =
        typeof body.session_id === "string" ? body.session_id : String(params.session_id ?? "");
      if (sessionId && typeof body.last_sequence === "number") {
        const profile = typeof params.profile === "string" ? params.profile : undefined;
        this.noteCursor(
          sessionId,
          body.last_sequence,
          typeof body.replay_epoch === "string" ? body.replay_epoch : "",
          profile,
        );
      }
    }
    if (
      method === "session.resume" ||
      method === "session.create" ||
      method === "session.events.since"
    ) {
      if (Array.isArray(body.open_requests)) this.deliverOpenRequests(body.open_requests);
    }
  }

  private async replayAll(): Promise<void> {
    const entries = [...this.watermarks.entries()];
    const gaps: string[] = [];
    try {
      for (const [sessionId, cursor] of entries) {
        let result: Record<string, unknown>;
        try {
          result = await this.request<Record<string, unknown>>(
            "session.events.since",
            {
              session_id: sessionId,
              last_sequence: cursor.seq,
              last_seen: cursor.seq,
              ...(cursor.profile ? { profile: cursor.profile } : {}),
              ...(cursor.epoch ? { replay_epoch: cursor.epoch } : {}),
            },
            10000,
          );
        } catch {
          continue;
        }
        if (result.snapshot_required === true) {
          this.watermarks.delete(sessionId);
          gaps.push(sessionId);
          continue;
        }
        const events = Array.isArray(result.events) ? result.events : [];
        this.applyingReplay = true;
        try {
          for (const event of events) {
            if (
              event &&
              typeof event === "object" &&
              typeof (event as GatewayEvent).type === "string"
            ) {
              this.dispatchEvent(event as GatewayEvent);
            }
          }
        } finally {
          this.applyingReplay = false;
        }
        if (typeof result.last_sequence === "number") {
          const epoch =
            typeof result.replay_epoch === "string" ? result.replay_epoch : cursor.epoch;
          this.noteCursor(sessionId, result.last_sequence, epoch);
        }
      }
    } finally {
      const parked = this.parked;
      this.parked = new Map();
      this.replaying = new Set();
      for (const sessionId of gaps) parked.delete(sessionId);
      for (const sessionId of gaps) {
        this.emit({
          type: "session.replay_gap",
          session_id: sessionId,
          payload: { snapshot_required: true },
        });
      }
      for (const events of parked.values()) {
        for (const event of events) this.dispatchEvent(event);
      }
    }
  }

  private waitForReady(generation: number): Promise<ReadyInfo> {
    this.readyReject?.(new Error("socket replaced"));
    this.readyReject = null;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    return new Promise((resolve, reject) => {
      this.readyWait = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        if (generation !== this.generation) return;
        this.readyWait = null;
        this.readyReject = null;
        reject(new Error("timed out waiting for gateway.ready"));
      }, 10000);
    });
  }

  private handleRaw(text: string): void {
    let frames: unknown[];
    try {
      frames = decodeFrames(text);
    } catch {
      this.emit({ type: "client.frame_error", payload: { message: "invalid JSON frame" } });
      return;
    }
    for (const frame of frames) {
      const decoded = classifyFrame(frame);
      if (decoded.kind === "event") this.dispatchEvent(decoded.event);
      else if (decoded.kind === "response")
        this.settle(decoded.response.id, decoded.response.result, decoded.response.error);
      else if (decoded.kind === "request") this.deliverRequest(decoded.request);
    }
  }

  private dispatchEvent(event: GatewayEvent): void {
    const sessionId = event.session_id;
    if (sessionId && this.replaying.has(sessionId) && !this.applyingReplay) {
      const queued = this.parked.get(sessionId) ?? [];
      queued.push(event);
      this.parked.set(sessionId, queued);
      return;
    }

    if (event.type === "gateway.ready") {
      const payload = event.payload ?? {};
      const info: ReadyInfo = {
        sessionAuthority: payload.session_authority === true,
        replayEpoch: typeof payload.replay_epoch === "string" ? payload.replay_epoch : "",
        heartbeat: payload.heartbeat === true,
      };
      this.processEpoch = info.replayEpoch;
      const wait = this.readyWait;
      this.readyWait = null;
      this.readyReject = null;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.readyTimer = null;
      wait?.(info);
    }

    if (sessionId && typeof event.seq === "number") {
      const epoch =
        event.replay_epoch || this.watermarks.get(sessionId)?.epoch || this.processEpoch;
      const prev = this.watermarks.get(sessionId);
      const sameEpoch = !prev || !prev.epoch || !epoch || prev.epoch === epoch;
      if (prev && sameEpoch && event.seq <= prev.seq) return;
      this.noteCursor(sessionId, event.seq, epoch);
    }

    this.emit(event);
  }

  private deliverRequest(request: ServerRequest): void {
    if (!acceptsServerRequest(request.method)) {
      this.decline(request.id, request.method);
      return;
    }
    this.deliver(request);
  }

  private deliverOpenRequests(entries: unknown[]): void {
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const body = entry as Record<string, unknown>;
      if (
        (typeof body.id !== "string" && typeof body.id !== "number") ||
        typeof body.method !== "string"
      )
        continue;
      const params =
        body.params && typeof body.params === "object"
          ? (body.params as Record<string, unknown>)
          : {};
      this.deliver({ id: body.id, method: body.method, params, replayed: true });
    }
  }

  private deliver(request: ServerRequest): void {
    const key = String(request.id);
    if (this.deliveredRequests.has(key)) return;
    if (!acceptsServerRequest(request.method)) return;
    this.deliveredRequests.add(key);
    for (const handler of this.requestHandlers) handler(request);
  }

  private settle(
    id: string | number | null,
    result: unknown,
    error?: { code: number; message: string; data?: unknown },
  ): void {
    if (id === null) return;
    const pending = this.pending.get(String(id));
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(String(id));
    if (error) pending.reject(new RpcError(error));
    else pending.resolve(result);
  }

  private emit(event: GatewayEvent): void {
    for (const handler of this.eventHandlers) handler(event);
  }

  private sendRaw(frame: string): void {
    if (!this.socket) throw new Error("gateway not connected");
    this.socket.send(frame);
  }

  private handleClose(info: { code: number }): void {
    this.clearHeartbeat();
    this.socket = null;
    this.rejectReady();
    this.rejectPending(new Error("socket closed"));
    for (const handler of this.closeHandlers) handler(info);
  }

  private rejectReady(): void {
    const reject = this.readyReject;
    this.readyWait = null;
    this.readyReject = null;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
    reject?.(new Error("socket closed"));
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private startHeartbeat(generation: number): void {
    this.clearHeartbeat();
    const timer = setInterval(() => {
      if (generation !== this.generation) return;
      void this.request("gateway.ping", {}, 10000).catch(() => {
        // A missed ping is an RPC failure. Closing here used to drop the
        // listeners and, once the transport followed, the socket itself.
      });
    }, 15000);
    (timer as { unref?: () => void }).unref?.();
    this.heartbeat = timer;
  }

  private clearHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}

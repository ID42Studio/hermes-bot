import { RpcError, type GatewayEvent } from "../protocol/frames";

/** How long a busy chat can sit without events before we ask the gateway if the turn is actually over. */
export const TURN_QUIET_MS = 12_000;

export interface TurnView {
  streaming: boolean;
  generation: number | null;
  /** Session the user stopped. Late events for that turn must not mark it busy again. */
  held: string | null;
}

export function idleTurn(): TurnView {
  return { streaming: false, generation: null, held: null };
}

export function generationOf(event: {
  execution_generation?: unknown;
  payload?: Record<string, unknown> | null;
}): number | null {
  const payload = event.payload ?? {};
  const raw =
    typeof event.execution_generation === "number"
      ? event.execution_generation
      : payload.execution_generation;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

/** Desktop Stop is `session.interrupt` with the session id. Session authority also requires the live execution generation; `0` is stale and does not stop the turn. */
export function interruptParams(
  sessionId: string,
  profile: string,
  generation: number | null,
): Record<string, unknown> {
  const params: Record<string, unknown> = { session_id: sessionId };
  if (profile) params.profile = profile;
  if (generation != null && generation > 0) params.execution_generation = generation;
  return params;
}

export function isStaleGeneration(error: unknown): boolean {
  if (error instanceof RpcError) {
    const reason =
      error.data && typeof error.data === "object"
        ? (error.data as { reason?: unknown }).reason
        : "";
    if (reason === "stale_generation" || error.message.includes("stale_generation")) return true;
  }
  return error instanceof Error && error.message.includes("stale_generation");
}

export function onUserStop(view: TurnView, sessionId: string): TurnView {
  return { streaming: false, generation: view.generation, held: sessionId };
}

export function onUserSend(view: TurnView): TurnView {
  return { streaming: true, generation: view.generation, held: null };
}

export function onSnapshot(
  view: TurnView,
  sessionId: string,
  running: boolean,
  generation: number | null,
): TurnView {
  const nextGeneration = generation ?? view.generation;
  if (view.held === sessionId)
    return { streaming: false, generation: nextGeneration, held: sessionId };
  return { streaming: running, generation: nextGeneration, held: view.held };
}

export interface TurnDecision {
  view: TurnView;
  /** When false, the event may update the transcript but must not bring the status line or the stop button back. */
  showLive: boolean;
}

function liveKind(type: string): boolean {
  return (
    type === "message.start" ||
    type === "message.delta" ||
    type === "message.interim" ||
    type === "reasoning.delta" ||
    type === "thinking.delta" ||
    type === "tool.generating" ||
    type === "tool.start" ||
    type === "tool.progress" ||
    type === "tool.complete" ||
    type === "reasoning.available"
  );
}

/**
 * Fold one gateway event into the turn.
 * A Stop holds the session idle until the user sends again, or a newer generation starts.
 */
export function onGatewayEvent(view: TurnView, event: GatewayEvent): TurnDecision {
  const generation = generationOf(event);
  const newer = generation != null && view.generation != null && generation > view.generation;
  const sameSession = !event.session_id || view.held == null || event.session_id === view.held;
  if (view.held && sameSession && !newer) {
    return {
      view: { streaming: false, generation: generation ?? view.generation, held: view.held },
      showLive: false,
    };
  }
  const released: TurnView = newer
    ? { ...view, held: null, generation }
    : { ...view, generation: generation ?? view.generation };
  let streaming = released.streaming;
  if (
    event.type === "message.start" ||
    event.type === "message.delta" ||
    event.type === "message.interim"
  )
    streaming = true;
  if (event.type === "message.complete" || event.type === "error" || event.type === "turn.end")
    streaming = false;
  if (event.type === "session.info") {
    if (event.payload?.running === false) streaming = false;
    if (event.payload?.running === true) streaming = true;
  }
  const showLive = streaming || (liveKind(event.type) && event.type !== "message.complete");
  return { view: { ...released, streaming }, showLive: streaming ? showLive : false };
}

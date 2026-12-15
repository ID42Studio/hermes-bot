import { ProtocolError } from "../protocol/auth";
import {
  explainFailure,
  FeatureError,
  isAuthFailure,
  isTransportFailure,
  parseFailure,
  type Failure,
} from "../protocol/failure";

/**
 * The link decisions behind `useChat`: what a failed dial means for the
 * screen, and the reconnect loop. The hook owns the socket and the React
 * state; everything here takes plain values so it can be tested without one.
 */

export type LinkStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";
export type AppPhase = "boot" | "onboarding" | "chat";

/** The failure shown on the sign-in screen or the offline banner. */
export function connectFailure(error: unknown): Failure {
  if (error instanceof ProtocolError) return { code: error.code, detail: error.message };
  return parseFailure(error);
}

/** A dial that starts while the link is up reads as a reconnect, not a first connect. */
export function dialStatus(current: LinkStatus): LinkStatus {
  return current === "open" ? "reconnecting" : "connecting";
}

/**
 * What a failed dial means.
 *
 * - `feature`: the socket opened but a follow-up call (profiles, rooms) failed.
 *   The link is usable, so the app stays in chat and only notes the method.
 * - `transport`: the socket never became usable. `auth` says whether the
 *   credentials or URL were refused, which sends the user back to sign in.
 */
export type DialFailure =
  | { kind: "feature"; method: string; failure: Failure }
  | { kind: "transport"; failure: Failure; auth: boolean };

export function classifyDialFailure(error: unknown, fallbackMethod: string): DialFailure {
  if (!isTransportFailure(error)) {
    return {
      kind: "feature",
      method: error instanceof FeatureError ? error.method : fallbackMethod,
      failure: {
        code: "rpc",
        detail: error instanceof Error ? error.message : explainFailure(fallbackMethod, error),
      },
    };
  }
  const failure = connectFailure(error);
  return { kind: "transport", failure, auth: isAuthFailure(failure) };
}

/** A refused sign-in always returns to onboarding; a dropped link keeps an open chat on screen. */
export function phaseAfterDialFailure(current: AppPhase, auth: boolean): AppPhase {
  if (auth) return "onboarding";
  return current === "chat" ? current : "onboarding";
}

/** Whether a wake-up signal (tab visible, network back) should dial again. */
export function shouldRedial(input: {
  phase: AppPhase;
  stopped: boolean;
  status: LinkStatus;
}): boolean {
  return input.phase === "chat" && !input.stopped && input.status !== "open";
}

export interface ReconnectDeps {
  /** Open a socket and attach the client. Throws when either step fails. */
  dial: () => Promise<void>;
  stopped: () => boolean;
  /** Wait out one retry. Resolves `false` when the link was stopped meanwhile. */
  wait: (attempt: number) => Promise<boolean>;
  /** Called for every failed attempt, before it is classified. */
  onError?: (error: unknown) => void;
  /** Called for a transport failure that will be retried. */
  onRetry?: (failure: Failure) => void;
}

export type ReconnectEnd =
  | { kind: "connected" }
  | { kind: "stopped" }
  | { kind: "feature"; method: string; error: unknown }
  | { kind: "auth"; failure: Failure };

/**
 * Dial until the link is back, the user stops it, or a failure that waiting
 * will not fix (a refused sign-in, or a call that failed on a live socket).
 */
export async function reconnectLoop(deps: ReconnectDeps): Promise<ReconnectEnd> {
  let attempt = 0;
  while (!deps.stopped()) {
    try {
      await deps.dial();
      return { kind: "connected" };
    } catch (error) {
      deps.onError?.(error);
      const outcome = classifyDialFailure(error, "reconnect");
      if (outcome.kind === "feature") return { kind: "feature", method: outcome.method, error };
      if (outcome.auth) return { kind: "auth", failure: outcome.failure };
      deps.onRetry?.(outcome.failure);
      const keepGoing = await deps.wait(attempt);
      attempt += 1;
      if (!keepGoing) return { kind: "stopped" };
    }
  }
  return { kind: "stopped" };
}

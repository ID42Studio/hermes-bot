import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** Show the slow-step line once a server action has been running this long. */
export const SLOW_AFTER_MS = 3000;

/**
 * True after `active` has stayed true for `delayMs`.
 * Turning `active` off hides the flag immediately, including when the timer
 * has not fired yet.
 */
export function useSlowFlag(active: boolean, delayMs = SLOW_AFTER_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);
  return slow;
}

/** Inline message for a failed server action. Blank errors use the fallback. */
export function actionErrorText(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const text = raw.replace(/\s+/g, " ").trim();
  return text || fallback;
}

export type PendingRunOptions = {
  /** Map a thrown error to the inline message. Defaults to the error text. */
  describe?: (error: unknown, fallback: string) => string;
};

/**
 * One in-flight server action.
 *
 * `run` ignores a second call while one is in flight. On failure it stores the
 * message and clears the pending flag so the form can be edited and retried.
 * On success the flag stays set until `finish` or unmount, so a dialog that
 * closes on success does not flash back to the idle label.
 */
export function usePendingAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const slow = useSlowFlag(pending);
  const pendingRef = useRef(false);

  const run = useCallback(
    async (
      work: () => Promise<void>,
      fallback: string,
      options?: PendingRunOptions,
    ): Promise<boolean> => {
      if (pendingRef.current) return false;
      pendingRef.current = true;
      setPending(true);
      setError("");
      try {
        await work();
        return true;
      } catch (failure) {
        const describe = options?.describe ?? actionErrorText;
        setError(describe(failure, fallback));
        pendingRef.current = false;
        setPending(false);
        return false;
      }
    },
    [],
  );

  const finish = useCallback(() => {
    pendingRef.current = false;
    setPending(false);
  }, []);

  return { pending, slow, error, setError, run, finish };
}

/** Disables every control inside while a server action is in flight. */
export function LockedFields(props: { locked: boolean; children: ReactNode }) {
  return (
    <fieldset className="plain" disabled={props.locked}>
      {props.children}
    </fieldset>
  );
}

export function PendingButton(props: {
  pending: boolean;
  label: string;
  pendingLabel: string;
  className?: string;
  disabled?: boolean;
  type?: "submit" | "button";
  testId?: string;
  /** An icon before the label, swapped for the spinner while pending. */
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const className = props.className ?? "primary";
  return (
    <button
      className={props.pending ? `${className} pending` : className}
      type={props.type ?? "submit"}
      disabled={props.disabled || props.pending}
      aria-busy={props.pending || undefined}
      data-testid={props.testId}
      onClick={props.onClick}
    >
      {props.pending ? <span className="btn-spinner" aria-hidden="true" /> : (props.icon ?? null)}
      {props.pending ? props.pendingLabel : props.label}
    </button>
  );
}

/** Subtle step line shown only after the action has been slow. */
export function PendingNote(props: { show: boolean; text: string; testId?: string }) {
  if (!props.show || !props.text) return null;
  return (
    <p className="pending-note" role="status" data-testid={props.testId ?? "pending-status"}>
      {props.text}
    </p>
  );
}

export function FormError(props: { text: string; testId?: string }) {
  if (!props.text) return null;
  return (
    <p className="banner" role="alert" data-testid={props.testId ?? "form-error"}>
      {props.text}
    </p>
  );
}

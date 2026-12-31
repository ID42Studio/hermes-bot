export interface Coalescer {
  /** Ask for a run. Calls that come during a run, or right after it, share one more run. */
  request: () => void;
  /** Forget the run that is waiting. One already on its way finishes. */
  cancel: () => void;
}

/**
 * Turns a burst of calls into few runs: the first call runs at once, and the
 * ones that arrive before `gapMs` has passed since that run ended become a
 * single later run, so the last change is never missed.
 */
export function coalesce(run: () => Promise<void>, gapMs: number): Coalescer {
  let running = false;
  let asked = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const start = () => {
    running = true;
    asked = false;
    void run()
      .catch(() => {
        // The caller reports its own failures; the next request runs again.
      })
      .then(() => {
        running = false;
        timer = setTimeout(() => {
          timer = null;
          if (asked) start();
        }, gapMs);
      });
  };

  return {
    request() {
      if (running || timer) asked = true;
      else start();
    },
    cancel() {
      asked = false;
    },
  };
}

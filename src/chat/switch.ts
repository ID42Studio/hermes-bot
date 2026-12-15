/**
 * Sidebar switches must not keep the previous conversation on screen.
 * A slow history response is applied only when its generation is still current.
 */

export interface ViewSwap<T> {
  generation: number;
  key: string;
  /** `null` means there is no cache yet, so the screen shows a skeleton. */
  items: T[] | null;
}

export function emptySwap<T>(): ViewSwap<T> {
  return { generation: 0, key: "", items: null };
}

export function beginSwap<T>(
  current: ViewSwap<T>,
  key: string,
  cached: T[] | undefined,
): ViewSwap<T> {
  return {
    generation: current.generation + 1,
    key,
    items: cached ?? null,
  };
}

/** Returns the next view, or null when this load belongs to a conversation the user already left. */
export function commitSwap<T>(
  current: ViewSwap<T>,
  generation: number,
  key: string,
  items: T[],
): ViewSwap<T> | null {
  if (current.generation !== generation || current.key !== key) return null;
  return { ...current, items };
}

/** Stream and history events apply only when they name the conversation on screen. */
export function eventMatches(selected: string | null, incoming: string | undefined): boolean {
  if (!selected || !incoming) return false;
  return selected === incoming;
}

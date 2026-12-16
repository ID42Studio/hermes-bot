/**
 * What changed on a gateway while another one was open.
 *
 * Hermes Bot keeps one gateway's socket at a time, so it hears nothing from
 * the others. When it leaves a gateway it writes down a mark for each bot
 * chat (message count and last line) and each room (last log sequence).
 * When it comes back, the first previews it loads are compared with those
 * marks, and the chats that moved are flagged as news. The marks are read
 * once and removed, so a plain restart never claims news.
 */

export interface GatewayMarks {
  bots: Record<string, string>;
  rooms: Record<string, string>;
}

interface Stored extends GatewayMarks {
  at: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** One key per gateway scope; the host's own scope may be empty. */
export function marksKey(scope: string): string {
  return `hermes-bot.gateway-left.${scope || "host"}`;
}

export function botMark(messageCount: number | null, lastLine: string): string {
  return `${messageCount ?? ""}|${lastLine}`;
}

export function roomMark(lastSeq: number | undefined): string {
  return lastSeq === undefined ? "" : String(lastSeq);
}

export function saveLeftMarks(
  scope: string,
  marks: GatewayMarks,
  storage: StorageLike | null = browserStorage(),
  now = Date.now(),
): void {
  if (!storage) return;
  const stored: Stored = { at: now, bots: { ...marks.bots }, rooms: { ...marks.rooms } };
  try {
    storage.setItem(marksKey(scope), JSON.stringify(stored));
  } catch {
    // Storage can be full or blocked; the news is a nicety.
  }
}

function record(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, mark] of Object.entries(value)) {
    if (typeof mark === "string") out[key] = mark;
  }
  return out;
}

/** The marks written when this gateway was last left, removed as they are read. */
export function takeLeftMarks(
  scope: string,
  storage: StorageLike | null = browserStorage(),
): GatewayMarks | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(marksKey(scope));
    if (raw === null) return null;
    storage.removeItem(marksKey(scope));
    const parsed = JSON.parse(raw) as Partial<Stored>;
    return { bots: record(parsed.bots), rooms: record(parsed.rooms) };
  } catch {
    return null;
  }
}

/**
 * The ids whose mark moved. An id that was not there before is news too
 * (a bot or room made while away); an id without a mark now is not.
 */
export function changedSince(
  before: Record<string, string>,
  now: Record<string, string>,
): string[] {
  return Object.keys(now).filter((id) => now[id] !== "" && before[id] !== now[id]);
}

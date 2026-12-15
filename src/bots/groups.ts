/**
 * Roster sections, not a second roster.
 *
 * A group is one string in `ui_meta["hermes-bots"].group` — the same block this
 * app already writes the avatar color to, and the same field the Hermes desktop
 * plugin keeps its own groups in. Nothing new is stored, so groups created on the
 * desktop show up on the phone, and the reverse.
 *
 * The write takes the same careful path as the color: list again, rebase on the
 * server's current block, send the revision we saw, and retry when another client
 * got there first. A group save must never clobber an avatar, a pet, or the pinned
 * chat that another machine just wrote.
 */

import { hermesBotMeta, type ProfileAppearance } from "./avatar";

/** Long enough for a real label, short enough to stay a header in the sidebar. */
export const GROUP_MAX_LENGTH = 24;

/** Keys this client must not write back: they are another client's business. */
const LOCAL_ONLY = new Set(["image", "pet", "chat"]);

const ATTEMPTS = 3;

export interface GroupSection<T> {
  name: string;
  bots: T[];
}

export interface GroupedRoster<T> {
  /** Bots with no group, in the order the roster arrived. */
  ungrouped: T[];
  /** Alphabetical, and never empty: a section with no members is dropped. */
  sections: GroupSection<T>[];
}

interface Named {
  name: string;
}

/** The stored group, trimmed, or null when there is none worth showing. */
export function botGroup(profile: ProfileAppearance): string | null {
  const { meta } = hermesBotMeta(profile);
  const raw = meta.group;
  if (typeof raw !== "string") return null;
  return normalizeGroup(raw);
}

export function normalizeGroup(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return trimmed.slice(0, GROUP_MAX_LENGTH);
}

/**
 * Partition the roster into ungrouped bots first and alphabetical sections after.
 * Ungrouped staying on top is deliberate: a bot created on another machine has no
 * group yet, and it must not disappear under a heading nobody expects.
 */
export function groupRoster<T extends Named>(
  roster: T[],
  groupOf: (bot: T) => string | null,
): GroupedRoster<T> {
  const ungrouped: T[] = [];
  const buckets = new Map<string, T[]>();
  for (const bot of roster) {
    const group = groupOf(bot);
    if (!group) {
      ungrouped.push(bot);
      continue;
    }
    const bucket = buckets.get(group);
    if (bucket) bucket.push(bot);
    else buckets.set(group, [bot]);
  }
  const sections = [...buckets.entries()]
    .map(([name, bots]) => ({ name, bots }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return { ungrouped, sections };
}

export type GroupSaveOutcome = "saved" | "unsupported" | "failed";

interface Requester {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

interface ConfigureResult {
  applied?: {
    ui_meta?: boolean;
    ui_meta_conflicts?: Record<string, unknown>;
    ui_meta_revisions?: Record<string, number>;
  };
}

/**
 * Store `group` on the profile, or clear it when `group` is null.
 * Returns `unsupported` for a gateway that predates the ui_meta contract: the
 * caller keeps a local copy rather than reporting a save that did not happen.
 */
export async function saveBotGroup(
  client: Requester,
  name: string,
  group: string | null,
): Promise<GroupSaveOutcome> {
  const wanted = group === null ? null : normalizeGroup(group);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const listed = await client.request<{ profiles?: ProfileAppearance[] }>("profiles.list", {
      include_sessions: false,
    });
    const row = listed.profiles?.find((profile) => profile.name === name);
    if (!row) return "failed";
    const { meta, revision } = hermesBotMeta(row);
    const base = Object.fromEntries(
      Object.entries(meta).filter(([key]) => !LOCAL_ONLY.has(key) && key !== "group"),
    );
    const block = wanted === null ? base : { ...base, group: wanted };
    const params: Record<string, unknown> = { name, ui_meta: { "hermes-bots": block } };
    if (revision !== null) params.ui_meta_expected_revisions = { "hermes-bots": revision };
    const result = await client.request<ConfigureResult>("profiles.configure", params);
    if (result?.applied?.ui_meta === true) return "saved";
    if (!result?.applied?.ui_meta_conflicts) {
      return result?.applied && typeof result.applied === "object" ? "failed" : "unsupported";
    }
  }
  return "failed";
}

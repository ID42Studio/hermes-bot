import { hermesBotMeta, type ProfileAppearance } from "./avatar";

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

export type ColorSaveOutcome = "saved" | "unsupported" | "failed";

/** Keys Hermes desktop keeps out of a ui_meta write (data URLs and chat state). */
const LOCAL_ONLY = new Set(["image", "pet", "chat"]);

const ATTEMPTS = 3;

/**
 * Store the avatar color where Hermes keeps it: `ui_meta["hermes-bots"].color`.
 * Each try rebases on the server's current block and sends its revision, so a
 * concurrent edit from another client is re-read instead of overwritten.
 */
export async function saveHermesColor(
  client: Requester,
  name: string,
  color: string,
): Promise<ColorSaveOutcome> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const listed = await client.request<{ profiles?: ProfileAppearance[] }>("profiles.list", {
      include_sessions: false,
    });
    const row = listed.profiles?.find((profile) => profile.name === name);
    if (!row) return "failed";
    const { meta, revision } = hermesBotMeta(row);
    const base = Object.fromEntries(Object.entries(meta).filter(([key]) => !LOCAL_ONLY.has(key)));
    const params: Record<string, unknown> = {
      name,
      ui_meta: { "hermes-bots": { ...base, color } },
    };
    if (revision !== null) params.ui_meta_expected_revisions = { "hermes-bots": revision };
    const result = await client.request<ConfigureResult>("profiles.configure", params);
    if (result?.applied?.ui_meta === true) return "saved";
    if (!result?.applied?.ui_meta_conflicts) {
      return result?.applied && typeof result.applied === "object" ? "failed" : "unsupported";
    }
  }
  return "failed";
}

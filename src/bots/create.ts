/**
 * profiles.create, made safe against a reply that never arrives.
 *
 * Creating a profile copies files and can restart the gateway, so the reply can
 * miss the request timeout (or the socket can drop) while the server still
 * finishes the work. A JSON-RPC error is a real refusal. Anything else is
 * ambiguous: the profile list is read again, and a profile that is there counts
 * as created.
 */

import { FeatureError } from "../protocol/failure";
import { RpcError } from "../protocol/frames";

/**
 * A fresh profile seeds the bundled skills in a subprocess (up to 60 s) and runs the
 * default-plugins preflight (up to 120 s) before the gateway answers. Hermes uses
 * five minutes for this call (CREATE_RPC_TIMEOUT in hermes_cli/profile_provision_gateway.py).
 */
export const PROFILE_CREATE_TIMEOUT_MS = 300_000;

/** Times the list is read after an ambiguous failure, and the wait between reads. */
const CONFIRM_ATTEMPTS = 3;
const CONFIRM_GAP_MS = 2_000;

interface ProfileClient {
  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T>;
}

export interface CreateOutcome<Row extends { name: string }> {
  /** The profile list read after the create, when one was read. */
  rows: Row[] | null;
  /** True when the reply was lost and the list showed the profile anyway. */
  recovered: boolean;
}

/** True when the gateway answered with a refusal, so the create surely did not happen. */
export function isDefiniteRefusal(error: unknown): boolean {
  return error instanceof RpcError || error instanceof FeatureError;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function listProfiles<Row extends { name: string }>(
  client: ProfileClient,
): Promise<Row[]> {
  const listed = await client.request<{ profiles?: Row[] }>("profiles.list", {
    include_sessions: false,
  });
  return listed.profiles ?? [];
}

/**
 * Send profiles.create. When the reply is lost, look for `name` in the profile
 * list before reporting a failure. Throws the original error when the profile
 * is still missing.
 */
export async function createProfile<Row extends { name: string }>(
  client: ProfileClient,
  params: Record<string, unknown> & { name: string },
  options: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<CreateOutcome<Row>> {
  try {
    await client.request("profiles.create", params, PROFILE_CREATE_TIMEOUT_MS);
    return { rows: null, recovered: false };
  } catch (error) {
    if (isDefiniteRefusal(error)) throw error;
    const sleep = options.sleep ?? wait;
    for (let attempt = 0; attempt < CONFIRM_ATTEMPTS; attempt += 1) {
      if (attempt > 0) await sleep(CONFIRM_GAP_MS);
      try {
        const rows = await listProfiles<Row>(client);
        if (rows.some((row) => row.name === params.name)) return { rows, recovered: true };
      } catch {
        // The gateway may still be busy with the create. Try again.
      }
    }
    throw error;
  }
}

/** True when two profile lists hold the same rows, in the same order. */
export function sameProfileRows(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, index) => JSON.stringify(row) === JSON.stringify(b[index]));
}

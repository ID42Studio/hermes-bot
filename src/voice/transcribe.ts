import { bytesToBase64 } from "../attach/bytes";
import { gatewayRest } from "../protocol/rest";
import { bareMime } from "./recording";

/**
 * Sends one recorded clip to the gateway and returns what was said.
 * Throws `voice-empty` when the gateway heard nothing (it answers an empty transcript, not an error).
 */
export async function transcribeClip(
  base: string,
  profile: string,
  mime: string,
  bytes: Uint8Array,
): Promise<string> {
  const type = bareMime(mime);
  const query = profile ? `?profile=${encodeURIComponent(profile)}` : "";
  const body = (await gatewayRest(base, "POST", `/api/audio/transcribe${query}`, {
    data_url: `data:${type};base64,${bytesToBase64(bytes)}`,
    mime_type: type,
  })) as { transcript?: unknown } | null;
  const transcript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
  if (!transcript) throw new Error("voice-empty");
  return transcript;
}

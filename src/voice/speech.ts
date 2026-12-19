import { bytesFromBase64 } from "../attach/bytes";
import { directiveProse, splitDirectives } from "../chat/directives";
import { stripFileMentions } from "../files/refs";
import { gatewayRest } from "../protocol/rest";

/**
 * Reading replies aloud. Hermes Agent serves `POST /api/audio/speak` with the
 * profile's own TTS provider (Edge, ElevenLabs, OpenAI and others, set under
 * `tts:` on the gateway). It cleans markdown and emoji itself and answers one
 * audio clip as a data URL.
 */

/** Long replies are cut here, at a sentence end when there is one, so one tap never reads a whole report. */
export const SPEAK_MAX_CHARS = 4000;

/** The words of a reply worth saying: no preview directives, no file paths, no code blocks. */
export function speakableText(reply: string, max = SPEAK_MAX_CHARS): string {
  const prose = stripFileMentions(directiveProse(splitDirectives(reply)))
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (prose.length <= max) return prose;
  const cut = prose.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}

export interface SpokenClip {
  mime: string;
  bytes: Uint8Array;
}

/** Splits `data:audio/mpeg;base64,...` into its type and bytes. */
export function clipFromDataUrl(dataUrl: string): SpokenClip {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl.trim());
  if (!match) throw new Error("speak|Invalid audio from the gateway");
  return { mime: match[1].toLowerCase(), bytes: bytesFromBase64(match[2]) };
}

/** Asks the gateway to say `text` with the bot's voice. */
export async function synthesizeSpeech(
  base: string,
  profile: string,
  text: string,
): Promise<SpokenClip> {
  const query = profile ? `?profile=${encodeURIComponent(profile)}` : "";
  const body = (await gatewayRest(base, "POST", `/api/audio/speak${query}`, { text })) as {
    data_url?: unknown;
  } | null;
  if (typeof body?.data_url !== "string") throw new Error("speak|No audio from the gateway");
  return clipFromDataUrl(body.data_url);
}

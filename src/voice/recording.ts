/**
 * Voice input for the composer: the device records, the gateway transcribes.
 *
 * Hermes Agent serves `POST /api/audio/transcribe` with the profile's own STT
 * provider (local Whisper, Groq, OpenAI and others, set under `stt:` on the
 * gateway). The clip never leaves the device for anything but that route.
 */

/** Container and codec choices, best first. WebView2 and Android Chromium take webm/opus, WebKit takes mp4. */
export const VOICE_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

/** The gateway refuses a clip over 25 MiB. Five minutes of opus stays far under it. */
export const VOICE_MAX_SECONDS = 300;

export type VoiceProblem = "denied" | "noMic" | "busyMic" | "unsupported" | "empty" | "failed";

/** The first container the recorder can write, or "" to let it pick its own default. */
export function pickVoiceMime(isTypeSupported: (mime: string) => boolean): string {
  for (const mime of VOICE_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      // Some WebKit builds throw on a codec string they do not know.
    }
  }
  return "";
}

/** True when this webview can open the microphone and record it. */
export function voiceCaptureSupported(
  scope: {
    navigator?: { mediaDevices?: { getUserMedia?: unknown } };
    MediaRecorder?: unknown;
  } = globalThis as never,
): boolean {
  return (
    typeof scope.navigator?.mediaDevices?.getUserMedia === "function" &&
    typeof scope.MediaRecorder === "function"
  );
}

/** "0:07", "1:30". */
export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Adds what was said after what is already typed, with one space or line between them. */
export function joinTranscript(current: string, spoken: string): string {
  const said = spoken.trim();
  if (!said) return current;
  if (!current.trim()) return said;
  return /\s$/.test(current) ? `${current}${said}` : `${current} ${said}`;
}

/** The bare MIME type the gateway keys its file extension on ("audio/webm;codecs=opus" → "audio/webm"). */
export function bareMime(mime: string): string {
  return (mime.split(";", 1)[0] ?? "").trim().toLowerCase() || "audio/webm";
}

/** Maps a capture or gateway failure to the line the composer shows. */
export function voiceProblem(error: unknown): { problem: VoiceProblem; detail: string } {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return { problem: "denied", detail: "" };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return { problem: "noMic", detail: "" };
  if (name === "NotReadableError" || name === "AbortError")
    return { problem: "busyMic", detail: "" };
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message === "voice-empty") return { problem: "empty", detail: "" };
  // An older gateway has no transcription route; a newer one may not expose it on this surface.
  if (/^http\|HTTP (404|405)\b/.test(message)) return { problem: "unsupported", detail: "" };
  if (/^invalid_url\|/.test(message)) return { problem: "unsupported", detail: "" };
  const detail = message.replace(/^[a-z_]+\|/, "").replace(/^HTTP \d+:\s*/, "");
  return { problem: "failed", detail: detail.trim() };
}

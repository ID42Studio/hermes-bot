/**
 * Diagnostics for a failed gateway call. The line names the method and the
 * error text, with credential-shaped values removed. It is not a user banner.
 */

const SECRET_PAIR =
  /(password|passwd|sudo|ticket|cookie|authorization|secret|set-cookie|api_key|apikey)(\s*[=:]\s*)(\S+)/gi;
const SECRET_JSON =
  /("(?:api_key|password|secret|authorization|ticket|set-cookie)"\s*:\s*")([^"]*)(")/gi;

export function redact(text: string): string {
  return text.replace(SECRET_JSON, "$1[redacted]$3").replace(SECRET_PAIR, "$1=[redacted]");
}

export function logRequestFailure(method: string, error: unknown): void {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "error";
  const message = redact(error instanceof Error ? error.message : String(error));
  console.warn(`[hermes-bot] request failed method=${method} code=${code} message=${message}`);
}

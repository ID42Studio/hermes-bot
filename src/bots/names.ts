/** Profile ids follow Hermes: lowercase, letters, digits, '-' or '_', up to 64 characters. */

const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const RESERVED = new Set([
  "default",
  "hermes",
  "test",
  "tmp",
  "root",
  "sudo",
  "chat",
  "model",
  "gateway",
  "setup",
  "login",
  "logout",
  "status",
  "cron",
  "doctor",
  "config",
  "sessions",
  "profile",
  "plugins",
  "skills",
  "tools",
]);

export type NameProblem = "empty" | "invalid" | "reserved";

export function canonicalProfileName(input: string): string {
  const stripped = input.trim();
  if (!stripped) return "";
  if (stripped.toLowerCase() === "default") return "default";
  return stripped.toLowerCase();
}

export function profileNameProblem(input: string): NameProblem | null {
  const name = canonicalProfileName(input);
  if (!name) return "empty";
  if (RESERVED.has(name)) return "reserved";
  if (!PROFILE_ID.test(name)) return "invalid";
  return null;
}

/** Edit-time check. Unlike create, this does not lowercase: TESSS is invalid. */
export function profileIdProblem(input: string): NameProblem | null {
  const name = input.trim();
  if (!name) return "empty";
  if (RESERVED.has(name)) return "reserved";
  if (!PROFILE_ID.test(name)) return "invalid";
  return null;
}

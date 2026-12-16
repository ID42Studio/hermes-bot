import { apiBase } from "../protocol/relay";
import { avatarColor } from "../bots/avatar";
import { storedAvatarColor, type ColorBook } from "../bots/colors";
import type { MessageKey } from "../i18n";
import type { ProfileRow } from "./useChat";

/** Avatar colors are kept per gateway: the host, or the host's relay to another one. */
export function colorFor(profile: ProfileRow, server: string, book: ColorBook): string {
  return avatarColor(profile, storedAvatarColor(book, apiBase(server), profile.name));
}

export function labelFor(profile: ProfileRow): string {
  return profile.display_name || profile.name;
}

export function roomSubtitle(
  room: { members: { display_name?: string; profile: string }[] },
  line: { speaker: string; text: string } | undefined,
  you: string,
): string {
  if (!line?.text)
    return room.members.map((member) => member.display_name || member.profile).join(", ");
  const speaker = line.speaker || you;
  return speaker ? `${speaker}: ${line.text}` : line.text;
}

export function bannerText(t: (key: MessageKey) => string, code: string, detail: string): string {
  if (code === "rpc" && detail) return detail;
  const friendly = t(`error.${code}` as MessageKey);
  if (!detail || detail === friendly) return friendly;
  return `${friendly} (${detail})`;
}

export function Wing() {
  return (
    <svg className="wing" viewBox="0 0 180 90" aria-hidden="true">
      <path
        d="M18 62c28-6 48-28 62-48 8 22 22 40 48 52-28 4-58 8-92 6-8-12-14-16-18-10z"
        fill="#2a3cc7"
      />
      <path
        d="M36 58c22-4 40-20 54-38 4 16 16 30 36 40-24 2-50 6-76 4-6-4-10-6-14-6z"
        fill="#6d7cf0"
        opacity="0.85"
      />
    </svg>
  );
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

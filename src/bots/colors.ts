/** Avatar colors chosen in this app. The gateway profile has no color field we own. */

const STORAGE_KEY = "hermes-bot.avatar-colors";

export interface AvatarSwatch {
  id: string;
  color: string;
}

export const AVATAR_SWATCHES: AvatarSwatch[] = [
  { id: "black", color: "#1a1a1a" },
  { id: "brown", color: "#8a5a3b" },
  { id: "red", color: "#d64545" },
  { id: "orange", color: "#e06a1f" },
  { id: "amber", color: "#d9922b" },
  { id: "yellow", color: "#c9a227" },
  { id: "green", color: "#2f9e62" },
  { id: "teal", color: "#1aa6a6" },
  { id: "blue", color: "#2a3cc7" },
  { id: "purple", color: "#7a4db3" },
  { id: "pink", color: "#d45d9c" },
  { id: "grey", color: "#6b6b6b" },
];

export type ColorBook = Record<string, Record<string, string>>;

function validColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function readAvatarColors(): ColorBook {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const book: ColorBook = {};
    for (const [server, profiles] of Object.entries(parsed)) {
      if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) continue;
      const row: Record<string, string> = {};
      for (const [name, color] of Object.entries(profiles)) {
        if (validColor(color)) row[name] = color;
      }
      if (Object.keys(row).length > 0) book[server] = row;
    }
    return book;
  } catch {
    return {};
  }
}

export function writeAvatarColor(server: string, profile: string, color: string): ColorBook {
  const book = readAvatarColors();
  const row = { ...(book[server] ?? {}) };
  if (validColor(color)) row[profile] = color;
  else delete row[profile];
  if (Object.keys(row).length > 0) book[server] = row;
  else delete book[server];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(book));
  } catch {
    // Private mode can reject localStorage. The open session still uses the in-memory book.
  }
  return book;
}

export function storedAvatarColor(book: ColorBook, server: string, profile: string): string | null {
  const color = book[server]?.[profile];
  return validColor(color) ? color : null;
}

/** Move a saved color when a profile id actually changes. */
export function renameAvatarColor(server: string, from: string, to: string): ColorBook {
  const book = readAvatarColors();
  const row = book[server];
  if (!row || !row[from] || from === to) return book;
  row[to] = row[from];
  delete row[from];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(book));
  } catch {
    // Keep the in-memory book even when storage is blocked.
  }
  return book;
}

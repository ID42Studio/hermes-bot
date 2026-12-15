import type { FileKind } from "../files/refs";

export type LibraryFilter = "all" | "media" | "files";
export type LibraryBucket = "today" | "week" | "older";

export interface DatedFile {
  name: string;
  kind: FileKind;
  at: number;
}

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Images are media. Everything else is a file. */
export function matchesLibraryFilter(kind: FileKind, filter: LibraryFilter): boolean {
  if (filter === "media") return kind === "image";
  if (filter === "files") return kind !== "image";
  return true;
}

export function libraryBucket(at: number, now: number): LibraryBucket {
  const today = startOfDay(now);
  if (at >= today) return "today";
  if (at >= today - 6 * DAY) return "week";
  return "older";
}

export function selectLibraryFiles<T extends DatedFile>(
  files: T[],
  query: string,
  filter: LibraryFilter,
): T[] {
  const needle = query.trim().toLowerCase();
  return files.filter((file) => {
    if (needle && !file.name.toLowerCase().includes(needle)) return false;
    return matchesLibraryFilter(file.kind, filter);
  });
}

export function groupLibraryFiles<T extends DatedFile>(
  files: T[],
  now: number,
): { bucket: LibraryBucket; files: T[] }[] {
  const order: LibraryBucket[] = ["today", "week", "older"];
  return order
    .map((bucket) => ({
      bucket,
      files: files.filter((file) => libraryBucket(file.at, now) === bucket),
    }))
    .filter((group) => group.files.length > 0);
}

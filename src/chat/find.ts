/** Indexes of the texts that contain the query, ignoring case and accents. */
export function findMatches(texts: string[], query: string): number[] {
  const needle = fold(query.trim());
  if (!needle) return [];
  const hits: number[] = [];
  texts.forEach((text, index) => {
    if (fold(text).includes(needle)) hits.push(index);
  });
  return hits;
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Next position in a ring of n hits, starting from the newest when nothing is selected. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return step === 1 ? count - 1 : count - 1;
  return (current + step + count) % count;
}

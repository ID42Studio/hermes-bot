/** Decides when a PDF page may paint. App ticks never paint; zoom and a debounced resize do. */

export const RESIZE_DEBOUNCE_MS = 150;

export interface PaintGate {
  loads: number;
  paints: number;
  loaded: boolean;
  zoom: number;
  width: number;
  pendingWidth: number | null;
  cache: string[];
}

export function createPaintGate(): PaintGate {
  return { loads: 0, paints: 0, loaded: false, zoom: 1, width: 0, pendingWidth: null, cache: [] };
}

/** The document is fetched once. A later call with the same gate does not count as another load. */
export function loadDocument(gate: PaintGate): PaintGate {
  if (gate.loaded) return gate;
  return { ...gate, loaded: true, loads: gate.loads + 1 };
}

/** A clock tick (the tasks panel, status, a websocket) must not schedule a paint. */
export function noteTick(gate: PaintGate): PaintGate {
  return gate;
}

export function paintKey(page: number, zoom: number, width: number): string {
  return `${page}@${zoom}@${width}`;
}

export function claimPaint(
  gate: PaintGate,
  page: number,
  zoom: number,
  width: number,
): { gate: PaintGate; fresh: boolean } {
  const key = paintKey(page, zoom, width);
  if (gate.cache.includes(key)) return { gate, fresh: false };
  return {
    gate: {
      ...gate,
      zoom,
      width: width || gate.width,
      cache: [...gate.cache, key],
      paints: gate.paints + 1,
    },
    fresh: true,
  };
}

/** Same width is an echo of our own canvas and is ignored. A real change only arms the debounce. */
export function queueResize(gate: PaintGate, width: number): { gate: PaintGate; wait: boolean } {
  if (!width || width === gate.width) return { gate: { ...gate, pendingWidth: null }, wait: false };
  if (width === gate.pendingWidth) return { gate, wait: true };
  return { gate: { ...gate, pendingWidth: width }, wait: true };
}

export function flushResize(gate: PaintGate): PaintGate {
  if (gate.pendingWidth == null || gate.pendingWidth === gate.width)
    return { ...gate, pendingWidth: null };
  return { ...gate, width: gate.pendingWidth, pendingWidth: null };
}

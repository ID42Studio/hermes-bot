import { REASONING_EFFORTS } from "../chat/session-policy";
import type { ModelOption } from "../chat/native";
import { scopedKey } from "../connection-scope";

const RECENT_LIMIT = 4;

/** Names the gateway slug does not title-case cleanly. */
const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  google: "Google",
  groq: "Groq",
  minimax: "MiniMax",
  mistral: "Mistral",
  nous: "Nous",
  ollama: "Ollama",
  "ollama-cloud": "Ollama Cloud",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  xai: "xAI",
};

export interface MenuAnchor {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MenuViewport {
  width: number;
  height: number;
}

export interface MenuPlacement {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "below" | "above";
}

export type ModelMenuRow =
  | { kind: "heading"; id: string; label: string }
  | { kind: "model"; key: string; model: ModelOption; pinned: boolean };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function providerLabel(slug: string): string {
  const trimmed = slug.trim();
  if (!trimmed) return "";
  const known = PROVIDER_NAMES[trimmed.toLowerCase()];
  if (known) return known;
  return trimmed.replace(/[_-]+/g, " ").replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

export function readRecentModelIds(storage: Pick<Storage, "getItem"> | null): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(scopedKey("recent-models"));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.length > 0)
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function rememberRecentModel(storage: StorageLike | null, id: string): string[] {
  const next = [id, ...readRecentModelIds(storage).filter((item) => item !== id)].slice(
    0,
    RECENT_LIMIT,
  );
  try {
    storage?.setItem(scopedKey("recent-models"), JSON.stringify(next));
  } catch {
    // Private mode can reject localStorage. The in-memory list still updates.
  }
  return next;
}

function matches(model: ModelOption, needle: string): boolean {
  if (!needle) return true;
  return (
    model.label.toLowerCase().includes(needle) ||
    model.id.toLowerCase().includes(needle) ||
    model.provider.toLowerCase().includes(needle)
  );
}

function byLabel(left: ModelOption, right: ModelOption): number {
  return (
    left.label.localeCompare(right.label, undefined, { sensitivity: "base" }) ||
    left.id.localeCompare(right.id)
  );
}

function modelRow(model: ModelOption, section: string, pinned: boolean): ModelMenuRow {
  return { kind: "model", key: `${section}:${model.provider}:${model.id}`, model, pinned };
}

/**
 * Search, pin the current model, then recent picks, then the catalog.
 * Providers stay grouped only when more than one is visible. The current
 * model's provider leads; everything else is alphabetical.
 */
export function arrangeModelMenu(input: {
  models: ModelOption[];
  currentId: string;
  query: string;
  recentIds: string[];
  labels: { current: string; recent: string };
}): { rows: ModelMenuRow[]; options: ModelOption[] } {
  const needle = input.query.trim().toLowerCase();
  const visible = input.models.filter((model) => matches(model, needle));
  const current = input.models.find((model) => model.id === input.currentId);
  const rows: ModelMenuRow[] = [];

  if (!needle && current) {
    rows.push({ kind: "heading", id: "current", label: input.labels.current });
    rows.push(modelRow(current, "pin", true));
  }

  if (!needle) {
    const recent = input.recentIds
      .map((id) => input.models.find((model) => model.id === id))
      .filter((model): model is ModelOption => !!model && model.id !== current?.id)
      .slice(0, 3);
    if (recent.length > 0) {
      rows.push({ kind: "heading", id: "recent", label: input.labels.recent });
      for (const model of recent) rows.push(modelRow(model, "recent", false));
    }
  }

  const listed = !needle && current ? visible.filter((model) => model.id !== current.id) : visible;
  const providers = [...new Set(listed.map((model) => model.provider))];
  const grouped = providers.filter((provider) => provider.trim()).length > 1;
  const orderedProviders = [...providers].sort((left, right) => {
    if (current && left === current.provider) return -1;
    if (current && right === current.provider) return 1;
    return providerLabel(left).localeCompare(providerLabel(right), undefined, {
      sensitivity: "base",
    });
  });

  if (!grouped) {
    for (const model of [...listed].sort(byLabel)) rows.push(modelRow(model, "all", false));
  } else {
    for (const provider of orderedProviders) {
      const models = listed.filter((model) => model.provider === provider).sort(byLabel);
      if (models.length === 0) continue;
      rows.push({
        kind: "heading",
        id: `provider:${provider || "none"}`,
        label: providerLabel(provider) || provider,
      });
      for (const model of models) rows.push(modelRow(model, "list", false));
    }
  }

  return { rows, options: rows.flatMap((row) => (row.kind === "model" ? [row.model] : [])) };
}

/** Keep a fixed popover inside the viewport, flipping above the chip when the space below is short. */
export function placeModelMenu(input: {
  anchor: MenuAnchor;
  viewport: MenuViewport;
  width?: number;
  margin?: number;
  gap?: number;
}): MenuPlacement {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 6;
  const wanted = input.width ?? 340;
  const width = Math.max(220, Math.min(wanted, input.viewport.width - margin * 2));
  const rawLeft = input.anchor.right - width;
  const left = Math.max(margin, Math.min(rawLeft, input.viewport.width - width - margin));
  const spaceBelow = input.viewport.height - input.anchor.bottom - margin - gap;
  const spaceAbove = input.anchor.top - margin - gap;
  const below = spaceBelow >= 280 || spaceBelow >= spaceAbove;
  const maxHeight = Math.max(180, Math.min(560, below ? spaceBelow : spaceAbove));
  if (below) {
    return {
      top: input.anchor.bottom + gap,
      left,
      width,
      maxHeight,
      placement: "below",
    };
  }
  return {
    bottom: input.viewport.height - input.anchor.top + gap,
    left,
    width,
    maxHeight,
    placement: "above",
  };
}

/**
 * How far a horizontal scroller must move so the child is fully visible.
 * Zero when it already fits. A child that is already on screen stays put,
 * so the start of the row is not scrolled away to center the selection.
 */
export function revealScrollDelta(
  view: { left: number; right: number },
  child: { left: number; right: number },
): number {
  if (child.left < view.left) return child.left - view.left;
  if (child.right > view.right) return child.right - view.right;
  return 0;
}

/** Levels the segmented control should offer. One level is not a choice. */
export function reasoningChoices(levels: string[]): string[] {
  const known = REASONING_EFFORTS.filter((level) => levels.includes(level));
  const ordered = known.length > 0 ? [...known] : levels.filter((level) => level.length > 0);
  return ordered.length > 1 ? ordered : [];
}

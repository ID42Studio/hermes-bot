import { AVATAR_SHAPES, type AvatarShape } from "./avatar-shapes";
import { AVATAR_SWATCHES } from "./colors";
import { sha256Hex } from "./sha256";

export { AVATAR_SHAPES, type AvatarShape } from "./avatar-shapes";

/**
 * Procedural bot avatars. The color is Hermes's own (`ui_meta["hermes-bots"].color`,
 * the field the Hermes desktop app writes). The shape comes from SHA-256 of the
 * name and the color, unless the profile pins one with `meta.shape`. The avatar
 * is the solid shape only. The catalog is versioned: editing or reordering it
 * changes every unpinned avatar.
 */
export const AVATAR_CATALOG_VERSION = 4;

/**
 * Retired pin ids. Covers the shipped 0.6 catalog, the 32-shape set, and the
 * study ids those shapes used before they were renamed. Each one resolves to
 * the closest of the 16. An id that is not here falls back to the hash.
 */
const LEGACY_SHAPE_IDS: Record<string, string> = {
  circle: "circulo",
  orbit: "circulo",
  ring: "circulo",
  orbita: "circulo",
  twins: "capsula",
  d: "capsula",
  drop: "gota",
  leaf: "gota",
  folha: "gota",
  pera: "gota",
  quadrado: "squircle",
  grid: "squircle",
  corte: "squircle",
  bilhete: "squircle",
  base: "squircle",
  dupla: "squircle",
  balao: "squircle",
  torre: "squircle",
  hexagon: "hexagono",
  hex: "hexagono",
  octagon: "hexagono",
  pentagon: "pentagono",
  pent: "pentagono",
  diamond: "losango",
  kite: "losango",
  bowtie: "losango",
  prisma: "losango",
  diagonal: "losango",
  chevron: "losango",
  selo: "gato",
  blossom: "flor",
  pinwheel: "flor",
  petals: "flor",
  petalas: "flor",
  crescent: "onda",
  seixo: "onda",
  arch: "fantasma",
  arco: "fantasma",
  shield: "escudo",
  non: "cogumelo",
  rele: "cogumelo",
  triangle: "triangulo",
  arrowhead: "triangulo",
  trio: "triangulo",
  trevo: "triangulo",
  ovo: "triangulo",
  trapezio: "triangulo",
  hourglass: "triangulo",
  bolt: "triangulo",
  casa: "triangulo",
  star: "estrela",
  spark: "estrela",
  asterisk: "estrela",
  plus: "estrela",
  cross: "estrela",
  sunburst: "estrela",
  coroa: "estrela",
};

/** The per-bot block Hermes keeps in profile.yaml and returns in profiles.list. */
export interface HermesBotMeta {
  color?: string;
  shape?: string;
  custom?: boolean;
  /** Roster section, written by this app and by the Hermes desktop plugin alike. */
  group?: string | null;
  [key: string]: unknown;
}

export interface ProfileAppearance {
  name: string;
  ui_meta?: Record<string, unknown>;
  ui_meta_revisions?: Record<string, number>;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function hermesBotMeta(profile: ProfileAppearance): {
  meta: HermesBotMeta;
  revision: number | null;
} {
  const raw = profile.ui_meta?.["hermes-bots"];
  const meta = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as HermesBotMeta) : {};
  const revisions = profile.ui_meta_revisions;
  const revision =
    revisions && typeof revisions === "object"
      ? Math.max(0, Number(revisions["hermes-bots"] ?? 0) || 0)
      : null;
  return { meta, revision };
}

/** The id that seeds the hash. Profile ids are already lowercase; this keeps clients aligned. */
export function avatarSeed(id: string): string {
  return id.normalize("NFC").trim().toLowerCase();
}

export function avatarDigest(id: string): string {
  return sha256Hex(avatarSeed(id));
}

/**
 * The shape seed is the id and the color together ("default|#d45d9c"), so the
 * same id in another color gets another shape. Both come from Hermes, so every
 * client computes the same seed.
 */
export function shapeSeed(id: string, color: string): string {
  return `${avatarSeed(id)}|${color.trim().toLowerCase()}`;
}

export function shapeIndex(id: string, color: string): number {
  return parseInt(sha256Hex(shapeSeed(id, color)).slice(0, 8), 16) % AVATAR_SHAPES.length;
}

/** Where the inner symbol sits. Most shapes are centered; a few are not. */
export function shapeSignalOffset(shape: AvatarShape): readonly [number, number] {
  if ("signalCenter" in shape) {
    const [cx, cy] = shape.signalCenter;
    return [cx - 16, cy - 16];
  }
  return [0, 0];
}

/**
 * A current id, or the closest shape when the pin still uses a retired id.
 * An unknown id returns null so the caller can fall back to the hash.
 */
export function pinnedAvatarShape(id: string): AvatarShape | null {
  const direct = AVATAR_SHAPES.find((shape) => shape.id === id);
  if (direct) return direct;
  const mapped = LEGACY_SHAPE_IDS[id];
  if (!mapped) return null;
  return AVATAR_SHAPES.find((shape) => shape.id === mapped) ?? null;
}

/** A shape the user picked in Hermes wins; otherwise the hash of name and color decides. */
export function avatarShape(profile: ProfileAppearance, color: string): AvatarShape {
  const { meta } = hermesBotMeta(profile);
  if (meta.custom === true && typeof meta.shape === "string") {
    const pinned = pinnedAvatarShape(meta.shape);
    if (pinned) return pinned;
  }
  const index = shapeIndex(profile.name, color);
  return AVATAR_SHAPES[index] ?? AVATAR_SHAPES[0];
}

/**
 * A color kept on this device wins: it exists only while Hermes could not take
 * the pick (an older gateway). Then the Hermes color, then a stable swatch.
 */
export function avatarColor(profile: ProfileAppearance, stored: string | null): string {
  if (stored && HEX.test(stored)) return stored;
  const { meta } = hermesBotMeta(profile);
  if (typeof meta.color === "string" && HEX.test(meta.color.trim())) return meta.color.trim();
  const legacy = profile.ui_meta?.color;
  if (typeof legacy === "string" && HEX.test(legacy.trim())) return legacy.trim();
  const index = parseInt(avatarDigest(profile.name).slice(8, 16), 16) % AVATAR_SWATCHES.length;
  return AVATAR_SWATCHES[index].color;
}

/** Relative luminance (WCAG) of a hex color. */
export function avatarLuminance(color: string): number {
  const value = HEX.test(color) ? color.slice(1) : "2a3cc7";
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16) / 255);
  const lum = (channel: number) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lum(r) + 0.7152 * lum(g) + 0.0722 * lum(b);
}

/** Near-black colors get a light tile in dark mode so the shape stays visible. */
export function avatarIsDeep(color: string): boolean {
  return avatarLuminance(color) < 0.05;
}

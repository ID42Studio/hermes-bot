import { describe, expect, it } from "vitest";
import {
  AVATAR_SHAPES,
  avatarColor,
  avatarIsDeep,
  avatarSeed,
  avatarShape,
  hermesBotMeta,
  shapeIndex,
  shapeSeed,
} from "./avatar";
import { sha256Hex } from "./sha256";

describe("procedural avatars", () => {
  it("has 16 distinct shapes in catalog order", () => {
    expect(AVATAR_SHAPES.map((shape) => shape.id)).toEqual([
      "circulo",
      "capsula",
      "gota",
      "nuvem",
      "squircle",
      "hexagono",
      "pentagono",
      "losango",
      "gato",
      "flor",
      "onda",
      "fantasma",
      "escudo",
      "cogumelo",
      "triangulo",
      "estrela",
    ]);
  });

  it("derives the shape from SHA-256 of the normalized id and the color", () => {
    expect(avatarSeed("  Hermes ")).toBe("hermes");
    expect(shapeSeed(" Hermes", "#D45D9C ")).toBe("hermes|#d45d9c");
    const expected = parseInt(sha256Hex("hermes|#d45d9c").slice(0, 8), 16) % 16;
    expect(shapeIndex("Hermes", "#D45D9C")).toBe(expected);
    expect(avatarShape({ name: "hermes" }, "#d45d9c")).toBe(AVATAR_SHAPES[expected]);
    const names = ["hermes", "river", "atlas", "apollo", "marvin", "orion", "pesquisa", "default"];
    expect(new Set(names.map((name) => shapeIndex(name, "#d64545"))).size).toBeGreaterThan(3);
    const colors = ["#1c1c1c", "#8a5a3c", "#d64545", "#e06a1f", "#2f9e5e", "#2a3cc7", "#d45d9c"];
    expect(new Set(colors.map((color) => shapeIndex("hermes", color))).size).toBeGreaterThan(3);
  });

  it("keeps a shape the user picked in Hermes", () => {
    const profile = {
      name: "hermes",
      ui_meta: { "hermes-bots": { shape: "hexagon", custom: true } },
    };
    expect(avatarShape(profile, "#d64545").id).toBe("hexagono");
    expect(
      avatarShape(
        { name: "hermes", ui_meta: { "hermes-bots": { shape: "shield", custom: true } } },
        "#d64545",
      ).id,
    ).toBe("escudo");
    const legacy: Record<string, string> = {
      circle: "circulo",
      orbita: "circulo",
      hex: "hexagono",
      pent: "pentagono",
      prisma: "losango",
      selo: "gato",
      seixo: "onda",
      rele: "cogumelo",
      trevo: "triangulo",
      petalas: "flor",
      quadrado: "squircle",
      non: "cogumelo",
      star: "estrela",
      squircle: "squircle",
      flor: "flor",
    };
    for (const [pinned, id] of Object.entries(legacy)) {
      expect(
        avatarShape(
          { name: "hermes", ui_meta: { "hermes-bots": { shape: pinned, custom: true } } },
          "#d64545",
        ).id,
      ).toBe(id);
    }
    expect(
      avatarShape(
        {
          name: "hermes",
          ui_meta: { "hermes-bots": { shape: "sigil-3", custom: true } },
        },
        "#d64545",
      ),
    ).toBe(AVATAR_SHAPES[shapeIndex("hermes", "#d64545")]);
  });

  it("prefers a color kept on this device, then Hermes, then the hash", () => {
    const fromHermes = {
      name: "a",
      ui_meta: { "hermes-bots": { color: "#d64545" }, color: "#000000" },
      ui_meta_revisions: { "hermes-bots": 3 },
    };
    expect(avatarColor(fromHermes, null)).toBe("#d64545");
    expect(avatarColor(fromHermes, "#123456")).toBe("#123456");
    expect(hermesBotMeta(fromHermes).revision).toBe(3);
    expect(avatarColor({ name: "a", ui_meta: { color: "#e06a1f" } }, null)).toBe("#e06a1f");
    expect(avatarColor({ name: "a" }, "#123456")).toBe("#123456");
    expect(avatarColor({ name: "a" }, null)).toBe(avatarColor({ name: "A" }, null));
    expect(hermesBotMeta({ name: "a" }).revision).toBeNull();
  });

  it("flags near-black colors for a light tile in dark mode", () => {
    expect(avatarIsDeep("#1c1c1c")).toBe(true);
    expect(avatarIsDeep("#2a3cc7")).toBe(false);
    expect(avatarIsDeep("#c9a227")).toBe(false);
  });
});

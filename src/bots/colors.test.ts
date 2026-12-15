import { beforeEach, describe, expect, it } from "vitest";
import {
  AVATAR_SWATCHES,
  readAvatarColors,
  renameAvatarColor,
  storedAvatarColor,
  writeAvatarColor,
} from "./colors";
import { profileNameEditable, profileNameNote } from "./edit";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key),
    clear: () => memory.clear(),
  },
});

describe("bot avatar colors", () => {
  beforeEach(() => localStorage.clear());

  it("keeps twelve swatches and stores a color per server and profile", () => {
    expect(AVATAR_SWATCHES).toHaveLength(12);
    expect(new Set(AVATAR_SWATCHES.map((swatch) => swatch.color)).size).toBe(12);

    writeAvatarColor("https://hermes.example", "dev", "#2a3cc7");
    writeAvatarColor("https://hermes.example", "pesquisa", "#e06a1f");
    writeAvatarColor("https://other.example", "dev", "#1a1a1a");

    const book = readAvatarColors();
    expect(storedAvatarColor(book, "https://hermes.example", "dev")).toBe("#2a3cc7");
    expect(storedAvatarColor(book, "https://other.example", "dev")).toBe("#1a1a1a");
    expect(storedAvatarColor(book, "https://hermes.example", "missing")).toBeNull();

    renameAvatarColor("https://hermes.example", "dev", "produto");
    expect(storedAvatarColor(readAvatarColors(), "https://hermes.example", "produto")).toBe(
      "#2a3cc7",
    );
    expect(storedAvatarColor(readAvatarColors(), "https://hermes.example", "dev")).toBeNull();
  });

  it("edits every profile name through the dashboard rename route", () => {
    expect(profileNameEditable("dev")).toBe(true);
    expect(profileNameEditable("default")).toBe(true);
    expect(profileNameNote("default")).toBe("default");
    expect(profileNameNote("dev")).toBe("id");
  });
});

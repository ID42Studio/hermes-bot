import { describe, expect, it } from "vitest";
import { detectLocale, translate } from "./index";

describe("locale detection", () => {
  it("uses Brazilian Portuguese for pt device languages and English otherwise", () => {
    expect(detectLocale(["pt-BR", "en"])).toBe("pt-BR");
    expect(detectLocale(["pt"])).toBe("pt-BR");
    expect(detectLocale(["en-US"])).toBe("en");
    expect(detectLocale([])).toBe("en");
    expect(detectLocale(["es-ES", "en"])).toBe("en");
  });

  it("falls back to English when a catalog entry is missing", () => {
    expect(translate("en", "app.name")).toBe("Hermes Bot");
    expect(translate("pt-BR", "nav.cancel")).toBe("Cancelar");
    expect(translate("pt-BR", "tray.recent")).toBe("Bots recentes");
    expect(translate("en", "tray.recent")).toBe("Recent bots");
    expect(translate("pt-BR", "tray.quit")).toBe("Encerrar Hermes Bot");
    expect(translate("en", "tray.open")).toBe("Open Hermes Bot");
    expect(translate("en", "tray.settings")).toBe("Settings…");
  });

  it("names an untitled attachment in the active language", () => {
    expect(translate("en", "attach.untitled")).toBe("Attachment");
    expect(translate("pt-BR", "attach.untitled")).toBe("Anexo");
  });

  it("explains the unencrypted gateway warning in both languages", () => {
    expect(translate("en", "onboarding.insecure")).toContain("https");
    expect(translate("pt-BR", "onboarding.insecure")).toContain("sem criptografia");
  });
});

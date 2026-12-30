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

  it("uses Simplified Chinese for zh device languages", () => {
    expect(detectLocale(["zh-CN"])).toBe("zh-CN");
    expect(detectLocale(["zh"])).toBe("zh-CN");
    expect(detectLocale(["zh-Hans-CN", "en"])).toBe("zh-CN");
    expect(detectLocale(["zh-TW", "en"])).toBe("zh-CN");
    expect(detectLocale(["en-US", "zh-CN"])).toBe("en");
    expect(detectLocale(["en-US", "pt-BR"])).toBe("pt-BR");
  });

  it("translates the catalog into Simplified Chinese", () => {
    expect(translate("zh-CN", "nav.cancel")).toBe("取消");
    expect(translate("zh-CN", "settings.langZh")).toBe("简体中文");
    expect(translate("zh-CN", "onboarding.title")).toBe("登录 Hermes");
    expect(translate("zh-CN", "about.title")).toBe("关于 Hermes Bot");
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

  it("names the About dialog and its tray item in both languages", () => {
    expect(translate("en", "about.title")).toBe("About Hermes Bot");
    expect(translate("pt-BR", "about.title")).toBe("Sobre o Hermes Bot");
    expect(translate("en", "tray.about")).toBe("About Hermes Bot");
    expect(translate("pt-BR", "tray.about")).toBe("Sobre o Hermes Bot");
    expect(translate("en", "about.version").replace("{version}", "0.8.0")).toBe("Version 0.8.0");
    expect(translate("pt-BR", "about.version").replace("{version}", "0.8.0")).toBe("Versão 0.8.0");
    expect(translate("pt-BR", "about.copy")).toBe("Copiar detalhes");
  });

  it("names an untitled attachment in the active language", () => {
    expect(translate("en", "attach.untitled")).toBe("Attachment");
    expect(translate("pt-BR", "attach.untitled")).toBe("Anexo");
  });

  it("names the vault actions in both languages", () => {
    expect(translate("en", "vault.save.submit")).toBe("Save and sign in");
    expect(translate("en", "vault.save.decline")).toBe("Don't save");
    expect(translate("en", "vault.unlock.decline")).toBe("Keep locked");
    expect(translate("pt-BR", "vault.save.submit")).toBe("Salvar e entrar");
    expect(translate("pt-BR", "vault.save.decline")).toBe("Não salvar");
    expect(translate("pt-BR", "vault.unlock.decline")).toBe("Manter bloqueado");
    expect(translate("pt-BR", "secret.env")).toBe("Variável de ambiente");
  });

  it("explains the unencrypted gateway warning in both languages", () => {
    expect(translate("en", "onboarding.insecure")).toContain("https");
    expect(translate("pt-BR", "onboarding.insecure")).toContain("sem criptografia");
  });
});

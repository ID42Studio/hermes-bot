import { en, type MessageKey } from "./en";
import { ptBR } from "./pt-BR";
import { zhCN } from "./zh-CN";

export type Locale = "pt-BR" | "en" | "zh-CN";
export type { MessageKey };

const catalogs: Record<Locale, Record<MessageKey, string>> = {
  en,
  "pt-BR": ptBR,
  "zh-CN": zhCN,
};

const STORAGE_KEY = "hermes-bot.locale";

/**
 * Brazilian Portuguese when the device lists pt, Simplified Chinese for any zh
 * it lists ahead of English, English otherwise.
 */
export function detectLocale(languages: readonly string[] = navigatorLanguages()): Locale {
  let englishFirst = false;
  for (const tag of languages) {
    const lower = tag.toLowerCase();
    if (lower.startsWith("pt")) return "pt-BR";
    if (lower.startsWith("zh") && !englishFirst) return "zh-CN";
    if (lower.startsWith("en")) englishFirst = true;
  }
  return "en";
}

function navigatorLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  if (navigator.languages?.length) return [...navigator.languages];
  return navigator.language ? [navigator.language] : [];
}

export function readLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "en" || stored === "pt-BR" || stored === "zh-CN") return stored;
  } catch {
    // Private mode can reject localStorage. Fall through to the device language.
  }
  return detectLocale();
}

export function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Ignore a storage failure. The in-memory locale still applies.
  }
}

export function translate(locale: Locale, key: MessageKey): string {
  return catalogs[locale][key] ?? catalogs.en[key] ?? key;
}

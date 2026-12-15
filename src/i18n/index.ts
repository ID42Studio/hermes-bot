import { en, type MessageKey } from "./en";
import { ptBR } from "./pt-BR";

export type Locale = "pt-BR" | "en";
export type { MessageKey };

const catalogs: Record<Locale, Record<MessageKey, string>> = {
  en,
  "pt-BR": ptBR,
};

const STORAGE_KEY = "hermes-bot.locale";

/** Brazilian Portuguese when the device asks for pt; English otherwise. */
export function detectLocale(languages: readonly string[] = navigatorLanguages()): Locale {
  for (const tag of languages) {
    if (tag.toLowerCase().startsWith("pt")) return "pt-BR";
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
    if (stored === "en" || stored === "pt-BR") return stored;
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

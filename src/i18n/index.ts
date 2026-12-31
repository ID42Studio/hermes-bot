import { en, type MessageKey } from "./en";
import { ptBR } from "./pt-BR";
import { zhCN } from "./zh-CN";

export type { MessageKey };

/** Every language the app offers, by its own name, in the order the pickers list them. */
export const LANGUAGES = [
  { locale: "en", name: "English" },
  { locale: "pt-BR", name: "Português (Brasil)" },
  { locale: "es", name: "Español" },
  { locale: "fr", name: "Français" },
  { locale: "de", name: "Deutsch" },
  { locale: "ru", name: "Русский" },
  { locale: "ja", name: "日本語" },
  { locale: "zh-CN", name: "简体中文" },
  { locale: "zh-TW", name: "繁體中文" },
] as const;

export type Locale = (typeof LANGUAGES)[number]["locale"];

type Catalog = Record<MessageKey, string>;

const catalogs: Partial<Record<Locale, Catalog>> & { en: Catalog } = {
  en,
  "pt-BR": ptBR,
  "zh-CN": zhCN,
};

/** Catalogs kept out of the main bundle. Each one is fetched when its language is used. */
const loaders: Partial<Record<Locale, () => Promise<Catalog>>> = {
  es: () => import("./es").then((module) => module.es),
  fr: () => import("./fr").then((module) => module.fr),
  de: () => import("./de").then((module) => module.de),
  ru: () => import("./ru").then((module) => module.ru),
  ja: () => import("./ja").then((module) => module.ja),
  "zh-TW": () => import("./zh-TW").then((module) => module.zhTW),
};

export function localeReady(locale: Locale): boolean {
  return catalogs[locale] !== undefined;
}

/** Load a language's catalog. `translate` answers in English until this resolves. */
export async function loadLocale(locale: Locale): Promise<void> {
  const load = loaders[locale];
  if (load && !localeReady(locale)) catalogs[locale] = await load();
}

export function languageName(locale: Locale): string {
  return LANGUAGES.find((language) => language.locale === locale)?.name ?? locale;
}

const STORAGE_KEY = "hermes-bot.locale";

/** The catalog for one device language tag, or null when the app has none. */
function matchLocale(tag: string): Locale | null {
  const [language, ...rest] = tag.toLowerCase().split("-");
  if (language === "pt") return "pt-BR";
  if (language === "zh") {
    if (rest.includes("hans")) return "zh-CN";
    return rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  }
  return LANGUAGES.find(({ locale }) => locale === language)?.locale ?? null;
}

/**
 * The first language of the device that the app has. Portuguese also wins when
 * the device lists it after English; any other language has to come before it.
 */
export function detectLocale(languages: readonly string[] = navigatorLanguages()): Locale {
  let englishFirst = false;
  for (const tag of languages) {
    const locale = matchLocale(tag);
    if (locale === "en") englishFirst = true;
    else if (locale && (locale === "pt-BR" || !englishFirst)) return locale;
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
    const known = LANGUAGES.find(({ locale }) => locale === stored);
    if (known) return known.locale;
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
  return catalogs[locale]?.[key] ?? catalogs.en[key] ?? key;
}

/** A label placed inside a sentence. German keeps its capitals, because nouns need them. */
export function inSentence(label: string, locale: string): string {
  return locale === "de" ? label : label.toLocaleLowerCase(locale);
}

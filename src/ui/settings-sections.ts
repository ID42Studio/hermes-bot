/**
 * Settings opens on a short list of sections. Each section opens in place of
 * the list, with a way back, instead of one long scroll or a window on top.
 */
export type SettingsSection = "home" | "general" | "account" | "gateway";

/**
 * Where Escape, the Android back key or the backdrop lead: from a section back
 * to the list, from the list out of Settings ("close").
 */
export function nextSection(current: SettingsSection): SettingsSection | "close" {
  return current === "home" ? "close" : "home";
}

/** "Português (Brasil) · Light": the General row's summary. */
export function generalSummary(parts: { language: string; theme: string }): string {
  return [parts.language, parts.theme].filter(Boolean).join(" · ");
}

/**
 * The Account row's summary: the active connection, then who is signed in
 * where ("Casa · demo@casa.example"), or only the latter without connections.
 */
export function accountSummary(parts: { connection?: string; who: string; host: string }): string {
  const where = [parts.who, parts.host].filter(Boolean).join("@");
  return [parts.connection ?? "", where].filter(Boolean).join(" · ");
}

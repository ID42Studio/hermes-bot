/**
 * Settings opens on a short list of sections. Each section opens in place of
 * the list, with a way back, instead of one long scroll or a window on top.
 * About is a section too, so it looks and goes back like the others.
 * Keyboard shortcuts open from General, and go back there. "agent" lists the
 * pages that stay in the Hermes Agent web app, each opening there.
 */
export type SettingsSection =
  "home" | "general" | "account" | "gateway" | "agent" | "about" | "shortcuts";

/**
 * Where Back, Escape, the Android back key or the backdrop lead: from a
 * section back to the list (from the shortcuts back to General), and from the
 * list out of Settings ("close").
 */
export function parentSection(current: SettingsSection): SettingsSection | "close" {
  if (current === "home") return "close";
  if (current === "shortcuts") return "general";
  return "home";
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

/**
 * The About row's summary: the running version, and the new one when the
 * updater found it ("Version 0.16.0 · 0.16.1 available"), so a hidden update
 * card still shows in Settings.
 */
export function aboutSummary(parts: { version: string; available?: string }): string {
  return parts.available ? `${parts.version} · ${parts.available}` : parts.version;
}

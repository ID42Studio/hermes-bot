/**
 * Passwords & Logins: the Hermes vault of one bot (profile) on the open gateway.
 *
 * The gateway serves `vault.*` on the same socket as the chat. Every call names
 * the bot, because each Hermes profile keeps its own encrypted vault. The
 * gateway never sends a password, card number or authenticator key back, so
 * this module only ever holds metadata. A secret typed in a form goes into one
 * `vault.add` or `vault.update` call and is not kept anywhere.
 */

export type VaultKind = "login" | "payment" | "address";
export type IdentifierType = "email" | "phone" | "username";

export const IDENTIFIER_TYPES: readonly IdentifierType[] = ["email", "phone", "username"];

/** One saved item, metadata only (`vault.list`). */
export interface VaultItem {
  id: string;
  kind: VaultKind;
  label: string;
  origin: string;
  createdAt: string;
  identifier: string;
  identifierType: IdentifierType | "";
  hasOtp: boolean;
  /** `local` is the Hermes vault; other names are password managers or the browser profile. */
  backend: string;
}

/** A login source (`vault.sources`): the Hermes vault or a detected password manager. */
export interface VaultSource {
  name: string;
  displayName: string;
  enabled: boolean;
  needsUnlock: boolean;
  unlocked: boolean;
  installed: boolean;
}

export type VaultRequest = <T>(method: string, params: Record<string, unknown>) => Promise<T>;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isKind(value: unknown): value is VaultKind {
  return value === "login" || value === "payment" || value === "address";
}

function isIdentifierType(value: unknown): value is IdentifierType {
  return value === "email" || value === "phone" || value === "username";
}

/** Read `vault.list`. Rows without an id or a known kind are dropped. */
export function parseItems(body: unknown): VaultItem[] {
  const rows = body && typeof body === "object" ? (body as { items?: unknown }).items : undefined;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row): VaultItem[] => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    const id = text(item.id);
    if (!id || !isKind(item.kind)) return [];
    return [
      {
        id,
        kind: item.kind,
        label: text(item.label) || text(item.origin) || id,
        origin: text(item.origin),
        createdAt: text(item.created_at),
        identifier: text(item.identifier),
        identifierType: isIdentifierType(item.identifier_type) ? item.identifier_type : "",
        hasOtp: item.has_otp === true,
        backend: text(item.backend) || "local",
      },
    ];
  });
}

/** Read `vault.sources`. The Hermes vault itself is always first. */
export function parseSources(body: unknown): VaultSource[] {
  const rows =
    body && typeof body === "object" ? (body as { sources?: unknown }).sources : undefined;
  if (!Array.isArray(rows)) return [];
  const sources = rows.flatMap((row): VaultSource[] => {
    if (!row || typeof row !== "object") return [];
    const source = row as Record<string, unknown>;
    const name = text(source.name);
    if (!name) return [];
    return [
      {
        name,
        displayName: text(source.display_name) || name,
        enabled: source.enabled === true,
        needsUnlock: source.needs_unlock === true,
        unlocked: source.unlocked === true,
        installed: source.installed === true,
      },
    ];
  });
  return [
    ...sources.filter((source) => source.name === "local"),
    ...sources.filter((source) => source.name !== "local"),
  ];
}

/** Password managers worth a row: installed ones, and any left switched on. */
export function managerSources(sources: VaultSource[]): VaultSource[] {
  return sources.filter(
    (source) => source.name !== "local" && (source.installed || source.enabled),
  );
}

export type ManagerState = "unlocked" | "locked" | "off" | "missing";

export function managerState(source: VaultSource): ManagerState {
  if (!source.installed) return "missing";
  if (!source.enabled) return "off";
  return source.unlocked ? "unlocked" : "locked";
}

/** Logins first, then cards and addresses, each by label. */
export function sortItems(items: VaultItem[]): VaultItem[] {
  const rank: Record<VaultKind, number> = { login: 0, payment: 1, address: 2 };
  return [...items].sort(
    (a, b) =>
      rank[a.kind] - rank[b.kind] ||
      a.label.localeCompare(b.label, undefined, { sensitivity: "base" }) ||
      a.id.localeCompare(b.id),
  );
}

/** Only items in the Hermes vault can be edited or removed here. */
export function isLocal(item: VaultItem): boolean {
  return item.backend === "local";
}

export function matchesQuery(item: VaultItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.label, item.origin, item.identifier].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

/** The host part of an origin, for the list. */
export function siteOf(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/**
 * The origin a login is bound to. A bare host such as `github.com` becomes
 * `https://github.com`; a path, query or fragment is dropped. Returns "" when
 * the text is not an http(s) address, or is one no page can have, such as
 * `*.google.com`. A single word such as `gmail` is far more often a site's name
 * than its host, so a local host like `nas` needs its scheme or its port.
 */
export function normalizeOrigin(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
  // `https:///github.com` has no host, but URL would take the path for one.
  if (/^[^:]+:\/\/[/\\]/.test(withScheme)) return "";
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return "";
    if (url.username || url.password) return "";
    const host = url.hostname;
    if (!host.startsWith("[") && !/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host)) return "";
    const typedLocal = hasScheme || host === "localhost" || /^[^/?#]+:\d/.test(trimmed);
    if (!typedLocal && !/^[^/?#]*[.\u3002\uff0e\uff61[]/.test(trimmed)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

export interface LoginForm {
  label: string;
  origin: string;
  identifierType: IdentifierType;
  identifier: string;
  password: string;
  otpSecret: string;
}

export const EMPTY_LOGIN: LoginForm = {
  label: "",
  origin: "",
  identifierType: "email",
  identifier: "",
  password: "",
  otpSecret: "",
};

/** A saved login in the edit form. Secrets are never read back, so they start blank. */
export function loginFormFor(item: VaultItem): LoginForm {
  return {
    ...EMPTY_LOGIN,
    label: item.label,
    origin: item.origin,
    identifierType: item.identifierType || "email",
    identifier: item.identifier,
  };
}

export type LoginProblem = "origin" | "identifier" | "password";

/** The first thing missing from the form, or null. Editing may keep the saved password. */
export function loginProblem(form: LoginForm, editing: boolean): LoginProblem | null {
  if (!normalizeOrigin(form.origin)) return "origin";
  if (!form.identifier.trim()) return "identifier";
  if (!editing && !form.password) return "password";
  return null;
}

/**
 * The `vault.add` / `vault.update` params for a login. On edit, a blank
 * password or authenticator key is left out, so the gateway keeps the saved one.
 */
export function loginParams(form: LoginForm, editing: VaultItem | null): Record<string, unknown> {
  const origin = normalizeOrigin(form.origin);
  const secret: Record<string, string> = {
    identifier_type: form.identifierType,
    identifier: form.identifier.trim(),
  };
  if (form.password) secret.password = form.password;
  if (form.otpSecret.trim()) secret.otp_secret = form.otpSecret.trim();
  const label = form.label.trim() || siteOf(origin);
  if (editing) return { id: editing.id, label, origin, secret };
  return { kind: "login", label, origin, secret };
}

/** The bot-scoped calls the Passwords & Logins window makes. */
export function vaultApi(request: VaultRequest, profile: string) {
  const scoped = (params: Record<string, unknown> = {}) => ({ ...params, profile });
  return {
    async list(): Promise<VaultItem[]> {
      return sortItems(parseItems(await request<unknown>("vault.list", scoped())));
    },
    async sources(): Promise<VaultSource[]> {
      return parseSources(await request<unknown>("vault.sources", scoped()));
    },
    async saveLogin(form: LoginForm, editing: VaultItem | null): Promise<void> {
      const params = loginParams(form, editing);
      await request(editing ? "vault.update" : "vault.add", scoped(params));
    },
    async remove(id: string): Promise<boolean> {
      const result = await request<{ removed?: unknown }>("vault.remove", scoped({ id }));
      return result?.removed === true;
    },
    async unlock(name: string, password: string): Promise<void> {
      await request("vault.unlock", scoped({ name, password }));
    },
    async lock(name: string): Promise<void> {
      await request("vault.lock", scoped({ name }));
    },
    async setSource(name: string, enabled: boolean): Promise<void> {
      await request("vault.source.set", scoped({ name, enabled }));
    },
  };
}

export type VaultApi = ReturnType<typeof vaultApi>;

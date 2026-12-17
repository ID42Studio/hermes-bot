/**
 * Connectors: the hosted apps (Gmail, Calendar, Notion…) one bot (profile) can
 * use on the open gateway.
 *
 * The gateway serves `connectors.*` on the same socket as the chat, as
 * `tui_gateway/methods_connectors*.py`. Every call names the bot, because each
 * Hermes profile keeps its own connected accounts and its own on/off rules.
 * Signing in to an app happens in the system browser: `connectors.connect`
 * returns a `connect_url`, and `connectors.operation.status` says when the
 * account came back. No token or credential ever reaches this module.
 */

export type ConnectorRequest = <T>(method: string, params: Record<string, unknown>) => Promise<T>;

/** The page owns these calls, not a chat session. */
const ACCOUNT_OWNER = { type: "account" } as const;

export type AccountStatus = "pending" | "active" | "failed" | "expired" | "revoked" | "inactive";

const ACCOUNT_STATUSES: readonly AccountStatus[] = [
  "pending",
  "active",
  "failed",
  "expired",
  "revoked",
  "inactive",
];

/** One app of the hosted catalog (`connectors.catalog`). */
export interface CatalogEntry {
  slug: string;
  name: string;
  description: string;
  category: string;
  logoUrl: string;
}

/** One row of `connectors.list`: what the gateway knows of an app for this bot. */
export interface ListRow {
  connector: string;
  enabled: boolean;
  connected: boolean;
  connectionStatus: AccountStatus | null;
  statusReason: string;
}

/** One hosted account of an app (`connectors.accounts`). */
export interface ConnectorAccount {
  connectionId: string;
  connector: string;
  status: AccountStatus;
  statusReason: string;
  label: string;
  alias: string;
  /** Retired by a reconnect that replaced it: kept by the gateway, never shown here. */
  disabled: boolean;
  createdAt: string;
}

interface PolicyRules {
  /** null: every app is allowed. */
  allowed: Set<string> | null;
  denied: Set<string>;
}

/** `connectors.policy.get`, reduced to what the on/off switch needs. */
export interface ConnectorPolicy {
  /** The bot's own layer. Its revision guards a write; absent means the rules are read-only. */
  member: (PolicyRules & { revision: string }) | null;
  /** Organization and role layers: an app they block cannot be turned on here. */
  others: PolicyRules[];
}

export const OPEN_POLICY: ConnectorPolicy = { member: null, others: [] };

/**
 * Where an app stands for this bot:
 * `connected` has a working account, `attention` has one that needs a new
 * sign-in, `pending` is waiting on a sign-in, `off` was turned off for this
 * bot, `blocked` is off by a rule above the bot, `available` is not connected.
 */
export type ConnectorState =
  "connected" | "attention" | "pending" | "off" | "blocked" | "available";

export interface ConnectorCard {
  slug: string;
  name: string;
  description: string;
  category: string;
  logoUrl: string;
  state: ConnectorState;
  accounts: ConnectorAccount[];
  statusReason: string;
  /** The status code behind `statusReason` ("expired"), or "" when none. */
  statusCode: AccountStatus | "";
}

/** One app in an open sign-in (`ConnectionOperationTarget`). */
export interface OperationTarget {
  name: string;
  state: string;
  connectUrl: string;
  detail: string;
}

/** An open sign-in (`connectors.connect`, `connectors.operation.status`). */
export interface ConnectOperation {
  opId: string;
  settled: boolean;
  targets: OperationTarget[];
}

export type ConnectorsLoad =
  { available: false } | { available: true; cards: ConnectorCard[]; canToggle: boolean };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function list(body: unknown, key: string): Record<string, unknown>[] {
  const rows =
    body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is Record<string, unknown> => !!row && typeof row === "object");
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function isStatus(value: unknown): value is AccountStatus {
  return (ACCOUNT_STATUSES as readonly unknown[]).includes(value);
}

/** Read `connectors.catalog`. Rows without a slug are dropped. */
export function parseCatalog(body: unknown): CatalogEntry[] {
  return list(body, "connectors").flatMap((row): CatalogEntry[] => {
    const slug = text(row.slug);
    if (!slug) return [];
    return [
      {
        slug,
        name: text(row.name) || slug,
        description: text(row.description),
        category: text(row.category),
        logoUrl: safeLogo(text(row.logo_url)),
      },
    ];
  });
}

/** Only an https logo is drawn; anything else falls back to the app's initial. */
function safeLogo(url: string): string {
  try {
    return new URL(url).protocol === "https:" ? url : "";
  } catch {
    return "";
  }
}

/** Read `connectors.list`. `available: false` means connectors are off on that gateway. */
export function parseList(body: unknown): { available: boolean; rows: ListRow[] } {
  const available =
    !!body && typeof body === "object" && (body as { available?: unknown }).available === true;
  const rows = list(body, "connectors").flatMap((row): ListRow[] => {
    const connector = text(row.connector);
    if (!connector) return [];
    return [
      {
        connector,
        enabled: row.enabled !== false,
        connected: row.connected === true,
        connectionStatus: isStatus(row.connection_status) ? row.connection_status : null,
        statusReason: text(row.status_reason),
      },
    ];
  });
  return { available, rows };
}

/** Read `connectors.accounts`. Rows without an id, an app or a known status are dropped. */
export function parseAccounts(body: unknown): ConnectorAccount[] {
  return list(body, "accounts").flatMap((row): ConnectorAccount[] => {
    const connectionId = text(row.connection_id);
    const connector = text(row.connector);
    if (!connectionId || !connector || !isStatus(row.status)) return [];
    return [
      {
        connectionId,
        connector,
        status: row.status,
        statusReason: text(row.status_reason),
        label: text(row.label),
        alias: text(row.alias),
        disabled: row.disabled === true,
        createdAt: text(row.created_at),
      },
    ];
  });
}

function rulesOf(body: Record<string, unknown>): PolicyRules {
  const mode = body.mode;
  if (mode === "deny-all") return { allowed: new Set(), denied: new Set() };
  if (mode === "allow") return { allowed: new Set(strings(body.connectors)), denied: new Set() };
  if (mode === "deny") return { allowed: null, denied: new Set(strings(body.disabled_connectors)) };
  return { allowed: null, denied: new Set() };
}

/** Read `connectors.policy.get`: the bot's own layer and the layers above it. */
export function parsePolicy(body: unknown): ConnectorPolicy {
  const layers = list(body, "layers");
  let member: ConnectorPolicy["member"] = null;
  const others: PolicyRules[] = [];
  for (const layer of layers) {
    const rules = rulesOf(
      layer.body && typeof layer.body === "object" ? (layer.body as Record<string, unknown>) : {},
    );
    if (layer.kind === "member") {
      const revision = text(layer.revision);
      if (revision) member = { ...rules, revision };
    } else {
      others.push(rules);
    }
  }
  return { member, others };
}

const allows = (rules: PolicyRules, slug: string) =>
  (rules.allowed === null || rules.allowed.has(slug)) && !rules.denied.has(slug);

export function blockedAbove(policy: ConnectorPolicy, slug: string): boolean {
  return policy.others.some((rules) => !allows(rules, slug));
}

export function enabledForBot(policy: ConnectorPolicy, slug: string): boolean {
  return policy.member === null || allows(policy.member, slug);
}

/** The account that speaks for an app: a working one first, then the newest. */
function accountState(accounts: ConnectorAccount[]): ConnectorState | null {
  if (accounts.some((account) => account.status === "active")) return "connected";
  if (accounts.some((account) => account.status === "pending")) return "pending";
  if (accounts.length > 0) return "attention";
  return null;
}

function stateFromRow(row: ListRow | undefined): ConnectorState | null {
  if (!row?.connected) return null;
  const status = row.connectionStatus ?? "active";
  if (status === "active") return "connected";
  if (status === "pending") return "pending";
  return "attention";
}

/** Catalog, list, accounts and rules joined into one card per app. */
export function joinConnectors(input: {
  catalog: CatalogEntry[];
  rows: ListRow[];
  accounts: ConnectorAccount[];
  policy: ConnectorPolicy;
}): ConnectorCard[] {
  const slugs = [
    ...new Set([
      ...input.catalog.map((entry) => entry.slug),
      ...input.rows.map((row) => row.connector),
    ]),
  ];
  return slugs.map((slug) => {
    const entry = input.catalog.find((item) => item.slug === slug);
    const row = input.rows.find((item) => item.connector === slug);
    const accounts = input.accounts.filter(
      (account) => account.connector === slug && !account.disabled,
    );
    const connection = accountState(accounts) ?? stateFromRow(row);
    let state: ConnectorState = connection ?? "available";
    if (blockedAbove(input.policy, slug)) state = "blocked";
    else if (!enabledForBot(input.policy, slug) || row?.enabled === false) state = "off";
    const troubled = accounts.find((account) => account.status !== "active");
    const reason = troubled?.statusReason || row?.statusReason || "";
    const code = troubled?.status ?? row?.connectionStatus ?? "";
    return {
      slug,
      name: entry?.name ?? humanName(slug),
      description: entry?.description ?? "",
      category: entry?.category ?? "",
      logoUrl: entry?.logoUrl ?? "",
      state,
      accounts,
      statusReason: reason,
      statusCode: code === "active" ? "" : code,
    };
  });
}

/** `google_calendar` → `Google calendar`, for an app the catalog does not name. */
export function humanName(slug: string): string {
  const words = slug.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
}

/** Apps this bot already uses or set aside: shown first, by name. */
export function isMine(card: ConnectorCard): boolean {
  return card.accounts.length > 0 || card.state !== "available";
}

export function sortCards(cards: ConnectorCard[]): ConnectorCard[] {
  return [...cards].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export function matchesQuery(card: ConnectorCard, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [card.name, card.slug, card.description, card.category].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

/** How an account is named in the list: its name, then the label the vendor gave it. */
export function accountName(account: ConnectorAccount): string {
  return account.alias || account.label || account.connectionId;
}

/** The gateway's account alias format (`ConnectorAlias`). */
export const ALIAS_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A typed name as the gateway takes it: lower case, spaces to dashes. "" when it cannot be one. */
export function normalizeAlias(input: string): string {
  const alias = input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+/, "")
    .slice(0, 32);
  return ALIAS_PATTERN.test(alias) ? alias : "";
}

/** Read an operation snapshot. Only an https `connect_url` is kept. */
export function parseOperation(body: unknown): ConnectOperation | null {
  if (!body || typeof body !== "object") return null;
  const source = body as Record<string, unknown>;
  const opId = text(source.op_id);
  if (!opId) return null;
  return {
    opId,
    settled: source.settled === true,
    targets: list(source, "targets").map((target) => ({
      name: text(target.name),
      state: text(target.state),
      connectUrl: safeLink(text(target.connect_url)),
      detail: text(target.detail),
    })),
  };
}

function safeLink(url: string): string {
  try {
    return new URL(url).protocol === "https:" ? url : "";
  } catch {
    return "";
  }
}

export type OperationOutcome = "waiting" | "connected" | "failed";

/** Where a sign-in for one app stands. */
export function operationOutcome(operation: ConnectOperation, slug: string): OperationOutcome {
  const target = operation.targets.find((row) => row.name === slug) ?? operation.targets[0];
  if (target?.state === "connected") return "connected";
  if (operation.settled) return "failed";
  if (target && ["failed", "expired", "skipped", "not_connected"].includes(target.state)) {
    return "failed";
  }
  return "waiting";
}

export function connectLink(operation: ConnectOperation, slug: string): string {
  return (
    operation.targets.find((row) => row.name === slug)?.connectUrl ||
    operation.targets.find((row) => row.connectUrl)?.connectUrl ||
    ""
  );
}

/** The reason code a connector refusal carries (`ConnectorErrorReason`), or "". */
export function refusalReason(error: unknown): string {
  const data = error && typeof error === "object" ? (error as { data?: unknown }).data : undefined;
  return data && typeof data === "object" ? text((data as { reason?: unknown }).reason) : "";
}

/** The bot-scoped calls the Connectors window makes. */
export function connectorsApi(request: ConnectorRequest, profile: string) {
  const scoped = (params: Record<string, unknown> = {}) => ({ ...params, profile });
  const readPolicy = async () =>
    parsePolicy(await request<unknown>("connectors.policy.get", scoped()));
  return {
    async load(): Promise<ConnectorsLoad> {
      const listed = parseList(
        await request<unknown>("connectors.list", scoped({ owner: ACCOUNT_OWNER })),
      );
      if (!listed.available) return { available: false };
      const [catalog, accounts, policy] = await Promise.all([
        request<unknown>("connectors.catalog", scoped())
          .then(parseCatalog)
          .catch(() => [] as CatalogEntry[]),
        request<unknown>("connectors.accounts", scoped())
          .then(parseAccounts)
          .catch(() => [] as ConnectorAccount[]),
        readPolicy().catch(() => null),
      ]);
      return {
        available: true,
        cards: sortCards(
          joinConnectors({ catalog, rows: listed.rows, accounts, policy: policy ?? OPEN_POLICY }),
        ),
        canToggle: policy?.member != null,
      };
    },
    /** Start (or, with `reconnect`, repair) a sign-in. Returns the open operation. */
    async connect(
      slug: string,
      options: { reconnect?: boolean; account?: ConnectorAccount } = {},
    ): Promise<ConnectOperation> {
      const params: Record<string, unknown> = {
        owner: ACCOUNT_OWNER,
        connectors: [slug],
        reconnect: options.reconnect === true,
      };
      if (options.account?.alias) params.alias = options.account.alias;
      else if (options.reconnect && options.account) {
        params.connection_id = options.account.connectionId;
      }
      const operation = parseOperation(
        await request<unknown>("connectors.connect", scoped(params)),
      );
      if (!operation) throw new Error("The gateway did not open a sign-in.");
      return operation;
    },
    async status(opId: string): Promise<ConnectOperation | null> {
      return parseOperation(
        await request<unknown>(
          "connectors.operation.status",
          scoped({ owner: ACCOUNT_OWNER, op_id: opId }),
        ),
      );
    },
    async rename(connectionId: string, alias: string): Promise<void> {
      await request("connectors.accounts.rename", scoped({ connection_id: connectionId, alias }));
    },
    async remove(connectionId: string): Promise<void> {
      await request("connectors.accounts.remove", scoped({ connection_id: connectionId }));
    },
    /** Turn an app on or off for this bot. The write is guarded by the rules' revision. */
    async setEnabled(slug: string, enabled: boolean): Promise<void> {
      const policy = await readPolicy();
      if (!policy.member) throw new Error("This bot's connector rules are read-only.");
      await request(
        "connectors.policy.set",
        scoped({
          change: { type: "connector", connector: slug, enabled },
          expected_revision: policy.member.revision,
        }),
      );
    },
  };
}

export type ConnectorsApi = ReturnType<typeof connectorsApi>;

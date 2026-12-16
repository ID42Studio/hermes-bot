export function startMock(options?: {
  port?: number;
  host?: string;
  allowOrigins?: string[];
  username?: string;
  password?: string;
}): Promise<{
  url: string;
  port: number;
  /** The host gateway's state, for tests that change it while another gateway is open. */
  state: {
    sessions: Record<string, { title?: string; messages: { role: string; text: string }[] }[]>;
    /** Saved logins per profile, metadata only. */
    vault: Record<
      string,
      { id: string; label: string; origin: string | null; identifier?: string | null }[]
    >;
    /** What the app sent as secrets, by item id. Tests check it; responses never carry it. */
    vaultSecrets: Map<string, Record<string, unknown>>;
    calls: { method: string; params: Record<string, unknown> }[];
  };
  close: () => Promise<void>;
}>;

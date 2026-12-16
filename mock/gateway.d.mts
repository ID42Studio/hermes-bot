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
  };
  close: () => Promise<void>;
}>;

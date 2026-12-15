export function startMock(options?: {
  port?: number;
  host?: string;
  allowOrigins?: string[];
  username?: string;
  password?: string;
}): Promise<{
  url: string;
  port: number;
  close: () => Promise<void>;
}>;

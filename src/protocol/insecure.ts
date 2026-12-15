import { parseServerUrl } from "./auth";

/**
 * True when the address the user typed would send the password and the
 * websocket over plain http/ws to another machine. Loopback stays quiet
 * because that traffic never leaves the device. An address that does not
 * parse yet stays quiet too: the form reports it when the user submits.
 */
export function isUnencryptedRemote(input: string): boolean {
  let url: URL;
  try {
    url = parseServerUrl(input);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  return !isLoopbackHost(url.hostname);
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "[::1]") return true;
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}

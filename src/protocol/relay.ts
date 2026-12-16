/**
 * Which gateway on the signed-in Hermes host the app works with.
 *
 * A Hermes host keeps a list of saved gateways (`/api/gateway-connections`),
 * the same list Hermes Desktop and the Webapp show. It forwards REST calls
 * and sockets to one of them under `/api/relay/<id>`, adding that gateway's
 * credential itself. Sign-in and tickets always stay on the host.
 *
 * The installed app keeps the choice in Rust; this module only lets the
 * browser preview build the same URLs and gives local preferences a key per
 * gateway. An empty route is the host's own gateway.
 */

let route = "";

export function setRelayRoute(next: string): void {
  route = next;
}

export function relayRoute(): string {
  return route;
}

/** `base` for REST on the chosen gateway: the host, or its relay to another gateway. */
export function apiBase(base: string, chosen: string = route): string {
  if (!chosen) return base;
  return `${base.replace(/\/+$/, "")}/api/relay/${encodeURIComponent(chosen)}`;
}

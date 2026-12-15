/**
 * Hint shown in the empty sign-in server field.
 * `example.com` is reserved by RFC 2606, so this is never a connection target.
 */
export const EXAMPLE_SERVER_URL = "https://hermes.example.com";

export const GATEWAY_PROTOCOL = "hermes-gateway-v1";
export const TICKET_PROTOCOL_PREFIX = "hermes-gateway-ticket.";

export const PASSWORD_LOGIN_PATH = "/auth/password-login";
export const WS_TICKET_PATH = "/api/auth/ws-ticket";
export const SOCKET_TICKET_PATH = "/api/webapp/socket-ticket";
export const GATEWAY_SOCKET_PATH = "/api/ws";

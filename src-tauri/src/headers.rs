use http::{header, HeaderMap, HeaderValue};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::Request;

pub const GATEWAY_PROTOCOL: &str = "hermes-gateway-v1";
pub const TICKET_PREFIX: &str = "hermes-gateway-ticket.";

/// Headers for a native login or ticket mint.
///
/// The Webapp refuses cookie writes whose Origin is not its public URL
/// (`cookie_origin_is_allowed`). A request with no Origin and no Sec-Fetch-*
/// header is the non-browser shape that check allows. The Tauri webview cannot
/// produce that shape, so these calls stay in Rust.
pub fn native_headers(cookie: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    if let Some(cookie) = cookie {
        if let Ok(value) = HeaderValue::from_str(cookie) {
            headers.insert(header::COOKIE, value);
        }
    }
    headers
}

/// Native headers plus `Authorization: Bearer` for a gateway that issued
/// native-app tokens. No `Origin`. An empty or unsafe token adds no header.
pub fn auth_headers(bearer: Option<&str>) -> HeaderMap {
    let mut headers = native_headers(None);
    if let Some(value) = bearer.and_then(bearer_header) {
        headers.insert(header::AUTHORIZATION, value);
    }
    headers
}

fn bearer_header(token: &str) -> Option<HeaderValue> {
    if token.is_empty() || token.chars().any(|ch| ch.is_whitespace() || ch == ',') {
        return None;
    }
    HeaderValue::from_str(&format!("Bearer {token}")).ok()
}

pub fn websocket_request(url: &str, ticket: &str) -> Result<Request<()>, String> {
    if ticket.is_empty() || ticket.chars().any(|ch| ch.is_whitespace() || ch == ',') {
        return Err("ticket|refusing an empty ticket".into());
    }
    let mut request = url
        .into_client_request()
        .map_err(|error| format!("network|{error}"))?;
    let protocols = format!("{GATEWAY_PROTOCOL}, {TICKET_PREFIX}{ticket}");
    let value = HeaderValue::from_str(&protocols).map_err(|error| format!("ticket|{error}"))?;
    request
        .headers_mut()
        .insert("sec-websocket-protocol", value);
    request.headers_mut().remove(header::ORIGIN);
    if request.uri().to_string().contains(ticket) {
        return Err("ticket|ticket must not be placed in the websocket url".into());
    }
    Ok(request)
}

/// Socket on a Hermes host's relay to another gateway it saved. The host admits
/// it with its own one-use `relay_ticket`, which the relay only reads from the
/// query, and checks that the Origin names the host. Only the public protocol
/// is offered: the relay passes it on, and the other gateway's credential is
/// added by the host for this dial.
pub fn relay_websocket_request(url: &str, ticket: &str, host: &str) -> Result<Request<()>, String> {
    if ticket.is_empty() || ticket.chars().any(|ch| ch.is_whitespace()) {
        return Err("ticket|refusing an empty ticket".into());
    }
    let mut target = reqwest::Url::parse(url).map_err(|error| format!("network|{error}"))?;
    target.query_pairs_mut().append_pair("relay_ticket", ticket);
    let origin = reqwest::Url::parse(host)
        .map_err(|error| format!("invalid_url|{error}"))?
        .origin()
        .ascii_serialization();
    let mut request = target
        .as_str()
        .into_client_request()
        .map_err(|error| format!("network|{error}"))?;
    request.headers_mut().insert(
        "sec-websocket-protocol",
        HeaderValue::from_static(GATEWAY_PROTOCOL),
    );
    request.headers_mut().insert(
        header::ORIGIN,
        HeaderValue::from_str(&origin).map_err(|error| format!("invalid_url|{error}"))?,
    );
    Ok(request)
}

pub fn redact(message: &str, secrets: &[&str]) -> String {
    let mut output = message.to_string();
    for secret in secrets {
        if secret.len() >= 4 {
            output = output.replace(secret, "[redacted]");
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relay_socket_carries_the_ticket_in_the_query_and_names_the_host() {
        let request = relay_websocket_request(
            "wss://hermes.example/api/relay/homelab/api/ws",
            "tick-et_1",
            "https://hermes.example/base",
        )
        .unwrap();
        assert_eq!(
            request.uri().to_string(),
            "wss://hermes.example/api/relay/homelab/api/ws?relay_ticket=tick-et_1"
        );
        assert_eq!(request.headers()["origin"], "https://hermes.example");
        assert_eq!(
            request.headers()["sec-websocket-protocol"],
            GATEWAY_PROTOCOL
        );
        assert!(relay_websocket_request("wss://h/api/ws", "", "https://h").is_err());
    }

    #[test]
    fn native_login_omits_origin_and_fetch_metadata() {
        let headers = native_headers(Some("hermes_session_at=abc"));
        assert!(headers.get(header::ORIGIN).is_none());
        assert!(headers.get("sec-fetch-site").is_none());
        assert_eq!(
            headers.get(header::COOKIE).unwrap(),
            "hermes_session_at=abc"
        );
    }

    #[test]
    fn bearer_header_is_authorization_and_still_has_no_origin() {
        let headers = auth_headers(Some("access-token"));
        assert!(headers.get(header::ORIGIN).is_none());
        assert_eq!(
            headers.get(header::AUTHORIZATION).unwrap(),
            "Bearer access-token"
        );
        assert!(auth_headers(Some("bad token"))
            .get(header::AUTHORIZATION)
            .is_none());
        assert!(auth_headers(None).get(header::AUTHORIZATION).is_none());
    }

    #[test]
    fn websocket_request_keeps_the_ticket_out_of_the_url() {
        let request = websocket_request("wss://hermes.example/api/ws", "ticket123").unwrap();
        assert!(!request.uri().to_string().contains("ticket123"));
        assert!(request.headers().get(header::ORIGIN).is_none());
        let protocol = request
            .headers()
            .get("sec-websocket-protocol")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(protocol.starts_with(GATEWAY_PROTOCOL));
        assert!(protocol.contains("hermes-gateway-ticket.ticket123"));
    }
}

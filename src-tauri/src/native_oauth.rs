//! RFC 8252 native sign-in against a Hermes gateway.
//!
//! The gateway is the authorization server (`/auth/native/authorize`,
//! `/auth/native/token`, `/auth/native/refresh`). This process generates the
//! PKCE pair, binds `127.0.0.1` on an ephemeral port, and opens the system
//! browser. The verifier never leaves this process until the token POST.
//! Tokens come back in JSON. No session cookie is stored.
//!
//! Hermes Desktop uses this flow for a remote gateway whose auth mode is
//! `oauth`. Its Hermes Cloud screen is a different path (a Nous portal session
//! exchanged for a per-agent pass). This module is only the documented
//! gateway broker.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::headers::native_headers;
use crate::secrets::Login;

const CALLBACK_PATH: &str = "/callback";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const TOKEN_TIMEOUT: Duration = Duration::from_secs(20);
const REFRESH_SKEW_SECS: i64 = 60;

const DONE_HTML: &str = "<!doctype html><meta charset=\"utf-8\"><title>Hermes</title>\
<body style=\"font:15px system-ui;margin:3rem;text-align:center\">\
<h2>Signed in to Hermes</h2>\
<p>You can close this window and return to the app.</p></body>";

const CANCELLED_HTML: &str = "<!doctype html><meta charset=\"utf-8\"><title>Hermes</title>\
<body style=\"font:15px system-ui;margin:3rem;text-align:center\">\
<h2>Sign-in cancelled</h2>\
<p>You can close this window and return to the app.</p></body>";

const INCOMPLETE_HTML: &str = "<!doctype html><meta charset=\"utf-8\"><title>Hermes</title>\
<body style=\"font:15px system-ui;margin:3rem;text-align:center\">\
<h2>Sign-in did not complete</h2>\
<p>You can close this window and return to the app.</p></body>";

#[derive(Clone, Debug)]
pub struct OAuthSession {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub provider: String,
}

impl OAuthSession {
    pub fn into_login(self, server_url: String) -> Login {
        Login {
            server_url,
            username: String::new(),
            password: String::new(),
            auth: "oauth".into(),
            access_token: self.access_token,
            refresh_token: self.refresh_token,
            expires_at: self.expires_at,
            provider: self.provider,
            relay: String::new(),
        }
    }
}

pub fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0)
}

/// Refresh slightly early, and when the gateway did not say when the token ends.
pub fn needs_refresh(expires_at: i64, now: i64) -> bool {
    expires_at <= 0 || now >= expires_at - REFRESH_SKEW_SECS
}

pub fn pkce_challenge(verifier: &str) -> String {
    b64url(&Sha256::digest(verifier.as_bytes()))
}

pub fn authorize_url(
    base: &str,
    challenge: &str,
    redirect_uri: &str,
    state: &str,
) -> Result<String, String> {
    let root = base.trim().trim_end_matches('/');
    let mut url = reqwest::Url::parse(&format!("{root}/auth/native/authorize"))
        .map_err(|error| format!("invalid_url|{error}"))?;
    url.query_pairs_mut()
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("state", state);
    Ok(url.to_string())
}

fn endpoint(base: &str, path: &str) -> Result<String, String> {
    let root = base.trim().trim_end_matches('/');
    let url = reqwest::Url::parse(&format!("{root}{path}"))
        .map_err(|error| format!("invalid_url|{error}"))?;
    Ok(url.to_string())
}

#[derive(Debug)]
enum Callback {
    Continue,
    Code(String),
    Failed(String),
}

/// What a loopback request means. A foreign `state` is ignored: any page can
/// hit the port, and only the authorization server knows the value we minted.
fn interpret_callback(target: &str, expected_state: &str) -> Callback {
    let parsed = if let Some(rest) = target.strip_prefix('/') {
        match reqwest::Url::parse(&format!("http://127.0.0.1/{rest}")) {
            Ok(url) => url,
            Err(_) => return Callback::Continue,
        }
    } else {
        match reqwest::Url::parse(target) {
            Ok(url) => url,
            Err(_) => return Callback::Continue,
        }
    };
    if parsed.path() != CALLBACK_PATH {
        return Callback::Continue;
    }
    let query_state = parsed
        .query_pairs()
        .find(|(key, _)| key == "state")
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default();
    if expected_state.is_empty() || query_state != expected_state {
        return Callback::Continue;
    }
    if let Some((_, error)) = parsed.query_pairs().find(|(key, _)| key == "error") {
        let error = error.into_owned();
        if error == "access_denied" {
            return Callback::Failed("cancelled|Sign-in was cancelled in the browser.".into());
        }
        return Callback::Failed(format!("oauth|The dashboard rejected sign-in ({error})."));
    }
    let code = parsed
        .query_pairs()
        .find(|(key, _)| key == "code")
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default();
    if code.is_empty() || code.len() > 512 {
        return Callback::Failed("oauth|Sign-in did not return an authorization code.".into());
    }
    Callback::Code(code)
}

/// Bind the loopback listener, open `authorize_url` through `open_browser`,
/// and exchange the returned code. `open_browser` receives only the public
/// challenge and state, never the verifier.
pub async fn sign_in<F, Fut>(base: &str, open_browser: F) -> Result<OAuthSession, String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let http = token_client()?;
    probe_native_flow(&http, base).await?;

    let verifier = random_token(32)?;
    let challenge = pkce_challenge(&verifier);
    let state = random_token(24)?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|error| format!("browser|Could not listen on 127.0.0.1 ({error})"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("browser|{error}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}{CALLBACK_PATH}");
    let authorize = authorize_url(base, &challenge, &redirect_uri, &state)?;

    let expected = state.clone();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let accept = tokio::spawn(async move {
        let result = await_callback(listener, &expected).await;
        let _ = tx.send(result);
    });

    tokio::task::yield_now().await;
    if let Err(error) = open_browser(authorize).await {
        accept.abort();
        return Err(error);
    }

    let callback = match tokio::time::timeout(LOGIN_TIMEOUT, rx).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("browser|The sign-in listener stopped.".into()),
        Err(_) => Err("timeout|The browser sign-in timed out.".into()),
    };
    accept.abort();
    let code = callback?;
    exchange_code(&http, base, &code, &verifier).await
}

pub async fn refresh(login: &Login) -> Result<Login, String> {
    if login.refresh_token.is_empty() {
        return Err("unauthorized|The session expired. Sign in again.".into());
    }
    let http = token_client()?;
    let url = endpoint(&login.server_url, "/auth/native/refresh")?;
    let response = http
        .post(url)
        .headers(native_headers(None))
        .json(&serde_json::json!({
            "refresh_token": login.refresh_token,
            "provider": login.provider,
        }))
        .send()
        .await
        .map_err(|error| redact_transport(error, login))?;
    let status = response.status().as_u16();
    let body: serde_json::Value = response.json().await.unwrap_or(serde_json::Value::Null);
    if !(200..300).contains(&status) {
        return Err(token_failure(status, &body));
    }
    let session = parse_token_body(&body)?;
    let mut next = session.into_login(login.server_url.clone());
    if next.refresh_token.is_empty() {
        next.refresh_token = login.refresh_token.clone();
    }
    if next.provider.is_empty() {
        next.provider = login.provider.clone();
    }
    Ok(next)
}

async fn probe_native_flow(http: &reqwest::Client, base: &str) -> Result<(), String> {
    let url = endpoint(base, "/api/status")?;
    let response = http
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| format!("network|{error}"))?;
    let status = response.status().as_u16();
    if status == 404 {
        return Ok(());
    }
    if !(200..300).contains(&status) {
        return Err(format!("http|HTTP {status}"));
    }
    let body: serde_json::Value = response.json().await.unwrap_or(serde_json::Value::Null);
    if let Some(flows) = body.get("auth_flows").and_then(|value| value.as_array()) {
        let advertised = flows
            .iter()
            .any(|item| item.as_str() == Some("native_pkce"));
        if !advertised {
            return Err("oauth|This dashboard does not advertise native sign-in.".into());
        }
    }
    Ok(())
}

async fn exchange_code(
    http: &reqwest::Client,
    base: &str,
    code: &str,
    verifier: &str,
) -> Result<OAuthSession, String> {
    let url = endpoint(base, "/auth/native/token")?;
    let response = http
        .post(url)
        .headers(native_headers(None))
        .json(&serde_json::json!({
            "code": code,
            "code_verifier": verifier,
        }))
        .send()
        .await
        .map_err(|error| format!("network|{error}"))?;
    let status = response.status().as_u16();
    let body: serde_json::Value = response.json().await.unwrap_or(serde_json::Value::Null);
    if !(200..300).contains(&status) {
        return Err(token_failure(status, &body));
    }
    parse_token_body(&body)
}

fn parse_token_body(body: &serde_json::Value) -> Result<OAuthSession, String> {
    let access_token = body
        .get("access_token")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if access_token.is_empty() {
        return Err("oauth|The dashboard did not return an access token.".into());
    }
    let refresh_token = body
        .get("refresh_token")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let expires_at = match body.get("expires_at") {
        Some(serde_json::Value::Number(number)) => number.as_i64().unwrap_or(0),
        _ => 0,
    };
    let provider = public_provider(
        body.get("provider")
            .and_then(|value| value.as_str())
            .unwrap_or(""),
    );
    Ok(OAuthSession {
        access_token,
        refresh_token,
        expires_at,
        provider,
    })
}

/// Markers Hermes Desktop assigns itself. A remote gateway must not set them.
fn public_provider(provider: &str) -> String {
    match provider {
        "hermes-desktop" | "hermes-cloud-agent" => String::new(),
        other => other.to_string(),
    }
}

fn token_failure(status: u16, body: &serde_json::Value) -> String {
    let error = body
        .get("error")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if status == 401 || error == "session_expired" {
        return "unauthorized|The session expired. Sign in again.".into();
    }
    let detail = body
        .get("detail")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if status == 400 {
        return format!(
            "oauth|{}",
            if detail.is_empty() {
                "The dashboard rejected the sign-in code."
            } else {
                detail
            }
        );
    }
    if detail.is_empty() {
        format!("http|HTTP {status}")
    } else {
        format!("http|HTTP {status}: {detail}")
    }
}

fn redact_transport(error: reqwest::Error, login: &Login) -> String {
    let mut text = error.to_string();
    for secret in [&login.refresh_token, &login.access_token, &login.password] {
        if secret.len() >= 4 {
            text = text.replace(secret.as_str(), "[redacted]");
        }
    }
    format!("network|{text}")
}

fn token_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(TOKEN_TIMEOUT)
        .build()
        .map_err(|error| format!("network|{error}"))
}

async fn await_callback(listener: TcpListener, expected_state: &str) -> Result<String, String> {
    loop {
        let (mut socket, _) = listener
            .accept()
            .await
            .map_err(|error| format!("browser|{error}"))?;
        let head = match read_head(&mut socket).await {
            Ok(head) => head,
            Err(()) => continue,
        };
        let Some(target) = request_target(&head) else {
            let _ =
                write_response(&mut socket, 400, "text/plain; charset=utf-8", "Bad request").await;
            continue;
        };
        match interpret_callback(target, expected_state) {
            Callback::Continue => {
                let status = if target.split('?').next() == Some(CALLBACK_PATH) {
                    400
                } else {
                    404
                };
                let _ = write_response(
                    &mut socket,
                    status,
                    "text/plain; charset=utf-8",
                    "Not found",
                )
                .await;
            }
            Callback::Code(code) => {
                let _ =
                    write_response(&mut socket, 200, "text/html; charset=utf-8", DONE_HTML).await;
                return Ok(code);
            }
            Callback::Failed(error) => {
                let page = if error.starts_with("cancelled|") {
                    CANCELLED_HTML
                } else {
                    INCOMPLETE_HTML
                };
                let _ = write_response(&mut socket, 200, "text/html; charset=utf-8", page).await;
                return Err(error);
            }
        }
    }
}

fn request_target(head: &str) -> Option<&str> {
    let line = head.lines().next()?.trim();
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    if method != "GET" {
        return None;
    }
    Some(target)
}

async fn read_head(socket: &mut TcpStream) -> Result<String, ()> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 1024];
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if buf.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
        if buf.len() > 16 * 1024 {
            return Err(());
        }
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return Err(());
        }
        let read = tokio::time::timeout(left, socket.read(&mut tmp)).await;
        let count = match read {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => return Err(()),
            Ok(Ok(count)) => count,
        };
        buf.extend_from_slice(&tmp[..count]);
    }
    String::from_utf8(buf).map_err(|_| ())
}

async fn write_response(
    socket: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &str,
) -> Result<(), ()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        _ => "Error",
    };
    let payload = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    socket.write_all(payload.as_bytes()).await.map_err(|_| ())?;
    let _ = socket.shutdown().await;
    Ok(())
}

fn random_token(bytes: usize) -> Result<String, String> {
    let mut raw = vec![0u8; bytes];
    getrandom::getrandom(&mut raw).map_err(|error| format!("browser|{error}"))?;
    Ok(b64url(&raw))
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_is_s256_of_the_verifier() {
        let verifier = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUV";
        assert_eq!(verifier.len(), 48);
        let again = b64url(&Sha256::digest(verifier.as_bytes()));
        assert_eq!(pkce_challenge(verifier), again);
        assert!(!again.contains('='));
        assert!(!again.contains('+'));
        assert!(!again.contains('/'));
    }

    #[test]
    fn authorize_url_keeps_a_path_prefix_and_omits_the_verifier() {
        let url = authorize_url(
            "https://hermes.example/hermes/",
            "challenge",
            "http://127.0.0.1:9/callback",
            "state",
        )
        .unwrap();
        assert!(url.starts_with("https://hermes.example/hermes/auth/native/authorize?"));
        assert!(url.contains("code_challenge=challenge"));
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("redirect_uri="));
        assert!(!url.contains("verifier"));
    }

    #[test]
    fn callback_ignores_a_foreign_state_and_accepts_our_code() {
        assert!(matches!(
            interpret_callback("/favicon.ico", "ours"),
            Callback::Continue
        ));
        assert!(matches!(
            interpret_callback("/callback?code=abc&state=other", "ours"),
            Callback::Continue
        ));
        match interpret_callback("/callback?code=abc&state=ours", "ours") {
            Callback::Code(code) => assert_eq!(code, "abc"),
            other => panic!("expected a code, got {other:?}"),
        }
        match interpret_callback("/callback?error=access_denied&state=ours", "ours") {
            Callback::Failed(error) => assert!(error.starts_with("cancelled|")),
            other => panic!("expected a cancel, got {other:?}"),
        }
    }

    #[test]
    fn token_body_drops_desktop_reserved_providers() {
        let session = parse_token_body(&serde_json::json!({
            "access_token": "access",
            "refresh_token": "refresh",
            "expires_at": 1_700_000_000_i64,
            "provider": "hermes-cloud-agent",
            "user_id": "ignored"
        }))
        .unwrap();
        assert_eq!(session.access_token, "access");
        assert!(session.provider.is_empty());
        assert!(needs_refresh(0, 10));
        assert!(!needs_refresh(1_000, 100));
        assert!(needs_refresh(130, 100));
    }

    #[test]
    fn refresh_near_expiry_is_true_inside_the_skew() {
        assert!(needs_refresh(160, 100));
        assert!(!needs_refresh(161, 100));
    }
}

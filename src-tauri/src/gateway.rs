use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::tungstenite::Message;

use crate::debug_log::DebugLog;
use crate::headers::{native_headers, redact, websocket_request, GATEWAY_PROTOCOL};
use crate::secrets::Login;

const SOCKET_PATH: &str = "/api/webapp/socket-ticket?socket=gateway";
const FALLBACK_PATH: &str = "/api/auth/ws-ticket";

pub struct Gateway {
    http: Mutex<Option<reqwest::Client>>,
    login: Mutex<Option<Login>>,
    generation: Arc<AtomicU64>,
    outbound: Arc<Mutex<Option<mpsc::UnboundedSender<String>>>>,
    debug: Arc<DebugLog>,
}

impl Gateway {
    pub fn new(debug: Arc<DebugLog>) -> Self {
        Self {
            http: Mutex::new(None),
            login: Mutex::new(None),
            generation: Arc::new(AtomicU64::new(0)),
            outbound: Arc::new(Mutex::new(None)),
            debug,
        }
    }

    pub async fn connect(&self, app: AppHandle, login: Login) -> Result<(), String> {
        install_crypto();
        self.disconnect().await;
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let _ = app.emit("gateway://state", "connecting");

        let client = self.http_client().await?;
        *self.login.lock().await = Some(login.clone());
        login_password(&client, &login).await.map_err(|error| {
            let _ = app.emit("gateway://state", format!("error:{error}"));
            error
        })?;
        let ticket = match mint_ticket(&client, &login.server_url).await {
            Ok(ticket) => ticket,
            Err(error) if error.starts_with("unauthorized|") => {
                login_password(&client, &login).await.map_err(|retry| {
                    let _ = app.emit("gateway://state", format!("error:{retry}"));
                    retry
                })?;
                mint_ticket(&client, &login.server_url)
                    .await
                    .map_err(|retry| {
                        let _ = app.emit("gateway://state", format!("error:{retry}"));
                        retry
                    })?
            }
            Err(error) => {
                let _ = app.emit("gateway://state", format!("error:{error}"));
                return Err(error);
            }
        };

        let url = websocket_url(&login.server_url)?;
        let request = websocket_request(&url, &ticket)?;
        let secrets = [ticket.as_str(), login.password.as_str()];
        let (stream, response) =
            tokio_tungstenite::connect_async(request)
                .await
                .map_err(|error| {
                    let message = format!("network|{}", redact(&error.to_string(), &secrets));
                    let _ = app.emit("gateway://state", format!("error:{message}"));
                    message
                })?;
        let selected = response
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        if selected != GATEWAY_PROTOCOL {
            let message = "protocol|server did not select hermes-gateway-v1";
            let _ = app.emit("gateway://state", format!("error:{message}"));
            return Err(message.into());
        }

        let (mut write, mut read) = stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        *self.outbound.lock().await = Some(tx);

        let app_task = app.clone();
        let generation_slot = Arc::clone(&self.generation);
        let outbound_slot = Arc::clone(&self.outbound);
        let debug = Arc::clone(&self.debug);
        let secret_ticket = ticket.clone();
        let secret_password = login.password.clone();
        debug.record("ws open");
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    outgoing = rx.recv() => {
                        let Some(frame) = outgoing else {
                            debug.record("ws outbound_dropped");
                            let _ = write.send(Message::Close(None)).await;
                            break;
                        };
                        debug.record_out(&frame);
                        if write.send(Message::Text(frame.into())).await.is_err() {
                            debug.record("ws write_error");
                            break;
                        }
                    }
                    incoming = read.next() => {
                        match incoming {
                            Some(Ok(Message::Text(text))) => {
                                debug.record_in(&text);
                                let _ = app_task.emit("gateway://frame", text.to_string());
                            }
                            Some(Ok(Message::Binary(bytes))) => {
                                if let Ok(text) = String::from_utf8(bytes.to_vec()) {
                                    debug.record_in(&text);
                                    let _ = app_task.emit("gateway://frame", text);
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                if write.send(Message::Pong(payload)).await.is_err() {
                                    debug.record("ws pong_error");
                                    break;
                                }
                            }
                            Some(Ok(Message::Close(frame))) => {
                                debug.record(&format!("ws close_frame code={:?}", frame.as_ref().map(|item| item.code)));
                                break;
                            }
                            Some(Err(error)) => {
                                let secrets = [secret_ticket.as_str(), secret_password.as_str()];
                                debug.record(&format!("ws read_error={}", redact(&error.to_string(), &secrets)));
                                break;
                            }
                            None => {
                                debug.record("ws read_end");
                                break;
                            }
                            Some(Ok(_)) => {}
                        }
                    }
                }
            }
            if generation_slot.load(Ordering::SeqCst) == generation {
                *outbound_slot.lock().await = None;
                let _ = app_task.emit("gateway://state", "closed");
            }
        });

        let _ = app.emit("gateway://state", "open");
        Ok(())
    }

    pub async fn disconnect(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        *self.outbound.lock().await = None;
    }

    /// `PATCH /api/profiles/{name}` with the cookie jar from login. Retries once after 401.
    pub async fn rename_profile(
        &self,
        name: &str,
        new_name: &str,
    ) -> Result<serde_json::Value, String> {
        let client = self.http_client().await?;
        let login = self
            .login
            .lock()
            .await
            .clone()
            .ok_or_else(|| "unauthorized|Sign in first".to_string())?;
        let mut response = patch_profile(&client, &login.server_url, name, new_name).await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = patch_profile(&client, &login.server_url, name, new_name).await?;
        }
        let status = response.status().as_u16();
        let body: serde_json::Value = response
            .json()
            .await
            .unwrap_or_else(|_| serde_json::json!({}));
        if (200..300).contains(&status) {
            return Ok(body);
        }
        Err(http_failure(status, &body))
    }

    /// `GET /api/files/download` through the same cookie jar. The gateway still decides if the path is readable.
    pub async fn fetch_file(&self, path: &str, profile: &str) -> Result<serde_json::Value, String> {
        if path.is_empty()
            || path.contains('\0')
            || path.split(['/', '\\']).any(|part| part == "..")
        {
            return Err("invalid_path|Refused path".into());
        }
        let client = self.http_client().await?;
        let login = self
            .login
            .lock()
            .await
            .clone()
            .ok_or_else(|| "unauthorized|Sign in first".to_string())?;
        let mut response = download_file(&client, &login.server_url, path, profile).await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = download_file(&client, &login.server_url, path, profile).await?;
        }
        let status = response.status().as_u16();
        let mime = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let name = response
            .headers()
            .get(reqwest::header::CONTENT_DISPOSITION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split("filename=").nth(1))
            .map(|value| value.trim_matches('"').to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| {
                path.rsplit(['/', '\\'])
                    .next()
                    .unwrap_or("file")
                    .to_string()
            });
        let bytes = response
            .bytes()
            .await
            .map_err(|error| format!("network|{error}"))?;
        if !(200..300).contains(&status) {
            let detail = String::from_utf8_lossy(&bytes);
            return Err(format!("http|HTTP {status}: {detail}"));
        }
        if bytes.len() > 20 * 1024 * 1024 {
            return Err("too_large|File is larger than 20 MB".into());
        }
        Ok(serde_json::json!({
            "name": name,
            "mime": mime,
            "size": bytes.len(),
            "data_base64": base64::engine::general_purpose::STANDARD.encode(bytes),
        }))
    }

    /// `GET /api/cron/jobs?profile=` through the cookie jar. Raw jobs include `live_execution`.
    pub async fn list_cron(&self, profile: &str) -> Result<serde_json::Value, String> {
        refuse_profile(profile)?;
        let client = self.http_client().await?;
        let login = self.signed_in().await?;
        let mut response = get_cron(&client, &login.server_url, profile).await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = get_cron(&client, &login.server_url, profile).await?;
        }
        json_body(response).await
    }

    /// Cookie-jar request for an allowlisted `/api/` path. No `Origin` header.
    pub async fn http_json(
        &self,
        method: &str,
        path: &str,
        body: Option<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        let (verb, path) = allowed_api_path(method, path)?;
        let client = self.http_client().await?;
        let login = self.signed_in().await?;
        let mut response = send_api(
            &client,
            &login.server_url,
            verb.clone(),
            &path,
            body.clone(),
        )
        .await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = send_api(&client, &login.server_url, verb, &path, body).await?;
        }
        json_body(response).await
    }

    /// `POST /api/chat/file-upload` multipart field `file`. Cap is 16 MiB.
    pub async fn upload_file(
        &self,
        profile: &str,
        name: &str,
        bytes: &[u8],
    ) -> Result<serde_json::Value, String> {
        refuse_profile(profile)?;
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("too_large|File is too large; cap is 16 MiB".into());
        }
        let client = self.http_client().await?;
        let login = self.signed_in().await?;
        let mut response = post_file(&client, &login.server_url, profile, name, bytes).await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = post_file(&client, &login.server_url, profile, name, bytes).await?;
        }
        json_body(response).await
    }

    /// `POST /api/chat/image-upload` JSON `{ data_url, filename }`. Cap is 25 MB.
    pub async fn upload_image(
        &self,
        profile: &str,
        filename: &str,
        data_url: &str,
    ) -> Result<serde_json::Value, String> {
        refuse_profile(profile)?;
        if data_url.len() > 25 * 1024 * 1024 * 4 / 3 + 64 {
            return Err("too_large|Image is too large; cap is 25 MB".into());
        }
        let client = self.http_client().await?;
        let login = self.signed_in().await?;
        let mut response =
            post_image(&client, &login.server_url, profile, filename, data_url).await?;
        if response.status().as_u16() == 401 {
            login_password(&client, &login).await?;
            response = post_image(&client, &login.server_url, profile, filename, data_url).await?;
        }
        json_body(response).await
    }

    async fn signed_in(&self) -> Result<Login, String> {
        self.login
            .lock()
            .await
            .clone()
            .ok_or_else(|| "unauthorized|Sign in first".to_string())
    }

    pub async fn send(&self, frame: String) -> Result<(), String> {
        let outbound = self.outbound.lock().await;
        let sender = outbound
            .as_ref()
            .ok_or_else(|| "network|not connected".to_string())?;
        sender
            .send(frame)
            .map_err(|_| "network|not connected".to_string())
    }

    async fn http_client(&self) -> Result<reqwest::Client, String> {
        let mut slot = self.http.lock().await;
        if slot.is_none() {
            let client = reqwest::Client::builder()
                .cookie_store(true)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|error| format!("network|{error}"))?;
            *slot = Some(client);
        }
        Ok(slot
            .as_ref()
            .expect("http client was just inserted")
            .clone())
    }
}

#[allow(deprecated)]
fn install_crypto() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

fn websocket_url(base: &str) -> Result<String, String> {
    let trimmed = base.trim_end_matches('/');
    let http = format!("{trimmed}/api/ws");
    if let Some(rest) = http.strip_prefix("https://") {
        Ok(format!("wss://{rest}"))
    } else if let Some(rest) = http.strip_prefix("http://") {
        Ok(format!("ws://{rest}"))
    } else {
        Err("invalid_url|Server URL must use http or https".into())
    }
}

/// `PATCH {base}/api/profiles/{name}` with no doubled or trailing slash.
///
/// `path_segments_mut().push` inserts an extra slash when the path already
/// ends in `/`, which misses FastAPI's `/api/profiles/{name}` and lands on
/// the static webapp (HTTP 405).
pub fn profile_patch_target(base: &str, name: &str) -> Result<reqwest::Url, String> {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || name.contains("..")
    {
        return Err("invalid_profile|Refused profile".into());
    }
    let root = base.trim().trim_end_matches('/');
    let mut url = reqwest::Url::parse(&format!("{root}/api/profiles"))
        .map_err(|error| format!("invalid_url|{error}"))?;
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| "invalid_url|Server URL cannot take a profile path".to_string())?;
        segments.push(name);
    }
    if url.path().contains("//") || url.path().ends_with('/') {
        return Err("invalid_url|Profile URL was not a single path".into());
    }
    Ok(url)
}

fn profile_patch_parts(
    base: &str,
    name: &str,
    new_name: &str,
) -> Result<(reqwest::Method, reqwest::Url, serde_json::Value), String> {
    Ok((
        reqwest::Method::PATCH,
        profile_patch_target(base, name)?,
        serde_json::json!({ "new_name": new_name }),
    ))
}

async fn patch_profile(
    client: &reqwest::Client,
    base: &str,
    name: &str,
    new_name: &str,
) -> Result<reqwest::Response, String> {
    let (method, url, body) = profile_patch_parts(base, name, new_name)?;
    client
        .request(method, url)
        .headers(native_headers(None))
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

fn allowed_api_path(method: &str, path: &str) -> Result<(reqwest::Method, String), String> {
    let verb = match method {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        _ => return Err("invalid_url|Method not allowed".into()),
    };
    if !path.starts_with("/api/")
        || path.contains("..")
        || path.contains('\\')
        || path.contains('\0')
        || path.contains("://")
    {
        return Err("invalid_url|Refused path".into());
    }
    let bare = path.split('?').next().unwrap_or(path);
    // /api/env is the dashboard credential write. Match it exactly so
    // /api/env/reveal, the token-gated secret read, stays refused.
    let allowed = bare == "/api/env"
        || bare.starts_with("/api/skills")
        || bare.starts_with("/api/tools/toolsets")
        || bare.starts_with("/api/mcp/servers")
        || bare.starts_with("/api/profiles")
        || bare.starts_with("/api/cron/")
        || bare.starts_with("/api/sessions")
        || bare.starts_with("/api/model/");
    if !allowed {
        return Err("invalid_url|Refused path".into());
    }
    Ok((verb, path.to_string()))
}

async fn send_api(
    client: &reqwest::Client,
    base: &str,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<reqwest::Response, String> {
    let url = reqwest::Url::parse(&format!("{}{}", base.trim_end_matches('/'), path))
        .map_err(|error| format!("invalid_url|{error}"))?;
    let mut request = client.request(method, url).headers(native_headers(None));
    if let Some(body) = body {
        request = request.json(&body);
    }
    request
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

fn refuse_profile(profile: &str) -> Result<(), String> {
    if profile.contains('/')
        || profile.contains('\\')
        || profile.contains("..")
        || profile.contains('\0')
    {
        return Err("invalid_profile|Refused profile".into());
    }
    Ok(())
}

fn safe_filename(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("file");
    let clean: String = base
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if clean.is_empty() {
        "file".into()
    } else {
        clean
    }
}

async fn json_body(response: reqwest::Response) -> Result<serde_json::Value, String> {
    let status = response.status().as_u16();
    let text = response
        .text()
        .await
        .map_err(|error| format!("network|{error}"))?;
    let body: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    if (200..300).contains(&status) {
        return Ok(body);
    }
    let detail = detail_text(&body);
    let detail = if detail.is_empty() {
        text.trim().to_string()
    } else {
        detail
    };
    Err(if detail.is_empty() {
        format!("http|HTTP {status}")
    } else {
        format!("http|HTTP {status}: {detail}")
    })
}

fn detail_text(body: &serde_json::Value) -> String {
    let mut parts = Vec::new();
    match body.get("detail") {
        Some(serde_json::Value::String(text)) => parts.push(text.clone()),
        Some(serde_json::Value::Object(map)) => {
            if let Some(reason) = map.get("reason").and_then(|value| value.as_str()) {
                parts.push(reason.to_string());
            }
            if let Some(message) = map.get("message").and_then(|value| value.as_str()) {
                parts.push(message.to_string());
            }
            if parts.is_empty() {
                parts.push(body["detail"].to_string());
            }
        }
        Some(serde_json::Value::Array(items)) => {
            let line = format_validation(items);
            if !line.is_empty() {
                parts.push(line);
            }
        }
        Some(serde_json::Value::Null) | None => {}
        Some(other) => parts.push(other.to_string()),
    }
    if let Some(reason) = body.get("reason").and_then(|value| value.as_str()) {
        if !parts.iter().any(|part| part.contains(reason)) {
            parts.push(reason.to_string());
        }
    }
    parts.join(" ")
}

fn format_validation(items: &[serde_json::Value]) -> String {
    let mut lines = Vec::new();
    for item in items {
        let Some(msg) = item.get("msg").and_then(|value| value.as_str()) else {
            continue;
        };
        let msg = msg.trim();
        if msg.is_empty() {
            continue;
        }
        let field = item
            .get("loc")
            .and_then(|value| value.as_array())
            .and_then(|loc| {
                loc.iter().rev().find_map(|part| {
                    let text = part.as_str()?;
                    if text.is_empty() || text == "body" {
                        None
                    } else {
                        Some(text.to_string())
                    }
                })
            });
        lines.push(match field {
            Some(field) => format!("{field}: {msg}"),
            None => msg.to_string(),
        });
    }
    lines.join("; ")
}

fn http_failure(status: u16, body: &serde_json::Value) -> String {
    let detail = detail_text(body);
    if detail.is_empty() {
        format!("http|HTTP {status}")
    } else {
        format!("http|HTTP {status}: {detail}")
    }
}

async fn get_cron(
    client: &reqwest::Client,
    base: &str,
    profile: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/api/cron/jobs", base.trim_end_matches('/')))
        .map_err(|error| format!("invalid_url|{error}"))?;
    if !profile.is_empty() {
        url.query_pairs_mut().append_pair("profile", profile);
    }
    client
        .get(url)
        .headers(native_headers(None))
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

async fn post_file(
    client: &reqwest::Client,
    base: &str,
    profile: &str,
    name: &str,
    bytes: &[u8],
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!(
        "{}/api/chat/file-upload",
        base.trim_end_matches('/')
    ))
    .map_err(|error| format!("invalid_url|{error}"))?;
    if !profile.is_empty() {
        url.query_pairs_mut().append_pair("profile", profile);
    }
    let boundary = format!("hermes{}", uuid_boundary());
    let filename = safe_filename(name);
    let mut body = Vec::new();
    body.extend(format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
    ).into_bytes());
    body.extend(bytes);
    body.extend(format!("\r\n--{boundary}--\r\n").into_bytes());
    let mut headers = native_headers(None);
    headers.insert(
        reqwest::header::CONTENT_TYPE,
        reqwest::header::HeaderValue::from_str(&format!(
            "multipart/form-data; boundary={boundary}"
        ))
        .map_err(|error| format!("invalid_url|{error}"))?,
    );
    client
        .post(url)
        .headers(headers)
        .body(body)
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

async fn post_image(
    client: &reqwest::Client,
    base: &str,
    profile: &str,
    filename: &str,
    data_url: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!(
        "{}/api/chat/image-upload",
        base.trim_end_matches('/')
    ))
    .map_err(|error| format!("invalid_url|{error}"))?;
    if !profile.is_empty() {
        url.query_pairs_mut().append_pair("profile", profile);
    }
    client
        .post(url)
        .headers(native_headers(None))
        .json(&serde_json::json!({ "data_url": data_url, "filename": safe_filename(filename) }))
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

fn uuid_boundary() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos:x}")
}

async fn download_file(
    client: &reqwest::Client,
    base: &str,
    path: &str,
    profile: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!(
        "{}/api/files/download",
        base.trim_end_matches('/')
    ))
    .map_err(|error| format!("invalid_url|{error}"))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("path", path);
        if !profile.is_empty() {
            query.append_pair("profile", profile);
        }
    }
    client
        .get(url)
        .headers(native_headers(None))
        .send()
        .await
        .map_err(|error| format!("network|{error}"))
}

async fn login_password(client: &reqwest::Client, login: &Login) -> Result<(), String> {
    let url = format!(
        "{}/auth/password-login",
        login.server_url.trim_end_matches('/')
    );
    let response = client
        .post(&url)
        .headers(native_headers(None))
        .json(&serde_json::json!({
            "provider": "basic",
            "username": login.username,
            "password": login.password,
            "next": ""
        }))
        .send()
        .await
        .map_err(|error| {
            format!(
                "network|{}",
                redact(&error.to_string(), &[login.password.as_str()])
            )
        })?;
    map_status(response.status().as_u16(), "login")
}

async fn mint_ticket(client: &reqwest::Client, base: &str) -> Result<String, String> {
    let primary = format!("{}{SOCKET_PATH}", base.trim_end_matches('/'));
    let response = client
        .post(&primary)
        .headers(native_headers(None))
        .send()
        .await
        .map_err(|error| format!("network|{error}"))?;
    if response.status().as_u16() == 404 {
        let fallback = format!("{}{FALLBACK_PATH}", base.trim_end_matches('/'));
        let response = client
            .post(&fallback)
            .headers(native_headers(None))
            .send()
            .await
            .map_err(|error| format!("network|{error}"))?;
        return read_ticket(response).await;
    }
    read_ticket(response).await
}

async fn read_ticket(response: reqwest::Response) -> Result<String, String> {
    map_status(response.status().as_u16(), "ticket")?;
    let body: serde_json::Value = response
        .json()
        .await
        .map_err(|error| format!("ticket|{error}"))?;
    body.get("ticket")
        .and_then(|value| value.as_str())
        .filter(|ticket| !ticket.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "ticket|The server did not return a ticket".into())
}

fn map_status(status: u16, stage: &str) -> Result<(), String> {
    match status {
        200..=299 => Ok(()),
        401 if stage == "login" => Err("invalid_credentials|Invalid credentials".into()),
        401 => Err("unauthorized|Unauthorized".into()),
        403 => Err("forbidden|Forbidden".into()),
        429 => Err("rate_limited|Too many attempts".into()),
        other => Err(format!("http|HTTP {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::StreamExt;

    #[test]
    fn profile_patch_url_is_one_segment_and_the_body_is_new_name() {
        let rooted = profile_patch_target("https://hermes.example", "teste123").unwrap();
        assert_eq!(
            rooted.as_str(),
            "https://hermes.example/api/profiles/teste123"
        );
        let slashed = profile_patch_target("https://hermes.example/", "teste123").unwrap();
        assert_eq!(
            slashed.as_str(),
            "https://hermes.example/api/profiles/teste123"
        );
        let nested = profile_patch_target("https://hermes.example/app/", "teste123").unwrap();
        assert_eq!(
            nested.as_str(),
            "https://hermes.example/app/api/profiles/teste123"
        );
        let encoded = profile_patch_target("https://hermes.example", "a b").unwrap();
        assert_eq!(
            encoded.as_str(),
            "https://hermes.example/api/profiles/a%20b"
        );
        assert!(!encoded.path().contains("//"));
        assert!(!encoded.path().ends_with('/'));
        assert!(profile_patch_target("https://hermes.example", "a/b").is_err());

        let (method, url, body) =
            profile_patch_parts("https://hermes.example/", "teste123", "novo_nome").unwrap();
        assert_eq!(method, reqwest::Method::PATCH);
        assert_eq!(url.path(), "/api/profiles/teste123");
        assert_eq!(body, serde_json::json!({ "new_name": "novo_nome" }));

        let scope = serde_json::json!({ "detail": { "reason": "profile_scope_mismatch" } });
        assert!(http_failure(403, &scope).contains("profile_scope_mismatch"));
        assert_eq!(http_failure(405, &serde_json::json!({})), "http|HTTP 405");

        let missing = serde_json::json!({
            "detail": [{
                "input": { "model": "kimi-k3.1-pro" },
                "loc": ["body", "provider"],
                "msg": "Field required",
                "type": "missing"
            }]
        });
        let message = http_failure(422, &missing);
        assert_eq!(message, "http|HTTP 422: provider: Field required");
        assert!(!message.contains('{'));
    }

    #[test]
    fn api_paths_stay_on_the_allowlist() {
        assert!(allowed_api_path("PUT", "/api/skills/toggle").is_ok());
        assert!(allowed_api_path("GET", "/api/cron/jobs?profile=default").is_ok());
        assert!(allowed_api_path("DELETE", "/api/profiles/pesquisa").is_ok());
        assert!(allowed_api_path("POST", "/api/sessions/s1/export").is_ok());
        assert!(allowed_api_path("GET", "/api/env").is_ok());
        assert!(allowed_api_path("PUT", "/api/env").is_ok());
        assert!(allowed_api_path("DELETE", "/api/env?profile=default").is_ok());
        assert!(allowed_api_path("POST", "/api/model/set").is_ok());
        assert!(allowed_api_path("GET", "/api/env/reveal").is_err());
        assert!(allowed_api_path("POST", "/api/env/reveal").is_err());
        assert!(allowed_api_path("PUT", "/api/env/extra").is_err());
        assert!(allowed_api_path("GET", "/api/files/download?path=../secret").is_err());
        assert!(allowed_api_path("GET", "https://evil.example/api/skills").is_err());
        assert!(allowed_api_path("TRACE", "/api/skills").is_err());
    }

    struct KillOnDrop(std::process::Child);

    impl Drop for KillOnDrop {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[tokio::test]
    async fn native_client_reaches_gateway_ready_without_origin() {
        let port = 18787;
        let child = std::process::Command::new("node")
            .arg("mock/gateway.mjs")
            .env("PORT", port.to_string())
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("node mock");
        let _guard = KillOnDrop(child);
        let base = format!("http://127.0.0.1:{port}");
        let health = format!("{base}/mock/health");
        let client = reqwest::Client::builder()
            .cookie_store(true)
            .build()
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if client
                .get(&health)
                .send()
                .await
                .ok()
                .filter(|response| response.status().is_success())
                .is_some()
            {
                break;
            }
            if std::time::Instant::now() > deadline {
                panic!("mock did not start");
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }

        let login = Login {
            server_url: base.clone(),
            username: "demo".into(),
            password: "demo".into(),
        };
        login_password(&client, &login).await.unwrap();
        let ticket = mint_ticket(&client, &base).await.unwrap();
        let request = websocket_request(&websocket_url(&base).unwrap(), &ticket).unwrap();
        assert!(request.headers().get("origin").is_none());
        assert!(!request.uri().to_string().contains(&ticket));

        let (mut stream, response) = tokio_tungstenite::connect_async(request).await.unwrap();
        let selected = response
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        assert_eq!(selected, GATEWAY_PROTOCOL);
        let frame = tokio::time::timeout(std::time::Duration::from_secs(5), stream.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let text = frame.to_text().unwrap();
        assert!(text.contains("gateway.ready"));
        assert!(text.contains("session_authority"));
    }
}

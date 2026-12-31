use std::future::Future;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::tungstenite::Message;

use crate::connections;
use crate::debug_log::DebugLog;
use crate::headers::{
    auth_headers, native_headers, redact, relay_websocket_request, websocket_request,
    GATEWAY_PROTOCOL,
};
use crate::native_oauth;
use crate::secrets::Login;

const SOCKET_PATH: &str = "/api/webapp/socket-ticket?socket=gateway";
const FALLBACK_PATH: &str = "/api/auth/ws-ticket";
/// One-use ticket that admits a socket on the host's relay to another gateway.
const RELAY_TICKET_PATH: &str = "/api/webapp/socket-ticket?socket=relay";
/// The host's list of saved gateways, shared with Hermes Desktop and the Webapp.
const HOST_GATEWAYS_PATH: &str = "/api/gateway-connections";
/// What `side_call` may ask another gateway: read its bots and lend one to a room.
const SIDE_METHODS: [&str; 3] = ["profiles.list", "groups.capabilities", "groups.peer.invite"];
const SIDE_CALL_ID: &str = "side-1";

/// How long one step of a dial (password login, socket ticket, socket upgrade)
/// may take. A token refresh is not one of them: it keeps its own, longer limit,
/// because dropping a refresh midway can lose the rotated token.
const STEP_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_secs(2)
} else {
    Duration::from_secs(15)
};

/// Without a limit, a host that accepts and never answers would leave the app
/// "reconnecting" for good: the retry loop only goes on when a dial ends.
async fn in_time<T>(step: impl Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(STEP_TIMEOUT, step)
        .await
        .unwrap_or_else(|_| Err("network|The gateway did not answer in time".into()))
}

/// The largest file the app downloads, in the preview or to disk.
const DOWNLOAD_LIMIT: usize = 20 * 1024 * 1024;
/// How much of a refused download's answer is read for its reason.
const FAILURE_LIMIT: usize = 64 * 1024;

/// Read a body of at most `limit` bytes. A larger one is refused by the size it
/// announces, before any of it is read, or as soon as it passes the limit.
/// The time limit is for each piece, so a slow link still finishes a large file.
async fn read_capped(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    let too_large = || "too_large|File is larger than 20 MB".to_string();
    let announced = response.content_length().unwrap_or(0);
    if announced > limit as u64 {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(announced as usize);
    loop {
        let piece = in_time(async {
            response
                .chunk()
                .await
                .map_err(|error| format!("network|{error}"))
        })
        .await?;
        let Some(piece) = piece else {
            return Ok(bytes);
        };
        if bytes.len() + piece.len() > limit {
            return Err(too_large());
        }
        bytes.extend_from_slice(&piece);
    }
}

/// How long the gateway may take to answer a read.
const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// A change may do slow work before it answers: test an MCP server, write a
/// provider's keys, rename a bot.
const WRITE_TIMEOUT: Duration = Duration::from_secs(180);
/// A transcript, a reply read aloud, or an attachment on a slow link.
const LONG_TIMEOUT: Duration = Duration::from_secs(600);

/// "Run now" on a scheduled job answers only when the job ends.
const JOB_TIMEOUT: Duration = Duration::from_secs(3600);

/// The whole call, from the first byte sent to the last one read, has to end by
/// then. Without it a gateway that stops answering leaves the screen waiting.
fn api_timeout(method: &reqwest::Method, path: &str) -> Duration {
    let bare = path.split('?').next().unwrap_or(path);
    if bare.starts_with("/api/audio/") {
        LONG_TIMEOUT
    } else if bare.starts_with("/api/cron/jobs/") && bare.ends_with("/trigger") {
        JOB_TIMEOUT
    } else if *method == reqwest::Method::GET {
        READ_TIMEOUT
    } else {
        WRITE_TIMEOUT
    }
}

/// Tests wait for the short limit instead.
fn deadline(limit: Duration) -> Duration {
    if cfg!(test) {
        STEP_TIMEOUT
    } else {
        limit
    }
}

fn transport_failure(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "network|The gateway did not answer in time".into()
    } else {
        format!("network|{error}")
    }
}

pub struct Gateway {
    /// `(oauth, client)`. OAuth uses a jar with no cookies so a leftover
    /// password session is not sent beside the bearer token.
    http: Mutex<Option<(bool, reqwest::Client)>>,
    login: Mutex<Option<Login>>,
    /// Saved connection the login belongs to. A token refresh is written back
    /// to this slot, even when it finishes after the user switched away.
    /// Lock order: `connection` before `login`.
    connection: Mutex<Option<String>>,
    /// One refresh at a time. A second 401 that already sees a new access token skips it.
    reauth: Mutex<()>,
    secrets_dir: PathBuf,
    generation: Arc<AtomicU64>,
    outbound: Arc<Mutex<Option<mpsc::UnboundedSender<String>>>>,
    debug: Arc<DebugLog>,
}

impl Gateway {
    pub fn new(debug: Arc<DebugLog>, secrets_dir: PathBuf) -> Self {
        Self {
            http: Mutex::new(None),
            login: Mutex::new(None),
            connection: Mutex::new(None),
            reauth: Mutex::new(()),
            secrets_dir,
            generation: Arc::new(AtomicU64::new(0)),
            outbound: Arc::new(Mutex::new(None)),
            debug,
        }
    }

    pub async fn connect(
        &self,
        app: AppHandle,
        connection: String,
        mut login: Login,
        relay: String,
    ) -> Result<(), String> {
        login.relay = relay;
        install_crypto();
        self.disconnect().await;
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let _ = app.emit("gateway://state", "connecting");
        let dialed = self.dial(&app, generation, connection, login).await;
        if let Err(error) = &dialed {
            // A dial that was given up must not report into the one that replaced it.
            if self.generation.load(Ordering::SeqCst) == generation {
                let _ = app.emit("gateway://state", format!("error:{error}"));
            }
        }
        dialed
    }

    async fn dial(
        &self,
        app: &AppHandle,
        generation: u64,
        connection: String,
        login: Login,
    ) -> Result<(), String> {
        let oauth = login.is_oauth();
        let client = self.http_client(oauth).await?;
        self.set_signed_in(Some(connection), login.clone()).await;
        let login = if oauth {
            self.ensure_fresh(login).await?
        } else {
            login_password(&client, &login).await?;
            login
        };
        let ticket = match mint_ticket(&client, &login).await {
            Ok(ticket) => ticket,
            Err(error) if error.starts_with("unauthorized|") => {
                let rejected = login.access_token.clone();
                self.reauthenticate(
                    &client,
                    if login.is_oauth() {
                        Some(rejected.as_str())
                    } else {
                        None
                    },
                )
                .await?;
                let fresh = self.signed_in().await?;
                mint_ticket(&client, &fresh).await?
            }
            Err(error) => return Err(error),
        };

        let login = self.signed_in().await.unwrap_or(login);
        let url = websocket_url(&login.api_base())?;
        let request = if login.relay.is_empty() {
            websocket_request(&url, &ticket)?
        } else {
            relay_websocket_request(&url, &ticket, &login.server_url)?
        };
        let hidden = vec![
            ticket.clone(),
            login.password.clone(),
            login.access_token.clone(),
            login.refresh_token.clone(),
        ];
        let upgrade = async {
            tokio_tungstenite::connect_async(request)
                .await
                .map_err(|error| {
                    let refs = secret_refs(&hidden);
                    let relayed = match &error {
                        tokio_tungstenite::tungstenite::Error::Http(answer)
                            if !login.relay.is_empty() =>
                        {
                            relay_socket_failure(answer.status().as_u16())
                        }
                        _ => None,
                    };
                    relayed
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("network|{}", redact(&error.to_string(), &refs)))
                })
        };
        let (stream, response) = in_time(upgrade).await?;
        let selected = response
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        // The relay accepts with whatever the other gateway chose; a gateway
        // that admits a query ticket may choose none.
        let relayed_plain = !login.relay.is_empty() && selected.is_empty();
        if selected != GATEWAY_PROTOCOL && !relayed_plain {
            return Err("protocol|server did not select hermes-gateway-v1".into());
        }

        let (mut write, mut read) = stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        {
            // Signing out, or a newer dial, may have come while this one was on
            // its way. Its socket is dropped here instead of staying open.
            let mut outbound = self.outbound.lock().await;
            if self.generation.load(Ordering::SeqCst) != generation {
                return Err("cancelled|The connection was given up".into());
            }
            *outbound = Some(tx);
        }

        let app_task = app.clone();
        let generation_slot = Arc::clone(&self.generation);
        let outbound_slot = Arc::clone(&self.outbound);
        let debug = Arc::clone(&self.debug);
        let hidden_task = hidden.clone();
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
                                let refs = secret_refs(&hidden_task);
                                debug.record(&format!("ws read_error={}", redact(&error.to_string(), &refs)));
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = patch_profile(&client, &login, name, new_name).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                async move { patch_profile(&client, &fresh, name, new_name).await }
            })
            .await?;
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = download_file(&client, &login, path, profile).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                let path = path.to_string();
                let profile = profile.to_string();
                async move { download_file(&client, &fresh, &path, &profile).await }
            })
            .await?;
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
        if !(200..300).contains(&status) {
            let detail = read_capped(response, FAILURE_LIMIT)
                .await
                .unwrap_or_default();
            let detail = String::from_utf8_lossy(&detail);
            return Err(format!("http|HTTP {status}: {detail}"));
        }
        let bytes = read_capped(response, DOWNLOAD_LIMIT).await?;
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = get_cron(&client, &login, profile).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                async move { get_cron(&client, &fresh, profile).await }
            })
            .await?;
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = send_api(&client, &login, verb.clone(), &path, body.clone()).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                let verb = verb.clone();
                let path = path.clone();
                let body = body.clone();
                async move { send_api(&client, &fresh, verb, &path, body).await }
            })
            .await?;
        json_body(response).await
    }

    /// One JSON-RPC call on another gateway of the signed-in host, over a socket
    /// of its own that closes with the answer. The app's socket stays where it is.
    /// Only the calls a room needs to seat a bot of that gateway are allowed:
    /// this is not a second session.
    pub async fn side_call(
        &self,
        route: &str,
        method: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        if !SIDE_METHODS.contains(&method) {
            return Err("invalid_method|This call is not allowed on another gateway".into());
        }
        install_crypto();
        let mut login = self.signed_in().await?;
        login.relay = route.to_string();
        let client = self.http_client(login.is_oauth()).await?;
        let ticket = match mint_ticket(&client, &login).await {
            Ok(ticket) => ticket,
            Err(error) if error.starts_with("unauthorized|") => {
                let rejected = login.access_token.clone();
                self.reauthenticate(
                    &client,
                    if login.is_oauth() {
                        Some(rejected.as_str())
                    } else {
                        None
                    },
                )
                .await?;
                login = self.signed_in().await?;
                login.relay = route.to_string();
                mint_ticket(&client, &login).await?
            }
            Err(error) => return Err(error),
        };
        let url = websocket_url(&login.api_base())?;
        let request = if login.relay.is_empty() {
            websocket_request(&url, &ticket)?
        } else {
            relay_websocket_request(&url, &ticket, &login.server_url)?
        };
        let hidden = vec![
            ticket.clone(),
            login.password.clone(),
            login.access_token.clone(),
            login.refresh_token.clone(),
        ];
        let relayed = !login.relay.is_empty();
        let exchange = async {
            let (mut stream, _) =
                tokio_tungstenite::connect_async(request)
                    .await
                    .map_err(|error| {
                        let refs = secret_refs(&hidden);
                        let refused = match &error {
                            tokio_tungstenite::tungstenite::Error::Http(answer) if relayed => {
                                relay_socket_failure(answer.status().as_u16())
                            }
                            _ => None,
                        };
                        refused.map(str::to_string).unwrap_or_else(|| {
                            format!("network|{}", redact(&error.to_string(), &refs))
                        })
                    })?;
            let mut sent = false;
            while let Some(incoming) = stream.next().await {
                let text = match incoming {
                    Ok(Message::Text(text)) => text.to_string(),
                    Ok(Message::Binary(bytes)) => String::from_utf8_lossy(&bytes).to_string(),
                    Ok(Message::Ping(payload)) => {
                        let _ = stream.send(Message::Pong(payload)).await;
                        continue;
                    }
                    Ok(Message::Close(_)) => break,
                    Ok(_) => continue,
                    Err(error) => {
                        let refs = secret_refs(&hidden);
                        return Err(format!("network|{}", redact(&error.to_string(), &refs)));
                    }
                };
                let Ok(frame) = serde_json::from_str::<serde_json::Value>(&text) else {
                    continue;
                };
                if !sent && side_ready(&frame) {
                    let call = serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": SIDE_CALL_ID,
                        "method": method,
                        "params": params,
                    });
                    stream
                        .send(Message::Text(call.to_string().into()))
                        .await
                        .map_err(|error| format!("network|{error}"))?;
                    sent = true;
                    continue;
                }
                if sent && frame.get("id").and_then(|id| id.as_str()) == Some(SIDE_CALL_ID) {
                    let _ = stream.send(Message::Close(None)).await;
                    return side_answer(&frame);
                }
            }
            Err("network|The other gateway closed the connection".to_string())
        };
        tokio::time::timeout(std::time::Duration::from_secs(30), exchange)
            .await
            .map_err(|_| "timeout|The other gateway did not answer in time".to_string())?
    }

    /// The gateways saved on the signed-in Hermes host (`GET /api/gateway-connections`),
    /// always asked of the host itself, whichever gateway the socket is on.
    pub async fn host_gateways(&self) -> Result<serde_json::Value, String> {
        let mut login = self.signed_in().await?;
        login.relay.clear();
        let client = self.http_client(login.is_oauth()).await?;
        let response = send_api(
            &client,
            &login,
            reqwest::Method::GET,
            HOST_GATEWAYS_PATH,
            None,
        )
        .await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |mut fresh| {
                let client = client.clone();
                fresh.relay.clear();
                async move {
                    send_api(
                        &client,
                        &fresh,
                        reqwest::Method::GET,
                        HOST_GATEWAYS_PATH,
                        None,
                    )
                    .await
                }
            })
            .await?;
        if response.status().as_u16() == 404 {
            // An older host has no shared list: only its own gateway.
            return Ok(serde_json::json!({ "connections": [] }));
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = post_file(&client, &login, profile, name, bytes).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                async move { post_file(&client, &fresh, profile, name, bytes).await }
            })
            .await?;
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
        let login = self.signed_in().await?;
        let client = self.http_client(login.is_oauth()).await?;
        let response = post_image(&client, &login, profile, filename, data_url).await?;
        let response = self
            .retry_unauthorized(&client, &login, response, |fresh| {
                let client = client.clone();
                async move { post_image(&client, &fresh, profile, filename, data_url).await }
            })
            .await?;
        json_body(response).await
    }

    async fn signed_in(&self) -> Result<Login, String> {
        self.login
            .lock()
            .await
            .clone()
            .ok_or_else(|| "unauthorized|Sign in first".to_string())
    }

    async fn http_client(&self, oauth: bool) -> Result<reqwest::Client, String> {
        let mut slot = self.http.lock().await;
        if slot.as_ref().map(|(mode, _)| *mode) != Some(oauth) {
            let client = reqwest::Client::builder()
                .cookie_store(!oauth)
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(STEP_TIMEOUT)
                .build()
                .map_err(|error| format!("network|{error}"))?;
            *slot = Some((oauth, client));
        }
        Ok(slot
            .as_ref()
            .expect("http client was just inserted")
            .1
            .clone())
    }

    /// Refresh a native token that is inside the skew window, before the ticket call.
    async fn ensure_fresh(&self, login: Login) -> Result<Login, String> {
        if !login.is_oauth()
            || !native_oauth::needs_refresh(login.expires_at, native_oauth::unix_now())
        {
            return Ok(login);
        }
        let _guard = self.reauth.lock().await;
        let (connection, current) = self.session().await;
        let current = current.ok_or_else(|| "cancelled|Signed out".to_string())?;
        if !native_oauth::needs_refresh(current.expires_at, native_oauth::unix_now()) {
            return Ok(current);
        }
        self.refresh_stored(connection, &current).await
    }

    /// One re-login after HTTP 401. Password repeats the form. OAuth rotates the refresh token once.
    async fn reauthenticate(
        &self,
        client: &reqwest::Client,
        rejected_access: Option<&str>,
    ) -> Result<(), String> {
        let _guard = self.reauth.lock().await;
        let (connection, current) = self.session().await;
        let current = current.ok_or_else(|| "unauthorized|Sign in first".to_string())?;
        if !current.is_oauth() {
            return login_password(client, &current).await;
        }
        if let (Some(rejected), Some(current_token)) = (rejected_access, current.access_bearer()) {
            if rejected != current_token {
                return Ok(());
            }
        }
        self.refresh_stored(connection, &current).await.map(|_| ())
    }

    /// The connection id and login, read together so they always match.
    async fn session(&self) -> (Option<String>, Option<Login>) {
        let connection = self.connection.lock().await;
        let login = self.login.lock().await;
        (connection.clone(), login.clone())
    }

    async fn set_signed_in(&self, connection: Option<String>, login: Login) {
        let mut slot = self.connection.lock().await;
        let mut current = self.login.lock().await;
        *slot = connection;
        *current = Some(login);
    }

    /// Drop the login and its cookies from memory on sign-out, so a call still
    /// on its way cannot use them again.
    pub async fn forget_login(&self) {
        let mut slot = self.connection.lock().await;
        let mut current = self.login.lock().await;
        *slot = None;
        *current = None;
        *self.http.lock().await = None;
    }

    /// Persist a rotated (or revoked) token to the connection it came from.
    /// Refused when that sign-in was signed out or replaced meanwhile: writing
    /// it would sign the user back in.
    /// The in-memory login is replaced only while that connection is still
    /// the one in use, so a refresh that ends after a switch never leaks the
    /// old gateway's token into the new session.
    async fn store_refreshed(
        &self,
        connection: &Option<String>,
        previous: &Login,
        next: &Login,
    ) -> Result<(), String> {
        if let Some(id) = connection {
            if !connections::store_refreshed(&self.secrets_dir, id, previous, next)? {
                return Err("cancelled|Signed out while the sign-in was renewed".into());
            }
        }
        let slot = self.connection.lock().await;
        if *slot == *connection {
            *self.login.lock().await = Some(next.clone());
        }
        Ok(())
    }

    async fn refresh_stored(
        &self,
        connection: Option<String>,
        current: &Login,
    ) -> Result<Login, String> {
        match native_oauth::refresh(current).await {
            Ok(mut next) => {
                next.relay = current.relay.clone();
                self.store_refreshed(&connection, current, &next).await?;
                Ok(next)
            }
            Err(error) if error.starts_with("unauthorized|") => {
                let mut cleared = current.clone();
                cleared.access_token.clear();
                cleared.refresh_token.clear();
                cleared.expires_at = 0;
                let _ = self.store_refreshed(&connection, current, &cleared).await;
                Err(error)
            }
            Err(error) => Err(error),
        }
    }

    async fn retry_unauthorized<F, Fut>(
        &self,
        client: &reqwest::Client,
        login: &Login,
        response: reqwest::Response,
        again: F,
    ) -> Result<reqwest::Response, String>
    where
        F: FnOnce(Login) -> Fut,
        Fut: std::future::Future<Output = Result<reqwest::Response, String>>,
    {
        if response.status().as_u16() != 401 {
            return Ok(response);
        }
        let rejected = login.access_token.clone();
        self.reauthenticate(
            client,
            if login.is_oauth() {
                Some(rejected.as_str())
            } else {
                None
            },
        )
        .await?;
        let fresh = self.signed_in().await?;
        again(fresh).await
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
    login: &Login,
    name: &str,
    new_name: &str,
) -> Result<reqwest::Response, String> {
    let (method, url, body) = profile_patch_parts(&login.api_base(), name, new_name)?;
    client
        .request(method, url)
        .headers(session_headers(login))
        .json(&body)
        .timeout(deadline(WRITE_TIMEOUT))
        .send()
        .await
        .map_err(transport_failure)
}

/// Percent-decode one path segment. `None` for a malformed escape or bytes
/// that are not UTF-8, so the caller refuses the path.
fn decode_segment(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = raw.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The path part of an API request split into decoded segments, after the
/// leading `/api`. Refused when any segment, once decoded, could change which
/// route the gateway serves: empty, `.` or `..` (the URL parser folds
/// `%2e%2e` into `..` before the request leaves), or one that hides a slash,
/// a backslash, a NUL or a second layer of escapes.
fn api_segments(bare: &str) -> Option<Vec<String>> {
    let rest = bare.strip_prefix("/api/")?;
    let mut segments = Vec::new();
    for raw in rest.split('/') {
        let segment = decode_segment(raw)?;
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.contains(['/', '\\', '\0', '%'])
            || segment.chars().any(char::is_control)
        {
            return None;
        }
        segments.push(segment);
    }
    Some(segments)
}

fn allowed_api_path(method: &str, path: &str) -> Result<(reqwest::Method, String), String> {
    use reqwest::Method;
    let verb = match method {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        _ => return Err("invalid_url|Method not allowed".into()),
    };
    let refused = || "invalid_url|Refused path".to_string();
    if !path.starts_with("/api/")
        || path.contains("..")
        || path.contains('\\')
        || path.contains('\0')
        || path.contains('#')
        || path.contains("://")
    {
        return Err(refused());
    }
    let bare = path.split('?').next().unwrap_or(path);
    let segments = api_segments(bare).ok_or_else(refused)?;
    let parts: Vec<&str> = segments.iter().map(String::as_str).collect();
    let is = |allowed: &[Method]| allowed.contains(&verb);
    let allowed = match parts.as_slice() {
        // Public gateway status. The About dialog reads its version.
        ["status"] => is(&[Method::GET]),
        // The dashboard credential write. Exactly this route, so
        // /api/env/reveal, the token-gated secret read, stays refused.
        ["env"] => is(&[Method::GET, Method::PUT, Method::DELETE]),
        ["skills", ..] | ["tools", "toolsets", ..] | ["mcp", "servers", ..] | ["cron", _, ..] => {
            true
        }
        // MCP sign-in status and cancel. The callback itself is the browser's, not ours.
        ["mcp", "oauth", "flows", _] => is(&[Method::GET, Method::DELETE]),
        ["model", _, ..] => true,
        // Bots: the list, one bot (deleting a bot is the only DELETE), and
        // its soul and model. Renames go through `profile_rename`.
        ["profiles"] => is(&[Method::GET]),
        ["profiles", _] => is(&[Method::GET, Method::DELETE]),
        ["profiles", _, "soul" | "model"] => is(&[Method::GET, Method::PUT]),
        // History: list, search, one session (read or retitle) and its export.
        // Nothing here deletes a session.
        ["sessions"] | ["sessions", "search"] => is(&[Method::GET]),
        ["sessions", _] => is(&[Method::GET, Method::PATCH]),
        ["sessions", _, "export"] => is(&[Method::GET]),
        // Memory: list a bot's entries, read, edit or delete one, or clear
        // the files. Switching the memory provider stays in Hermes Agent.
        ["memory"] => is(&[Method::GET]),
        ["memory", "reset"] => is(&[Method::POST]),
        ["learning", "graph"] => is(&[Method::GET]),
        ["learning", "node"] => is(&[Method::GET, Method::PUT, Method::DELETE]),
        // Voice: one recorded clip in, its transcript out; one reply in, its audio out.
        // Nothing else under /api/audio (no provider keys, no live sessions).
        ["audio", "transcribe" | "speak"] => is(&[Method::POST]),
        _ => false,
    };
    if !allowed {
        return Err(refused());
    }
    Ok((verb, path.to_string()))
}

async fn send_api(
    client: &reqwest::Client,
    login: &Login,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
) -> Result<reqwest::Response, String> {
    let url = reqwest::Url::parse(&format!("{}{}", login.api_base(), path))
        .map_err(|error| format!("invalid_url|{error}"))?;
    let limit = api_timeout(&method, path);
    let mut request = client
        .request(method, url)
        .headers(session_headers(login))
        .timeout(deadline(limit));
    if let Some(body) = body {
        request = request.json(&body);
    }
    request.send().await.map_err(transport_failure)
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
    let text = response.text().await.map_err(transport_failure)?;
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
    login: &Login,
    profile: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/api/cron/jobs", login.api_base()))
        .map_err(|error| format!("invalid_url|{error}"))?;
    if !profile.is_empty() {
        url.query_pairs_mut().append_pair("profile", profile);
    }
    client
        .get(url)
        .headers(session_headers(login))
        .timeout(deadline(READ_TIMEOUT))
        .send()
        .await
        .map_err(transport_failure)
}

async fn post_file(
    client: &reqwest::Client,
    login: &Login,
    profile: &str,
    name: &str,
    bytes: &[u8],
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/api/chat/file-upload", login.api_base()))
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
    let mut headers = session_headers(login);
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
        .timeout(deadline(LONG_TIMEOUT))
        .send()
        .await
        .map_err(transport_failure)
}

async fn post_image(
    client: &reqwest::Client,
    login: &Login,
    profile: &str,
    filename: &str,
    data_url: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/api/chat/image-upload", login.api_base()))
        .map_err(|error| format!("invalid_url|{error}"))?;
    if !profile.is_empty() {
        url.query_pairs_mut().append_pair("profile", profile);
    }
    client
        .post(url)
        .headers(session_headers(login))
        .json(&serde_json::json!({ "data_url": data_url, "filename": safe_filename(filename) }))
        .timeout(deadline(LONG_TIMEOUT))
        .send()
        .await
        .map_err(transport_failure)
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
    login: &Login,
    path: &str,
    profile: &str,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/api/files/download", login.api_base()))
        .map_err(|error| format!("invalid_url|{error}"))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("path", path);
        if !profile.is_empty() {
            query.append_pair("profile", profile);
        }
    }
    // Only the answer's start: `read_capped` times the body piece by piece, so a
    // slow link still finishes a large file.
    let answer = client.get(url).headers(session_headers(login)).send();
    match tokio::time::timeout(deadline(READ_TIMEOUT), answer).await {
        Ok(answer) => answer.map_err(transport_failure),
        Err(_) => Err("network|The gateway did not answer in time".into()),
    }
}

fn session_headers(login: &Login) -> reqwest::header::HeaderMap {
    auth_headers(login.access_bearer().as_deref())
}

fn secret_refs(values: &[String]) -> Vec<&str> {
    values
        .iter()
        .filter(|value| value.len() >= 4)
        .map(String::as_str)
        .collect()
}

async fn login_password(client: &reqwest::Client, login: &Login) -> Result<(), String> {
    in_time(post_password(client, login)).await
}

async fn post_password(client: &reqwest::Client, login: &Login) -> Result<(), String> {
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

async fn mint_ticket(client: &reqwest::Client, login: &Login) -> Result<String, String> {
    in_time(request_ticket(client, login)).await
}

async fn request_ticket(client: &reqwest::Client, login: &Login) -> Result<String, String> {
    let base = login.server_url.trim_end_matches('/');
    let headers = session_headers(login);
    if !login.relay.is_empty() {
        let response = client
            .post(format!("{base}{RELAY_TICKET_PATH}"))
            .headers(headers)
            .send()
            .await
            .map_err(|error| format!("network|{error}"))?;
        if response.status().as_u16() == 404 {
            return Err(
                "relay_unsupported|This Hermes host does not relay to other gateways".into(),
            );
        }
        return read_ticket(response).await;
    }
    // A bearer session uses the auth ticket. The webapp socket ticket is the
    // cookie path, and a session-token ticket does not open the signed-in socket.
    let (primary, fallback) = if login.access_bearer().is_some() {
        (FALLBACK_PATH, SOCKET_PATH)
    } else {
        (SOCKET_PATH, FALLBACK_PATH)
    };
    let response = client
        .post(format!("{base}{primary}"))
        .headers(headers.clone())
        .send()
        .await
        .map_err(|error| format!("network|{error}"))?;
    if response.status().as_u16() == 404 {
        let response = client
            .post(format!("{base}{fallback}"))
            .headers(headers)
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

/// The gateway announced itself: `{"method": "event", "params": {"type": "gateway.ready"}}`.
fn side_ready(frame: &serde_json::Value) -> bool {
    frame.get("method").and_then(|value| value.as_str()) == Some("event")
        && frame
            .pointer("/params/type")
            .and_then(|value| value.as_str())
            == Some("gateway.ready")
}

/// The call's result, or `rpc|<code>|<message>` the page turns back into an RPC error.
fn side_answer(frame: &serde_json::Value) -> Result<serde_json::Value, String> {
    if let Some(error) = frame.get("error") {
        let code = error
            .get("code")
            .and_then(|value| value.as_i64())
            .unwrap_or(0);
        let message = error
            .get("message")
            .and_then(|value| value.as_str())
            .unwrap_or("The other gateway refused the call");
        return Err(format!("rpc|{code}|{message}"));
    }
    Ok(frame
        .get("result")
        .cloned()
        .unwrap_or(serde_json::Value::Null))
}

/// What the host's answer to a relayed socket means. The host refuses with
/// 401 when its own sign-in is missing and with 403 when it could not reach
/// the other gateway (`webapp_relay_proxy`), so a 403 here is not the user's
/// fault and must not send them back to sign in.
fn relay_socket_failure(status: u16) -> Option<&'static str> {
    match status {
        401 => Some("unauthorized|The Hermes host session expired"),
        403 | 502 | 503 | 504 => {
            Some("relay_unreachable|The gateway did not answer through the Hermes host")
        }
        404 => Some("relay_missing|This gateway is no longer on the Hermes host"),
        _ => None,
    }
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
    use crate::secrets::{self, Slot};
    use futures_util::StreamExt;

    #[test]
    fn a_side_call_waits_for_ready_and_reads_its_answer() {
        assert!(side_ready(&serde_json::json!({
            "jsonrpc": "2.0", "method": "event", "params": {"type": "gateway.ready", "payload": {}}
        })));
        assert!(!side_ready(&serde_json::json!({
            "jsonrpc": "2.0", "method": "event", "params": {"type": "message.delta"}
        })));
        assert_eq!(
            side_answer(&serde_json::json!({"id": "side-1", "result": {"grant": "g"}})).unwrap(),
            serde_json::json!({"grant": "g"})
        );
        assert_eq!(
            side_answer(&serde_json::json!({
                "id": "side-1", "error": {"code": 4120, "message": "room_link_unavailable"}
            }))
            .unwrap_err(),
            "rpc|4120|room_link_unavailable"
        );
        assert!(SIDE_METHODS.contains(&"groups.peer.invite"));
        assert!(!SIDE_METHODS.contains(&"groups.peer.register"));
    }

    #[test]
    fn a_relay_refusal_is_not_a_wrong_password() {
        assert!(relay_socket_failure(403)
            .unwrap()
            .starts_with("relay_unreachable|"));
        assert!(relay_socket_failure(502)
            .unwrap()
            .starts_with("relay_unreachable|"));
        assert!(relay_socket_failure(404)
            .unwrap()
            .starts_with("relay_missing|"));
        assert!(relay_socket_failure(401)
            .unwrap()
            .starts_with("unauthorized|"));
        assert_eq!(relay_socket_failure(500), None);
    }

    #[tokio::test]
    async fn a_refresh_that_ends_after_a_switch_stays_with_its_connection() {
        let sandbox = crate::connections::tests::sandbox("gateway-refresh");
        let dir = sandbox.dir.clone();
        let gateway = Gateway::new(Arc::new(DebugLog::open(&dir)), dir.clone());
        let old = Login {
            server_url: "https://a.example".into(),
            auth: "oauth".into(),
            access_token: "a-old".into(),
            refresh_token: "a-refresh".into(),
            ..Login::default()
        };
        let other = Login {
            server_url: "https://b.example".into(),
            username: "bob".into(),
            password: "pb".into(),
            ..Login::default()
        };
        secrets::save(&dir, Slot::Connection("c_a"), &old).unwrap();
        gateway.set_signed_in(Some("c_a".into()), old.clone()).await;
        let (connection, _) = gateway.session().await;

        // The user switches before the refresh for `c_a` comes back.
        gateway
            .set_signed_in(Some("c_b".into()), other.clone())
            .await;
        let mut rotated = old.clone();
        rotated.access_token = "a-new".into();
        gateway
            .store_refreshed(&connection, &old, &rotated)
            .await
            .unwrap();

        let stored = secrets::load(&dir, Slot::Connection("c_a"))
            .unwrap()
            .unwrap();
        assert_eq!(stored.access_token, "a-new");
        assert!(secrets::load(&dir, Slot::Connection("c_b"))
            .unwrap()
            .is_none());
        let (active, login) = gateway.session().await;
        assert_eq!(active.as_deref(), Some("c_b"));
        assert_eq!(login.unwrap().password, "pb");

        // Without a switch the in-memory login follows the refresh.
        secrets::save(&dir, Slot::Connection("c_a"), &old).unwrap();
        gateway.set_signed_in(Some("c_a".into()), old.clone()).await;
        let (connection, _) = gateway.session().await;
        gateway
            .store_refreshed(&connection, &old, &rotated)
            .await
            .unwrap();
        assert_eq!(gateway.signed_in().await.unwrap().access_token, "a-new");
    }

    #[tokio::test]
    async fn a_refresh_that_ends_after_a_sign_out_does_not_sign_back_in() {
        let sandbox = crate::connections::tests::sandbox("gateway-sign-out");
        let dir = sandbox.dir.clone();
        let gateway = Gateway::new(Arc::new(DebugLog::open(&dir)), dir.clone());
        let token = |access: &str| Login {
            server_url: "https://a.example".into(),
            auth: "oauth".into(),
            access_token: access.into(),
            refresh_token: format!("{access}-refresh"),
            ..Login::default()
        };
        let (old, rotated) = (token("old"), token("rotated"));
        let id = connections::remember(&dir, &old).unwrap();
        gateway.set_signed_in(Some(id.clone()), old.clone()).await;
        let (connection, _) = gateway.session().await;

        gateway.forget_login().await;
        connections::forget_active(&dir).unwrap();
        let late = gateway.store_refreshed(&connection, &old, &rotated).await;
        assert!(late.unwrap_err().starts_with("cancelled|"));
        assert!(connections::active_login(&dir)
            .unwrap()
            .unwrap()
            .1
            .is_none());
        assert!(gateway.signed_in().await.is_err());
        assert!(gateway.ensure_fresh(old.clone()).await.is_err());

        // A new sign-in to the same connection is not overwritten either.
        let newer = token("newer");
        assert_eq!(connections::remember(&dir, &newer).unwrap(), id);
        gateway.set_signed_in(Some(id), newer.clone()).await;
        assert!(gateway
            .store_refreshed(&connection, &old, &rotated)
            .await
            .is_err());
        let saved = connections::active_login(&dir).unwrap().unwrap().1.unwrap();
        assert_eq!(saved.access_token, "newer");
        assert_eq!(gateway.signed_in().await.unwrap().access_token, "newer");
    }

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
        assert!(allowed_api_path("GET", "/api/sessions/s1/export").is_ok());
        assert!(allowed_api_path("GET", "/api/env").is_ok());
        assert!(allowed_api_path("PUT", "/api/env").is_ok());
        assert!(allowed_api_path("DELETE", "/api/env?profile=default").is_ok());
        assert!(allowed_api_path("POST", "/api/model/set").is_ok());
        assert!(allowed_api_path("POST", "/api/mcp/servers?profile=default").is_ok());
        assert!(allowed_api_path("DELETE", "/api/mcp/servers/docs?profile=default").is_ok());
        assert!(allowed_api_path("GET", "/api/mcp/oauth/flows/abc?profile=default").is_ok());
        assert!(allowed_api_path("GET", "/api/mcp/oauth/callback/docs").is_err());
        assert!(allowed_api_path("GET", "/api/env/reveal").is_err());
        assert!(allowed_api_path("POST", "/api/env/reveal").is_err());
        assert!(allowed_api_path("PUT", "/api/env/extra").is_err());
        assert!(allowed_api_path("GET", "/api/files/download?path=../secret").is_err());
        assert!(allowed_api_path("GET", "https://evil.example/api/skills").is_err());
        assert!(allowed_api_path("TRACE", "/api/skills").is_err());
        assert!(allowed_api_path("GET", "/api/status").is_ok());
        assert!(allowed_api_path("POST", "/api/status").is_err());
        assert!(allowed_api_path("GET", "/api/status/secret").is_err());
    }

    #[test]
    fn memory_routes_list_read_edit_and_delete_only() {
        assert!(allowed_api_path("GET", "/api/memory?profile=ada").is_ok());
        assert!(allowed_api_path("POST", "/api/memory/reset?profile=ada").is_ok());
        assert!(allowed_api_path("GET", "/api/learning/graph?profile=ada").is_ok());
        assert!(allowed_api_path(
            "GET",
            "/api/learning/node?profile=ada&id=memory%3Amemory%3A0%3Aab"
        )
        .is_ok());
        assert!(allowed_api_path("DELETE", "/api/learning/node?profile=ada").is_ok());
        assert!(allowed_api_path("PUT", "/api/learning/node?profile=ada").is_ok());
        // No provider switch and no provider setup from the app.
        assert!(allowed_api_path("POST", "/api/learning/node").is_err());
        assert!(allowed_api_path("PUT", "/api/memory/provider").is_err());
        assert!(allowed_api_path("PUT", "/api/memory/providers/honcho/config").is_err());
        assert!(allowed_api_path("GET", "/api/memory/reset").is_err());
        assert!(allowed_api_path("DELETE", "/api/learning/graph").is_err());
    }

    #[test]
    fn voice_uses_only_transcribe_and_speak() {
        assert!(allowed_api_path("POST", "/api/audio/transcribe?profile=default").is_ok());
        assert!(allowed_api_path("POST", "/api/audio/speak?profile=default").is_ok());
        assert!(allowed_api_path("GET", "/api/audio/transcribe").is_err());
        assert!(allowed_api_path("GET", "/api/audio/speak").is_err());
        assert!(allowed_api_path("GET", "/api/audio/voice-config").is_err());
        assert!(allowed_api_path("POST", "/api/audio/tts-lease").is_err());
        assert!(allowed_api_path("POST", "/api/audio/voice-live/session").is_err());
        assert!(allowed_api_path("POST", "/api/audio/transcribe/extra").is_err());
    }

    #[test]
    fn encoded_dot_segments_are_refused() {
        // The URL parser turns %2e%2e into .. and would walk out of the route.
        for path in [
            "/api/skills/%2e%2e/env/reveal",
            "/api/skills/%2E%2E/env/reveal",
            "/api/skills/.%2e/env/reveal",
            "/api/mcp/servers/%2e/x",
            "/api/profiles/a%2F..%2Fenv",
            "/api/profiles/a%5Cb",
            "/api/profiles/a%00b",
            "/api/profiles/%252e%252e",
            "/api/profiles/bad%zz",
            "/api/profiles/%ff",
            "/api/skills//toggle",
            "/api/skills/toggle/",
            "/api/status#x",
        ] {
            assert!(allowed_api_path("GET", path).is_err(), "{path}");
        }
        // Encoded names that stay one segment still pass.
        assert!(allowed_api_path("GET", "/api/profiles/caf%C3%A9/soul").is_ok());
        assert!(allowed_api_path("DELETE", "/api/mcp/servers/my%20docs?profile=a").is_ok());
    }

    #[test]
    fn profile_and_session_routes_are_narrow() {
        // What the webview sends.
        assert!(allowed_api_path("GET", "/api/profiles/ada/soul").is_ok());
        assert!(allowed_api_path("PUT", "/api/profiles/ada/soul").is_ok());
        assert!(allowed_api_path("GET", "/api/profiles/ada/model").is_ok());
        assert!(allowed_api_path("PUT", "/api/profiles/ada/model").is_ok());
        assert!(allowed_api_path("DELETE", "/api/profiles/ada").is_ok());
        assert!(allowed_api_path("GET", "/api/sessions?profile=ada&limit=100").is_ok());
        assert!(allowed_api_path("GET", "/api/sessions/search?profile=ada&q=x").is_ok());
        assert!(allowed_api_path("PATCH", "/api/sessions/s1?profile=ada").is_ok());
        assert!(allowed_api_path("GET", "/api/sessions/s1/export?profile=ada").is_ok());
        // DELETE only removes one whole bot, never a sub-resource or a session.
        assert!(allowed_api_path("DELETE", "/api/profiles").is_err());
        assert!(allowed_api_path("DELETE", "/api/profiles/ada/soul").is_err());
        assert!(allowed_api_path("DELETE", "/api/profiles/ada/anything/else").is_err());
        assert!(allowed_api_path("DELETE", "/api/sessions").is_err());
        assert!(allowed_api_path("DELETE", "/api/sessions/s1").is_err());
        assert!(allowed_api_path("DELETE", "/api/sessions/s1/export").is_err());
        // No unknown sub-routes, and no prefix look-alikes.
        assert!(allowed_api_path("GET", "/api/profiles/ada/env").is_err());
        assert!(allowed_api_path("POST", "/api/profiles/ada/soul").is_err());
        assert!(allowed_api_path("GET", "/api/sessions/s1/messages/x").is_err());
        assert!(allowed_api_path("GET", "/api/profilesx").is_err());
        assert!(allowed_api_path("GET", "/api/skillsx").is_err());
    }

    struct KillOnDrop(std::process::Child);

    impl Drop for KillOnDrop {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// A host that takes the connection and never answers.
    #[tokio::test]
    async fn a_silent_host_ends_each_dial_step() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let _host = tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((stream, _)) = listener.accept().await {
                held.push(stream);
            }
        });
        let client = reqwest::Client::new();
        let login = Login {
            server_url: format!("http://{address}"),
            username: "demo".into(),
            password: "demo".into(),
            ..Login::default()
        };
        let steps = async {
            let error = login_password(&client, &login).await.unwrap_err();
            assert_eq!(error, "network|The gateway did not answer in time");
            let error = mint_ticket(&client, &login).await.unwrap_err();
            assert_eq!(error, "network|The gateway did not answer in time");
        };
        tokio::time::timeout(Duration::from_secs(10), steps)
            .await
            .expect("each step ends on its own");
    }

    #[tokio::test]
    async fn a_gateway_that_goes_silent_ends_every_call() {
        // Accepts and reads, then says nothing.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((socket, _)) = listener.accept().await {
                held.push(socket);
            }
        });
        let client = reqwest::Client::new();
        let login = Login {
            server_url: format!("http://{address}"),
            ..Login::default()
        };
        let get = reqwest::Method::GET;
        let (api, cron, rename, file, image, download) = tokio::join!(
            send_api(&client, &login, get, "/api/status", None),
            get_cron(&client, &login, "default"),
            patch_profile(&client, &login, "old", "new"),
            post_file(&client, &login, "default", "a.txt", b"hi"),
            post_image(&client, &login, "default", "a.png", "data:,"),
            download_file(&client, &login, "/a.txt", "default"),
        );
        for (name, answer) in [
            ("api", api),
            ("cron", cron),
            ("rename", rename),
            ("file", file),
            ("image", image),
            ("download", download),
        ] {
            let error = answer.unwrap_err();
            assert_eq!(
                error, "network|The gateway did not answer in time",
                "{name}"
            );
        }
    }

    #[tokio::test]
    async fn an_answer_that_stops_midway_ends_too() {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n".to_string();
        let login = Login {
            server_url: serve_once(head, b"{".to_vec(), 1).await,
            ..Login::default()
        };
        let client = reqwest::Client::new();
        let get = reqwest::Method::GET;
        let response = send_api(&client, &login, get, "/api/status", None)
            .await
            .unwrap();
        let error = json_body(response).await.unwrap_err();
        assert_eq!(error, "network|The gateway did not answer in time");
    }

    #[test]
    fn slow_work_gets_more_time_than_a_read() {
        let (get, post) = (reqwest::Method::GET, reqwest::Method::POST);
        assert_eq!(api_timeout(&get, "/api/profiles"), READ_TIMEOUT);
        assert_eq!(
            api_timeout(&post, "/api/mcp/servers/files/test"),
            WRITE_TIMEOUT
        );
        assert_eq!(api_timeout(&post, "/api/audio/transcribe"), LONG_TIMEOUT);
        assert_eq!(
            api_timeout(&post, "/api/cron/jobs/daily/trigger?profile=default"),
            JOB_TIMEOUT
        );
    }

    /// Answers one request with `head`, then `body` as many times as asked.
    async fn serve_once(head: String, body: Vec<u8>, times: usize) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 4096];
            let _ = socket.read(&mut request).await;
            let _ = socket.write_all(head.as_bytes()).await;
            for _ in 0..times {
                if socket.write_all(&body).await.is_err() {
                    return;
                }
            }
            // Keep the socket open, so only the limit can end the read.
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        format!("http://{address}")
    }

    #[tokio::test]
    async fn a_large_download_is_refused_before_it_is_read() {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n\r\n".to_string();
        let url = serve_once(head, Vec::new(), 0).await;
        let response = reqwest::get(url).await.unwrap();
        let error = read_capped(response, 1000).await.unwrap_err();
        assert!(error.starts_with("too_large|"), "{error}");
    }

    #[tokio::test]
    async fn a_download_of_unknown_size_stops_at_the_limit() {
        let head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n".to_string();
        let mut piece = b"190\r\n".to_vec();
        piece.extend([b'x'; 400]);
        piece.extend(b"\r\n");
        let url = serve_once(head, piece, 10).await;
        let response = reqwest::get(url).await.unwrap();
        let error = read_capped(response, 1000).await.unwrap_err();
        assert!(error.starts_with("too_large|"), "{error}");
    }

    #[tokio::test]
    async fn a_download_that_stops_midway_ends_with_an_error() {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n".to_string();
        let url = serve_once(head, vec![b'x'; 100], 1).await;
        let response = reqwest::get(url).await.unwrap();
        let error = read_capped(response, 1000).await.unwrap_err();
        assert_eq!(error, "network|The gateway did not answer in time");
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
            ..Login::default()
        };
        login_password(&client, &login).await.unwrap();
        let ticket = mint_ticket(&client, &login).await.unwrap();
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

    #[tokio::test]
    async fn native_oauth_mints_a_bearer_ticket_and_rotates_refresh() {
        let port = 18788;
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
        let probe = reqwest::Client::new();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if probe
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

        let session = native_oauth::sign_in(&base, |url| async move {
            let browser = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::limited(4))
                .build()
                .unwrap();
            let response = browser
                .get(url)
                .send()
                .await
                .map_err(|error| format!("browser|{error}"))?;
            if !response.status().is_success() {
                return Err(format!("browser|HTTP {}", response.status()));
            }
            Ok(())
        })
        .await
        .unwrap();
        assert!(!session.access_token.is_empty());
        assert!(!session.refresh_token.is_empty());
        let first_access = session.access_token.clone();
        let login = session.into_login(base.clone());
        let client = reqwest::Client::builder()
            .cookie_store(false)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let ticket = mint_ticket(&client, &login).await.unwrap();
        let request = websocket_request(&websocket_url(&base).unwrap(), &ticket).unwrap();
        assert!(request.headers().get("origin").is_none());
        assert!(request.headers().get("authorization").is_none());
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
        assert!(frame.to_text().unwrap().contains("gateway.ready"));

        let rotated = native_oauth::refresh(&login).await.unwrap();
        assert_ne!(rotated.access_token, first_access);
        assert_ne!(rotated.refresh_token, login.refresh_token);
        let stale = client
            .post(format!("{base}/api/auth/ws-ticket"))
            .headers(auth_headers(Some(&first_access)))
            .send()
            .await
            .unwrap();
        assert_eq!(stale.status(), reqwest::StatusCode::UNAUTHORIZED);
        let fresh = mint_ticket(&client, &rotated).await.unwrap();
        assert!(!fresh.is_empty());
    }
}

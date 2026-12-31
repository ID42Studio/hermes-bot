mod connections;
mod debug_log;
mod gateway;
mod headers;
mod keep_alive;
mod latest_release;
mod native_oauth;
mod preview_server;
mod secrets;
mod voice;

#[cfg(target_os = "android")]
mod android_keystore;

#[cfg(desktop)]
mod smoke;
#[cfg(desktop)]
mod tray;
#[cfg(desktop)]
mod updater;

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use debug_log::DebugLog;
use gateway::Gateway;
use secrets::{normalize_server, Login};

struct AppState {
    dir: PathBuf,
    gateway: Gateway,
    debug: Arc<DebugLog>,
}

#[derive(Serialize)]
struct CredentialStatus {
    server_url: String,
    username: String,
    has_password: bool,
    /// `"password"` or `"oauth"`.
    auth: String,
    has_session: bool,
    /// Active saved connection; empty when none. The webview scopes its
    /// per-gateway preferences by this id.
    connection_id: String,
    /// Gateway on the host the socket opens: an id from the host's list, or
    /// empty for the host's own gateway.
    route: String,
    /// Name and color of the active saved connection; empty when none.
    name: String,
    color: String,
}

#[derive(Serialize)]
struct DebugStatus {
    enabled: bool,
    path: String,
}

#[tauri::command]
fn credentials_status(state: State<'_, AppState>) -> Result<CredentialStatus, String> {
    match connections::active_login(&state.dir)? {
        Some((connection, Some(login))) => Ok(status_of(&login, connection)),
        // Signed out of a saved connection: keep its address and user so the
        // form starts there, without a secret.
        Some((connection, None)) => Ok(CredentialStatus {
            server_url: connection.server_url,
            username: connection.username,
            has_password: false,
            auth: connection.auth,
            has_session: false,
            connection_id: connection.id,
            route: connection.route,
            name: connection.name,
            color: connection.color,
        }),
        // No saved login. Leave the address blank so the sign-in field asks
        // for one. The example URL is placeholder text in the webview, not a
        // host this process will open. A saved login is returned unchanged.
        None => Ok(CredentialStatus {
            server_url: String::new(),
            username: String::new(),
            has_password: false,
            auth: "password".into(),
            has_session: false,
            connection_id: String::new(),
            route: String::new(),
            name: String::new(),
            color: String::new(),
        }),
    }
}

fn status_of(login: &Login, connection: connections::Connection) -> CredentialStatus {
    CredentialStatus {
        server_url: login.server_url.clone(),
        username: login.username.clone(),
        has_password: !login.is_oauth() && !login.password.is_empty(),
        auth: if login.is_oauth() {
            "oauth".into()
        } else {
            "password".into()
        },
        has_session: login.has_session(),
        connection_id: connection.id,
        route: connection.route,
        name: connection.name,
        color: connection.color,
    }
}

/// Save a password sign-in into the matching saved connection (or a new one)
/// and make it active. Returns the connection id.
#[tauri::command]
fn credentials_save(
    state: State<'_, AppState>,
    server_url: String,
    username: String,
    password: String,
) -> Result<String, String> {
    let login = Login {
        server_url: normalize_server(&server_url)?,
        username: username.trim().to_string(),
        password,
        ..Login::default()
    };
    if login.username.is_empty() || login.password.is_empty() {
        return Err("invalid_credentials|Username and password are required".into());
    }
    connections::remember(&state.dir, &login)
}

/// Sign out of the active connection. The connection stays saved.
#[tauri::command]
async fn credentials_clear(state: State<'_, AppState>) -> Result<(), String> {
    state.gateway.forget_login().await;
    connections::forget_active(&state.dir)
}

#[derive(Serialize)]
struct ConnectionList {
    active: String,
    connections: Vec<connections::Connection>,
    palette: Vec<&'static str>,
    /// Connections whose sign-in is in the private fallback file because the
    /// system keychain would not keep it. Settings warns about each.
    file_fallback: Vec<String>,
}

/// Saved connections, without secrets.
#[tauri::command]
fn connections_list(state: State<'_, AppState>) -> Result<ConnectionList, String> {
    let book = connections::open(&state.dir)?;
    let file_fallback = book
        .connections
        .iter()
        .filter(|item| secrets::in_fallback_file(&state.dir, &item.id))
        .map(|item| item.id.clone())
        .collect();
    Ok(ConnectionList {
        active: book.active.unwrap_or_default(),
        connections: book.connections,
        palette: connections::PALETTE.to_vec(),
        file_fallback,
    })
}

/// Make a saved connection the active one. The socket is not touched here:
/// the webview disconnects first and calls `gateway_connect` after.
#[tauri::command]
fn connections_activate(state: State<'_, AppState>, id: String) -> Result<(), String> {
    connections::activate(&state.dir, &id)
}

/// The gateways saved on the signed-in Hermes host, as Desktop and the
/// Webapp list them. Secrets never come back from the host.
#[tauri::command]
async fn host_gateways(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    state.gateway.host_gateways().await
}

/// Choose which of the host's gateways to open next (empty = the host's own).
/// The webview disconnects first and calls `gateway_connect` after.
#[tauri::command]
fn gateway_select(state: State<'_, AppState>, route: String) -> Result<(), String> {
    connections::set_route(&state.dir, &route)
}

#[tauri::command]
fn connections_update(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: String,
) -> Result<(), String> {
    connections::update(&state.dir, &id, &name, &color)
}

/// Forget a saved connection's secret and keep it in the list. The webview
/// closes the socket first when it is the active one.
#[tauri::command]
fn connections_disconnect(state: State<'_, AppState>, id: String) -> Result<(), String> {
    connections::disconnect(&state.dir, &id)
}

#[tauri::command]
fn connections_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    connections::remove(&state.dir, &id)
}

#[derive(Serialize)]
struct CloudSignIn {
    server_url: String,
    connection_id: String,
}

/// Open the system browser and finish native PKCE against the pasted dashboard.
/// Tokens land in the same secret store as a password. The socket is not opened here.
#[tauri::command]
async fn cloud_sign_in(
    app: AppHandle,
    state: State<'_, AppState>,
    server_url: String,
) -> Result<CloudSignIn, String> {
    let server_url = normalize_server(&server_url)?;
    let dir = state.dir.clone();
    let tokens = native_oauth::sign_in(&server_url, |url| {
        let app = app.clone();
        async move {
            use tauri_plugin_opener::OpenerExt;
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|error| format!("browser|{error}"))
        }
    })
    .await?;
    let login = tokens.into_login(server_url);
    let saved = login.server_url.clone();
    let connection_id = connections::remember(&dir, &login)?;
    Ok(CloudSignIn {
        server_url: saved,
        connection_id,
    })
}

#[tauri::command]
fn debug_status(state: State<'_, AppState>) -> DebugStatus {
    DebugStatus {
        enabled: state.debug.enabled(),
        path: state.debug.path(),
    }
}

#[tauri::command]
fn debug_set(state: State<'_, AppState>, enabled: bool) -> Result<DebugStatus, String> {
    state.debug.set_enabled(enabled)?;
    Ok(DebugStatus {
        enabled: state.debug.enabled(),
        path: state.debug.path(),
    })
}

#[tauri::command]
async fn gateway_connect(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let (connection, login) = connections::active_login(&state.dir)?
        .ok_or_else(|| "invalid_credentials|Sign in first".to_string())?;
    let login = login.ok_or_else(|| "invalid_credentials|Sign in first".to_string())?;
    state
        .gateway
        .connect(app, connection.id, login, connection.route)
        .await?;
    // After the socket is up, not before: a service for a link that never opened
    // would be a notification that lies. A failure is logged and does not drop
    // the connection. It must also not escape as a pending JNI exception: that
    // kills the process on the way out of this thread.
    if let Err(error) = keep_alive::start() {
        eprintln!("hermes-bot keep-alive: {error}");
    }
    Ok(())
}

#[tauri::command]
async fn gateway_disconnect(state: State<'_, AppState>) -> Result<(), String> {
    state.gateway.disconnect().await;
    if let Err(error) = keep_alive::stop() {
        eprintln!("hermes-bot keep-alive: {error}");
    }
    Ok(())
}

#[tauri::command]
async fn gateway_send(state: State<'_, AppState>, frame: String) -> Result<(), String> {
    state.gateway.send(frame).await
}

#[tauri::command]
async fn profile_rename(
    state: State<'_, AppState>,
    name: String,
    new_name: String,
) -> Result<serde_json::Value, String> {
    state.gateway.rename_profile(&name, &new_name).await
}

#[tauri::command]
async fn gateway_fetch_file(
    state: State<'_, AppState>,
    path: String,
    profile: String,
) -> Result<serde_json::Value, String> {
    state.gateway.fetch_file(&path, &profile).await
}

#[tauri::command]
async fn gateway_list_cron(
    state: State<'_, AppState>,
    profile: String,
) -> Result<serde_json::Value, String> {
    state.gateway.list_cron(&profile).await
}

#[tauri::command]
async fn gateway_http(
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    state.gateway.http_json(&method, &path, body).await
}

#[tauri::command]
async fn gateway_side_call(
    state: State<'_, AppState>,
    route: String,
    method: String,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    state.gateway.side_call(&route, &method, params).await
}

#[tauri::command]
async fn gateway_upload_file(
    state: State<'_, AppState>,
    profile: String,
    name: String,
    data_base64: String,
) -> Result<serde_json::Value, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|error| error.to_string())?;
    state.gateway.upload_file(&profile, &name, &bytes).await
}

#[tauri::command]
async fn gateway_upload_image(
    state: State<'_, AppState>,
    profile: String,
    filename: String,
    data_url: String,
) -> Result<serde_json::Value, String> {
    state
        .gateway
        .upload_image(&profile, &filename, &data_url)
        .await
}

#[derive(Serialize)]
struct PickedFile {
    name: String,
    mime: String,
    size: usize,
    data_base64: String,
}

fn picked_mime(name: &str) -> String {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        _ => "application/octet-stream",
    }
    .to_string()
}

#[tauri::command]
async fn pick_files(images_only: bool) -> Result<Vec<PickedFile>, String> {
    #[cfg(target_os = "android")]
    {
        let _ = images_only;
        return Err("picker|document".into());
    }
    #[cfg(not(target_os = "android"))]
    {
        use base64::Engine;
        let mut dialog = rfd::AsyncFileDialog::new();
        if images_only {
            dialog = dialog.add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp"]);
        }
        let picked = dialog.pick_files().await.unwrap_or_default();
        let mut files = Vec::new();
        for file in picked.into_iter().take(8) {
            let bytes = file.read().await;
            let name = file.file_name();
            let size = bytes.len();
            let data_base64 = if size <= 25 * 1024 * 1024 {
                base64::engine::general_purpose::STANDARD.encode(bytes)
            } else {
                String::new()
            };
            files.push(PickedFile {
                mime: picked_mime(&name),
                name,
                size,
                data_base64,
            });
        }
        Ok(files)
    }
}

#[tauri::command]
async fn pick_folder() -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        return Err("picker|folder".into());
    }
    #[cfg(not(target_os = "android"))]
    {
        let picked = rfd::AsyncFileDialog::new().pick_folder().await;
        Ok(picked
            .map(|file| file.path().display().to_string())
            .unwrap_or_default())
    }
}

/// Save a downloaded file and return where it is. Desktop asks where; Android
/// uses the phone's Downloads folder. Nothing opens it: the file came from a bot,
/// and some systems would run it.
#[tauri::command]
async fn save_download(
    app: AppHandle,
    name: String,
    data_base64: String,
) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|error| format!("save|{error}"))?;
    let safe = std::path::Path::new(&name)
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty() && !value.contains(".."))
        .unwrap_or("hermes-file");
    #[cfg(not(target_os = "android"))]
    {
        let mut dialog = rfd::AsyncFileDialog::new().set_file_name(safe);
        if let Ok(downloads) = app.path().download_dir() {
            dialog = dialog.set_directory(downloads);
        }
        let picked = dialog
            .save_file()
            .await
            .ok_or_else(|| "cancelled|No place was chosen".to_string())?;
        std::fs::write(picked.path(), &bytes).map_err(|error| format!("save|{error}"))?;
        Ok(picked.path().display().to_string())
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        let downloads = std::path::Path::new("/storage/emulated/0/Download");
        let target =
            save_as_new(downloads, safe, &bytes).map_err(|error| format!("save|{error}"))?;
        Ok(target.display().to_string())
    }
}

/// Write `bytes` to a new file in `folder`: `report.pdf`, or `report (1).pdf` when
/// that name is taken. On Android a taken name may belong to another app, or to
/// this one before it was reinstalled, and then it can be neither read nor replaced.
#[cfg(any(target_os = "android", test))]
fn save_as_new(folder: &std::path::Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::io::{ErrorKind, Write};
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, format!(".{ext}")),
        _ => (name, String::new()),
    };
    for copy in 0..1000 {
        let target = folder.join(if copy == 0 {
            name.to_string()
        } else {
            format!("{stem} ({copy}){ext}")
        });
        let mut file = match std::fs::File::create_new(&target) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        };
        if let Err(error) = file.write_all(bytes) {
            drop(file);
            let _ = std::fs::remove_file(&target);
            return Err(error);
        }
        return Ok(target);
    }
    Err(ErrorKind::AlreadyExists.into())
}

/// Store a preview page and return the id it is served under on `hermes-preview:`.
#[tauri::command]
fn preview_put(
    html: String,
    store: State<'_, preview_server::PreviewStore>,
) -> Result<String, String> {
    store.put(html)
}

/// Background the Android task. Desktop has no task to move, so this is a no-op.
/// The page calls it only after the back button finds no open surface.
#[tauri::command]
fn move_task_to_back() -> Result<(), String> {
    #[cfg(target_os = "android")]
    android_move_task_to_back()?;
    Ok(())
}

#[cfg(target_os = "android")]
fn android_move_task_to_back() -> Result<(), String> {
    use jni::objects::JValue;

    with_android_activity(|env, activity| {
        env.call_method(activity, "moveTaskToBack", "(Z)Z", &[JValue::Bool(1)])
            .map_err(|error| error.to_string())?;
        Ok(())
    })
}

/// Attach to the JVM, run `body` with the current activity, then detach.
///
/// jni 0.21 turns a thrown Java exception into `Error::JavaException` and leaves
/// it pending. Detaching a natively attached thread in that state delivers the
/// exception as `FATAL EXCEPTION` and the process dies. Clear it first so the
/// caller can log the error and keep running.
#[cfg(target_os = "android")]
pub(crate) fn with_android_activity<T>(
    body: impl FnOnce(&mut jni::JNIEnv, &jni::objects::JObject) -> Result<T, String>,
) -> Result<T, String> {
    use jni::objects::JObject;

    let context = ndk_context::android_context();
    let vm =
        unsafe { jni::JavaVM::from_raw(context.vm().cast()) }.map_err(|error| error.to_string())?;
    let mut guard = vm
        .attach_current_thread()
        .map_err(|error| error.to_string())?;
    // ndk_context holds the activity for the process. JObject does not release it.
    let activity = unsafe { JObject::from_raw(context.context().cast()) };
    let result = body(&mut guard, &activity);
    clear_pending_exception(&guard);
    result
}

#[cfg(target_os = "android")]
fn clear_pending_exception(env: &jni::JNIEnv) {
    if env.exception_check().unwrap_or(true) {
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
}

macro_rules! hermes_handler {
    ($builder:expr $(, $extra:path)*) => {
        $builder.invoke_handler(tauri::generate_handler![
            credentials_status,
            credentials_save,
            credentials_clear,
            connections_list,
            connections_activate,
            connections_update,
            connections_remove,
            connections_disconnect,
            host_gateways,
            gateway_select,
            cloud_sign_in,
            debug_status,
            debug_set,
            gateway_connect,
            gateway_disconnect,
            gateway_send,
            profile_rename,
            gateway_fetch_file,
            gateway_list_cron,
            gateway_http,
            gateway_side_call,
            gateway_upload_file,
            gateway_upload_image,
            pick_files,
            pick_folder,
            save_download,
            preview_put,
            move_task_to_back,
            latest_release::latest_release_version
            $(, $extra)*
        ])
    };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    install_crypto();
    // This plugin has to be first. A second process is detected while plugins
    // initialize, in registration order, and exits before the tray is created.
    // On Linux that detection is a name on the session bus.
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // Hermes Bot does not register a URL scheme, so these arguments are not a deep link.
        tray::on_second_instance(app, &args);
    }));
    // Only a release build carries the updater key (docs/RELEASING.md).
    #[cfg(desktop)]
    let builder = updater::install(builder, context.config());
    let builder = voice::grant_microphone(builder);
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(preview_server::PreviewStore::default())
        .register_uri_scheme_protocol(preview_server::SCHEME, |ctx, request| {
            ctx.app_handle()
                .state::<preview_server::PreviewStore>()
                .respond(&request)
        })
        .setup(|app| {
            let dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("hermes-bot"));
            std::fs::create_dir_all(&dir).map_err(|error| format!("locked|{error}"))?;
            let debug = Arc::new(DebugLog::open(&dir));
            app.manage(AppState {
                dir: dir.clone(),
                gateway: Gateway::new(Arc::clone(&debug), dir),
                debug,
            });
            #[cfg(target_os = "linux")]
            voice::enable_capture(app);
            #[cfg(desktop)]
            smoke::arm(app.handle());
            #[cfg(desktop)]
            if let Err(error) = tray::install(app.handle()) {
                eprintln!("hermes-bot tray: {error}");
            }
            Ok(())
        });
    #[cfg(desktop)]
    let builder = builder.on_window_event(tray::on_window_event);
    #[cfg(desktop)]
    let builder = hermes_handler!(
        builder,
        tray::tray_set_menu,
        tray::tray_set_activity,
        smoke::smoke_plan,
        smoke::smoke_finish,
        updater::updater_status,
        updater::updater_restart
    );
    #[cfg(not(desktop))]
    let builder = hermes_handler!(builder);
    builder
        .build(context)
        .expect("hermes-bot failed to start")
        .run(|app, event| {
            #[cfg(desktop)]
            on_desktop_run_event(app, &event);
            #[cfg(not(desktop))]
            let _ = (app, event);
        });
}

#[cfg(desktop)]
fn on_desktop_run_event(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    match event {
        // Quit, and any other exit, drops the icon before the process is gone.
        tauri::RunEvent::Exit => tray::remove(app),
        // Dock click on macOS, after the window was hidden into the tray.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => tray::reveal(app),
        _ => {}
    }
}

#[allow(deprecated)]
fn install_crypto() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_download_never_replaces_a_file_and_fails_without_its_folder() {
        let folder =
            std::env::temp_dir().join(format!("hermes-bot-downloads-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let save = |name: &str, text: &str| {
            let path = super::save_as_new(&folder, name, text.as_bytes()).unwrap();
            path.file_name().unwrap().to_str().unwrap().to_string()
        };
        assert_eq!(save("report.pdf", "one"), "report.pdf");
        assert_eq!(save("report.pdf", "two"), "report (1).pdf");
        assert_eq!(save("notes", "one"), "notes");
        assert_eq!(save("notes", "two"), "notes (1)");
        assert_eq!(
            std::fs::read_to_string(folder.join("report.pdf")).unwrap(),
            "one"
        );
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(super::save_as_new(&folder, "report.pdf", b"x").is_err());
    }

    #[test]
    fn move_task_to_back_is_a_noop_off_android() {
        assert!(super::move_task_to_back().is_ok());
    }

    /// Desktop has no service to run, and the connection must not fail because of
    /// it: a gateway that opens on a laptop has to behave exactly as before.
    #[test]
    fn keep_alive_is_a_noop_off_android() {
        assert!(crate::keep_alive::start().is_ok());
        assert!(crate::keep_alive::stop().is_ok());
    }
}

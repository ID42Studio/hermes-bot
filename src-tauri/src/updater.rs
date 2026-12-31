//! Self-update for the desktop app (Linux, Windows and macOS).
//!
//! The updater plugin is registered only when the build carries a public key
//! in `plugins > updater > pubkey`. `tauri.conf.json` keeps that key empty, so
//! `tauri dev`, a local build and a push to `main` have no updater. A release
//! build adds the key with `--config` (see `scripts/updater-signing.mjs` and
//! docs/RELEASING.md, "Automatic updates"). Android installs come from the APK
//! and are not updated here; `latest_release.rs` tells that app about a new one.

/// Whether this build can update itself. The frontend asks once before it
/// shows any update control.
pub struct UpdaterEnabled(pub bool);

/// The public key the build was made with, or `None` when it has none.
pub fn configured_pubkey(config: &tauri::Config) -> Option<String> {
    let key = config
        .plugins
        .0
        .get("updater")?
        .get("pubkey")?
        .as_str()?
        .trim();
    if key.is_empty() {
        return None;
    }
    if !is_minisign_public_key(key) {
        // The plugin would refuse every download with this key ("Invalid
        // symbol"), so the app would offer updates it can never install.
        // v0.16.0 and v0.16.1 were built with a "%" after the key.
        eprintln!("hermes-bot: the updater public key is not valid base64; updates are off");
        return None;
    }
    Some(key.to_owned())
}

/// Strict base64 of minisign `.pub` text, the form the updater plugin decodes.
fn is_minisign_public_key(key: &str) -> bool {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(key)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .is_some_and(|text| text.starts_with("untrusted comment:"))
}

#[tauri::command]
pub fn updater_status(state: tauri::State<'_, UpdaterEnabled>) -> bool {
    state.0
}

/// Restarts into the version that was just installed. `request_restart` lets
/// the run loop finish first, so the single-instance lock and the tray icon
/// are released before the new process starts.
#[tauri::command]
pub fn updater_restart(app: tauri::AppHandle) {
    app.request_restart();
}

/// Registers the plugin when the build has a key, and records the answer for
/// `updater_status`.
pub fn install<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    config: &tauri::Config,
) -> tauri::Builder<R> {
    let enabled = configured_pubkey(config).is_some();
    let builder = builder.manage(UpdaterEnabled(enabled));
    if enabled {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    }
}

#[cfg(test)]
mod tests {
    use super::configured_pubkey;

    fn config(plugins: serde_json::Value) -> tauri::Config {
        let mut config: tauri::Config = serde_json::from_value(serde_json::json!({
            "identifier": "dev.hermes.test",
        }))
        .expect("minimal config");
        config.plugins = serde_json::from_value(plugins).expect("plugin config is a JSON object");
        config
    }

    #[test]
    fn no_updater_section_means_no_updater() {
        assert_eq!(configured_pubkey(&config(serde_json::json!({}))), None);
    }

    #[test]
    fn an_empty_key_means_no_updater() {
        let plugins = serde_json::json!({ "updater": { "pubkey": "  ", "endpoints": [] } });
        assert_eq!(configured_pubkey(&config(plugins)), None);
    }

    /// The real release key's shape: base64 of a minisign `.pub` file.
    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDhBOEJENkVDQzFDNDZFNUYKUldSZmJzVEI3TmFMaXRBb2RTTVc0bnBLSDZWeU4xRE5NYU5JZGc5eGhyZTJoL1hCLzBkdllpOGoK";

    #[test]
    fn a_release_key_turns_the_updater_on() {
        let plugins = serde_json::json!({ "updater": { "pubkey": format!(" {KEY}\n") } });
        assert_eq!(configured_pubkey(&config(plugins)).as_deref(), Some(KEY));
    }

    #[test]
    fn a_key_the_plugin_cannot_decode_turns_the_updater_off() {
        // What v0.16.0 and v0.16.1 shipped: the key with zsh's "%" after it.
        for bad in [
            format!("{KEY}%"),
            "dW50cnVzdGVk".to_owned(),
            "not a key".to_owned(),
        ] {
            let plugins = serde_json::json!({ "updater": { "pubkey": bad } });
            assert_eq!(configured_pubkey(&config(plugins)), None, "{bad}");
        }
    }
}

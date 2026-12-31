//! The newest published version, for the Android app.
//!
//! Android has no updater plugin: the person installs each APK. The app reads
//! the version from the `latest.json` that the desktop updater also uses, and
//! offers the download. The request goes from here because the page's security
//! policy does not let it reach GitHub.

use std::time::Duration;

const LATEST_JSON: &str =
    "https://github.com/ID42Studio/hermes-bot/releases/latest/download/latest.json";
const TIMEOUT: Duration = Duration::from_secs(20);
/// The file holds a few signatures, about 5 KB.
const SIZE_LIMIT: usize = 256 * 1024;

#[tauri::command]
pub async fn latest_release_version() -> Result<String, String> {
    let network = |error: reqwest::Error| format!("network|{error}");
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(TIMEOUT)
        .build()
        .map_err(network)?;
    let mut response = client
        .get(LATEST_JSON)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)?;
    let mut body = Vec::new();
    while let Some(piece) = response.chunk().await.map_err(network)? {
        if body.len() + piece.len() > SIZE_LIMIT {
            return Err("invalid|latest.json is too large".into());
        }
        body.extend_from_slice(&piece);
    }
    version_in(&body)
}

fn version_in(body: &[u8]) -> Result<String, String> {
    let value: serde_json::Value =
        serde_json::from_slice(body).map_err(|error| format!("invalid|{error}"))?;
    let version = value
        .get("version")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    // It becomes part of the download address, so only X.Y.Z passes.
    let parts: Vec<&str> = version.split('.').collect();
    let plain = parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()));
    if !plain {
        return Err("invalid|latest.json has no version".into());
    }
    Ok(version.to_owned())
}

#[cfg(test)]
mod tests {
    use super::version_in;

    #[test]
    fn reads_only_a_plain_version() {
        assert_eq!(
            version_in(br#"{"version":"0.18.8","platforms":{}}"#).as_deref(),
            Ok("0.18.8")
        );
        for bad in [
            r#"{}"#,
            r#"{"version":7}"#,
            r#"{"version":"0.18"}"#,
            r#"{"version":"1.2.3/../x"}"#,
            r#"{"version":"1..3"}"#,
            "<html>",
        ] {
            assert!(version_in(bad.as_bytes()).is_err(), "{bad}");
        }
    }
}

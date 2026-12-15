use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Stored sign-in. The password is never included in Debug output.
#[derive(Clone, Serialize, Deserialize)]
pub struct Login {
    pub server_url: String,
    pub username: String,
    pub password: String,
}

impl std::fmt::Debug for Login {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Login")
            .field("server_url", &self.server_url)
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .finish()
    }
}

fn backend() -> String {
    if let Ok(value) = std::env::var("HERMES_BOT_SECRET_BACKEND") {
        return value;
    }
    // v0.1.0 called the same switch by the old name.
    if let Ok(value) = std::env::var("HERMES_CHAT_SECRET_BACKEND") {
        return value;
    }
    if cfg!(target_os = "android") {
        "keystore".into()
    } else {
        "keyring".into()
    }
}

fn file_path(dir: &Path) -> PathBuf {
    dir.join("credentials.json")
}

fn save_file(dir: &Path, login: &Login) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| format!("locked|{error}"))?;
    let path = file_path(dir);
    let payload = serde_json::to_vec(login).map_err(|error| format!("locked|{error}"))?;
    write_private(&path, &payload)?;
    Ok(())
}

fn write_private(path: &Path, payload: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|error| format!("locked|{error}"))?;
    file.write_all(payload)
        .map_err(|error| format!("locked|{error}"))?;
    Ok(())
}

fn load_file(dir: &Path) -> Result<Option<Login>, String> {
    let path = file_path(dir);
    if !path.exists() {
        return Ok(None);
    }
    let payload = fs::read(&path).map_err(|error| format!("locked|{error}"))?;
    let login = serde_json::from_slice(&payload).map_err(|error| format!("locked|{error}"))?;
    Ok(Some(login))
}

fn remove_file(dir: &Path) -> Result<(), String> {
    let path = file_path(dir);
    if path.exists() {
        fs::remove_file(path).map_err(|error| format!("locked|{error}"))?;
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
fn save_keyring(login: &Login) -> Result<(), String> {
    let entry =
        keyring::Entry::new("dev.hermes.bot", "login").map_err(|error| error.to_string())?;
    let payload = serde_json::to_string(login).map_err(|error| error.to_string())?;
    entry
        .set_password(&payload)
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "android"))]
fn load_keyring() -> Result<Option<Login>, String> {
    let entry =
        keyring::Entry::new("dev.hermes.bot", "login").map_err(|error| error.to_string())?;
    match entry.get_password() {
        Ok(payload) => Ok(Some(
            serde_json::from_str(&payload).map_err(|error| error.to_string())?,
        )),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(not(target_os = "android"))]
fn clear_keyring() -> Result<(), String> {
    let entry =
        keyring::Entry::new("dev.hermes.bot", "login").map_err(|error| error.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(target_os = "android")]
fn save_keyring(_login: &Login) -> Result<(), String> {
    Err("keyring is not used on Android".into())
}

#[cfg(target_os = "android")]
fn load_keyring() -> Result<Option<Login>, String> {
    Err("keyring is not used on Android".into())
}

#[cfg(target_os = "android")]
fn clear_keyring() -> Result<(), String> {
    Ok(())
}

pub fn save(dir: &Path, login: &Login) -> Result<(), String> {
    match backend().as_str() {
        "file" => save_file(dir, login),
        "keystore" => {
            #[cfg(target_os = "android")]
            {
                return crate::android_keystore::save(dir, login);
            }
            #[cfg(not(target_os = "android"))]
            {
                Err("locked|Android Keystore is only available on Android".into())
            }
        }
        _ => match save_keyring(login) {
            Ok(()) => Ok(()),
            Err(error) => {
                eprintln!("hermes-bot: system keychain unavailable ({error}); storing credentials in a private file");
                save_file(dir, login)
            }
        },
    }
}

pub fn load(dir: &Path) -> Result<Option<Login>, String> {
    match backend().as_str() {
        "file" => load_file(dir),
        "keystore" => {
            #[cfg(target_os = "android")]
            {
                return crate::android_keystore::load(dir);
            }
            #[cfg(not(target_os = "android"))]
            {
                Err("locked|Android Keystore is only available on Android".into())
            }
        }
        _ => match load_keyring() {
            Ok(Some(login)) => Ok(Some(login)),
            Ok(None) | Err(_) => load_file(dir),
        },
    }
}

pub fn clear(dir: &Path) -> Result<(), String> {
    if backend() == "keystore" {
        #[cfg(target_os = "android")]
        {
            return crate::android_keystore::clear(dir);
        }
    }
    let _ = clear_keyring();
    remove_file(dir)
}

pub fn normalize_server(input: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(input.trim())
        .map_err(|_| "invalid_url|Server URL is not a valid absolute URL".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("invalid_url|Server URL must use http or https".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("invalid_url|Server URL must not embed credentials".into());
    }
    let mut text = url.as_str().to_string();
    if let Some(stripped) = text.find(['?', '#']) {
        text.truncate(stripped);
    }
    while text.ends_with('/') {
        text.pop();
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_backend_round_trip_does_not_need_a_keychain() {
        let dir = std::env::temp_dir().join(format!("hermes-chat-secrets-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let previous = std::env::var("HERMES_CHAT_SECRET_BACKEND").ok();
        unsafe { std::env::set_var("HERMES_CHAT_SECRET_BACKEND", "file") };
        let login = Login {
            server_url: "https://hermes.example".into(),
            username: "ada".into(),
            password: "s3cret-value".into(),
        };
        save(&dir, &login).unwrap();
        let loaded = load(&dir).unwrap().unwrap();
        assert_eq!(loaded.password, "s3cret-value");
        assert_eq!(loaded.username, "ada");
        assert!(!format!("{login:?}").contains("s3cret-value"));
        clear(&dir).unwrap();
        assert!(load(&dir).unwrap().is_none());
        match previous {
            Some(value) => unsafe { std::env::set_var("HERMES_CHAT_SECRET_BACKEND", value) },
            None => unsafe { std::env::remove_var("HERMES_CHAT_SECRET_BACKEND") },
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn server_url_rejects_embedded_credentials() {
        assert!(normalize_server("https://user:pw@hermes.example").is_err());
        assert!(normalize_server("").is_err());
        assert!(normalize_server("   ").is_err());
        assert_eq!(
            normalize_server("https://hermes.example/hermes/").unwrap(),
            "https://hermes.example/hermes"
        );
        assert_eq!(
            normalize_server("https://hermes.example.com").unwrap(),
            "https://hermes.example.com"
        );
    }
}

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Stored sign-in. Passwords and OAuth tokens are never included in Debug output.
///
/// `auth` is empty or `"password"` for the username form, and `"oauth"` after
/// native PKCE. Older installs stored only the three password fields; the rest
/// default so those blobs still load.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Login {
    pub server_url: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub auth: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at: i64,
    #[serde(default)]
    pub provider: String,
    /// Runtime only, never stored: the id of a gateway saved on this Hermes
    /// host, reached through its relay (`/api/relay/<id>`). Empty for the
    /// host's own gateway.
    #[serde(skip)]
    pub relay: String,
}

impl Login {
    pub fn is_oauth(&self) -> bool {
        self.auth == "oauth"
    }

    /// Bearer token for a native session. Password logins stay on the cookie jar.
    pub fn access_bearer(&self) -> Option<String> {
        if self.is_oauth() && !self.access_token.is_empty() {
            Some(self.access_token.clone())
        } else {
            None
        }
    }

    /// Base URL for gateway REST and the socket: the host itself, or the host's
    /// relay to another gateway it saved. Sign-in and tickets always use the host.
    pub fn api_base(&self) -> String {
        let host = self.server_url.trim_end_matches('/');
        if self.relay.is_empty() {
            host.to_string()
        } else {
            let id: String = self
                .relay
                .bytes()
                .flat_map(|byte| {
                    if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                        vec![byte as char]
                    } else {
                        format!("%{byte:02X}").chars().collect()
                    }
                })
                .collect();
            format!("{host}/api/relay/{id}")
        }
    }

    pub fn has_session(&self) -> bool {
        if self.is_oauth() {
            !self.access_token.is_empty()
        } else {
            !self.password.is_empty()
        }
    }
}

impl std::fmt::Debug for Login {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Login")
            .field("server_url", &self.server_url)
            .field("username", &self.username)
            .field("auth", &self.auth)
            .field("password", &"<redacted>")
            .field("access_token", &"<redacted>")
            .field("refresh_token", &"<redacted>")
            .field("expires_at", &self.expires_at)
            .field("provider", &self.provider)
            .field("relay", &self.relay)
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

/// Where one sign-in lives. `Legacy` is the single entry every release up to
/// v0.9.0 wrote; it is only read and cleared, by the migration in
/// `connections.rs`. `Connection` is one saved gateway connection.
#[derive(Clone, Copy, Debug)]
pub enum Slot<'a> {
    Legacy,
    Connection(&'a str),
}

/// Connection ids name keychain accounts and files, so only a narrow
/// alphabet is accepted.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn checked(slot: Slot<'_>) -> Result<Slot<'_>, String> {
    match slot {
        Slot::Connection(id) if !valid_id(id) => {
            Err("invalid_connection|Connection id is not valid".into())
        }
        other => Ok(other),
    }
}

pub(crate) fn file_path(dir: &Path, slot: Slot<'_>) -> PathBuf {
    match slot {
        Slot::Legacy => dir.join("credentials.json"),
        Slot::Connection(id) => dir.join("credentials").join(format!("{id}.json")),
    }
}

/// Ciphertext path for the Android Keystore backend.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn sealed_path(dir: &Path, slot: Slot<'_>) -> PathBuf {
    match slot {
        Slot::Legacy => dir.join("credentials.bin"),
        Slot::Connection(id) => dir.join("credentials").join(format!("{id}.bin")),
    }
}

#[cfg_attr(target_os = "android", allow(dead_code))]
fn keyring_account(slot: Slot<'_>) -> String {
    match slot {
        Slot::Legacy => "login".into(),
        Slot::Connection(id) => format!("conn:{id}"),
    }
}

fn save_file(dir: &Path, slot: Slot<'_>, login: &Login) -> Result<(), String> {
    let path = file_path(dir, slot);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("locked|{error}"))?;
    }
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
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // GENERIC_WRITE | READ_CONTROL | WRITE_DAC: the handle must be allowed
        // to replace its own access list before anything is written.
        options.access_mode(0x4000_0000 | 0x0002_0000 | 0x0004_0000);
    }
    let mut file = options
        .open(path)
        .map_err(|error| format!("locked|{error}"))?;
    // `mode` only applies when the file is created. A file an older release
    // left readable by others is narrowed here, before the secret goes in.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|error| format!("locked|{error}"))?;
    }
    #[cfg(windows)]
    if let Err(error) = windows_acl::restrict_to_current_user(&file) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(format!(
            "locked|could not restrict the credentials file: {error}"
        ));
    }
    file.write_all(payload)
        .map_err(|error| format!("locked|{error}"))?;
    Ok(())
}

/// Windows has no file mode: a new file takes the access list of its folder.
/// The fallback file instead gets a protected list (nothing inherited) that
/// lets only the signed-in user and SYSTEM in, the Windows match for 0600.
#[cfg(windows)]
mod windows_acl {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;

    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
    use windows_sys::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
        SetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
    };
    use windows_sys::Win32::Security::{
        GetSecurityDescriptorDacl, GetTokenInformation, TokenUser, ACL, DACL_SECURITY_INFORMATION,
        PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    fn last_error() -> String {
        std::io::Error::last_os_error().to_string()
    }

    /// The current user's SID as text, like `S-1-5-21-...`.
    fn current_user_sid() -> Result<String, String> {
        unsafe {
            let mut token: HANDLE = null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return Err(last_error());
            }
            let mut needed = 0u32;
            GetTokenInformation(token, TokenUser, null_mut(), 0, &mut needed);
            // u64 storage keeps the TOKEN_USER header aligned.
            let mut buffer = vec![0u64; (needed as usize).div_ceil(8).max(1)];
            let ok = GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast::<c_void>(),
                needed,
                &mut needed,
            );
            let read_error = last_error();
            CloseHandle(token);
            if ok == 0 {
                return Err(read_error);
            }
            let user = &*(buffer.as_ptr().cast::<TOKEN_USER>());
            let mut text: *mut u16 = null_mut();
            if ConvertSidToStringSidW(user.User.Sid, &mut text) == 0 {
                return Err(last_error());
            }
            let length = (0..).take_while(|&index| *text.add(index) != 0).count();
            let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
            LocalFree(text as HLOCAL);
            Ok(sid)
        }
    }

    pub fn restrict_to_current_user(file: &std::fs::File) -> Result<(), String> {
        let sid = current_user_sid()?;
        // D:P = protected DACL. FA = full access for the user and for SYSTEM.
        let sddl: Vec<u16> = format!("D:P(A;;FA;;;{sid})(A;;FA;;;SY)")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        unsafe {
            let mut descriptor: PSECURITY_DESCRIPTOR = null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            ) == 0
            {
                return Err(last_error());
            }
            let mut present = 0;
            let mut defaulted = 0;
            let mut dacl: *mut ACL = null_mut();
            let result =
                if GetSecurityDescriptorDacl(descriptor, &mut present, &mut dacl, &mut defaulted)
                    == 0
                    || present == 0
                {
                    Err(last_error())
                } else {
                    match SetSecurityInfo(
                        file.as_raw_handle() as HANDLE,
                        SE_FILE_OBJECT,
                        DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                        null_mut(),
                        null_mut(),
                        dacl,
                        null_mut(),
                    ) {
                        0 => Ok(()),
                        code => Err(std::io::Error::from_raw_os_error(code as i32).to_string()),
                    }
                };
            LocalFree(descriptor as HLOCAL);
            result
        }
    }

    /// For tests: true when the file's access list is protected and grants
    /// exactly two entries (the user and SYSTEM).
    #[cfg(test)]
    pub fn is_restricted(path: &std::path::Path) -> bool {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Security::Authorization::GetNamedSecurityInfoW;
        use windows_sys::Win32::Security::{GetSecurityDescriptorControl, SE_DACL_PROTECTED};
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            let mut dacl: *mut ACL = null_mut();
            let mut descriptor: PSECURITY_DESCRIPTOR = null_mut();
            if GetNamedSecurityInfoW(
                wide.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                &mut dacl,
                null_mut(),
                &mut descriptor,
            ) != 0
            {
                return false;
            }
            let mut control = 0u16;
            let mut revision = 0u32;
            GetSecurityDescriptorControl(descriptor, &mut control, &mut revision);
            let ok = control & SE_DACL_PROTECTED != 0 && !dacl.is_null() && (*dacl).AceCount == 2;
            LocalFree(descriptor as HLOCAL);
            ok
        }
    }
}

fn load_file(dir: &Path, slot: Slot<'_>) -> Result<Option<Login>, String> {
    let path = file_path(dir, slot);
    if !path.exists() {
        return Ok(None);
    }
    let payload = fs::read(&path).map_err(|error| format!("locked|{error}"))?;
    let login = serde_json::from_slice(&payload).map_err(|error| format!("locked|{error}"))?;
    Ok(Some(login))
}

fn remove_file(dir: &Path, slot: Slot<'_>) -> Result<(), String> {
    let path = file_path(dir, slot);
    if path.exists() {
        fs::remove_file(path).map_err(|error| format!("locked|{error}"))?;
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
fn keyring_entry(slot: Slot<'_>) -> Result<keyring::Entry, String> {
    keyring::Entry::new("dev.hermes.bot", &keyring_account(slot)).map_err(|error| error.to_string())
}

#[cfg(not(target_os = "android"))]
fn save_keyring(slot: Slot<'_>, login: &Login) -> Result<(), String> {
    let entry = keyring_entry(slot)?;
    let payload = serde_json::to_string(login).map_err(|error| error.to_string())?;
    entry
        .set_password(&payload)
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "android"))]
fn load_keyring(slot: Slot<'_>) -> Result<Option<Login>, String> {
    let entry = keyring_entry(slot)?;
    match entry.get_password() {
        Ok(payload) => Ok(Some(
            serde_json::from_str(&payload).map_err(|error| error.to_string())?,
        )),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Read the entry back after a save. A keychain that accepts a write and then
/// returns nothing (keyring's mock store, a locked or full vault, a Windows
/// Credential Manager blob over its size limit) must not count as saved.
fn verify_keyring(slot: Slot<'_>, login: &Login) -> Result<(), String> {
    let expected = serde_json::to_string(login).map_err(|error| error.to_string())?;
    match load_keyring(slot)? {
        Some(stored)
            if serde_json::to_string(&stored).map_err(|error| error.to_string())? == expected =>
        {
            Ok(())
        }
        Some(_) => Err("the keychain returned a different entry".into()),
        None => Err("the keychain did not keep the entry".into()),
    }
}

#[cfg(not(target_os = "android"))]
fn clear_keyring(slot: Slot<'_>) -> Result<(), String> {
    let entry = keyring_entry(slot)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(target_os = "android")]
fn save_keyring(_slot: Slot<'_>, _login: &Login) -> Result<(), String> {
    Err("keyring is not used on Android".into())
}

#[cfg(target_os = "android")]
fn load_keyring(_slot: Slot<'_>) -> Result<Option<Login>, String> {
    Err("keyring is not used on Android".into())
}

#[cfg(target_os = "android")]
fn clear_keyring(_slot: Slot<'_>) -> Result<(), String> {
    Ok(())
}

pub fn save(dir: &Path, slot: Slot<'_>, login: &Login) -> Result<(), String> {
    let slot = checked(slot)?;
    match backend().as_str() {
        "file" => save_file(dir, slot, login),
        "keystore" => {
            #[cfg(target_os = "android")]
            {
                return crate::android_keystore::save(&sealed_path(dir, slot), login);
            }
            #[cfg(not(target_os = "android"))]
            {
                Err("locked|Android Keystore is only available on Android".into())
            }
        }
        _ => match save_keyring(slot, login).and_then(|()| verify_keyring(slot, login)) {
            Ok(()) => {
                // A file left by an earlier fallback would otherwise outlive
                // the secret it stood in for.
                let _ = remove_file(dir, slot);
                Ok(())
            }
            Err(error) => {
                eprintln!("hermes-bot: system keychain unavailable ({error}); storing credentials in a private file");
                // A stale keychain entry is read before the file, so it goes.
                let _ = clear_keyring(slot);
                save_file(dir, slot, login)
            }
        },
    }
}

pub fn load(dir: &Path, slot: Slot<'_>) -> Result<Option<Login>, String> {
    let slot = checked(slot)?;
    match backend().as_str() {
        "file" => load_file(dir, slot),
        "keystore" => {
            #[cfg(target_os = "android")]
            {
                return crate::android_keystore::load(&sealed_path(dir, slot));
            }
            #[cfg(not(target_os = "android"))]
            {
                Err("locked|Android Keystore is only available on Android".into())
            }
        }
        _ => match load_keyring(slot) {
            Ok(Some(login)) => Ok(Some(login)),
            Ok(None) | Err(_) => load_file(dir, slot),
        },
    }
}

pub fn clear(dir: &Path, slot: Slot<'_>) -> Result<(), String> {
    let slot = checked(slot)?;
    if backend() == "keystore" {
        #[cfg(target_os = "android")]
        {
            return crate::android_keystore::clear(&sealed_path(dir, slot));
        }
    }
    let _ = clear_keyring(slot);
    remove_file(dir, slot)
}

/// Where a saved sign-in actually is: `"keychain"` when the system keychain
/// holds it, `"file"` when only the private-file fallback does, `"none"` when
/// neither. The installed-app smoke test uses it to fail a build whose
/// keychain silently drops writes (the v0.10.0 Windows sign-in bug).
#[cfg(desktop)]
pub fn stored_in(dir: &Path, slot: Slot<'_>) -> Result<&'static str, String> {
    let slot = checked(slot)?;
    if matches!(load_keyring(slot), Ok(Some(_))) {
        return Ok("keychain");
    }
    if file_path(dir, slot).exists() {
        return Ok("file");
    }
    Ok("none")
}

/// Saved connections whose sign-in sits in the private fallback file
/// instead of the system keychain or Android Keystore. Settings warns about
/// each, because a file is easier to copy off the disk than a vault entry.
pub fn in_fallback_file(dir: &Path, id: &str) -> bool {
    valid_id(id) && backend() != "keystore" && file_path(dir, Slot::Connection(id)).exists()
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
            ..Login::default()
        };
        save(&dir, Slot::Legacy, &login).unwrap();
        let loaded = load(&dir, Slot::Legacy).unwrap().unwrap();
        assert_eq!(loaded.password, "s3cret-value");
        assert_eq!(loaded.username, "ada");
        assert!(!loaded.is_oauth());
        let rendered = format!("{login:?}");
        assert!(!rendered.contains("s3cret-value"));
        clear(&dir, Slot::Legacy).unwrap();
        assert!(load(&dir, Slot::Legacy).unwrap().is_none());
        match previous {
            Some(value) => unsafe { std::env::set_var("HERMES_CHAT_SECRET_BACKEND", value) },
            None => unsafe { std::env::remove_var("HERMES_CHAT_SECRET_BACKEND") },
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn fallback_file_is_private_even_when_an_older_one_was_not() {
        let dir = std::env::temp_dir().join(format!("hermes-bot-private-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("credentials")).unwrap();
        let path = file_path(&dir, Slot::Connection("c_old"));
        fs::write(&path, b"{}").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        }
        assert!(in_fallback_file(&dir, "c_old"));
        assert!(!in_fallback_file(&dir, "c_none"));
        assert!(!in_fallback_file(&dir, "../c_old"));
        write_private(&path, b"{\"server_url\":\"x\"}").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        #[cfg(windows)]
        assert!(windows_acl::is_restricted(&path));
        assert_eq!(fs::read(&path).unwrap(), b"{\"server_url\":\"x\"}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn old_password_json_loads_and_oauth_tokens_stay_out_of_debug() {
        let old =
            r#"{"server_url":"https://hermes.example","username":"ada","password":"s3cret-value"}"#;
        let loaded: Login = serde_json::from_str(old).unwrap();
        assert_eq!(loaded.username, "ada");
        assert!(!loaded.is_oauth());
        assert!(loaded.access_token.is_empty());
        assert!(loaded.has_session());

        let dir = std::env::temp_dir().join(format!("hermes-chat-oauth-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let previous = std::env::var("HERMES_CHAT_SECRET_BACKEND").ok();
        unsafe { std::env::set_var("HERMES_CHAT_SECRET_BACKEND", "file") };
        let login = Login {
            server_url: "https://hermes.example".into(),
            auth: "oauth".into(),
            access_token: "access-token-value".into(),
            refresh_token: "refresh-token-value".into(),
            expires_at: 1_700_000_000,
            provider: "nous".into(),
            ..Login::default()
        };
        save(&dir, Slot::Connection("c_oauth"), &login).unwrap();
        let loaded = load(&dir, Slot::Connection("c_oauth")).unwrap().unwrap();
        assert!(loaded.is_oauth());
        assert_eq!(loaded.access_token, "access-token-value");
        assert_eq!(loaded.refresh_token, "refresh-token-value");
        assert!(loaded.has_session());
        assert!(loaded.access_bearer().is_some());
        let rendered = format!("{loaded:?}");
        assert!(!rendered.contains("access-token-value"));
        assert!(!rendered.contains("refresh-token-value"));
        clear(&dir, Slot::Connection("c_oauth")).unwrap();
        match previous {
            Some(value) => unsafe { std::env::set_var("HERMES_CHAT_SECRET_BACKEND", value) },
            None => unsafe { std::env::remove_var("HERMES_CHAT_SECRET_BACKEND") },
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn relay_is_never_stored_and_only_moves_the_api_base() {
        let mut login = Login {
            server_url: "https://hermes.example/".into(),
            username: "ada".into(),
            password: "pw".into(),
            ..Login::default()
        };
        assert_eq!(login.api_base(), "https://hermes.example");
        login.relay = "home lab".into();
        assert_eq!(
            login.api_base(),
            "https://hermes.example/api/relay/home%20lab"
        );
        let stored = serde_json::to_string(&login).unwrap();
        assert!(!stored.contains("relay"));
        let back: Login = serde_json::from_str(&stored).unwrap();
        assert!(back.relay.is_empty());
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

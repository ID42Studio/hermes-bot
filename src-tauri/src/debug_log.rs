//! Opt-in frame log. Lines name methods and error codes only.
//!
//! Enable with `HERMES_BOT_DEBUG=1` or the login checkbox, which writes
//! `debug.on` beside this file. Payloads, tickets, and passwords are not stored.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

const MAX_BYTES: u64 = 512 * 1024;
const KEEP_BYTES: usize = 128 * 1024;

pub struct DebugLog {
    path: PathBuf,
    flag: PathBuf,
    enabled: AtomicBool,
    write: Mutex<()>,
}

impl DebugLog {
    pub fn open(dir: &Path) -> Self {
        let forced = std::env::var("HERMES_BOT_DEBUG")
            .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let flag = dir.join("debug.on");
        let enabled = forced || flag.is_file();
        Self {
            path: dir.join("debug.log"),
            flag,
            enabled: AtomicBool::new(enabled),
            write: Mutex::new(()),
        }
    }

    pub fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn path(&self) -> String {
        self.path.display().to_string()
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        if enabled {
            std::fs::write(&self.flag, b"1").map_err(|error| format!("locked|{error}"))?;
        } else if self.flag.exists() {
            std::fs::remove_file(&self.flag).map_err(|error| format!("locked|{error}"))?;
        }
        self.enabled.store(enabled, Ordering::Relaxed);
        if enabled {
            self.record("debug enabled");
        }
        Ok(())
    }

    pub fn record(&self, line: &str) {
        if !self.enabled() {
            return;
        }
        let _guard = self
            .write
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        if let Err(error) = append(&self.path, &format!("{} {line}\n", utc_stamp())) {
            eprintln!("hermes-bot debug log: {error}");
        }
    }

    pub fn record_out(&self, frame: &str) {
        if self.enabled() {
            self.record(&format!("out {}", summarize(frame)));
        }
    }

    pub fn record_in(&self, frame: &str) {
        if self.enabled() {
            self.record(&format!("in {}", summarize(frame)));
        }
    }
}

fn append(path: &Path, line: &str) -> std::io::Result<()> {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > MAX_BYTES {
            let bytes = std::fs::read(path).unwrap_or_default();
            let start = bytes.len().saturating_sub(KEEP_BYTES);
            std::fs::write(path, &bytes[start..])?;
        }
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(line.as_bytes())
}

fn summarize(frame: &str) -> String {
    let Ok(value) = serde_json::from_str::<Value>(frame) else {
        return "unparsed".to_string();
    };
    let method = value.get("method").and_then(Value::as_str).unwrap_or("");
    if method == "event" {
        let kind = value
            .pointer("/params/type")
            .and_then(Value::as_str)
            .unwrap_or("event");
        return format!("event={kind}");
    }
    if let Some(error) = value.get("error").filter(|item| !item.is_null()) {
        let code = error
            .get("code")
            .map(|item| item.to_string())
            .unwrap_or_else(|| "?".into());
        let message = scrub(error.get("message").and_then(Value::as_str).unwrap_or(""));
        let id = json_id(value.get("id"));
        return format!("id={id} error={code} message={message}");
    }
    if value.get("result").is_some() {
        return format!("id={} ok", json_id(value.get("id")));
    }
    if !method.is_empty() {
        return format!("method={method}");
    }
    "frame".to_string()
}

fn json_id(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => scrub(text),
        Some(Value::Number(number)) => number.to_string(),
        _ => "-".to_string(),
    }
}

fn scrub(message: &str) -> String {
    let lower = message.to_ascii_lowercase();
    if lower.contains("password")
        || lower.contains("ticket")
        || lower.contains("cookie")
        || lower.contains("authorization")
        || lower.contains("secret")
    {
        return "[redacted]".to_string();
    }
    let flat = message.replace(['\n', '\r'], " ");
    if flat.chars().count() > 160 {
        flat.chars().take(160).collect()
    } else {
        flat
    }
}

fn utc_stamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    let (year, month, day) = civil_from_days(secs.div_euclid(86400));
    let tod = secs.rem_euclid(86400);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

/// Howard Hinnant's `civil_from_days`. `unix_days` is days since 1970-01-01.
fn civil_from_days(unix_days: i64) -> (i32, u32, u32) {
    let z = unix_days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let y = if m <= 2 { y + 1 } else { y };
    (y as i32, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unix_epoch_and_a_known_day() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_795), (2026, 12, 8));
    }

    #[test]
    fn summary_keeps_method_and_code_only() {
        assert_eq!(
            summarize(
                r#"{"jsonrpc":"2.0","id":"c3","method":"session.list","params":{"title":"Bot Chat","password":"nope"}}"#
            ),
            "method=session.list"
        );
        assert_eq!(
            summarize(
                r#"{"jsonrpc":"2.0","id":"c3","error":{"code":4001,"message":"invalid_params"}}"#
            ),
            "id=c3 error=4001 message=invalid_params"
        );
        assert_eq!(
            summarize(
                r#"{"jsonrpc":"2.0","method":"event","params":{"type":"gateway.ready","payload":{"ticket":"abc"}}}"#
            ),
            "event=gateway.ready"
        );
        assert_eq!(
            summarize(
                r#"{"jsonrpc":"2.0","id":1,"error":{"code":1,"message":"password=hunter2"}}"#
            ),
            "id=1 error=1 message=[redacted]"
        );
    }
}

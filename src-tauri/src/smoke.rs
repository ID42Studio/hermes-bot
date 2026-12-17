//! Installed-app smoke test.
//!
//! CI installs the packaged app, starts the mock gateway, and launches the app
//! with `HERMES_BOT_SMOKE` set to a report path. The webview signs in through
//! the same commands the sign-in form uses, waits for `gateway.ready`, and calls
//! `smoke_finish`. This side then checks that the secret landed in the system
//! keychain (not the private-file fallback), removes the test connection,
//! writes the report, and exits. Without `HERMES_BOT_SMOKE` none of this runs:
//! `smoke_plan` returns `null` and the webview carries on as usual.

use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::connections;
use crate::secrets::{self, Slot};
use crate::AppState;

const REPORT_ENV: &str = "HERMES_BOT_SMOKE";
const DEFAULT_TIMEOUT_SECS: u64 = 120;

#[derive(Serialize)]
pub struct SmokePlan {
    server_url: String,
    username: String,
    password: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SmokeStep {
    name: String,
    ok: bool,
    #[serde(default)]
    detail: String,
}

#[derive(Serialize)]
struct SmokeReport {
    ok: bool,
    version: String,
    os: &'static str,
    steps: Vec<SmokeStep>,
}

fn report_path() -> Option<PathBuf> {
    std::env::var_os(REPORT_ENV)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn env_or(name: &str, fallback: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

/// The sign-in comes only from the environment the runner sets. The binary
/// carries no default user or password, so a missing one fails the `save` step
/// ("Username and password are required") instead of signing in with a value
/// baked into every release.
fn env_value(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}

fn write_report(path: &PathBuf, version: String, steps: Vec<SmokeStep>) -> bool {
    let ok = !steps.is_empty() && steps.iter().all(|step| step.ok);
    let report = SmokeReport {
        ok,
        version,
        os: std::env::consts::OS,
        steps,
    };
    match serde_json::to_vec_pretty(&report) {
        Ok(payload) => {
            if let Err(error) = std::fs::write(path, payload) {
                eprintln!("hermes-bot smoke: cannot write {}: {error}", path.display());
                return false;
            }
        }
        Err(error) => {
            eprintln!("hermes-bot smoke: {error}");
            return false;
        }
    }
    ok
}

/// Start the watchdog when a smoke run was asked for. A webview that never
/// loads, or a sign-in that hangs, still ends the process with a report.
pub fn arm(app: &AppHandle) {
    let Some(path) = report_path() else {
        return;
    };
    let seconds = std::env::var("HERMES_BOT_SMOKE_TIMEOUT_SECS")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(DEFAULT_TIMEOUT_SECS);
    let version = app.package_info().version.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(seconds));
        let step = SmokeStep {
            name: "finish".into(),
            ok: false,
            detail: format!("the webview did not report within {seconds}s"),
        };
        write_report(&path, version, vec![step]);
        std::process::exit(2);
    });
}

/// What the webview should sign in with, or `None` on a normal launch.
#[tauri::command]
pub fn smoke_plan() -> Option<SmokePlan> {
    report_path()?;
    Some(SmokePlan {
        server_url: env_or("HERMES_BOT_SMOKE_SERVER", "http://127.0.0.1:8787"),
        username: env_value("HERMES_BOT_SMOKE_USERNAME"),
        password: env_value("HERMES_BOT_SMOKE_PASSWORD"),
    })
}

/// Record the webview's steps, check the keychain, clean up, and exit.
#[tauri::command]
pub fn smoke_finish(
    app: AppHandle,
    state: State<'_, AppState>,
    steps: Vec<SmokeStep>,
) -> Result<(), String> {
    let path = report_path().ok_or_else(|| "smoke|not a smoke run".to_string())?;
    let mut steps = steps;
    let active = connections::open(&state.dir)
        .ok()
        .and_then(|book| book.active);
    match &active {
        Some(id) => {
            let step = match secrets::stored_in(&state.dir, Slot::Connection(id)) {
                Ok("keychain") => SmokeStep {
                    name: "keychain".into(),
                    ok: true,
                    detail: "the sign-in reads back from the system keychain".into(),
                },
                Ok(other) => SmokeStep {
                    name: "keychain".into(),
                    ok: false,
                    detail: format!("the sign-in is stored in: {other}"),
                },
                Err(error) => SmokeStep {
                    name: "keychain".into(),
                    ok: false,
                    detail: error,
                },
            };
            steps.push(step);
            if let Err(error) = connections::remove(&state.dir, id) {
                steps.push(SmokeStep {
                    name: "cleanup".into(),
                    ok: false,
                    detail: error,
                });
            }
        }
        None => steps.push(SmokeStep {
            name: "keychain".into(),
            ok: false,
            detail: "no active connection after sign-in".into(),
        }),
    }
    let version = app.package_info().version.to_string();
    let ok = write_report(&path, version, steps);
    app.exit(if ok { 0 } else { 1 });
    Ok(())
}

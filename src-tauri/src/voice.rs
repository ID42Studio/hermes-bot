//! Microphone access for voice input in the composer.
//!
//! The webview records a clip and the gateway transcribes it (`/api/audio/transcribe`).
//! Each platform gates the microphone differently:
//!
//! - Android: `RECORD_AUDIO` in the manifest. wry turns the page's request into the
//!   system permission prompt.
//! - macOS: `NSMicrophoneUsageDescription` in `Info.plist` and the audio-input entitlement
//!   for the hardened runtime. The system asks once.
//! - Windows: WebView2 would ask again with its own browser-style prompt. The app grants
//!   the microphone to its own page instead; the system privacy switch still applies.
//! - Linux: WebKitGTK ships with media capture off and denies every request nobody
//!   answers, so the app turns capture on and grants the microphone.
//!
//! Only the microphone is granted. Camera, screen and the rest keep the webview's default.
//! A bot's HTML preview runs in a cross-origin frame, which the default permissions
//! policy keeps away from the microphone.

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{Builder, Runtime};

/// Grants the microphone to the app's own webview, and leaves every other request alone.
pub fn grant_microphone<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.on_permission_request(|_webview, kind| microphone_only(kind))
}

fn microphone_only(kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

/// WebKitGTK keeps `navigator.mediaDevices` off unless the page's settings turn it on.
#[cfg(target_os = "linux")]
pub fn enable_capture<R: Runtime>(app: &tauri::App<R>) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.with_webview(|platform| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        let view = platform.inner();
        let Some(settings) = WebViewExt::settings(&view) else {
            return;
        };
        if settings.enables_media_stream() {
            return;
        }
        settings.set_enable_media_stream(true);
        // The setting is read when a document is created. A page that already loaded
        // without it is loaded again, once, at startup.
        let loaded = view
            .uri()
            .is_some_and(|uri| !uri.is_empty() && uri != "about:blank");
        if loaded && !view.is_loading() {
            view.reload();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_microphone_is_granted() {
        assert!(matches!(
            microphone_only(PermissionKind::Microphone),
            PermissionResponse::Allow
        ));
        for kind in [
            PermissionKind::Camera,
            PermissionKind::DisplayCapture,
            PermissionKind::Geolocation,
            PermissionKind::Notifications,
            PermissionKind::Other,
        ] {
            assert!(matches!(microphone_only(kind), PermissionResponse::Default));
        }
    }
}

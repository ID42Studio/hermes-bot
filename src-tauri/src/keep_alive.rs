//! Foreground service that keeps the gateway socket alive on Android.
//!
//! Desktop has nothing to ask the OS for. On Android the activity helper calls
//! `MainActivity.startKeepAlive` / `stopKeepAlive`. Those methods run on the
//! main thread and name the service from Kotlin.
//!
//! This module must not `FindClass` the service. `gateway_connect` runs on a
//! Tokio worker, and a thread attached from Rust gets the system class loader
//! (`DexPathList` is only `"."`). Looking an app class up from there throws
//! `ClassNotFoundException`. jni 0.21 leaves that exception pending, and
//! detaching the thread turns it into `FATAL EXCEPTION: Thread-*`.

/// Ask the platform not to freeze the process while the socket is open.
/// Android kills a background app within seconds of the screen going off, and
/// the websocket dies with it, so a turn's answer has nowhere to land.
pub(crate) fn start() -> Result<(), String> {
    let method = activity_method("start")?;
    #[cfg(target_os = "android")]
    invoke(method)?;
    #[cfg(not(target_os = "android"))]
    let _ = method;
    Ok(())
}

/// Drop the foreground service after the socket is closed on purpose.
pub(crate) fn stop() -> Result<(), String> {
    let method = activity_method("stop")?;
    #[cfg(target_os = "android")]
    invoke(method)?;
    #[cfg(not(target_os = "android"))]
    let _ = method;
    Ok(())
}

/// `MainActivity` method that posts one keep-alive action onto the UI thread.
///
/// The strings `"start"` and `"stop"` are the Rust actions. The returned names
/// are methods on the activity object, reached with `GetObjectClass`, not a
/// class lookup.
pub(crate) fn activity_method(action: &str) -> Result<&'static str, String> {
    match action {
        "start" => Ok("startKeepAlive"),
        "stop" => Ok("stopKeepAlive"),
        other => Err(format!("keep-alive|unknown action {other}")),
    }
}

#[cfg(target_os = "android")]
fn invoke(method: &str) -> Result<(), String> {
    super::with_android_activity(|env, activity| {
        env.call_method(activity, method, "()V", &[])
            .map_err(|error| format!("keep-alive|{error}"))?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::activity_method;

    #[test]
    fn activity_methods_are_start_and_stop_on_the_activity() {
        assert_eq!(activity_method("start").unwrap(), "startKeepAlive");
        assert_eq!(activity_method("stop").unwrap(), "stopKeepAlive");
        assert!(activity_method("KeepAliveService").is_err());
    }

    /// Locks the contract that stopped the post-login crash: Rust never names
    /// the service class, Kotlin starts it on the UI thread, the manifest
    /// declares it in the app package, and R8 is told to keep both entry points.
    #[test]
    fn keep_alive_is_started_from_the_activity_class_loader() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let read = |path: &str| {
            std::fs::read_to_string(root.join(path))
                .unwrap_or_else(|error| panic!("read {path}: {error}"))
        };
        let lib = read("src/lib.rs");
        let source = read("src/keep_alive.rs");
        let production = source.split("mod tests").next().expect("test module");
        let kotlin = read("gen/android/app/src/main/java/dev/hermes/bot/MainActivity.kt");
        let service = read("gen/android/app/src/main/java/dev/hermes/bot/KeepAliveService.kt");
        let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
        let gradle = read("gen/android/app/build.gradle.kts");
        let proguard = read("gen/android/app/proguard-rules.pro");

        // Built without writing the JNI descriptor as one literal, so this file
        // can mention the pieces and still fail if production code concatenates them.
        let service_class = format!("{}{}", "dev/hermes/bot/", "KeepAliveService");
        let static_call = format!("{}{}", "call_static_", "method");
        assert!(
            !production.contains(&service_class),
            "worker thread must not FindClass the service"
        );
        assert!(
            !production.contains(&static_call),
            "static lookup goes through FindClass"
        );
        assert!(!lib.contains(&service_class));
        let clears = lib.matches("clear_pending_exception(").count();
        assert!(
            clears >= 2,
            "the detach path must call clear_pending_exception, saw {clears}"
        );
        assert!(production.contains("call_method"));
        assert!(production.contains("startKeepAlive"));
        assert!(production.contains("stopKeepAlive"));

        for method in ["startKeepAlive", "stopKeepAlive"] {
            assert!(
                kotlin.contains(&format!("fun {method}(")),
                "{method} missing"
            );
        }
        assert!(kotlin.contains("runOnUiThread"));
        assert!(kotlin.contains("KeepAliveService.start"));
        assert!(kotlin.contains("KeepAliveService.stop"));
        assert!(kotlin.contains("catch (error: Exception)"));
        assert!(service.contains("class KeepAliveService"));
        assert!(manifest.contains("android:name=\".KeepAliveService\""));
        assert!(manifest.contains("android:foregroundServiceType=\"dataSync\""));
        assert!(gradle.contains("namespace = \"dev.hermes.bot\""));
        assert!(gradle.contains("applicationId = \"dev.hermes.bot\""));
        assert!(proguard.contains("dev.hermes.bot.KeepAliveService"));
        assert!(proguard.contains("startKeepAlive"));
        assert!(proguard.contains("stopKeepAlive"));
    }
}

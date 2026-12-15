//! Save a preview to a temp file and open it outside the app.
//!
//! Desktop uses the system default program (`xdg-open` / `open`). Android
//! writes into the cache directory covered by the app FileProvider and fires
//! an ACTION_VIEW chooser so the user can pick a browser.

use std::path::Path;

pub fn open(name: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("too large".into());
    }
    let safe = safe_name(name);
    #[cfg(target_os = "android")]
    {
        return android::open(&safe, bytes);
    }
    #[cfg(not(target_os = "android"))]
    {
        let dir = std::env::temp_dir().join("hermes-bot-preview");
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let path = dir.join(&safe);
        std::fs::write(&path, bytes).map_err(|error| error.to_string())?;
        launch_desktop(&path)
    }
}

pub fn safe_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("preview.html");
    let mut clean = String::new();
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
            clean.push(ch);
        } else {
            clean.push('_');
        }
    }
    while clean.contains("..") {
        clean = clean.replace("..", ".");
    }
    clean = clean.trim_matches('.').to_string();
    if clean.is_empty() {
        clean = "preview.html".into();
    }
    if !clean.contains('.') {
        clean.push_str(".html");
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let dot = clean.rfind('.').unwrap_or(clean.len());
    format!("{}-{}{}", &clean[..dot], stamp, &clean[dot..])
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn mime_of(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".htm") || lower.ends_with(".html") {
        "text/html"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        "text/markdown"
    } else {
        "text/plain"
    }
}

#[cfg(not(target_os = "android"))]
fn launch_desktop(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", "start", "", &path.display().to_string()]);
        cmd
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = std::process::Command::new("open");
        cmd.arg(path);
        cmd
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(path);
        cmd
    };
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(target_os = "android")]
mod android {
    use jni::objects::{GlobalRef, JObject, JValue};
    use jni::JNIEnv;

    const FLAG_GRANT_READ: i32 = 1;
    const FLAG_NEW_TASK: i32 = 0x1000_0000;

    pub fn open(name: &str, bytes: &[u8]) -> Result<(), String> {
        let context = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(context.vm().cast()) }
            .map_err(|error| error.to_string())?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|error| error.to_string())?;
        let activity = {
            let local = unsafe { JObject::from_raw(context.context().cast()) };
            let raw = local.as_raw();
            std::mem::forget(local);
            promote(&env, raw)?
        };
        write_and_view(&mut env, &activity, name, bytes)
    }

    fn write_and_view(
        env: &mut JNIEnv,
        activity: &GlobalRef,
        name: &str,
        bytes: &[u8],
    ) -> Result<(), String> {
        let cache = call_object(env, activity, "getCacheDir", "()Ljava/io/File;", &[])?;
        let child = java_string(env, name)?;
        let file = construct(
            env,
            "java/io/File",
            "(Ljava/io/File;Ljava/lang/String;)V",
            &[JValue::Object(&cache), JValue::Object(&child)],
        )?;
        let stream = construct(
            env,
            "java/io/FileOutputStream",
            "(Ljava/io/File;)V",
            &[JValue::Object(&file)],
        )?;
        let payload = {
            let local = env
                .byte_array_from_slice(bytes)
                .map_err(|error| error.to_string())?;
            let raw = local.as_raw();
            std::mem::forget(local);
            promote(env, raw)?
        };
        env.call_method(&stream, "write", "([B)V", &[JValue::Object(&payload)])
            .map_err(|error| error.to_string())?;
        env.call_method(&stream, "close", "()V", &[])
            .map_err(|error| error.to_string())?;

        let package = call_object(env, activity, "getPackageName", "()Ljava/lang/String;", &[])?;
        let suffix = java_string(env, ".fileprovider")?;
        let authority = call_object(
            env,
            &package,
            "concat",
            "(Ljava/lang/String;)Ljava/lang/String;",
            &[JValue::Object(&suffix)],
        )?;
        let uri = call_static(
            env,
            "androidx/core/content/FileProvider",
            "getUriForFile",
            "(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;",
            &[
                JValue::Object(activity),
                JValue::Object(&authority),
                JValue::Object(&file),
            ],
        )?;
        let action = java_string(env, "android.intent.action.VIEW")?;
        let intent = construct(
            env,
            "android/content/Intent",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&action)],
        )?;
        let mime = java_string(env, super::mime_of(name))?;
        env.call_method(
            &intent,
            "setDataAndType",
            "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&uri), JValue::Object(&mime)],
        )
        .map_err(|error| error.to_string())?;
        env.call_method(
            &intent,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(FLAG_GRANT_READ | FLAG_NEW_TASK)],
        )
        .map_err(|error| error.to_string())?;
        let title = java_string(env, "Open")?;
        let chooser = call_static(
            env,
            "android/content/Intent",
            "createChooser",
            "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
            &[JValue::Object(&intent), JValue::Object(&title)],
        )?;
        env.call_method(
            &chooser,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(FLAG_NEW_TASK)],
        )
        .map_err(|error| error.to_string())?;
        env.call_method(
            activity,
            "startActivity",
            "(Landroid/content/Intent;)V",
            &[JValue::Object(&chooser)],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn call_object(
        env: &mut JNIEnv,
        target: &GlobalRef,
        name: &str,
        signature: &str,
        args: &[JValue],
    ) -> Result<GlobalRef, String> {
        let local = env
            .call_method(target, name, signature, args)
            .map_err(|error| error.to_string())?
            .l()
            .map_err(|error| error.to_string())?;
        let raw = local.as_raw();
        std::mem::forget(local);
        promote(env, raw)
    }

    fn call_static(
        env: &mut JNIEnv,
        class: &str,
        name: &str,
        signature: &str,
        args: &[JValue],
    ) -> Result<GlobalRef, String> {
        let local = env
            .call_static_method(class, name, signature, args)
            .map_err(|error| error.to_string())?
            .l()
            .map_err(|error| error.to_string())?;
        let raw = local.as_raw();
        std::mem::forget(local);
        promote(env, raw)
    }

    fn construct(
        env: &mut JNIEnv,
        class: &str,
        signature: &str,
        args: &[JValue],
    ) -> Result<GlobalRef, String> {
        let local = env
            .new_object(class, signature, args)
            .map_err(|error| error.to_string())?;
        let raw = local.as_raw();
        std::mem::forget(local);
        promote(env, raw)
    }

    fn java_string(env: &mut JNIEnv, value: &str) -> Result<GlobalRef, String> {
        let local = env.new_string(value).map_err(|error| error.to_string())?;
        let raw = local.as_raw();
        std::mem::forget(local);
        promote(env, raw)
    }

    fn promote(env: &JNIEnv, raw: jni::sys::jobject) -> Result<GlobalRef, String> {
        let object = unsafe { JObject::from_raw(raw) };
        env.new_global_ref(object)
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::safe_name;

    #[test]
    fn preview_name_stays_a_single_file() {
        let name = safe_name("../../etc/passwd.html");
        assert!(!name.contains('/'));
        assert!(!name.contains(".."));
        assert!(name.ends_with(".html"));
        let blank = safe_name("..");
        assert!(!blank.contains(".."));
        assert!(blank.contains('.'));
    }
}

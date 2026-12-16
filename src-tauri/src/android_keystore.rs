//! Android Keystore wrapper.
//!
//! The credential JSON is encrypted with an AES-GCM key that never leaves
//! AndroidKeyStore. The ciphertext lives in the app's private files directory.
//! This module is only compiled for Android.

use std::path::Path;

use jni::objects::{GlobalRef, JByteArray, JObject, JValue};
use jni::JNIEnv;

use crate::secrets::Login;

const ALIAS: &str = "dev.hermes.bot.credentials";

/// Turn a local JNI reference into a global one.
///
/// The local value is forgotten first so its borrow of `env` ends, then the
/// raw pointer is promoted. Local references are released when the calling
/// JNI frame returns.
macro_rules! keep {
    ($env:expr, $local:expr) => {{
        let owned = $local;
        let raw = owned.as_raw();
        std::mem::forget(owned);
        promote($env, raw)
    }};
}

/// `path` is the ciphertext file, one per saved connection (see `secrets.rs`).
pub fn save(path: &Path, login: &Login) -> Result<(), String> {
    let plain = serde_json::to_vec(login).map_err(|error| format!("locked|{error}"))?;
    let sealed = with_env(|env| crypt(env, &plain, true))?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("locked|{error}"))?;
    }
    std::fs::write(path, sealed).map_err(|error| format!("locked|{error}"))?;
    Ok(())
}

pub fn load(path: &Path) -> Result<Option<Login>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let sealed = std::fs::read(path).map_err(|error| format!("locked|{error}"))?;
    let plain = with_env(|env| crypt(env, &sealed, false))?;
    let login = serde_json::from_slice(&plain).map_err(|error| format!("locked|{error}"))?;
    Ok(Some(login))
}

pub fn clear(path: &Path) -> Result<(), String> {
    if path.exists() {
        std::fs::remove_file(path).map_err(|error| format!("locked|{error}"))?;
    }
    Ok(())
}

fn with_env<T>(body: impl FnOnce(&mut JNIEnv) -> Result<T, String>) -> Result<T, String> {
    let context = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(context.vm().cast()) }
        .map_err(|error| format!("locked|{error}"))?;
    let mut guard = vm
        .attach_current_thread()
        .map_err(|error| format!("locked|{error}"))?;
    body(&mut guard)
}

fn crypt(env: &mut JNIEnv, bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    ensure_key(env)?;
    let key = secret_key(env)?;
    let cipher_class = keep!(
        env,
        env.find_class("javax/crypto/Cipher").map_err(jni_error)?
    )?;
    let transformation = global_string(env, "AES/GCM/NoPadding")?;
    let cipher = {
        let local = env
            .call_static_method(
                &cipher_class,
                "getInstance",
                "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                &[JValue::Object(&transformation)],
            )
            .map_err(jni_error)?
            .l()
            .map_err(jni_error)?;
        keep!(env, local)?
    };

    let mode = if encrypt { 1 } else { 2 };
    if encrypt {
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;)V",
            &[JValue::Int(mode), JValue::Object(&key)],
        )
        .map_err(jni_error)?;
    } else {
        if bytes.len() < 12 {
            return Err("locked|credential blob is truncated".into());
        }
        let iv = keep!(
            env,
            env.byte_array_from_slice(&bytes[..12]).map_err(jni_error)?
        )?;
        let spec_class = keep!(
            env,
            env.find_class("javax/crypto/spec/GCMParameterSpec")
                .map_err(jni_error)?
        )?;
        let spec = {
            let local = env
                .new_object(
                    &spec_class,
                    "(I[B)V",
                    &[JValue::Int(128), JValue::Object(&iv)],
                )
                .map_err(jni_error)?;
            keep!(env, local)?
        };
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[
                JValue::Int(mode),
                JValue::Object(&key),
                JValue::Object(&spec),
            ],
        )
        .map_err(jni_error)?;
    }

    let input = if encrypt { bytes } else { &bytes[12..] };
    let input_array = keep!(env, env.byte_array_from_slice(input).map_err(jni_error)?)?;
    let output = env
        .call_method(
            &cipher,
            "doFinal",
            "([B)[B",
            &[JValue::Object(&input_array)],
        )
        .map_err(jni_error)?
        .l()
        .map_err(jni_error)?;
    let output_array = JByteArray::from(output);
    let body = env.convert_byte_array(output_array).map_err(jni_error)?;
    if encrypt {
        let iv_value = env
            .call_method(&cipher, "getIV", "()[B", &[])
            .map_err(jni_error)?
            .l()
            .map_err(jni_error)?;
        let iv = env
            .convert_byte_array(JByteArray::from(iv_value))
            .map_err(jni_error)?;
        let mut sealed = iv;
        sealed.extend_from_slice(&body);
        Ok(sealed)
    } else {
        Ok(body)
    }
}

fn ensure_key(env: &mut JNIEnv) -> Result<(), String> {
    let store = key_store(env)?;
    let alias = global_string(env, ALIAS)?;
    let exists = env
        .call_method(
            &store,
            "containsAlias",
            "(Ljava/lang/String;)Z",
            &[JValue::Object(&alias)],
        )
        .map_err(jni_error)?
        .z()
        .map_err(jni_error)?;
    if exists {
        return Ok(());
    }

    let generator_class = keep!(
        env,
        env.find_class("javax/crypto/KeyGenerator")
            .map_err(jni_error)?
    )?;
    let aes = global_string(env, "AES")?;
    let provider = global_string(env, "AndroidKeyStore")?;
    let generator = {
        let local = env
            .call_static_method(
                &generator_class,
                "getInstance",
                "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
                &[JValue::Object(&aes), JValue::Object(&provider)],
            )
            .map_err(jni_error)?
            .l()
            .map_err(jni_error)?;
        keep!(env, local)?
    };

    let builder_class = keep!(
        env,
        env.find_class("android/security/keystore/KeyGenParameterSpec$Builder")
            .map_err(jni_error)?
    )?;
    let builder = {
        let local = env
            .new_object(
                &builder_class,
                "(Ljava/lang/String;I)V",
                &[JValue::Object(&alias), JValue::Int(3)],
            )
            .map_err(jni_error)?;
        keep!(env, local)?
    };
    let gcm = global_string(env, "GCM")?;
    let gcm_array = string_array(env, &gcm)?;
    env.call_method(
        &builder,
        "setBlockModes",
        "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
        &[JValue::Object(&gcm_array)],
    )
    .map_err(jni_error)?;
    let padding = global_string(env, "NoPadding")?;
    let padding_array = string_array(env, &padding)?;
    env.call_method(
        &builder,
        "setEncryptionPaddings",
        "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
        &[JValue::Object(&padding_array)],
    )
    .map_err(jni_error)?;
    let spec = {
        let local = env
            .call_method(
                &builder,
                "build",
                "()Landroid/security/keystore/KeyGenParameterSpec;",
                &[],
            )
            .map_err(jni_error)?
            .l()
            .map_err(jni_error)?;
        keep!(env, local)?
    };
    env.call_method(
        &generator,
        "init",
        "(Ljava/security/spec/AlgorithmParameterSpec;)V",
        &[JValue::Object(&spec)],
    )
    .map_err(jni_error)?;
    env.call_method(&generator, "generateKey", "()Ljavax/crypto/SecretKey;", &[])
        .map_err(jni_error)?;
    Ok(())
}

fn key_store(env: &mut JNIEnv) -> Result<GlobalRef, String> {
    let class = keep!(
        env,
        env.find_class("java/security/KeyStore")
            .map_err(jni_error)?
    )?;
    let name = global_string(env, "AndroidKeyStore")?;
    let store = env
        .call_static_method(
            &class,
            "getInstance",
            "(Ljava/lang/String;)Ljava/security/KeyStore;",
            &[JValue::Object(&name)],
        )
        .map_err(jni_error)?
        .l()
        .map_err(jni_error)?;
    env.call_method(
        &store,
        "load",
        "(Ljava/security/KeyStore$LoadStoreParameter;)V",
        &[JValue::Object(&JObject::null())],
    )
    .map_err(jni_error)?;
    keep!(env, store)
}

fn secret_key(env: &mut JNIEnv) -> Result<GlobalRef, String> {
    let store = key_store(env)?;
    let alias = global_string(env, ALIAS)?;
    let key = env
        .call_method(
            &store,
            "getKey",
            "(Ljava/lang/String;[C)Ljava/security/Key;",
            &[JValue::Object(&alias), JValue::Object(&JObject::null())],
        )
        .map_err(jni_error)?
        .l()
        .map_err(jni_error)?;
    keep!(env, key)
}

fn string_array(env: &mut JNIEnv, value: &GlobalRef) -> Result<GlobalRef, String> {
    let array = env
        .new_object_array(1, "java/lang/String", value)
        .map_err(jni_error)?;
    keep!(env, array)
}

fn global_string(env: &mut JNIEnv, value: &str) -> Result<GlobalRef, String> {
    let local = env.new_string(value).map_err(jni_error)?;
    keep!(env, local)
}

fn promote(env: &JNIEnv, raw: jni::sys::jobject) -> Result<GlobalRef, String> {
    let object = unsafe { JObject::from_raw(raw) };
    env.new_global_ref(&object).map_err(jni_error)
}

fn jni_error(error: impl std::fmt::Display) -> String {
    format!("locked|{error}")
}

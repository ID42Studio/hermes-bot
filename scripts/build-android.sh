#!/usr/bin/env bash
# Build a sideloadable arm64 debug APK.
#
# The native library is compiled with Cargo's release profile (`strip = true`
# in Cargo.toml). Gradle then stores lib/*.so and resources.arsc uncompressed
# and 16 KB-aligns them. Do not unzip or `zip -u` the result: Deflate on the
# .so, or a compressed resources.arsc, makes Android 13 fail install with
# INSTALL_FAILED_INVALID_APK (Failed to extract native libraries, res=-2).
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${ANDROID_HOME:-}" || ! -d "$ANDROID_HOME" ]]; then
  echo "ANDROID_HOME is missing. Install the command-line tools, then:" >&2
  echo "  sdkmanager --install \"platform-tools\" \"platforms;android-37.0\" \"build-tools;35.0.0\" \"ndk;27.2.12479018\"" >&2
  echo "  export ANDROID_HOME=\$HOME/android-sdk" >&2
  echo "  export NDK_HOME=\$ANDROID_HOME/ndk/27.2.12479018" >&2
  exit 1
fi

if [[ -z "${NDK_HOME:-}" || ! -d "$NDK_HOME" ]]; then
  echo "NDK_HOME is missing. Point it at the NDK directory inside ANDROID_HOME." >&2
  exit 1
fi

BUILD_TOOLS="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"
AAPT="$BUILD_TOOLS/aapt"
if [[ ! -x "$ZIPALIGN" || ! -x "$APKSIGNER" || ! -x "$AAPT" ]]; then
  echo "zipalign, apksigner, and aapt were not found in $BUILD_TOOLS" >&2
  exit 1
fi

# Gradle signs debug builds with the SDK's auto-generated debug keystore
# (~/.android/debug.keystore). This repository does not contain a keystore.
# Set HERMES_ANDROID_RELEASE_KEYSTORE=1, plus the four ANDROID_KEY* variables,
# to re-sign the APK with the release key. That path fails if any value is missing.

# arm64 only, unless HERMES_ANDROID_TARGETS lists more Tauri target names.
read -r -a TARGETS <<< "${HERMES_ANDROID_TARGETS:-aarch64}"
rustup target add aarch64-linux-android

if [[ ! -d src-tauri/gen/android ]]; then
  npm run tauri -- android init
fi

npm run tauri -- android build --apk --debug --target "${TARGETS[@]}"

APK="$(find src-tauri/gen/android/app/build/outputs/apk -name '*.apk' \
  ! -name '*unaligned*' ! -name '*unsigned*' -printf '%T@ %p\n' \
  | sort -nr | head -1 | cut -d' ' -f2-)"
if [[ -z "$APK" || ! -f "$APK" ]]; then
  echo "Gradle did not produce an APK." >&2
  exit 1
fi

# Refuse a hand-repacked archive before we trust zipalign.
bad="$(unzip -lv "$APK" | awk '
  $NF == "resources.arsc" || $NF ~ /^lib\/.+\.so$/ {
    if ($2 != "Stored") print $2, $NF
  }')"
if [[ -n "$bad" ]]; then
  echo "APK has compressed native libraries or resources.arsc (must be Stored):" >&2
  echo "$bad" >&2
  exit 1
fi

if ! "$ZIPALIGN" -c -P 16 4 "$APK"; then
  echo "Gradle APK is not 16 KB aligned; realigning without recompressing." >&2
  aligned="${APK}.aligned"
  "$ZIPALIGN" -f -P 16 4 "$APK" "$aligned"
  signed="${APK}.signed"
  # The SDK creates this file with its default debug alias and password.
  debug_ks="${HOME}/.android/debug.keystore"
  if [[ ! -f "$debug_ks" ]]; then
    echo "Gradle did not create $debug_ks, so the realigned APK cannot be signed." >&2
    exit 1
  fi
  "$APKSIGNER" sign \
    --ks "$debug_ks" \
    --ks-pass pass:android \
    --key-pass pass:android \
    --out "$signed" \
    "$aligned"
  mv "$signed" "$APK"
  rm -f "$aligned" "${signed}.idsig"
fi

echo "Checking alignment (zipalign -c -P 16 -v 4):"
"$ZIPALIGN" -c -P 16 -v 4 "$APK"
if [[ "${HERMES_ANDROID_RELEASE_KEYSTORE:-}" == "1" ]]; then
  ./scripts/sign-android-release.sh "$APK"
else
  echo "Checking signature:"
  verify="$("$APKSIGNER" verify --verbose "$APK")"
  printf '%s\n' "$verify"
  grep -q "Verified using v2 scheme (APK Signature Scheme v2): true" <<<"$verify"
  echo "Signed with the auto-generated debug key. Tag builds re-sign with the release key."
fi

version="$(node -p "require('./package.json').version")"
props="src-tauri/gen/android/app/tauri.properties"
if [[ ! -f "$props" ]]; then
  echo "Android versionName was not generated. Missing ${props}." >&2
  echo "The Tauri CLI writes tauri.android.versionName from tauri.conf.json during the APK build." >&2
  exit 1
fi
props_version="$(grep -E '^tauri\.android\.versionName=' "$props" | head -1 | cut -d= -f2- | tr -d '[:space:]')"
apk_version="$(
  "$AAPT" dump badging "$APK" |
    sed -n "s/.*versionName='\([^']*\)'.*/\1/p" |
    head -1
)"
if [[ -z "$props_version" || -z "$apk_version" || "$props_version" != "$version" || "$apk_version" != "$version" ]]; then
  echo "Android versionName does not match package.json ${version}." >&2
  echo "  tauri.properties tauri.android.versionName: ${props_version:-missing}" >&2
  echo "  APK versionName: ${apk_version:-missing}" >&2
  echo "  package.json: ${version}" >&2
  exit 1
fi
echo "Android versionName: $apk_version"

mkdir -p artifacts
dest="artifacts/hermes-bot-${version}-debug.apk"
cp -f "$APK" "$dest"
echo "APK: $APK"
echo "Copy: $dest"

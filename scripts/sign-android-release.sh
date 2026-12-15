#!/usr/bin/env bash
# Sign an already built APK with the release keystore.
#
# Tag and manual release builds must call this. It does not fall back to the
# debug key. A missing value fails the build before anything is published.
#
# Required environment:
#   ANDROID_KEYSTORE_BASE64     base64 of the keystore file
#   ANDROID_KEYSTORE_PASSWORD   store password
#   ANDROID_KEY_ALIAS           key alias
#   ANDROID_KEY_PASSWORD        key password
#   ANDROID_HOME                Android SDK that contains build-tools/35.0.0
set -euo pipefail

if [[ $# -ne 1 || -z "${1:-}" ]]; then
  echo "Usage: sign-android-release.sh <apk>" >&2
  exit 1
fi

apk="$1"
required=(
  ANDROID_KEYSTORE_BASE64
  ANDROID_KEYSTORE_PASSWORD
  ANDROID_KEY_ALIAS
  ANDROID_KEY_PASSWORD
)
missing=()
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    missing+=("$name")
  fi
done
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "::error title=Android release signing::Tag builds sign the APK with the release keystore and do not fall back to the debug key. Missing: ${missing[*]}."
  echo "Android release signing needs all of: ${required[*]}." >&2
  echo "Missing: ${missing[*]}." >&2
  echo "Set those GitHub Actions secrets. A pull request build does not use them." >&2
  exit 1
fi

if [[ ! -f "$apk" ]]; then
  echo "APK not found: $apk" >&2
  exit 1
fi

if [[ -z "${ANDROID_HOME:-}" || ! -d "$ANDROID_HOME" ]]; then
  echo "ANDROID_HOME is missing, so the release APK cannot be signed." >&2
  exit 1
fi

build_tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
apksigner="$build_tools/apksigner"
if [[ ! -x "$apksigner" ]]; then
  echo "apksigner was not found in $build_tools" >&2
  exit 1
fi

release_ks="$(mktemp)"
chmod 600 "$release_ks"
cleanup() {
  rm -f "$release_ks"
}
trap cleanup EXIT

if ! printf '%s' "$ANDROID_KEYSTORE_BASE64" | tr -d '[:space:]' | base64 -d >"$release_ks"; then
  echo "ANDROID_KEYSTORE_BASE64 is not valid base64." >&2
  exit 1
fi
if [[ ! -s "$release_ks" ]]; then
  echo "ANDROID_KEYSTORE_BASE64 decoded to an empty keystore." >&2
  exit 1
fi

echo "Signing $(basename "$apk") with the release keystore."
signed="${apk}.release-signed"
"$apksigner" sign \
  --ks "$release_ks" \
  --ks-key-alias "$ANDROID_KEY_ALIAS" \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --key-pass env:ANDROID_KEY_PASSWORD \
  --out "$signed" \
  "$apk"
mv "$signed" "$apk"
rm -f "${signed}.idsig" "${apk}.idsig"

echo "Checking signature:"
verify="$("$apksigner" verify --verbose "$apk")"
printf '%s\n' "$verify"
grep -q "Verified using v2 scheme (APK Signature Scheme v2): true" <<<"$verify"
digest="$("$apksigner" verify --print-certs "$apk" | awk -F': ' '/certificate SHA-256 digest/{print $2; exit}')"
echo "Release certificate SHA-256: ${digest:-unknown}"
echo "Devices that already trust a different certificate need one uninstall before this APK will install. Later builds signed with this key update in place."

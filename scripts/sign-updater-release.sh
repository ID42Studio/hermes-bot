#!/usr/bin/env bash
# Sign the release files the updater installs and write latest.json next to them.
#
# The release job runs this on the renamed files in release-assets/ for Linux
# and Windows. attach-macos runs it again for the macOS .app archive with
# --merge, so the published latest.json gains the macOS entry.
#
# Required environment (docs/RELEASING.md, "Automatic updates"):
#   TAURI_SIGNING_PRIVATE_KEY           the private key text
#   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  its password
#   TAURI_UPDATER_PUBKEY                the public key the apps were built with
#   GITHUB_REPOSITORY                   owner/name, for the download URLs
set -euo pipefail

usage() {
  echo "Usage: sign-updater-release.sh <assets-dir> <version> <tag> [--merge published-latest.json]" >&2
}

if [[ $# -ne 3 && $# -ne 5 ]]; then
  usage
  exit 1
fi

assets="$1"
version="$2"
tag="$3"
merge=()
if [[ $# -eq 5 ]]; then
  if [[ "$4" != "--merge" ]]; then
    usage
    exit 1
  fi
  merge=(--merge "$5")
fi

missing=()
for name in TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD TAURI_UPDATER_PUBKEY GITHUB_REPOSITORY; do
  if [[ -z "${!name:-}" ]]; then
    missing+=("$name")
  fi
done
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "Missing: ${missing[*]}" >&2
  exit 1
fi

shopt -s nullglob
files=()
for pattern in "*.deb" "*.AppImage" "*.rpm" "*-setup.exe" "*.msi" "*.app.tar.gz"; do
  # The unquoted pattern is the glob; the directory is quoted.
  # shellcheck disable=SC2206
  files+=("$assets"/$pattern)
done
if [[ ${#files[@]} -eq 0 ]]; then
  echo "No files for the updater in ${assets}." >&2
  exit 1
fi

# A secret pasted from a Windows editor or a terminal often ends in "\r\n" or a
# space. The CLI then fails with "Invalid symbol 61, offset 346". The key is
# one base64 line, so all whitespace goes; the password loses only a trailing
# line break.
TAURI_SIGNING_PRIVATE_KEY="$(printf '%s' "$TAURI_SIGNING_PRIVATE_KEY" | tr -d '[:space:]')"
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD%$'\n'}"
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD%$'\r'}"
export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD

# The signature records the version, and the app refuses an update whose
# latest.json names another one (requireSignedVersion in tauri.conf.json).
unset TAURI_SIGNING_PRIVATE_KEY_PATH
for file in "${files[@]}"; do
  npx --no-install tauri signer sign --app-version "$version" "$file" >/dev/null
  echo "Signed $(basename "$file")"
done

# Checks every signature against TAURI_UPDATER_PUBKEY before writing the manifest.
node scripts/updater-manifest.mjs "$assets" \
  --version "$version" \
  --tag "$tag" \
  --repo "$GITHUB_REPOSITORY" \
  ${merge[@]+"${merge[@]}"}

#!/usr/bin/env bash
# Create or update the GitHub Release for a version tag and upload installers.
# macOS calls this with --upload-only after the other platforms are already published.
set -euo pipefail

usage() {
  echo "Usage: publish-github-release.sh <tag> <assets-dir> [--upload-only]" >&2
}

if [[ $# -lt 2 ]]; then
  usage
  exit 1
fi

tag="$1"
assets="$2"
upload_only=0
shift 2
for arg in "$@"; do
  case "$arg" in
    --upload-only) upload_only=1 ;;
    *)
      echo "Unknown argument: $arg" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$ ]]; then
  echo "Refusing to publish ${tag}. Expected a version tag like v0.4.8." >&2
  exit 1
fi

if [[ ! -d "$assets" ]]; then
  echo "Release assets directory ${assets} does not exist." >&2
  exit 1
fi

shopt -s nullglob
files=("$assets"/*)
if [[ ${#files[@]} -eq 0 ]]; then
  echo "No release files in ${assets}." >&2
  exit 1
fi

prerelease=0
if [[ "${RELEASE_PRERELEASE:-}" == "true" || "$tag" == *-* ]]; then
  prerelease=1
fi

echo "Release ${tag} files:"
for file in "${files[@]}"; do
  echo "  $(basename "$file")"
done

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### ${tag}"
    echo
    for file in "${files[@]}"; do
      echo "- \`$(basename "$file")\`"
    done
  } >>"$GITHUB_STEP_SUMMARY"
fi

if [[ "$upload_only" -eq 0 ]]; then
  if ! command -v gh >/dev/null 2>&1; then
    echo "gh is not installed, so the release cannot be published." >&2
    exit 1
  fi
  if [[ -z "${GH_TOKEN:-${GITHUB_TOKEN:-}}" ]]; then
    echo "GH_TOKEN is not set. The release job needs contents: write." >&2
    exit 1
  fi
  if [[ -z "${GITHUB_REPOSITORY:-}" ]]; then
    echo "GITHUB_REPOSITORY is not set." >&2
    exit 1
  fi
  export GH_TOKEN="${GH_TOKEN:-$GITHUB_TOKEN}"
  export GH_REPO="$GITHUB_REPOSITORY"

  notes="$(mktemp)"
  trap 'rm -f "$notes"' EXIT
  wrote_notes=0
  for attempt in 1 2 3 4 5; do
    if gh api --method POST "repos/${GITHUB_REPOSITORY}/releases/generate-notes" \
      -f tag_name="$tag" --jq .body >"$notes"; then
      wrote_notes=1
      break
    fi
    echo "Generating release notes failed (attempt ${attempt})." >&2
    sleep $((attempt * 2))
  done
  notes_text="$(tr -d '[:space:]' <"$notes")"
  if [[ "$wrote_notes" -ne 1 || ! -s "$notes" || "$notes_text" == "null" ]]; then
    echo "Could not generate release notes for ${tag} from commits and pull requests since the previous tag." >&2
    exit 1
  fi
  cat >>"$notes" <<'EOF'

---

Installers are named `hermes-bot-<version>-<os>-<arch>`. Linux (`.deb`, AppImage, `.rpm`), Windows (`.exe`, `.msi`), and Android (`.apk`) are published together. The macOS `.dmg` is attached when that build finishes. A missing macOS runner does not remove the other files. The Android APK is signed with the release key. A phone that already trusts a different certificate must be uninstalled once; later releases signed with this key update in place.
EOF

  title="Hermes Bot ${tag}"
  # --verify-tag refuses to create a tag. Without it, gh would tag the default branch.
  create_args=(release create "$tag" --title "$title" --notes-file "$notes" --verify-tag)
  if [[ "$prerelease" -eq 1 ]]; then
    create_args+=(--prerelease)
  fi
  create_args+=("${files[@]}")

  if gh release view "$tag" >/dev/null 2>&1; then
    edit_args=(release edit "$tag" --title "$title" --notes-file "$notes" --verify-tag)
    if [[ "$prerelease" -eq 1 ]]; then
      edit_args+=(--prerelease)
    fi
    gh "${edit_args[@]}"
    gh release upload "$tag" "${files[@]}" --clobber
  else
    created=0
    for attempt in 1 2 3 4 5; do
      if gh "${create_args[@]}"; then
        created=1
        break
      fi
      if gh release view "$tag" >/dev/null 2>&1; then
        gh release upload "$tag" "${files[@]}" --clobber
        created=1
        break
      fi
      echo "Creating the release failed (attempt ${attempt})." >&2
      sleep $((attempt * 2))
    done
    if [[ "$created" -ne 1 ]]; then
      echo "Could not create the GitHub Release for ${tag}." >&2
      exit 1
    fi
  fi
else
  if ! command -v gh >/dev/null 2>&1; then
    echo "gh is not installed, so the macOS installer cannot be attached." >&2
    exit 1
  fi
  if [[ -z "${GH_TOKEN:-${GITHUB_TOKEN:-}}" ]]; then
    echo "GH_TOKEN is not set. The macOS attach job needs contents: write." >&2
    exit 1
  fi
  export GH_TOKEN="${GH_TOKEN:-$GITHUB_TOKEN}"
  if [[ -n "${GITHUB_REPOSITORY:-}" ]]; then
    export GH_REPO="$GITHUB_REPOSITORY"
  fi
  if ! gh release view "$tag" >/dev/null 2>&1; then
    echo "Release ${tag} does not exist yet, so the macOS installer cannot be attached." >&2
    exit 1
  fi
  gh release upload "$tag" "${files[@]}" --clobber
fi

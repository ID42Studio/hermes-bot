#!/usr/bin/env bash
# Build the Linux .deb and, when FUSE packaging succeeds, the AppImage.
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri -- build --bundles deb,appimage
echo "deb: src-tauri/target/release/bundle/deb/"
echo "appimage: src-tauri/target/release/bundle/appimage/"

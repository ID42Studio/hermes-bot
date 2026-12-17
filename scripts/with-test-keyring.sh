#!/usr/bin/env bash
# Run a command in a private D-Bus session with an unlocked GNOME keyring, so
# the Secret Service the app writes to on Linux is the real one, not a mock.
# CI wraps this in xvfb-run for the display:
#
#   xvfb-run -a scripts/with-test-keyring.sh node scripts/smoke-installed-app.mjs /usr/bin/hermes-bot
set -euo pipefail

if [[ -z "${HERMES_KEYRING_SESSION:-}" ]]; then
  export HERMES_KEYRING_SESSION=1
  exec dbus-run-session -- "$0" "$@"
fi

# A throwaway home keeps the runner's own keyrings out of the test.
export HOME="$(mktemp -d)"
export XDG_DATA_HOME="$HOME/.local/share"
mkdir -p "$XDG_DATA_HOME/keyrings"
# --unlock with a password on stdin creates and unlocks the "login" collection,
# which the Secret Service then serves as the default.
printf 'hermes-smoke' | gnome-keyring-daemon --unlock --components=secrets >/dev/null
gnome-keyring-daemon --start --components=secrets >/dev/null
exec "$@"

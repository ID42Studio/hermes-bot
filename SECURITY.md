# Security policy

## Supported versions

Security fixes land on `main` and ship in the next version.

## Reporting a vulnerability

Please use [GitHub private vulnerability reporting](https://github.com/ID42Studio/hermes-bot/security/advisories/new) for this repository. Do not open a public issue that includes a token, password, session cookie, or key.

We will acknowledge a report and follow up with a fix or an explanation. There is no paid bounty.

## What is not a secret

Release APKs are signed in GitHub Actions from repository secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). Do not commit a keystore or those passwords. Pull request builds use the auto-generated Android debug key and do not receive the secrets. A new signing certificate cannot update an older install until that app is uninstalled once.

The mock gateway accepts user `demo` and password `demo` only on localhost. Tests use dummy values such as `https://user:pw@hermes.example` and `hermes_session_at=abc`. Those are fixtures, not live credentials.

Do not commit `.env` files, VPS keys, gateway passwords, session cookies, or Hermes Cloud access and refresh tokens. Those tokens are stored with the password in the keychain, Keystore, or the private credentials file.

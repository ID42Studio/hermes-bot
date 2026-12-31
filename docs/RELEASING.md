# Cutting a release

GitHub Releases is where installers are downloaded:

<https://github.com/ID42Studio/hermes-bot/releases>

## Bump the version

Set the same version in all of these:

- `package.json` (`version`)
- `src-tauri/tauri.conf.json` (`version`)
- `src-tauri/Cargo.toml` (`[package] version`)

Android `versionName` is not a fourth copy. `src-tauri/gen/android/app/build.gradle.kts` reads `tauri.android.versionName`, and the Tauri CLI writes that from `tauri.conf.json` when it builds the APK. CI checks the tag, those three files, the generated property, and the APK's `versionName`. If they disagree, the build stops before it publishes.

Update `CHANGELOG.md` in the same commit. Each higher semver also raises the Android `versionCode` (for example `0.4.9` becomes `4009`). Android only replaces an install when the version code increases.

## Tag and push

On the commit you want to ship, usually after the version bump is on `main`:

```bash
git tag v0.4.9
git push origin v0.4.9
```

The tag must look like `vX.Y.Z` or `vX.Y.Z-rc.1`. A hyphen marks a prerelease, so it is not listed as the latest stable release. The Windows `.msi` is built for `X.Y.Z` and `X.Y.Z-<number>` (WiX only accepts a numeric fourth field). A tag such as `v0.4.9-rc.1` still publishes the setup `.exe` and the other installers, without an `.msi`.

CI then builds:

| File                                         | What it is                                     |
| -------------------------------------------- | ---------------------------------------------- |
| `hermes-bot-<version>-linux-amd64.deb`       | Debian and Ubuntu                              |
| `hermes-bot-<version>-linux-amd64.AppImage`  | Linux, no package manager                      |
| `hermes-bot-<version>-linux-amd64.rpm`       | Fedora and other RPM distributions             |
| `hermes-bot-<version>-windows-x64-setup.exe` | Windows NSIS setup                             |
| `hermes-bot-<version>-windows-x64.msi`       | Windows MSI                                    |
| `hermes-bot-<version>-android-arm64.apk`     | Android arm64, sideload                        |
| `hermes-bot-<version>-macos-arm64.dmg`       | macOS Apple silicon, when that runner finishes |

When the updater key is set (see [Automatic updates](#automatic-updates)), the release also gets a `.sig` next to each Linux and Windows installer, `hermes-bot-<version>-macos-arm64.app.tar.gz` with its `.sig`, and `latest.json`.

Pull requests run only the `check` job (versions, lint, format, typecheck, tests, `cargo fmt`, `clippy`, and `cargo test`). They do not build installers, because macOS minutes cost ten times and Windows minutes twice a Linux minute. A push to `main` builds the same platforms as before (Linux `.deb` and AppImage, Windows setup `.exe`, Android APK, macOS `.app`). The `.rpm`, `.msi`, and `.dmg` are added only when the workflow is publishing a tag. A new push to a pull request cancels that pull request's run that is still going.

## Installed-app smoke test

The Linux, Windows and macOS jobs test the package they just built before uploading it. Linux installs the `.deb` with apt and runs it under Xvfb with a throwaway GNOME keyring (`scripts/with-test-keyring.sh`). Windows runs the setup `.exe` with `/S` and starts the app from `%LOCALAPPDATA%\Hermes Bot`. macOS starts the built `.app`.

`scripts/smoke-installed-app.mjs` starts the mock gateway and launches the app with `HERMES_BOT_SMOKE=<report path>`. The app signs in through `credentials_save`, reads the sign-in back, opens the gateway and waits for `gateway.ready`. Rust then checks that the secret is in the system keychain, not in the private-file fallback, removes the test connection, writes the report and exits. The app gives up after 120 seconds (`HERMES_BOT_SMOKE_TIMEOUT_SECS`) with a failed report. Without `HERMES_BOT_SMOKE` the app skips all of this.

To run it on your machine against an installed app:

```bash
node scripts/smoke-installed-app.mjs /usr/bin/hermes-bot
```

It adds a connection to the mock, makes it active and removes it at the end, so afterwards no connection is active. Run it under a test user, and on Linux inside `xvfb-run -a scripts/with-test-keyring.sh` to keep it off your own keyring.

## macOS

GitHub sometimes has no hosted macOS arm64 runner to hand out. The queued job is then cancelled after about 15 minutes with "The job was not acquired by Runner of type hosted even after multiple attempts". It never started, so it used no macOS minutes. The release is published when Linux, Windows, and Android have succeeded. It does not wait for macOS. If the macOS build finishes later, CI attaches the `.dmg` to the same release.

On a release run, the `retry macos` workflow (`.github/workflows/retry-macos.yml`) re-runs that macOS job, and `attach-macos` after it, when the job was cancelled without ever getting a runner. It stops once the run has three attempts. It does not retry a macOS build that ran and failed. If all three attempts find no runner, the other files stay up and the workflow leaves a warning: open the ci run later and choose **Re-run failed jobs**.

## macOS signing

A release signs the `.app` and `.dmg` with a Developer ID certificate and notarizes both when these repository secrets are all set. A push to `main` never reads them and stays unsigned.

| Secret                       | Value                                                                      |
| ---------------------------- | -------------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | base64 of the exported Developer ID Application `.p12`, one line           |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen when exporting the `.p12`                              |
| `APPLE_API_ISSUER`           | App Store Connect API Issuer ID (a UUID)                                   |
| `APPLE_API_KEY`              | App Store Connect API Key ID (10 characters)                               |
| `APPLE_API_KEY_P8`           | full text of the `AuthKey_<Key ID>.p8` file, including the BEGIN/END lines |

With none of them set, the release publishes an unsigned `.dmg` and the run shows a warning. With only some set, the macOS job fails and names the missing ones. Like any macOS failure, the rest of the release still goes out.

Getting them needs a paid Apple Developer Program membership. Only the Account Holder can create a Developer ID certificate.

1. In Xcode, Settings → Accounts → Manage Certificates → **+** → **Developer ID Application**. Or create it at developer.apple.com → Certificates with a signing request from Keychain Access.
2. In Keychain Access, under My Certificates, export "Developer ID Application: …" with its private key as a `.p12` and set a password. Encode it with `base64 < cert.p12 | tr -d '\n'`.
3. In App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys, generate a key with the Developer role. Download the `.p8` (Apple lets you download it only once) and note the Key ID and the Issuer ID shown above the list.
4. Add the five secrets in GitHub (Settings → Secrets and variables → Actions → New repository secret). Delete the local `.p12` and `.p8` copies once they are stored somewhere safe.

The next tag is then signed. Check that run's macOS job: "Notarize the disk image" should end with `source=Notarized Developer ID`. After that, update the Gatekeeper steps under Install in all three READMEs.

## Automatic updates

The desktop app (Linux, Windows and macOS) looks for a new version 20 seconds after it opens and then every six hours. When there is one, a card in the sidebar offers **Update**, **What's new** and **Later** (hides that version for a day). **Update** downloads the file, checks its signature, installs it and offers **Restart now**. About Hermes Bot has an **Updates** row with a **Check for updates** button. A check that fails, for example offline, says so only in About. The Android app checks at the same times. It reads the version from `latest.json` (`src-tauri/src/latest_release.rs`), and its **Download** opens the APK of that release in the browser, so the APK keeps the name in the table above. A release without `latest.json` is not announced on Android. The person installs the file, and Android checks that its signing key matches the installed app.

The app reads `https://github.com/ID42Studio/hermes-bot/releases/latest/download/latest.json`. GitHub serves that file from the newest stable release, so a prerelease (`vX.Y.Z-rc.1`) is never offered. The app installs the same kind of package it was installed from:

| Installed from       | Update                                                                           |
| -------------------- | -------------------------------------------------------------------------------- |
| AppImage             | The AppImage file is replaced. No password.                                      |
| `.deb` / `.rpm`      | `pkexec dpkg -i` / `pkexec rpm -U`, so Linux asks for the admin password.        |
| Windows setup `.exe` | The setup runs in passive mode (progress bar, no questions) and reopens the app. |
| Windows `.msi`       | `msiexec` in passive mode.                                                       |
| macOS `.dmg`         | The `.app` is replaced from `hermes-bot-<version>-macos-arm64.app.tar.gz`.       |

### How the release signs updates

Every update is signed with a minisign key, and the app refuses a file whose signature does not match the public key it was built with. The signature also names the version, so a `latest.json` that announces another version than the one signed is refused too (`requireSignedVersion`).

- The build jobs (Linux, Windows, macOS) read only the public key, a repository **variable**. `scripts/updater-signing.mjs config` adds it to the build with `--config`. `tauri.conf.json` keeps it empty, so `tauri dev`, local builds and pushes to `main` have no updater.
- The `release` job signs the renamed Linux and Windows files with the private key (`scripts/sign-updater-release.sh`), checks every signature against the public key, and writes `latest.json`. A key that does not match the variable stops the release before anything is published.
- `attach-macos` signs the `.app.tar.gz`, downloads the published `latest.json` and adds the macOS entries. Until then, Linux and Windows are already offered the update and macOS is not.

`release` and `attach-macos` decide like the Apple check does:

| Settings set | Result                                                              |
| ------------ | ------------------------------------------------------------------- |
| All three    | Signed updates and `latest.json`.                                   |
| None         | The release is published without automatic updates, with a warning. |
| Only some    | The job fails and names what is missing. Nothing is published.      |

### One-time setup

1. On a trusted computer, in a checkout of this repository after `npm ci`, generate the key. It asks for a password: use a long one.

   ```bash
   npx tauri signer generate -w ~/.tauri/hermes-bot-updater.key
   ```

   This writes `~/.tauri/hermes-bot-updater.key` (private) and `~/.tauri/hermes-bot-updater.key.pub` (public).

2. In GitHub, open the repository's **Settings → Secrets and variables → Actions**.
3. On the **Secrets** tab, choose **New repository secret** twice. (Secrets of the `release` environment work too: both jobs that sign use that environment.)
   - `TAURI_SIGNING_PRIVATE_KEY`: the whole content of the private key file. Print it with `cat ~/.tauri/hermes-bot-updater.key` and paste it as one line.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password from step 1.
4. On the **Variables** tab, choose **New repository variable**:
   - `TAURI_UPDATER_PUBKEY`: the content of `~/.tauri/hermes-bot-updater.key.pub`, one line of base64 and nothing else. The file has no final newline, so zsh prints a `%` after `cat`; do not copy it. `cat ~/.tauri/hermes-bot-updater.key.pub; echo` avoids the mark. The release stops if the variable holds anything that is not base64, because the app's updater refuses such a key and could never install an update (v0.16.0 and v0.16.1 shipped with a `%` after the key).
5. Keep a copy of the private key file and the password in a password manager. Then delete the local key file.

The next tag is then signed. In that run, the release job's "Sign the updater files and write latest.json" step should end with `Wrote release-assets/latest.json for …`, and the release should list `latest.json`. Check what installed apps will read:

```bash
curl -sL https://github.com/ID42Studio/hermes-bot/releases/latest/download/latest.json
```

Apps installed from a release without the updater (v0.15.0 and earlier) cannot update themselves. They need one manual install of the first release that has it. From then on, updates arrive in the app.

### Keep the key safe

- **Lost key or password.** Installed apps only accept updates signed with the key they were built with. A new key means every user installs the next version by hand once. That is why the copy in step 5 matters.
- **Leaked key.** Someone who also controls a download location could sign a fake update. Generate a new key, replace the two secrets and the variable, and publish a release. Apps built with the old key still trust it, so say in the release notes that users should install that release by hand.
- Do not commit the key, and do not paste it into an issue, a pull request or a chat.

Building a tag made before this change again (Actions → **ci** → **Run workflow**) while the updater settings are set fails, because that commit does not have the signing scripts. Remove the variable for that run, or build a newer tag.

## Build the same tag again

Actions → **ci** → **Run workflow** → enter an existing tag, such as `v0.4.8`. Run it from `main` so the workflow knows how to publish. The tag's commit is what gets built, and that commit must contain these release scripts. Files already on the release are replaced. Notes are regenerated from pull requests and commits since the previous tag.

## Android signing

The APK is the same arm64 debug build CI already produces (`scripts/build-android.sh`). Do not re-zip it. Native libraries and `resources.arsc` stay uncompressed.

A push to `main` signs that APK with the Android SDK's auto-generated debug key (`~/.android/debug.keystore`). Those jobs do not read signing secrets, and they succeed when the secrets are unset. No keystore is committed.

A tag push, and a manual release run (Actions → **ci** → **Run workflow**), re-sign the published APK with a release keystore. The release job fails before it publishes if any of these repository secrets is missing:

- `ANDROID_KEYSTORE_BASE64` (base64 of the keystore file, one line)
- `ANDROID_KEYSTORE_PASSWORD` (store password)
- `ANDROID_KEY_ALIAS` (key alias)
- `ANDROID_KEY_PASSWORD` (key password)

Generate the keystore on a trusted machine. Do not commit the file or the passwords:

```bash
keytool -genkeypair -v \
  -keystore release.keystore \
  -alias hermes-bot \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

`keytool` prompts for the store password and the key password. Encode the file with no line breaks:

```bash
# Linux
base64 -w0 release.keystore
# macOS
base64 < release.keystore | tr -d '\n'
```

Store that text and the two passwords as the secrets above. The alias is the `-alias` value.

This is not a Play Store key. Android refuses an update when the certificate changes (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). Phones that installed a build signed with an older key need a one-time uninstall. Later releases signed with this same key update in place.

To sign a local APK the same way, export the four variables and run `HERMES_ANDROID_RELEASE_KEYSTORE=1 ./scripts/build-android.sh`. Without that variable the script keeps the debug key and ignores the four variables.

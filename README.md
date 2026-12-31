[English](README.md) · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Hermes Bot" width="88">
</p>

<h1 align="center">Hermes Bot</h1>

<p align="center"><strong>Talk with your bots.</strong></p>

<p align="center">
  <a href="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml"><img src="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/github/v/release/ID42Studio/hermes-bot?display_name=tag" alt="Latest release"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/badge/Linux%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Android-2a3cc7" alt="Linux, Windows, macOS, and Android"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <img src="docs/readme/hero.png" alt="Desktop chat with Hermes. The sidebar lists bots and a Planning room. The thread shows a table, code, and an HTML preview the bot wrote." width="960">
</p>

<p align="center"><em>Desktop chat against the local demo gateway. The header is the window title bar.</em></p>

A quiet desktop and Android client for a [Hermes Agent](https://github.com/NousResearch/hermes-agent) gateway you already run. One chat, an avatar that moves while the bot works, and a short line that says what it is doing. The rest stays one click away.

## Contents

- [What it is](#what-it-is)
- [Concepts](#concepts)
- [Features](#features)
- [Download](#download)
- [Install](#install)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Languages](#languages)
- [Contributing](#contributing)
- [License](#license)

## What it is

Hermes Agent is the self-hosted agent. Its gateway (the Hermes Webapp) holds the bots, their memory, and their tools. Hermes Bot is the client for that gateway. The agent, the model, and the sandbox stay on the server.

The installed app signs in with the gateway username and password, or with Hermes Cloud by pasting a dashboard address and finishing native sign-in in the system browser. It then asks for a one-time websocket ticket and speaks `hermes-gateway-v1` on `/api/ws`. Login and the ticket mint run in the Rust process, with no `Origin` header, because the Webapp refuses a cookie written from the webview's origin. The ticket stays out of the URL and out of logs. A Cloud session sends `Authorization: Bearer` when it mints that ticket.

The screen is meant to stay quiet. You talk to one bot in a continuous chat. While a reply is in progress the avatar hops, and a few words name the step ("Thinking", "Writing a file", "Working on it"). Model, skills, schedules, files, and search open from the header or from Edit bot.

## Concepts

Five words show up across the app. They mean different things.

| Word           | What it is                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Host**       | The Hermes install you sign in to: an address plus a username and password, or a Hermes Cloud dashboard.                                                                            |
| **Gateway**    | One Hermes Agent gateway on that host. A host can list several (Settings > Gateways in Hermes Desktop). One is open at a time, and the others are reached through the host's relay. |
| **Connection** | A host saved on this device, with its own sign-in. Several can be saved; switching restarts the app on the other host.                                                              |
| **Bot**        | A Hermes profile on the open gateway: its own chat, persona, model, skills, tools, connectors, logins and MCP servers.                                                              |
| **Room**       | A shared thread for two to six bots, when the gateway offers the `groups` methods.                                                                                                  |

The account footer names the open connection or gateway. The account menu lists the other gateways of the host and the other saved connections.

## Features

**In the conversation**

- One continuous Bot Chat per profile. The history stays with that bot.
- The thread follows the latest message until you scroll away.
- Rooms, when the gateway advertises the `groups` methods. A room is a shared thread for two to six bots. Its settings add and remove bots, invite one from another gateway of the host, and choose who answers a message with no @.
- Approvals and clarifying questions, answered in the thread. A secret, a saved login, a password-manager unlock, and a verification code open in a secure window.
- Replies, file attachments, and slash commands.
- Voice input: tap the mic, speak, and the gateway's own speech-to-text puts the words in the message field to review before sending. Needs a Hermes Agent with `/api/audio/transcribe` and an STT provider set on the gateway.
- Read aloud: the speaker under a reply reads it with the bot's own voice (`/api/audio/speak`, the TTS provider set on the gateway). Talk hands-free (the wave button) listens until you pause, sends what you said, reads the reply, and listens again. Two quiet turns or × end it.
- While a turn is running: Steer the reply, Queue, or Stop and send.

**While it works**

- A procedural avatar, the same shape on every device, with no letter. It moves while that bot is busy.
- A status line under the latest message: the avatar plus a short phrase. The line is not part of the transcript.
- After eight seconds, or a second step, the phrase becomes "Working on it". After twenty seconds it adds the elapsed time. "Stopped by you" leaves after three seconds.

**When you open it**

- Per-chat model, reasoning, and Fast mode.
- Edit bot, per bot: profile and color, tools (actions, the provider each one uses, and skills), model and persona, and an Access tab with the bot's connectors, saved logins, keys and MCP servers. An action that is on but missing its key says so and opens Keys.
- A side panel with Activity (live work, editable schedules), Library (files) and Memory, where you read, edit and delete what the bot remembers. Past chats are there too, with the runs of scheduled tasks in one closed group.
- Previews for PDF, HTML, and other files the bot produces. HTML is served from its own origin so its scripts can run.
- Search in the open chat, and a Needs you list for approvals, questions, secrets, and failed schedules.
- System notifications, which Settings can turn off.
- Light, dark, or match the system. English, Brazilian Portuguese, Spanish, French, German, Russian, Japanese, and Simplified and Traditional Chinese.
- A tray icon (desktop) that shows the busiest bot's avatar while it works, and a Recent bots menu with each bot's state.
- About Hermes Bot, a section of Settings, with the app version, the platform, the gateway version and a "Copy details" report for issues. The About row in Settings says when a new version is waiting.
- Automatic updates on the desktop. A card in the sidebar offers a new version, and Settings > About Hermes Bot has Check for updates. On Android the same card downloads the new APK, and you confirm the install.
- Settings > Open in Hermes opens the gateway's own web pages for plugins, messaging, safety policy, server settings and backup.

**Gateways and connections**

- Every gateway registered on the host shows up after one sign-in. The account menu and Settings switch between them. If a reply is still running, the app asks first.
- Coming back to a gateway marks the chats and rooms that moved while another one was open.
- Saved connections to other hosts, each with its own sign-in. Settings > Account and connections renames, recolors, disconnects or removes them.
- Settings > Model and gateways saves the provider key and the main model on the gateway. The app does not keep the key.

**What a bot can reach**

- Connectors: hosted apps such as Gmail, Google Calendar and Notion. Signing in opens the system browser, and the account stays on the gateway.
- Passwords & Logins: the bot signs in to sites for you. Passwords stay encrypted on the gateway and are never sent back to the app. Password managers on the gateway (1Password, Bitwarden) can be unlocked and turned on or off.
- Keys: the API keys that the bot's actions read (Brave Search, Browserbase, ElevenLabs and others), and custom keys for its own scripts, skills and MCP servers. A value goes to the gateway's `.env` for that bot and never comes back to the app.
- MCP servers: local (a command line) or remote (a URL, with a token or OAuth). Saving tests the server and lists its tools.

**Keys**

| Key                     | Action                                                |
| ----------------------- | ----------------------------------------------------- |
| Ctrl or Cmd + K         | Go to a bot, room or gateway                          |
| Ctrl or Cmd + 1 to 9    | Open one of the first nine bots                       |
| Ctrl or Cmd + N         | New conversation with the open bot                    |
| Enter, Shift + Enter    | Send, new line                                        |
| Ctrl or Cmd + F         | Search the open chat                                  |
| Ctrl or Cmd + Shift + T | Activity                                              |
| Ctrl or Cmd + /         | Show every shortcut                                   |
| Ctrl + Shift + 1 to 9   | Switch to a saved connection or gateway               |
| Escape                  | Close the drawer, the side panel, or the front dialog |

### While the bot works

The avatar and the phrase are the whole indicator. The send button becomes stop.

<p align="center">
  <img src="docs/readme/working.gif" alt="Animation of the working line: the bot avatar sits beside Working on it, and the send button is a stop control." width="960">
</p>

### Sign in and settings

Sign in is the gateway address, a username, and a password. Hermes Cloud is the other choice on the same card: paste the dashboard address and the installed app opens the system browser. Language and the diagnostic log sit under Language and diagnostics. Settings opens on a short list: General, Account and connections, Model and gateways, Bot access, Open in Hermes, and About Hermes Bot. The password, or the Cloud access token and refresh token, is stored on the device. Changing the server or the user asks for the password again. A Cloud session offers Sign in again instead.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/signin.png" alt="Sign in to Hermes: server address, username, password, and a collapsed Language and diagnostics section. The browser preview also offers Use the demo server." width="440">
      <br><em>Sign in. The demo button exists only in the browser preview. The installed app does not show it.</em>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/settings.png" alt="The Settings list: General, Account and connections, Model and gateways, Bot access, Open in Hermes, and About Hermes Bot." width="440">
      <br><em>Settings during a demo session, so the server is the local preview.</em>
    </td>
  </tr>
</table>

Hermes Cloud is the other tab on that card. The address below is a placeholder.

<img src="docs/readme/cloud-signin.png" alt="Sign in to Hermes with Hermes Cloud selected. The dashboard address is https://hermes.example.com, and Language and diagnostics stays collapsed." width="440">

### What a bot can reach

Edit bot > Access gathers everything one bot can use: Connectors, Passwords & Logins, Keys and MCP servers. Each Hermes profile keeps its own, so the tab works on the bot that is open. Changes on it go to the gateway at once; there is nothing to save. Settings has a "Bot access" shortcut to the same tab.

Every row follows one pattern: the name with one status (green working, amber needs a look, red failed, outlined off), at most one action on the row, and the rest in the ⋯ menu, with Remove last.

<img src="docs/readme/access.png" alt="Edit bot in the side panel on the Access tab. Connectors lists Gmail (Connected) with a work account, Google Calendar (Needs sign-in) with a Sign in again button, and Slack (Off) with Turn on." width="340">

### On a phone

The same UI. The header keeps the bot name, the bot list opens from the menu, and the connection is the dot at the right. Android draws this inside the system status and navigation bars.

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/readme/mobile-light.png" alt="Phone layout in light mode, with the bot name in the header and a table, code and files in the chat." width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-dark.png" alt="The same phone layout in dark mode." width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-drawer.png" alt="Phone bot list with Hermes, Pesquisa, and a Planning room." width="220"></td>
  </tr>
</table>

More captures of tasks, files, rooms, and dialogs live in [`docs/screenshots/`](docs/screenshots/).

## Download

Current installers are on the [latest release](https://github.com/ID42Studio/hermes-bot/releases/latest). Files are named `hermes-bot-<version>-<os>-<arch>`.

| Platform                    | File                                         |
| --------------------------- | -------------------------------------------- |
| Linux, Debian and Ubuntu    | `hermes-bot-<version>-linux-amd64.deb`       |
| Linux, no package manager   | `hermes-bot-<version>-linux-amd64.AppImage`  |
| Linux, Fedora and other RPM | `hermes-bot-<version>-linux-amd64.rpm`       |
| Windows setup               | `hermes-bot-<version>-windows-x64-setup.exe` |
| Windows installer package   | `hermes-bot-<version>-windows-x64.msi`       |
| Android, arm64              | `hermes-bot-<version>-android-arm64.apk`     |
| macOS, Apple silicon        | `hermes-bot-<version>-macos-arm64.dmg`       |

The macOS disk image is attached when that build finishes. A missing macOS runner leaves the other files in place. Published builds are amd64 on Linux, x64 on Windows, arm64 on Android, and Apple silicon on macOS.

## Install

**Debian and Ubuntu.** `apt` pulls the WebKit and GTK libraries the package depends on:

```bash
sudo apt install ./hermes-bot-<version>-linux-amd64.deb
hermes-bot
```

`sudo dpkg -i` the same file, then `sudo apt-get install -f` if a library is missing.

**RPM.** On Fedora:

```bash
sudo dnf install ./hermes-bot-<version>-linux-amd64.rpm
```

**AppImage.** Mark it executable, then run it:

```bash
chmod +x hermes-bot-<version>-linux-amd64.AppImage
./hermes-bot-<version>-linux-amd64.AppImage
```

If it quits because FUSE 2 is missing (`libfuse.so.2`), install `libfuse2` (on Ubuntu 24.04, `libfuse2t64`) or start it with `--appimage-extract-and-run`.

**Windows.** Run the `.exe` setup, or install the `.msi`. These builds are not code-signed, so SmartScreen may ask you to keep the file.

**Android.** Copy the APK to the phone and open it. Allow installs from the app you used to open the file (Files or Chrome). Android 8 or newer, arm64. The published APK is signed with the release key. A later release signed with that same key replaces the install in place. A phone that still has a build signed with an older key must be uninstalled once. Leave the APK packed as published: unzipping it and zipping it again makes Android reject the package. How to create the key is in [docs/RELEASING.md](docs/RELEASING.md).

**macOS.** Open the disk image and drag Hermes Bot to Applications. The image is not signed or notarized, so Gatekeeper blocks the first open. On macOS 15 or newer, try to open it once, then choose Open Anyway in System Settings > Privacy & Security. On an older macOS, right-click the app, choose Open, then Open again.

**Updates.** The desktop app looks for a new version by itself and offers it in the sidebar. A `.deb` or `.rpm` install asks for the administrator password. Versions 0.16.1 and older cannot update themselves: install a current one by hand once. On Android, the same card opens the download of the new APK, and you open the file to install it. Versions 0.18.8 and older do not look for one.

## Getting started

You need a Hermes Agent gateway that accepts password login and speaks `hermes-gateway-v1`. This repository ships the client. The browser preview, below, talks to a local stand-in.

1. Install the app for your platform and open Hermes Bot.
2. Enter the gateway address. It must be `http` or `https`, with no username or password in the URL.
3. Enter the gateway username and password, then Sign in.
4. The password stays in the system keychain (one `conn:<id>` entry per saved connection under `dev.hermes.bot` on the desktop, the Android Keystore on the phone). The next launch signs in on its own.
5. Pick a bot. Each one has a single continuous chat. Rooms appear in the sidebar when that gateway offers them.

Hermes Cloud, on the same screen, is for a dashboard address. The installed app opens the system browser, completes the gateway's native PKCE sign-in, and stores the access token and refresh token in the same keychain entry. The browser preview cannot do that step.

The server field starts empty. `https://hermes.example.com` is a placeholder, not a server the app opens. Type the address of your own gateway. An address already saved on the device is kept.

To try the interface on its own, use the browser preview in [Development](#development) and choose **Use the demo server** (`demo` / `demo`). That button is part of the browser preview.

## Configuration

| What                     | Where it lives                                                                                                                                                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway address and user | Sign in, or Settings > Account and connections. Save and reconnect asks for the password.                                                                                                                                                                                                                   |
| Password                 | System keychain, one entry per saved connection. `HERMES_BOT_SECRET_BACKEND=file` stores it in a private file (mode `0600` on Unix, an access list for only your user and SYSTEM on Windows). A missing keychain uses that file, and Settings > Account and connections marks each connection stored there. |
| Saved connections        | Settings > Account and connections. `connections.json` in the app data directory lists them, with no secrets.                                                                                                                                                                                               |
| Gateway in use           | Account menu or Settings > Model and gateways, or Ctrl+Shift+1 to 9. The list lives on the host; the app keeps only which one was last open.                                                                                                                                                                |
| Provider key, main model | Settings > Model and gateways. Saved on the gateway, not on the device.                                                                                                                                                                                                                                     |
| Connectors, logins, MCP  | Edit bot > Access, per bot. Saved on the gateway. Accounts, passwords and tokens never come back to the app.                                                                                                                                                                                                |
| Hermes Cloud tokens      | The same keychain entry as the password. Settings shows the dashboard address and Sign in again.                                                                                                                                                                                                            |
| Language                 | The first device language the app has, or English. Settings overrides it. The choice stays on the device.                                                                                                                                                                                                   |
| Appearance               | Match system, light, or dark.                                                                                                                                                                                                                                                                               |
| Notifications            | Settings. Approvals, questions, and failed schedules, when another bot is open or the window is in the background.                                                                                                                                                                                          |
| Diagnostic log           | Settings, or `HERMES_BOT_DEBUG=1`. The file records method names and error codes, and Settings shows its path.                                                                                                                                                                                              |

## Troubleshooting

The wording below is the message in the app.

| Message or symptom                                                   | What to check                                                                                                                                                           |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown username or password.                                        | The gateway account. Hermes Bot uses that login.                                                                                                                        |
| The server could not be reached.                                     | The URL, and that this device can open it. A Tailscale host answers only on that tailnet.                                                                               |
| Enter an http or https address, with no user or password in the URL. | Scheme and host only. The username and password have their own fields.                                                                                                  |
| The gateway did not accept this connection protocol.                 | The server must select `hermes-gateway-v1`.                                                                                                                             |
| The session expired. Sign in again.                                  | Sign out and sign in. The ticket is single use.                                                                                                                         |
| The credential store on this device could not be opened.             | On the desktop, set `HERMES_BOT_SECRET_BACKEND=file` and sign in again.                                                                                                 |
| Too many attempts. Wait a moment and try again.                      | The gateway rate limit. Wait, then retry.                                                                                                                               |
| macOS says the app cannot be opened.                                 | The disk image is unsigned. Use the Open steps in [Install](#install).                                                                                                  |
| AppImage does nothing, or mentions `libfuse.so.2`.                   | `chmod +x`, then the FUSE note in [Install](#install).                                                                                                                  |
| Android refuses the update.                                          | The new APK must share the installed app's signing key, and it must stay packed. A changed certificate needs one uninstall. See [docs/RELEASING.md](docs/RELEASING.md). |
| "<name> did not answer", with Try again and Back to <host>.          | The other gateway is off or out of reach of the host. The host sign-in still works.                                                                                     |
| Connectors are off on this gateway.                                  | Turn them on in Hermes on the gateway (`hermes connectors`) or sign in to a Nous account there.                                                                         |
| This gateway does not offer Passwords & Logins, or connectors.       | Update Hermes on the gateway. The tab shows a notice instead of an error.                                                                                               |
| A request failed and the text is not enough.                         | Turn on Record a diagnostic log. Read `debug.log` at the path Settings shows.                                                                                           |

## Development

**Prerequisites**

- Node.js 22
- Rust 1.100.1, pinned in `rust-toolchain.toml` (`rustfmt` and `clippy`)
- Linux desktop libraries: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`, `patchelf`, `libssl-dev`, `build-essential`, `curl`. The `.rpm` bundle also needs the `rpm` package.
- Android: Android SDK (`platforms;android-37.0`, `build-tools;35.0.0`), NDK `27.2.12479018`, Java 21, and the Rust target `aarch64-linux-android`

```bash
npm install
npm test
npm run dev:mock
npm run dev
```

The mock listens on `http://127.0.0.1:8787`. Vite listens on `http://127.0.0.1:1420` and proxies `/auth` and `/api`. Open that page and choose **Use the demo server**.

Checks that match CI:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

**Build**

| Platform | Command                                             | Output                                             |
| -------- | --------------------------------------------------- | -------------------------------------------------- |
| Linux    | `./scripts/build-linux.sh`                          | `.deb` and, when FUSE packaging works, an AppImage |
| Linux    | `npm run tauri -- build --bundles deb,appimage,rpm` | Same, plus `.rpm` when the `rpm` tool is installed |
| Windows  | `npm run tauri -- build --bundles nsis,msi`         | Setup `.exe` and `.msi`                            |
| macOS    | `npm run tauri -- build --bundles app,dmg`          | `.app` and `.dmg`                                  |
| Android  | `./scripts/build-android.sh`                        | arm64 APK under `artifacts/`                       |

Android, from a machine that already has the SDK:

```bash
export ANDROID_HOME="$HOME/android-sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
./scripts/build-android.sh
```

The script builds an arm64 APK. Native libraries and `resources.arsc` stay uncompressed and 16 KB aligned. Leave the APK packed. The copy is `artifacts/hermes-bot-<version>-debug.apk`.

Local builds and pull requests sign with the Android SDK's auto-generated debug key (`~/.android/debug.keystore`). No keystore is stored in this repository, and those builds do not need signing secrets.

The bump, the tag, the files CI uploads, and the Android and updater signing keys are in [docs/RELEASING.md](docs/RELEASING.md).

## Architecture

```mermaid
flowchart LR
  ui[React UI]
  shell[Tauri shell]
  secrets["Keychain or Android Keystore<br/>one entry per connection"]
  subgraph host[Hermes host, the active connection]
    gateway[Own gateway]
    relay["host relay /api/relay"]
    other[Other gateways of the host]
  end
  ui --> shell
  shell --- secrets
  shell -->|"password login, no Origin, or Cloud bearer"| gateway
  shell -->|one-time websocket ticket| gateway
  shell -->|WebSocket hermes-gateway-v1| gateway
  shell -->|relay_ticket| relay
  relay --> other
```

The React UI renders the chat. The shell keeps what has to leave the webview: the password or Cloud tokens, the cookie jar, the socket, file bytes, and HTML previews. It stores the login, signs in, mints a ticket, and holds the socket. A password login uses the cookie jar. A Cloud login uses the native PKCE endpoints on the pasted dashboard and then `Authorization: Bearer` for the ticket. After the ticket, both speak `hermes-gateway-v1`. Frames come back as events. HTML the bot produced is shown from a separate `hermes-preview:` origin, so its scripts run under that origin's rules.

Each saved connection is a separate host with its own keychain entry; switching connections restarts the app on that host. Inside one connection, the host's other gateways are reached through its relay with a one-use `relay_ticket`. Connector accounts, saved logins, provider keys and MCP tokens live on the gateway, behind its `connectors.*`, `vault.*` and REST methods; the app only shows their state, and the shell only lets the UI call a fixed list of `/api/` routes.

In the browser preview there is no shell. Vite proxies the page at the mock gateway in `mock/`, which implements the same login, ticket, and `hermes-gateway-v1` shapes the tests use.

## Project structure

| Path                | What it is                                                     |
| ------------------- | -------------------------------------------------------------- |
| `src/`              | React UI, protocol client, and i18n catalogs                   |
| `src/i18n/`         | English source catalog and the eight translations              |
| `src-tauri/`        | Tauri shell, keychain, gateway connection, HTML preview origin |
| `mock/`             | Local gateway used by tests and the browser preview            |
| `scripts/`          | Linux and Android builds, screenshot driver, release packaging |
| `docs/readme/`      | Screenshots in this README                                     |
| `docs/screenshots/` | Further UI captures                                            |
| `docs/RELEASING.md` | How a version tag becomes a GitHub Release                     |

## Languages

Strings live in `src/i18n/en.ts`, the source catalog and the fallback. Each translation has the same keys in its own file: Brazilian Portuguese (`pt-BR.ts`), Spanish (`es.ts`), French (`fr.ts`), German (`de.ts`), Russian (`ru.ts`), Japanese (`ja.ts`), Simplified Chinese (`zh-CN.ts`) and Traditional Chinese (`zh-TW.ts`). The app starts in the first language of the device that it has, or in English, and any of them can be chosen in Settings. This README also has [Portuguese](README.pt-BR.md) and [Simplified Chinese](README.zh-CN.md) editions.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The code of conduct is [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Report security issues as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Copyright (c) 2026 ID42 Studio.

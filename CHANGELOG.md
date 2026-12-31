# Changelog

All notable changes to Hermes Bot are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.19.1] - 2026-12-31

### Added

- Password and key fields have a button that shows what you typed, and hides it again.
- The form for a saved login shows the exact address it will be saved for.

### Fixed

- A saved login needs an address that a page can have. Before, `gmail` or `*.google.com` was saved without a word, and the login was never filled. A local name such as `nas` needs its scheme or port, like `http://nas`.

## [0.19.0] - 2026-12-31

### Added

- On Android the app looks for a new version, as the desktop app does. The menu button gets a dot, and the bot list offers the download. You still confirm the install yourself.
- The app speaks six more languages: Spanish, French, German, Russian, Japanese and Traditional Chinese. It starts in the first language of the device that it has, and Settings and the sign-in form list them all. No native speaker has reviewed the new texts yet.

### Changed

- The language is a list in Settings, because nine names no longer fit side by side.
- A device set to Traditional Chinese starts in it. Before, it started in Simplified Chinese.
- The app loads less code when it opens: Settings, Edit bot and the room settings load right after.

## [0.18.8] - 2026-12-30

### Fixed

- After a download the app says where the file is, with a button that shows it in its folder. Before, it tried to open the file and could not. The file is not opened for you, because it came from a bot.
- A download that fails says why, in the chat, the Library and the preview. Before, nothing showed.
- On Android a file that cannot be saved in Downloads is an error. Before, it could go to a temporary folder without a word. When the name is already taken, the new file gets a number.
- A file over 20 MB is refused before it is downloaded, not after.
- A gateway that stops answering no longer leaves a screen waiting forever: every call has a time limit, longer for slow work such as audio, attachments and running a scheduled job now.
- The sign-in button is on screen at the app's first window size.
- The switches of a bot's skills have names for screen readers.
- The note under Connections names the current section of Settings.

### Changed

- Far fewer requests to the gateway while subagents work: a burst of their events shares one reload of the Activity panel, and a closed panel asks for nothing.

## [0.18.7] - 2026-12-30

### Security

- A bot's message can no longer show a form. Before, a message could draw a fake password field that sent what you typed to another address. Fields, buttons, style sheets and image maps are dropped from messages, and the app refuses to submit any form. Task lists keep their checkboxes. A link in a message always opens in the browser and never in the app's own window.

### Fixed

- A long room shows its newest messages. Before, only the first 200 entries of its log were read, so what came later never appeared.
- A queued message is no longer lost when the reply ends while another send, such as a steer, is still on its way. It waits for that send and then goes out.

### Changed

- The README, in English and Portuguese, matches the current app, with new captures.

## [0.18.6] - 2026-12-30

### Changed

- The runs of scheduled tasks sit in one closed group in the list of chats, "Scheduled task history", instead of among your conversations. The idea and the code come from [zerorone](https://github.com/zerorone/hermes-bot)'s fork.

### Fixed

- The technical notice that a model "rejected replayed reasoning" no longer shows in the chat. The gateway already tries again on its own. Also from [zerorone](https://github.com/zerorone/hermes-bot)'s fork.
- Signing out stays signed out when the system keychain refuses to delete the saved sign-in. Before, the next start could sign in again with it. First fixed in [zerorone](https://github.com/zerorone/hermes-bot)'s fork.
- Approvals and questions of a bot show up on a current Hermes gateway, and your answer reaches it. Before, the bot waited until its time ran out and the app showed nothing. A card also comes back after a reconnect, or when its answer did not get through.
- An approval or a question stays with the chat that asked. Before, it could show in another bot's chat, and it was gone when you came back to its own.
- An approval offers only the choices the gateway accepts, and one for scheduled tasks lists them.
- A card with several questions is sent only when you press Submit. Before, choosing an option on the last question could close it early. Several picks now reach the bot as separate answers. The approach comes from [zerorone](https://github.com/zerorone/hermes-bot)'s fork.
- A message with an attachment is no longer queued without its file. Only a normal send, or Stop and send, carries attachments. With any other option the app says so and keeps the text and the file in the box.
- Opening another chat while an attachment is on its way no longer sends the message with the other bot's details. It goes to the chat you wrote it in.
- "Try again" sends only the message that failed, in the chat where it failed. Before, a failed attachment made it send the previous message again. These three bugs were first fixed in [zerorone](https://github.com/zerorone/hermes-bot)'s fork.

## [0.18.5] - 2026-12-30

### Added

- Simplified Chinese. The app starts in it when the device language is Chinese, and Settings and the sign-in form offer it. The translation comes from [zerorone](https://github.com/zerorone/hermes-bot)'s fork.

### Fixed

- Pressing Enter to accept a word in a Chinese, Japanese or Korean input method no longer sends the message or saves the field.
- Signing out of a Hermes Cloud connection stays signed out. Before, a sign-in renewal that ended just after it saved the sign-in on the device again.
- The app dials again when the link drops a second time while it is reconnecting. Before, it could show "connected" with no connection behind it, and nothing was sent until the app was restarted.
- Signing out while the app is reconnecting stays signed out. Before, the connection on its way finished and brought the chat back. The next sign-in also no longer waits for that connection.

## [0.18.4] - 2026-12-30

### Fixed

- The installed app no longer stays on "reconnecting" for good when a gateway accepts the connection and never answers. Signing in, asking for the socket ticket and opening the socket now take at most 15 seconds each, and then the app tries again.
- Signing out, or signing in with another account after a session expires, clears the chats, previews and prompts the app held in memory. Before, the next account could see the last one's conversation for a moment while its own loaded.
- Queued messages stay with the conversation they were typed in. Before, there was one queue for the whole app, so switching bots could send a queued message to the wrong bot. A turn that ends while another chat is open, or while the link is down, sends its queue when you come back to that chat. Signing out drops the queue.
- After a reconnect the app stays where you were. Before, an open stored conversation or a room was replaced by the bot's own chat, and the next message went there.
- What you type while a message is being sent is kept. The box empties as soon as you send, and if the send fails the text and its attachments come back.

## [0.18.3] - 2026-12-23

### Changed

- Bot avatars move with an organic live presence. Idle breathes with a larger central dot. Working and background stretch like an elastic droplet, and working adds a pulsing glow. Waiting hops with squash-and-stretch and a triangular `!` badge. The chat status row fades and slides in and out. The central symbol blinks vertically like an eye in every state, on an irregular 2.5–4 s rhythm that stays stable for each bot.

## [0.18.2] - 2026-12-22

### Changed

- Sidebar bot avatars are larger: a 48px stage on desktop and 56px on the phone. The chat status avatar above the composer is about 75% of that mark, 36px on desktop and 42px on the phone.

### Fixed

- The Conversas card keeps each chat in place when you open it. The list follows pinned chats first, then recency from Hermes Agent, and keeps the gateway order when timestamps are absent. A conversation moves up after it receives a new message.

## [0.18.1] - 2026-12-21

### Fixed

- Settings › General stays inside its window with diagnostics on. The log path wraps instead of pushing the language and theme pickers, the switches and the shortcuts row past the right edge.
- The Conversas card in a bot's side panel loads that bot's chats again when you switch bots, when the connection comes back, and when a chat is created or changed on the gateway. A failed load says what went wrong and offers Try again, instead of claiming the bot has no chats. Chats that are open on the gateway are listed with the stored history.
- Settings › Account and connections: the "+ New connection" button now sits beside the Connections heading with a plus icon and no ellipsis, and Account and Connections are spaced as two matching sections.

## [0.18.0] - 2026-12-21

### Added

- Read a reply aloud. A speaker under each assistant reply reads it with the bot's own voice: `POST /api/audio/speak` uses the text-to-speech provider set on that bot. The app leaves out previews, file paths and code blocks, and caps one read at 4,000 characters, cut at a sentence end. Tapping the speaker again stops it. In a room each reply is read with the voice of the bot that wrote it. Needs a Hermes Agent with `/api/audio/speak` and a TTS provider set on the gateway.
- Talk hands-free, from the wave button next to the mic (a bot, not a room). It listens until you pause, sends what you said, reads the reply aloud, and listens again. Two quiet turns, × or Escape end it. While a reply is being read, the mic button cuts it short and listens. If the gateway has no text-to-speech set, the reply stays on screen and the loop keeps listening.
- Memory › Edit rewrites one memory in place, starting from its whole text. Save refuses an empty memory or a line with only `§` (which would split it in two), and when the bot's memory would grow past its limit, the draft stays so it can be shortened. Opening another memory keeps the edit open, Escape cancels only the edit, and if the memory changed on the gateway meanwhile the list reloads. The new text counts from the next conversation.
- Edit bot > Tools: each action that is on opens its providers under its row (Brave, Tavily, DuckDuckGo or Nous for web search, Browserbase or a local browser for automation, and so on), each with its readiness. Picking one goes to the gateway at once (`PUT /api/tools/toolsets/{name}/provider`), and the provider in use asks for its missing keys right there (`PUT /api/tools/toolsets/{name}/env`); a key already set can be replaced, and closing with a typed key that was not saved asks first. A Nous sign-in or an install step points to the action's page in Hermes.

### Fixed

- The sign-in page scrolls on a short window, so Sign in stays reachable when the card is taller than the screen, and its fields stay inside the card. A long note, such as the diagnostics log path, no longer widens the form past the card's edge.

## [0.17.0] - 2026-12-18

### Added

- Speak a message in the composer. Tap the mic, speak, and tap Done; the gateway's own speech-to-text puts the words in the message field so you can review them before sending. × or Escape discards the clip. Needs a Hermes Agent with `/api/audio/transcribe` and an STT provider set on the gateway.
- A Memory tab in a bot's conversation panel, next to Activity and Library. It lists what the bot saved About you and in Bot notes. An entry opens to its text; Delete and Delete all memory ask first. Hermes reads memory when a conversation starts, so a delete counts from the next one. A room has no memory of its own. An older gateway, or a bot that also uses an external memory provider, says so.
- Settings › Open in Hermes lists Plugins, Hermes Market, Messaging, Safety policy, Server settings, Backup, and Account and billing. Each row opens that page in the gateway's Hermes Agent web app, in the browser. The row is hidden when there is no server address.
- Room settings › Bots in the room adds and removes bots of a room that already exists (`groups.members.update`), keeping each member's id so its turns in the log still name it.
- Room settings › Invite a bot from another gateway seats a bot of another gateway on the same Hermes host. That gateway lends it (`groups.peer.invite`) on a short socket of its own, this one binds it (`groups.peer.register`), and the app's own connection stays where it is. When the other gateway cannot lend a bot, the form says which piece is missing.
- Room settings › Context and lead chooses who answers a message with no @: every bot, a lead who picks, or the gateway's automatic router. Each option shows only when the gateway serves it.
- Edit bot › Access › Keys: the API keys that the bot's actions read, and custom keys for its scripts, skills and MCP servers, from the gateway's `GET /api/env` (categories `tool` and `custom`). Set, replace and remove a key; a value is written once and never shown or read back.
- An action that is on but missing its key shows "Needs a key", and Add the key opens Keys on its own, with a way back to the actions.
- Skills link to the web app's Skills page to install or archive one.

### Changed

- Edit bot › Tools lists Actions (the gateway's toolsets, by their display name) before Skills, each with one line on what it is.

### Fixed

- Saving a room's context sent no `event_id`, which the gateway requires, and the form opened blank, so a save could wipe the purpose and notes already there. It now opens with what the gateway keeps.

## [0.16.2] - 2026-12-18

### Fixed

- Automatic updates install again. v0.16.0 and v0.16.1 were built with the updater's public key followed by a `%` (the mark zsh prints after output with no final newline, copied into the `TAURI_UPDATER_PUBKEY` variable). The updater refused that key when it checked the download ("Invalid symbol 37, offset 152"), so Update always ended in "Could not install", on every system, before any password prompt. Those two versions cannot update themselves: install v0.16.2 by hand once, and updates arrive in the app from then on.
- A release now stops when `TAURI_UPDATER_PUBKEY` holds anything that is not base64, and says where; before, Node's lenient decoder let the `%` through every check. The app also turns its updater off instead of offering updates when its key does not decode.
- When an update does not install, the card says why (connection, signature, or the administrator password refused or its window closed), shows the updater's own message under Details, and offers Download installer, which opens the release page. Copy details in About adds the install package and the last update error.

### Added

- Ctrl+N (Cmd+N on macOS) starts a new conversation with the open bot.
- A list of keyboard shortcuts, on Ctrl+/ and in Settings › General › Keyboard shortcuts.
- Edit bot › Access starts with an index (Connectors · Passwords · MCP) that scrolls to each section.
- The About row in Settings says when a new version is available, downloading or installed, with the same dot as the sidebar card, so it still shows after Later.

### Changed

- About Hermes Bot opens as a section of Settings, with "‹ Settings" like General, Account and the others, instead of a separate window. The account menu and the tray open it there too.
- Settings › Gateway is now Settings › Model and gateways. Provider slugs without a name on the gateway show a readable name ("Ollama Cloud" instead of `ollama-cloud`).
- While Edit bot is open, the side panel no longer shows the Edit bot button. Back and the footer are the ways out.
- Password managers and MCP servers have the same letter mark as saved logins, and a row's action stays on the line of its name in the side panel.
- "New conversation" in Activity has a + icon, like "New schedule". The message field has a label for screen readers.

## [0.16.1] - 2026-12-18

### Fixed

- Restart now no longer closes the app in the middle of a reply. While a reply, a subagent or a question for you is still open, it asks first ("Restart while a bot is working?"), with Not now and Restart anyway. On Windows, where the installer closes the app as soon as the download is checked, Update asks the same before it starts. The work goes on on the gateway and shows up when the app opens again.
- The message box names the open bot ("Give Pesquisa a task") instead of always saying Hermes.
- The Edit bot tabs no longer run off the side panel at the default window size. When the panel is narrow they show two by two.
- The update card says, on a `.deb` or `.rpm` install, that the system asks for the administrator password to install the new version.

## [0.16.0] - 2026-12-18

### Added

- Automatic updates for the desktop app (Linux, Windows and macOS). The app looks for a new version 20 seconds after it opens and then every six hours. A card in the sidebar offers Update, What's new and Later (hides that version for a day); Update downloads the file, checks its signature, installs it and offers Restart now. About Hermes Bot has an Updates row with Check for updates. AppImage, `.deb`, `.rpm`, the Windows setup `.exe`, `.msi` and the macOS app are each updated from the same kind of package. Android is not covered. Releases made with the updater key also publish a `.sig` for each of those files, the macOS `.app.tar.gz` and `latest.json`. The key and how to set it up are in `docs/RELEASING.md`, "Automatic updates". Apps installed from v0.15.0 or earlier need one manual install of the first release that has this.

## [0.15.0] - 2026-12-17

### Added

- The macOS release is signed with a Developer ID certificate and notarized when the Apple secrets are set in the `release` environment. Without them it is built unsigned as before. See `docs/RELEASING.md`.

### Fixed

- Editing an MCP server no longer loses it when the gateway refuses the new version. The gateway has no edit route, so an edit removes the server and adds it again; when the add fails, the old entry is now added back with its command or URL and secrets, and stays disabled if it was. If even that fails, the form says so and a retry adds the server.
- A release no longer ends up without its `.dmg` when GitHub has no macOS runner free. When the macOS job of a release run is cancelled before it gets a runner, the new `retry macos` workflow re-runs that job (and the step that attaches the `.dmg`), up to three attempts in all. v0.13.0 and v0.14.0 hit this.

### Security

- On Windows, the private file that holds a sign-in when the system keychain will not keep it now gets an access list for only the signed-in user and SYSTEM, with nothing inherited from its folder. If that list cannot be set, the file is removed and the sign-in fails instead of staying readable. On Linux and macOS, a file an older release left readable by others goes back to mode `0600` on the next save.
- Settings › Account warns when a connection's sign-in is in that file instead of the keychain, and marks the connection "Saved in a file".
- The list of `/api/` routes the webview may call now percent-decodes each path segment before checking it. `%2e%2e` and other encoded dot, slash or backslash segments are refused, since the URL parser would fold them into `..` and leave the allowed route. Routes are matched by whole segment, so `/api/skillsx` no longer passes as `/api/skills`.
- `/api/profiles` and `/api/sessions` only allow the calls the app makes. `DELETE` removes one whole bot (`/api/profiles/{name}`) and nothing else; sessions can be listed, searched, read, retitled and exported, not deleted.

## [0.14.0] - 2026-12-17

### Added

- CI tests the installed app on Linux, Windows and macOS. After each desktop build on `main` and on a tag, it installs the package the way a user would (the `.deb` with apt, the setup `.exe` silently, the `.app` as built), starts the mock gateway, and launches the app with `HERMES_BOT_SMOKE` set. The app signs in through the same commands as the sign-in form, waits for `gateway.ready`, checks that the secret reads back from the system keychain and not from the private-file fallback, removes the test connection, and exits with a report. A build that fails it is not uploaded or published. This is the check that would have caught the v0.10.0 Windows sign-in bug. Run it locally with `node scripts/smoke-installed-app.mjs <app binary>` (on Linux, inside `xvfb-run -a scripts/with-test-keyring.sh`). Pull requests still run only the `check` job.

### Changed

- Settings opens on a short list instead of one long scroll: General (language, appearance, notifications, diagnostic log), Account and connections, and Gateway (model provider and the host's gateways), then Bot access and About. Each row says what is set ("English · Light", "Casa · ada@casa.example", "Open: “Homelab” · provider and gateways"). A section opens in place of the list, with "‹ Settings" above its title; Escape and the Android back key go back to the list first, then close. Every section keeps the same window height, so moving between them does not jump.
- Account and connections no longer repeats the address and user fields when saved connections hold them. It shows who is signed in where, with Sign out (and Sign in again for Hermes Cloud), says that the sign-in form keeps the address and user for a change of either or of the password, and lists the connections. The browser preview, which has no saved connections, keeps the form.
- Edit bot says how each tab saves. Profile and Model and persona say their changes apply when you save. Tools and Access say they save each change right away and show only Close, unless another tab still has unsaved edits ("Still to save: Profile."), which Save writes from any tab. The discard question says Tools and Access stay as they are. The notes at the top of Tools and Access that said the same are gone.
- The account footer says where the app is as Connection › Gateway ("■ Casa › ● Homelab"), and screen readers hear "Connection “Casa”, Gateway “Homelab”". A saved connection (a host) has a rounded square mark and a gateway a round dot, in the footer, the account menu and Settings, so the two no longer look alike.
- Switching to another connection or gateway shows a screen that names where it is going ("Switching connection · Cliente X") from the moment it starts until the next one shows its chat or its sign-in, instead of the old window sitting still while the app starts over.
- Connector problems are written from the account's status code in the app's language ("The Google Calendar sign-in expired. Sign in again."), with the gateway's own words on hover. Known apps (Gmail, Google Calendar, Notion, Slack, GitHub and others) and catalog categories get a description in the app's language. Common MCP server failures read in the app's language too: 401, 403, 404, a refused connection, a timeout, an unknown address, a missing command, a certificate error and 5xx. Anything else still shows as the gateway wrote it.

### Fixed

- The account menu no longer runs off the left edge of the window when an entry has a long name and a shortcut: it opens from the footer's left edge and grows to the right.
- Settings › Connections pointed to "Gateways", which is now the Gateway section; the note says Settings › Gateway.

## [0.13.0] - 2026-12-17

### Changed

- Edit bot has a new Access tab with everything one bot can reach: its Connectors, its Passwords & Logins and its MCP servers. All three belong to one Hermes profile, and before they lived in three places: two windows in Settings, each with its own bot picker, and the Tools tab. The tab works on the open bot, so the bot pickers are gone, and every change on it goes to the gateway at once, so it says there is nothing to save. The app catalog, a sign-in, the login form and a manager unlock open in place of the list, with a way back named after the section, instead of a window on top of Settings.
- Settings keeps one shortcut, "Bot access", that opens the Access tab of the open bot. The Connectors and Passwords & Logins windows on top of Settings are gone.
- The Tools tab is back to skills and toolsets, all switches that save at once.
- The lists of connectors, logins, password managers, MCP servers and saved connections share one row: the name with a single status pill (green working, amber needs a look, red failed, outlined off), one line of detail, at most one visible action (Connect, Sign in again, Turn on, Unlock, Test, Switch), and the rest in the ⋯ menu. Remove sits last in that menu, set apart and in red, instead of a red button on every row. An MCP server's status follows its last test ("Working", "Not working"), and turning it off moved from a switch into the menu. Removing an MCP server asks in the same confirmation dialog as the other lists.
- Texts that named the gateway mid-sentence now quote it ("on the gateway “This computer”"), so a name such as "Este computador" no longer reads as the start of a sentence.

### Documentation

- The README and README.pt-BR cover the versions since 0.9: a Concepts table (host, gateway, connection, bot, room), gateways of the host and saved connections, the model provider in Settings, the Access tab with connectors, Passwords & Logins and MCP servers, the tray icon and About. Configuration and Troubleshooting list where each of those lives and the notices they show, the keys include Ctrl+Shift+1 to 9, and the architecture diagram shows the host relay and one keychain entry per connection. A new capture of the Access tab is in `docs/readme/access.png` (`HERMES_SHOTS=readme-access npm run screenshot`).

## [0.12.0] - 2026-12-17

### Added

- Saved connections to independent Hermes hosts, each with its own sign-in. With two or more saved, the account menu lists the others ("Switch to <name>") and switching restarts the app on that host, with its bots, rooms, tasks, provider and vault. A connection that was signed out opens its sign-in form, with "Back to <previous>". "New connection…" in the account menu opens an empty sign-in form and keeps the current connection saved. Ctrl+Shift+1 to 9 follow the menu: saved connections first, then the host's gateways. The account footer names the active connection. The host's own gateway list keeps working inside the active connection.
- `connections_disconnect` forgets one connection's secret and keeps it in the list. `connections.json` marks such a connection `signed_out`, and `credentials_status` now returns the active connection's name and color.
- Settings > Connections lists the saved hosts. Each can be switched to, renamed and recolored. The others can be disconnected (forget the sign-in, keep the entry) or removed after a confirmation, which also deletes what this device kept for them: recent bots, recent models, dismissed failures and "news" marks, including those of the host's gateways. "Disconnect" on the active connection signs out. The sign-in screen shows the saved connections as cards to pick from.
- Settings > Connectors shows the hosted apps (Gmail, Google Calendar, Notion…) a bot can use on the open gateway, the same `connectors.*` methods as the Connectors page in Hermes Desktop. Each bot (Hermes profile) keeps its own accounts and on/off rules, so the window starts on the open bot and can switch to another. "Add app" lists the catalog with a search; connecting opens the sign-in in the system browser and the window follows it until the account is ready. Accounts can be signed in again when expired, named ("work", "personal") and removed, and each app can be turned off or back on for that bot. A gateway with connectors off, or without the methods, gets a notice instead of an error. No token or key reaches the app.
- Edit bot > Tools can now add, edit and remove MCP servers. A server is local (the full command line, with environment variables) or remote (a URL with no sign-in, an API token, or OAuth). Saving tests the server and lists its tools. OAuth servers open the browser to sign in and the row follows the sign-in until it finishes; "Sign in" stays on the row to sign in again. Servers from a plugin stay read-only, and an empty list says how to add one.

## [0.11.0] - 2026-12-16

### Added

- Settings > Passwords & Logins shows the saved sign-ins of the open gateway, the same vault as Settings > Passwords & Logins in Hermes Desktop. Each bot (Hermes profile) keeps its own vault, so the window starts on the open bot and can switch to another. Logins can be added, edited and removed; a blank password on edit keeps the saved one. Password managers detected on the gateway (1Password, Bitwarden) can be unlocked, locked and turned on or off, and their logins are listed read-only. Passwords, card numbers and authenticator keys never come back from the gateway, so the app never shows or stores them. A gateway without the `vault.*` methods gets a notice instead of an error.

### Fixed

- Signing in with a username and password on Windows (and macOS) no longer fails with "Usuário ou senha incorretos. (Sign in first)" while the same login works in the browser and on Linux. The `keyring` crate had only its Linux store turned on, so on Windows and macOS it used its in-memory mock: the sign-in was "saved", and the next step that reads it back to open the gateway found nothing. Windows Credential Manager and the macOS Keychain are now turned on, and every keychain save is read back; a keychain that does not keep the entry falls back to the private credentials file instead of losing the sign-in.
- A new or duplicated bot whose create reply is lost (`request timed out: profiles.create`) no longer looks failed when the gateway did create it. A fresh profile seeds bundled skills and installs default plugins before the gateway answers, which can take minutes, so Hermes Bot now gives `profiles.create` five minutes instead of 30 seconds, as Hermes Desktop does, then reads the bot list again; a bot that is listed opens as if the reply had arrived. A failed create stays in the New bot dialog and no longer shows up as a banner in the conversation that was open.
- The bot list is read again when the window regains focus or comes back into view, so a bot made elsewhere shows up without restarting the app.

## [0.10.0] - 2026-12-16

### Added

- Gateways registered on the Hermes host (Settings > Gateways in Hermes Desktop) show up in Hermes Bot after one sign-in. The account menu and Settings list them, and choosing one reopens the app on that gateway through the host relay (`/api/relay/<id>`, websocket with a one-use `relay_ticket`). The list lives on the host, so Hermes Bot stores only which gateway was last chosen. If a reply or a request is still in progress, Hermes Bot asks before switching. The reply continues on the gateway, and an open vault window is declined.
- The account footer, Settings > Provider and About name the gateway in use.
- Ctrl+Shift+1 to 9 switch to the host's gateways in list order, own first. The account menu shows each shortcut on desktop.
- When a gateway of the host does not answer, Hermes Bot says so by name, keeps the host sign-in, and offers "Try again" and "Back to <host>" instead of the sign-in form. A refused relayed socket reads as `relay_unreachable` (403 or 5xx) or `relay_missing` (404), not as a wrong password. A host that does not open other gateways reports `relay_unsupported`.
- Coming back to a gateway of the host shows what moved while another one was open: the bot chats and rooms with new messages get the unread dot, and a dismissible note at the top of the list names them. Hermes Bot writes down each chat's message count, last line and room log position when it leaves a gateway, and compares them once on return. A plain restart shows no news.

### Changed

- Sign-ins are stored as saved gateway connections, one keychain entry (`conn:<id>` under `dev.hermes.bot`) or Android Keystore file per connection, listed in `connections.json` without secrets. The first launch moves the existing sign-in, password or Hermes Cloud, into a connection named "Padrão" and removes the old entry only after the new one reads back. The saved connections are not listed on screen. Switching uses the host's gateway list.
- Signing out forgets the secret of the active connection and keeps its address and user name for the next sign-in.
- A Hermes Cloud token refreshed by the gateway connection is written back to the connection it came from.
- The tray's recent list, dismissed failures and recent models are kept per connection. Theme, language and notifications stay global.

### Fixed

- The first time a provider is chosen, Settings can save the key on the gateway before any model is picked. The model list is loaded after that save. If the key is stored and the model save fails, the list and the key status still appear. An authenticated provider that omits its auth fields stays an API-key provider.
- A saved provider key can be replaced from Settings. Paste the new key and save. Leaving the field blank keeps the saved key, and Remove saved key stays available. An authenticated catalog row that omits the key name still updates the env entry the listing names for that provider, or the only saved password when the listing names no provider. Several unnamed saved passwords are left as they are.

## [0.9.0] - 2026-12-16

### Added

- Gateway vault prompts open a secure window: save a site login, unlock a password manager, or enter a verification code. Saving a login answers with the identifier and password as JSON. Closing or declining answers with an empty value, which the gateway treats as a refusal. The secret prompt names the environment variable and uses the same window. Passwords and codes are not written into the chat.
- Settings can save a provider key and the main model on the gateway. Hermes Bot does not keep the key. New chats use that main model, and the open chat keeps the model chosen in the header.
- Hermes Cloud on the sign-in card. Paste a dashboard address and the installed app opens the system browser for the gateway's native PKCE sign-in. The access token and refresh token stay in the same keychain entry as a password. The websocket ticket is minted with `Authorization: Bearer`, then the chat uses `hermes-gateway-v1` as before. Username and password login is unchanged.
- About Hermes Bot shows the running version, the platform, and the gateway version when the server reports one. It links to the release notes, the source, issues, and the license. Copy details writes an English report and leaves out the server address. Open it from the account menu, from Settings, or from the tray menu.

### Changed

- On a computer with a mouse, bot and room rows no longer show the ⋯ button; a right click opens the menu. Keyboard focus still shows it, and touch screens keep it visible.
- Markdown uses marked 18, and a PDF preview uses pdf.js 6. The page is drawn on the canvas that library now expects. Vite is 8.4.4 and Tauri is 2.13.1. The other npm and Cargo updates in this version are minor and patch.

### Fixed

- Library file cards stay inside the panel. A long file name is cut off inside the card, so the expand button, the menu, and the card's right border stay in view.
- Tapping a file in the library on a phone opens its preview. The preview sits above the full-screen panel, including when the phone is landscape.
- On the phone, model names stay inside the model sheet. Choosing a reasoning level no longer slides the sheet off the left edge.
- On the phone the status mark beside a working line is larger, about 24px drawn. A computer keeps the smaller mark.
- The tray reads a PNG's width and height from its header and skips the image before decoding when a frame is over 128 px or a menu icon is over 64 px.

## [0.8.0] - 2026-12-16

### Added

- A bot's sidebar menu ends with Delete bot, in red under a rule. It asks for the bot's name before deleting, like the Danger zone. The default bot has no Delete.
- A right click on a bot or room row opens its menu. On a phone a long press does the same. The ⋯ button stays.
- The tray icon shows the busiest bot's avatar while it works. On Windows and macOS it looks around with bouncing bars, background work moves slower, and waiting pulses a halo. Linux shows four frames at a slower pace. An error is a still icon, reduced motion shows one still frame of the state, and when every bot is idle the app icon comes back and no timer runs. The tooltip names the bot and its state.
- Each bot in the tray's Recent bots menu carries its state symbol: bars while working, a branch for background work, `!` while waiting, and a grey `×` on error.

### Changed

- In a room, each bot's message shows that bot's shape and color beside its name, instead of a grey initial.
- Room actions in the side panel no longer repeat the room name under the header. The actions are one card of plain rows with a labeled Back above, and Disband room sits last, in red, under a rule.
- A scheduled task card keeps its switch beside the title. Run now, now labeled, and the ⋯ menu sit in a row under the text, so the text gets the card's width.
- The next run reads "qua. 09:00" within a week and "24/12 09:00" later in the year, instead of the full date.
- Activity rows no longer repeat the bot name, which the panel header already shows.
- A delegation group draws its guide line from its label down its cards. The + in New schedule sits on the text line.
- Conversations rows have inner padding, so the open row's highlight no longer touches the text. Archived is a small caps label.
- An older conversation shows a neutral "Back to continuous chat" button above the messages. The yellow bar that repeated the conversation name, which the header already shows, is gone.
- Sign out moved from its own icon beside Settings into an account ⋯ menu, in red under a rule.
- On the phone the ⋯ of bot and room rows are centered on the row, and the room circle matches the size of a bot shape.
- The sign-in text is shorter, and on a phone the card is tighter, so both buttons fit on the first screen.
- Edit bot in the side panel no longer repeats its title under the header's pressed Edit bot button. The row under it is a labeled Back button. The tabs size to their words, so Model and persona stays on one line.
- Every Edit bot tab has the same footer: Close, or Cancel once something changed, and Save. The Tools tab says at its top that its switches save right away.
- Settings uses the app's own controls: the side panel's segmented control for language and theme, and switches for notifications and the diagnostic log. Its first button reads Close until a password is typed, and the preferences note covers every preference.
- The Portuguese tray menu says Ajustes…, the same word as the app.
- The composer puts the text on top across the full width, with the + and the send button in one row under it. The placeholder no longer starts after an empty column.
- The model chip shows the model's name as soon as a bot conversation opens, instead of "Model" until the menu was opened once.
- On the phone the header shows the open conversation under the bot name. Connected is the green dot only, and the word comes back when the connection is not open. The model chip keeps room for a short name instead of "Mo…".
- The sign-in and Settings forms warn when the gateway address is plain `http` to another machine, because the password and the connection would travel unencrypted. A loopback address stays quiet.

### Fixed

- A reply quote in the composer shows plain text instead of raw Markdown such as table pipes and dashes.
- A long transcript scrolls instead of squeezing its rows, so the working status line no longer sits on top of a question card.
- The fallback name for a file sent to a room is translated, instead of always "Anexo".

## [0.7.1] - 2026-12-15

### Changed

- On the phone the bots list is full screen, with larger avatars. A cold start opens the bots list instead of the default conversation. If the app was still open, returning keeps the screen the user was on. A wide desktop window stays unchanged.
- Vitest is 5.1.2, Vite is 8.4.2, and the base64 crate is 0.23.1. The other npm and Cargo updates in this version are minor and patch.
- Dependabot version updates are on again, with minor and patch updates grouped by ecosystem. Issue templates and the contributor notes match the public repository. A branch push is built only on main and on version tags, so a branch that already has a pull request is not built twice.

### Fixed

- An HTML preview inlines a script whose closing tag has a space. A message excerpt and an inline preview summary leave out script and style blocks whose closing tag has a space or attributes. Text placed in an inline preview script can no longer close that script. The unused command that opened a file in the system browser is gone.

## [0.7.0] - 2026-12-15

### Changed

- First release from the public repository, published with a fresh Git history. Earlier versions were built from a private repository and are not part of this history, so their entries below have no release link.
- Release APKs are signed with a release keystore from GitHub Actions secrets. Pull requests and other non-tag builds keep the auto-generated Android debug key. Devices that already have a build signed with the previous key need a one-time uninstall and reinstall, because Android refuses an update when the signing certificate changes.
- On the desktop the side panel no longer has its own close button next to the window's close button. It closes from the panel button in the header or with Esc. Phones keep the close button.
- The side panel's gear is now a pencil labeled Edit bot, so it no longer looks like app Settings.
- The side panel opens with a compact bot row instead of the large avatar, so Activity starts higher.
- The header subtitle follows the open conversation.
- A scheduled task card shows only its switch and Run. Edit, history, and open on the web are in a ⋯ menu.
- Duplicate bot moved out of the Danger zone.
- The Library explains what it lists before the files, and has one Search files field.
- Section titles in Activity are stronger than the items under them, and the running indicator is larger.

## 0.6.11 - 2026-12-13

### Changed

- The chat status avatar is 24px on desktop and mobile, with an 8px gap before the text. The status line stays 24px tall so the text remains centered.

## 0.6.10 - 2026-12-11

### Changed

- On Linux the tray menu lists up to five recent bots, each with its avatar, then Open Hermes Bot, Settings…, and Quit Hermes Bot. Any click opens that menu. A second launch shows, unminimizes, and focuses the window. Windows and macOS still toggle the window on a left click.

### Fixed

- The chat avatar stays on the same 3D look as the sidebar while a reply streams. The look-around no longer restarts on each token, and WebKitGTK no longer paints a square tile behind the shape.

## 0.6.9 - 2026-12-11

### Changed

- The right side panel uses the info-pane layout. The gear opens bot settings. Activity lists subagents, scheduled tasks, and conversations for this bot only. Library searches those files and filters them.
- Bot avatars are 16 solid shapes. Each shape id is its name. A hash of the bot name and color picks one when nothing is pinned, and a retired id maps onto the closest of the 16. Five states share one order: error, then waiting for you, then working, then working in the background, then available. While the bot is working or working in the background, the shape looks around in 3D and the gaze follows. A disconnected gateway greys the last state. Reduced motion drops that motion.

## 0.6.8 - 2026-12-11

### Changed

- Sidebar bot avatars are the colored shape only. The rounded tile is gone, and the shape is centered on the bot name and the last-message line. Room circles are unchanged. The working hop is the same motion, still in step with the chat avatar.
- Server actions show a spinner and a pending label, and the form stays disabled while the request runs. After three seconds a status line appears under the form. A failure stays inline in the form. Creating a bot selects the new bot.

## 0.6.7 - 2026-12-11

### Added

- The desktop window sits in a thin rounded frame with a soft shadow. Linux and Windows are transparent, with minimize, maximize, and close at the top-right. Closing still hides the window in the tray. A double-click on the title bar toggles maximize, and a maximized window fills the screen with no frame. Edges stay draggable. macOS keeps the native traffic lights on an overlay title bar. Android and iOS keep the current opaque window.

### Changed

- A file preview or full document viewer hides the window controls and puts its own close in that corner. The preview header still drags the window. With a side panel open, the window controls sit above the panel and the panel's close stays to their left.

### Fixed

- Opening the desktop app while it is already running shows that window instead of starting another process. Each extra process kept its own tray icon, so launching again from the menu after the window was closed into the tray left several icons. The icon is created once per process and removed on quit. Android is unchanged.

## 0.6.6 - 2026-12-11

### Fixed

- A bot with no conversation no longer shows the working spinner. The green dot and the avatar hop stayed on from startup when the bot had no last message, because a mounted Bot Chat was treated as a live turn. They now move only while one of that bot's sessions has a run in flight. The spinner and the avatar use the same rule.

## 0.6.5 - 2026-12-11

### Changed

- The working avatar no longer draws eyes. The rounded tile stays still. The shape hops flat, with a short crouch, a stretch in the air, and a squash on landing. The rise is about a fifth of the tile, so the shape stays inside the badge. Each hop leans about 16 degrees from the shape's feet, right then left, and a small sideways settle returns it upright. The chat status has no tile and moves the shape the same way. The chat status and that bot's sidebar avatar stay in phase, including on a phone. It eases back to rest when the run ends. Reduced motion uses a soft pulse.
- The sidebar marks a bot as working from gateway events on its conversations, even when that chat is not open. Background work still comes from the roster the app already loads. A room has no avatar of its own; while it is open, a member who is working uses the same motion on that bot in the list. There is no extra poll.

### Fixed

- Signing in on Android no longer closes the app. The keep-alive service was looked up with FindClass on the connection thread, which only sees the system class loader, and the ClassNotFoundException was still pending when that thread detached, so Android killed the process. The activity now starts and stops the service on the main thread.
- The working line under a reply stays up for the whole run. It used to vanish for about a second between steps, when a tool finished or a reasoning block closed, and the pinned chat jumped up and down. It now hides only when the run finishes, fails, or is stopped. A gap that looks idle waits 1.5 seconds before hiding. The line keeps its height, and a status change crossfades in place.

## 0.6.4 - 2026-12-11

### Changed

- Every attachment opens in the same conversation pane as an HTML page. Markdown, PDF, images, code, and files the app cannot render share that panel: the bot list stays put, the page fills the conversation, and the latest reply plus the composer float at the bottom. On a phone the page still covers the window. Markdown has a preview and code switch, with prose at a readable width and wide tables scrolling sideways. PDFs are centered pages on a grey surround, with zoom and a thumbnail strip when there is more than one page. Images fit the pane and enlarge on click. Code is monospace with line numbers. An unknown file shows its name, size, and a download button.

## 0.6.3 - 2026-12-11

### Changed

- On the desktop, a document opened from a chat card replaces the conversation and leaves the bot list in place. The page fills that area edge to edge, with the title, a preview or code switch, zoom, download, and close in the bar. Prose stays at a readable width and wide tables use the full width. A short reply and the composer float over the bottom. On a phone the page still covers the window. Escape, or switching bot or conversation, closes it.
- Demo chats, fixtures, and screenshots use a fictional notebook comparison and the bots Hermes and Pesquisa.

## 0.6.2 - 2026-12-10

### Added

- A system tray icon on Linux, Windows, and macOS. The menu lists recent conversations, opens the window, opens Settings, and quits. Closing the window keeps the app in the tray. Android is unchanged. Android versionCode is 5000.
- Bot avatars are a solid shape in the Hermes color on a lightly tinted tile, with no letter. The shape comes from a catalog of 32, picked by a SHA-256 hash of the bot's id and color, so every device draws the same avatar with nothing extra saved. The avatar breathes while the bot works.
- Avatar colors are read from and saved to Hermes (`ui_meta["hermes-bots"].color`), so they follow you across devices. The local copy is only kept when the gateway refuses the write.
- A "Needs you" box at the top of the sidebar lists open approvals, questions and secret requests from every bot, plus failed schedule runs. Each bot shows a count badge, and the window title shows the total.
- System notifications for approvals, questions and failed schedules when you are looking at another bot or the window is in the background. Settings can turn them off.
- Shortcuts: Ctrl+K opens a bot and room switcher, Ctrl+1 to 9 open a bot, Ctrl+Shift+T toggles tasks, Ctrl+F searches the open chat, and Escape closes the drawer or the tasks panel.
- Search inside the open chat, with a match count and previous and next buttons.
- A files sheet lists every file the open chat sent or attached.
- The schedule form has one-tap frequencies (hourly, daily, weekdays, weekly) and can delete a schedule after a confirmation.
- The sidebar ⋯ menu opens a bot's chats and tasks, and rooms get a ⋯ menu to open or disband them.

- Dark mode. Settings has an Appearance choice: match the system, light, or dark.
- New bot picks its avatar color from the same swatches as Edit bot, with an automatic option.
- The model menu has Model and Reasoning titles, a check on the current model, translated reasoning levels, and Fast mode as a checkbox. The header shows the model name instead of its id.

### Changed

- The desktop window has no system title bar. The app header is the title bar: drag it to move the window, double-click to maximize, and minimize, maximize and close sit at its right edge. Android is unchanged.
- Light mode uses neutral grays, with a slightly darker chat background than pure white.
- The stylesheet uses shared design tokens for colors, font sizes, radii, and spacing instead of about 70 hard-coded colors.
- Every dialog uses one shell: a title with ×, Escape and outside click close it, Tab stays inside, and focus returns to where it was. Forms with typed text ignore outside clicks.
- Bot, room, and file ⋯ menus share one component that closes on outside click or Escape and moves with the arrow keys.
- Header and Edit bot use the same model list, grouped by provider when the catalog has providers.
- The login form keeps language and diagnostics under a collapsed section.
- Dialog footers say Cancel when they have a save action. pt-BR uses "Habilidades", "Voltar à conversa contínua", and "Abrir no app web".

### Fixed

- Opening a document from a chat card covers the whole window, with a slim title and close button (Escape closes it too) and the phone's safe areas kept clear. The page stays in a sandboxed frame on a neutral type base, so body text stays at a normal weight instead of a heavy serif, and a wide table scrolls sideways with the first column held in place and a fade on the edge that still has columns.

- HTML previews in the installed app run their scripts again. They load from their own `hermes-preview:` origin instead of `srcdoc`, which inherited the app's script ban, so buttons with lost colors are repaired, links open, and inline previews size to their content.
- Scheduled task cards show edit, run now, and runs as icons instead of overlapping text. Run results and the run list appear under the card that asked for them.
- The schedule form shows a message when a field is missing or the server rejects the save, and previews the schedule in words.
- Edit bot asks before discarding unsaved changes, marks tabs with pending edits, and saves every changed tab with one Save. Escape closes it.
- Deleting a chat asks for confirmation. The Chats sheet has a close button and closes with Escape.
- Settings keeps server and user edits local until Save and reconnect. Language and the diagnostic log no longer need the password.
- The phone header shows the bot name. Chats becomes an icon and the connection shows as a dot.
- Approval, clarify, and secret cards use the same buttons: the safe choice is primary, Deny is set apart, and Submit is styled.
- Renaming a room starts from its current name.
- CI installs the Android API 37 platform under its real name (`platforms;android-37.0`) and points `ANDROID_SDK_ROOT` at the same SDK, so the android job builds again.

- HTML shown inside a message no longer spills past the bubble, and its height follows the real content instead of growing with pages that use full-screen sections.
- Buttons in bot-made HTML that lost their color (white text on no background) get a readable fill.
- File cards in a message: a file-type icon with its extension, the whole card opens the preview, and the open button is a proper icon instead of an arrow character.
- The plan in Tasks is compact like the Hermes app: one line per step with status icons and a progress bar, tap a step to read all of it, and a finished plan starts collapsed.
- Renaming a bot no longer flashes "A bot with this name already exists" while the rename is saving.

## 0.6.1 - 2026-12-10

### Changed

- The chat header model picker searches, keeps the current model and recent choices at the top, and groups the rest by provider in a list that stays inside the window. Reasoning is one scrolling row, and fast mode is a switch with a short hint. A model that tells the gateway it cannot reason, or that it has no fast tier, hides that control. On a phone the picker is a bottom sheet. Android versionCode is 6001.

### Fixed

- Tables in a message stay inside the bubble. A wide table scrolls sideways, with a fade on the edge that still has columns, and cells wrap at a readable width instead of being cut off. An HTML page in a message is a card with its title and a short excerpt; Open shows the full page, and the bubble no longer scrolls inside itself.

## 0.6.0 - 2026-12-10

### Added

- Android keeps the gateway connection open with the screen off. A `dataSync` foreground service is started after the socket opens and stopped when the connection is closed on purpose, with an ongoing notification that cannot be dismissed while the link is up. Approvals, questions and finished turns now land on the phone instead of waiting for the app to be opened. Android versionCode is 6000.
- Room actions follow what the gateway advertises. The ⋯ menu is built from `groups.capabilities`, so an action the server does not serve is no longer offered, and `Stop the room` is added where `groups.stop` exists.
- Groundwork for bot-to-bot, not yet on screen: the client watches other bots' chats (`src/bots/watch.ts`) and can hand one bot's message to another with an envelope that marks it as a peer message rather than the user's instruction (`src/bots/peer.ts`).
- Bot groups. The sidebar shows bots in named sections, and the bot ⋯ menu has Move to group to pick an existing section, type a new one, or remove the bot from its group. Bots with no group stay on top. The section is saved in Hermes (`ui_meta["hermes-bots"].group`), the same field the desktop plugin uses, so groups follow you between the desktop and the phone.

### Fixed

- Android 13 and later can notify again. `POST_NOTIFICATIONS` was never declared, so the runtime request could not be granted and approvals, questions and failed schedules never reached the phone, while the in-app Needs you list kept working.
- Reconnecting no longer dials without pause. The wait is jittered by ±20% so devices dropped by one gateway restart do not return together, it holds at 30 s while the device reports no network instead of waking the radio, it ends as soon as the link is stopped, and the `online` event wakes it immediately.

### Changed

- Gateway event routing moved out of `useChat` into `src/chat/store.ts`, where the ordering and the early returns are covered by tests. No visible change.

## 0.5.1 - 2026-12-10

### Fixed

- Settings and the other dialogs stay inside the screen. The form scrolls, the action buttons stay put, and the page behind the dialog does not scroll. On a short screen the dialog can use the full height, and the focused field stays in view when the keyboard opens. Android versionCode is 5001.
- Long words, ids, and links wrap inside the message bubble. Code blocks and tables scroll inside the bubble, so the chat no longer scrolls sideways.
- A gateway internal notification or a delivery receipt is no longer shown as raw JSON. Hermes stores those turns as a user message for the model, with a footer that starts `[INTERNAL NOTIFICATION` and sometimes a JSON payload (`delivery_id` plus the text, including literal `\n` and `\uXXXX` escapes). The client decodes the text, drops the footer, and shows a collapsed gateway notice. A receipt with no human text is hidden.
- On a phone the reply button is no longer pinned under every bot bubble. A long press or a left swipe quotes the message. On desktop the reply button stays beside the bubble and appears only on hover or focus, without moving the layout.
- Consecutive messages from the same author keep a small gap, shorter than the gap between different authors.

## 0.4.9 - 2026-12-10

### Fixed

- A fresh install no longer opens with a gateway address filled in. The sign-in field shows `https://hermes.example.com` only as a placeholder. An address already saved on the device is left as it is. Android versionCode is 4009.

## 0.4.8 - 2026-12-09

### Changed

- The conversation column is narrower, with calmer spacing, 15px body text, and headings, lists, quotes, code, and tables that stay readable in light and dark mode.
- The working line under the last message is the bot avatar at 20px plus a short phrase. Thinking breathes, tool use bounces, and a shimmer crosses the words. After 20s it adds the elapsed time. A stop line leaves after 3s. Android versionCode is 4008.

## 0.4.7 - 2026-12-09

### Fixed

- Android keeps the page inside the status bar, the navigation bar, and the side insets in landscape. The webview is padded by those insets, and the composer margin sits outside its border.
- Android Back and Escape close the topmost surface (drawer, settings, tasks, model menu, sheets, menus, file preview) and background the app only from the base screen.
- Light theme on a phone set to dark mode uses dark status and navigation icons.
- The bot ⋯ button stays visible on touch, and its menu opens Files.
- The phone header keeps the bot name readable beside a long model name, the in-chat search placeholder fits, and markdown table headers stay on one word.
- The composer has no resize grip on touch, a rotation clears a leftover focus ring, and Edit bot and Chats do not focus a field when they open on a phone.
- `subagent.list` and `process.list` returning `4001 not_found` no longer log a warning. The tasks panel hides those sections.

## 0.4.6 - 2026-12-09

### Added

- Assistant messages render `::preview{file="..."}` inline. HTML opens in the sandboxed preview; other files use the attachment card. Unknown `::name{...}` lines stay off the transcript.
- Clarify prompts show choices, a free-text Other field, and Skip. The client answers the server request, including after a reconnect, and an unknown server request is declined immediately.

### Fixed

- Reply sits on the assistant's message (and on other people in a room), beside the bubble, instead of on your own message.

## 0.4.5 - 2026-12-08

### Fixed

- Saving a bot model sends `{ provider, model }`. The provider comes from the selected model, or from the profile when the model is unchanged or typed by hand. Persona-only saves do not call the model route.
- Gateway validation errors show as `field: message` instead of raw JSON.

## 0.4.4 - 2026-12-08

### Changed

- English is the default interface language. Brazilian Portuguese is chosen when the device language is Portuguese, and Settings can switch either way.
- Repository docs, commit history, and demo copy are in English.

## 0.4.3 - 2026-12-08

### Changed

- Redesigned the Edit bot dialog: segmented tabs, grouped model list, persona field, and a danger zone.
- Profile rename uses a single-segment `PATCH /api/profiles/{name}` body `{ "new_name" }`. An invalid name is blocked in the form. Color and description are saved even when the name does not change.

## 0.4.2 - 2026-12-08

### Fixed

- Composer popovers (slash commands, attachments, send modes, and the model menu) close when a modal, drawer, or preview opens, and they stay under those layers.

## 0.4.1 - 2026-12-08

### Added

- Per-bot skills, toolsets, MCP toggles, model, and persona.
- Editable schedules and per-profile conversation history.
- HTML preview keeps in-page anchors inside the sandbox.

### Changed

- Header model and reasoning use `session.mutate`. Fast mode stays on `config.set`.
- The debug APK is signed with the same debug keystore as 0.4.0.

## 0.4.0 - 2026-12-08

### Added

- In-chat answers for approval, clarify, and secret prompts.
- Per-chat model selection.
- Steer, queue, stop-and-send, and slash commands.

## 0.3.4 - 2026-12-08

### Added

- Sandboxed HTML preview with side-by-side source, in-page anchor scrolling, and external links opened in the system browser.

## 0.3.3 - 2026-12-08

### Added

- Quiet PDF preview, profile tasks for background work, and composer attachments (files, folders, images, URLs, and prompt snippets).

## 0.3.2 - 2026-12-08

### Added

- Lighter sidebar, message replies, last-message previews, profile rename, sticky follow, and authenticated file preview.

## 0.3.1 - 2026-12-08

### Fixed

- A room no longer shows the sent message twice when the gateway rewrites the user event id.

## 0.3.0 - 2026-12-08

### Added

- Tasks panel for running work, schedules, and the current plan, with a shortcut to the Webapp.

## 0.2.6 - 2026-12-08

### Changed

- White chat surface, neutral sidebar, and wide tables kept inside the bubble.

## 0.2.5 - 2026-12-08

### Changed

- Assistant replies render in bubbles. The sidebar shows the start of the last message.

## 0.2.4 - 2026-12-08

### Changed

- Tool and reasoning rows leave the transcript. A transient status line shows what is happening.

## 0.2.3 - 2026-12-08

### Changed

- Chat actions are icon buttons, and each tool call is shown once.

## 0.2.2 - 2026-12-08

### Fixed

- The arm64 APK stores native libraries and `resources.arsc` uncompressed and 16 KB aligned.

## 0.2.1 - 2026-12-08

### Fixed

- Bot Chat lookup no longer sends `title` together with `scope`. A JSON-RPC error stays on screen instead of bouncing back to login.

## 0.2.0 - 2026-12-08

### Changed

- New app id `dev.hermes.bot`, one continuous chat per bot, and rooms when the gateway supports them.

## 0.1.0 - 2026-12-08

### Added

- First Tauri client: password login outside the webview, a one-time gateway ticket, and a single chat session.

[Unreleased]: https://github.com/ID42Studio/hermes-bot/compare/v0.19.1...HEAD
[0.19.1]: https://github.com/ID42Studio/hermes-bot/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.8...v0.19.0
[0.18.8]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.7...v0.18.8
[0.18.7]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.6...v0.18.7
[0.18.6]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.5...v0.18.6
[0.18.5]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.4...v0.18.5
[0.18.4]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.3...v0.18.4
[0.18.3]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.2...v0.18.3
[0.18.2]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.1...v0.18.2
[0.18.1]: https://github.com/ID42Studio/hermes-bot/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/ID42Studio/hermes-bot/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/ID42Studio/hermes-bot/compare/v0.16.2...v0.17.0
[0.16.2]: https://github.com/ID42Studio/hermes-bot/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/ID42Studio/hermes-bot/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.16.0
[0.15.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.15.0
[0.14.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.14.0
[0.13.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.13.0
[0.12.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.12.0
[0.11.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.11.0
[0.10.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.10.0
[0.9.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.9.0
[0.8.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.8.0
[0.7.1]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.7.1
[0.7.0]: https://github.com/ID42Studio/hermes-bot/releases/tag/v0.7.0

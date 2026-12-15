//! Desktop system tray. This module is compiled only for `cfg(desktop)`.
//!
//! Closing the main window hides it. The Quit item is what actually exits.
//! The icon is created once per process and removed on quit.
//!
//! Linux AppIndicator does not emit [`TrayIconEvent::Click`]. A click only
//! opens the icon's menu, and an empty menu is ignored ("About to Show called
//! on an item without submenus"). The icon is therefore created with menu
//! items already attached. On Linux that menu opens on left click. Windows
//! and macOS still toggle the window on left click.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::menu::{IconMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent, Wry};

const TRAY_ID: &str = "hermes";
const RECENT_ITEM_ID: &str = "hermes-tray-recent";
const OPEN_ITEM_ID: &str = "hermes-tray-open";
const SETTINGS_ITEM_ID: &str = "hermes-tray-settings";
const QUIT_ITEM_ID: &str = "hermes-tray-quit";
const CONVERSATION_ITEM_PREFIX: &str = "hermes-tray-conv-";
const RECENT_LIMIT: usize = 5;
const LABEL_LIMIT: usize = 80;
const ICON_B64_LIMIT: usize = 32_000;
const ICON_BYTE_LIMIT: usize = 24_000;
const ICON_EDGE_LIMIT: u32 = 64;

/// Fallback copy. The Rust side has no string catalog. The webview replaces
/// these with the active locale the first time it publishes the tray menu.
const FALLBACK_RECENT_LABEL: &str = "Bots recentes";
const FALLBACK_OPEN_LABEL: &str = "Abrir Hermes Bot";
const FALLBACK_SETTINGS_LABEL: &str = "Configurações…";
const FALLBACK_QUIT_LABEL: &str = "Encerrar Hermes Bot";

/// One tray icon for this process. A window recreate or a frontend reload must
/// not build another. Released only when building the icon fails.
static TRAY_CLAIMED: AtomicBool = AtomicBool::new(false);

pub struct TrayState {
    menu: Menu<Wry>,
    conversations: Mutex<Vec<String>>,
    quitting: AtomicBool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayMenuPayload {
    recent_title: String,
    open_label: String,
    settings_label: String,
    quit_label: String,
    tooltip: String,
    conversations: Vec<TrayConversationDto>,
}

#[derive(Deserialize)]
struct TrayConversationDto {
    id: String,
    title: String,
    #[serde(default)]
    icon: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayAction {
    action: String,
    id: Option<String>,
}

struct TrayEntry {
    id: String,
    title: String,
    icon_png: Option<Vec<u8>>,
}

pub fn install(app: &AppHandle) -> Result<(), String> {
    if !reserve_tray(app.tray_by_id(TRAY_ID).is_some(), &TRAY_CLAIMED) {
        return Ok(());
    }
    if let Err(error) = create_tray(app) {
        release_tray(&TRAY_CLAIMED);
        return Err(error);
    }
    Ok(())
}

/// A second process asked this one to come forward.
///
/// The app does not register a URL scheme and does not use the deep-link plugin,
/// so launch arguments are not forwarded. The new process exits on its own.
pub fn on_second_instance(app: &AppHandle, args: &[String]) {
    // No scheme is registered, so this stays empty.
    let _ = deep_links_from_launch(args);
    // The callback runs on the session-bus thread. Window calls have to run on
    // the GTK thread. `reveal` shows, unminimizes, and focuses the main window
    // (and recreates it when it was destroyed), then focuses again on the next
    // turn, because on Linux `set_focus` does nothing until the window is mapped.
    let handle = app.clone();
    if handle
        .clone()
        .run_on_main_thread(move || reveal(&handle))
        .is_err()
    {
        reveal(app);
    }
}

/// Remove the icon from the panel. Safe to call more than once.
pub fn remove(app: &AppHandle) {
    if let Some(icon) = app.remove_tray_by_id(TRAY_ID) {
        let _ = icon.set_visible(false);
    }
}

fn create_tray(app: &AppHandle) -> Result<(), String> {
    let menu = Menu::new(app).map_err(|error| error.to_string())?;
    // Items have to exist before the icon is registered. AppIndicator reads the
    // menu at that moment, and a menu with no children is ignored on click.
    append_fallback_menu(app, &menu).map_err(|error| error.to_string())?;
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "tray|missing app icon".to_string())?;
    let open_menu_on_left_click = menu_opens_on_left_click(std::env::consts::OS);
    TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .icon(icon)
        .show_menu_on_left_click(open_menu_on_left_click)
        .on_menu_event(|app, event| on_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            // Linux opens the menu instead, and AppIndicator does not emit this.
            if menu_opens_on_left_click(std::env::consts::OS) {
                return;
            }
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|error| error.to_string())?;
    app.manage(TrayState {
        menu,
        conversations: Mutex::new(Vec::new()),
        quitting: AtomicBool::new(false),
    });
    Ok(())
}

/// `true` only for the call that should build the icon.
///
/// An icon Tauri already holds (a reload that raced ahead of this flag) blocks
/// another build, and so does a second call in the same process.
fn reserve_tray(icon_present: bool, claimed: &AtomicBool) -> bool {
    if icon_present {
        claimed.store(true, Ordering::SeqCst);
        return false;
    }
    claimed
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

fn release_tray(claimed: &AtomicBool) {
    claimed.store(false, Ordering::SeqCst);
}

/// AppIndicator on Linux only opens the menu. It does not deliver a click.
fn menu_opens_on_left_click(os: &str) -> bool {
    os == "linux"
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FallbackItem {
    Header(&'static str),
    Action(&'static str, &'static str),
    Separator,
}

/// Header, then the actions. Bot rows are inserted under the header once the
/// webview publishes them.
fn fallback_menu() -> &'static [FallbackItem] {
    &[
        FallbackItem::Header(FALLBACK_RECENT_LABEL),
        FallbackItem::Separator,
        FallbackItem::Action(OPEN_ITEM_ID, FALLBACK_OPEN_LABEL),
        FallbackItem::Action(SETTINGS_ITEM_ID, FALLBACK_SETTINGS_LABEL),
        FallbackItem::Separator,
        FallbackItem::Action(QUIT_ITEM_ID, FALLBACK_QUIT_LABEL),
    ]
}

fn append_fallback_menu(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
    for item in fallback_menu() {
        match item {
            FallbackItem::Header(label) => {
                let header = MenuItem::with_id(app, RECENT_ITEM_ID, label, false, None::<&str>)?;
                menu.append(&header)?;
            }
            FallbackItem::Action(id, label) => {
                let row = MenuItem::with_id(app, id, label, true, None::<&str>)?;
                menu.append(&row)?;
            }
            FallbackItem::Separator => {
                menu.append(&PredefinedMenuItem::separator(app)?)?;
            }
        }
    }
    Ok(())
}

/// Launch arguments that name a URL scheme this app handles.
///
/// The list of schemes is empty. A path, a flag, or `http://127.0.0.1/...`
/// (a gateway address typed into the form) is not a deep link.
fn deep_links_from_launch(args: &[String]) -> Vec<&str> {
    const SCHEMES: &[&str] = &[];
    args.iter()
        .filter(|arg| {
            let Some((scheme, rest)) = arg.split_once(':') else {
                return false;
            };
            rest.starts_with("//")
                && SCHEMES
                    .iter()
                    .any(|owned| scheme.eq_ignore_ascii_case(owned))
        })
        .map(String::as_str)
        .collect()
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let Some(state) = window.try_state::<TrayState>() else {
        return;
    };
    if state.quitting.load(Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    let _ = window.hide();
}

#[tauri::command]
pub async fn tray_set_menu(app: AppHandle, menu: TrayMenuPayload) -> Result<(), String> {
    apply(&app, menu)
}

fn apply(app: &AppHandle, payload: TrayMenuPayload) -> Result<(), String> {
    let menu = app
        .try_state::<TrayState>()
        .map(|state| state.menu.clone())
        .ok_or_else(|| "tray|not installed".to_string())?;
    let rows = normalize_conversations(&payload.conversations);
    rebuild(app, &menu, &payload, &rows).map_err(|error| error.to_string())?;
    if let Some(state) = app.try_state::<TrayState>() {
        let mut ids = state
            .conversations
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        *ids = rows.iter().map(|row| row.id.clone()).collect();
    }
    if let Some(icon) = app.tray_by_id(TRAY_ID) {
        let _ = icon.set_tooltip(Some(plain_label(&payload.tooltip)));
    }
    Ok(())
}

fn rebuild(
    app: &AppHandle,
    menu: &Menu<Wry>,
    payload: &TrayMenuPayload,
    rows: &[TrayEntry],
) -> tauri::Result<()> {
    while menu.remove_at(0)?.is_some() {}
    let title = MenuItem::with_id(
        app,
        RECENT_ITEM_ID,
        plain_label(&payload.recent_title),
        false,
        None::<&str>,
    )?;
    menu.append(&title)?;
    for (index, row) in rows.iter().enumerate() {
        append_bot_row(app, menu, index, row)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let open = MenuItem::with_id(
        app,
        OPEN_ITEM_ID,
        plain_label(&payload.open_label),
        true,
        None::<&str>,
    )?;
    menu.append(&open)?;
    let settings = MenuItem::with_id(
        app,
        SETTINGS_ITEM_ID,
        plain_label(&payload.settings_label),
        true,
        None::<&str>,
    )?;
    menu.append(&settings)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let quit = MenuItem::with_id(
        app,
        QUIT_ITEM_ID,
        plain_label(&payload.quit_label),
        true,
        None::<&str>,
    )?;
    menu.append(&quit)?;
    Ok(())
}

/// Native menus draw an [`IconMenuItem`] image at the leading edge of the row.
fn append_bot_row(
    app: &AppHandle,
    menu: &Menu<Wry>,
    index: usize,
    row: &TrayEntry,
) -> tauri::Result<()> {
    let id = format!("{CONVERSATION_ITEM_PREFIX}{index}");
    if let Some(icon) = row.icon_png.as_deref().and_then(menu_image) {
        let item = IconMenuItem::with_id(app, id, &row.title, true, Some(icon), None::<&str>)?;
        menu.append(&item)?;
        return Ok(());
    }
    let item = MenuItem::with_id(app, id, &row.title, true, None::<&str>)?;
    menu.append(&item)?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MenuCommand {
    Reveal,
    Settings,
    Quit,
    Conversation(usize),
    Ignore,
}

fn menu_command(id: &str) -> MenuCommand {
    match id {
        OPEN_ITEM_ID => MenuCommand::Reveal,
        SETTINGS_ITEM_ID => MenuCommand::Settings,
        QUIT_ITEM_ID => MenuCommand::Quit,
        other => other
            .strip_prefix(CONVERSATION_ITEM_PREFIX)
            .and_then(|value| value.parse::<usize>().ok())
            .map_or(MenuCommand::Ignore, MenuCommand::Conversation),
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    match menu_command(id) {
        MenuCommand::Reveal => reveal(app),
        MenuCommand::Settings => {
            reveal(app);
            let _ = app.emit(
                "tray://action",
                TrayAction {
                    action: "settings".into(),
                    id: None,
                },
            );
        }
        MenuCommand::Quit => quit(app),
        MenuCommand::Conversation(index) => {
            let conversation = app.try_state::<TrayState>().and_then(|state| {
                state
                    .conversations
                    .lock()
                    .unwrap_or_else(|poison| poison.into_inner())
                    .get(index)
                    .cloned()
            });
            if let Some(conversation) = conversation {
                reveal(app);
                let _ = app.emit(
                    "tray://action",
                    TrayAction {
                        action: "conversation".into(),
                        id: Some(conversation),
                    },
                );
            }
        }
        MenuCommand::Ignore => {}
    }
}

pub fn reveal(app: &AppHandle) {
    raise_main_window(app);
    // On Linux, set_focus does nothing until the window is visible, and show is
    // applied on the window thread. Focus again on later turns, without showing
    // a second time, so a tray click that hid the window stays hidden.
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        focus_main_window(&handle);
        let again = handle.clone();
        let _ = handle.run_on_main_thread(move || focus_main_window(&again));
    });
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WindowStep {
    Recreate,
    Show,
    Unminimize,
    Focus,
}

/// Show, unminimize, then focus. A missing window is recreated first.
///
/// A second launch uses the same steps, so Linux brings the existing window
/// forward instead of leaving it hidden in the tray.
fn bring_forward_steps(window_exists: bool) -> &'static [WindowStep] {
    if window_exists {
        &[WindowStep::Show, WindowStep::Unminimize, WindowStep::Focus]
    } else {
        &[
            WindowStep::Recreate,
            WindowStep::Show,
            WindowStep::Unminimize,
            WindowStep::Focus,
        ]
    }
}

fn raise_main_window(app: &AppHandle) {
    let exists = app.get_webview_window("main").is_some();
    for step in bring_forward_steps(exists).iter().copied() {
        apply_window_step(app, step);
    }
}

fn apply_window_step(app: &AppHandle, step: WindowStep) {
    match step {
        WindowStep::Recreate => recreate_main_window(app),
        WindowStep::Show => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
            }
        }
        WindowStep::Unminimize => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
            }
        }
        WindowStep::Focus => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }
    }
}

fn recreate_main_window(app: &AppHandle) {
    let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
    else {
        return;
    };
    // Creating a WebView2 window on the menu-handler stack deadlocks on Windows.
    // Linux has to build the GTK window on this thread, which is the main thread.
    if cfg!(target_os = "windows") {
        let app = app.clone();
        std::thread::spawn(move || {
            if let Ok(window) = build_main_window(&app, &config) {
                present_window(&window);
            }
        });
        return;
    }
    let _ = build_main_window(app, &config);
}

fn build_main_window(
    app: &AppHandle,
    config: &tauri::utils::config::WindowConfig,
) -> tauri::Result<tauri::WebviewWindow> {
    tauri::WebviewWindowBuilder::from_config(app, config)?.build()
}

fn present_window(window: &tauri::WebviewWindow) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn focus_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn toggle(app: &AppHandle) {
    if !toggle_due() {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    if visible && !minimized && focused {
        let _ = window.hide();
    } else {
        reveal(app);
    }
}

fn toggle_due() -> bool {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    let previous = LAST.load(Ordering::SeqCst);
    if now.saturating_sub(previous) < 350 {
        return false;
    }
    LAST.store(now, Ordering::SeqCst);
    true
}

fn quit(app: &AppHandle) {
    if let Some(state) = app.try_state::<TrayState>() {
        state.quitting.store(true, Ordering::SeqCst);
    }
    remove(app);
    app.exit(0);
}

fn normalize_conversations(rows: &[TrayConversationDto]) -> Vec<TrayEntry> {
    rows.iter()
        .filter_map(|row| {
            let id = row.id.trim();
            if id.is_empty() || id.len() > 200 {
                return None;
            }
            Some(TrayEntry {
                id: id.to_string(),
                title: plain_label(&row.title),
                icon_png: icon_png(row.icon.as_deref()),
            })
        })
        .take(RECENT_LIMIT)
        .collect()
}

/// A small PNG the webview drew for one bot avatar. Anything else is dropped
/// and the row stays a plain label.
fn icon_png(raw: Option<&str>) -> Option<Vec<u8>> {
    let text = raw?.trim();
    if text.is_empty() || text.len() > ICON_B64_LIMIT {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text)
        .ok()?;
    if bytes.len() < 8 || bytes.len() > ICON_BYTE_LIMIT {
        return None;
    }
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    Some(bytes)
}

fn menu_image(bytes: &[u8]) -> Option<Image<'static>> {
    let image = Image::from_bytes(bytes).ok()?;
    if image.width() == 0
        || image.height() == 0
        || image.width() > ICON_EDGE_LIMIT
        || image.height() > ICON_EDGE_LIMIT
    {
        return None;
    }
    Some(image)
}

fn plain_label(input: &str) -> String {
    let mut cleaned = String::new();
    for ch in input.chars() {
        if ch == '\n' || ch == '\r' || ch == '\t' || ch.is_control() {
            cleaned.push(' ');
        } else {
            cleaned.push(ch);
        }
    }
    let trimmed = cleaned.trim();
    let mut out = String::new();
    for (index, ch) in trimmed.chars().enumerate() {
        if index >= LABEL_LIMIT {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    if out.is_empty() {
        "…".into()
    } else {
        out
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicBool;

    use super::{
        bring_forward_steps, deep_links_from_launch, fallback_menu, icon_png, menu_command,
        menu_image, menu_opens_on_left_click, normalize_conversations, plain_label, release_tray,
        reserve_tray, FallbackItem, MenuCommand, TrayConversationDto, WindowStep,
        FALLBACK_OPEN_LABEL, FALLBACK_QUIT_LABEL, FALLBACK_RECENT_LABEL, FALLBACK_SETTINGS_LABEL,
        OPEN_ITEM_ID, QUIT_ITEM_ID, SETTINGS_ITEM_ID,
    };

    fn row(id: &str, title: &str) -> TrayConversationDto {
        TrayConversationDto {
            id: id.into(),
            title: title.into(),
            icon: None,
        }
    }

    #[test]
    fn labels_keep_the_trailing_dot_and_drop_blank_rows() {
        assert_eq!(plain_label("  Hermes Bot  🔵\n"), "Hermes Bot  🔵");
        assert_eq!(plain_label(" \n\t "), "…");
        let mut rows = vec![
            row("", "skip"),
            row("bot:a", "Alpha  🔵"),
            row("  ", "nope"),
        ];
        for index in 0..6 {
            rows.push(row(&format!("bot:{index}"), &format!("Bot {index}")));
        }
        let kept = normalize_conversations(&rows);
        assert_eq!(kept.len(), 5);
        assert_eq!(kept[0].id, "bot:a");
        assert_eq!(kept[0].title, "Alpha  🔵");
        assert!(kept.iter().all(|row| !row.id.trim().is_empty()));
    }

    #[test]
    fn the_tray_is_reserved_once_even_if_install_runs_again() {
        let claimed = AtomicBool::new(false);
        assert!(reserve_tray(false, &claimed));
        assert!(!reserve_tray(false, &claimed));
        assert!(!reserve_tray(true, &claimed));
    }

    #[test]
    fn an_icon_that_already_exists_blocks_a_second_one() {
        let claimed = AtomicBool::new(false);
        assert!(!reserve_tray(true, &claimed));
        assert!(!reserve_tray(false, &claimed));
    }

    #[test]
    fn a_failed_install_can_reserve_the_tray_again() {
        let claimed = AtomicBool::new(false);
        assert!(reserve_tray(false, &claimed));
        release_tray(&claimed);
        assert!(reserve_tray(false, &claimed));
    }

    #[test]
    fn a_second_launch_has_no_deep_link_to_forward() {
        let args = vec![
            "/usr/bin/hermes-bot".to_string(),
            "http://127.0.0.1:8642".to_string(),
        ];
        assert!(deep_links_from_launch(&args).is_empty());
    }

    #[test]
    fn linux_opens_the_menu_on_left_click_and_other_desktops_toggle() {
        assert!(menu_opens_on_left_click("linux"));
        assert!(!menu_opens_on_left_click("windows"));
        assert!(!menu_opens_on_left_click("macos"));
    }

    #[test]
    fn the_fallback_menu_matches_the_desktop_tray() {
        assert_eq!(
            fallback_menu(),
            [
                FallbackItem::Header(FALLBACK_RECENT_LABEL),
                FallbackItem::Separator,
                FallbackItem::Action(OPEN_ITEM_ID, FALLBACK_OPEN_LABEL),
                FallbackItem::Action(SETTINGS_ITEM_ID, FALLBACK_SETTINGS_LABEL),
                FallbackItem::Separator,
                FallbackItem::Action(QUIT_ITEM_ID, FALLBACK_QUIT_LABEL),
            ]
        );
        assert_eq!(FALLBACK_RECENT_LABEL, "Bots recentes");
        assert_eq!(FALLBACK_OPEN_LABEL, "Abrir Hermes Bot");
        assert_eq!(FALLBACK_SETTINGS_LABEL, "Configurações…");
        assert_eq!(FALLBACK_QUIT_LABEL, "Encerrar Hermes Bot");
        assert_eq!(menu_command(OPEN_ITEM_ID), MenuCommand::Reveal);
        assert_eq!(menu_command(SETTINGS_ITEM_ID), MenuCommand::Settings);
        assert_eq!(menu_command(QUIT_ITEM_ID), MenuCommand::Quit);
        assert_eq!(
            menu_command("hermes-tray-conv-2"),
            MenuCommand::Conversation(2)
        );
        assert_eq!(menu_command("hermes-tray-conv-"), MenuCommand::Ignore);
    }

    #[test]
    fn a_bot_row_keeps_a_small_png_and_drops_anything_else() {
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let rows = normalize_conversations(&[
            TrayConversationDto {
                id: "bot:atlas".into(),
                title: "Atlas".into(),
                icon: Some(png.into()),
            },
            TrayConversationDto {
                id: "bot:brisa".into(),
                title: "Brisa".into(),
                icon: Some("not-a-png".into()),
            },
        ]);
        let kept = rows[0].icon_png.as_deref().expect("png bytes");
        let image = menu_image(kept).expect("decoded image");
        assert_eq!((image.width(), image.height()), (1, 1));
        assert!(rows[1].icon_png.is_none());
        assert!(icon_png(Some("")).is_none());
    }

    #[test]
    fn a_second_launch_shows_unminimizes_and_focuses_the_existing_window() {
        assert_eq!(
            bring_forward_steps(true),
            [WindowStep::Show, WindowStep::Unminimize, WindowStep::Focus,]
        );
    }

    #[test]
    fn a_destroyed_window_is_recreated_before_it_is_shown() {
        assert_eq!(
            bring_forward_steps(false),
            [
                WindowStep::Recreate,
                WindowStep::Show,
                WindowStep::Unminimize,
                WindowStep::Focus,
            ]
        );
    }
}

//! In-game overlay. Two global keys: price check (trade site search with the chosen stat lines) and item analysis
//! (what the item changes on the open build, computed by the engine). A global key, pressed while Path of Exile 2 is in front, copies the hovered item
//! once (Ctrl+C, the same key a player would press), reads it from the clipboard, then shows a small always-on-top
//! window next to the item. One key press = one action, as GGG's rules for third-party tools ask; the game's memory
//! and files are never touched.
//!
//! Settings (keys, league, size, opacity, position) are saved in the app data folder and edited from the Overlays tab
//! or the overlay's own quick settings.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const LABEL: &str = "overlay";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlaySettings {
    /// Price check key
    pub price_key: String,
    /// Item analysis key: DPS / eHP change on the open build (older settings: the "full mod text" key)
    #[serde(alias = "priceFullKey")]
    pub analyze_key: String,
    /// Trade league id ("" = current challenge league)
    pub league: String,
    /// Overall size (1 = normal)
    pub scale: f64,
    /// Overlay opacity (0.4 to 1)
    pub opacity: f64,
    /// Width in logical pixels at scale 1
    pub width: u32,
    /// "cursor" (next to the item), "left" or "right" (docked on that side of the game), "saved" (where the user
    /// last dragged it: `saved_spot`)
    pub position: String,
    /// Where the user last dragged the overlay, relative to the game window (or the monitor without the game)
    pub saved_spot: Option<SavedSpot>,
    /// Sellers: "online" or "any"
    pub status: String,
    /// Put back what was in the clipboard after the check
    pub restore_clipboard: bool,
    /// Close when the mouse leaves the overlay
    pub close_on_leave: bool,
    /// Seconds the overlay stays open after the mouse leaves it or the game takes the focus back
    pub close_delay: f64,
}

impl Default for OverlaySettings {
    fn default() -> Self {
        Self {
            price_key: "Ctrl+D".into(),
            analyze_key: "Ctrl+Alt+D".into(),
            league: String::new(),
            scale: 1.0,
            opacity: 0.96,
            width: 420,
            position: "cursor".into(),
            saved_spot: None,
            status: "online".into(),
            restore_clipboard: true,
            close_on_leave: false,
            close_delay: 3.0,
        }
    }
}

/// Top-left corner of the overlay as a share of the free room in the area (the game window, or the monitor):
/// 0 = against the left (top) edge, 1 = against the right (bottom) edge. It still fits when the game window moves
/// or changes size, or when the overlay's size changes.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct SavedSpot {
    pub x: f64,
    pub y: f64,
}

/// Widths the Overlays tab offers (logical pixels at scale 1): a hand resize stays inside them.
const MIN_WIDTH: u32 = 320;
const MAX_WIDTH: u32 = 640;

#[derive(Default)]
pub struct OverlayState {
    pub settings: Mutex<OverlaySettings>,
    /// Game window that had the focus when the key was pressed (given back on close)
    game: Mutex<isize>,
    /// Game window `show()` placed the overlay in (0: the monitor), the area a dragged spot is measured in
    placed_in: Mutex<isize>,
    /// Last position and size this app gave the overlay: a move or resize to anything else is the user's
    placed_pos: Mutex<Option<(i32, i32)>>,
    placed_size: Mutex<Option<(u32, u32)>>,
    /// Last content height `fit()` was given (CSS pixels), applied again after a hand resize
    content_height: Mutex<f64>,
    /// Last item shown (the overlay window asks for it when it loads)
    last: Mutex<Option<ItemEvent>>,
    /// Keys that could not be bound at the last change
    pub failed: Mutex<Vec<String>>,
}

/// What the overlay shows: the copied item text, or why there is none.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ItemEvent {
    pub text: Option<String>,
    /// "price" (price check) or "analyze" (gain on the build)
    pub mode: String,
    /// "admin": the game runs as administrator and this app does not; "nothing": no item under the cursor
    pub problem: Option<String>,
    pub test: bool,
}

fn settings_file(_app: &AppHandle) -> Option<std::path::PathBuf> {
    crate::paths::app_data().map(|d| d.join("overlay.json"))
}

pub fn load_settings(app: &AppHandle) -> OverlaySettings {
    settings_file(app)
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_settings(app: &AppHandle, s: &OverlaySettings) -> Result<(), String> {
    let f = settings_file(app).ok_or("No application data folder")?;
    if let Some(dir) = f.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    crate::paths::write_atomic(&f, serde_json::to_string_pretty(s).unwrap()).map_err(|e| e.to_string())
}

/// (Re)binds the global keys. Returns the keys that could not be bound (used by another app, or invalid).
pub fn register_keys(app: &AppHandle, s: &OverlaySettings) -> Vec<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut failed = Vec::new();
    for (key, mode) in [(s.price_key.clone(), "price"), (s.analyze_key.clone(), "analyze")] {
        if key.trim().is_empty() {
            continue;
        }
        let res = gs.on_shortcut(key.as_str(), move |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                std::thread::spawn(move || price_check(&app, mode));
            }
        });
        if let Err(e) = res {
            eprintln!("[overlay] cannot bind {key}: {e}");
            failed.push(key);
        }
    }
    failed
}

/// Keys another app held at start (often a copy of this app being closed, or a tool started before) are tried
/// again every few seconds until they are free.
pub fn retry_keys(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(5));
        let st = app.state::<OverlayState>();
        if st.failed.lock().unwrap().is_empty() {
            continue;
        }
        let settings = st.settings.lock().unwrap().clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let h = app.clone();
        // Keys are bound on the main thread, as at start
        if app.run_on_main_thread(move || { let _ = tx.send(register_keys(&h, &settings)); }).is_err() {
            return;
        }
        if let Ok(failed) = rx.recv() {
            if failed.is_empty() {
                eprintln!("[overlay] keys bound after retry");
            }
            *st.failed.lock().unwrap() = failed;
        }
    });
}

/// Creates the (hidden) overlay window at start.
pub fn create_window(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("PoE 2 Companion overlay")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Resizable for the width (its edges, or the grip in its corner); the height follows the content (fit).
        // Not maximizable: a double click on the title would fill the screen.
        .resizable(true)
        .maximizable(false)
        .visible(false)
        .focused(false)
        .inner_size(420.0, 520.0)
        .build()?;
    // Moves and resizes come in many events while the user drags: they are gathered, and acted on once the
    // window has been still for a moment
    let (tx, rx) = std::sync::mpsc::channel::<WinChange>();
    w.on_window_event(move |e| {
        let change = match e {
            WindowEvent::Moved(p) => WinChange::Moved(p.x, p.y),
            WindowEvent::Resized(z) => WinChange::Resized(z.width, z.height),
            _ => return,
        };
        let _ = tx.send(change);
    });
    let app = app.clone();
    std::thread::spawn(move || {
        use std::sync::mpsc::RecvTimeoutError;
        while let Ok(first) = rx.recv() {
            let (mut moved, mut resized) = (false, false);
            let mut note = |c: WinChange| match c {
                WinChange::Moved(x, y) => moved |= by_user_pos(&app, x, y),
                WinChange::Resized(w, h) => resized |= by_user_size(&app, w, h),
            };
            note(first);
            loop {
                match rx.recv_timeout(std::time::Duration::from_millis(400)) {
                    Ok(c) => note(c),
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if moved || resized {
                user_changed(&app, moved, resized);
            }
        }
    });
    Ok(())
}

enum WinChange {
    Moved(i32, i32),
    Resized(u32, u32),
}

/// A move that does not end where this app put the window is the user's (before the first show, none is).
fn by_user_pos(app: &AppHandle, x: i32, y: i32) -> bool {
    app.state::<OverlayState>().placed_pos.lock().unwrap().is_some_and(|(px, py)| (x - px).abs() > 1 || (y - py).abs() > 1)
}

fn by_user_size(app: &AppHandle, w: u32, h: u32) -> bool {
    app.state::<OverlayState>()
        .placed_size
        .lock()
        .unwrap()
        .is_some_and(|(pw, ph)| (w as i32 - pw as i32).abs() > 1 || (h as i32 - ph as i32).abs() > 1)
}

/// Our own moves and resizes are noted before they are made, so their window events are told apart from the user's.
fn place(app: &AppHandle, w: &tauri::WebviewWindow, pos: Option<(i32, i32)>, size: Option<(u32, u32)>) {
    let st = app.state::<OverlayState>();
    if let Some((width, height)) = size {
        *st.placed_size.lock().unwrap() = Some((width, height));
        let _ = w.set_size(PhysicalSize::new(width, height));
    }
    if let Some((x, y)) = pos {
        *st.placed_pos.lock().unwrap() = Some((x, y));
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

/// Area the overlay stays in: the game window, or the monitor the overlay is on.
fn area(w: &tauri::WebviewWindow, game: Option<isize>) -> (i32, i32, i32, i32) {
    game.and_then(win::window_rect)
        .or_else(|| w.current_monitor().ok().flatten().map(|m| {
            let p = m.position();
            let z = m.size();
            (p.x, p.y, p.x + z.width as i32, p.y + z.height as i32)
        }))
        .unwrap_or((0, 0, 1920, 1080))
}

/// The user moved or resized the overlay (the window has been still for a moment): a resize keeps its width in the
/// settings and gives the height back to the content; a move keeps the spot, and the overlay opens there next time.
fn user_changed(app: &AppHandle, moved: bool, resized: bool) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let st = app.state::<OverlayState>();
    let mut s = st.settings.lock().unwrap().clone();
    let before = (s.width, s.position.clone(), s.saved_spot);
    let k = w.scale_factor().unwrap_or(1.0);
    if resized {
        if let Ok(z) = w.outer_size() {
            // In steps of 10, like the Overlays tab's Width slider
            let width = (((z.width as f64 / (s.scale * k)) / 10.0).round() as u32 * 10).clamp(MIN_WIDTH, MAX_WIDTH);
            s.width = width;
            let fitted = (width as f64 * s.scale * k).round() as u32;
            if (fitted as i32 - z.width as i32).abs() > 1 {
                place(app, &w, None, Some((fitted, z.height)));
            }
        }
        let css = *st.content_height.lock().unwrap();
        if css > 0.0 {
            fit(app, css);
        }
    }
    if moved {
        let game = *st.placed_in.lock().unwrap();
        let (l, t, r, b) = area(&w, (game != 0).then_some(game));
        if let (Ok(p), Ok(z)) = (w.outer_position(), w.outer_size()) {
            let share = |v: i32, lo: i32, room: i32| if room > 0 { ((v - lo) as f64 / room as f64).clamp(0.0, 1.0) } else { 0.0 };
            s.saved_spot = Some(SavedSpot {
                x: share(p.x, l, r - l - z.width as i32),
                y: share(p.y, t, b - t - z.height as i32),
            });
            s.position = "saved".into();
        }
    }
    if (s.width, s.position.clone(), s.saved_spot) == before {
        return;
    }
    // Only the fields changed here are written over the current settings (saved from a page meanwhile)
    let s = {
        let mut cur = st.settings.lock().unwrap();
        cur.width = s.width;
        cur.position = s.position;
        cur.saved_spot = s.saved_spot;
        cur.clone()
    };
    if let Err(e) = save_settings(app, &s) {
        eprintln!("[overlay] cannot save the overlay's place: {e}");
    }
    // The Overlays tab and the overlay's quick settings show the new values
    let _ = app.emit("overlay-settings", s);
}

/// Key pressed: copy the hovered item if the game is in front, then show the overlay.
/// One price check at a time: a second press (or key repeat) while one runs would copy over its clipboard backup.
static CHECKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn price_check(app: &AppHandle, mode: &str) {
    use std::sync::atomic::Ordering;
    if CHECKING.swap(true, Ordering::SeqCst) {
        return;
    }
    struct Done;
    impl Drop for Done {
        fn drop(&mut self) {
            CHECKING.store(false, Ordering::SeqCst);
        }
    }
    let _done = Done;
    let Some(game) = win::foreground_game() else { return };
    *app.state::<OverlayState>().game.lock().unwrap() = game;
    let restore = app.state::<OverlayState>().settings.lock().unwrap().restore_clipboard;

    // The game ignores keys sent by a program with fewer rights (Windows UIPI)
    if win::is_elevated(game) && !win::self_elevated() {
        show(app, ItemEvent { text: None, mode: mode.into(), problem: Some("admin".into()), test: false }, Some(game));
        return;
    }
    // Price check: the advanced copy (Ctrl+Alt+C) gives each affix's tier and roll range
    let text = win::copy_item(mode == "price", restore);
    let problem = if text.is_none() { Some("nothing".into()) } else { None };
    show(app, ItemEvent { text, mode: mode.into(), problem, test: false }, Some(game));
}

/// Places and shows the overlay, then sends it the item.
pub fn show(app: &AppHandle, ev: ItemEvent, game: Option<isize>) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let s = app.state::<OverlayState>().settings.lock().unwrap().clone();
    let k = w.scale_factor().unwrap_or(1.0);
    let width = (s.width as f64 * s.scale * k).round() as i32;
    let spot = s.saved_spot.filter(|_| s.position == "saved");
    // At the saved spot the overlay keeps its last height (fitted to the content), so a spot near the bottom stays
    // there; elsewhere it starts tall and fit() shrinks it
    let height = match (spot, w.outer_size()) {
        (Some(_), Ok(z)) if z.height >= 80 => z.height as i32,
        _ => (560.0 * s.scale * k).round() as i32,
    };
    let (cx, cy) = win::cursor();
    // Area to stay in: the game window, or the monitor under the cursor
    let (l, t, r, b) = area(&w, game);
    let (mut x, mut y) = match s.position.as_str() {
        "left" => (l + 16, t + (b - t - height) / 2),
        "right" => (r - width - 16, t + (b - t - height) / 2),
        "saved" if spot.is_some() => {
            let p = spot.unwrap();
            let x = l + (p.x.clamp(0.0, 1.0) * (r - l - width).max(0) as f64).round() as i32;
            let y = t + (p.y.clamp(0.0, 1.0) * (b - t - height).max(0) as f64).round() as i32;
            (x, y)
        }
        _ => {
            // Next to the item, on the side with room
            let x = if cx + 24 + width <= r { cx + 24 } else { cx - 24 - width };
            (x, cy - height / 3)
        }
    };
    x = x.clamp(l, (r - width).max(l));
    y = y.clamp(t, (b - height).max(t));
    // A hand resize stays within the widths the Overlays tab offers
    let _ = w.set_min_size(Some(LogicalSize::new(MIN_WIDTH as f64 * s.scale, 40.0)));
    let _ = w.set_max_size(Some(LogicalSize::new(MAX_WIDTH as f64 * s.scale, 100_000.0)));
    *app.state::<OverlayState>().placed_in.lock().unwrap() = game.unwrap_or(0);
    place(app, &w, Some((x, y)), Some((width as u32, height as u32)));
    *app.state::<OverlayState>().last.lock().unwrap() = Some(ev.clone());
    let _ = w.show();
    let _ = w.set_always_on_top(true);
    // Windows refuses the focus to an app in the background: take it the way it allows (so Esc and typing work
    // at once, and a click back in the game closes the overlay)
    match w.hwnd() {
        Ok(h) => win::take_focus(h.0 as isize),
        Err(_) => {
            let _ = w.set_focus();
        }
    }
    let _ = app.emit_to(LABEL, "overlay-item", ev);
}

/// Fits the overlay's height to its content (CSS pixels), staying inside the game window (or the monitor): it
/// grows upwards when there is no room below. Above the available height, the overlay scrolls.
pub fn fit(app: &AppHandle, css_height: f64) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    *app.state::<OverlayState>().content_height.lock().unwrap() = css_height;
    let k = w.scale_factor().unwrap_or(1.0);
    let game = *app.state::<OverlayState>().game.lock().unwrap();
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) else { return };
    let (t, b) = (game != 0)
        .then(|| win::window_rect(game))
        .flatten()
        .map(|(_, t, _, b)| (t, b))
        .or_else(|| w.current_monitor().ok().flatten().map(|m| (m.position().y, m.position().y + m.size().height as i32)))
        .unwrap_or((0, 1080));
    let height = ((css_height * k).ceil() as i32).clamp(80, (b - t).max(80));
    if (height - size.height as i32).abs() <= 1 {
        return;
    }
    let y = pos.y.min(b - height).max(t);
    place(app, &w, (y != pos.y).then_some((pos.x, y)), Some((size.width, height as u32)));
}

/// Hides the overlay and gives the focus back to the game.
pub fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
    let game = *app.state::<OverlayState>().game.lock().unwrap();
    if game != 0 {
        win::focus(game);
    }
}

pub fn last_item(app: &AppHandle) -> Option<ItemEvent> {
    app.state::<OverlayState>().last.lock().unwrap().clone()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// PoE 2 window found
    pub game_running: bool,
    /// The game runs as administrator
    pub game_elevated: bool,
    /// This app runs as administrator
    pub app_elevated: bool,
    /// Keys that could not be bound
    pub failed_keys: Vec<String>,
}

pub fn status(failed_keys: Vec<String>) -> Status {
    let game = win::find_game();
    Status {
        game_running: game.is_some(),
        game_elevated: game.map(win::is_elevated).unwrap_or(false),
        app_elevated: win::self_elevated(),
        failed_keys,
    }
}

/// League list of the official trade site (PoE 2 realm): the current leagues come first.
pub fn leagues() -> Result<Vec<(String, String)>, String> {
    let v: serde_json::Value = crate::paths::HTTP.get("https://www.pathofexile.com/api/trade2/data/leagues")
        .set("User-Agent", crate::paths::USER_AGENT)
        .call()
        .map_err(|e| format!("Could not get the league list: {e}"))?
        .into_json()
        .map_err(|e| e.to_string())?;
    Ok(v["result"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|l| l["realm"].as_str().unwrap_or("poe2") == "poe2")
                .filter_map(|l| Some((l["id"].as_str()?.to_string(), l["text"].as_str().unwrap_or(l["id"].as_str()?).to_string())))
                .collect()
        })
        .unwrap_or_default())
}

/// Starts the app again as administrator (Windows asks for confirmation), then closes this one.
pub fn restart_as_admin(app: &AppHandle) -> Result<(), String> {
    win::run_as_admin()?;
    app.exit(0);
    Ok(())
}

// ---------------------------------------------------------------------------
// Windows calls

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, HWND, RECT};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_MENU, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_SHIFT};
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetCursorPos, GetForegroundWindow, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, SetForegroundWindow, SW_SHOWNORMAL,
    };

    const GAME_TITLE: &str = "Path of Exile 2";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    fn title(h: HWND) -> String {
        let mut buf = [0u16; 256];
        let n = unsafe { GetWindowTextW(h, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn exe_name(h: HWND) -> String {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h, &mut pid) };
        let proc = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if proc.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(proc, 0, buf.as_mut_ptr(), &mut len) };
        unsafe { CloseHandle(proc) };
        if ok == 0 {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/']).next().unwrap_or_default().to_lowercase()
    }

    /// The game window, if it is the one in front.
    pub fn foreground_game() -> Option<isize> {
        let h = unsafe { GetForegroundWindow() };
        if h.is_null() {
            return None;
        }
        let is_game = title(h) == GAME_TITLE || exe_name(h).starts_with("pathofexile");
        is_game.then_some(h as isize)
    }

    pub fn find_game() -> Option<isize> {
        let t = wide(GAME_TITLE);
        let h = unsafe { FindWindowW(std::ptr::null(), t.as_ptr()) };
        (!h.is_null()).then_some(h as isize)
    }

    fn token_elevated(proc: HANDLE) -> Option<bool> {
        let mut token: HANDLE = std::ptr::null_mut();
        if unsafe { OpenProcessToken(proc, TOKEN_QUERY, &mut token) } == 0 {
            return None;
        }
        let mut e = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut len = 0u32;
        let ok = unsafe {
            GetTokenInformation(token, TokenElevation, &mut e as *mut _ as *mut c_void, std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut len)
        };
        unsafe { CloseHandle(token) };
        (ok != 0).then_some(e.TokenIsElevated != 0)
    }

    pub fn self_elevated() -> bool {
        token_elevated(unsafe { GetCurrentProcess() }).unwrap_or(false)
    }

    /// Does the window's process run as administrator? A process we may not inspect is one with more rights.
    pub fn is_elevated(h: isize) -> bool {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h as HWND, &mut pid) };
        let proc = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if proc.is_null() {
            return true;
        }
        let r = token_elevated(proc).unwrap_or(true);
        unsafe { CloseHandle(proc) };
        r
    }

    pub fn cursor() -> (i32, i32) {
        let mut p = windows_sys::Win32::Foundation::POINT { x: 0, y: 0 };
        unsafe { GetCursorPos(&mut p) };
        (p.x, p.y)
    }

    pub fn window_rect(h: isize) -> Option<(i32, i32, i32, i32)> {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        (unsafe { GetWindowRect(h as HWND, &mut r) } != 0).then_some((r.left, r.top, r.right, r.bottom))
    }

    pub fn focus(h: isize) {
        unsafe { SetForegroundWindow(h as HWND) };
    }

    /// Brings our window in front with the focus: the thread of the window in front is attached to ours for the
    /// call, which Windows accepts from a background app.
    pub fn take_focus(h: isize) {
        use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows_sys::Win32::UI::WindowsAndMessaging::BringWindowToTop;
        unsafe {
            let front = GetForegroundWindow();
            let theirs = if front.is_null() { 0 } else { GetWindowThreadProcessId(front, std::ptr::null_mut()) };
            let ours = GetCurrentThreadId();
            let attach = theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, 1) != 0;
            BringWindowToTop(h as HWND);
            SetForegroundWindow(h as HWND);
            if attach {
                AttachThreadInput(ours, theirs, 0);
            }
        }
    }

    fn key(vk: u16, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } },
        }
    }

    fn send(keys: &[INPUT]) {
        unsafe { SendInput(keys.len() as u32, keys.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }

    /// One Ctrl+C (Ctrl+Alt+C for the full mod text) to the game, then reads the item from the clipboard.
    enum Saved {
        Text(String),
        Image(arboard::ImageData<'static>),
        Nothing,
    }

    pub fn copy_item(full: bool, restore: bool) -> Option<String> {
        let mut cb = arboard::Clipboard::new().ok()?;
        // What the clipboard held (text, or a picture) is put back afterwards
        let before = match cb.get_text() {
            Ok(t) => Saved::Text(t),
            Err(_) => cb.get_image().map(|i| Saved::Image(i.to_owned_img())).unwrap_or(Saved::Nothing),
        };
        let sentinel = "__poe2-companion-price-check__";
        // Another app may hold the clipboard for a moment: without the marker in place, what was there before
        // (anything the user copied) would be read back as the item, so no copy is made at all
        let mut marked = false;
        for _ in 0..5 {
            if cb.set_text(sentinel).is_ok() && cb.get_text().is_ok_and(|t| t == sentinel) {
                marked = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if !marked {
            return None;
        }

        // Let go of the keys still held for the shortcut (Alt or Shift would change the copy)
        let release: Vec<INPUT> = [VK_MENU, VK_LMENU, VK_RMENU, VK_SHIFT, VK_LSHIFT, VK_RSHIFT, VK_CONTROL, VK_LCONTROL, VK_RCONTROL]
            .iter()
            .map(|&k| key(k, true))
            .collect();
        send(&release);
        std::thread::sleep(Duration::from_millis(15));
        let c = b'C' as u16;
        let mut down = vec![key(VK_CONTROL, false)];
        if full {
            down.push(key(VK_MENU, false));
        }
        down.push(key(c, false));
        send(&down);
        // The game sometimes misses a key release sent right away
        std::thread::sleep(Duration::from_millis(12));
        let mut up = vec![key(c, true)];
        if full {
            up.push(key(VK_MENU, true));
        }
        up.push(key(VK_CONTROL, true));
        send(&up);

        let start = Instant::now();
        let mut text = None;
        while start.elapsed() < Duration::from_millis(600) {
            std::thread::sleep(Duration::from_millis(40));
            if let Ok(t) = cb.get_text()
                && t != sentinel {
                    text = Some(t);
                    break;
                }
        }
        if restore || text.is_none() {
            std::thread::sleep(Duration::from_millis(60));
            match before {
                Saved::Text(t) => {
                    let _ = cb.set_text(t);
                }
                Saved::Image(i) => {
                    let _ = cb.set_image(i);
                }
                // Something else (files…) cannot be put back: only take our marker away
                Saved::Nothing => {
                    let _ = cb.clear();
                }
            }
        }
        text
    }

    pub fn run_as_admin() -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = wide(&exe.to_string_lossy());
        let verb = wide("runas");
        let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), exe.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
        if (r as isize) <= 32 {
            return Err("Windows did not start the app as administrator (cancelled?).".into());
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod win {
    pub fn foreground_game() -> Option<isize> {
        None
    }
    pub fn find_game() -> Option<isize> {
        None
    }
    pub fn self_elevated() -> bool {
        false
    }
    pub fn is_elevated(_h: isize) -> bool {
        false
    }
    pub fn cursor() -> (i32, i32) {
        (0, 0)
    }
    pub fn window_rect(_h: isize) -> Option<(i32, i32, i32, i32)> {
        None
    }
    pub fn focus(_h: isize) {}
    pub fn take_focus(_h: isize) {}
    pub fn copy_item(_full: bool, _restore: bool) -> Option<String> {
        None
    }
    pub fn run_as_admin() -> Result<(), String> {
        Err("Windows only".into())
    }
}

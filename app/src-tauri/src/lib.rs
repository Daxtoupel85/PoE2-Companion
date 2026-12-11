mod applog;
mod appupdate;
mod buildsite;
mod paths;
mod prices;
mod trade;
mod builds;
mod engine;
mod treeart;
mod updater;
mod overlay;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use engine::{BuildSummary, Engine, GemReport, PassiveReport, VariantResult};
use tauri::{Manager, State};

/// PoB builds folder and active watcher (kept alive here), plus the app's own folder
/// (Documents\PoE 2 Companion\Builds) where builds are sorted into subfolders.
struct BuildsState {
    dir: PathBuf,
    app_dir: PathBuf,
    _watcher: Mutex<Option<builds::Watcher>>,
}

/// The calculation engines. 0 is the app's own, started with the app. 1 is started on demand when the split view
/// shows a second build (each engine holds one build at a time) and stopped when that pane closes.
struct Engines {
    main: Engine,
    extra: Mutex<Option<Engine>>,
}

impl Engines {
    fn get(&self, id: Option<usize>) -> Result<Engine, String> {
        match id.unwrap_or(0) {
            0 => Ok(self.main.clone()),
            1 => self.extra.lock().map_err(|e| e.to_string())?.clone().ok_or_else(|| "The second engine is not running".to_string()),
            n => Err(format!("Unknown engine {n}")),
        }
    }
}

/// Runs a blocking engine job without freezing the interface.
async fn blocking<R: Send + 'static>(f: impl FnOnce() -> Result<R, String> + Send + 'static) -> Result<R, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
struct GameBuildFile {
    name: String,
    text: String,
}

/// Reads a build from the game's build planner: one .build file, or every .build file of a zip (a guide in stages).
#[tauri::command]
async fn read_game_build(path: String) -> Result<Vec<GameBuildFile>, String> {
    blocking(move || {
        use std::io::Read;
        const MAX: u64 = 4 * 1024 * 1024;
        let lower = path.to_lowercase();
        let stem = |p: &str| std::path::Path::new(p).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        if lower.ends_with(".build") {
            let meta = std::fs::metadata(&path).map_err(|e| format!("Cannot read the file: {e}"))?;
            if meta.len() > MAX {
                return Err("This file is too big for a build".into());
            }
            let text = std::fs::read_to_string(&path).map_err(|e| format!("Cannot read the file: {e}"))?;
            return Ok(vec![GameBuildFile { name: stem(&path), text }]);
        }
        if !lower.ends_with(".zip") {
            return Err("Choose a .build file or a .zip of .build files".into());
        }
        let file = std::fs::File::open(&path).map_err(|e| format!("Cannot read the file: {e}"))?;
        let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Not a readable zip: {e}"))?;
        let mut out = Vec::new();
        for i in 0..zip.len() {
            let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
            let Ok(name) = f.name().map(|n| n.to_string()) else { continue };
            if f.is_dir() || !name.to_lowercase().ends_with(".build") {
                continue;
            }
            if f.size() > MAX || out.len() >= 40 {
                continue;
            }
            let mut text = String::new();
            f.read_to_string(&mut text).map_err(|e| format!("{name}: {e}"))?;
            out.push(GameBuildFile { name: stem(&name), text });
        }
        if out.is_empty() {
            return Err("This zip holds no .build file".into());
        }
        Ok(out)
    })
    .await
}

/// Writes build planner files: one .build as is, or several in a zip (one per loadout).
#[tauri::command]
async fn write_game_build(path: String, files: Vec<(String, String)>) -> Result<(), String> {
    blocking(move || {
        use std::io::Write;
        let clean = |s: &str| s.chars().map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect::<String>();
        if path.to_lowercase().ends_with(".build") {
            let text = files.first().map(|f| f.1.clone()).ok_or("Nothing to write")?;
            return std::fs::write(&path, text).map_err(|e| format!("Cannot write the file: {e}"));
        }
        let file = std::fs::File::create(&path).map_err(|e| format!("Cannot write the file: {e}"))?;
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut used = std::collections::HashSet::new();
        for (name, text) in &files {
            let mut n = format!("{}.build", clean(name));
            let mut k = 2;
            while !used.insert(n.clone()) {
                n = format!("{} {k}.build", clean(name));
                k += 1;
            }
            zip.start_file(n, opts).map_err(|e| e.to_string())?;
            zip.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
}

/// Loads a build from a PoB .xml file.
#[tauri::command]
async fn load_build_file(engines: State<'_, Engines>, engine_id: Option<usize>, path: String) -> Result<BuildSummary, String> {
    let engine = engines.get(engine_id)?;
    xml_path(&path)?;
    blocking(move || {
        let xml = std::fs::read_to_string(&path).map_err(|e| format!("Cannot read the file: {e}"))?;
        let name = std::path::Path::new(&path)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        engine.load_xml(xml, name)
    })
    .await
}

/// Loads a build from a PoB build code, or from a link to one (pobb.in, poe.ninja, Maxroll, poe2db, Pastebin…).
#[tauri::command]
async fn load_build_code(engines: State<'_, Engines>, engine_id: Option<usize>, code: String) -> Result<BuildSummary, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || {
        // A build link (pobb.in, poe.ninja, Maxroll…): download the code it points to
        let code = if buildsite::is_link(&code) { buildsite::fetch_code(&code)? } else { code };
        let xml = engine::decode_build_code(&code)?;
        engine.load_xml(xml, "Imported build".into())
    })
    .await
}

/// Tries an item on the loaded build and returns the stats before/after.
#[tauri::command]
async fn try_item(engines: State<'_, Engines>, engine_id: Option<usize>, item: String, slot: Option<String>) -> Result<VariantResult, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine.try_item(item, slot)).await
}

/// Ranks support gems for the main skill of the loaded build.
#[tauri::command]
async fn gem_report(engines: State<'_, Engines>, engine_id: Option<usize>) -> Result<GemReport, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine.gem_report()).await
}

/// Passives to take (up to `max_depth` points away) and passives to remove.
#[tauri::command]
async fn passive_report(engines: State<'_, Engines>, engine_id: Option<usize>, max_depth: u32) -> Result<PassiveReport, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine.passive_report(max_depth.clamp(1, 10))).await
}

/// Generic entry point for the pages: calls `__studio[func](args)` in the engine.
#[tauri::command]
async fn studio(engines: State<'_, Engines>, engine_id: Option<usize>, func: String, args: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let engine = engines.get(engine_id)?;
    let name = func.clone();
    let r = blocking(move || engine.studio(func, args.unwrap_or(serde_json::Value::Null))).await;
    if let Err(e) = &r {
        applog::write("engine", &format!("{name}: {e}"));
    }
    r
}

/// An error seen by the interface (uncaught error, failed promise), written to the log.
#[tauri::command]
fn log_error(source: String, message: String) {
    applog::write(&format!("ui:{}", source.chars().take(40).collect::<String>()), &message);
}

/// Text a tester can paste to report a problem: versions, Windows, last log lines.
/// The user's folder is replaced by `~` so the report carries no account name.
#[tauri::command]
async fn log_report(app: tauri::AppHandle) -> Result<String, String> {
    let version = app.package_info().version.to_string();
    blocking(move || Ok(problem_report(&version))).await
}

fn problem_report(app_version: &str) -> String {
    let info = updater::info(&engine::find_engine_dir());
    let mut ver = std::process::Command::new("cmd");
    ver.args(["/C", "ver"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        ver.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash
    }
    let os = ver
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let mut text = format!(
        "PoE 2 Companion{} {}
Path of Building engine {} ({})
{}

--- last log lines ---
{}",
        if paths::IS_TEST { " Test" } else { "" },
        app_version,
        info.version,
        info.source,
        os,
        applog::tail(200)
    );
    // Hide the account name: the user folder in any case, with \ or / (Lua prints paths with /)
    if let Some(home) = std::env::var_os("USERPROFILE").map(|h| h.to_string_lossy().to_string())
        && !home.is_empty()
    {
        for form in [home.clone(), home.replace('\\', "/")] {
            text = replace_ignore_case(&text, &form, "~");
        }
    }
    text
}

fn replace_ignore_case(text: &str, from: &str, to: &str) -> String {
    let lower = text.to_lowercase();
    let needle = from.to_lowercase();
    // Lowercasing can change byte lengths for some characters: then only the exact form is replaced
    if lower.len() != text.len() || needle.len() != from.len() || needle.is_empty() {
        return text.replace(from, to);
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (i, _) in lower.match_indices(&needle) {
        out.push_str(&text[last..i]);
        out.push_str(to);
        last = i + needle.len();
    }
    out.push_str(&text[last..]);
    out
}

/// Opens the folder holding the log files.
#[tauri::command]
fn log_folder() -> Result<(), String> {
    let dir = applog::dir().ok_or("No application data folder")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer").arg(dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Saves the loaded build to an .xml file (PoB format).
#[tauri::command]
async fn save_build(engines: State<'_, Engines>, engine_id: Option<usize>, path: String) -> Result<(), String> {
    let engine = engines.get(engine_id)?;
    xml_path(&path)?;
    blocking(move || paths::write_atomic(Path::new(&path), engine.save_xml()?).map_err(|e| format!("Cannot save the build: {e}"))).await
}

/// Build files are read and written only as .xml files (never another kind of file the front end would name).
fn xml_path(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    // No network path (\\host\share, \\?\UNC\…): opening one makes Windows sign in to that host
    let network = path.starts_with("\\\\") || path.starts_with("//");
    let ok = !network && p.is_absolute() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("xml"));
    if ok { Ok(()) } else { Err("A build file must be an .xml file".into()) }
}

/// Waits for the engine to finish loading (returns an error if it failed).
#[tauri::command]
async fn engine_ready(engines: State<'_, Engines>, engine_id: Option<usize>) -> Result<(), String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine.call(|_| Ok(()))).await
}

/// Starts the second engine (split view with two builds) if it is not running, and waits until it has loaded.
#[tauri::command]
async fn engine_open(engines: State<'_, Engines>) -> Result<(), String> {
    let engine = {
        let mut extra = engines.extra.lock().map_err(|e| e.to_string())?;
        extra.get_or_insert_with(|| Engine::start(engine::find_engine_dir())).clone()
    };
    blocking(move || engine.call(|_| Ok(()))).await
}

/// Stops the second engine: its thread ends once the calls in progress are done, and its memory is freed.
#[tauri::command]
fn engine_close(engines: State<'_, Engines>) -> Result<(), String> {
    let extra = engines.extra.lock().map_err(|e| e.to_string())?.take();
    drop(extra);
    Ok(())
}

/// Loads a build given as PoB XML (a build tab moved to the second engine).
#[tauri::command]
async fn load_build_xml(engines: State<'_, Engines>, engine_id: Option<usize>, xml: String, name: String) -> Result<BuildSummary, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine.load_xml(xml, name)).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BuildList {
    dir: String,
    builds: Vec<builds::BuildFile>,
    app_dir: String,
    app_builds: Vec<builds::BuildFile>,
    /// Subfolders of the app folder (empty ones included), relative paths with "/".
    app_folders: Vec<String>,
}

/// Lists the .xml builds saved by PoB and those in the app folder.
#[tauri::command]
async fn list_builds(state: State<'_, BuildsState>) -> Result<BuildList, String> {
    let (dir, app_dir) = (state.dir.clone(), state.app_dir.clone());
    blocking(move || {
        Ok(BuildList {
            dir: dir.to_string_lossy().into_owned(),
            builds: builds::list(&dir),
            app_dir: app_dir.to_string_lossy().into_owned(),
            app_builds: builds::list(&app_dir),
            app_folders: builds::folders(&app_dir),
        })
    })
    .await
}

/// Creates a subfolder (e.g. "0.3/League start") in the app's builds folder.
#[tauri::command]
fn create_build_folder(state: State<'_, BuildsState>, folder: String) -> Result<String, String> {
    let dir = builds::safe_join(&state.app_dir, &folder)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create the folder: {e}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Saves the loaded build under a name, in a subfolder of the app folder. Returns the path.
#[tauri::command]
async fn save_build_as(engines: State<'_, Engines>, engine_id: Option<usize>, state: State<'_, BuildsState>, folder: String, name: String) -> Result<String, String> {
    let dir = builds::safe_join(&state.app_dir, &folder)?;
    let file = builds::safe_file_name(&name)?;
    let path = dir.join(format!("{file}.xml"));
    let engine = engines.get(engine_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create the folder: {e}"))?;
        paths::write_atomic(&path, engine.save_xml()?).map_err(|e| format!("Cannot save the build: {e}"))?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

/// Build code in PoB format (zlib-compressed XML then URL base64), to paste into PoB or on pobb.in.
#[tauri::command]
async fn export_build_code(engines: State<'_, Engines>, engine_id: Option<usize>) -> Result<String, String> {
    let engine = engines.get(engine_id)?;
    blocking(move || engine::encode_build_code(&engine.save_xml()?)).await
}

// ---------------------------------------------------------------------------
// Game data updates (PoB engine): see updater.rs

/// Engine in use and engines downloaded.
/// Is a newer version of the app published? (see appupdate.rs)
#[tauri::command]
async fn app_update_check(app: tauri::AppHandle) -> Result<appupdate::UpdateInfo, String> {
    appupdate::check(app).await
}

/// Installs the newer version and restarts the app.
#[tauri::command]
async fn app_update_install(app: tauri::AppHandle) -> Result<(), String> {
    appupdate::install(app).await
}

#[tauri::command]
async fn engine_info() -> Result<updater::EngineInfo, String> {
    blocking(|| Ok(updater::info(&engine::find_engine_dir()))).await
}

/// Latest PoB PoE2 release and development version on GitHub.
#[tauri::command]
async fn engine_check() -> Result<Vec<updater::Available>, String> {
    blocking(updater::check).await
}

/// Downloads and checks a PoB version; it is used from the next start. Progress: "engine-update" events.
#[tauri::command]
async fn engine_install(app: tauri::AppHandle, engines: State<'_, Engines>, target: updater::Available) -> Result<updater::EngineMeta, String> {
    use tauri::Emitter;
    // The check changes the working folder PoB reads from: the second engine (split view) must not run meanwhile
    let extra = engines.extra.lock().map_err(|e| e.to_string())?.take();
    drop(extra);
    let engine = engines.main.clone();
    blocking(move || {
        let progress = |p: updater::Progress| {
            let _ = app.emit("engine-update", p);
        };
        updater::install(&target, progress, |dir| {
            // The check runs inside the engine thread: the app's engine waits (PoB uses the working folder,
            // which the check changes), then the working folder is set back.
            let dir = dir.to_path_buf();
            engine.call(move |_| {
                let (candidate, thread) = Engine::start_thread(dir);
                let res = check_engine(&candidate);
                // Wait until the checked engine has let go of its DLLs: its folder is renamed next
                drop(candidate);
                let _ = thread.join();
                let active = engine::find_engine_dir();
                let _ = std::env::set_current_dir(active.join("src"));
                engine::set_dll_directory(&active.join("runtime"));
                Ok(res)
            })?
        })
    })
    .await
}

/// A newly downloaded engine loads, makes a build and calculates it.
fn check_engine(candidate: &Engine) -> Result<(), String> {
    let ok: bool = candidate.call(|lua| lua.load("newBuild() runCallback('OnFrame') return build.calcsTab.mainOutput ~= nil").eval())?;
    if !ok {
        return Err("no calculation output".into());
    }
    candidate.studio("overview".into(), serde_json::Value::Null)?;
    Ok(())
}

/// Chooses the engine for the next start (`None`: the one shipped with the app).
#[tauri::command]
async fn engine_select(id: Option<String>) -> Result<(), String> {
    blocking(move || updater::select(id.as_deref())).await
}

/// Deletes a downloaded engine that is not in use.
#[tauri::command]
async fn engine_remove(id: String) -> Result<(), String> {
    blocking(move || updater::remove(&id, &engine::find_engine_dir())).await
}

/// Atlas passive tree data (RePoE export): downloaded copy, or the one shipped with the app.
#[tauri::command]
async fn atlas_data() -> Result<updater::AtlasData, String> {
    blocking(|| Ok(updater::atlas_data())).await
}

/// Date of the downloaded atlas tree, or "bundled" (the settings show it without loading the tree).
#[tauri::command]
async fn atlas_check() -> Result<bool, String> {
    blocking(updater::atlas_check).await
}

#[tauri::command]
async fn atlas_updated() -> Result<String, String> {
    blocking(|| Ok(updater::atlas_updated())).await
}

/// Currency and omen prices from poe.ninja (craft cost estimates).
#[tauri::command]
async fn craft_prices(league: Option<String>, refresh: bool) -> Result<prices::Prices, String> {
    blocking(move || prices::prices(league, refresh)).await
}

/// Leagues poe.ninja has prices for.
#[tauri::command]
async fn craft_leagues() -> Result<Vec<prices::League>, String> {
    blocking(prices::leagues).await
}

/// Downloads the latest atlas passive tree.
#[tauri::command]
async fn atlas_update() -> Result<String, String> {
    blocking(updater::atlas_update).await
}

// ---------------------------------------------------------------------------
// Overlay (price check): see overlay.rs

#[tauri::command]
fn overlay_settings_get(state: State<'_, overlay::OverlayState>) -> overlay::OverlaySettings {
    state.settings.lock().unwrap().clone()
}

/// Saves the overlay settings, binds the keys again and tells the overlay window. Returns the keys that failed.
#[tauri::command]
fn overlay_settings_set(app: tauri::AppHandle, state: State<'_, overlay::OverlayState>, settings: overlay::OverlaySettings) -> Result<Vec<String>, String> {
    use tauri::Emitter;
    overlay::save_settings(&app, &settings)?;
    let keys_changed = {
        let mut cur = state.settings.lock().unwrap();
        let changed = (&cur.price_key, &cur.analyze_key) != (&settings.price_key, &settings.analyze_key);
        *cur = settings.clone();
        changed
    };
    let failed = {
        let mut failed = state.failed.lock().unwrap();
        if keys_changed {
            *failed = overlay::register_keys(&app, &settings);
        }
        failed.clone()
    };
    let _ = app.emit("overlay-settings", settings);
    Ok(failed)
}

#[tauri::command]
fn overlay_status(state: State<'_, overlay::OverlayState>) -> overlay::Status {
    overlay::status(state.failed.lock().unwrap().clone())
}

/// Shows the overlay with an example item (to try the settings without the game).
#[tauri::command]
fn overlay_test(app: tauri::AppHandle, text: String, mode: Option<String>) {
    let mode = mode.unwrap_or_else(|| "price".into());
    overlay::show(&app, overlay::ItemEvent { text: Some(text), mode, problem: None, test: true }, None);
}

/// The overlay's content changed height: fit the window to it.
#[tauri::command]
fn overlay_fit(app: tauri::AppHandle, height: f64) {
    overlay::fit(&app, height);
}

#[tauri::command]
fn overlay_hide(app: tauri::AppHandle) {
    overlay::hide(&app);
}

#[tauri::command]
fn overlay_last(app: tauri::AppHandle) -> Option<overlay::ItemEvent> {
    overlay::last_item(&app)
}

/// Current leagues of the official trade site.
#[tauri::command]
async fn trade_leagues() -> Result<Vec<(String, String)>, String> {
    blocking(overlay::leagues).await
}

/// Stat list of the official trade site (to turn item lines into search filters); cached a day.
#[tauri::command]
async fn trade_stats() -> Result<serde_json::Value, String> {
    blocking(trade::stats).await
}

/// Currency names and pictures of the trade site (prices of the listings).
#[tauri::command]
async fn trade_currencies() -> Result<serde_json::Map<String, serde_json::Value>, String> {
    blocking(trade::currencies).await
}

/// One search on the official trade site, then the cheapest listings.
#[tauri::command]
async fn trade_search(league: String, query: serde_json::Value) -> Result<trade::SearchResult, String> {
    blocking(move || trade::search(&league, &query)).await
}

/// Waits for the Windows rights prompt, so it runs off the interface thread.
#[tauri::command]
async fn restart_as_admin(app: tauri::AppHandle) -> Result<(), String> {
    blocking(move || overlay::restart_as_admin(&app)).await
}

/// Restarts the app (to use a newly installed engine).
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    applog::install_panic_hook();
    let engine = Engine::start(engine::find_engine_dir());
    let builder = tauri::Builder::default();
    // One copy at a time: two would fight over the overlay keys. Starting it again brings the open one forward.
    // Not in dev builds, which run next to the installed app.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        } else if let Some(cfg) = app.config().app.windows.first() {
            // No main window left (should not happen since closing it quits): open a new one rather than nothing
            match tauri::WebviewWindowBuilder::from_config(app, cfg).and_then(|b| b.build()) {
                Ok(w) => {
                    let _ = w.set_focus();
                }
                Err(e) => applog::write("window", &format!("cannot reopen the main window: {e}")),
            }
        }
    }));
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(overlay::OverlayState::default())
        .manage(Engines { main: engine, extra: Mutex::new(None) })
        // Passive tree images decoded on demand (see treeart.rs)
        .register_asynchronous_uri_scheme_protocol("treeart", |ctx, request, responder| {
            let cache = ctx.app_handle().path().app_cache_dir().unwrap_or_else(|_| std::env::temp_dir());
            let path = request.uri().path().to_string();
            tauri::async_runtime::spawn_blocking(move || {
                let resp = match treeart::serve(&engine::find_engine_dir(), &cache, &path) {
                    // Pictures change with the engine version: the webview asks again each session
                    // (answered from the app's own cache, see treeart.rs)
                    Ok(png) => tauri::http::Response::builder()
                        .header("Content-Type", if path.ends_with(".webp") { "image/webp" } else { "image/png" })
                        .header("Access-Control-Allow-Origin", "*")
                        .header("Cache-Control", "no-cache")
                        .body(png),
                    Err(e) => {
                        eprintln!("[treeart] {path}: {e}");
                        tauri::http::Response::builder().status(404).body(e.into_bytes())
                    }
                };
                responder.respond(resp.unwrap());
            });
        })
        .setup(|app| {
            let documents = app.path().document_dir()?;
            let dir = builds::builds_dir(&documents);
            let watcher = match builds::watch(app.handle().clone(), &dir) {
                Ok(w) => Some(w),
                Err(e) => {
                    eprintln!("[builds] cannot watch {}: {e}", dir.display());
                    None
                }
            };
            let app_dir = documents.join("PoE 2 Companion").join("Builds");
            let _ = std::fs::create_dir_all(&app_dir);
            app.manage(BuildsState { dir, app_dir, _watcher: Mutex::new(watcher) });

            // Overlay: settings, global keys, hidden window
            let handle = app.handle().clone();
            let settings = overlay::load_settings(&handle);
            let failed = overlay::register_keys(&handle, &settings);
            {
                let st = app.state::<overlay::OverlayState>();
                *st.settings.lock().unwrap() = settings;
                *st.failed.lock().unwrap() = failed;
            }
            overlay::retry_keys(&handle);
            if let Err(e) = overlay::create_window(&handle) {
                eprintln!("[overlay] cannot create the window: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            craft_prices,
            craft_leagues,
            load_build_file,
            read_game_build,
            write_game_build,
            load_build_code,
            try_item,
            gem_report,
            passive_report,
            studio,
            save_build,
            engine_ready,
            engine_open,
            engine_close,
            load_build_xml,
            list_builds,
            create_build_folder,
            save_build_as,
            export_build_code,
            engine_info,
            app_update_check,
            app_update_install,
            engine_check,
            engine_install,
            engine_select,
            engine_remove,
            restart_app,
            atlas_data,
            atlas_updated,
            atlas_update,
            atlas_check,
            overlay_settings_get,
            overlay_settings_set,
            overlay_status,
            overlay_test,
            overlay_hide,
            overlay_fit,
            overlay_last,
            trade_leagues,
            trade_stats,
            trade_currencies,
            trade_search,
            restart_as_admin,
            log_error,
            log_report,
            log_folder
        ])
        // Closing the main window quits: the hidden overlay window would otherwise keep the app running with no
        // window, and starting it again would only wake that copy up.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

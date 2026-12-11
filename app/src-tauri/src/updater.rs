//! Engine updates without git: downloads Path of Building PoE2 from GitHub (latest release, or the latest
//! development version), keeps only what the app needs (see `wanted`), checks
//! that it loads and calculates, then makes it the engine used at the next start.
//!
//! Engines live in `%APPDATA%\fr.pobstudio.app\engines\<id>\`; `current.txt` names the one in use.
//! Older ones are kept so the user can go back if a new PoB version breaks something.

use std::fs;

use crate::paths::write_atomic;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const REPO: &str = "PathOfBuildingCommunity/PathOfBuilding-PoE2";
use crate::paths::USER_AGENT;

/// Where downloaded engines are stored (same folder as Tauri's app data for our identifier).
pub fn engines_root() -> Option<PathBuf> {
    crate::paths::app_data().map(|d| d.join("engines"))
}

/// A downloaded engine's folder name: "release-<tag>" or "dev-<sha>", nothing that could point elsewhere.
fn valid_id(id: &str) -> bool {
    (id.starts_with("release-") || id.starts_with("dev-"))
        && !id.contains("..")
        && id.len() < 80
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// What may be downloaded: a release tag, or a commit sha for the dev branch (the URL is built from it).
fn valid_reference(kind: &str, reference: &str) -> bool {
    match kind {
        "release" => {
            !reference.is_empty()
                && reference.len() < 64
                && !reference.contains("..")
                && reference.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        }
        "dev" => (7..=40).contains(&reference.len()) && reference.chars().all(|c| c.is_ascii_hexdigit()),
        _ => false,
    }
}

fn is_engine(dir: &Path) -> bool {
    dir.join("src").join("HeadlessWrapper.lua").exists() && dir.join("runtime").join("lua51.dll").exists()
}

/// The downloaded engine chosen by the user, if any (and still complete on disk).
pub fn current_downloaded() -> Option<PathBuf> {
    let root = engines_root()?;
    let id = fs::read_to_string(root.join("current.txt")).ok()?;
    let id = id.trim();
    if !valid_id(id) {
        return None;
    }
    let dir = root.join(id);
    is_engine(&dir).then_some(dir)
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EngineMeta {
    /// Folder name
    pub id: String,
    /// "release" or "dev"
    pub kind: String,
    /// Release tag (v0.23.1) or short commit
    pub label: String,
    /// Publication date (ISO)
    pub date: String,
    /// PoB version from manifest.xml
    pub version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    /// Engine in use now
    pub path: String,
    pub version: String,
    /// "downloaded", "bundled" (next to the app) or "repository" (development checkout)
    pub source: String,
    pub current: Option<EngineMeta>,
    pub installed: Vec<EngineMeta>,
}

/// PoB version number written in manifest.xml (`<Version number="0.23.1" />`).
pub fn manifest_version(dir: &Path) -> String {
    fs::read_to_string(dir.join("manifest.xml"))
        .ok()
        .and_then(|s| {
            let i = s.find("<Version number=\"")? + 17;
            let j = s[i..].find('"')?;
            Some(s[i..i + j].to_string())
        })
        .unwrap_or_else(|| "unknown".into())
}

fn read_meta(dir: &Path) -> Option<EngineMeta> {
    serde_json::from_str(&fs::read_to_string(dir.join("meta.json")).ok()?).ok()
}

pub fn info(engine_dir: &Path) -> EngineInfo {
    let mut installed = Vec::new();
    if let Some(root) = engines_root()
        && let Ok(entries) = fs::read_dir(&root) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() && is_engine(&p)
                    && let Some(m) = read_meta(&p) {
                        installed.push(m);
                    }
            }
        }
    installed.sort_by(|a, b| b.date.cmp(&a.date));
    let downloaded = engines_root().map(|r| engine_dir.starts_with(&r)).unwrap_or(false);
    let canon = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let in_repo = canon(engine_dir) == canon(&Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("engine"));
    EngineInfo {
        path: engine_dir.display().to_string(),
        version: manifest_version(engine_dir),
        source: if downloaded { "downloaded" } else if in_repo { "repository" } else { "bundled" }.into(),
        current: if downloaded { read_meta(engine_dir) } else { None },
        installed,
    }
}

// ---------------------------------------------------------------------------
// GitHub

fn get(url: &str) -> Result<ureq::Response, String> {
    crate::paths::HTTP
        .get(url)
        .set("User-Agent", USER_AGENT)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(403, _) | ureq::Error::Status(429, _) => "GitHub limits how often this can be checked: try again in an hour.".to_string(),
            e => format!("Could not reach GitHub: {e}"),
        })
}

fn get_json(url: &str) -> Result<serde_json::Value, String> {
    get(url)?.into_json().map_err(|e| format!("Unexpected answer from GitHub: {e}"))
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Available {
    pub kind: String,
    /// Tag, or short commit for dev
    pub label: String,
    /// Full ref to download: tag name, or commit sha
    pub reference: String,
    pub date: String,
    /// Release title or commit message (first line)
    pub title: String,
    /// Page with the full changelog
    pub url: String,
}

/// Latest release and latest development commit of PoB PoE2.
pub fn check() -> Result<Vec<Available>, String> {
    let mut out = Vec::new();
    let rel = get_json(&format!("https://api.github.com/repos/{REPO}/releases/latest"))?;
    if let Some(tag) = rel["tag_name"].as_str() {
        out.push(Available {
            kind: "release".into(),
            label: tag.into(),
            reference: tag.into(),
            date: rel["published_at"].as_str().unwrap_or_default().into(),
            title: rel["name"].as_str().unwrap_or(tag).into(),
            url: rel["html_url"].as_str().unwrap_or_default().into(),
        });
    }
    let dev = get_json(&format!("https://api.github.com/repos/{REPO}/commits/dev"))?;
    if let Some(sha) = dev["sha"].as_str() {
        out.push(Available {
            kind: "dev".into(),
            label: sha[..7.min(sha.len())].into(),
            reference: sha.into(),
            date: dev["commit"]["committer"]["date"].as_str().unwrap_or_default().into(),
            title: dev["commit"]["message"].as_str().unwrap_or_default().lines().next().unwrap_or_default().into(),
            url: dev["html_url"].as_str().unwrap_or_default().into(),
        });
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Install

/// Progress of an install: phase ("download", "extract", "check", "done") and bytes for the download.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: String,
    pub done: u64,
    pub total: Option<u64>,
}

/// PoB's own window, graphics libraries, updater and server: not used by the app.
const RUNTIME_LEFT_OUT: [&str; 13] = [
    "path of building-poe2.exe",
    "path{space}of{space}building-poe2.exe",
    "update.exe",
    "simplegraphic.dll",
    "glfw3.dll",
    "libegl.dll",
    "libglesv2.dll",
    "d3dcompiler_47.dll",
    "libwebpdecoder.dll",
    "fmt.dll",
    "re2.dll",
    "abseil_dll.dll",
    "socket.dll",
];

/// Tree version of a `src/TreeData/<major>_<minor>/...` path.
fn tree_version(rel: &str) -> Option<(u32, u32)> {
    let v = rel.strip_prefix("src/TreeData/")?.split('/').next()?;
    let (a, b) = v.split_once('_')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Parts of the PoB repository the app uses (same rules as scripts/pack-engine.mjs). Every tree version keeps
/// its data, but only the newest (`newest_tree`) keeps its textures: older builds borrow them (see treeart.rs).
/// The app draws the tree from the .dds.zst textures only: PoB's PNG/JPG orbits and "disabled" icons are left out.
fn wanted(rel: &str, newest_tree: Option<(u32, u32)>) -> bool {
    if rel == "LICENSE.md" || rel == "manifest.xml" {
        return true;
    }
    if let Some(r) = rel.strip_prefix("runtime/") {
        return !(r.starts_with("SimpleGraphic/") || (!r.contains('/') && RUNTIME_LEFT_OUT.contains(&r.to_lowercase().as_str())));
    }
    if !rel.starts_with("src/") || rel.starts_with("src/Export/") {
        return false;
    }
    if let Some(v) = tree_version(rel) {
        let low = rel.to_lowercase();
        if low.ends_with(".png") || low.ends_with(".jpg") || low.contains("/skills-disabled") {
            return false;
        }
        return !low.ends_with(".zst") || Some(v) == newest_tree;
    }
    true
}

/// Downloads, unpacks and checks an engine; it becomes the engine used from the next start.
/// `validate` loads it in a separate Lua state and runs a calculation.
/// A PoB archive is about 100 MB, unpacked a few hundred: anything far beyond is not one.
const MAX_DOWNLOAD: u64 = 600 << 20;
const MAX_UNPACKED: u64 = 3 << 30;

pub fn install(
    target: &Available,
    progress: impl Fn(Progress),
    validate: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<EngineMeta, String> {
    // Only what the official repository offers right now (latest release, head of the dev branch): a commit
    // reference sent by the page could name a fork's commit, which GitHub also serves under the official URL
    let offered = check()?;
    let target = offered
        .iter()
        .find(|a| a.kind == target.kind && a.reference == target.reference)
        .ok_or("This version is no longer offered: check for updates again.")?;
    if !valid_reference(&target.kind, &target.reference) {
        return Err("Invalid engine version".into());
    }
    let root = engines_root().ok_or("No application data folder")?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let safe_label: String = target.label.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' { c } else { '-' }).collect();
    let id = format!("{}-{}", target.kind, safe_label);
    let dir = root.join(&id);
    if is_engine(&dir)
        && let Some(meta) = read_meta(&dir) {
            write_atomic(&root.join("current.txt"), &id).map_err(|e| e.to_string())?;
            progress(Progress { phase: "done".into(), done: 0, total: None });
            return Ok(meta);
        }

    // Download (only a tag or a commit of the official repository)
    if !valid_reference(&target.kind, &target.reference) || !valid_id(&id) {
        return Err("Invalid engine version".into());
    }
    let url = if target.kind == "release" {
        format!("https://codeload.github.com/{REPO}/zip/refs/tags/{}", target.reference)
    } else {
        format!("https://codeload.github.com/{REPO}/zip/{}", target.reference)
    };
    let resp = get(&url)?;
    let total = resp.header("Content-Length").and_then(|v| v.parse::<u64>().ok());
    let zip_path = root.join(format!("{id}.zip"));
    {
        let mut reader = resp.into_reader();
        let mut file = fs::File::create(&zip_path).map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 1 << 16];
        let mut done = 0u64;
        let mut last = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| format!("Download interrupted: {e}"))?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            done += n as u64;
            if done > MAX_DOWNLOAD {
                drop(file);
                let _ = fs::remove_file(&zip_path);
                return Err("The download is far larger than a Path of Building version: stopped.".into());
            }
            if done - last > 2 << 20 {
                last = done;
                progress(Progress { phase: "download".into(), done, total });
            }
        }
    }

    // Unpack what the app needs into a temporary folder
    progress(Progress { phase: "extract".into(), done: 0, total: None });
    let tmp = root.join(format!("{id}.partial"));
    let _ = fs::remove_dir_all(&tmp);
    let unpacked = (|| -> Result<(), String> {
        let file = fs::File::open(&zip_path).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Damaged download: {e}"))?;
        // GitHub archives have a top folder (PathOfBuilding-PoE2-<ref>/)
        // The newest tree version that has .dds.zst textures (1.0 ships .webp sheets, kept anyway): older trees borrow them
        let newest_tree = zip
            .file_names()
            .filter_map(Result::ok)
            .filter(|n| n.to_lowercase().ends_with(".zst"))
            .filter_map(|n| n.split_once('/').and_then(|(_, rel)| tree_version(rel)))
            .max();
        let mut unpacked_bytes = 0u64;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let Some(path) = entry.enclosed_name() else { continue };
            let rel: PathBuf = path.components().skip(1).collect();
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str.is_empty() || !wanted(&rel_str, newest_tree) {
                continue;
            }
            let out = tmp.join(&rel);
            if entry.is_dir() {
                fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            } else {
                if let Some(parent) = out.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut f = fs::File::create(&out).map_err(|e| e.to_string())?;
                unpacked_bytes += std::io::copy(&mut (&mut entry).take(MAX_UNPACKED + 1), &mut f).map_err(|e| e.to_string())?;
                if unpacked_bytes > MAX_UNPACKED {
                    return Err("The download unpacks to far more than a Path of Building version: stopped.".into());
                }
            }
        }
        Ok(())
    })();
    let _ = fs::remove_file(&zip_path);
    if let Err(e) = unpacked {
        let _ = fs::remove_dir_all(&tmp);
        return Err(e);
    }
    if !is_engine(&tmp) {
        let _ = fs::remove_dir_all(&tmp);
        return Err("This PoB version does not have the expected files: it was not installed.".into());
    }

    // Check that it loads and calculates before using it
    progress(Progress { phase: "check".into(), done: 0, total: None });
    if let Err(e) = validate(&tmp) {
        let _ = fs::remove_dir_all(&tmp);
        return Err(format!("This PoB version does not work with the app, it was not installed: {e}"));
    }

    let meta = EngineMeta {
        id: id.clone(),
        kind: target.kind.clone(),
        label: target.label.clone(),
        date: target.date.clone(),
        version: manifest_version(&tmp),
    };
    let _ = fs::remove_dir_all(&dir);
    fs::rename(&tmp, &dir).map_err(|e| e.to_string())?;
    write_atomic(&dir.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap()).map_err(|e| e.to_string())?;
    write_atomic(&root.join("current.txt"), &id).map_err(|e| e.to_string())?;
    progress(Progress { phase: "done".into(), done: 0, total: None });
    Ok(meta)
}

/// Chooses an installed engine (or none: back to the one shipped with the app) for the next start.
pub fn select(id: Option<&str>) -> Result<(), String> {
    let root = engines_root().ok_or("No application data folder")?;
    match id {
        Some(id) => {
            if !valid_id(id) {
                return Err("Invalid engine".into());
            }
            if !is_engine(&root.join(id)) {
                return Err("This engine is no longer on disk.".into());
            }
            write_atomic(&root.join("current.txt"), id).map_err(|e| e.to_string())
        }
        None => {
            let _ = fs::remove_file(root.join("current.txt"));
            Ok(())
        }
    }
}

/// Deletes an installed engine that is not in use.
pub fn remove(id: &str, in_use: &Path) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid engine".into());
    }
    let root = engines_root().ok_or("No application data folder")?;
    let dir = root.join(id);
    if !dir.starts_with(&root) || id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err("Invalid engine".into());
    }
    if dir == in_use {
        return Err("This engine is in use: choose another one first.".into());
    }
    fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    if fs::read_to_string(root.join("current.txt")).map(|s| s.trim() == id).unwrap_or(false) {
        let _ = fs::remove_file(root.join("current.txt"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Atlas passive tree (endgame): not in PoB. Exported from the game files by the RePoE project
// (repoe-fork.github.io), shipped with the app and refreshable from the settings.

const ATLAS_URL: &str = "https://repoe-fork.github.io/poe2/passive_skill_trees/Atlas.json";
const ATLAS_BUNDLED: &str = include_str!("../data/Atlas.json");

fn atlas_file() -> Option<PathBuf> {
    crate::paths::app_data().map(|d| d.join("atlas").join("Atlas.json"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AtlasData {
    /// Raw RePoE export (JSON text)
    pub json: String,
    /// "bundled" or the download date (ISO, UTC)
    pub updated: String,
}

pub fn atlas_data() -> AtlasData {
    // A damaged download (not JSON) falls back to the copy shipped with the app
    if let Some(f) = atlas_file()
        && let Ok(json) = fs::read_to_string(&f)
        && serde_json::from_str::<serde::de::IgnoredAny>(&json).is_ok()
    {
        return AtlasData { json, updated: atlas_updated() };
    }
    AtlasData { json: ATLAS_BUNDLED.into(), updated: "bundled".into() }
}

/// Date of the downloaded atlas tree ("bundled" when the app's own copy is used), without reading the tree.
pub fn atlas_updated() -> String {
    atlas_file()
        .filter(|f| f.exists())
        .and_then(|f| fs::read_to_string(f.with_file_name("updated.txt")).ok())
        .unwrap_or_else(|| "bundled".into())
}

/// Whether the published atlas tree differs from the one in use: the server's Last-Modified against the one saved
/// with the download (the copy shipped with the app, or a download from before this check, counts as older).
pub fn atlas_check() -> Result<bool, String> {
    let remote = crate::paths::HTTP
        .head(ATLAS_URL)
        .set("User-Agent", USER_AGENT)
        .call()
        .map_err(|e| format!("Could not check the atlas tree: {e}"))?
        .header("Last-Modified")
        .unwrap_or_default()
        .to_string();
    let local = atlas_file()
        .filter(|f| f.exists())
        .and_then(|f| fs::read_to_string(f.with_file_name("source.txt")).ok())
        .unwrap_or_default();
    Ok(remote.is_empty() || local.trim() != remote)
}

/// Downloads the latest atlas tree export; kept only if it looks like an atlas tree.
pub fn atlas_update() -> Result<String, String> {
    let f = atlas_file().ok_or("No application data folder")?;
    let resp = crate::paths::HTTP
        .get(ATLAS_URL)
        .set("User-Agent", USER_AGENT)
        .call()
        .map_err(|e| format!("Could not download the atlas tree: {e}"))?;
    let modified = resp.header("Last-Modified").unwrap_or_default().to_string();
    let json = resp.into_string().map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_str(&json).map_err(|_| "The atlas tree download is not valid JSON.".to_string())?;
    if v["passives"].as_object().map(|p| p.len()).unwrap_or(0) < 100 || !v["groups"].is_array() {
        return Err("The atlas tree download does not look right: kept the current one.".into());
    }
    fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
    write_atomic(&f, &json).map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    write_atomic(&f.with_file_name("updated.txt"), now.to_string()).map_err(|e| e.to_string())?;
    write_atomic(&f.with_file_name("source.txt"), &modified).map_err(|e| e.to_string())?;
    Ok(now.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_what_the_app_uses() {
        let newest = Some((0, 5));
        assert!(wanted("src/TreeData/0_5/skills_128_128_BC1.dds.zst", newest));
        assert!(wanted("src/TreeData/0_4/tree.lua", newest));
        assert!(wanted("src/TreeData/1_0/skills.webp", newest));
        assert!(!wanted("src/TreeData/0_4/skills_128_128_BC1.dds.zst", newest));
        assert!(!wanted("src/TreeData/0_4/Character_orbit_normal1.png", newest));
        assert!(!wanted("src/TreeData/0_5/Character_orbit_normal1.png", newest));
        assert!(!wanted("src/TreeData/0_5/skills-disabled_128_128_BC1.dds.zst", newest));
        assert!(!wanted("runtime/Path{space}of{space}Building-PoE2.exe", newest));
        assert!(wanted("src/Data/Skills/act_int.lua", newest));
        assert!(!wanted("src/Export/main.lua", newest));
        assert!(wanted("runtime/lua51.dll", newest));
        assert!(wanted("runtime/lua/xml.lua", newest));
        assert!(!wanted("runtime/SimpleGraphic.dll", newest));
        assert!(!wanted("runtime/SimpleGraphic/Fonts/x.tga", newest));
        assert!(!wanted("spec/System/TestBuilds_spec.lua", newest));
        assert!(wanted("LICENSE.md", newest));
    }
}

//! Builds saved by Path of Building (PoE2) on the PC: listing and watching.

use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode, DebounceEventResult, DebouncedEventBatch, Debouncer};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize)]
pub struct BuildFile {
    pub name: String,
    /// Subfolder relative to the builds folder ("" at the root).
    pub folder: String,
    pub path: String,
    /// Modification date, in milliseconds since 1970.
    pub modified: u64,
}

/// PoB PoE2 builds folder: the one chosen in PoB's options (Settings.xml),
/// otherwise Documents\Path of Building (PoE2)\Builds. `POB_BUILDS_DIR` takes precedence.
pub fn builds_dir(documents: &Path) -> PathBuf {
    // For tests and development: POB_BUILDS_DIR replaces PoB's folder.
    if let Ok(dir) = std::env::var("POB_BUILDS_DIR") {
        return PathBuf::from(dir);
    }
    let user_dir = documents.join("Path of Building (PoE2)");
    if let Ok(settings) = std::fs::read_to_string(user_dir.join("Settings.xml")) {
        // Only read this attribute (the file also contains sign-in tokens).
        if let Some(custom) = xml_attr(&settings, "buildPath") {
            let p = PathBuf::from(custom);
            if p.is_dir() {
                return p;
            }
        }
    }
    user_dir.join("Builds")
}

fn xml_attr(xml: &str, name: &str) -> Option<String> {
    let key = format!(" {name}=\"");
    let start = xml.find(&key)? + key.len();
    let end = xml[start..].find('"')? + start;
    let raw = &xml[start..end];
    Some(
        raw.replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&"),
    )
}

/// All .xml files in the folder (subfolders included), newest first.
pub fn list(dir: &Path) -> Vec<BuildFile> {
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort_by_key(|b| std::cmp::Reverse(b.modified));
    out
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<BuildFile>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            walk(root, &path, out);
        } else if is_build(&path) {
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let folder = path
                .parent()
                .and_then(|p| p.strip_prefix(root).ok())
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            out.push(BuildFile {
                name: path.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
                folder,
                path: path.to_string_lossy().into_owned(),
                modified,
            });
        }
    }
}

/// Subfolders (recursive, empty ones included) relative to `root`, sorted, "/" separator.
pub fn folders(root: &Path) -> Vec<String> {
    fn rec(root: &Path, dir: &Path, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                if let Ok(rel) = path.strip_prefix(root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
                rec(root, &path, out);
            }
        }
    }
    let mut out = Vec::new();
    rec(root, root, &mut out);
    out.sort();
    out
}

/// Joins a relative subfolder typed by the user, without allowing an escape from `root`.
pub fn safe_join(root: &Path, folder: &str) -> Result<PathBuf, String> {
    let mut out = root.to_path_buf();
    for part in folder.split(['/', '\\']).map(str::trim).filter(|p| !p.is_empty()) {
        if part == "." || part == ".." || part.contains(':') {
            return Err(format!("Invalid folder name: {part}"));
        }
        out.push(safe_file_name(part)?);
    }
    Ok(out)
}

/// File name without characters forbidden by Windows.
pub fn safe_file_name(name: &str) -> Result<String, String> {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() {
        return Err("The name is empty".into());
    }
    Ok(cleaned)
}

fn is_build(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("xml"))
}

pub type Watcher = Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>;

/// Watches the folder: on every save in PoB, emits the
/// `builds-changed` event with the list of modified .xml files.
pub fn watch(app: AppHandle, dir: &Path) -> Result<Watcher, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut debouncer = new_debouncer(Duration::from_millis(400), move |res: DebounceEventResult| {
        let events = match res {
            Ok(DebouncedEventBatch::Events(events)) => events,
            // Events were lost: empty list = "refresh everything".
            Ok(DebouncedEventBatch::Rescan) => {
                let _ = app.emit("builds-changed", Vec::<String>::new());
                return;
            }
            _ => return,
        };
        let mut changed: Vec<String> = events
            .into_iter()
            .filter(|e| is_build(&e.path))
            .map(|e| e.path.to_string_lossy().into_owned())
            .collect();
        changed.sort();
        changed.dedup();
        if !changed.is_empty() {
            let _ = app.emit("builds-changed", changed);
        }
    })
    .map_err(|e| e.to_string())?;
    debouncer
        .watcher()
        .watch(dir, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    Ok(debouncer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_custom_build_path() {
        let xml = r#"<Misc showFlavourText="true" buildPath="D:\My builds &amp; co\" x="1"/>"#;
        assert_eq!(xml_attr(xml, "buildPath").as_deref(), Some(r"D:\My builds & co\"));
        assert_eq!(xml_attr(xml, "absent"), None);
    }
}

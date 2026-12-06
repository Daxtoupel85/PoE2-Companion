//! Error log of the app, so a tester can send what went wrong: %APPDATA%\fr.pobstudio.app\logs\app.log.
//! Holds crashes (panics), engine errors and interface errors, never build contents or account data.
//! The file is kept small: past 1 MB it becomes app.old.log and a new one starts.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static LOCK: Mutex<()> = Mutex::new(());
const MAX: u64 = 1 << 20;

pub fn dir() -> Option<PathBuf> {
    crate::paths::app_data().map(|d| d.join("logs"))
}

fn file() -> Option<PathBuf> {
    dir().map(|d| d.join("app.log"))
}

/// Seconds since 1970 as `YYYY-MM-DD HH:MM:SS` (UTC).
fn stamp() -> String {
    let s = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, rem) = (s / 86400, s % 86400);
    // Civil date from days (Howard Hinnant's algorithm)
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02} UTC", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// Adds a line: `source` says where it comes from (engine, interface, crash…).
pub fn write(source: &str, message: &str) {
    let Some(path) = file() else { return };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::metadata(&path).map(|m| m.len() > MAX).unwrap_or(false) {
        let _ = fs::rename(&path, path.with_file_name("app.old.log"));
    }
    let msg: String = message.chars().take(4000).collect();
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{} [{source}] {}", stamp(), msg.replace('\n', "\n    "));
    }
}

/// Logs crashes of any thread (the engine thread included) before the default report.
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        write("crash", &format!("thread {thread}: {info}"));
        default(info);
    }));
}

/// Last lines of the log (the old file first if the current one is short).
pub fn tail(lines: usize) -> String {
    let Some(path) = file() else { return String::new() };
    let mut text = fs::read_to_string(path.with_file_name("app.old.log")).unwrap_or_default();
    text.push_str(&fs::read_to_string(&path).unwrap_or_default());
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

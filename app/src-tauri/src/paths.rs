//! Shared helpers: the app's data folder, safe file writes and the HTTP client.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;

/// Identifier of this build: "fr.pobstudio.app", or the test builds' own one (POE2C_APP_ID, set by release.mjs for
/// the private channel), so a test copy installs and keeps its settings apart from the public one.
pub const APP_ID: &str = match option_env!("POE2C_APP_ID") {
    Some(id) => id,
    None => "fr.pobstudio.app",
};
/// Test builds (private channel)
pub const IS_TEST: bool = option_env!("POE2C_APP_ID").is_some();

/// %APPDATA%\<APP_ID> (engines, atlas, logs, overlay settings).
pub fn app_data() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(APP_ID))
}

/// Writes a file through a temporary file then a rename: a crash or a reader never sees half a file.
pub fn write_atomic(path: &Path, data: impl AsRef<[u8]>) -> io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, data)?;
    // Windows refuses the swap while another program holds the file for a moment (antivirus scan, the build
    // folder watcher reading a file just saved): try again a few times before giving up
    let mut tries = 0;
    loop {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && tries < 8 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(60 * tries));
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                return Err(e);
            }
        }
    }
}

/// How the app introduces itself to every site it calls (GGG asks third-party tools to name themselves, their
/// version and a way to reach the maintainer).
pub const USER_AGENT: &str =
    concat!("PoE2-Companion/", env!("CARGO_PKG_VERSION"), " (+https://github.com/Daxtoupel85/PoE2-Companion)");

/// HTTP client for GitHub, RePoE and the trade site: a stalled connection fails instead of hanging.
pub static HTTP: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        // A whole request never hangs longer than this, and never leaves https (no redirect to http or the LAN)
        .timeout(Duration::from_secs(180))
        .https_only(true)
        .user_agent(USER_AGENT)
        .build()
});

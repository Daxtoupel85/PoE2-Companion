//! Updates of the app itself (the engine has its own, see updater.rs).
//!
//! Two channels, chosen at build time by `scripts/release.mjs`:
//! - private (test builds): a private GitHub repository that only holds installers, `latest.json` (Tauri's update
//!   file) at the root of its main branch, read with a read-only token limited to that repository
//!   (POE2C_UPDATE_TOKEN, never in git): someone digging it out of the .exe could only download the installers.
//! - public (POE2C_UPDATE_PUBLIC=1): the public repository's releases, `latest.json` attached to the latest
//!   release, no token at all.
//! POE2C_UPDATE_REPO names the repository ("owner/name"). Installers are signed: the updater refuses a file that
//! does not match the public key in tauri.conf.json, whatever the channel.

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Updater, UpdaterExt};

const TOKEN: Option<&str> = option_env!("POE2C_UPDATE_TOKEN");
const REPO: Option<&str> = option_env!("POE2C_UPDATE_REPO");
const PUBLIC: Option<&str> = option_env!("POE2C_UPDATE_PUBLIC");

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    /// False when this copy was built without update access (dev builds)
    pub configured: bool,
    pub current: String,
    /// Newer version found, if any
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct UpdateProgress {
    pub done: u64,
    pub total: Option<u64>,
}

fn token() -> Option<&'static str> {
    TOKEN.map(str::trim).filter(|t| !t.is_empty())
}

fn public() -> bool {
    PUBLIC.is_some_and(|v| v.trim() == "1")
}

fn repo() -> Option<&'static str> {
    REPO.map(str::trim).filter(|r| !r.is_empty())
}

/// Whether this copy can look for updates: a repository given at build time, and the token for a private one.
fn configured() -> bool {
    repo().is_some() && (public() || token().is_some())
}

fn latest_url() -> String {
    let repo = repo().unwrap_or_default();
    if public() {
        format!("https://github.com/{repo}/releases/latest/download/latest.json")
    } else {
        format!("https://raw.githubusercontent.com/{repo}/main/latest.json")
    }
}

fn updater(app: &AppHandle) -> Result<Updater, String> {
    if !configured() {
        return Err("This copy of the app was built without update access.".into());
    }
    let mut b = app
        .updater_builder()
        .endpoints(vec![latest_url().parse().map_err(|e| format!("{e}"))?])
        .map_err(|e| e.to_string())?;
    if !public() {
        if let Some(token) = token() {
            b = b.header("Authorization", format!("token {token}")).map_err(|e| e.to_string())?;
        }
    }
    b.build().map_err(|e| e.to_string())
}

fn explain(e: tauri_plugin_updater::Error) -> String {
    let s = e.to_string();
    if s.contains("404") {
        "No version published yet.".into()
    } else if s.contains("401") || s.contains("403") {
        "The update access of this copy was refused (token expired or revoked): install the latest version by hand.".into()
    } else {
        format!("Cannot check for updates: {s}")
    }
}

pub async fn check(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    if !configured() {
        return Ok(UpdateInfo { configured: false, current, version: None, notes: None, date: None });
    }
    let found = updater(&app)?.check().await.map_err(explain)?;
    Ok(UpdateInfo {
        configured: true,
        current,
        version: found.as_ref().map(|u| u.version.clone()),
        notes: found.as_ref().and_then(|u| u.body.clone()),
        date: found.as_ref().and_then(|u| u.date.map(|d| d.to_string())),
    })
}

/// Downloads and runs the new installer (progress as "app-update-progress" events), then restarts the app.
pub async fn install(app: AppHandle) -> Result<(), String> {
    let update = updater(&app)?.check().await.map_err(explain)?.ok_or("The app is already up to date.")?;
    let mut done = 0u64;
    let progress = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                done += chunk as u64;
                let _ = progress.emit("app-update-progress", UpdateProgress { done, total });
            },
            || {},
        )
        .await
        .map_err(|e| format!("The update failed: {e}"))?;
    app.restart();
}

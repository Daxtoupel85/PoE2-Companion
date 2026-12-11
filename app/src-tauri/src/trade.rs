//! Official PoE 2 trade site (pathofexile.com/trade2): stat list and searches for the overlay's price check.
//! One search per key press (and per "Search again"), so the site's rate limits are respected; when it says to
//! wait (HTTP 429), the overlay shows how long.

use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::Value;

const SITE: &str = "https://www.pathofexile.com";
const UA: &str = crate::paths::USER_AGENT;
/// A few hours: a new league or patch renames stats, and a stale list leaves lines unmatched.
const STATS_MAX_AGE: Duration = Duration::from_secs(6 * 3600);

fn get(url: &str) -> Result<Value, String> {
    let r = crate::paths::HTTP.get(url).set("User-Agent", UA).call().map_err(describe)?;
    r.into_json().map_err(|e| e.to_string())
}

/// A readable error, with the wait the site asks for when it limits requests.
fn describe(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(429, r) => {
            let wait = r.header("Retry-After").unwrap_or("a few");
            format!("The trade site asks to wait {wait} seconds before the next search.")
        }
        ureq::Error::Status(code, r) => {
            let body: Value = r.into_json().unwrap_or(Value::Null);
            let msg = body["error"]["message"].as_str().unwrap_or("").to_string();
            format!("The trade site answered {code}{}", if msg.is_empty() { String::new() } else { format!(": {msg}") })
        }
        e => format!("Could not reach the trade site: {e}"),
    }
}

/// A list of the site's data (data/stats, data/static…), cached in the app data folder: an older copy still
/// works offline or when the site limits requests.
fn cached(file: &str, path: &str, max_age: Duration) -> Result<Value, String> {
    let file = crate::paths::app_data().map(|d| d.join(file));
    let cached = file.as_ref().and_then(|f| {
        let age = std::fs::metadata(f).and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok())?;
        let v: Value = serde_json::from_str(&std::fs::read_to_string(f).ok()?).ok()?;
        Some((v, age < max_age))
    });
    if let Some((v, true)) = &cached {
        return Ok(v.clone());
    }
    match get(&format!("{SITE}{path}")) {
        Ok(v) => {
            if let Some(f) = &file {
                let _ = crate::paths::write_atomic(f, v.to_string());
            }
            Ok(v)
        }
        Err(e) => cached.map(|(v, _)| v).ok_or(e),
    }
}

/// Stat list ({result: [{id, label, entries: [{id, text, type}]}]}), cached a few hours.
pub fn stats() -> Result<Value, String> {
    cached("trade-stats.json", "/api/trade2/data/stats", STATS_MAX_AGE)
}

/// Currency of the listings' prices: trade id ("exalted") -> name and picture, from the site's static data
/// (cached like the stats: a new league brings new currencies).
pub fn currencies() -> Result<serde_json::Map<String, Value>, String> {
    let v = cached("trade-static.json", "/api/trade2/data/static", STATS_MAX_AGE)?;
    let mut out = serde_json::Map::new();
    for g in v["result"].as_array().into_iter().flatten() {
        for e in g["entries"].as_array().into_iter().flatten() {
            let (Some(id), Some(text)) = (e["id"].as_str(), e["text"].as_str()) else { continue };
            let image = e["image"].as_str().map(|i| if i.starts_with("http") { i.to_string() } else { format!("https://web.poecdn.com{i}") });
            out.entry(id.to_string()).or_insert_with(|| serde_json::json!({ "text": text, "image": image }));
        }
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub amount: f64,
    pub currency: String,
    pub account: String,
    pub indexed: String,
    pub online: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub id: String,
    pub total: u64,
    /// Page of the search on the trade site
    pub url: String,
    pub listings: Vec<Listing>,
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// Searches (query as the trade site takes it), then fetches the first 10 listings (sorted by price).
pub fn search(league: &str, query: &Value) -> Result<SearchResult, String> {
    let lg = enc(league);
    let r = crate::paths::HTTP
        .post(&format!("{SITE}/api/trade2/search/poe2/{lg}"))
        .set("User-Agent", UA)
        .send_json(query.clone())
        .map_err(describe)?;
    let found: Value = r.into_json().map_err(|e| e.to_string())?;
    let id = found["id"].as_str().unwrap_or_default().to_string();
    let total = found["total"].as_u64().unwrap_or(0);
    let ids: Vec<&str> = found["result"].as_array().map(|a| a.iter().filter_map(|v| v.as_str()).take(10).collect()).unwrap_or_default();
    let mut listings = Vec::new();
    if !ids.is_empty() {
        let got = get(&format!("{SITE}/api/trade2/fetch/{}?query={}&realm=poe2", ids.join(","), enc(&id)))?;
        for r in got["result"].as_array().into_iter().flatten() {
            let l = &r["listing"];
            let Some(amount) = l["price"]["amount"].as_f64() else { continue };
            listings.push(Listing {
                amount,
                currency: l["price"]["currency"].as_str().unwrap_or_default().to_string(),
                account: l["account"]["name"].as_str().unwrap_or_default().to_string(),
                indexed: l["indexed"].as_str().unwrap_or_default().to_string(),
                online: !l["account"]["online"].is_null(),
            });
        }
    }
    Ok(SearchResult { url: format!("{SITE}/trade2/search/poe2/{lg}/{id}"), id, total, listings })
}

//! Currency and omen prices from poe.ninja (PoE2 economy), for the craft cost estimates.
//! Values are in Divine Orbs, with the Exalted Orbs per Divine rate. Kept on disk for an hour, and used as they are
//! when poe.ninja cannot be reached.

use crate::paths::{app_data, write_atomic, HTTP};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

const BASE: &str = "https://poe.ninja/poe2/api";
const MAX_AGE_SECS: u64 = 3600;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Prices {
    pub league: String,
    /// Exalted Orbs for one Divine Orb
    pub exalted_per_divine: f64,
    /// Item name -> value in Divine Orbs
    pub divine: BTreeMap<String, f64>,
    /// Item name -> picture URL (the game's image server, as poe.ninja gives it)
    pub images: BTreeMap<String, String>,
    /// Seconds since 1970
    pub fetched: u64,
    /// The prices could not be refreshed: these are the last ones kept
    #[serde(default)]
    pub stale: bool,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn get(url: &str) -> Result<Value, String> {
    HTTP.get(url)
        .call()
        .map_err(|e| format!("poe.ninja could not be reached: {e}"))?
        .into_json()
        .map_err(|e| format!("Unexpected answer from poe.ninja: {e}"))
}

#[derive(Serialize)]
pub struct League {
    pub name: String,
    pub hardcore: bool,
    /// poe.ninja has prices for it
    pub indexed: bool,
}

/// Leagues poe.ninja knows (trade leagues first, as poe.ninja lists them).
pub fn leagues() -> Result<Vec<League>, String> {
    let idx = get(&format!("{BASE}/data/index-state"))?;
    Ok(idx["economyLeagues"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| {
            Some(League {
                name: l["name"].as_str()?.to_string(),
                hardcore: l["hardcore"].as_bool().unwrap_or(false),
                indexed: l["indexed"].as_bool().unwrap_or(false),
            })
        })
        .collect())
}

/// Current trade league (indexed, softcore, not Standard), else Standard.
fn current_league() -> Result<String, String> {
    let idx = get(&format!("{BASE}/data/index-state"))?;
    let leagues = idx["economyLeagues"].as_array().cloned().unwrap_or_default();
    let pick = leagues.iter().find(|l| {
        l["indexed"].as_bool() == Some(true) && l["hardcore"].as_bool() != Some(true) && l["name"].as_str() != Some("Standard")
    });
    Ok(pick.and_then(|l| l["name"].as_str()).unwrap_or("Standard").to_string())
}

fn fetch(league: &str) -> Result<Prices, String> {
    let mut p = Prices { league: league.to_string(), exalted_per_divine: 0.0, divine: BTreeMap::new(), images: BTreeMap::new(), fetched: now(), stale: false };
    let enc: String = league
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect();
    for kind in ["Currency", "Ritual", "Essences", "Abyss"] {
        let d = get(&format!("{BASE}/economy/exchange/current/overview?league={enc}&type={kind}"))?;
        if let Some(r) = d["core"]["rates"]["exalted"].as_f64() {
            p.exalted_per_divine = r;
        }
        let mut names = BTreeMap::new();
        for list in [&d["items"], &d["core"]["items"]] {
            for it in list.as_array().into_iter().flatten() {
                if let (Some(id), Some(name)) = (it["id"].as_str(), it["name"].as_str()) {
                    names.insert(id.to_string(), name.to_string());
                    if let Some(img) = it["image"].as_str() {
                        p.images.insert(name.to_string(), format!("https://web.poecdn.com{img}"));
                    }
                }
            }
        }
        for l in d["lines"].as_array().into_iter().flatten() {
            if let (Some(id), Some(v)) = (l["id"].as_str(), l["primaryValue"].as_f64())
                && let Some(name) = names.get(id)
            {
                p.divine.insert(name.clone(), v);
            }
        }
    }
    p.divine.entry("Divine Orb".into()).or_insert(1.0);
    if p.exalted_per_divine <= 0.0 {
        return Err("poe.ninja gave no Exalted Orb rate".into());
    }
    Ok(p)
}

/// Prices for `league` (None: the current trade league). `refresh` asks poe.ninja even if the kept ones are recent.
pub fn prices(league: Option<String>, refresh: bool) -> Result<Prices, String> {
    let file = app_data().map(|d| d.join("prices.json"));
    let kept: Option<Prices> = file.as_ref().and_then(|f| fs::read_to_string(f).ok()).and_then(|s| serde_json::from_str(&s).ok());
    if let Some(k) = &kept
        && !refresh
        && now().saturating_sub(k.fetched) < MAX_AGE_SECS
        && league.as_ref().is_none_or(|l| *l == k.league)
    {
        return Ok(k.clone());
    }
    let fresh = league.clone().map(Ok).unwrap_or_else(current_league).and_then(|l| fetch(&l));
    match fresh {
        Ok(p) => {
            if let Some(f) = &file {
                let _ = fs::create_dir_all(f.parent().unwrap());
                let _ = write_atomic(f, serde_json::to_vec(&p).unwrap_or_default());
            }
            Ok(p)
        }
        Err(e) => match kept {
            Some(mut k) => {
                k.stale = true;
                Ok(k)
            }
            None => Err(e),
        },
    }
}

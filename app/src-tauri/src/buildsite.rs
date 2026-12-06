//! Build links: pobb.in, poe.ninja, Maxroll, poe2db, Pastebin and Rentry pages give the raw build code at a
//! known address. Same list and addresses as PoB's import (engine/src/Modules/BuildSiteTools.lua).

use crate::paths::HTTP;

/// (start of the link after the scheme, raw code address with {id}, whether the id is a single word)
const SITES: &[(&str, &str, bool)] = &[
    ("maxroll.gg/poe2/pob/", "https://maxroll.gg/poe2/api/pob/{id}", false),
    ("pobb.in/", "https://pobb.in/pob/{id}", false),
    ("poe.ninja/poe2/pob/", "https://poe.ninja/poe2/pob/raw/{id}", false),
    ("poe.ninja/pob/", "https://poe.ninja/poe2/pob/raw/{id}", false),
    ("poe2.ninja/pob/", "https://poe.ninja/poe2/pob/raw/{id}", false),
    ("poe2db.tw/pob/", "https://poe2db.tw/pob/{id}/raw", false),
    ("pastebin.com/", "https://pastebin.com/raw/{id}", true),
    ("pastebinp.com/", "https://pastebinp.com/raw/{id}", true),
    ("rentry.co/", "https://rentry.co/paste/{id}/raw", true),
];

/// Raw code address for a build link, or None when the text is not a link from a known site.
pub fn raw_url(text: &str) -> Option<String> {
    let t = text.trim();
    let rest = t.strip_prefix("https://").or_else(|| t.strip_prefix("http://"))?;
    let rest = rest.strip_prefix("www.").unwrap_or(rest);
    for (prefix, raw, word) in SITES {
        if let Some(tail) = rest.strip_prefix(prefix) {
            let id = tail.split(['?', '#']).next().unwrap_or("").trim_end_matches('/');
            // a link already pointing at the raw code ("pastebin.com/raw/abc") keeps its id
            let id = id.strip_prefix("raw/").unwrap_or(id);
            let ok = !id.is_empty()
                && id.chars().all(|c| c.is_ascii_alphanumeric() || (!word && matches!(c, '-' | '_' | '/')));
            return ok.then(|| raw.replace("{id}", id));
        }
    }
    None
}

/// True when the text looks like a web link (known site or not).
pub fn is_link(text: &str) -> bool {
    let t = text.trim();
    t.starts_with("https://") || t.starts_with("http://")
}

/// Downloads the build code behind a link.
pub fn fetch_code(link: &str) -> Result<String, String> {
    // poe.ninja (PoE 2) character pages: their data is only served to poe.ninja's own site, but the page shows the
    // character's build code, ready to copy.
    let l = link.trim().to_ascii_lowercase();
    if l.contains("poe.ninja/") && !l.contains("/poe2/") && !l.contains("poe.ninja/pob/") {
        return Err("This is a Path of Exile 1 page on poe.ninja. Use the Path of Exile 2 pages (poe.ninja/poe2/…).".into());
    }
    if l.contains("poe.ninja/") && l.contains("/builds/") && l.contains("/character/") {
        return Err("poe.ninja does not let apps read character pages. On the page, copy the code under \
             \"Import Code for Path of Building\" and paste it here: the whole character comes in (tree, items, gems)."
            .into());
    }
    let url = raw_url(link).ok_or_else(|| {
        "This link is not from a build site the app knows: pobb.in, poe.ninja, Maxroll, poe2db, Pastebin or Rentry. \
         Paste the build code itself instead."
            .to_string()
    })?;
    let resp = HTTP.get(&url).call().map_err(|e| match e {
        ureq::Error::Status(404, _) => "This build link does not exist, or the build was deleted.".to_string(),
        ureq::Error::Status(429, _) => "The site is limiting requests: try again in a minute.".to_string(),
        ureq::Error::Status(code, _) => format!("The build site answered with error {code}."),
        e => format!("Cannot reach the build site: {e}"),
    })?;
    let body = resp.into_string().map_err(|e| format!("Cannot read the build site's answer: {e}"))?;
    let code = body.trim().to_string();
    if code.is_empty() || code.starts_with('<') {
        return Err("The build site did not return a build code (the page may need a sign-in or be private).".into());
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::raw_url;

    #[test]
    fn links_become_raw_addresses() {
        assert_eq!(raw_url("https://pobb.in/AbC-12_x").as_deref(), Some("https://pobb.in/pob/AbC-12_x"));
        assert_eq!(raw_url(" https://pobb.in/AbC/ \n").as_deref(), Some("https://pobb.in/pob/AbC"));
        assert_eq!(raw_url("https://poe.ninja/poe2/pob/1a2b").as_deref(), Some("https://poe.ninja/poe2/pob/raw/1a2b"));
        assert_eq!(raw_url("https://maxroll.gg/poe2/pob/xyz9").as_deref(), Some("https://maxroll.gg/poe2/api/pob/xyz9"));
        assert_eq!(raw_url("https://pastebin.com/raw/Qw12").as_deref(), Some("https://pastebin.com/raw/Qw12"));
        assert_eq!(raw_url("https://www.pastebin.com/Qw12?x=1").as_deref(), Some("https://pastebin.com/raw/Qw12"));
        assert_eq!(raw_url("https://poe2db.tw/pob/abc").as_deref(), Some("https://poe2db.tw/pob/abc/raw"));
        assert_eq!(raw_url("https://example.com/abc"), None);
        assert_eq!(raw_url("https://pobb.in/"), None);
        assert_eq!(raw_url("eNrtfQl..."), None);
    }
}

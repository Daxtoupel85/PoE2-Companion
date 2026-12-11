//! Passive tree images: PoB ships them as compressed DDS textures (zstd), in layer arrays
//! (one icon or frame per layer). The web interface cannot read this format: it is decoded here
//! and served as PNG through the `treeart` protocol (http://treeart.localhost/<version>/<file>/<what>.png).
//!
//! - `<what>` = `atlas`: all (small) layers pasted onto a grid of `ATLAS_COLS` columns;
//! - `<what>` = layer number (1 = first): a single layer, halved if it is larger than 2048 px.
//!
//! The PNG files produced are kept in the app cache: decoding only happens once.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const ATLAS_COLS: usize = 16;
static DECODER: std::sync::Mutex<Option<(PathBuf, Dds)>> = std::sync::Mutex::new(None);
const MAX_SIDE: usize = 2048;

struct Dds {
    width: usize,
    height: usize,
    mips: usize,
    layers: usize,
    format: Format,
    data_offset: usize,
    bytes: Vec<u8>,
}

#[derive(Clone, Copy, PartialEq)]
enum Format {
    Bc1,
    Bc3,
    Bc7,
    Rgba,
    Bgra,
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn read_dds(path: &Path) -> Result<Dds, String> {
    let file = fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut bytes = Vec::new();
    zstd::stream::read::Decoder::new(file)
        .and_then(|mut d| d.read_to_end(&mut bytes))
        .map_err(|e| format!("zstd {}: {e}", path.display()))?;
    if bytes.len() < 128 || &bytes[0..4] != b"DDS " {
        return Err(format!("{}: not a DDS file", path.display()));
    }
    let height = u32le(&bytes, 12) as usize;
    let width = u32le(&bytes, 16) as usize;
    let mips = (u32le(&bytes, 28) as usize).max(1);
    let pf_flags = u32le(&bytes, 80);
    let fourcc = &bytes[84..88];
    let mut layers = 1;
    let mut data_offset = 128;
    let format = if fourcc == b"DX10" {
        let dxgi = u32le(&bytes, 128);
        layers = (u32le(&bytes, 140) as usize).max(1);
        data_offset = 148;
        match dxgi {
            70..=72 => Format::Bc1,
            76..=78 => Format::Bc3,
            97..=99 => Format::Bc7,
            27..=29 => Format::Rgba,
            87..=91 => Format::Bgra,
            other => return Err(format!("unsupported DXGI format {other}")),
        }
    } else if fourcc == b"DXT1" {
        Format::Bc1
    } else if fourcc == b"DXT5" {
        Format::Bc3
    } else if pf_flags & 0x40 != 0 {
        // Uncompressed RGB: check the channel order
        if u32le(&bytes, 92) == 0x00ff_0000 { Format::Bgra } else { Format::Rgba }
    } else {
        return Err(format!("unsupported DDS format ({:?})", String::from_utf8_lossy(fourcc)));
    };
    Ok(Dds { width, height, mips, layers, format, data_offset, bytes })
}

fn mip_size(format: Format, w: usize, h: usize) -> usize {
    match format {
        Format::Bc1 => w.div_ceil(4) * h.div_ceil(4) * 8,
        Format::Bc3 | Format::Bc7 => w.div_ceil(4) * h.div_ceil(4) * 16,
        Format::Rgba | Format::Bgra => w * h * 4,
    }
}

impl Dds {
    fn layer_stride(&self) -> usize {
        (0..self.mips)
            .map(|m| mip_size(self.format, (self.width >> m).max(1), (self.height >> m).max(1)))
            .sum()
    }

    /// Layer `index` (0 = first), as 8-bit RGBA.
    fn decode_layer(&self, index: usize) -> Result<Vec<u8>, String> {
        if index >= self.layers {
            return Err(format!("layer {} missing ({} layers)", index + 1, self.layers));
        }
        let (w, h) = (self.width, self.height);
        let start = self.data_offset + index * self.layer_stride();
        let size = mip_size(self.format, w, h);
        let src = self.bytes.get(start..start + size).ok_or("truncated DDS file")?;
        let mut rgba = vec![0u8; w * h * 4];
        match self.format {
            Format::Rgba => rgba.copy_from_slice(src),
            Format::Bgra => {
                for (d, s) in rgba.as_chunks_mut::<4>().0.iter_mut().zip(src.as_chunks::<4>().0) {
                    d.copy_from_slice(&[s[2], s[1], s[0], s[3]]);
                }
            }
            f => {
                let mut px = vec![0u32; w * h];
                let r = match f {
                    Format::Bc1 => texture2ddecoder::decode_bc1(src, w, h, &mut px),
                    Format::Bc3 => texture2ddecoder::decode_bc3(src, w, h, &mut px),
                    _ => texture2ddecoder::decode_bc7(src, w, h, &mut px),
                };
                r.map_err(|e| format!("decoding: {e}"))?;
                for (d, p) in rgba.as_chunks_mut::<4>().0.iter_mut().zip(px) {
                    d.copy_from_slice(&[(p >> 16) as u8, (p >> 8) as u8, p as u8, (p >> 24) as u8]);
                }
            }
        }
        Ok(rgba)
    }
}

/// Halving (average of 4 pixels, premultiplied alpha so edges do not darken).
fn halve(src: &[u8], w: usize, h: usize) -> (Vec<u8>, usize, usize) {
    let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
    let mut out = vec![0u8; nw * nh * 4];
    for y in 0..nh {
        for x in 0..nw {
            let mut acc = [0u32; 4];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let sx = (x * 2 + dx).min(w - 1);
                let sy = (y * 2 + dy).min(h - 1);
                let i = (sy * w + sx) * 4;
                let a = src[i + 3] as u32;
                acc[0] += src[i] as u32 * a;
                acc[1] += src[i + 1] as u32 * a;
                acc[2] += src[i + 2] as u32 * a;
                acc[3] += a;
            }
            let o = (y * nw + x) * 4;
            if let (Some(r), Some(g), Some(b)) = (acc[0].checked_div(acc[3]), acc[1].checked_div(acc[3]), acc[2].checked_div(acc[3])) {
                out[o] = r as u8;
                out[o + 1] = g as u8;
                out[o + 2] = b as u8;
            }
            out[o + 3] = (acc[3] / 4) as u8;
        }
    }
    (out, nw, nh)
}

fn encode_png(rgba: &[u8], w: usize, h: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut writer = enc.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(rgba).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

fn render(dds: &Dds, what: &str) -> Result<Vec<u8>, String> {
    if what == "atlas" {
        let (w, h) = (dds.width, dds.height);
        let cols = ATLAS_COLS.min(dds.layers);
        let rows = dds.layers.div_ceil(ATLAS_COLS);
        let aw = cols * w;
        let mut atlas = vec![0u8; aw * rows * h * 4];
        for l in 0..dds.layers {
            let layer = dds.decode_layer(l)?;
            let (cx, cy) = ((l % ATLAS_COLS) * w, (l / ATLAS_COLS) * h);
            for y in 0..h {
                let d = ((cy + y) * aw + cx) * 4;
                atlas[d..d + w * 4].copy_from_slice(&layer[y * w * 4..(y + 1) * w * 4]);
            }
        }
        return encode_png(&atlas, aw, rows * h);
    }
    let index: usize = what.parse().map_err(|_| format!("invalid layer: {what}"))?;
    let mut img = dds.decode_layer(index.saturating_sub(1))?;
    let (mut w, mut h) = (dds.width, dds.height);
    while w > MAX_SIDE || h > MAX_SIDE {
        let r = halve(&img, w, h);
        (img, w, h) = r;
    }
    encode_png(&img, w, h)
}

fn safe(part: &str) -> bool {
    !part.is_empty() && !part.contains("..") && part.chars().all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c))
}

/// Answers `/<version>/<file>/<what>.png`: cached PNG, otherwise decoded then cached.
/// PNG files shipped as is by PoB (`/<version>/<file.png>`) are read directly.
pub fn serve(engine_dir: &Path, cache_dir: &Path, path: &str) -> Result<Vec<u8>, String> {
    let path = path.trim_start_matches('/');
    let decoded = percent_decode(path);
    let parts: Vec<&str> = decoded.split('/').collect();
    if !parts.iter().all(|p| safe(p)) {
        return Err("path refused".into());
    }
    let src_dir = engine_dir.join("src");
    // First path element: tree version (TreeData/<version>), or "skills" (gem icons,
    // Data/Skills) or "assets" (PoB interface images, Assets).
    let dir_of = |root: &str| match root {
        "skills" => src_dir.join("Data").join("Skills"),
        "assets" => src_dir.join("Assets"),
        ver => src_dir.join("TreeData").join(ver),
    };
    // The packed engine keeps pictures for the newest tree version only: older versions borrow them.
    let source = |root: &str, file: &str| {
        let p = dir_of(root).join(file);
        if p.exists() || matches!(root, "skills" | "assets") {
            return p;
        }
        tree_dirs_newest_first(&src_dir.join("TreeData")).into_iter().map(|d| d.join(file)).find(|q| q.exists()).unwrap_or(p)
    };
    match parts.as_slice() {
        [ver, file] if file.ends_with(".png") || file.ends_with(".webp") => fs::read(source(ver, file)).map_err(|e| e.to_string()),
        [ver, file, what] if file.ends_with(".dds.zst") && what.ends_with(".png") => {
            let what = what.trim_end_matches(".png");
            // Per engine version: an engine update can change the pictures (new gems shift the icon sheets)
            let cached: PathBuf = cache_dir.join("treeart").join(engine_version(engine_dir)).join(ver).join(format!("{file}.{what}.png"));
            if let Ok(b) = fs::read(&cached) {
                return Ok(b);
            }
            // One decode at a time (decompressed files weigh up to 80 MB); the last
            // file read stays in memory, because requests come in bursts for the same file.
            let mut last = DECODER.lock().unwrap_or_else(|e| e.into_inner());
            if let Ok(b) = fs::read(&cached) {
                return Ok(b);
            }
            let src = source(ver, file);
            if last.as_ref().map(|(p, _)| p != &src).unwrap_or(true) {
                *last = None;
                *last = Some((src.clone(), read_dds(&src)?));
            }
            let png = render(&last.as_ref().unwrap().1, what)?;
            if let Some(parent) = cached.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = crate::paths::write_atomic(&cached, &png);
            Ok(png)
        }
        _ => Err("unknown path".into()),
    }
}

/// Version of the engine in use (its folder does not change while the app runs), for the cache folder.
fn engine_version(engine_dir: &Path) -> &'static str {
    static V: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    V.get_or_init(|| {
        let v = crate::updater::manifest_version(engine_dir);
        let v: String = v.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
        if v.is_empty() { "unknown".into() } else { v }
    })
}

/// Newest `TreeData/<major>_<minor>` folder (looked up once: the engine does not change while the app runs).
/// Tree version folders, newest first: an older tree borrows a picture from the newest one that has it (1.0 ships
/// .webp sheets only, 0.5 and before .dds.zst textures).
fn tree_dirs_newest_first(tree_data: &Path) -> Vec<PathBuf> {
    static DIRS: std::sync::OnceLock<Vec<PathBuf>> = std::sync::OnceLock::new();
    DIRS.get_or_init(|| {
        let mut v: Vec<((u32, u32), PathBuf)> = fs::read_dir(tree_data)
            .map(|r| {
                r.flatten()
                    .filter_map(|e| {
                        let name = e.file_name().into_string().ok()?;
                        let (a, b) = name.split_once('_')?;
                        Some(((a.parse::<u32>().ok()?, b.parse::<u32>().ok()?), e.path()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        v.sort_by(|a, b| b.0.cmp(&a.0));
        v.into_iter().map(|(_, p)| p).collect()
    })
    .clone()
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_tree_art() {
        let engine = crate::engine::find_engine_dir();
        let cache = std::env::temp_dir().join("pob-studio-treeart-test");
        let _ = fs::remove_dir_all(&cache);
        for (file, what) in [
            ("skills_64_64_BC1.dds.zst", "atlas"),
            ("group-background_216_216_BC7.dds.zst", "atlas"),
            ("ascendancy-background_4008_4008_BC7.dds.zst", "1"),
            ("ascendancy-background_1500_1500_BC7.dds.zst", "26"),
            ("skills:gem-icons_64_64_BC1.dds.zst", "atlas"),
        ] {
            let t = std::time::Instant::now();
            let (root, file) = file.split_once(':').unwrap_or(("0_5", file));
            let png = serve(&engine, &cache, &format!("/{root}/{file}/{what}.png")).unwrap();
            println!("{file} {what}: {} KB in {:?}", png.len() / 1024, t.elapsed());
            assert_eq!(&png[1..4], b"PNG");
        }
        println!("PNG in {}", cache.display());
    }
}

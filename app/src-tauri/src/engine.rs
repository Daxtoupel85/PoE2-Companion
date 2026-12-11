//! Path of Building PoE2 calculation engine, called in headless mode.
//!
//! The Lua state lives in a dedicated thread (LuaJIT is not thread-safe and PoB
//! relies on the current directory). Other threads send it jobs through a
//! channel and wait for the answer.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc;

use base64::Engine as _;
use mlua::{Lua, LuaSerdeExt, SerializeOptions, Table, Value};
use serde::{Deserialize, Serialize};

type Job = Box<dyn FnOnce(Result<&Lua, &str>) + Send>;

#[derive(Clone)]
pub struct Engine {
    tx: mpsc::Sender<Job>,
}

/// Stats shown by the first screen: (PoB key, label).
const STAT_KEYS: &[(&str, &str)] = &[
    ("FullDPS", "Full DPS"),
    ("CombinedDPS", "Combined DPS"),
    ("TotalDPS", "Hit DPS"),
    ("TotalDot", "Damage over time DPS"),
    ("AverageHit", "Average hit"),
    ("Speed", "Speed (attacks/casts per s)"),
    ("CritChance", "Crit chance (%)"),
    ("CritMultiplier", "Crit multiplier"),
    ("HitChance", "Hit chance (%)"),
    ("Life", "Life"),
    ("EnergyShield", "Energy shield"),
    ("Mana", "Mana"),
    ("Spirit", "Spirit"),
    ("Armour", "Armour"),
    ("Evasion", "Evasion"),
    ("FireResist", "Fire resistance (%)"),
    ("ColdResist", "Cold resistance (%)"),
    ("LightningResist", "Lightning resistance (%)"),
    ("ChaosResist", "Chaos resistance (%)"),
    ("TotalEHP", "Effective health pool (EHP)"),
    ("EffectiveMovementSpeedMod", "Movement speed (x)"),
];

#[derive(Serialize)]
pub struct Stat {
    pub key: String,
    pub label: String,
    pub value: f64,
}

#[derive(Serialize)]
pub struct BuildSummary {
    pub name: String,
    pub level: Option<i64>,
    pub class: Option<String>,
    pub ascendancy: Option<String>,
    pub main_skill: Option<String>,
    pub stats: Vec<Stat>,
}

/// What TRY_ITEM returns: slot used, item replaced, new item name, error.
type TryItemOut = (Option<String>, Option<String>, Option<String>, Option<String>);

impl Engine {
    /// Starts the engine thread. PoB loads (a few seconds) in the
    /// background; requests sent meanwhile wait their turn.
    pub fn start(engine_dir: PathBuf) -> Engine {
        Self::start_thread(engine_dir).0
    }

    /// Like `start`, and also returns the thread: once every copy of the `Engine` is dropped, joining it waits until
    /// its Lua state (and the DLLs it loaded) are released.
    pub fn start_thread(engine_dir: PathBuf) -> (Engine, std::thread::JoinHandle<()>) {
        set_dll_directory(&engine_dir.join("runtime"));
        let (tx, rx) = mpsc::channel::<Job>();
        let handle = std::thread::Builder::new()
            .name("pob-engine".into())
            .stack_size(64 * 1024 * 1024)
            .spawn(move || {
                let init = init_lua(&engine_dir).map_err(|e| e.to_string());
                if let Err(e) = &init {
                    eprintln!("[engine] failed to load: {e}");
                    crate::applog::write("engine", &format!("failed to load: {e}"));
                }
                // After a burst of calls, once the engine has been idle for a moment, free the memory left by the
                // recalculations (a full Lua collection): keeps the app's memory low between edits.
                let mut garbage = false;
                loop {
                    match rx.recv_timeout(std::time::Duration::from_secs(2)) {
                        Ok(job) => {
                            match &init {
                                Ok(lua) => job(Ok(lua)),
                                Err(e) => job(Err(e)),
                            }
                            garbage = true;
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            if let (true, Ok(lua)) = (garbage, &init) {
                                let _ = lua.gc_collect();
                                garbage = false;
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
            })
            .expect("could not start the engine thread");
        (Engine { tx }, handle)
    }

    /// The build as PoB saves it (XML).
    pub fn save_xml(&self) -> Result<String, String> {
        self.call(|lua| lua.load("return build:SaveDB('studio')").eval())
    }

    /// Runs `f` in the engine thread and returns its result (blocking).
    pub fn call<R, F>(&self, f: F) -> Result<R, String>
    where
        R: Send + 'static,
        F: FnOnce(&Lua) -> mlua::Result<R> + Send + 'static,
    {
        let (rtx, rrx) = mpsc::channel();
        let job: Job = Box::new(move |lua| {
            let res = match lua {
                Ok(lua) => f(lua).map_err(|e| e.to_string()),
                Err(e) => Err(format!("The PoB engine could not load: {e}")),
            };
            let _ = rtx.send(res);
        });
        self.tx.send(job).map_err(|_| "The engine thread has stopped".to_string())?;
        rrx.recv().map_err(|_| "The engine thread has stopped".to_string())?
    }

    pub fn load_xml(&self, xml: String, name: String) -> Result<BuildSummary, String> {
        self.call(move |lua| {
            let load: mlua::Function = lua.globals().get("loadBuildFromXML")?;
            load.call::<()>((xml, name))?;
            summarize(lua)
        })
    }

    /// Tries an item (text copied from the game or PoB) on the loaded build, in the
    /// first compatible slot (or `slot` if given), and returns the stats
    /// before/after. The original build is restored afterwards: nothing is modified.
    pub fn try_item(&self, item_text: String, slot: Option<String>) -> Result<VariantResult, String> {
        self.call(move |lua| {
            // Full recalculation before measuring, so before/after are compared on equal terms
            // (e.g. PoB's automatic level is only recalculated at that point).
            lua.load("build.buildFlag = true; runCallback('OnFrame')").exec()?;
            let before = summarize(lua)?;
            let snapshot: (String, String) = lua.load("return build:SaveDB('variant'), build.buildName").eval()?;

            let apply: mlua::Function = lua.load(TRY_ITEM).set_name("try_item").eval()?;
            let applied: mlua::Result<TryItemOut> =
                apply.call((item_text, slot));
            let result = applied.and_then(|(slot, replaced, new_item, err)| match err {
                Some(e) => Err(mlua::Error::RuntimeError(e)),
                None => Ok(VariantResult {
                    slot: slot.unwrap_or_default(),
                    replaced,
                    new_item: new_item.unwrap_or_default(),
                    after: summarize(lua)?,
                    before,
                }),
            });

            // Always restore the original build, even on error.
            let load: mlua::Function = lua.globals().get("loadBuildFromXML")?;
            load.call::<()>(snapshot)?;
            result
        })
    }

    /// Calls `__studio[func](args)` (see src/lua/studio.lua) and returns the result as JSON.
    /// This is the generic entry point for the interface pages.
    pub fn studio(&self, func: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
        self.call(move |lua| {
            let api: Table = lua.globals().get("__studio")?;
            let f: Option<mlua::Function> = api.get(func.as_str())?;
            let f = f.ok_or_else(|| mlua::Error::RuntimeError(format!("unknown function: {func}")))?;
            let opts = SerializeOptions::new().serialize_none_to_null(false).serialize_unit_to_null(false);
            let a = lua.to_value_with(&args, opts)?;
            let r: Value = f.call(a)?;
            lua.from_value(r)
        })
    }

    /// Supports compatible with the main skill: DPS when added, when
    /// replacing each current support, and value of the current supports.
    pub fn gem_report(&self) -> Result<GemReport, String> {
        self.call(|lua| {
            let f: mlua::Function = lua.load("return __studioVariants.gems").eval()?;
            lua.from_value(f.call::<Value>(())?)
        })
    }

    /// Passives to take (paths up to `max_depth` points) and passives to remove.
    pub fn passive_report(&self, max_depth: u32) -> Result<PassiveReport, String> {
        self.call(move |lua| {
            let f: mlua::Function = lua.load("return __studioVariants.passives").eval()?;
            lua.from_value(f.call::<Value>(max_depth)?)
        })
    }
}

const VARIANTS_LUA: &str = include_str!("lua/variants.lua");
const STUDIO_LUA: &str = include_str!("lua/studio.lua");

/// Summary stats of a simulation.
#[derive(Serialize, Deserialize, Clone, Copy, Debug)]
pub struct Metrics {
    pub dps: f64,
    pub life: f64,
    pub es: f64,
    pub ehp: f64,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct CurrentGem {
    pub index: i64,
    pub name: String,
    pub support: bool,
    pub level: Option<f64>,
    pub quality: f64,
    pub enabled: bool,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GemSwap {
    pub replaces: String,
    pub dps: f64,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GemCandidate {
    pub name: String,
    /// Lineage gem (rare, dropped by bosses).
    #[serde(default)]
    pub lineage: bool,
    /// Current support of the same family (in that case, adding would replace it).
    #[serde(default)]
    pub family_of: Option<String>,
    /// DPS when this support is added to the group.
    pub add: f64,
    /// Full DPS only: the support brings a hit of its own (e.g. an explosion on kill), named here.
    #[serde(default)]
    pub own_skill: Option<String>,
    /// DPS when each current support is replaced by this one.
    #[serde(default)]
    pub swaps: Vec<GemSwap>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GemRemoval {
    pub name: String,
    pub dps: f64,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct GemReport {
    pub skill: String,
    pub group: String,
    pub base_dps: f64,
    #[serde(default)]
    pub current: Vec<CurrentGem>,
    #[serde(default)]
    pub candidates: Vec<GemCandidate>,
    #[serde(default)]
    pub removals: Vec<GemRemoval>,
    pub evaluations: i64,
    /// DPS figures are Full DPS (skills ticked for it) rather than the main skill's.
    #[serde(default)]
    pub full_dps: bool,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct PassiveOption {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub points: i64,
    #[serde(default)]
    pub stats: Vec<String>,
    pub m: Metrics,
    /// Other nodes to take on the path (for additions).
    #[serde(default)]
    pub via: Vec<String>,
    /// Stats with this node alone, without its path (if the path is longer than one point).
    #[serde(default)]
    pub alone: Option<Metrics>,
    /// Ids of the nodes involved: full path (addition) or node and its dependents (removal).
    #[serde(default)]
    pub path: Vec<i64>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct PassiveReport {
    pub base: Metrics,
    #[serde(default)]
    pub adds: Vec<PassiveOption>,
    #[serde(default)]
    pub removes: Vec<PassiveOption>,
    pub used: i64,
    #[serde(default)]
    pub full_dps: bool,
}

#[derive(Serialize)]
pub struct VariantResult {
    pub slot: String,
    pub replaced: Option<String>,
    pub new_item: String,
    pub before: BuildSummary,
    pub after: BuildSummary,
}

/// Equips an item in place of the one in the compatible slot.
/// Returns (slot, replaced item, new item, error).
const TRY_ITEM: &str = r#"
return function(raw, wantedSlot)
  local itemsTab = build.itemsTab
  local item = new("Item"):Item(raw)
  if not item.base then
    return nil, nil, nil, "PoB does not recognise this item (copy it with Ctrl+C in the game or in PoB)"
  end
  local target
  for _, slot in ipairs(itemsTab.orderedSlots) do
    if not slot.nodeId and slot:IsShown()
      and (wantedSlot == nil or slot.slotName == wantedSlot)
      and itemsTab:IsItemValidForSlot(item, slot.slotName) then
      target = slot
      break
    end
  end
  if not target then
    return nil, nil, nil, "No compatible slot for this item"
  end
  local old = itemsTab.items[target.selItemId]
  itemsTab:AddItem(item, true)
  target:SetSelItemId(item.id)
  itemsTab:PopulateSlots()
  build.buildFlag = true
  runCallback("OnFrame")
  return target.slotName, old and old.name, item.name, nil
end
"#;

/// lua51.dll is delay-loaded (see build.rs): tell Windows where to find it
/// before the first Lua call. lua-utf8.dll then reuses this same DLL.
#[cfg(windows)]
pub fn set_dll_directory(dir: &Path) {
    use std::os::windows::ffi::OsStrExt;
    unsafe extern "system" {
        fn SetDllDirectoryW(path: *const u16) -> i32;
    }
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe { SetDllDirectoryW(wide.as_ptr()) } == 0 {
        eprintln!("[engine] SetDllDirectory failed for {}", dir.display());
    }
}

#[cfg(not(windows))]
pub fn set_dll_directory(_dir: &Path) {}

/// Decodes a PoB build code (URL-safe base64 + zlib) into XML.
pub fn decode_build_code(code: &str) -> Result<String, String> {
    use base64::engine::{general_purpose::GeneralPurpose, DecodePaddingMode, GeneralPurposeConfig};
    const B64: GeneralPurpose = GeneralPurpose::new(
        &base64::alphabet::URL_SAFE,
        GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
    );
    let cleaned: String = code
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    let bytes = B64
        .decode(cleaned)
        .map_err(|_| "This text is not a valid PoB build code (base64)".to_string())?;
    let xml = inflate(&bytes).map_err(|_| "This text is not a valid PoB build code (zlib)".to_string())?;
    String::from_utf8(xml).map_err(|_| "The decoded build is not UTF-8 text".to_string())
}

/// Unpacks zlib data, up to 64 MB (a real build is well under 1 MB): a crafted code cannot fill the memory.
fn inflate(data: &[u8]) -> std::io::Result<Vec<u8>> {
    const MAX: u64 = 64 << 20;
    let mut out = Vec::new();
    flate2::read::ZlibDecoder::new(data).take(MAX + 1).read_to_end(&mut out)?;
    if out.len() as u64 > MAX {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "too large"));
    }
    Ok(out)
}

/// PoB build code from the XML (zlib then URL base64, like PoB's export).
pub fn encode_build_code(xml: &str) -> Result<String, String> {
    use base64::Engine as _;
    let packed = deflate(xml.as_bytes()).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::URL_SAFE.encode(packed))
}

fn deflate(data: &[u8]) -> std::io::Result<Vec<u8>> {
    use std::io::Write;
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(data)?;
    enc.finish()
}

/// Bootstrap Lua: module paths + stripping of "#@" lines (SimpleGraphic directive).
const BOOTSTRAP: &str = r#"
package.path = "../runtime/lua/?.lua;../runtime/lua/?/init.lua;./?.lua"
package.cpath = "../runtime/?.dll"
-- Usually provided by the luajit executable (command line arguments).
arg = {}
-- No console: the wrapper waits for "Enter" after an error, we must never block.
io.read = function() return nil end
local function readStripped(path)
  local f, err = io.open(path, "rb")
  if not f then return nil, err end
  local s = f:read("*a")
  f:close()
  return (s:gsub("^#[^\n]*", ""))
end
function loadfile(path)
  local s, err = readStripped(path)
  if not s then return nil, err end
  return loadstring(s, "@" .. path)
end
function dofile(path)
  return assert(loadfile(path))()
end
"#;

fn init_lua(engine_dir: &Path) -> mlua::Result<Lua> {
    let src = engine_dir.join("src");
    std::env::set_current_dir(&src).map_err(|e| {
        mlua::Error::RuntimeError(format!("engine folder not found ({}): {e}", src.display()))
    })?;

    // Full libraries (ffi, jit, debug): PoB needs them.
    let lua = unsafe { Lua::unsafe_new() };
    lua.load(BOOTSTRAP).set_name("bootstrap").exec()?;
    lua.load("dofile('HeadlessWrapper.lua')").set_name("HeadlessWrapper").exec()?;

    let ok: bool = lua.load("return build ~= nil").eval()?;
    if !ok {
        let msg: Option<String> = lua.load("return __mainObject__ and __mainObject__.promptMsg").eval()?;
        return Err(mlua::Error::RuntimeError(msg.unwrap_or_else(|| "build not found".into())));
    }

    // In headless mode, Inflate/Deflate are empty: provide them (needed to import codes).
    let g = lua.globals();
    g.set(
        "Inflate",
        lua.create_function(|lua, data: mlua::String| {
            inflate(&data.as_bytes()).ok().map(|b| lua.create_string(b)).transpose()
        })?,
    )?;
    g.set(
        "Deflate",
        lua.create_function(|lua, data: mlua::String| {
            deflate(&data.as_bytes()).ok().map(|b| lua.create_string(b)).transpose()
        })?,
    )?;
    // Our variant analyses (gems, passives), see src/lua/variants.lua.
    let variants: Table = lua.load(VARIANTS_LUA).set_name("variants.lua").eval()?;
    g.set("__studioVariants", variants)?;
    // Page API (tree, calculations, config, items, skills). `__arrayMT` marks
    // tables to export as JSON arrays, even when empty.
    g.set("__arrayMT", lua.array_metatable())?;
    let studio: Table = lua.load(STUDIO_LUA).set_name("studio.lua").eval()?;
    g.set("__studio", studio)?;
    eprintln!("[engine] PoB PoE2 loaded");
    Ok(lua)
}

fn summarize(lua: &Lua) -> mlua::Result<BuildSummary> {
    let info: Table = lua
        .load(
            r#"
            local spec = build.spec
            local skill
            pcall(function()
              skill = build.calcsTab.mainEnv.player.mainSkill.activeEffect.grantedEffect.name
            end)
            return {
              name = build.buildName,
              level = build.characterLevel,
              class = spec and spec.curClassName,
              ascendancy = spec and spec.curAscendClassName,
              skill = skill,
            }
            "#,
        )
        .set_name("summary")
        .eval()?;
    let output: Table = lua.load("return build.calcsTab.mainOutput").eval()?;

    let mut stats = Vec::new();
    for (key, label) in STAT_KEYS {
        let value = match output.get::<Value>(*key)? {
            Value::Integer(i) => i as f64,
            Value::Number(n) => n,
            _ => continue,
        };
        stats.push(Stat { key: key.to_string(), label: label.to_string(), value });
    }

    let ascendancy: Option<String> = info.get("ascendancy")?;
    Ok(BuildSummary {
        name: info.get::<Option<String>>("name")?.unwrap_or_default(),
        level: info.get("level")?,
        class: info.get("class")?,
        ascendancy: ascendancy.filter(|a| a != "None"),
        main_skill: info.get("skill")?,
        stats,
    })
}

/// Finds the `engine/` folder: POB_ENGINE_DIR variable, then an engine downloaded by the updater, then next
/// to the exe or in its parents, otherwise the development repository.
/// Chosen once per run: an engine downloaded by the updater replaces the active one only at the next start.
pub fn find_engine_dir() -> PathBuf {
    static DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    DIR.get_or_init(locate_engine_dir).clone()
}

fn locate_engine_dir() -> PathBuf {
    if let Ok(p) = std::env::var("POB_ENGINE_DIR") {
        return PathBuf::from(p);
    }
    // Engine downloaded from the app (settings, "Game data")
    if !cfg!(test)
        && let Some(dir) = crate::updater::current_downloaded() {
            return dir;
        }
    if let Ok(exe) = std::env::current_exe() {
        for dir in exe.ancestors().skip(1) {
            let candidate = dir.join("engine");
            if candidate.join("src").join("HeadlessWrapper.lua").exists() {
                return candidate;
            }
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("engine")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Loads the real engine, builds a Fireball build, exports it as a PoB code
    /// then reloads it from that code: the whole chain must give the same numbers.
    #[test]
    fn fireball_round_trip() {
        let engine = Engine::start(find_engine_dir());
        let xml = engine
            .call(|lua| {
                lua.load(
                    r#"
                    newBuild()
                    build.itemsTab:CreateDisplayItemFromRaw("New Item\nRazor Quarterstaff\n80% increased Spell Damage")
                    build.itemsTab:AddDisplayItem()
                    build.skillsTab:PasteSocketGroup("Fireball 20/0  1")
                    build.mainSocketGroup = 1
                    runCallback("OnFrame")
                    return build:SaveDB("test")
                    "#,
                )
                .eval::<String>()
            })
            .expect("building the build");
        let direct = engine.call(summarize).expect("direct summary");

        let code = base64::engine::general_purpose::URL_SAFE.encode(deflate(xml.as_bytes()).unwrap());
        let decoded = decode_build_code(&code).expect("decoding the code");
        let via_code = engine.load_xml(decoded, "test".into()).expect("loading from code");

        let get = |b: &BuildSummary, k: &str| b.stats.iter().find(|s| s.key == k).map(|s| s.value);
        let dps = get(&direct, "TotalDPS").expect("TotalDPS present");
        println!("Fireball: DPS={dps:.1} Life={:?} skill={:?}", get(&direct, "Life"), direct.main_skill);
        assert!(dps > 0.0);
        assert_eq!(get(&via_code, "TotalDPS"), Some(dps));
        assert_eq!(get(&via_code, "Life"), get(&direct, "Life"));
    }

    /// A staff with +80% spell damage must increase Fireball's DPS,
    /// and the original build must be restored exactly.
    #[test]
    fn try_item_compares_and_restores() {
        let engine = Engine::start(find_engine_dir());
        engine
            .call(|lua| {
                lua.load(
                    r#"
                    newBuild()
                    build.itemsTab:CreateDisplayItemFromRaw("New Item\nRazor Quarterstaff")
                    build.itemsTab:AddDisplayItem()
                    build.skillsTab:PasteSocketGroup("Fireball 20/0  1")
                    build.mainSocketGroup = 1
                    runCallback("OnFrame")
                    "#,
                )
                .exec()
            })
            .unwrap();
        let get = |b: &BuildSummary, k: &str| b.stats.iter().find(|s| s.key == k).map(|s| s.value);

        let v = engine
            .try_item("Rarity: Rare\nTest Staff\nRazor Quarterstaff\n80% increased Spell Damage".into(), None)
            .expect("variant");
        let (before, after) = (get(&v.before, "TotalDPS").unwrap(), get(&v.after, "TotalDPS").unwrap());
        println!("slot={} replaced={:?} DPS {before:.1} -> {after:.1}", v.slot, v.replaced);
        assert!(after > before * 1.3, "DPS should rise clearly");

        let restored = engine.call(summarize).unwrap();
        assert_eq!(get(&restored, "TotalDPS"), Some(before));

        let err = engine.try_item("this is not an item".into(), None);
        assert!(err.is_err());
        assert_eq!(get(&engine.call(summarize).unwrap(), "TotalDPS"), Some(before));
    }

    fn fireball_with_supports(engine: &Engine) {
        engine
            .call(|lua| {
                lua.load(
                    r#"
                    newBuild()
                    build.itemsTab:CreateDisplayItemFromRaw("New Item\nRazor Quarterstaff\n80% increased Spell Damage")
                    build.itemsTab:AddDisplayItem()
                    build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nRapid Casting I 1/0  1\nControlled Destruction 1/0  1")
                    build.mainSocketGroup = 1
                    build.characterLevel = 60
                    build.characterLevelAutoMode = false
                    runCallback("OnFrame")
                    "#,
                )
                .exec()
            })
            .unwrap();
        // POB_STUDIO_FIXTURE=path.xml: writes this build to test the app by hand.
        if let Ok(out) = std::env::var("POB_STUDIO_FIXTURE") {
            let xml: String = engine.call(|lua| lua.load("return build:SaveDB('fixture')").eval()).unwrap();
            std::fs::write(out, xml).unwrap();
        }
    }

    /// Support ranking: candidates, at least one gain, every current support
    /// counts, and the build is intact afterwards.
    #[test]
    fn gem_report_ranks_supports() {
        let engine = Engine::start(find_engine_dir());
        fireball_with_supports(&engine);
        let before = engine.call(summarize).unwrap();

        let t0 = std::time::Instant::now();
        let r = engine.gem_report().expect("gem report");
        let mut best: Vec<_> = r.candidates.iter().collect();
        best.sort_by(|a, b| b.add.total_cmp(&a.add));
        println!(
            "{}: base {:.1}, {} candidates, {} calculations in {:?}",
            r.skill, r.base_dps, r.candidates.len(), r.evaluations, t0.elapsed()
        );
        for c in best.iter().take(5) {
            println!("  + {:<28} {:.1}", c.name, c.add);
        }
        for g in &r.removals {
            println!("  - without {:<21} {:.1}", g.name, g.dps);
        }
        assert_eq!(r.skill, "Fireball");
        assert!(r.base_dps > 0.0);
        assert!(r.candidates.len() > 5);
        assert!(best[0].add > r.base_dps);
        assert_eq!(r.removals.len(), 2);
        assert!(r.removals.iter().all(|g| g.dps < r.base_dps));
        assert!(r.candidates.iter().all(|c| c.swaps.len() == 2));
        let fam2 = r.candidates.iter().find(|c| c.name == "Rapid Casting II").expect("Rapid Casting II");
        assert_eq!(fam2.family_of.as_deref(), Some("Rapid Casting I"));

        let after = engine.call(summarize).unwrap();
        let dps = |b: &BuildSummary| b.stats.iter().find(|s| s.key == "TotalDPS").map(|s| s.value);
        assert_eq!(dps(&after), dps(&before));
    }

    /// Passives: nodes in reach with a measurable effect, build intact afterwards.
    #[test]
    fn passive_report_finds_nodes() {
        let engine = Engine::start(find_engine_dir());
        fireball_with_supports(&engine);
        let before = engine.call(summarize).unwrap();

        let t0 = std::time::Instant::now();
        let r = engine.passive_report(4).expect("passive report");
        let mut best: Vec<_> = r.adds.iter().collect();
        best.sort_by(|a, b| ((b.m.dps - r.base.dps) / b.points as f64).total_cmp(&((a.m.dps - r.base.dps) / a.points as f64)));
        println!("{} nodes in reach, {} removable, in {:?}", r.adds.len(), r.removes.len(), t0.elapsed());
        for n in best.iter().take(5) {
            println!("  {:<30} {} pt  DPS {:+.1}  {:?}", n.name, n.points, n.m.dps - r.base.dps, n.stats);
        }
        assert!(!r.adds.is_empty());
        assert!(r.adds.iter().all(|n| n.points >= 1 && n.points <= 4));
        assert!(best[0].m.dps > r.base.dps, "at least one nearby passive must increase DPS");

        let after = engine.call(summarize).unwrap();
        let dps = |b: &BuildSummary| b.stats.iter().find(|s| s.key == "TotalDPS").map(|s| s.value);
        assert_eq!(dps(&after), dps(&before));
    }

    /// Demo build: class, passives, items and skills in place.
    #[test]
    fn demo_build_is_complete() {
        let engine = Engine::start(find_engine_dir());
        engine.studio("demoBuild".into(), serde_json::Value::Null).expect("demo");
        let info: (String, String, i64, i64) = engine
            .call(|lua| {
                lua.load(
                    r#"
                    local n, items = 0, 0
                    for _, node in pairs(build.spec.allocNodes) do n = n + 1 end
                    for _, slot in ipairs(build.itemsTab.orderedSlots) do
                      if slot.selItemId and slot.selItemId > 0 then items = items + 1 end
                    end
                    return build.spec.curClassName, build.spec.curAscendClassName, n, items
                    "#,
                )
                .eval()
            })
            .unwrap();
        let s = engine.call(summarize).unwrap();
        let get = |k: &str| s.stats.iter().find(|x| x.key == k).map(|x| x.value).unwrap_or(0.0);
        println!("demo: {info:?} DPS={:.0} Life={:.0} ES={:.0} FireRes={:.0}", get("CombinedDPS"), get("Life"), get("EnergyShield"), get("FireResist"));
        assert_eq!(info.0, "Sorceress");
        assert_eq!(info.1, "Stormweaver");
        assert!(info.2 > 55, "allocated passives: {}", info.2);
        assert!(info.3 >= 8, "equipped items: {}", info.3);
        assert!(get("Life") > 500.0);
    }

    /// Every page API function answers on the demo build, and mutations
    /// really change the build.
    #[test]
    fn studio_api_round_trip() {
        use serde_json::{json, Value};
        let engine = Engine::start(find_engine_dir());
        let st = |f: &str, a: Value| engine.studio(f.into(), a).unwrap_or_else(|e| panic!("{f}: {e}"));
        st("demoBuild", Value::Null);

        let ov = st("overview", Value::Null);
        let stats = ov["stats"].as_array().unwrap();
        println!("overview: {} lines, points {}, warnings {}", stats.len(), ov["points"], ov["warnings"]);
        assert!(stats.len() > 10);
        let with_bd = stats.iter().find(|s| s["breakdown"] == json!(true)).expect("stat with breakdown");
        let bd = st("statBreakdown", json!({ "index": with_bd["index"] }));
        println!("breakdown of {}: {} sections", with_bd["label"], bd.as_array().unwrap().len());

        let tree = st("treeData", Value::Null);
        let nodes = tree["nodes"].as_array().unwrap();
        let edges = tree["edges"].as_array().unwrap();
        let arcs = edges.iter().filter(|e| e.get("arc").is_some()).count();
        println!("tree {}: {} nodes, {} links ({} arcs), {} classes", tree["version"], nodes.len(), edges.len(), arcs, tree["classes"].as_array().unwrap().len());
        assert!(nodes.len() > 1000 && arcs > 100);

        let state = st("treeState", Value::Null);
        let alloc: Vec<i64> = state["alloc"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect();
        // An unallocated but reachable node: look for a neighbour of an allocated node
        let mut target = None;
        for e in edges {
            let (a, b) = (e["a"].as_i64().unwrap(), e["b"].as_i64().unwrap());
            if alloc.contains(&a) && !alloc.contains(&b) {
                target = Some(b);
                break;
            }
        }
        let target = target.expect("free neighbour");
        let info = st("nodeInfo", json!({ "id": target }));
        println!("hover {}: path {:?}, gains {}", info["name"], info["path"], info["single"]);
        st("allocNode", json!({ "id": target }));
        let state2 = st("treeState", Value::Null);
        assert_eq!(state2["alloc"].as_array().unwrap().len(), alloc.len() + info["path"].as_array().unwrap().len());
        st("deallocNode", json!({ "id": target }));
        assert_eq!(st("treeState", Value::Null)["alloc"].as_array().unwrap().len(), alloc.len());

        let cfg = st("config", Value::Null);
        let sections = cfg["sections"].as_array().unwrap();
        let count: usize = sections.iter().map(|s| s["options"].as_array().unwrap().len()).sum();
        println!("config: {} sections, {} visible options, {} hidden", sections.len(), count, cfg["hidden"]);
        assert!(count > 10);
        let life_before = st("summary", Value::Null)["out"]["TotalEHP"].as_f64().unwrap_or(0.0);
        st("setConfig", json!({ "var": "conditionEnemyShocked", "value": true }));
        let shocked = st("summary", Value::Null);
        println!("EHP {life_before:.0}, DPS with shocked enemy {}, types {}, crit {}", shocked["out"]["CombinedDPS"], shocked["types"], shocked["out"]["CritChance"]);
        st("setConfig", json!({ "var": "conditionEnemyShocked", "value": null }));

        let calcs = st("calcs", Value::Null);
        let secs = calcs["sections"].as_array().unwrap();
        println!("calcs: {} sections ({:?})", secs.len(), secs.iter().map(|s| s["id"].as_str().unwrap_or("?")).collect::<Vec<_>>());
        assert!(secs.len() > 5);
        let first_ref = secs[0]["subs"][0]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| r["cells"].as_array().unwrap().iter())
            .find_map(|c| c.get("ref").cloned())
            .expect("cell");
        let cbd = st("calcBreakdown", json!({ "ref": first_ref }));
        println!("calcs breakdown: {} sections", cbd.as_array().unwrap().len());

        let items = st("items", Value::Null);
        let slots = items["slots"].as_array().unwrap();
        let equipped = slots.iter().find(|s| s.get("itemId").is_some()).expect("equipped item");
        println!("items: {} slots, {} items", slots.len(), items["items"].as_array().unwrap().len());
        let tt = st("itemTooltip", json!({ "id": equipped["itemId"], "slot": equipped["name"] }));
        assert!(tt["lines"].as_array().unwrap().len() > 3);
        let slot_name = equipped["name"].clone();
        st("equipItem", json!({ "slot": slot_name, "id": 0 }));
        st("equipItem", json!({ "slot": slot_name, "id": equipped["itemId"] }));
        let added = st("addItem", json!({ "raw": "Rarity: Rare\nTest Ring\nIron Ring\n--------\n+50 to maximum Life" }));
        assert!(added["id"].as_i64().is_some());

        let skills = st("skills", Value::Null);
        println!("skills: {} groups, main {}", skills["groups"].as_array().unwrap().len(), skills["main"]);
        st("setGem", json!({ "group": 1, "gem": 1, "level": 15 }));
        assert_eq!(st("skills", Value::Null)["groups"][0]["gems"][0]["level"], json!(15));
        st("addGem", json!({ "group": 2, "name": "Arcane Surge" }));
        st("removeGem", json!({ "group": 2, "gem": 3 }));
        let dps = st("skillDps", Value::Null);
        println!("dps by group: {dps}");
        let gems = st("gemList", Value::Null);
        assert!(gems.as_array().unwrap().len() > 100);
        let gtt = st("gemTooltip", json!({ "group": 1, "gem": 1 }));
        println!("gem tooltip: {} lines", gtt["lines"].as_array().unwrap().len());
        assert!(gtt["lines"].as_array().unwrap().len() > 3);
        st("gemTooltip", json!({ "gemId": gems[0]["id"], "level": 1 }));

        let db = st("itemDb", Value::Null);
        let uniques = db["uniques"].as_array().unwrap();
        println!("item database: {} uniques, {} bases", uniques.len(), db["bases"].as_array().unwrap().len());
        assert!(uniques.len() > 50);
        let u = &uniques[0];
        let dtt = st("dbTooltip", json!({ "kind": "unique", "key": u["key"] }));
        assert!(dtt["lines"].as_array().unwrap().len() > 3);
        let b = &db["bases"][0];
        st("dbTooltip", json!({ "kind": "base", "key": b["key"] }));
        let ring = uniques.iter().find(|u| u["type"] == json!("Ring")).expect("unique ring");
        let add = st("dbAdd", json!({ "kind": "unique", "key": ring["key"] }));
        println!("adding {} -> {}", ring["name"], add);

        // Workshop: base + affixes with tiers, unique with sliders, pasted item
        let bases = st("craftBases", Value::Null);
        let types = bases["types"].as_array().unwrap();
        let rings = types.iter().find(|t| t["type"] == json!("Ring")).expect("rings");
        let base = rings["bases"][0]["name"].clone();
        let cs = st("craftNew", json!({ "base": base, "rarity": "RARE" }));
        assert_eq!(cs["prefixes"].as_array().unwrap().len(), 3);
        let opts = st("craftOptions", json!({ "kind": "prefix", "index": 1 }));
        let fams = opts.as_array().unwrap();
        println!("workshop: {} prefix families for {}", fams.len(), base);
        assert!(fams.len() > 3);
        let top = fams[0]["mods"].as_array().unwrap().last().unwrap()["id"].clone();
        let cs = st("craftSet", json!({ "affix": { "kind": "prefix", "index": 1, "modId": top, "range": 1.0 } }));
        assert_eq!(cs["prefixes"][0]["modId"], top);
        assert_eq!(cs["prefixes"][0]["tier"], json!(1));
        let opts2 = st("craftOptions", json!({ "kind": "suffix", "index": 1 }));
        let sid = opts2[0]["mods"][0]["id"].clone();
        let cs = st("craftSet", json!({ "affix": { "kind": "suffix", "index": 1, "modId": sid, "range": 0.3 } }));
        println!("item created: {}", cs["raw"].as_str().unwrap().replace('\n', " | "));
        assert!(st("craftCommit", json!({}))["id"].as_i64().is_some());
        let us = st("craftFrom", json!({ "kind": "unique", "key": ring["key"] }));
        let ranges = us["ranges"].as_array().unwrap();
        println!("unique {}: {} adjustable lines", ring["name"], ranges.len());
        if let Some(r) = ranges.first() {
            st("craftSet", json!({ "line": { "section": r["section"], "index": r["index"], "range": 1.0 } }));
        }
        let pasted = st("craftFrom", json!({ "kind": "raw", "raw": "Item Class: Rings
Rarity: Rare
Grim Turn
Iron Ring
--------
Item Level: 80
--------
+12 to maximum Life
+20% to Fire Resistance" }));
        assert!(pasted["lines"].as_array().unwrap().len() > 3);
        // A pasted rare is matched to PoB's affixes so its prefixes and suffixes can be edited, values unchanged
        println!("pasted rare: crafted={} locked={}", pasted["crafted"], pasted["affixesLocked"]);
        assert_eq!(pasted["crafted"], json!(true), "pasted rare should get editable affixes");
        assert!(pasted["prefixes"][0]["modId"].is_string() && pasted["suffixes"][0]["modId"].is_string());
        let raw = pasted["raw"].as_str().unwrap();
        assert!(raw.contains("+12 to maximum Life") && raw.contains("+20% to Fire Resistance"), "values kept: {raw}");
        let sk = st("skills", Value::Null);
        assert!(sk["groups"][0]["gems"][0]["icon"].is_object(), "main gem icon");

        // Item sets: creation, weapons II, back to set 1
        let before = st("items", Value::Null);
        let n = before["sets"].as_array().unwrap().len();
        st("setItemSet", json!({ "new": true }));
        let after = st("items", Value::Null);
        assert_eq!(after["sets"].as_array().unwrap().len(), n + 1);
        assert_ne!(after["activeSet"], before["activeSet"]);
        st("setItemSet", json!({ "secondWeapons": true }));
        assert_eq!(st("items", Value::Null)["secondWeapons"], json!(true));
        assert_eq!(st("items", Value::Null)["weaponSet"], json!(2));
        assert_eq!(st("overview", Value::Null)["weaponSet"], json!(2));
        // Weapon set numbers (PoB 1.0 has a third set): 1 brings weapons I back, 3 is capped without the mod
        st("setItemSet", json!({ "weaponSet": 1 }));
        assert_eq!(st("items", Value::Null)["secondWeapons"], json!(false));
        st("setItemSet", json!({ "weaponSet": 3 }));
        assert_eq!(st("items", Value::Null)["weaponSets"], json!(2));
        assert_eq!(st("items", Value::Null)["weaponSet"], json!(2));
        let pts = st("overview", Value::Null)["points"].clone();
        assert!(pts["ws3"].is_number() && pts["weaponSets"] == json!(2), "{pts}");
        st("setItemSet", json!({ "id": before["activeSet"], "secondWeapons": false }));
        assert_eq!(st("items", Value::Null)["activeSet"], before["activeSet"]);

        let art = &tree["sprites"];
        println!("sprites: {}, decor {}", art.as_object().unwrap().len(), tree["decor"].as_array().unwrap().len());
        assert!(nodes.iter().any(|n| n["art"]["icon"].is_string()));

        // Preview of a gem change (without modifying the build), then replacement
        let gems = st("gemList", Value::Null);
        let support = gems.as_array().unwrap().iter().find(|g| g["support"] == json!(true) && g["name"] == json!("Pierce I")).cloned();
        if let Some(sup) = support {
            let dps0 = st("summary", Value::Null)["out"]["MainDPS"].clone();
            let prev = st("gemPreview", json!({ "group": 1, "gemId": sup["id"] }));
            assert!(prev["dpsBefore"].is_number() && prev["dpsAfter"].is_number(), "preview has numbers");
            assert_eq!(st("summary", Value::Null)["out"]["MainDPS"], dps0, "the preview does not modify the build");
        }

        // Loadouts: the build's own, creating a copy, switching back
        let lo = st("loadouts", Value::Null);
        assert!(!lo["loadouts"].as_array().unwrap().is_empty(), "at least one loadout: {lo}");
        let first = lo["loadouts"][0].clone();
        st("setLoadout", json!({ "new": "Test loadout", "copy": true, "from": first }));
        let lo2 = st("loadouts", Value::Null);
        assert!(lo2["loadouts"].as_array().unwrap().iter().any(|l| l == "Test loadout"), "{lo2}");
        assert_eq!(lo2["active"], json!("Test loadout"));
        st("setLoadout", json!({ "name": first }));
        assert_eq!(st("loadouts", Value::Null)["active"], first);

        let code = engine.call(|lua| lua.load("return build:SaveDB('t')").eval::<String>()).unwrap();
        let encoded = encode_build_code(&code).unwrap();
        assert_eq!(decode_build_code(&encoded).unwrap(), code, "PoB code export then import");

        st("setLevel", json!({ "level": 80 }));
        assert_eq!(st("overview", Value::Null)["level"], json!(80));
    }
}

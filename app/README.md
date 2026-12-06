# app/: the desktop app

A [Tauri 2](https://tauri.app) app: a Rust core that runs the Path of Building engine, and a React + TypeScript
interface.

## Run it

Windows requirements: [Rust](https://rustup.rs) (`winget install Rustlang.Rustup`), Node.js LTS, and the Visual
Studio 2022 C++ build tools. The `engine/` submodule must be checked out (`git submodule update --init`).

```powershell
cd app
npm install
npm run tauri dev
```

Engine tests without a window (load PoB, calculate a Fireball build, round-trip a build code, call every page API on
the demo build):

```powershell
cd app\src-tauri
cargo test --lib -- --nocapture
```

Type check of the interface: `npx tsc --noEmit -p .`

## Layout

| Path | What it does |
| --- | --- |
| `src/` | Interface: `App.tsx` (window, tabs, split view), `pages/` (one file per tab), `components/`, `store.tsx` (open build, tabs, undo/redo), `api.ts` (every call to the Rust side) |
| `src/craft/` | Craft simulator and guide (Beta Features) |
| `src/overlay/` | In-game overlay window (price check, item analysis) |
| `src-tauri/src/engine.rs` | Runs PoB headless in its own thread |
| `src-tauri/src/lua/studio.lua` | The page API, in Lua, on top of PoB's own objects |
| `src-tauri/src/lua/variants.lua` | Gem and passive "what if" reports |
| `src-tauri/src/builds.rs` | PoB's builds folder and the app's: listing, watching, saving |
| `src-tauri/src/buildsite.rs` | Build links (pobb.in, poe.ninja, Maxroll, poe2db, Pastebin, Rentry) |
| `src-tauri/src/treeart.rs` | Passive tree images (PoB's DDS textures served as PNG) |
| `src-tauri/src/updater.rs` | Engine updates from PoB's GitHub, and the atlas tree data |
| `src-tauri/src/appupdate.rs` | App self-updates (signed installers) |
| `src-tauri/src/overlay.rs`, `trade.rs` | Overlay keys, clipboard, official trade site |
| `src-tauri/src/prices.rs` | Currency prices from poe.ninja for craft cost estimates |
| `src-tauri/src/applog.rs` | Error log (`%APPDATA%\fr.pobstudio.app\logs\app.log`): crashes and errors, never build contents |
| `scripts/` | Release, engine packing, icon rendering |

## How the engine is wired

- `engine.rs`: a dedicated thread owns the Lua state (mlua with the `luajit` feature), moves into `engine/src`, runs
  `HeadlessWrapper.lua`, then handles requests one at a time.
- **The app uses PoB's own LuaJIT** (`engine/runtime/lua51.dll`), not a bundled copy (`vendored`): `lua-utf8.dll`
  depends on `lua51.dll`, and two Lua runtimes in one process crash the engine.
  - `src-tauri/lib/lua51.lib` is the import library, made by `scripts/make-lua51-lib.ps1` (run it again if the
    submodule's LuaJIT version changes).
  - `src-tauri/.cargo/config.toml` tells mlua to link against it.
  - `lua51.dll` is delay-loaded (`/DELAYLOAD`, see `build.rs`): at start-up the app points Windows at
    `engine/runtime` (`SetDllDirectoryW`). Nothing has to be copied next to the exe.
- The engine folder is, in order: `POB_ENGINE_DIR`, the version downloaded from Settings, `engine/` next to the exe
  or in its parents, then the repository's.
- Headless PoB has no `arg` and no real `Inflate`/`Deflate`: `engine.rs` provides them (zlib in Rust) and stubs
  `io.read` so nothing ever blocks.
- PoB itself is never modified. Everything the pages need goes through `studio.lua`, which reads and changes PoB's
  objects the way PoB's own tabs do, then recalculates.

## Commands (Rust → interface)

- Builds: `list_builds`, `load_build_file`, `load_build_code`, `load_build_xml`, `save_build`, `save_build_as`,
  `create_build_folder`, `export_build_code`. Build files must be `.xml`; folder and file names are cleaned and `..`
  is refused.
- `studio(func, args)`: the page API. One Lua function per action: overview and stat breakdowns, tree, config,
  calcs, items and the item database, craft, skills and gems, loadouts, notes, undo/redo, the Dummy rotation, and the
  optimizer's measurements. The test `studio_api_round_trip` calls them on the demo build.
- Reports: `try_item` (equips an item, returns the stats before/after, then restores the build), `gem_report` and
  `passive_report` (every compatible support or reachable passive, measured by PoB's calculator,
  `GetMiscCalculator`, the same one PoB's gem menu and tree power report use).
- Engine: `engine_ready`, `engine_open`/`engine_close` (a second engine for the split view), `engine_info`,
  `engine_check`/`engine_install`/`engine_select`/`engine_remove` (PoB versions from Settings).
- App: `app_update_check`/`app_update_install`, `restart_app`, `log_error`/`log_report`/`log_folder`.
- Atlas tree: `atlas_data`, `atlas_check`, `atlas_update`, `atlas_updated`.
- Overlay and trade: `overlay_*`, `trade_leagues`, `trade_stats`, `trade_currencies`, `trade_search`,
  `restart_as_admin`. Craft prices: `craft_prices`, `craft_leagues`.

Event `builds-changed` (changed paths; empty list = refresh everything): sent when PoB saves a build. The interface
then reloads the open build.

## Passive tree images (`treeart.rs`)

PoB ships the tree images as zstd-compressed DDS textures (`engine/src/TreeData/<version>/*.dds.zst`, BC1/BC7, one
image per layer). The `treeart` protocol decodes them on demand and serves PNG files:
`http://treeart.localhost/<version>/<file>/atlas.png` (small layers packed in a 16-column grid) or
`/<version>/<file>/<layer>.png` (one large layer, scaled down past 2048 px). The PNG files are cached, so each image
is decoded once. Test: `cargo test --lib decode_tree_art`.

The same protocol serves `skills/…` (gem icons from `engine/src/Data/Skills`) and `assets/…` (PoB's slot
silhouettes).

## Item images

PoB has no item images. `src/data/item-art.json` maps unique and base names to images on poe2db's CDN
(`https://cdn.poe2db.tw/image/Art/2DItems/….webp`). After a game update, rebuild it with
`node scripts/fetch-item-art.mjs` (reads poe2db's pages, one request every 400 ms). Offline, the app shows the slot
silhouette instead.

## Builds folder

`builds.rs` uses the folder chosen in PoB's options (`buildPath` in `Settings.xml`, the only attribute read: that
file also holds PoB's sign-in tokens), otherwise `Documents\Path of Building (PoE2)\Builds`. The app's own builds go
to `Documents\PoE 2 Companion\Builds`.

To develop without touching your real builds:

```powershell
$env:POB_BUILDS_DIR = "C:\some\test\folder"
npm run tauri dev
```

`$env:POB_STUDIO_FIXTURE = "path.xml"` then `cargo test --lib gem_report` writes a small test build (Fireball with
two supports, level 60) there.

## Interface

- Embedded font (works offline): Inter, from `@fontsource-variable/inter`, Latin subsets only.
- Colours and the type scale are defined at the top of `src/styles.css`.
- Pages are boards of panels that can be moved and resized (`components/Board.tsx`); each page remembers its layout.
- `src/nav.ts`: `focusOn({ kind: "tree" | "skills" | "items", … })` switches tab and highlights the target (passive
  centred in the tree, gem group opened, slot selected). Used by the optimizer and the Dashboard.

## Icon and logo

- `LogoMark` (`src/components/icons.tsx`): the rune alone (`variant="rune"`, top bar) or the engraved tile
  (`variant="tile"`, start screen), the same drawing as `src-tauri/icons/logo.svg`.
- Windows icon: `logo.svg` for large sizes, simplified drawings for small ones (`logo-128.svg`, `logo-64.svg`,
  `logo-32.svg`, `logo-16.svg`).

After a change, with the dev app running (WebView2 started with `--remote-debugging-port=9333`):
`node scripts/render-icons.mjs src-tauri/icons` rebuilds the PNG files and `icon.ico` (one image per size, each from
its own drawing). For `icon.icns`: `npx tauri icon src-tauri/icons/app-icon.png -o <temp folder>`, then copy
`icon.icns`.

## Releasing

`node scripts/release.mjs …` builds, signs and publishes an installer (usage at the top of the script). It needs the
maintainer's signing key. A build made with `npm run tauri build` alone has no update channel.

<p align="center">
  <img src="app/src-tauri/icons/128x128@2x.png" width="96" alt="PoE 2 Companion logo">
</p>

<h1 align="center">PoE 2 Companion</h1>

<p align="center">
  A desktop build planner for Path of Exile 2, powered by the Path of Building calculation engine.
</p>

<p align="center">
  <a href="https://github.com/Daxtoupel85/PoE2-Companion/releases/latest/download/PoE2-Companion-setup.exe">
    <img src="https://img.shields.io/github/v/release/Daxtoupel85/PoE2-Companion?style=for-the-badge&label=Download%20for%20Windows&color=c8963e" alt="Download for Windows">
  </a>
</p>

---

PoE 2 Companion is a Windows app for planning and tuning Path of Exile 2 characters. It opens the builds you
already have in Path of Building, shows them in a fast, modern interface, and helps you find what to change next.

Every number in the app comes from the same Lua engine as
[Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2): the app runs
that engine unchanged, so damage, defences and stats match what PoB shows.

## Features

- **Your PoB builds, live.** Opens the `.xml` builds in your Path of Building folder and reloads them when PoB
  saves. Also imports build codes and links (pobb.in, poe.ninja, Maxroll, pastebin…).
- **Dashboard.** Full DPS split by skill, defences, effective hit pool, ascendancy and warnings at a glance.
- **Passive tree, skills, items, config and calcs.** The same options as PoB, with item tooltips, a gem picker that
  ranks supports by the DPS they actually add, and every stat broken down to its sources.
- **What to change next.** Tries gems, supports, passives and items on a copy of your build and ranks them by the
  gain the engine measures. Nothing is guessed.
- **Loadouts and notes.** Item sets, skill sets and tree specs, switched in one click.
- **Endgame.** Atlas tree planning.
- **Price check overlay.** Press a key over an item in game to see similar listings on the official trade site.
- **Beta features.** Craft simulator, training-dummy rotation DPS and drop optimizer. Still being finished: results
  may change.
- **Updates.** The app checks for new versions and installs them in one click. Each installer is signed and
  checked before it runs.

## Download

**[Download PoE2-Companion-setup.exe](https://github.com/Daxtoupel85/PoE2-Companion/releases/latest/download/PoE2-Companion-setup.exe)**
(latest version, Windows installer). All versions and their changes are on the [Releases](../../releases) page.

- Windows 10 or 11, 64-bit.
- Installs for the current user only (no administrator rights needed).
- Windows SmartScreen may warn about an unknown publisher the first time: choose **More info → Run anyway**.

Updates are offered inside the app (Settings → Updates). The game data used by the engine updates on its own when
Path of Building publishes a new version.

## Privacy

The app runs on your computer and has no account, no telemetry and no analytics. It only connects to the internet
to fetch game data and images, to check for updates, to open a build link you paste, and to search the official
trade site when you use the price check. Details in [PRIVACY.md](PRIVACY.md).

## Build from source

Requirements: Windows, [Rust](https://rustup.rs), [Node.js](https://nodejs.org) LTS and the Visual Studio 2022
C++ build tools.

```powershell
git clone --recurse-submodules https://github.com/Daxtoupel85/PoE2-Companion.git
cd poe2-companion\app
npm install
npm run tauri dev
```

- `engine/` is a git submodule of Path of Building Community (PoE2). It is used as is and never modified.
- The Rust core loads the engine with [mlua](https://github.com/mlua-rs/mlua) on PoB's own LuaJIT; the interface
  is React and TypeScript in a [Tauri 2](https://tauri.app) window. Developer notes: [app/README.md](app/README.md).
- A build from source has no update channel: it never checks for updates.

## Reporting a problem

Open an [issue](../../issues) with what you did, what you expected and what happened. A build code (Export → Copy
code) helps a lot when numbers look wrong. Security problems: see [SECURITY.md](SECURITY.md).

## Credits

- Calculations: [Path of Building Community](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2),
  MIT licence, © David Gowor and contributors. Its licence and third-party notices are kept in
  [engine/LICENSE.md](engine/LICENSE.md).
- Game data and images: Grinding Gear Games, through PoB, [RePoE](https://repoe-fork.github.io) and
  [poe2db](https://poe2db.tw).
- The full list of libraries and licences is in the app under **Credits and licences**.

## Licence

PoE 2 Companion's code is under the [MIT licence](LICENSE). The engine in `engine/` keeps its own licence
([engine/LICENSE.md](engine/LICENSE.md)).

## Disclaimer

This product isn't affiliated with or endorsed by Grinding Gear Games in any way. Path of Exile and Path of Exile 2
are trademarks of Grinding Gear Games.

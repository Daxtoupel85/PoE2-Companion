# Privacy

PoE 2 Companion runs on your computer. It has no account, no server of its own, no telemetry, no analytics and no
advertising. Nothing you do in the app is sent to its maintainers.

## What stays on your computer

- **Your builds.** The app reads the `.xml` builds in your Path of Building folder and saves its own builds in
  `Documents\PoE 2 Companion\Builds`.
- **Path of Building's settings.** To find your PoB builds folder, the app reads PoB's `Settings.xml` and uses only
  the builds folder path from it. It never reads, copies or sends anything else from that file.
- **App settings and caches** (window layout, overlay keys, game data, images) in `%APPDATA%\fr.pobstudio.app` and
  the app's local storage.

Uninstalling the app removes the program. Your builds stay where they are.

## When the app goes online

| What | Where | When |
| --- | --- | --- |
| App updates | GitHub (this repository's releases) | At start-up and when you click Check for updates |
| Calculation engine and game data updates | GitHub (Path of Building Community), RePoE | When a new version is published |
| Item, gem and passive images | poe2db, web.poecdn.com, pathofexile.com, poe.ninja | When an image is first shown |
| Currency prices for craft cost estimates | poe.ninja | When you open the craft tools (kept for an hour) |
| Build links you paste | The site of the link (pobb.in, poe.ninja, Maxroll, pastebin, rentry, poebuilds.cc) | Only when you import a link |
| Price check | The official trade site, pathofexile.com/trade2 | Only when you press the price check key over an item |

These requests carry only what they need (an item's stats for a price check, a link's address for an import) and
identify the app as `PoE2-Companion/<version>`. Each site has its own privacy policy.

## Path of Exile account (planned)

A future version may let you import your characters from your Path of Exile account through Grinding Gear Games'
official sign-in (OAuth). If it does:

- you sign in on pathofexile.com, in your browser, never in the app; the app never sees your password;
- the app asks only to read your profile name, leagues and characters;
- the access it receives is kept on your computer only, encrypted by Windows for your user account, and you can
  revoke it at any time from your account's settings on pathofexile.com.

## Questions

Open an issue on this repository.

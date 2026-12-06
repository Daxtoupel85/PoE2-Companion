# Path of Exile API access (OAuth): application file

Goal: let players import their own characters from their Path of Exile account, the way Path of Building does,
with **our own** registered client (never PoB's `pob` client).

Status: not requested yet. GGG's developer page currently says new applications are not being processed: check
<https://www.pathofexile.com/developer/docs> before sending, and send it as soon as applications reopen.

## What GGG asks for, and how the app meets it

| Requirement (GGG developer docs) | PoE 2 Companion |
| --- | --- |
| Desktop apps use a **public client**: Authorization Code with PKCE (S256), no client secret | Planned flow: PKCE S256, random `state`, no secret anywhere in the app |
| Redirect to a local address | `http://127.0.0.1:<random free port>/callback`, opened only for the sign-in, closed right after |
| Sign-in happens on pathofexile.com | The system browser opens the authorize page; the app never sees the password |
| Only the scopes needed | `account:profile`, `account:leagues`, `account:characters` (PoE 2 realm). No `service:*` scope |
| Tokens kept safely | Stored on the user's PC only, encrypted with Windows DPAPI; refresh token used before the 7-day expiry; "Sign out" deletes them |
| User-Agent names the app, its version and a contact | `OAuth <client_id>/<version> (contact: <project contact>)` on every API call |
| Respect rate limits | Reads `X-Rate-Limit-*` and `Retry-After`, waits instead of retrying; one request at a time; character data cached |
| Any 4xx counts against the client | Requests validated before sending; stop on 401/403 and ask to sign in again |
| One product per registered application | One client for this app only |
| No credentials embedded in binaries | Public client: nothing secret to embed |
| Notice on the product | "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." in the README and the app's Credits |
| Executable tools: one action per key press, no game-file or memory access | Price check: one key press sends one Ctrl+C and reads the clipboard once; no game files, no memory reading, no automation |

## Application text (send it to the address given on GGG's developer page)

Fill in the bracketed parts before sending. The contact address goes only in the e-mail, never in this repository.

> **Application name:** PoE 2 Companion
>
> **Client type:** Public (desktop application, Authorization Code with PKCE)
>
> **Description:** PoE 2 Companion is a free, open-source Windows build planner for Path of Exile 2, built on the
> Path of Building Community calculation engine. We would like players to be able to import their own characters
> (passive tree, equipment, skills) to see their real build's numbers and what to improve, the same way Path of
> Building imports them.
>
> **Scopes:** account:profile, account:leagues, account:characters (Path of Exile 2 realm).
>
> **Redirect URI:** http://127.0.0.1/callback (on a random free local port, as Path of Building does).
>
> **Source code:** https://github.com/Daxtoupel85/PoE2-Companion
>
> **Download:** https://github.com/Daxtoupel85/PoE2-Companion/releases
>
> **Privacy:** no account, no server, no telemetry. Tokens are stored only on the user's computer, encrypted for
> their Windows account, and can be revoked at any time. See PRIVACY.md in the repository.
>
> **Contact:** [maintainer name], [contact e-mail]

## Before sending

- Public repository online, with README, PRIVACY.md, SECURITY.md and at least one public release.
- The app's User-Agent already names it (`PoE2-Companion/<version> (+repository URL)`); switch to the `OAuth …`
  format once the client id is known.
- Decide the contact address for the User-Agent (a project address rather than a personal one).

## After approval: implementation plan

1. `src-tauri/src/poe_account.rs`: PKCE pair, local callback server (127.0.0.1, random port, single use, `state`
   check), code exchange, refresh, DPAPI storage.
2. Commands: `account_sign_in`, `account_sign_out`, `account_characters(league)`, `account_character(name)`.
3. Convert the character JSON with PoB's own importer (`ImportTab` code path) so the build matches what PoB would
   import, then open it like any other build.
4. UI: a "Path of Exile account" section in the import dialog: sign in, pick league and character, re-import.

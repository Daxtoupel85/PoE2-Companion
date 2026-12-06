# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) on this repository instead, with the steps to
reproduce it and the version of the app. You will get an answer within a week.

## How updates are protected

- Every installer is signed with the project's update key. The app checks the signature against the public key
  built into it, and refuses any file that does not match, even one served from the right address.
- Updates are downloaded over HTTPS only. The app's network client refuses plain HTTP and redirects to it.
- The signing key never leaves the maintainer's computer and is not stored in this repository.

## What the app may access

- It reads and writes `.xml` build files in your Path of Building folder and in `Documents\PoE 2 Companion`.
- The price check overlay reads the item you point at by sending Ctrl+C to the game when you press its key (one key
  press, one copy) and reads the clipboard once. It never changes the game's files or memory, and never automates
  anything in the game.

## Supported versions

Only the latest release gets fixes. The app offers each update itself.

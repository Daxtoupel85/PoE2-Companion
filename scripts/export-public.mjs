// Copies the committed source of this (private) repository into a clone of the public repository, without history
// and without the files that only make sense here. Nothing is pushed: review, commit and push from the public clone.
//
//   node scripts/export-public.mjs <path to the public clone> [--commit "Message"]
//
// What it does:
//   1. takes HEAD of this repository (uncommitted changes are never exported),
//   2. replaces every tracked file of the public clone with it, except the files listed in PRIVATE_ONLY,
//   3. points the public clone's engine submodule at the same PoB commit as here,
//   4. refuses to go on if a secret-looking string, or your git e-mail, appears in the exported files.
// See docs/releasing.md for the whole private → public workflow.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Files and folders kept in the private repository only.
const PRIVATE_ONLY = [
  "CLAUDE.md", // working notes for the assistant
  ".claude/", // assistant skills and settings
  "setup.ps1", // first-time setup of the private repository
  "docs/crafting-poe2.md", // research notes
  "docs/releasing.md", // maintainer's private → public workflow (names the private repositories)
];

// Strings that must never reach the public repository.
const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{30,}/, // GitHub tokens
  /github_pat_[A-Za-z0-9_]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /untrusted comment: (rsign|minisign) encrypted secret key/, // Tauri signing key
  /"(access|refresh)_token"\s*:\s*"[^"]{8,}"/,
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const commitAt = args.indexOf("--commit");
const message = commitAt >= 0 ? args[commitAt + 1] : null;
const destArg = args.find((a, i) => !a.startsWith("--") && (commitAt < 0 || i !== commitAt + 1));

const fail = (m) => {
  console.error(`\n${m}`);
  process.exit(1);
};
const git = (cwd, a, opts = {}) => String(execFileSync("git", a, { cwd, encoding: "utf8", maxBuffer: 1 << 28, ...opts }) ?? "").trim();

if (!destArg) fail("Usage: node scripts/export-public.mjs <path to the public clone> [--commit \"Message\"]");
const dest = path.resolve(destArg);
if (!fs.existsSync(path.join(dest, ".git"))) fail(`${dest} is not a git clone (clone the public repository first).`);
const rel = path.relative(root, dest);
if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) fail("The public clone must be outside this repository.");
const remoteOf = (cwd) => {
  try {
    return git(cwd, ["remote", "get-url", "origin"], { stdio: ["ignore", "pipe", "ignore"] }).replace(/\.git$/, "");
  } catch {
    return "";
  }
};
if (remoteOf(dest) && remoteOf(dest) === remoteOf(root)) fail("The destination's origin is this private repository.");
if (git(dest, ["status", "--porcelain"])) fail(`${dest} has uncommitted changes: commit or discard them first.`);
if (git(root, ["status", "--porcelain", "--untracked-files=no"])) console.warn("Note: uncommitted changes here are not exported (HEAD only).");

const isPrivate = (f) => PRIVATE_ONLY.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));

// 1. Files at HEAD (mode 160000 is the engine submodule, handled apart)
const entries = git(root, ["ls-tree", "-r", "-z", "HEAD"])
  .split("\0")
  .filter(Boolean)
  .map((l) => {
    const [meta, file] = l.split("\t");
    const [mode, , sha] = meta.split(" ");
    return { mode, sha, file };
  });
const files = entries.filter((e) => e.mode !== "160000" && !isPrivate(e.file));
const engine = entries.find((e) => e.mode === "160000" && e.file === "engine");
if (!engine) fail("No engine submodule at HEAD.");

// 2. Secret scan before anything is written
const email = (() => {
  try {
    return git(root, ["config", "user.email"]).toLowerCase();
  } catch {
    return "";
  }
})();
// Names of the private repositories: this one (its origin) and the private releases one (named outside git)
const privateNames = (() => {
  const names = [];
  const origin = remoteOf(root).match(/github\.com[/:]([^/]+\/[^/]+)$/);
  if (origin) names.push(origin[1].toLowerCase());
  const f = path.join(os.homedir(), ".poe2-companion", "private-repo.txt");
  if (fs.existsSync(f)) names.push(fs.readFileSync(f, "utf8").split(/\r?\n/)[0].trim().toLowerCase());
  return names.filter(Boolean);
})();
const found = [];
const contents = new Map();
for (const e of files) {
  const buf = execFileSync("git", ["cat-file", "blob", e.sha], { cwd: root, maxBuffer: 1 << 28 });
  contents.set(e.file, { buf, mode: e.mode });
  if (buf.includes(0)) continue; // binary
  const text = buf.toString("utf8");
  for (const re of SECRET_PATTERNS) if (re.test(text)) found.push(`${e.file}: matches ${re}`);
  if (email && text.toLowerCase().includes(email)) found.push(`${e.file}: contains your git e-mail`);
  for (const n of privateNames) if (text.toLowerCase().includes(n)) found.push(`${e.file}: names the private repository ${n}`);
}
if (found.length) fail(`Export stopped, check these files:\n  ${found.join("\n  ")}`);

// 3. Replace the public clone's files (its .git and engine submodule stay)
const before = git(dest, ["ls-files", "-z"]).split("\0").filter((f) => f && f !== "engine");
for (const f of before) if (!contents.has(f)) fs.rmSync(path.join(dest, f), { force: true });
for (const [f, { buf, mode }] of contents) {
  const p = path.join(dest, f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, buf);
  if (mode === "100755") fs.chmodSync(p, 0o755);
}

// 4. Engine submodule at the same PoB commit
const url = git(root, ["config", "-f", ".gitmodules", "submodule.engine.url"]);
if (!fs.existsSync(path.join(dest, "engine", ".git"))) {
  git(dest, ["submodule", "add", "-f", "-b", "dev", url, "engine"], { stdio: "inherit" });
}
git(path.join(dest, "engine"), ["fetch", "--quiet", "origin"]);
git(path.join(dest, "engine"), ["checkout", "--quiet", engine.sha]);

git(dest, ["add", "-A"]);
const changes = git(dest, ["status", "--short"]);
const head = git(root, ["rev-parse", "--short", "HEAD"]);
console.log(changes ? `\nChanges in ${dest}:\n${changes}` : `\nNothing changed in ${dest}.`);
console.log(`\nExported ${files.length} files from ${head}, engine at ${engine.sha.slice(0, 7)}.`);
if (!changes) process.exit(0);
if (message) {
  git(dest, ["commit", "--quiet", "-m", message]);
  console.log(`Committed in ${dest}. Review it, then push from there: git -C "${dest}" push`);
} else {
  console.log(`Staged in ${dest}. Review, then: git -C "${dest}" commit -m "…" && git -C "${dest}" push`);
}

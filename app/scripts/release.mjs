// Publishes a new version of the app; the app's update button picks it up. Two channels (see docs/releasing.md):
//
//   node scripts/release.mjs [patch|minor|major|x.y.z] --notes "What changed"     private test channel
//   node scripts/release.mjs x.y.z --public --notes "What changed"                public channel
//
// Private: installers go to the private releases repository, latest.json at the root of its main branch, and the
// app reads them with a read-only token built into the exe.
// Public: installers and latest.json go to the public repository's release (POE2C_PUBLIC_REPO, default below),
// no token is built in. Give the version already tested on the private channel: it is rebuilt for the public one.
//
// Needs, outside git:
//   - the signing key made by `tauri signer generate`: %USERPROFILE%\.tauri\poe2-companion.key
//   - private channel only: the read-only token the app uses to read updates,
//     %USERPROFILE%\.poe2-companion\update-token.txt (GitHub fine-grained token, only the releases repository,
//     Contents: read-only)
//   - gh logged in (`gh auth login`) with write access to the target repository
// Steps: set the version (tauri.conf.json, Cargo.toml, package.json), build and sign the installer, create the
// GitHub release with the installer, then publish latest.json.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC_REPO = process.env.POE2C_PUBLIC_REPO || "Daxtoupel85/PoE2-Companion";
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = os.homedir();
const keyFile = path.join(home, ".tauri", "poe2-companion.key");
const tokenFile = path.join(home, ".poe2-companion", "update-token.txt");
// The private releases repository ("owner/name") is named outside git: POE2C_PRIVATE_REPO, or the first line of
// %USERPROFILE%\.poe2-companion\private-repo.txt
const privateRepoFile = path.join(home, ".poe2-companion", "private-repo.txt");
const PRIVATE_REPO =
  process.env.POE2C_PRIVATE_REPO || (fs.existsSync(privateRepoFile) ? fs.readFileSync(privateRepoFile, "utf8").split(/\r?\n/)[0].trim() : "");

const args = process.argv.slice(2);
const notesAt = args.indexOf("--notes");
const notes = notesAt >= 0 ? args[notesAt + 1] ?? "" : "";
const bump = args.find((a, i) => !a.startsWith("--") && (notesAt < 0 || i !== notesAt + 1)) ?? "patch";
const isPublic = args.includes("--public");
const REPO = isPublic ? PUBLIC_REPO : PRIVATE_REPO;
if (!REPO) {
  console.error(`\nPrivate releases repository not set: put "owner/name" in ${privateRepoFile} (or POE2C_PRIVATE_REPO).`);
  process.exit(1);
}

const fail = (m) => {
  console.error(`\n${m}`);
  process.exit(1);
};
// gh is an .exe: no shell, so arguments with spaces (notes, paths) arrive whole. npx is a .cmd: it needs the shell
// on Windows, and gets no argument with spaces.
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { stdio: "inherit", cwd: app, shell: cmd === "npx" && process.platform === "win32", ...opts });
const out = (cmd, a, opts = {}) => execFileSync(cmd, a, { cwd: app, encoding: "utf8", ...opts }).trim();

if (!fs.existsSync(keyFile)) fail(`Signing key missing: ${keyFile} (npx tauri signer generate --ci -w "${keyFile}")`);
// The key's password (scripts/set-signing-password.ps1), kept encrypted for this Windows account (DPAPI). Never printed.
const passwordFile = path.join(home, ".poe2-companion", "signing-password.dpapi");
const signingPassword = fs.existsSync(passwordFile)
  ? execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", `$s = Get-Content -LiteralPath '${passwordFile.replace(/'/g, "''")}' | ConvertTo-SecureString; [Console]::Out.Write([Net.NetworkCredential]::new('', $s).Password)`],
      { encoding: "utf8" },
    )
  : "";
const signingEnv = { TAURI_SIGNING_PRIVATE_KEY: fs.readFileSync(keyFile, "utf8"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: signingPassword };
// Before a long build: the key opens with this password (signs a small test file)
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poe2c-sign-"));
  const probe = path.join(dir, "probe.txt");
  fs.writeFileSync(probe, "signing check");
  try {
    execFileSync("npx", ["tauri", "signer", "sign", probe], { cwd: app, shell: process.platform === "win32", stdio: "ignore", env: { ...process.env, ...signingEnv } });
    if (!fs.existsSync(`${probe}.sig`)) throw new Error("no signature");
  } catch {
    fail(`The signing key does not open${signingPassword ? " with the stored password" : " without a password"}: run scripts/set-signing-password.ps1 again, or check ${passwordFile}.`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Signing key OK (${signingPassword ? "password protected" : "no password"}).`);
  if (args.includes("--check-key")) process.exit(0);
}
if (isPublic && !/^\d+\.\d+\.\d+$/.test(bump)) fail("A public release takes the exact version tested on the private channel (x.y.z).");
// Public versions start at 0.2.0 (0.1.x were private test versions only)
if (isPublic) {
  const [maj, min] = bump.split(".").map(Number);
  if (maj === 0 && min < 2) fail("Public versions start at 0.2.0: publish 0.2.0 (or later) on the private channel first, then here.");
}
if (!isPublic && !fs.existsSync(tokenFile)) fail(`Update token missing: ${tokenFile}`);
const token = isPublic ? "" : fs.readFileSync(tokenFile, "utf8").trim();
try {
  out("gh", ["auth", "status"]);
} catch {
  fail("gh is not logged in: run gh auth login");
}
let visibility = "";
try {
  visibility = out("gh", ["repo", "view", REPO, "--json", "visibility", "--jq", ".visibility"]);
} catch {
  fail(`Repository ${REPO} not found (or no access).`);
}
if (isPublic && visibility !== "PUBLIC") fail(`${REPO} is not public: public builds read their updates without a token.`);
if (!isPublic && visibility === "PUBLIC") fail(`${REPO} is public: the private channel must stay private.`);
console.log(`Channel: ${isPublic ? "public" : "private"} (${REPO})`);

// 1. Version
const confPath = path.join(app, "src-tauri", "tauri.conf.json");
const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
const [ma, mi, pa] = conf.version.split(".").map(Number);
const version = /^\d+\.\d+\.\d+$/.test(bump)
  ? bump
  : bump === "major"
    ? `${ma + 1}.0.0`
    : bump === "minor"
      ? `${ma}.${mi + 1}.0`
      : `${ma}.${mi}.${pa + 1}`;
const setVersion = (file, re, repl) => {
  const p = path.join(app, file);
  const s = fs.readFileSync(p, "utf8");
  if (!re.test(s)) fail(`No version found in ${file}`);
  fs.writeFileSync(p, s.replace(re, repl));
};
setVersion("src-tauri/tauri.conf.json", /"version": "[^"]+"/, `"version": "${version}"`);
setVersion("src-tauri/Cargo.toml", /^version = "[^"]+"/m, `version = "${version}"`);
setVersion("package.json", /"version": "[^"]+"/, `"version": "${version}"`);
console.log(`Version ${conf.version} -> ${version}`);

// 2. Build and sign (the private token is built into the exe, never written in the project)
// Test builds (private channel) are a separate app: own name, identifier (install folder, settings, WebView data)
// and a "Test" badge, so they install next to the public app. Builds folders stay shared.
const TEST_ID = `${conf.identifier}.test`;
const productName = isPublic ? conf.productName : `${conf.productName} Test`;
const channelEnv = isPublic
  ? { POE2C_UPDATE_TOKEN: "", POE2C_UPDATE_PUBLIC: "1", POE2C_UPDATE_REPO: REPO, POE2C_APP_ID: "", VITE_POE2C_TEST: "" }
  : { POE2C_UPDATE_TOKEN: token, POE2C_UPDATE_PUBLIC: "", POE2C_UPDATE_REPO: REPO, POE2C_APP_ID: TEST_ID, VITE_POE2C_TEST: "1" };
const buildArgs = ["tauri", "build"];
let overrideDir = null;
if (!isPublic) {
  overrideDir = fs.mkdtempSync(path.join(os.tmpdir(), "poe2c-conf-"));
  const override = path.join(overrideDir, "test.json");
  const windows = conf.app.windows.map((w, i) => (i === 0 ? { ...w, title: productName } : w));
  fs.writeFileSync(override, JSON.stringify({ productName, mainBinaryName: productName, identifier: TEST_ID, app: { windows } }));
  buildArgs.push("--config", override);
}
// option_env! needs the variable unset (not empty) for the public build
const env = { ...process.env, ...channelEnv, ...signingEnv };
for (const k of ["POE2C_APP_ID", "VITE_POE2C_TEST"]) if (!env[k]) delete env[k];
try {
  run("npx", buildArgs, { env });
} finally {
  if (overrideDir) fs.rmSync(overrideDir, { recursive: true, force: true });
}
const nsis = path.join(app, "src-tauri", "target", "release", "bundle", "nsis");
const installer = fs.readdirSync(nsis).find((f) => f.startsWith(`${productName}_${version}_`) && f.endsWith("-setup.exe"));
if (!installer) fail(`Installer for ${version} not found in ${nsis}`);
const sigFile = path.join(nsis, `${installer}.sig`);
if (!fs.existsSync(sigFile)) fail(`Signature missing: ${sigFile}`);
const signature = fs.readFileSync(sigFile, "utf8").trim();
// Same name for every version: https://github.com/<repo>/releases/latest/download/PoE2-Companion-setup.exe always
// gives the newest installer
const assetName = isPublic ? "PoE2-Companion-setup.exe" : "PoE2-Companion-Test-setup.exe";
const asset = path.join(nsis, assetName);
fs.copyFileSync(path.join(nsis, installer), asset);

// 3. GitHub release with the installer
const tag = `v${version}`;
run("gh", ["release", "create", tag, asset, "--repo", REPO, "--title", `PoE 2 Companion ${version}`, "--notes", notes || `Version ${version}`]);
const assets = JSON.parse(out("gh", ["api", `repos/${REPO}/releases/tags/${tag}`, "--jq", ".assets"]));
const found = assets.find((a) => a.name === assetName);
if (!found) fail("Uploaded installer not found in the release");

// 4. latest.json, the app's update file
const latest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      // Public: plain download link. Private: API link, read with the token.
      url: isPublic ? found.browser_download_url : `https://api.github.com/repos/${REPO}/releases/assets/${found.id}`,
    },
  },
};
if (isPublic) {
  // Attached to the release: https://github.com/<repo>/releases/latest/download/latest.json
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "poe2c-"));
  const file = path.join(dir, "latest.json");
  fs.writeFileSync(file, JSON.stringify(latest, null, 2));
  run("gh", ["release", "upload", tag, file, "--repo", REPO, "--clobber"]);
  fs.rmSync(dir, { recursive: true });
  console.log(`\nPublished ${version} on the public channel: https://github.com/${REPO}/releases/tag/${tag}`);
  process.exit(0);
}
// Private: at the root of the repository's main branch
let sha = "";
try {
  sha = out("gh", ["api", `repos/${REPO}/contents/latest.json`, "--jq", ".sha"]);
} catch {
  // first release: the file does not exist yet
}
const body = path.join(os.tmpdir(), `poe2c-latest-${version}.json`);
fs.writeFileSync(
  body,
  JSON.stringify({
    message: `Version ${version}`,
    content: Buffer.from(JSON.stringify(latest, null, 2)).toString("base64"),
    ...(sha ? { sha } : {}),
  }),
);
run("gh", ["api", "-X", "PUT", `repos/${REPO}/contents/latest.json`, "--input", body, "--silent"]);
fs.rmSync(body);
console.log(`\nPublished ${version}: ${asset}\nCommit the version bump: git commit -am "Version ${version}"`);

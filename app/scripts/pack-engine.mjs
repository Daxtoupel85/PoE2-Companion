// Copies the PoB engine (../engine) into src-tauri/engine-pack, keeping only what the app uses, so the
// installer stays small. Same rules as `keep_engine_file` in src-tauri/src/updater.rs (engines downloaded later).
//   - Tree versions: every version keeps its data (old builds still compute), but only the newest keeps its
//     textures (older builds borrow them, see treeart.rs). PoB's PNG/JPG orbits and "disabled" icons are never
//     drawn by the app: left out.
//   - Left out: PoB's own window and graphics libraries, its updater, its export tools.
// Usage: node scripts/pack-engine.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const from = path.resolve(app, "..", "engine");
const to = path.join(app, "src-tauri", "engine-pack");

const RUNTIME_LEFT_OUT = new Set(
  [
    "Path of Building-PoE2.exe",
    "Path{space}of{space}Building-PoE2.exe",
    "Update.exe",
    "SimpleGraphic.dll",
    "glfw3.dll",
    "libEGL.dll",
    "libGLESv2.dll",
    "d3dcompiler_47.dll",
    "libwebpdecoder.dll",
    "fmt.dll",
    "re2.dll",
    "abseil_dll.dll",
    "socket.dll",
  ].map((s) => s.toLowerCase()),
);

const versions = fs
  .readdirSync(path.join(from, "src", "TreeData"))
  .filter((d) => /^\d+_\d+$/.test(d))
  .sort((a, b) => {
    const [a1, a2] = a.split("_").map(Number);
    const [b1, b2] = b.split("_").map(Number);
    return a1 - b1 || a2 - b2;
  });
// The newest tree version that has .dds.zst textures (1.0 ships .webp sheets, kept anyway): older trees borrow them
const newest =
  [...versions].reverse().find((v) => fs.readdirSync(path.join(from, "src", "TreeData", v)).some((f) => /\.zst$/i.test(f))) ??
  versions[versions.length - 1];

/** `rel` uses forward slashes, from the engine root. */
function keep(rel) {
  const p = rel.split("/");
  if (p.length === 1) return rel === "LICENSE.md" || rel === "manifest.xml";
  if (p[0] === "runtime") return !(p[1] === "SimpleGraphic" || (p.length === 2 && RUNTIME_LEFT_OUT.has(p[1].toLowerCase())));
  if (p[0] !== "src") return false;
  if (p[1] === "Export") return false;
  if (p[1] === "TreeData" && p.length === 4 && /^\d+_\d+$/.test(p[2])) {
    if (/\.(png|jpg)$/i.test(p[3]) || /^skills-disabled/i.test(p[3])) return false;
    return p[2] === newest || !/\.zst$/i.test(p[3]);
  }
  return true;
}

fs.rmSync(to, { recursive: true, force: true });
let files = 0,
  bytes = 0,
  skipped = 0;
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name === ".git" || e.name === "spec") continue;
    if (e.isDirectory()) {
      if (r === "runtime/SimpleGraphic" || r === "src/Export" || (rel === "" && !["src", "runtime"].includes(e.name))) continue;
      walk(r);
    } else if (keep(r)) {
      const dest = path.join(to, r);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(from, r), dest);
      files++;
      bytes += fs.statSync(dest).size;
    } else skipped += fs.statSync(path.join(from, r)).size;
  }
})("");
console.log(`engine packed: ${files} files, ${(bytes / 1048576).toFixed(0)} MB (left out ${(skipped / 1048576).toFixed(0)} MB), newest tree ${newest}`);

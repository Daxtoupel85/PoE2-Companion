// Options of the atlas "choice" nodes (Swamp Mastery, Expanding Territory…): the RePoE export only has their
// placeholder text ("Select a bonus within Swamp Areas"), so the options are read once from poe2db.tw (game data,
// CC BY-NC-SA, credited in the app) and shipped as src/data/atlas-choices.json.
// Usage: node scripts/atlas-choices.mjs   (after a new atlas tree, then check the diff)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const atlas = JSON.parse(fs.readFileSync(path.join(app, "src-tauri", "data", "Atlas.json"), "utf8"));
const out = path.join(app, "src", "data", "atlas-choices.json");

// Raw stat names poe2db shows when the game has no text for them
const RAW = { "map item drop rarity +%": (v) => `${v}% increased Rarity of Items found in your Maps` };
const decode = (s) => {
  const hasText = s.replace(/<span class="secondary">[\s\S]*?<\/span>/g, "").replace(/<[^>]+>/g, "").trim();
  if (hasText) s = s.replace(/<span class="secondary">[\s\S]*?<\/span>/g, "");
  const text = s
    .replace(/<br\s*\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    // A line starting in lower case continues the sentence; otherwise it is a second effect of the option
    .reduce((acc, l) => (acc && /^[a-z]/.test(l) ? acc + " " + l : acc ? acc + " / " + l : l), "");
  const raw = text.match(/^(.*?) \[(-?\d+)\]$/);
  return raw && RAW[raw[1]] ? RAW[raw[1]](raw[2]) : text;
};

const choiceNodes = Object.values(atlas.passives).filter((p) => Object.keys(p.stats ?? {}).some((s) => /^dummy_.*(selector|choice|adjust)/.test(String(s))));
const result = {};
for (const p of choiceNodes) {
  const url = `https://poe2db.tw/us/${encodeURIComponent(p.name.replace(/ /g, "_"))}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; atlas-data-script)" } });
  const html = res.ok ? await res.text() : "";
  // The node's tooltip: the placeholder line, then <ul><li>option</li>…</ul>
  const box = html.slice(html.indexOf('class="implicitMod"'));
  const ul = box.match(/<ul>([\s\S]*?)<\/ul>/);
  const options = ul ? [...ul[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => decode(m[1])).filter(Boolean) : [];
  console.log(`${p.name}: ${options.length ? options.join(" | ") : `NOTHING (${res.status})`}`);
  if (options.length) result[p.id] = { name: p.name, options };
  await new Promise((r) => setTimeout(r, 400));
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
console.log(`${Object.keys(result).length} of ${choiceNodes.length} choice nodes written to ${path.relative(app, out)}`);

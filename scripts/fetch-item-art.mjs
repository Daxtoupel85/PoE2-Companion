// Construit app/src/data/item-art.json : nom d'objet (unique ou base) -> chemin de l'image du jeu,
// d'après les pages de catégories de poe2db.tw (les images sont servies par cdn.poe2db.tw).
// À relancer après une nouvelle ligue :  node scripts/fetch-item-art.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PAGES = [
  "Unique_item",
  "Claws", "Daggers", "Wands", "One_Hand_Swords", "One_Hand_Axes", "One_Hand_Maces", "Sceptres", "Spears", "Flails",
  "Bows", "Staves", "Two_Hand_Swords", "Two_Hand_Axes", "Two_Hand_Maces", "Quarterstaves", "Crossbows", "Traps", "Talismans",
  "Quivers", "Shields", "Bucklers", "Foci", "Gloves", "Boots", "Body_Armours", "Helmets",
  "Amulets", "Rings", "Belts", "Life_Flasks", "Mana_Flasks", "Charms", "Jewels", "Augment",
];
const UA = "PoE2-Companion-tools (+https://github.com/Daxtoupel85/PoE2-Companion)";
// <img src="…/Art/2DItems/….webp" …/></a></div><div class="flex-grow-1 ms-2">[<div>]<a …>[<span class="uniqueName">]Nom<
const RE = /src="https:\/\/cdn\.poe2db\.tw\/image\/(Art\/2DItems\/[^"]+)"[^>]*\/><\/a><\/div><div class="flex-grow-1 ms-2">(?:<div>)?<a [^>]*>(?:<span class="uniqueName">)?([^<]+)</g;

const decode = (s) => s.replace(/&#0*39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim();

const art = {};
for (const page of PAGES) {
  const res = await fetch(`https://poe2db.tw/us/${page}`, { headers: { "User-Agent": UA } });
  if (!res.ok) {
    console.warn(`${page} : HTTP ${res.status}`);
    continue;
  }
  const html = await res.text();
  let n = 0;
  for (const m of html.matchAll(RE)) {
    const name = decode(m[2]);
    if (!art[name]) {
      art[name] = m[1];
      n++;
    }
  }
  console.log(`${page} : ${n}`);
  await new Promise((r) => setTimeout(r, 400)); // pas de rafale sur leur serveur
}

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "app", "src", "data", "item-art.json");
mkdirSync(dirname(out), { recursive: true });
const sorted = Object.fromEntries(Object.entries(art).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(out, JSON.stringify(sorted, null, 0) + "\n");
console.log(`${Object.keys(sorted).length} images -> ${out}`);

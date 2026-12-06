// Reads an item as the game copies it: blocks separated by "--------". The price check asks for the advanced copy
// (Ctrl+Alt+C), where each affix comes under a "{ Prefix Modifier "Name" (Tier: 3) — Life }" line and each value
// carries its roll range ("+68(60-69) to maximum Life"); the plain copy (Ctrl+C) has neither and is read too.
export interface ModLine {
  /** Line as the plain copy shows it (ranges removed) */
  text: string;
  /** Affix tier (1 is the best), from the advanced copy */
  tier?: number;
  /** Prefix, Suffix, Implicit, Unique… from the advanced copy */
  slot?: string;
  /** Roll range of each value of the line, from the advanced copy */
  ranges: [number, number][];
}

export interface CopiedItem {
  itemClass: string;
  rarity: string;
  name: string;
  base: string;
  /** Item level, if shown */
  ilvl?: number;
  /** Skill gems: gem level and quality, if shown */
  gemLevel?: number;
  quality?: number;
  /** Modifier lines (implicit, explicit, rune…), without the help text in brackets */
  mods: string[];
  /** Same lines with tier and roll ranges when the copy was the advanced one */
  details: ModLine[];
  corrupted: boolean;
}

// "+68(60-69)", "24(20-30)%", "-5(-10--5)": the value, then its range in brackets
const RANGE = /(-?\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
const HEADER = /^\{\s*(.*?)\s*\}$/;

function readHeader(l: string): { tier?: number; slot?: string } {
  const h = l.match(HEADER)![1];
  const tier = h.match(/\((?:Tier|Rank):\s*(\d+)\)/)?.[1];
  const slot = h.match(/^(?:Master Crafted |Desecrated |Fractured )?(\w+) Modifier/)?.[1];
  return { tier: tier ? Number(tier) : undefined, slot };
}

export function parseCopiedItem(text: string): CopiedItem | null {
  const blocks = text
    .replace(/\r/g, "")
    .split(/\n-{4,}\n/)
    .map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean));
  const head = blocks[0] ?? [];
  const itemClass = head.find((l) => l.startsWith("Item Class:"))?.slice(11).trim() ?? "";
  const rarity = head.find((l) => l.startsWith("Rarity:"))?.slice(7).trim() ?? "";
  if (!itemClass && !rarity) return null;
  const names = head.filter((l) => !l.startsWith("Item Class:") && !l.startsWith("Rarity:"));
  const name = names[0] ?? "";
  const base = names[1] ?? names[0] ?? "";
  const ilvlLine = blocks.flat().find((l) => /^Item Level: \d+/.test(l));
  const isGem = /Gem/i.test(itemClass) || rarity === "Gem";
  const gemLevelLine = isGem ? blocks.flat().find((l) => /^Level: \d+/.test(l)) : undefined;
  const qualityLine = blocks.flat().find((l) => /^Quality: \+?\d+%/.test(l));
  const isMod = (l: string) =>
    HEADER.test(l) ||
    /\((implicit|enchant|rune|crafted|fractured|desecrated)\)$/.test(l) ||
    (/[+\-]?\d|increased|reduced|more|less|Adds|Gain|to /.test(l) && !/:\s/.test(l));
  const details: ModLine[] = [];
  for (const b of blocks.slice(1)) {
    if (!b.some(isMod) || b.some((l) => /^(Requires|Item Level|Sockets|Quality|Stack Size|Level):?/.test(l))) continue;
    let header: { tier?: number; slot?: string } = {};
    for (const l of b) {
      if (HEADER.test(l)) {
        header = readHeader(l);
        continue;
      }
      if (/^\(.*\)$/.test(l) || l === "Corrupted") continue;
      const ranges: [number, number][] = [];
      const plain = l.replace(RANGE, (_m, v: string, a: string, z: string) => {
        ranges.push([Number(a), Number(z)]);
        return v;
      });
      details.push({ text: plain, tier: header.tier, slot: header.slot, ranges });
    }
  }
  return {
    itemClass,
    rarity,
    name,
    base,
    ilvl: ilvlLine ? Number(ilvlLine.match(/\d+/)![0]) : undefined,
    gemLevel: gemLevelLine ? Number(gemLevelLine.match(/\d+/)![0]) : undefined,
    quality: qualityLine ? Number(qualityLine.match(/\d+/)![0]) : undefined,
    mods: details.map((d) => d.text),
    details,
    corrupted: blocks.flat().includes("Corrupted"),
  };
}

export const SAMPLE_ITEM = `Item Class: Rings
Rarity: Rare
Storm Loop
Sapphire Ring
--------
Requires: Level 52
--------
Item Level: 79
--------
{ Implicit Modifier — Elemental, Cold, Resistance }
+24(20-30)% to Cold Resistance (implicit)
--------
{ Prefix Modifier "Virile" (Tier: 4) — Life }
+68(60-69) to maximum Life
{ Prefix Modifier "Crackling" (Tier: 6) — Damage, Elemental, Lightning, Attack }
Adds 3(1-4) to 49(40-58) Lightning damage to Attacks
{ Suffix Modifier "of the Thunderhead" (Tier: 2) — Elemental, Lightning, Resistance }
+38(36-40)% to Lightning Resistance
{ Suffix Modifier "of the Ice" (Tier: 4) — Elemental, Cold, Resistance }
+31(26-32)% to Cold Resistance
{ Suffix Modifier "of Order" (Tier: 3) — Chaos, Resistance }
+19(17-20)% to Chaos Resistance`;

/** The plain copy (Ctrl+C) of an advanced one: Path of Building reads only that form. */
export const toPlainCopy = (text: string) =>
  text
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => !HEADER.test(l.trim()))
    .map((l) => l.replace(RANGE, "$1"))
    .join("\n");

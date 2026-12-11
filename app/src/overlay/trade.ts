// Price check: turns the copied item's lines into trade site filters (each one can be ticked and its minimum
// changed in the overlay), then builds the search the official trade site takes.
import type { TradeStatEntry } from "../api";
import type { CopiedItem } from "./item";

export interface StatFilter {
  /** Line as copied */
  line: string;
  /** Trade site stat id, or undefined when no stat matches the line */
  id?: string;
  /** Section shown next to the line (implicit, rune, desecrated…) */
  kind: string;
  /** Value read on the item (average for "Adds # to #") */
  value?: number;
  min?: number;
  on: boolean;
  /** Affix tier and roll range (advanced copy) */
  tier?: number;
  slot?: string;
  /** Lowest roll of the line's tier (average for "Adds # to #") */
  tierMin?: number;
  tierMax?: number;
}

/** "(implicit)" etc. at the end of a copied line -> trade site category */
const KIND: Record<string, string> = { implicit: "implicit", rune: "rune", enchant: "enchant", fractured: "fractured", desecrated: "desecrated", crafted: "crafted" };

const shape = (s: string) =>
  s
    .replace(/\s*\((implicit|rune|enchant|fractured|desecrated|crafted|augment)\)$/, "")
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#")
    .replace(/^\+#/, "#")
    .replace(/\+#/g, "#")
    .trim()
    // The site changes capitals between patches ("Reload Speed" -> "Reload speed"): compare without them
    .toLowerCase();

let index: Map<string, TradeStatEntry[]> | null = null;
export function indexStats(groups: { id: string; entries: TradeStatEntry[] }[]) {
  index = new Map();
  for (const g of groups)
    for (const e of g.entries) {
      const k = `${g.id}|${shape(e.text)}`;
      if (!index.has(k)) index.set(k, []);
      index.get(k)!.push(e);
    }
}

// Local stats ("(Local)" on the trade site) are the ones on weapons and armour pieces themselves
const LOCAL_CLASSES = /Bows|Crossbows|Claws|Daggers|Wands|Sceptres|Staves|Quarterstaves|Maces|Swords|Axes|Spears|Flails|Talismans|Body Armours|Helmets|Gloves|Boots|Shields|Bucklers|Foci/;

function find(kind: string, line: string, local: boolean): TradeStatEntry | undefined {
  if (!index) return undefined;
  const s = shape(line);
  const tries = [s, s.replace(/ reduced /, " increased ").replace(/ less /, " more ")];
  for (const t of tries) {
    const list = [...(index.get(`${kind}|${t}`) ?? []), ...(index.get(`${kind}|${t} (local)`) ?? [])];
    if (!list.length) continue;
    const pick = list.find((e) => /\(Local\)$/i.test(e.text) === local) ?? list[0];
    return pick;
  }
  return undefined;
}

export function filtersFor(item: CopiedItem): StatFilter[] {
  const local = LOCAL_CLASSES.test(item.itemClass);
  const unique = item.rarity === "Unique";
  return item.details.map(({ text: line, tier, slot, ranges }) => {
    const tag = line.match(/\((implicit|rune|enchant|fractured|desecrated|crafted)\)$/)?.[1];
    const kind = tag ? KIND[tag] : "explicit";
    const e = find(kind, line, local) ?? (kind === "explicit" ? undefined : find("explicit", line, local));
    const nums = (line.replace(/\(.*?\)$/, "").match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    let value = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : undefined;
    // "reduced" matched an "increased" stat: the trade site counts it negative
    if (value !== undefined && e && / reduced | less /.test(line) && !/ reduced | less /.test(e.text)) value = -value;
    // Minimum a bit under the item's value, so close rolls are found too
    const min = value === undefined ? undefined : value > 0 ? Math.floor(value * 0.9) : value;
    const avg = (k: 0 | 1) => (ranges.length ? ranges.reduce((a, r) => a + r[k], 0) / ranges.length : undefined);
    let tierMin = avg(0);
    let tierMax = avg(1);
    if (tierMin !== undefined && value !== undefined && value < 0 && tierMin > 0) [tierMin, tierMax] = [-tierMax!, -tierMin];
    // The base decides the implicit and runes are added later: only the item's own affixes are ticked at first.
    // A unique is searched by name: its lines are there to narrow down to good rolls.
    const on = !!e && !unique && kind !== "rune" && kind !== "implicit";
    return { line, id: e?.id, kind, value, min, on, tier, slot, tierMin, tierMax };
  });
}

export interface SearchOptions {
  baseType: boolean;
  ilvl: boolean;
  corrupted: boolean;
  status: "online" | "any";
}

/** Query of the trade site. Uniques: by name; others: by base type (if asked) and the ticked lines. */
export function buildQuery(item: CopiedItem, filters: StatFilter[], o: SearchOptions) {
  const unique = item.rarity === "Unique";
  const query: Record<string, unknown> = { status: { option: o.status === "online" ? "online" : "any" } };
  if (unique) {
    query.name = item.name;
    query.type = item.base;
  } else if (item.rarity !== "Magic" && (o.baseType || !filters.some((f) => f.on && f.id) || /Currency|Gem/.test(item.rarity))) {
    // A magic item's name holds its affixes: its base cannot be read reliably, so it is not filtered on
    query.type = item.base;
  }
  const stats = filters
    .filter((f) => f.on && f.id)
    .map((f) => ({ id: f.id, ...(f.min !== undefined ? { value: { min: f.min } } : {}), disabled: false }));
  query.stats = [{ type: "and", filters: stats }];
  const misc: Record<string, unknown> = {};
  // Filter groups as the trade site defines them (api/trade2/data/filters): item level and quality are type
  // filters, gem level and corruption misc filters
  const type: Record<string, unknown> = {};
  if (o.ilvl && item.ilvl) type.ilvl = { min: item.ilvl };
  if (item.gemLevel) misc.gem_level = { min: item.gemLevel };
  if (item.gemLevel && item.quality) type.quality = { min: item.quality };
  if (!o.corrupted) misc.corrupted = { option: "false" };
  const groups: Record<string, unknown> = {};
  if (Object.keys(type).length) groups.type_filters = { filters: type };
  if (Object.keys(misc).length) groups.misc_filters = { filters: misc };
  if (Object.keys(groups).length) query.filters = groups;
  return { query, sort: { price: "asc" } };
}

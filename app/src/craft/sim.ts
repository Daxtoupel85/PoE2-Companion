// Craft simulator rules: what each currency and omen does to an item, with random picks weighted by the affix
// weights the engine gives (estimated, see S.craftPool). Everything runs here: one click does not wait on the engine.
import type { CraftPool, PoolMod } from "../api";

export type Rarity = "NORMAL" | "MAGIC" | "RARE";
export interface SimMod {
  id: string;
  /** Position of the value inside its range, 0..1 */
  roll: number;
  fractured?: boolean;
  /** Added by an essence: an item holds one such crafted affix (patch 0.5) */
  crafted?: boolean;
  /** Added by a bone (Abyss): one desecrated affix per item */
  desecrated?: boolean;
}
export interface SimItem {
  rarity: Rarity;
  mods: SimMod[];
  corrupted?: boolean;
  /** Unrevealed desecrated affix: what the bone and its omens set for the Well of Souls */
  reveal?: { lord?: string; minLevel: number };
  /** The 3 affixes offered at the Well of Souls, waiting for a choice */
  choices?: string[];
  /** Omen of Abyssal Echoes was used: the choices can be rerolled once */
  echo?: boolean;
}

/** Unrevealed desecrated affixes, one per side (ids of the pseudo affixes added to the pool's index) */
export const HIDDEN = { Prefix: "@hidden:Prefix", Suffix: "@hidden:Suffix" } as const;
const hiddenMod = (type: "Prefix" | "Suffix"): PoolMod => ({
  id: HIDDEN[type], fam: "@hidden", label: `Unrevealed desecrated ${type.toLowerCase()}`, type, group: "@hidden", level: 0,
  lines: [`Unrevealed desecrated ${type.toLowerCase()} (reveal it at the Well of Souls)`], tags: [], tier: 1, tiers: 1, weight: 0,
});
export const isHidden = (id: string) => id.startsWith("@hidden:");

/** Bone for the item class (Abyss): Jawbone weapons and quivers, Rib armour, Collarbone jewellery, Cranium jewels. */
export function boneKind(itemType: string): string | null {
  if (/^(Ring|Amulet|Belt)$/.test(itemType)) return "Collarbone";
  if (/Jewel/.test(itemType)) return "Cranium";
  if (/^(Flask|Charm|Life Flask|Mana Flask)/.test(itemType)) return null;
  if (/^(Body Armour|Helmet|Gloves|Boots|Shield|Buckler|Focus)$/.test(itemType)) return "Rib";
  return "Jawbone";
}
export type BoneTier = "Gnawed" | "Preserved" | "Ancient";
export const BONE_TIERS: { tier: BoneTier; does: string }[] = [
  { tier: "Gnawed", does: "items of level 64 or less" },
  { tier: "Preserved", does: "any item" },
  { tier: "Ancient", does: "the revealed affix is of level 40 or more" },
];
// Estimated weight of a lord's affix among the Well of Souls options (not published)
const LORD_WEIGHT = 500;

/** Orb tiers: greater and perfect orbs only roll affixes of at least this level. */
export type OrbTier = "normal" | "greater" | "perfect";

export type CurrencyId =
  | "transmute"
  | "augment"
  | "regal"
  | "alchemy"
  | "exalt"
  | "chaos"
  | "annul"
  | "divine"
  | "fracture"
  | "vaal"
  | "essence"
  | "bone"
  | "reveal"
  | "choose"
  | "reroll";
export type OmenId =
  | "sinistralExalt"
  | "dextralExalt"
  | "greaterExalt"
  | "sinistralAnnul"
  | "dextralAnnul"
  | "whittling"
  | "sinistralErasure"
  | "dextralErasure"
  | "sinistralCoronation"
  | "dextralCoronation"
  | "homogenising"
  | "sinistralCrystallisation"
  | "dextralCrystallisation"
  | "greaterAnnul"
  | "sinistralNecromancy"
  | "dextralNecromancy"
  | "sovereign"
  | "liege"
  | "blackblooded"
  | "abyssalEchoes"
  | "light";

export interface Currency {
  id: CurrencyId;
  name: string;
  art: string;
  /** What it does, in one line */
  does: string;
  /** Has greater / perfect versions, and their minimum affix level */
  tiers?: { greater: number; perfect: number };
}

const ART = "Art/2DItems/Currency/";
export const CURRENCIES: Currency[] = [
  { id: "transmute", name: "Orb of Transmutation", art: ART + "CurrencyUpgradeToMagic.webp", does: "Normal item to magic, with one affix", tiers: { greater: 44, perfect: 70 } },
  { id: "augment", name: "Orb of Augmentation", art: ART + "CurrencyAddModToMagic.webp", does: "Adds an affix to a magic item with one", tiers: { greater: 44, perfect: 70 } },
  { id: "regal", name: "Regal Orb", art: ART + "CurrencyUpgradeMagicToRare.webp", does: "Magic item to rare, adding an affix", tiers: { greater: 35, perfect: 50 } },
  { id: "alchemy", name: "Orb of Alchemy", art: ART + "CurrencyUpgradeToRare.webp", does: "Normal or magic item to rare, with four new affixes" },
  { id: "exalt", name: "Exalted Orb", art: ART + "CurrencyAddModToRare.webp", does: "Adds an affix to a rare item", tiers: { greater: 35, perfect: 50 } },
  { id: "chaos", name: "Chaos Orb", art: ART + "CurrencyRerollRare.webp", does: "Removes an affix from a rare item, then adds one", tiers: { greater: 35, perfect: 50 } },
  { id: "annul", name: "Orb of Annulment", art: ART + "AnnullOrb.webp", does: "Removes an affix" },
  { id: "divine", name: "Divine Orb", art: ART + "CurrencyModValues.webp", does: "Rerolls the values of the affixes" },
  { id: "fracture", name: "Fracturing Orb", art: ART + "FracturingOrb.webp", does: "Locks one affix of a rare item with 4 or more affixes" },
  { id: "vaal", name: "Vaal Orb", art: ART + "CurrencyVaal.webp", does: "Corrupts the item: no more changes" },
];

/** Essences are chosen in their own list; this entry gives them a name and rules like the orbs */
export const ESSENCE: Currency = { id: "essence", name: "Essence", art: "", does: "Adds its affix: magic item to rare, or on a rare item (Perfect) in place of one" };
/** Desecration steps (Abyss): the bone costs, the Well of Souls is free */
const ABYSS: Currency[] = [
  { id: "bone", name: "Bone", art: "", does: "Adds an unrevealed desecrated affix to a rare item" },
  { id: "reveal", name: "Well of Souls", art: "", does: "Shows 3 affixes for the unrevealed one" },
  { id: "choose", name: "Well of Souls choice", art: "", does: "Keeps one of the 3 affixes" },
  { id: "reroll", name: "Well of Souls reroll", art: "", does: "Rerolls the 3 affixes (Omen of Abyssal Echoes)" },
];
/** Steps that use no currency (not counted) */
export const FREE_STEPS: CurrencyId[] = ["reveal", "choose", "reroll"];

export interface Omen {
  id: OmenId;
  name: string;
  /** Currency it changes */
  on: CurrencyId;
  does: string;
}
export const OMEN_ART = ART + "Omens/VoodooOmens1Red.webp";
export const OMENS: Omen[] = [
  { id: "sinistralExalt", name: "Omen of Sinistral Exaltation", on: "exalt", does: "Exalted Orb adds a prefix" },
  { id: "dextralExalt", name: "Omen of Dextral Exaltation", on: "exalt", does: "Exalted Orb adds a suffix" },
  { id: "greaterExalt", name: "Omen of Greater Exaltation", on: "exalt", does: "Exalted Orb adds two affixes" },
  { id: "sinistralCoronation", name: "Omen of Sinistral Coronation", on: "regal", does: "Regal Orb adds a prefix" },
  { id: "dextralCoronation", name: "Omen of Dextral Coronation", on: "regal", does: "Regal Orb adds a suffix" },
  { id: "whittling", name: "Omen of Whittling", on: "chaos", does: "Chaos Orb removes the lowest level affix" },
  { id: "sinistralErasure", name: "Omen of Sinistral Erasure", on: "chaos", does: "Chaos Orb removes a prefix" },
  { id: "dextralErasure", name: "Omen of Dextral Erasure", on: "chaos", does: "Chaos Orb removes a suffix" },
  { id: "sinistralAnnul", name: "Omen of Sinistral Annulment", on: "annul", does: "Orb of Annulment removes a prefix" },
  { id: "dextralAnnul", name: "Omen of Dextral Annulment", on: "annul", does: "Orb of Annulment removes a suffix" },
  { id: "greaterAnnul", name: "Omen of Greater Annulment", on: "annul", does: "Orb of Annulment removes two affixes" },
  { id: "sinistralCrystallisation", name: "Omen of Sinistral Crystallisation", on: "essence", does: "Perfect Essence takes away a prefix" },
  { id: "dextralCrystallisation", name: "Omen of Dextral Crystallisation", on: "essence", does: "Perfect Essence takes away a suffix" },
  { id: "sinistralNecromancy", name: "Omen of Sinistral Necromancy", on: "bone", does: "The bone adds a prefix" },
  { id: "dextralNecromancy", name: "Omen of Dextral Necromancy", on: "bone", does: "The bone adds a suffix" },
  { id: "sovereign", name: "Omen of the Sovereign", on: "bone", does: "Weapons and jewellery: an Ulaman affix is offered" },
  { id: "liege", name: "Omen of the Liege", on: "bone", does: "Weapons and jewellery: an Amanamu affix is offered" },
  { id: "blackblooded", name: "Omen of the Blackblooded", on: "bone", does: "Weapons and jewellery: a Kurgal affix is offered" },
  { id: "abyssalEchoes", name: "Omen of Abyssal Echoes", on: "reveal", does: "The Well of Souls choices can be rerolled once" },
  { id: "light", name: "Omen of Light", on: "annul", does: "Orb of Annulment removes only the desecrated affix" },
];
// Omens that cannot be used together (both choose the same thing)
const OMEN_CLASH: OmenId[][] = [
  ["sinistralExalt", "dextralExalt", "homogenising"],
  ["sinistralCoronation", "dextralCoronation"],
  ["whittling", "sinistralErasure", "dextralErasure"],
  ["sinistralAnnul", "dextralAnnul"],
  ["sinistralCrystallisation", "dextralCrystallisation"],
  ["sinistralNecromancy", "dextralNecromancy"],
  ["sovereign", "liege", "blackblooded"],
  ["light", "sinistralAnnul", "dextralAnnul", "greaterAnnul"],
];
export function omenClashes(a: OmenId, b: OmenId) {
  return a !== b && OMEN_CLASH.some((g) => g.includes(a) && g.includes(b));
}

export const currencyById = (id: CurrencyId) => (id === "essence" ? ESSENCE : (CURRENCIES.find((c) => c.id === id) ?? ABYSS.find((c) => c.id === id))!);
export const omenById = (id: OmenId) => OMENS.find((o) => o.id === id)!;

/**
 * Essence-only affixes that are a stronger version of a rolled one (Perfect Essence of Sorcery's "+5 to Level of
 * all Spell Skills" next to the rolled "+4") join the rolled family, ranked by value: asking for "+4 or better"
 * then also finds the essence. Others (no rolled twin) keep their own family.
 */
export function mergeEssenceFamilies(pool: CraftPool): CraftPool {
  const shape = (m: PoolMod) => m.lines.map((l) => l.replace(/\(?-?[\d.]+(?:-[\d.]+)?\)?/g, "#")).join("/");
  const top = (s: string) => Math.max(...(s.match(/-?[\d.]+/g) ?? ["0"]).map(Number));
  const low = (s: string) => Number((s.match(/-?[\d.]+/) ?? ["0"])[0]);
  const rolled = new Map<string, PoolMod[]>();
  for (const m of pool.mods) {
    if (m.essenceOnly || m.desecratedOnly) continue;
    const k = `${m.type}|${shape(m)}`;
    if (!rolled.has(k)) rolled.set(k, []);
    rolled.get(k)!.push(m);
  }
  const mods = pool.mods.map((m) => {
    if (!m.essenceOnly) return m;
    const twins = rolled.get(`${m.type}|${shape(m)}`);
    if (!twins?.length || new Set(twins.map((t) => t.fam)).size !== 1) return m;
    const v = top(m.lines[0]);
    const tier = 1 + twins.filter((t) => low(t.lines[0]) > v).length;
    return { ...m, fam: twins[0].fam, label: twins[0].label, tier };
  });
  // Keep each family together, best tier first (the pool lists families in order)
  const order = new Map<string, number>();
  mods.forEach((m) => order.has(m.fam) || order.set(m.fam, order.size));
  mods.sort((a, b) => order.get(a.fam)! - order.get(b.fam)! || a.tier - b.tier || Number(!!a.essenceOnly) - Number(!!b.essenceOnly));
  return { ...pool, mods };
}

/** Lookup of the pool's affixes by id */
export type ModIndex = Map<string, PoolMod>;
export const indexPool = (pool: CraftPool): ModIndex =>
  new Map([...pool.mods, hiddenMod("Prefix"), hiddenMod("Suffix")].map((m) => [m.id, m]));

export interface Ctx {
  pool: CraftPool;
  index: ModIndex;
  ilvl: number;
  rng?: () => number;
}

function limits(ctx: Ctx, rarity: Rarity) {
  if (rarity === "MAGIC") return { Prefix: 1, Suffix: 1 };
  if (rarity === "RARE") return { Prefix: ctx.pool.prefixLimit, Suffix: ctx.pool.suffixLimit };
  return { Prefix: 0, Suffix: 0 };
}
export function counts(ctx: Ctx, item: SimItem) {
  const c = { Prefix: 0, Suffix: 0 };
  for (const m of item.mods) {
    const p = ctx.index.get(m.id);
    if (p) c[p.type]++;
  }
  return c;
}

interface Want {
  type?: "Prefix" | "Suffix";
  minLevel?: number;
  /** Must share a tag with one of the item's affixes */
  sameTag?: boolean;
}

/** Affixes that can be added to the item (with their weights), as the game would choose among them. */
export function candidates(ctx: Ctx, item: SimItem, rarity: Rarity, want: Want = {}): PoolMod[] {
  const lim = limits(ctx, rarity);
  const have = counts(ctx, item);
  const groups = new Set(item.mods.map((m) => ctx.index.get(m.id)?.group));
  let tags: Set<string> | null = null;
  if (want.sameTag) {
    tags = new Set();
    for (const m of item.mods) for (const t of ctx.index.get(m.id)?.tags ?? []) tags.add(t);
  }
  return ctx.pool.mods.filter(
    (m) =>
      m.weight > 0 &&
      m.level <= ctx.ilvl &&
      (want.minLevel === undefined || m.level >= want.minLevel) &&
      (!want.type || m.type === want.type) &&
      have[m.type] < lim[m.type] &&
      !groups.has(m.group) &&
      (!tags || m.tags.some((t) => tags!.has(t))),
  );
}

function pickWeighted<T extends { weight: number }>(list: T[], rng: () => number): T | undefined {
  const total = list.reduce((s, m) => s + m.weight, 0);
  if (total <= 0) return undefined;
  let r = rng() * total;
  for (const m of list) {
    r -= m.weight;
    if (r < 0) return m;
  }
  return list[list.length - 1];
}
const pickAny = <T,>(list: T[], rng: () => number): T | undefined => list[Math.floor(rng() * list.length)];

export interface Action {
  currency: CurrencyId;
  tier?: OrbTier;
  omens?: OmenId[];
  /** Essence name, for currency "essence" */
  essence?: string;
  /** Bone name ("Preserved Jawbone"), for currency "bone" */
  bone?: string;
  /** Affix kept at the Well of Souls, for currency "choose" */
  pick?: string;
}

/** Name of what the action uses, as poe.ninja names it ("Greater Exalted Orb", "Perfect Essence of the Body") */
export function actionName(a: Action): string {
  if (a.currency === "essence") return a.essence ?? "Essence";
  if (a.currency === "bone") return a.bone ?? "Bone";
  const c = currencyById(a.currency);
  const t = a.tier && a.tier !== "normal" && c.tiers ? (a.tier === "greater" ? "Greater " : "Perfect ") : "";
  return t + c.name;
}
export type Result = { ok: true; item: SimItem; note: string } | { ok: false; why: string };

function addMods(ctx: Ctx, item: SimItem, rarity: Rarity, n: number, want: Want, rng: () => number): { item: SimItem; added: PoolMod[] } | null {
  let cur = { ...item, rarity, mods: [...item.mods] };
  const added: PoolMod[] = [];
  for (let i = 0; i < n; i++) {
    const m = pickWeighted(candidates(ctx, cur, rarity, want), rng);
    if (!m) break;
    cur = { ...cur, mods: [...cur.mods, { id: m.id, roll: rng() }] };
    added.push(m);
  }
  return added.length ? { item: cur, added } : null;
}

const modName = (m: PoolMod | undefined) => (m ? `${m.type === "Prefix" ? "prefix" : "suffix"} "${m.lines.join(" / ")}" (T${m.tier})` : "an affix");

/** Why a currency cannot be used on the item now (null when it can). */
export function cannotUse(ctx: Ctx, item: SimItem, a: Action): string | null {
  if (item.corrupted) return "The item is corrupted: it cannot be changed";
  if (item.choices && a.currency !== "choose" && a.currency !== "reroll") return "Choose an affix at the Well of Souls first";
  // Flasks and charms hold one prefix and one suffix: they never become rare
  if (ctx.pool.prefixLimit + ctx.pool.suffixLimit <= 2 && (a.currency === "regal" || a.currency === "alchemy"))
    return "Flasks and charms stay magic: they cannot become rare";
  const c = counts(ctx, item);
  const n = item.mods.length;
  const free = item.mods.filter((m) => !m.fractured);
  const omens = new Set(a.omens ?? []);
  const min = a.tier && a.tier !== "normal" ? currencyById(a.currency).tiers?.[a.tier] : undefined;
  const room = (rarity: Rarity, want: Want) => candidates(ctx, item, rarity, { ...want, minLevel: min }).length > 0;
  switch (a.currency) {
    case "transmute":
      if (item.rarity !== "NORMAL") return "Only on a normal item";
      return room("MAGIC", {}) ? null : "No affix can roll at this item level";
    case "augment":
      if (item.rarity !== "MAGIC") return "Only on a magic item";
      if (n >= 2) return "The item already has a prefix and a suffix";
      return room("MAGIC", {}) ? null : "No affix can roll";
    case "regal": {
      if (item.rarity !== "MAGIC") return "Only on a magic item";
      const type = omens.has("sinistralCoronation") ? "Prefix" : omens.has("dextralCoronation") ? "Suffix" : undefined;
      return room("RARE", { type }) ? null : "No affix can roll";
    }
    case "alchemy":
      return item.rarity === "NORMAL" || item.rarity === "MAGIC" ? null : "Only on a normal or magic item";
    case "exalt": {
      if (item.rarity !== "RARE") return "Only on a rare item";
      const type = omens.has("sinistralExalt") ? "Prefix" : omens.has("dextralExalt") ? "Suffix" : undefined;
      if (type && c[type] >= limits(ctx, "RARE")[type]) return `No free ${type.toLowerCase()}`;
      if (n >= ctx.pool.prefixLimit + ctx.pool.suffixLimit) return "The item has every affix it can hold";
      return room("RARE", { type, sameTag: omens.has("homogenising") }) ? null : "No affix can roll";
    }
    case "chaos": {
      if (item.rarity !== "RARE") return "Only on a rare item";
      const type = omens.has("sinistralErasure") ? "Prefix" : omens.has("dextralErasure") ? "Suffix" : undefined;
      const removable = free.filter((m) => !type || ctx.index.get(m.id)?.type === type);
      return removable.length ? null : type ? `No ${type.toLowerCase()} that can be removed` : "No affix that can be removed";
    }
    case "annul": {
      if (item.rarity === "NORMAL") return "Only on a magic or rare item";
      if (omens.has("light")) return item.mods.some((m) => m.desecrated) ? null : "No desecrated affix to remove";
      const type = omens.has("sinistralAnnul") ? "Prefix" : omens.has("dextralAnnul") ? "Suffix" : undefined;
      const removable = free.filter((m) => !type || ctx.index.get(m.id)?.type === type);
      return removable.length ? null : "No affix that can be removed";
    }
    case "divine":
      return free.length ? null : "No affix to reroll";
    case "fracture":
      if (item.rarity !== "RARE") return "Only on a rare item";
      if (n < 4) return "Needs 4 or more affixes";
      if (item.mods.some((m) => m.fractured)) return "The item already has a fractured affix";
      if (!item.mods.some((m) => !m.desecrated)) return "A desecrated affix cannot be fractured";
      return null;
    case "vaal":
      return null;
    case "bone": {
      const kind = boneKind(ctx.pool.type);
      if (!kind) return "Bones do not work on this item";
      if (item.rarity !== "RARE") return "Bones work on a rare item";
      if (item.mods.some((m) => m.desecrated)) return "The item already has a desecrated affix (one per item)";
      if (a.bone?.startsWith("Gnawed") && ctx.ilvl > 64) return "Gnawed bones work on items of level 64 or less";
      if ((omens.has("sovereign") || omens.has("liege") || omens.has("blackblooded")) && kind !== "Jawbone" && kind !== "Collarbone")
        return "Lord omens work on weapons and jewellery";
      const type = omens.has("sinistralNecromancy") ? "Prefix" : omens.has("dextralNecromancy") ? "Suffix" : undefined;
      if (type && c[type] >= limits(ctx, "RARE")[type] && !free.some((m) => ctx.index.get(m.id)?.type === type)) return `No ${type.toLowerCase()} that can make room`;
      return null;
    }
    case "reveal":
      if (!item.mods.some((m) => isHidden(m.id))) return "No unrevealed desecrated affix";
      return null;
    case "choose":
      return item.choices?.includes(a.pick ?? "") ? null : "Pick one of the offered affixes";
    case "reroll":
      return item.choices && item.echo ? null : "Needs Omen of Abyssal Echoes when revealing";
    case "essence": {
      const e = ctx.pool.essences.find((x) => x.name === a.essence);
      const m = e && ctx.index.get(e.modId);
      if (!e || !m) return "Pick an essence";
      if (item.mods.some((x) => x.crafted)) return "The item already has an essence affix (one crafted affix per item since 0.5)";
      const groups = new Set(item.mods.map((x) => ctx.index.get(x.id)?.group));
      if (!e.rare) {
        if (item.rarity !== "MAGIC") return `${e.name} works on a magic item`;
        if (groups.has(m.group)) return "The item already has an affix of this kind";
        return null;
      }
      if (item.rarity !== "RARE") return `${e.name} works on a rare item`;
      const type = omens.has("sinistralCrystallisation") ? "Prefix" : omens.has("dextralCrystallisation") ? "Suffix" : undefined;
      const full = c[m.type] >= limits(ctx, "RARE")[m.type];
      const removable = free.filter((x) => {
        const p = ctx.index.get(x.id);
        return p && (!type || p.type === type) && (!full || p.type === m.type);
      });
      if (!removable.length) return full ? `No ${m.type.toLowerCase()} that can be taken away for its affix` : "No affix that can be taken away";
      if (item.mods.some((x) => ctx.index.get(x.id)?.group === m.group) && !removable.some((x) => ctx.index.get(x.id)?.group === m.group)) return "The item already has an affix of this kind";
      return null;
    }
  }
}

/** Uses a currency (with its omens) on the item. */
export function apply(ctx: Ctx, item: SimItem, a: Action): Result {
  const why = cannotUse(ctx, item, a);
  if (why) return { ok: false, why };
  const r = applyRaw(ctx, item, a);
  // The unrevealed affix gone (removed by an orb): nothing left to reveal
  if (r.ok && !r.item.mods.some((m) => isHidden(m.id)) && (r.item.reveal || r.item.choices)) {
    const { reveal: _r, choices: _c, echo: _e, ...rest } = r.item;
    return { ...r, item: rest };
  }
  return r;
}

/** Three affixes offered at the Well of Souls for the unrevealed one (a lord's affix first when the item allows). */
function wellOptions(ctx: Ctx, item: SimItem, rng: () => number): string[] {
  const hidden = item.mods.find((m) => isHidden(m.id));
  const type = hidden ? ctx.index.get(hidden.id)!.type : "Prefix";
  const minLevel = item.reveal?.minLevel ?? 0;
  const groups = new Set(item.mods.filter((m) => !isHidden(m.id)).map((m) => ctx.index.get(m.id)?.group));
  const ok = (m: PoolMod) => m.type === type && m.level <= ctx.ilvl && m.level >= minLevel && !groups.has(m.group);
  const lords = ctx.pool.mods.filter((m) => m.desecratedOnly && ok(m));
  const normal = ctx.pool.mods.filter((m) => m.weight > 0 && ok(m));
  const out: PoolMod[] = [];
  const wanted = item.reveal?.lord ? lords.filter((m) => m.lord === item.reveal!.lord) : ctx.ilvl >= 65 ? lords : [];
  const first = pickAny(wanted, rng);
  if (first) out.push(first);
  const mixed = [...normal, ...lords.map((m) => ({ ...m, weight: LORD_WEIGHT }))];
  while (out.length < 3) {
    const left = mixed.filter((m) => !out.some((o) => o.group === m.group));
    const m = pickWeighted(left, rng);
    if (!m) break;
    out.push(m);
  }
  return out.map((m) => m.id);
}

function applyRaw(ctx: Ctx, item: SimItem, a: Action): Result {
  const rng = ctx.rng ?? Math.random;
  const omens = new Set(a.omens ?? []);
  const min = a.tier && a.tier !== "normal" ? currencyById(a.currency).tiers?.[a.tier] : undefined;
  const removeOne = (it: SimItem, type?: "Prefix" | "Suffix", lowest?: boolean) => {
    let list = it.mods.filter((m) => !m.fractured && (!type || ctx.index.get(m.id)?.type === type));
    if (lowest && list.length) {
      const lv = Math.min(...list.map((m) => ctx.index.get(m.id)?.level ?? 0));
      list = list.filter((m) => (ctx.index.get(m.id)?.level ?? 0) === lv);
    }
    const gone = pickAny(list, rng);
    return { item: { ...it, mods: it.mods.filter((m) => m !== gone) }, gone: gone && ctx.index.get(gone.id) };
  };
  const fail = (): Result => ({ ok: false, why: "No affix can roll" });

  switch (a.currency) {
    case "transmute": {
      const r = addMods(ctx, item, "MAGIC", 1, { minLevel: min }, rng);
      return r ? { ok: true, item: r.item, note: `Added ${modName(r.added[0])}` } : fail();
    }
    case "augment": {
      const r = addMods(ctx, item, "MAGIC", 1, { minLevel: min }, rng);
      return r ? { ok: true, item: r.item, note: `Added ${modName(r.added[0])}` } : fail();
    }
    case "regal": {
      const type = omens.has("sinistralCoronation") ? "Prefix" : omens.has("dextralCoronation") ? "Suffix" : undefined;
      const r = addMods(ctx, item, "RARE", 1, { type, minLevel: min }, rng);
      return r ? { ok: true, item: r.item, note: `Now rare. Added ${modName(r.added[0])}` } : fail();
    }
    case "alchemy": {
      const r = addMods(ctx, { ...item, mods: [] }, "RARE", 4, {}, rng);
      return r ? { ok: true, item: r.item, note: `Now rare with ${r.added.length} affixes` } : fail();
    }
    case "exalt": {
      const type = omens.has("sinistralExalt") ? "Prefix" : omens.has("dextralExalt") ? "Suffix" : undefined;
      const r = addMods(ctx, item, "RARE", omens.has("greaterExalt") ? 2 : 1, { type, minLevel: min, sameTag: omens.has("homogenising") }, rng);
      return r ? { ok: true, item: r.item, note: `Added ${r.added.map(modName).join(" and ")}` } : fail();
    }
    case "chaos": {
      const type = omens.has("sinistralErasure") ? "Prefix" : omens.has("dextralErasure") ? "Suffix" : undefined;
      const rem = removeOne(item, type, omens.has("whittling"));
      const r = addMods(ctx, rem.item, "RARE", 1, { minLevel: min }, rng);
      const note = `Removed ${modName(rem.gone)}` + (r ? `, added ${modName(r.added[0])}` : "");
      return { ok: true, item: r ? r.item : rem.item, note };
    }
    case "annul": {
      if (omens.has("light")) {
        const gone = item.mods.find((m) => m.desecrated)!;
        return { ok: true, item: { ...item, mods: item.mods.filter((m) => m !== gone) }, note: `Removed the desecrated ${modName(ctx.index.get(gone.id))}` };
      }
      const type = omens.has("sinistralAnnul") ? "Prefix" : omens.has("dextralAnnul") ? "Suffix" : undefined;
      const rem = removeOne(item, type);
      if (omens.has("greaterAnnul")) {
        const rem2 = removeOne(rem.item, type);
        return { ok: true, item: rem2.item, note: `Removed ${modName(rem.gone)} and ${modName(rem2.gone)}` };
      }
      return { ok: true, item: rem.item, note: `Removed ${modName(rem.gone)}` };
    }
    case "divine":
      return { ok: true, item: { ...item, mods: item.mods.map((m) => (m.fractured ? m : { ...m, roll: rng() })) }, note: "Values rerolled" };
    case "fracture": {
      const m = pickAny(item.mods.filter((x) => !x.desecrated), rng)!;
      return { ok: true, item: { ...item, mods: item.mods.map((x) => (x === m ? { ...x, fractured: true } : x)) }, note: `Fractured ${modName(ctx.index.get(m.id))}` };
    }
    case "essence": {
      const e = ctx.pool.essences.find((x) => x.name === a.essence)!;
      const m = ctx.index.get(e.modId)!;
      const add = (it: SimItem): SimItem => ({ ...it, rarity: "RARE", mods: [...it.mods, { id: m.id, roll: rng(), crafted: true }] });
      if (!e.rare) return { ok: true, item: add(item), note: `Now rare. Added ${modName(m)}` };
      const type = omens.has("sinistralCrystallisation") ? "Prefix" : omens.has("dextralCrystallisation") ? "Suffix" : undefined;
      const full = counts(ctx, item)[m.type] >= limits(ctx, "RARE")[m.type];
      // An affix of the same kind must go for the essence's one to fit
      const sameGroup = item.mods.find((x) => !x.fractured && ctx.index.get(x.id)?.group === m.group);
      let gone: SimMod | undefined = sameGroup;
      if (!gone) {
        const list = item.mods.filter((x) => {
          const p = ctx.index.get(x.id);
          return !x.fractured && p && (!type || p.type === type) && (!full || p.type === m.type);
        });
        gone = pickAny(list, rng);
      }
      const rest = { ...item, mods: item.mods.filter((x) => x !== gone) };
      return { ok: true, item: add(rest), note: `Removed ${modName(gone && ctx.index.get(gone.id))}, added ${modName(m)}` };
    }
    case "bone": {
      const lim = limits(ctx, "RARE");
      const c = counts(ctx, item);
      let type: "Prefix" | "Suffix" = omens.has("sinistralNecromancy") ? "Prefix" : omens.has("dextralNecromancy") ? "Suffix" : rng() < 0.5 ? "Prefix" : "Suffix";
      if (!omens.has("sinistralNecromancy") && !omens.has("dextralNecromancy")) {
        // Without an omen, a side with room is used before replacing an affix
        const other = type === "Prefix" ? "Suffix" : "Prefix";
        if (c[type] >= lim[type] && c[other] < lim[other]) type = other;
      }
      let base = item;
      let note = "";
      if (c[type] >= lim[type]) {
        const rem = removeOne(item, type);
        base = rem.item;
        note = `Removed ${modName(rem.gone)}, `;
      }
      const lord = omens.has("sovereign") ? "Ulaman" : omens.has("liege") ? "Amanamu" : omens.has("blackblooded") ? "Kurgal" : undefined;
      const minLevel = a.bone?.startsWith("Ancient") ? 40 : 0;
      return {
        ok: true,
        item: { ...base, mods: [...base.mods, { id: HIDDEN[type], roll: rng(), desecrated: true }], reveal: { lord, minLevel } },
        note: `${note}added an unrevealed desecrated ${type.toLowerCase()}${lord ? ` (an ${lord} affix will be offered)` : ""}`,
      };
    }
    case "reveal": {
      const choices = wellOptions(ctx, item, rng);
      return { ok: true, item: { ...item, choices, echo: omens.has("abyssalEchoes") }, note: `Well of Souls offers ${choices.length} affixes` };
    }
    case "reroll": {
      const choices = wellOptions(ctx, item, rng);
      return { ok: true, item: { ...item, choices, echo: false }, note: "Choices rerolled (Abyssal Echoes)" };
    }
    case "choose": {
      const m = ctx.index.get(a.pick!)!;
      const mods = item.mods.map((x) => (isHidden(x.id) ? { id: m.id, roll: rng(), desecrated: true } : x));
      const { reveal: _r, choices: _c, echo: _e, ...rest } = item;
      return { ok: true, item: { ...rest, mods }, note: `Kept ${modName(m)}${m.lord ? ` (${m.lord})` : ""}` };
    }
    case "vaal":
      // Other outcomes of a Vaal Orb (implicits, sockets, enchantments) are not simulated
      return { ok: true, item: { ...item, corrupted: true }, note: "Corrupted (other Vaal outcomes are not simulated)" };
  }
}

/** Chance of each affix family to be added by the next use of a currency (for the affix pool panel). */
export function nextChances(ctx: Ctx, item: SimItem, a: Action): Map<string, number> {
  const out = new Map<string, number>();
  if (cannotUse(ctx, item, a)) return out;
  const omens = new Set(a.omens ?? []);
  const min = a.tier && a.tier !== "normal" ? currencyById(a.currency).tiers?.[a.tier] : undefined;
  let rarity: Rarity = item.rarity;
  let want: Want = { minLevel: min };
  switch (a.currency) {
    case "transmute":
    case "augment":
      rarity = "MAGIC";
      break;
    case "regal":
      rarity = "RARE";
      want = { ...want, type: omens.has("sinistralCoronation") ? "Prefix" : omens.has("dextralCoronation") ? "Suffix" : undefined };
      break;
    case "alchemy":
      rarity = "RARE";
      break;
    case "exalt":
      want = { ...want, type: omens.has("sinistralExalt") ? "Prefix" : omens.has("dextralExalt") ? "Suffix" : undefined, sameTag: omens.has("homogenising") };
      break;
    case "chaos":
      break;
    default:
      return out;
  }
  const base = a.currency === "alchemy" ? { ...item, mods: [] } : item;
  const list = candidates(ctx, base, rarity, want);
  const total = list.reduce((s, m) => s + m.weight, 0);
  if (total <= 0) return out;
  for (const m of list) out.set(m.fam, (out.get(m.fam) ?? 0) + m.weight / total);
  return out;
}

/** An affix line with its rolled value: "+(5-8) to Strength" at roll 0.5 gives "+7 to Strength". */
export function rolledLine(line: string, roll: number): string {
  return line.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a: string, b: string) => {
    const lo = Number(a);
    const hi = Number(b);
    const dec = Math.max((a.split(".")[1] ?? "").length, (b.split(".")[1] ?? "").length);
    const v = lo + (hi - lo) * roll;
    const f = 10 ** dec;
    return String(Math.round(v * f) / f);
  });
}

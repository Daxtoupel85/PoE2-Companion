// "Best stats" advice, in three lists:
//   - Offensive: the kind of each skill of the picked group (a meta gem's triggered spells each count: Comet cast by
//     Cast on Dodge brings its own stats) picks stats from the theorycraft notes (data/theorycraft-stats.json, from
//     0.5 build guides), then the engine measures each one on the DPS of the whole group.
//   - Defensive: life, energy shield, armour, evasion, resistances… measured on eHP (or on the stat they change).
//   - Utility: movement speed, spirit, mana, stun threshold…, measured on the engine's own value.
// The notes never give a number: every value shown comes from Path of Building.
import notes from "./data/theorycraft-stats.json";
import { studio } from "./api";

export interface Archetype {
  id: string;
  label: string;
  match: { tags: string[]; skills: string[]; weapons?: string[] };
  stats: { mod: string; why: string; where: string[]; uncertain?: boolean; desecrated?: boolean }[];
  notes: string;
}

export interface SkillPart {
  name: string;
  tags: string[];
  dps?: number;
  meta?: boolean;
}

export interface TopSkill {
  name?: string;
  mainName?: string;
  tags: string[];
  weapon?: string;
  dps: number;
  /** Skills of the group: the active gems (a meta gem and the spells it casts…) with their own tags and DPS */
  parts?: SkillPart[];
  /** The group holds a meta / trigger gem: its spells are cast by it, not by you */
  trigger?: boolean;
  meta?: string;
}

/** Engine output a stat is measured on: "dps" (the group's DPS), "ehp", or a key of the engine's output. */
export type Metric = "dps" | "ehp" | "Life" | "Spirit" | "EffectiveMovementSpeedMod" | "ManaRegenRecovery" | "LifeRegenRecovery" | "StunThreshold" | "ManaUnreserved" | "EnergyShieldRegenRecovery";

export interface StatResult {
  mod: string;
  line?: string;
  slot?: string;
  metric?: Metric;
  before?: number;
  after?: number;
  gain?: number;
  pct?: number;
  note?: string;
  unsupported?: boolean;
}

export interface AdviceStat {
  mod: string;
  why: string;
  where: string[];
  metric?: Metric;
  /** A literal line instead of a tier from the mod tables (a passive's wording) */
  line?: string;
  uncertain?: boolean;
  desecrated?: boolean;
  /** Skills of the group this stat is for */
  for?: string[];
}

export type AdviceKind = "offence" | "defence" | "utility";

export interface StatAdvice {
  kind: AdviceKind;
  skill: TopSkill;
  /** Kind of each damaging skill of the group */
  archetypes: { part: string; a: Archetype }[];
  before: number;
  results: (StatResult & AdviceStat)[];
}

const ARCHETYPES = (notes as { archetypes: Archetype[] }).archetypes;
const low = (s: string) => s.toLowerCase();

/** How well an archetype fits a skill: its name listed, shared gem tags, the weapon. */
function score(a: Archetype, s: { name?: string; tags: string[]; weapon?: string }) {
  const tags = new Set(s.tags.map(low));
  const name = low(s.name ?? "");
  let n = 0;
  if (a.match.skills.some((k) => low(k) === name || name.startsWith(low(k)))) n += 100;
  const wanted = a.match.tags.map(low);
  n += (wanted.filter((t) => tags.has(t)).length / Math.max(1, wanted.length)) * 50;
  if (a.match.weapons?.length) n += s.weapon && a.match.weapons.includes(s.weapon) ? 15 : -40;
  // Minion builds are told apart by the tag alone
  if (wanted.includes("minion") !== tags.has("minion")) n -= 60;
  return n;
}

export function archetypesFor(s: { name?: string; tags: string[]; weapon?: string }) {
  return ARCHETYPES.map((a) => ({ a, n: score(a, s) }))
    .filter((x) => x.n > 20)
    .sort((x, y) => y.n - x.n)
    .map((x) => x.a);
}

const ARMOUR = ["Body Armour", "Helmet", "Gloves", "Boots"];
const JEWELLERY = ["Amulet", "Ring", "Belt"];

const DEFENCE: AdviceStat[] = [
  { mod: "+# to maximum Life", why: "More life: the base of most defences", where: ["Body Armour", "Helmet", "Belt", "Amulet", "Ring", "Gloves", "Boots"], metric: "ehp" },
  { mod: "#% increased maximum Life", why: "Scales all the life you already have", where: [], metric: "ehp" },
  { mod: "+# to maximum Energy Shield", why: "Extra energy shield on top of life", where: ["Amulet", "Ring", "Belt"], metric: "ehp" },
  { mod: "#% increased maximum Energy Shield", why: "Scales the energy shield of your gear", where: [], metric: "ehp" },
  { mod: "#% increased Armour", why: "Less physical damage from hits on that piece", where: ARMOUR, metric: "ehp" },
  { mod: "#% increased Evasion Rating", why: "More hits evaded on that piece", where: ARMOUR, metric: "ehp" },
  { mod: "+#% to all Elemental Resistances", why: "Fire, cold and lightning at once; no gain once capped", where: ["Amulet", "Ring"], metric: "ehp" },
  { mod: "+#% to Chaos Resistance", why: "Chaos damage is the usual hole in defences", where: JEWELLERY, metric: "ehp" },
  { mod: "#% increased Block chance", why: "Blocks more hits with a shield", where: ["Shield"], metric: "ehp" },
  { mod: "# Life Regeneration per second", why: "Sustain between hits", where: JEWELLERY, metric: "LifeRegenRecovery" },
  { mod: "+# to Stun Threshold", why: "Harder to stun: fewer interrupted casts", where: ["Boots", "Belt"], metric: "StunThreshold" },
];

const UTILITY: AdviceStat[] = [
  { mod: "#% increased Movement Speed", why: "Clears maps faster and dodges more", where: ["Boots"], metric: "EffectiveMovementSpeedMod" },
  { mod: "+# to Spirit", why: "Room for more persistent buffs and meta gems", where: ["Amulet", "Body Armour", "Sceptre"], metric: "Spirit" },
  { mod: "#% increased Spirit", why: "Scales the spirit you have", where: [], metric: "Spirit" },
  { mod: "+# to maximum Mana", why: "More mana left after reservations", where: ["Amulet", "Ring", "Helmet", "Gloves", "Boots"], metric: "ManaUnreserved" },
  { mod: "#% increased Mana Regeneration Rate", why: "Keeps casting without running dry", where: ["Amulet", "Ring"], metric: "ManaRegenRecovery" },
];

/** Stats the meta gems care about: their energy, not cast speed, decides how often the spells go off. */
const TRIGGER: AdviceStat[] = [
  { mod: "Meta Skills gain #% increased Energy", line: "Meta Skills gain 15% increased Energy", why: "Triggered spells go off each time the meta gem is full of energy: more energy, more casts", where: [] },
  { mod: "#% increased Cast Speed", why: "How much faster casting helps the spells the meta gem casts, as the engine computes it", where: ["Amulet", "Ring", "Gloves", "Wand", "Staff", "Focus"] },
];

/** Skills of a group the advice is for (its damaging skills, the meta gem left out) with their kind. */
function partsOf(skill: TopSkill) {
  const parts = (skill.parts ?? []).filter((p) => !p.meta);
  const list = parts.length ? parts : [{ name: skill.name ?? "", tags: skill.tags, dps: skill.dps }];
  return list
    .map((p) => ({ p, a: archetypesFor({ name: p.name, tags: p.tags, weapon: skill.weapon })[0] }))
    .sort((x, y) => (y.p.dps ?? 0) - (x.p.dps ?? 0));
}

/** Offensive stats of every damaging skill of the group, deduplicated (first reason kept). */
function offenceStats(skill: TopSkill, archetypes: { part: string; a: Archetype }[]): AdviceStat[] {
  const out = new Map<string, AdviceStat>();
  for (const { part, a } of archetypes)
    for (const s of a.stats) {
      const have = out.get(s.mod);
      if (have) have.for = [...(have.for ?? []), part];
      else out.set(s.mod, { ...s, for: [part] });
    }
  if (skill.trigger) for (const s of TRIGGER) if (!out.has(s.mod)) out.set(s.mod, s);
  return [...out.values()];
}

/** The skill info of a group (all of its skills), kept per build version. */
let skillCache: { key: string; p: Promise<TopSkill> } | null = null;
export function groupSkill(group: number, version: number) {
  const key = `${version}:${group}`;
  if (skillCache?.key !== key) skillCache = { key, p: studio<TopSkill>("topSkill", { group, whole: true }) };
  return skillCache.p;
}

/** DPS and eHP lines first (compared in %), then the ones measured in their own unit. */
const rank = (r: { metric?: Metric }) => (!r.metric || r.metric === "dps" || r.metric === "ehp" ? 0 : 1);

/** One list of advice for a skill group, every stat measured by the engine. */
export async function statAdvice(kind: AdviceKind, group: number, version: number): Promise<StatAdvice> {
  const skill = await groupSkill(group, version);
  const archetypes = partsOf(skill)
    .filter((x) => x.a)
    .map((x) => ({ part: x.p.name, a: x.a! }));
  const stats = kind === "offence" ? offenceStats(skill, archetypes) : kind === "defence" ? DEFENCE : UTILITY;
  if (!stats.length) return { kind, skill, archetypes, before: skill.dps, results: [] };
  const r = await studio<{ before: number; full: boolean; results: StatResult[] }>("statAdvice", {
    stats: stats.map((s) => ({ mod: s.mod, where: s.where, metric: s.metric, line: s.line })),
    group,
  });
  const results = r.results.map((x, i) => ({ ...stats[i], ...x })).sort((a, b) => rank(a) - rank(b) || (b.pct ?? -1) - (a.pct ?? -1) || (b.gain ?? -1) - (a.gain ?? -1));
  return { kind, skill, archetypes, before: r.before, results };
}

export interface UpgradeSlot {
  slot: string;
  item: string;
  base?: string;
  unique?: boolean;
  corrupted?: boolean;
  options: { mod: string; line: string; gain: number; pct: number }[];
}

/** For each equipped item (and a new jewel), the offensive stats that can roll there, by gain on the group's DPS. */
export async function bestUpgrades(stats: AdviceStat[], group: number) {
  return studio<{ before: number; full: boolean; slots: UpgradeSlot[] }>("bestUpgrades", {
    stats: stats.filter((s) => !s.line).map((s) => ({ mod: s.mod, where: s.where })),
    group,
  });
}

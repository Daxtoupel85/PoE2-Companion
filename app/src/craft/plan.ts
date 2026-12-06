// Craft plans: for a set of wanted affixes, plays each crafting method many times (Monte Carlo) with the simulator
// rules and estimated weights, and counts the currencies it takes on average.
import type { CraftPool, PoolMod } from "../api";
import type { PoolEssence } from "../api";
import { actionName, apply, cannotUse, counts, currencyById, indexPool, omenById, type Action, type Ctx, type CurrencyId, type OmenId, type OrbTier, type SimItem } from "./sim";

export interface Target {
  fam: string;
  /** Worst tier accepted (1 = only the best) */
  maxTier: number;
}

export type MethodId = "alchChaos" | "transRegalExalt" | "omens" | "omensGreater" | "omensPerfect" | "essence" | "essenceOmens";
export interface PlanInput {
  pool: CraftPool;
  ilvl: number;
  targets: Target[];
  runs: number;
  /** Price of one fresh base, in Exalted Orbs */
  baseCost: number;
  /** Prices in Exalted Orbs by name (poe.ninja names) */
  prices: Record<string, number>;
  /** Time allowed per method */
  budgetMs?: number;
}

export interface MethodResult {
  id: MethodId;
  name: string;
  steps: string[];
  runs: number;
  successes: number;
  /** Average for one finished item, failed tries included */
  avgUses: Record<string, number>;
  avgActions: number;
  avgBases: number;
  /** Average cost of one finished item in Exalted Orbs, failed tries included */
  avgCost: number;
  /** Cost of the successful runs (Exalted Orbs), sorted: the spread from lucky to unlucky */
  costs: number[];
  /** Currencies and omens used without a known price */
  unpriced: string[];
  /** What each successful run used (bases included), to price them again when prices change */
  wins: { uses: Record<string, number>; bases: number }[];
}

export const MAX_ACTIONS = 2500;

type Step = { action: Action } | { newBase: true } | { done: true } | { stuck: string };

// Price names as on poe.ninja ("Greater Exalted Orb", "Perfect Orb of Transmutation")
const actionKey = actionName;

class Planner {
  ctx: Ctx;
  byFam: Map<string, Target>;
  famType: Map<string, "Prefix" | "Suffix">;
  famMods: Map<string, PoolMod[]>;

  constructor(
    public input: PlanInput,
    rng: () => number,
  ) {
    this.ctx = { pool: input.pool, index: indexPool(input.pool), ilvl: input.ilvl, rng };
    this.byFam = new Map(input.targets.map((t) => [t.fam, t]));
    this.famType = new Map();
    this.famMods = new Map();
    for (const m of input.pool.mods) {
      this.famType.set(m.fam, m.type);
      if (!this.famMods.has(m.fam)) this.famMods.set(m.fam, []);
      this.famMods.get(m.fam)!.push(m);
    }
  }

  good(id: string) {
    const p = this.ctx.index.get(id);
    const t = p && this.byFam.get(p.fam);
    return !!(p && t && p.tier <= t.maxTier);
  }
  missing(item: SimItem) {
    const have = new Set(item.mods.filter((m) => this.good(m.id)).map((m) => this.ctx.index.get(m.id)!.fam));
    return this.input.targets.filter((t) => !have.has(t.fam));
  }
  /** Lowest level among the accepted tiers of these targets (an orb tier must not exclude them) */
  minAccepted(ts: Target[]) {
    let min = Infinity;
    for (const t of ts) for (const m of this.famMods.get(t.fam) ?? []) if (m.tier <= t.maxTier && m.level <= this.input.ilvl) min = Math.min(min, m.level);
    return min;
  }
  bestTier(currency: CurrencyId, ts: Target[], cap: OrbTier): OrbTier {
    const c = currencyById(currency);
    if (!c.tiers || cap === "normal") return "normal";
    const min = this.minAccepted(ts);
    if (cap === "perfect" && c.tiers.perfect <= min) return "perfect";
    if (c.tiers.greater <= min) return "greater";
    return "normal";
  }

  /** Cheapest essence giving one of these wanted affixes (magic or rare kind); unknown prices come last */
  essenceFor(miss: Target[], rare: boolean): PoolEssence | undefined {
    let best: PoolEssence | undefined;
    let bestPrice = Infinity;
    for (const e of this.ctx.pool.essences) {
      if (e.rare !== rare) continue;
      const m = this.ctx.index.get(e.modId);
      const t = m && miss.find((x) => x.fam === m.fam);
      if (!m || !t || m.tier > t.maxTier) continue;
      const price = this.input.prices[e.name] ?? 1e12 + e.level;
      if (!best || price < bestPrice) {
        best = e;
        bestPrice = price;
      }
    }
    return best;
  }
  hasEssences() {
    return !!(this.essenceFor(this.input.targets, false) || this.essenceFor(this.input.targets, true));
  }

  next(id: MethodId, item: SimItem): Step {
    const miss = this.missing(item);
    if (miss.length === 0) return { done: true };
    const ctx = this.ctx;
    const useOmens = id !== "transRegalExalt" && id !== "essence";
    const essences = id === "essence" || id === "essenceOmens";
    const cap: OrbTier = id === "omensPerfect" ? "perfect" : id === "omensGreater" ? "greater" : "normal";
    const tierFor = (c: CurrencyId, ts: Target[]) => this.bestTier(c, ts, cap);
    const lim = item.rarity === "MAGIC" ? { Prefix: 1, Suffix: 1 } : { Prefix: ctx.pool.prefixLimit, Suffix: ctx.pool.suffixLimit };
    const have = counts(ctx, item);
    const missOf = (t: "Prefix" | "Suffix") => miss.filter((x) => this.famType.get(x.fam) === t);
    const junk = item.mods.filter((m) => !this.good(m.id));
    const tryAction = (a: Action): Step => (cannotUse(ctx, item, a) ? { newBase: true } : { action: a });

    if (item.corrupted) return { newBase: true };

    if (id === "alchChaos") {
      if (item.rarity === "NORMAL") return tryAction({ currency: "alchemy" });
      if (item.rarity === "MAGIC") return tryAction({ currency: "regal" });
      if (junk.length === 0 && item.mods.length < lim.Prefix + lim.Suffix) return tryAction({ currency: "exalt" });
      return tryAction({ currency: "chaos" });
    }

    // Transmutation, Augmentation, Regal, then Exalted Orbs; annulment takes away what is not wanted.
    if (item.rarity === "NORMAL") return tryAction({ currency: "transmute", tier: tierFor("transmute", miss) });
    if (item.rarity === "MAGIC") {
      if (item.mods.length < 2) return tryAction({ currency: "augment", tier: tierFor("augment", miss) });
      // An essence makes it rare with a wanted affix for sure
      const ess = essences ? this.essenceFor(miss, false) : undefined;
      if (ess) return tryAction({ currency: "essence", essence: ess.name });
      // A magic item with nothing wanted: a new base costs less than fixing it
      if (junk.length === item.mods.length) return { newBase: true };
      const pre = missOf("Prefix").length, suf = missOf("Suffix").length;
      let omens: OmenId[] = [];
      if (useOmens && (pre === 0) !== (suf === 0)) omens = [pre ? "sinistralCoronation" : "dextralCoronation"];
      const type = omens.length ? (pre ? "Prefix" : "Suffix") : undefined;
      return tryAction({ currency: "regal", tier: tierFor("regal", type ? missOf(type) : miss), omens });
    }
    // Rare
    // A Perfect Essence puts a wanted affix in place of an unwanted one
    const perfect = essences ? this.essenceFor(miss, true) : undefined;
    if (perfect && junk.length > 0) {
      const m = ctx.index.get(perfect.modId)!;
      const full = have[m.type] >= lim[m.type];
      const junkOf = (t: "Prefix" | "Suffix") => junk.some((x) => ctx.index.get(x.id)?.type === t);
      let omens: OmenId[] = [];
      if (useOmens) {
        const t = full ? m.type : junkOf(m.type) ? m.type : junkOf("Prefix") ? "Prefix" : "Suffix";
        if (junkOf(t)) omens = [t === "Prefix" ? "sinistralCrystallisation" : "dextralCrystallisation"];
      }
      const a: Action = { currency: "essence", essence: perfect.name, omens };
      if (!cannotUse(ctx, item, a)) return { action: a };
    }
    const room = (t: "Prefix" | "Suffix") => have[t] < lim[t] && missOf(t).length > 0;
    if (room("Prefix") || room("Suffix")) {
      let omens: OmenId[] = [];
      let type: "Prefix" | "Suffix" | undefined;
      if (useOmens) {
        // Aim at the kind still needed when the other one has nothing left to find or no room
        const pOk = room("Prefix"), sOk = room("Suffix");
        const pFree = have.Prefix < lim.Prefix, sFree = have.Suffix < lim.Suffix;
        if (pOk && (!sOk || !sFree)) type = "Prefix";
        else if (sOk && (!pOk || !pFree)) type = "Suffix";
        else if (pOk && sOk && pFree && sFree) type = undefined;
        if (type) omens = [type === "Prefix" ? "sinistralExalt" : "dextralExalt"];
      }
      return tryAction({ currency: "exalt", tier: tierFor("exalt", type ? missOf(type) : miss), omens });
    }
    // No room where an affix is missing: when only one is missing, take away an unwanted one there (an annulment
    // can also hit a wanted affix); further away, a new base costs less
    if (miss.length > 1) return { newBase: true };
    const blocked = (["Prefix", "Suffix"] as const).find((t) => missOf(t).length > 0 && junk.some((m) => ctx.index.get(m.id)?.type === t));
    if (!blocked) return { newBase: true };
    const omens: OmenId[] = useOmens ? [blocked === "Prefix" ? "sinistralAnnul" : "dextralAnnul"] : [];
    return tryAction({ currency: "annul", omens });
  }
}

export const METHODS: { id: MethodId; name: string }[] = [
  { id: "transRegalExalt", name: "Transmute, Regal and Exalt" },
  { id: "omens", name: "Exalt with omens" },
  { id: "omensGreater", name: "Omens and Greater orbs" },
  { id: "omensPerfect", name: "Omens and Perfect orbs" },
  { id: "alchChaos", name: "Alchemy and Chaos" },
  { id: "essence", name: "Essences, then Exalt" },
  { id: "essenceOmens", name: "Essences with omens" },
];

function describe(p: Planner, id: MethodId): string[] {
  const all = p.input.targets;
  const tierWord = (c: CurrencyId) => {
    const cap: OrbTier = id === "omensPerfect" ? "perfect" : id === "omensGreater" ? "greater" : "normal";
    const t = p.bestTier(c, all, cap);
    return t === "perfect" ? "Perfect " : t === "greater" ? "Greater " : "";
  };
  if (id === "alchChaos")
    return [
      "Orb of Alchemy on a fresh base.",
      "Chaos Orb until every wanted affix is on the item; an Exalted Orb when all affixes are wanted and there is room.",
    ];
  if (id === "essence" || id === "essenceOmens") {
    const omen = id === "essenceOmens";
    const magic = p.essenceFor(all, false);
    const perfect = p.essenceFor(all, true);
    const text = (e: PoolEssence) => p.ctx.index.get(e.modId)?.lines.join(" / ") ?? "";
    return [
      "Orb of Transmutation, then Orb of Augmentation on a fresh base.",
      magic ? `${magic.name} (adds "${text(magic)}"): the item becomes rare.` : "Regal Orb.",
      `Exalted Orb while a wanted affix is missing${omen ? ", with Omen of Sinistral or Dextral Exaltation" : ""}.`,
      perfect
        ? `${perfect.name} (adds "${text(perfect)}" in place of an affix${omen ? ", with Omen of Sinistral or Dextral Crystallisation to choose prefix or suffix" : ""}) when it is still missing.`
        : `No room left and one affix missing: Orb of Annulment${omen ? " with an annulment omen" : ""}, then exalt again.`,
    ];
  }
  const omen = id !== "transRegalExalt";
  return [
    `${tierWord("transmute")}Orb of Transmutation, then ${tierWord("augment")}Orb of Augmentation on a fresh base. Nothing wanted: start again on a new base.`,
    `${tierWord("regal")}Regal Orb${omen ? " (with Omen of Sinistral or Dextral Coronation when only prefixes or only suffixes are missing)" : ""}.`,
    `${tierWord("exalt")}Exalted Orb while a wanted affix is missing${omen ? ", with Omen of Sinistral or Dextral Exaltation to aim at prefixes or suffixes" : ""}.`,
    `No room left and one affix missing: Orb of Annulment${omen ? " with Omen of Sinistral or Dextral Annulment" : ""} on an unwanted affix, then exalt again. More missing: start again on a new base.`,
  ];
}

export interface Run {
  ok: boolean;
  /** Steps on the last base, for showing one run in the simulator */
  log: { action: Action; before: SimItem; after: SimItem; note: string }[];
  uses: Map<string, number>;
  actions: number;
  bases: number;
}

export function runOnce(p: Planner, id: MethodId, keepLog = false): Run {
  let item: SimItem = { rarity: "NORMAL", mods: [] };
  const uses = new Map<string, number>();
  let log: Run["log"] = [];
  let actions = 0;
  let bases = 1;
  while (actions < MAX_ACTIONS) {
    const s = p.next(id, item);
    if ("done" in s) return { ok: true, log, uses, actions, bases };
    if ("stuck" in s) break;
    if ("newBase" in s) {
      item = { rarity: "NORMAL", mods: [] };
      bases++;
      log = [];
      actions++;
      continue;
    }
    const r = apply(p.ctx, item, s.action);
    actions++;
    if (!r.ok) {
      item = { rarity: "NORMAL", mods: [] };
      bases++;
      log = [];
      continue;
    }
    const k = actionKey(s.action);
    uses.set(k, (uses.get(k) ?? 0) + 1);
    for (const o of s.action.omens ?? []) uses.set(omenById(o).name, (uses.get(omenById(o).name) ?? 0) + 1);
    if (keepLog) log.push({ action: s.action, before: item, after: r.item, note: r.note });
    item = r.item;
  }
  return { ok: false, log, uses, actions, bases };
}

/** Why the targets cannot all be on one item (null when they can). */
export function impossible(pool: CraftPool, ilvl: number, targets: Target[]): string | null {
  const n = { Prefix: 0, Suffix: 0 };
  for (const t of targets) {
    const mods = pool.mods.filter((m) => m.fam === t.fam);
    if (!mods.length) return "A wanted affix is not on this base";
    n[mods[0].type]++;
    if (!mods.some((m) => m.tier <= t.maxTier && (m.level <= ilvl || m.essenceOnly || m.desecratedOnly))) return `"${mods[0].label}" at tier ${t.maxTier} or better needs a higher item level`;
  }
  if (n.Prefix > pool.prefixLimit) return `${n.Prefix} prefixes wanted: an item holds ${pool.prefixLimit}`;
  if (n.Suffix > pool.suffixLimit) return `${n.Suffix} suffixes wanted: an item holds ${pool.suffixLimit}`;
  return null;
}

export function plan(input: PlanInput, onProgress?: (done: number) => void): MethodResult[] {
  const p = new Planner(input, Math.random);
  const out: MethodResult[] = [];
  let doneAll = 0;
  // A wanted affix only an essence gives never rolls: methods without essences cannot make the item
  const essenceNeeded = input.targets.some(
    (t) => !input.pool.mods.some((m) => m.fam === t.fam && m.weight > 0 && m.tier <= t.maxTier && m.level <= input.ilvl),
  );
  // Desecration is not played by the simulation yet: the guide covers it
  if (input.targets.some((t) => input.pool.mods.some((m) => m.fam === t.fam && m.desecratedOnly))) return out;
  for (const m of METHODS) {
    const isEssence = m.id === "essence" || m.id === "essenceOmens";
    // Essence methods only when an essence gives one of the wanted affixes
    if (isEssence && !p.hasEssences()) continue;
    if (!isEssence && essenceNeeded) continue;
    const total = new Map<string, number>();
    let successes = 0, actions = 0, bases = 0;
    const costs: number[] = [];
    const wins: MethodResult["wins"] = [];
    const unpriced = new Set<string>();
    let spent = 0;
    const t0 = Date.now();
    let runs = 0;
    for (let i = 0; i < input.runs; i++) {
      // A method that takes far too many orbs stops early: its average is already clear
      if (i >= 50 && Date.now() - t0 > (input.budgetMs ?? 2500)) break;
      runs++;
      const r = runOnce(p, m.id);
      let cost = r.bases * input.baseCost;
      for (const [k, v] of r.uses) {
        total.set(k, (total.get(k) ?? 0) + v);
        const price = input.prices[k];
        if (price === undefined) unpriced.add(k);
        else cost += price * v;
      }
      spent += cost;
      actions += r.actions;
      bases += r.bases;
      if (r.ok) {
        successes++;
        costs.push(cost);
        wins.push({ uses: Object.fromEntries(r.uses), bases: r.bases });
      }
      doneAll++;
      if (onProgress && doneAll % 200 === 0) onProgress(doneAll);
    }
    const per = Math.max(1, successes);
    const avgUses: Record<string, number> = {};
    for (const [k, v] of total) avgUses[k] = v / per;
    out.push({ id: m.id, name: m.name, steps: describe(p, m.id), runs, successes, avgUses, avgActions: actions / per, avgBases: bases / per, avgCost: spent / per, costs: costs.sort((a, b) => a - b), unpriced: [...unpriced], wins });
  }
  return out;
}

export function newPlanner(input: PlanInput) {
  return new Planner(input, Math.random);
}
export type { Planner };

/** Cost in Exalted Orbs of what a run used. */
export function costOf(uses: Record<string, number>, bases: number, prices: Record<string, number>, baseCost: number) {
  let ex = bases * baseCost;
  for (const [k, v] of Object.entries(uses)) ex += (prices[k] ?? 0) * v;
  return ex;
}

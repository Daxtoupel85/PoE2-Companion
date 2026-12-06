// Craft guide, step by step (like a crafting site's "how to"): for each wanted affix, the currency (and omen) that
// adds it most surely, the chance per try and how many tries it takes on average, with what to do on a miss.
// Chances come from the estimated affix weights (see S.craftPool).
import type { CraftPool, PoolEssence, PoolMod } from "../api";
import { boneKind, currencyById, type OrbTier } from "./sim";
import type { Target } from "./plan";

type Kind = "Prefix" | "Suffix";

export interface GuideUse {
  name: string;
  count: number;
}
export interface GuideStep {
  /** What the step does ("Add #% increased Cast Speed (T3 or better)") */
  title: string;
  /** Currencies for one try */
  perTry: string[];
  /** Chance that one try gives the affix (1 = guaranteed) */
  chance: number;
  /** Average number of tries */
  tries: number;
  /** What happens on a miss and how to fix it */
  miss?: string;
  /** Average currencies for the whole step (tries and fixes) */
  uses: GuideUse[];
  note?: string;
}
export interface Guide {
  steps: GuideStep[];
  total: GuideUse[];
  warnings: string[];
  /** Advanced techniques that fit this craft (patch 0.5, see docs/crafting-poe2.md) */
  tips: string[];
}

const ORB_TIERS: OrbTier[] = ["normal", "greater", "perfect"];
const tierName = (t: OrbTier, base: string) => (t === "greater" ? "Greater " : t === "perfect" ? "Perfect " : "") + base;
const kindWord = (k: Kind) => (k === "Prefix" ? "prefix" : "suffix");

interface State {
  rarity: "NORMAL" | "MAGIC" | "RARE";
  good: PoolMod[];
  junk: Record<Kind, number>;
}

export function buildGuide(pool: CraftPool, ilvl: number, targets: Target[], prices: Record<string, number>): Guide {
  const warnings: string[] = [];
  const steps: GuideStep[] = [];
  const byFam = new Map<string, PoolMod[]>();
  for (const m of pool.mods) {
    if (!byFam.has(m.fam)) byFam.set(m.fam, []);
    byFam.get(m.fam)!.push(m);
  }
  const index = new Map(pool.mods.map((m) => [m.id, m]));
  const lim = { Prefix: pool.prefixLimit, Suffix: pool.suffixLimit };
  const accepted = (t: Target) => (byFam.get(t.fam) ?? []).filter((m) => m.tier <= t.maxTier && (m.level <= ilvl || m.essenceOnly));
  // Affixes only a bone gives (Well of Souls): one desecrated affix per item, done last in a slot kept for it
  const isDesec = (t: Target) => accepted(t).length > 0 && accepted(t).every((m) => m.desecratedOnly);
  const kindOf = (t: Target) => byFam.get(t.fam)?.[0]?.type ?? "Prefix";
  const label = (t: Target) => {
    const mods = byFam.get(t.fam) ?? [];
    const open = mods.filter((m) => m.level <= ilvl || m.essenceOnly);
    const worst = open.length ? open[open.length - 1].tier : 1;
    const tierText = t.maxTier >= worst ? "" : t.maxTier === 1 ? " (T1)" : ` (T${t.maxTier} or better)`;
    return `${mods[0]?.label ?? t.fam}${tierText}`;
  };
  const price = (n: string) => prices[n];

  // Chance that a random affix (weights, level window, kind) is one of `want`
  const chance = (st: State, want: PoolMod[], kind: Kind | undefined, minLevel: number) => {
    const groups = new Set(st.good.map((m) => m.group));
    const full = (k: Kind) => st.good.filter((m) => m.type === k).length + st.junk[k] >= lim[k];
    let total = 0;
    for (const m of pool.mods) {
      if (m.weight <= 0 || m.level > ilvl || m.level < minLevel || groups.has(m.group)) continue;
      if (kind ? m.type !== kind : full(m.type)) continue;
      total += m.weight;
    }
    const hit = want.filter((m) => m.weight > 0 && m.level <= ilvl && m.level >= minLevel).reduce((s, m) => s + m.weight, 0);
    return total > 0 ? hit / total : 0;
  };
  const count = (st: State, k: Kind) => st.good.filter((m) => m.type === k).length + st.junk[k];

  const essenceFor = (t: Target, rare: boolean): PoolEssence | undefined => {
    const ok = new Set(accepted(t).map((m) => m.id));
    const list = pool.essences.filter((e) => e.rare === rare && ok.has(e.modId));
    // The cheapest known, else the lowest level one
    list.sort((a, b) => (price(a.name) ?? 1e12 + a.level) - (price(b.name) ?? 1e12 + b.level));
    return list[0];
  };

  const missing = targets.slice();
  const st: State = { rarity: "NORMAL", good: [], junk: { Prefix: 0, Suffix: 0 } };
  const done = (t: Target) => {
    missing.splice(missing.indexOf(t), 1);
    const m = accepted(t)[0];
    if (m) st.good.push(m);
  };

  // 1. Start: Transmutation, then an essence for a wanted affix if there is one (sure), else a Regal Orb
  // Only one essence can make the magic item rare: kept for the wanted affix hardest to get at random
  // One essence per item (one crafted affix since patch 0.5). An affix only a Perfect Essence gives takes that slot;
  // else the magic-item essence goes to the wanted affix hardest to get at random.
  const onlyEssence = missing.filter((t) => !isDesec(t) && accepted(t).every((m) => m.weight <= 0));
  if (onlyEssence.length > 1) warnings.push("Two wanted affixes only come from essences: an item holds one essence affix (patch 0.5).");
  // The essence slot goes to the wanted affix hardest to get at random among those an essence gives (magic-item
  // essence or Perfect Essence on the rare). Ex: "+4 to Level of all Spell Skills" (0.3% per Exalt) takes the
  // Perfect Essence of Sorcery (+5, sure) rather than spell damage, which Exalts find far more often.
  const reserved =
    onlyEssence[0] ??
    missing
      .filter((t) => !isDesec(t) && (essenceFor(t, false) || essenceFor(t, true)))
      .map((t) => ({ t, p: chance(st, accepted(t), undefined, 0) }))
      .sort((a, b) => a.p - b.p)[0]?.t;
  const magicEss = reserved && essenceFor(reserved, false);
  const firstEss = magicEss ? { t: reserved, e: magicEss } : undefined;
  let essenceUsed = false;
  {
    // The Transmutation affix: wanted by luck, else one unwanted affix of the likeliest kind
    const anyWanted = missing.flatMap(accepted);
    const p = chance(st, anyWanted, undefined, 0);
    const pre = pool.mods.filter((m) => m.weight > 0 && m.level <= ilvl && m.type === "Prefix").reduce((s, m) => s + m.weight, 0);
    const suf = pool.mods.filter((m) => m.weight > 0 && m.level <= ilvl && m.type === "Suffix").reduce((s, m) => s + m.weight, 0);
    // Room for the wanted ones: the unwanted affix goes where fewer are wanted
    const wantPre = missing.filter((t) => kindOf(t) === "Prefix").length;
    const wantSuf = missing.length - wantPre;
    const junkKind: Kind = lim.Prefix - wantPre > lim.Suffix - wantSuf ? "Prefix" : lim.Prefix - wantPre < lim.Suffix - wantSuf ? "Suffix" : pre >= suf ? "Prefix" : "Suffix";
    st.junk[junkKind] = 1;
    st.rarity = "MAGIC";
    steps.push({
      title: "Make the base magic",
      perTry: ["Orb of Transmutation"],
      chance: 1,
      tries: 1,
      uses: [{ name: "Orb of Transmutation", count: 1 }],
      note: `It adds one random affix (${(p * 100).toFixed(1)}% chance it is already a wanted one). Counted below as one unwanted ${kindWord(junkKind)}.`,
    });
  }
  if (firstEss) {
    const m = index.get(firstEss.e!.modId)!;
    steps.push({
      title: `Add ${label(firstEss.t)}`,
      perTry: [firstEss.e!.name],
      chance: 1,
      tries: 1,
      uses: [{ name: firstEss.e!.name, count: 1 }],
      note: `Guaranteed: "${m.lines.join(" / ")}". The item becomes rare.`,
    });
    st.rarity = "RARE";
    essenceUsed = true;
    done(firstEss.t);
  } else {
    // No essence for a wanted affix: a Regal Orb makes it rare with one more random affix
    const p = chance(st, missing.flatMap(accepted), undefined, 0);
    const k: Kind = lim.Prefix - count(st, "Prefix") - missing.filter((t) => kindOf(t) === "Prefix").length >= lim.Suffix - count(st, "Suffix") - missing.filter((t) => kindOf(t) === "Suffix").length ? "Prefix" : "Suffix";
    st.junk[k]++;
    st.rarity = "RARE";
    steps.push({
      title: "Make it rare",
      perTry: ["Orb of Augmentation", "Regal Orb"],
      chance: 1,
      tries: 1,
      uses: [
        { name: "Orb of Augmentation", count: 1 },
        { name: "Regal Orb", count: 1 },
      ],
      note: `Two more random affixes (each about ${(p * 100).toFixed(1)}% to be a wanted one). Counted below as unwanted.`,
    });
    st.junk[k === "Prefix" ? "Suffix" : "Prefix"]++;
  }

  // 2. Each remaining wanted affix: hardest first while the item holds few wanted ones (a miss fix risks less)
  const plans = () =>
    missing.filter((t) => !isDesec(t)).map((t) => {
      const kind = kindOf(t);
      const want = accepted(t);
      const options: { perTry: string[]; p: number; cost: number; essence?: PoolEssence; kind?: Kind }[] = [];
      const perfect = st.rarity === "RARE" && !essenceUsed && (!reserved || reserved === t) ? essenceFor(t, true) : undefined;
      if (perfect) {
        // The essence first takes an affix away: aim the omen at the kind holding an unwanted one
        const other: Kind = kind === "Prefix" ? "Suffix" : "Prefix";
        const full = count(st, kind) >= lim[kind];
        const aim: Kind | undefined = st.junk[kind] > 0 || full ? kind : st.junk[other] > 0 ? other : undefined;
        const omen = aim && (aim === "Prefix" ? "Omen of Sinistral Crystallisation" : "Omen of Dextral Crystallisation");
        const perTry = omen ? [perfect.name, omen] : [perfect.name];
        options.push({ perTry, p: 1, cost: perTry.reduce((s, n) => s + (price(n) ?? 0), 0), essence: perfect, kind: aim });
      }
      const minAccepted = Math.min(...want.filter((m) => m.weight > 0).map((m) => m.level));
      for (const ot of ORB_TIERS) {
        const base = "Exalted Orb";
        const cur = currencyById("exalt");
        const minLevel = ot === "normal" ? 0 : cur.tiers![ot];
        if (minLevel > minAccepted) continue;
        for (const useOmen of [false, true]) {
          if (useOmen && count(st, kind) >= lim[kind]) continue;
          const omen = kind === "Prefix" ? "Omen of Sinistral Exaltation" : "Omen of Dextral Exaltation";
          const p = chance(st, want, useOmen ? kind : undefined, minLevel);
          if (p <= 0) continue;
          const perTry = useOmen ? [tierName(ot, base), omen] : [tierName(ot, base)];
          const each = perTry.reduce((s, n) => s + (price(n) ?? NaN), 0);
          options.push({ perTry, p, cost: Number.isNaN(each) ? NaN : each / p, kind: useOmen ? kind : undefined });
        }
      }
      // Cheapest per success when prices are known, else the surest
      options.sort((a, b) => (Number.isNaN(a.cost) || Number.isNaN(b.cost) ? b.p - a.p : a.cost - b.cost || b.p - a.p));
      return { t, kind, best: options[0] };
    });

  let guard = 0;
  while (missing.some((t) => !isDesec(t)) && guard++ < 20) {
    const ps = plans();
    const impossible = ps.find((x) => !x.best);
    if (impossible) {
      warnings.push(`No currency can add ${label(impossible.t)} here (item level or tiers too high).`);
      missing.splice(missing.indexOf(impossible.t), 1);
      continue;
    }
    // Guaranteed ones first, then the hardest
    ps.sort((a, b) => (b.best!.p === 1 ? 1 : 0) - (a.best!.p === 1 ? 1 : 0) || a.best!.p - b.best!.p);
    const { t, kind, best } = ps[0];
    const o = best!;
    const tries = 1 / o.p;
    const uses: GuideUse[] = o.perTry.map((n) => ({ name: n, count: tries }));
    let miss: string | undefined;
    if (o.essence) {
      const m = index.get(o.essence.modId)!;
      const aim = o.kind;
      const holders = aim ? count(st, aim) : count(st, "Prefix") + count(st, "Suffix");
      const junkN = aim ? st.junk[aim] : st.junk.Prefix + st.junk.Suffix;
      const what = aim ? kindWord(aim) : "affix";
      miss =
        junkN === 0
          ? `It first takes away a random ${what}: a wanted one is lost and must be made again.`
          : junkN >= holders
            ? `It first takes away a random ${what}: here only unwanted ones, nothing is lost.`
            : `It first takes away a random ${what}${aim ? " (the omen keeps it to " + what + "es)" : ""}: the unwanted one ${junkN} time${junkN > 1 ? "s" : ""} in ${holders}, otherwise a wanted one is lost and must be made again.`;
      if (aim && st.junk[aim] > 0) st.junk[aim]--;
      else if (!aim && st.junk.Prefix + st.junk.Suffix > 0) st.junk[st.junk.Prefix > 0 ? "Prefix" : "Suffix"]--;
      essenceUsed = true;
      steps.push({ title: `Add ${label(t)}`, perTry: o.perTry, chance: 1, tries: 1, uses, miss, note: `Guaranteed: "${m.lines.join(" / ")}". It is the item's one essence affix.` });
      done(t);
      if (st.rarity !== "RARE") st.rarity = "RARE";
      continue;
    }
    // A miss adds an unwanted affix of the aimed kind (or a random one): free slots take it, then it must go
    const misses = tries - 1;
    const missKind: Kind = o.kind ?? kind;
    const remainingOfKind = missing.filter((x) => kindOf(x) === missKind && x !== t).length + (missKind === kind ? 1 : 0);
    const spare = Math.max(0, lim[missKind] - count(st, missKind) - remainingOfKind);
    const toFix = Math.max(0, misses - spare);
    if (misses > 0.05) {
      const annulOmen = missKind === "Prefix" ? "Omen of Sinistral Annulment" : "Omen of Dextral Annulment";
      const holdersKind = count(st, missKind) + 1;
      const holdersAll = count(st, "Prefix") + count(st, "Suffix") + 1;
      // With the omen it only picks among that kind (surer); without it is cheaper per orb: keep the cheaper per removal
      const annul = price("Orb of Annulment"), omenPrice = price(annulOmen);
      const withOmen = annul !== undefined && omenPrice !== undefined ? (annul + omenPrice) * holdersKind < annul * holdersAll : false;
      const holders = withOmen ? holdersKind : holdersAll;
      if (toFix > 0.05) {
        uses.push({ name: "Orb of Annulment", count: toFix * holders });
        if (withOmen) uses.push({ name: annulOmen, count: toFix * holders });
        const how = withOmen ? `Orb of Annulment + ${annulOmen}` : "Orb of Annulment";
        miss = `About ${misses.toFixed(misses < 10 ? 1 : 0)} misses. ${spare ? `The first ${spare} can stay in a free ${kindWord(missKind)} slot; after that, r` : "R"}emove each one with ${how}: it takes the unwanted one 1 time in ${holders} (else a wanted affix is lost and must be made again).`;
      } else {
        miss = `About ${misses.toFixed(misses < 10 ? 1 : 0)} misses: they stay in free ${kindWord(missKind)} slots, nothing to remove.`;
      }
      st.junk[missKind] += Math.min(spare, Math.round(misses));
    }
    steps.push({ title: `Add ${label(t)}`, perTry: o.perTry, chance: o.p, tries, uses, miss });
    done(t);
    st.rarity = "RARE";
  }

  // Desecration last: bone + omens, then pick at the Well of Souls
  const desec = missing.filter(isDesec);
  if (desec.length > 1) warnings.push("Two wanted affixes only come from bones: an item holds one desecrated affix.");
  const kindBone = boneKind(pool.type);
  if (desec.length && !kindBone) warnings.push("Bones do not work on this item: its desecrated affixes cannot be made.");
  if (desec.length && kindBone) {
    const t = desec[0];
    const m = accepted(t)[0];
    const kind = m.type;
    const ancient = m.level >= 40;
    const bone = `${ancient ? "Ancient" : "Preserved"} ${kindBone}`;
    const lordOmen =
      m.lord && (kindBone === "Jawbone" || kindBone === "Collarbone")
        ? { Ulaman: "Omen of the Sovereign", Amanamu: "Omen of the Liege", Kurgal: "Omen of the Blackblooded" }[m.lord]
        : undefined;
    const minLevel = ancient ? 40 : 0;
    const offered = pool.mods.filter(
      (x) => x.desecratedOnly && x.type === kind && x.level <= ilvl && x.level >= minLevel && (!lordOmen || x.lord === m.lord),
    ).length;
    // One option is a lord's affix (the omen picks the lord); Abyssal Echoes gives a second set of options
    const q = offered > 0 ? 1 / offered : 0;
    const p = 1 - (1 - q) ** 2;
    const necro = kind === "Prefix" ? "Omen of Sinistral Necromancy" : "Omen of Dextral Necromancy";
    const perTry = [bone, necro, ...(lordOmen ? [lordOmen] : []), "Omen of Abyssal Echoes"];
    if (p <= 0 || (!lordOmen && ilvl < 65)) {
      warnings.push(`${label(t)}: lords' affixes are offered on items of level 65 or more.`);
    } else {
      const tries = 1 / p;
      const uses: GuideUse[] = perTry.map((n) => ({ name: n, count: tries }));
      if (tries > 1.05) uses.push({ name: "Omen of Light", count: tries - 1 }, { name: "Orb of Annulment", count: tries - 1 });
      const full = count(st, kind) >= lim[kind];
      steps.push({
        title: `Add ${label(t)} (desecrated${m.lord ? `, ${m.lord}` : ""})`,
        perTry,
        chance: p,
        tries,
        uses,
        note: `Leave a ${kindWord(kind)} free for it${full ? " (the bone would otherwise replace a random one)" : ""}. Reveal at the Well of Souls and keep it if offered; Abyssal Echoes lets you reroll the 3 choices once. ${offered} ${m.lord ?? "lord"} ${kindWord(kind)}es can be offered here.`,
        miss: tries > 1.05 ? "Not offered: Omen of Light + Orb of Annulment remove only the desecrated affix, then desecrate again." : undefined,
      });
      done(t);
    }
  }
  for (const t of desec.slice(1)) missing.splice(missing.indexOf(t), 1);

  const total = new Map<string, number>();
  for (const s of steps) for (const u of s.uses) total.set(u.name, (total.get(u.name) ?? 0) + u.count);

  // Advanced options that fit this craft (patch 0.5)
  const tips: string[] = [];
  const risky = steps.find((s) => s.perTry.some((n) => /^(Perfect|Corrupted) Essence|Essence of (the Abyss|Hysteria|Delirium|Horror|Insanity|the Breach)/.test(n)) && s.miss && !s.miss.includes("nothing is lost"));
  if (risky)
    tips.push(
      `Protect a wanted affix before "${risky.title}": with 4 or more affixes, a Fracturing Orb locks one at random (1 chance in the number of affixes). A locked affix can never be taken away, so the essence's omen has fewer targets.`,
    );
  if (steps.some((s) => s.uses.some((u) => u.name === "Orb of Annulment")))
    tips.push(
      "To remove a miss, Omen of Whittling + Chaos Orb replaces the affix with the lowest required level (check the highlighted one in game): it removes and adds in one go. Omen of Sinistral/Dextral Erasure + Chaos does the same on one side.",
    );
  if (steps.some((s) => s.tries > 20))
    tips.push(
      "Many tries on one affix: buying a magic or rare base that already has it (or a base with it fractured) and finishing it is often cheaper.",
    );
  const free = lim.Prefix + lim.Suffix - targets.length;
  if (free > 0 && !desec.length)
    tips.push(
      `${free} slot${free > 1 ? "s stay" : " stays"} free for an unwanted affix: one can take a desecrated affix (bone of the item's kind + Omen of Sinistral/Dextral Necromancy, Omen of Abyssal Echoes before revealing it at the Well of Souls, pick 1 of 3).`,
    );
  if (/Ring|Amulet/.test(pool.type))
    tips.push("Rings and amulets: 20% catalyst quality of the wanted type + Omen of Catalysing Exaltation makes that type likelier on the next Exalted Orb (its strength is not published).");
  if (ilvl < 81) tips.push(`Item level ${ilvl}: the best tiers of many affixes need item level 81–82.`);
  tips.push("Divine Orb only once the affixes are final; Vaal Orb or Omen of Sanctification at the very end.");

  return { steps, total: [...total.entries()].map(([name, c]) => ({ name, count: c })), warnings, tips };
}

export type { PoolEssence };

// Craft simulator: pick a base, use currencies and omens on it and watch the item change, with the chance of each
// affix on the next orb. The rules run in the interface (craft/sim.ts); the engine gives the affixes a base can roll
// and shows the item against what the build wears. Affix weights are estimates (PoE2 does not publish them).
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt } from "../hooks";
import { TipLines } from "../components/hovertip";
import { openItemEditor } from "../components/ItemEditor";
import { WEAPONS } from "../components/AiCraftPanel";
import { CraftPlanPanel, usePrices } from "../components/CraftPlanPanel";
import type { Target } from "../craft/plan";
import { takeHandoff, takeRecraft, type CraftHandoff, type RecraftHandoff } from "../craft/handoff";
import { fitsSlot, slotName } from "../itemTypes";
import {
  CURRENCIES,
  OMENS,
  OMEN_ART,
  BONE_TIERS,
  FREE_STEPS,
  boneKind,
  isHidden,
  actionName,
  apply,
  cannotUse,
  counts,
  currencyById,
  indexPool,
  nextChances,
  omenById,
  omenClashes,
  rolledLine,
  type Action,
  type Ctx,
  type CurrencyId,
  type OmenId,
  type OrbTier,
  type SimItem,
  type SimMod,
} from "../craft/sim";

const CDN = "https://cdn.poe2db.tw/image/";
const EMPTY: SimItem = { rarity: "NORMAL", mods: [] };

interface Step {
  action: Action;
  before: SimItem;
  after: SimItem;
  note: string;
}
/** A build item loaded in the simulator: compared with the slot it is worn in, its quality and runes kept. */
interface Recraft {
  itemId: number;
  /** The item's base and its list in the base picker (a base PoB hides, as unique bases, is added to it) */
  base: string;
  listType?: string;
  baseLevel?: number;
  slot?: string;
  name: string;
  /** The item as it was loaded ("Back to my item") */
  original: SimItem;
  /** Lines no affix of the base explains: left out */
  unknown: string[];
}
interface Saved {
  type: string;
  base: string;
  ilvl: number;
  item: SimItem;
  steps: Step[];
  targets: Target[];
  recraft: Recraft | null;
  /** Slot the crafted item is compared with and added to (a tree socket from the Items tab…) */
  target?: string;
}
// Kept while the app runs: switching tabs does not lose the item in progress
let saved: Saved | null = null;

/** Where an affix comes from, for its colour (game colours: crafted light blue, desecrated green, fractured gold). */
function affixSource(
  m: SimMod,
): "fractured" | "essence" | "desecrated" | "hidden" | "rolled" {
  if (m.fractured) return "fractured";
  if (m.crafted) return "essence";
  if (m.desecrated) return isHidden(m.id) ? "hidden" : "desecrated";
  return "rolled";
}
const SOURCE_LABEL = {
  fractured: "Fractured",
  essence: "Essence",
  desecrated: "Desecrated",
  hidden: "Unrevealed",
} as const;
function SourceChip({
  kind,
  lord,
}: {
  kind: keyof typeof SOURCE_LABEL;
  lord?: string;
}) {
  return (
    <span className={`src-chip src-${kind}`}>
      {kind === "desecrated" && lord ? lord : SOURCE_LABEL[kind]}
    </span>
  );
}

export function CraftPage() {
  const store = useStore();
  const [bases, setBases] = useState<api.CraftBases | null>(null);
  const [type, setType] = useState(saved?.type ?? "Staff");
  const [base, setBase] = useState(saved?.base ?? "");
  const [ilvl, setIlvl] = useState(saved?.ilvl ?? 82);
  const [pool, setPool] = useState<api.CraftPool | null>(null);
  const [item, setItem] = useState<SimItem>(saved?.item ?? EMPTY);
  const [steps, setSteps] = useState<Step[]>(saved?.steps ?? []);
  const [tier, setTier] = useState<OrbTier>("normal");
  const [omens, setOmens] = useState<OmenId[]>([]);
  const [focus, setFocus] = useState<CurrencyId | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<api.CraftState | null>(null);
  const [filter, setFilter] = useState("");
  const [pf, setPf] = useState<PoolFilter>(NO_POOL_FILTER);
  const [targets, setTargets] = useState<Target[]>(saved?.targets ?? []);
  const pricing = usePrices();
  const prices = pricing.prices;
  const [essence, setEssence] = useState("");
  // Sent by the best craft (Droptimizer): base, item level and wanted affixes, then the estimate runs
  const [handoff, setHandoff] = useState<CraftHandoff | null>(() =>
    takeHandoff(),
  );
  const [fromAi, setFromAi] = useState<string | null>(null);
  // Recraft of an equipped item (Items tab): read from the engine, then put in the simulator once the base's pool is in
  const [recraft, setRecraft] = useState<Recraft | null>(saved?.recraft ?? null);
  const [target, setTarget] = useState<string | undefined>(saved?.target);
  const [source, setSource] = useState<(api.CraftSimSource & { itemId: number; slot?: string }) | null>(null);
  const loadRecraft = (r: RecraftHandoff | null) => {
    if (!r) return;
    api.craftSimFrom(r.itemId).then(
      (src) => {
        setSource({ ...src, itemId: r.itemId, slot: r.slot ?? src.slot });
        setBase(src.base);
        if (src.ilvl) setIlvl(src.ilvl);
        setTargets([]);
        setFromAi(null);
        setErr(null);
        setTab("sim");
      },
      (e) => setErr(String(e)),
    );
  };
  // Two views: the simulator (try currencies by hand) and the guide (pick the affixes, read how to craft them)
  const [tab, setTabState] = useState<"sim" | "guide">(() =>
    localStorage.getItem("craftView") === "guide" ? "guide" : "sim",
  );
  const setTab = (v: "sim" | "guide") => {
    setTabState(v);
    localStorage.setItem("craftView", v);
  };
  const [runSignal, setRunSignal] = useState(0);
  useEffect(() => {
    loadRecraft(takeRecraft());
    const f = () => {
      const h = takeHandoff();
      if (h) setHandoff(h);
      loadRecraft(takeRecraft());
    };
    window.addEventListener("studio:craft-handoff", f);
    return () => window.removeEventListener("studio:craft-handoff", f);
  }, []);

  useEffect(() => {
    saved = { type, base, ilvl, item, steps, targets, recraft, target };
  }, [type, base, ilvl, item, steps, targets, recraft, target]);

  useEffect(() => {
    api.craftBases().then(setBases, (e) => setErr(String(e)));
  }, []);
  const typeList = useMemo(() => {
    const all = bases?.types.map((t) => t.type) ?? [];
    return {
      weapons: all.filter((t) => WEAPONS.includes(t)),
      other: all.filter(
        (t) => !WEAPONS.includes(t) && !/^Fishing/.test(t),
      ),
    };
  }, [bases]);
  const listed = bases?.types.find((t) => t.type === type)?.bases ?? [];
  // Runeforged (Verisium): the base list shows the regular base, a yes / no box picks its Runeforged twin
  const plainBase = base.replace(/^Runeforged /, "");
  const runeforged = plainBase !== base;
  const canRuneforge = listed.some((b) => b.name === plainBase && b.runeforged);
  // The recrafted item's base, even one Path of Building leaves out of its lists
  const own = source ?? recraft;
  const baseList =
    own && own.listType === type && !listed.some((b) => b.name === own.base.replace(/^Runeforged /, ""))
      ? [...listed, { name: own.base, label: own.base, level: own.baseLevel ?? 0 }]
      : listed;
  useEffect(() => {
    // A recrafted item sets its own type and base
    if (source) return;
    if (baseList.length && !baseList.some((b) => b.name === base.replace(/^Runeforged /, "")))
      startOver([...baseList].sort((a, b) => b.level - a.level)[0].name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, bases]);

  useEffect(() => {
    if (!handoff || !bases) return;
    const t = bases.types.find((x) =>
      x.bases.some((b) => b.name === handoff.base.replace(/^Runeforged /, "")),
    );
    if (t) setType(t.type);
    setBase(handoff.base);
    setIlvl(handoff.ilvl);
    setTarget(handoff.slot);
    setItem(EMPTY);
    setSteps([]);
    setOmens([]);
    setErr(null);
  }, [handoff, bases]);
  useEffect(() => {
    if (!handoff || !pool || pool.base !== handoff.base) return;
    const ts: Target[] = [];
    for (const id of handoff.ids) {
      const m = pool.mods.find((x) => x.id === id);
      if (m && !ts.some((x) => x.fam === m.fam))
        ts.push({ fam: m.fam, maxTier: m.tier });
    }
    setTargets(ts);
    setHandoff(null);
    // A bare base (Items tab, "Craft" on a recommended base): straight to the simulator
    if (!handoff.ids.length) {
      setFromAi(null);
      setTab("sim");
      return;
    }
    setFromAi(handoff.from);
    setTab("guide");
    setRunSignal((n) => n + 1);
    window.setTimeout(
      () =>
        document
          .querySelector(".craft-plan")
          ?.scrollIntoView({ behavior: "smooth" }),
      100,
    );
  }, [handoff, pool]);

  // Affixes of the base
  useEffect(() => {
    if (!base) return;
    let alive = true;
    setPool(null);
    api.craftPool(base).then(
      (p) => alive && setPool(p),
      (e) => alive && setErr(String(e)),
    );
    return () => {
      alive = false;
    };
  }, [base]);

  const ctx: Ctx | null = useMemo(
    () => (pool ? { pool, index: indexPool(pool), ilvl } : null),
    [pool, ilvl],
  );

  // The item type follows the recrafted item's base
  useEffect(() => {
    if (!source || !bases) return;
    const t = source.listType ?? bases.types.find((x) => x.bases.some((b) => b.name === source.base.replace(/^Runeforged /, "")))?.type;
    if (t) setType(t);
  }, [source, bases]);
  // The recrafted item goes in once its base's affixes are known
  useEffect(() => {
    if (!source || !ctx || ctx.pool.base !== source.base) return;
    const mods: SimMod[] = [];
    const unknown = [...source.unknown];
    for (const m of source.mods) {
      if (!ctx.index.get(m.id)) {
        unknown.push(m.id);
        continue;
      }
      mods.push({ id: m.id, roll: m.range, fractured: m.fractured || undefined, crafted: m.crafted || undefined, desecrated: m.desecrated || undefined });
    }
    const loaded: SimItem = { rarity: source.rarity, mods, corrupted: source.corrupted || undefined };
    setItem(loaded);
    setSteps([]);
    setOmens([]);
    setRecraft({
      itemId: source.itemId,
      slot: source.slot,
      name: source.name,
      base: source.base,
      listType: source.listType,
      baseLevel: source.baseLevel,
      original: loaded,
      unknown,
    });
    setSource(null);
  }, [source, ctx]);

  // A slot asked for (tree socket…), as long as the item type still fits it
  const targetSlot = target && fitsSlot(type.replace(/:.*/, ""), target) ? target : undefined;
  // The item as the engine shows it, compared with the build's slot
  const evalId = useRef(0);
  useEffect(() => {
    if (!pool || !store.overview) return;
    const id = ++evalId.current;
    const t = window.setTimeout(() => {
      api
        .craftSimEval({
          base: pool.base,
          rarity: item.rarity,
          name: recraft?.name ?? "Simulated craft",
          slot: recraft?.slot ?? targetSlot,
          fromId: recraft?.itemId,
          mods: item.mods.map((m) => ({ id: m.id, range: m.roll, fractured: m.fractured || undefined, desecrated: (m.desecrated && !isHidden(m.id)) || undefined })),
          corrupted: item.corrupted,
        })
        .then(
          (s) => id === evalId.current && setView(s),
          (e) => id === evalId.current && setErr(String(e)),
        );
    }, 80);
    return () => window.clearTimeout(t);
  }, [pool, item, store.version, store.overview, recraft, targetSlot]);

  const startOver = (nextBase = base) => {
    setItem(EMPTY);
    setSteps([]);
    setOmens([]);
    setErr(null);
    setRecraft(null);
    if (nextBase !== base) {
      setBase(nextBase);
      setTargets([]);
      setFromAi(null);
    }
  };
  const toggleTarget = (fam: string, worst: number) =>
    setTargets((t) =>
      t.some((x) => x.fam === fam)
        ? t.filter((x) => x.fam !== fam)
        : [...t, { fam, maxTier: worst }],
    );
  // Another base: a new item
  const pickBase = (b: string) => startOver(b);

  const use = (currency: CurrencyId, extra?: Partial<Action>) => {
    if (!ctx) return;
    const c = currencyById(currency);
    const action: Action = {
      currency,
      tier: c.tiers ? tier : undefined,
      omens: omens.filter((o) => omenById(o).on === currency),
      essence: currency === "essence" ? essence : undefined,
      ...extra,
    };
    const r = apply(ctx, item, action);
    if (!r.ok) {
      setErr(r.why);
      return;
    }
    setErr(null);
    setSteps((s) => [
      ...s,
      { action, before: item, after: r.item, note: r.note },
    ]);
    setItem(r.item);
    // Omens are used up with the currency they change
    if (action.omens?.length)
      setOmens((o) => o.filter((x) => !action.omens!.includes(x)));
  };
  const undo = () => {
    const last = steps[steps.length - 1];
    if (!last) return;
    setSteps(steps.slice(0, -1));
    setItem(last.before);
    setErr(null);
  };
  const toggleOmen = (o: OmenId) =>
    setOmens((list) =>
      list.includes(o)
        ? list.filter((x) => x !== o)
        : [...list.filter((x) => !omenClashes(x, o)), o],
    );

  // Currency whose odds the affix list shows: the one under the mouse, else the natural next step
  const natural: CurrencyId =
    item.rarity === "NORMAL"
      ? "transmute"
      : item.rarity === "MAGIC"
        ? item.mods.length < 2
          ? "augment"
          : "regal"
        : "exalt";
  const shown = focus ?? natural;
  const chances = useMemo(() => {
    if (!ctx) return new Map<string, number>();
    const c = currencyById(shown);
    return nextChances(ctx, item, {
      currency: shown,
      tier: c.tiers ? tier : undefined,
      omens: omens.filter((o) => omenById(o).on === shown),
    });
  }, [ctx, item, shown, tier, omens]);

  // Currencies used so far
  const used = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of steps) {
      const n = actionName(s.action);
      if (!FREE_STEPS.includes(s.action.currency))
        m.set(n, (m.get(n) ?? 0) + 1);
      for (const o of s.action.omens ?? [])
        m.set(omenById(o).name, (m.get(omenById(o).name) ?? 0) + 1);
    }
    return [...m.entries()];
  }, [steps]);

  // Every affix family the base can roll at this item level, then the ones the filters leave
  const allFamilies = useMemo(() => {
    if (!pool) return [];
    const byFam = new Map<string, api.PoolMod[]>();
    for (const m of pool.mods) {
      if (!byFam.has(m.fam)) byFam.set(m.fam, []);
      byFam.get(m.fam)!.push(m);
    }
    return [...byFam.values()]
      .map((mods) => ({
        fam: mods[0].fam,
        label: mods[0].label,
        type: mods[0].type,
        mods,
        open: mods.filter((m) => m.level <= ilvl),
      }))
      .filter((f) => f.open.length > 0);
  }, [pool, ilvl]);
  const families = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return allFamilies
      .filter((f) => {
        if (pf.side !== "both" && f.type !== pf.side) return false;
        if (pf.src !== "all" && famSource(f.mods) !== pf.src) return false;
        if (pf.tags.length && !pf.tags.every((t) => f.mods.some((m) => m.tags.includes(t)))) return false;
        return (
          !q ||
          q.split(/\s+/).every(
            (w) =>
              f.label.toLowerCase().includes(w) ||
              f.mods.some((m) => m.tags.some((t) => t.includes(w)) || m.lines.some((l) => l.toLowerCase().includes(w))),
          )
        );
      });
  }, [allFamilies, filter, pf]);
  // Tags of the base's affixes, most common first (filter chips)
  const poolTags = useMemo(() => {
    const n = new Map<string, number>();
    // Internal tags (abyss lords' "…_mod") are left out
    for (const m of pool?.mods ?? []) for (const t of new Set(m.tags)) if (!t.endsWith("_mod")) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 16);
  }, [pool]);
  const wanted = new Set(targets.map((t) => t.fam));
  // Families and tiers an essence gives (marked "E" in the affix list)
  const essenceMods = new Map<string, string>();
  const essenceFams = new Map<string, string>();
  for (const e of pool?.essences ?? []) {
    const m = ctx?.index.get(e.modId);
    if (!m) continue;
    essenceMods.set(
      m.id,
      [essenceMods.get(m.id), e.name].filter(Boolean).join(", "),
    );
    essenceFams.set(
      m.fam,
      [essenceFams.get(m.fam), e.name].filter(Boolean).join(", "),
    );
  }
  const onItem = new Set(item.mods.map((m) => ctx?.index.get(m.id)?.fam));

  const slot = recraft?.slot ?? targetSlot ?? view?.primarySlot ?? pool?.slot;
  // Headline of the comparison: what the item does to the build's Full DPS and life
  const headline = useMemo(() => {
    const out: { text: string; color?: string }[] = [];
    for (const l of view?.lines ?? []) {
      const text = (l.segs ?? []).map((x) => x.t).join("");
      // "Full DPS" when the build uses it, else the main skill's total ("Total DPS inc. Ignite")
      if (/ (Full DPS|Total DPS[^(]*|Total Life) \(/.test(text))
        out.push({ text, color: l.segs?.find((x) => x.c)?.c });
    }
    return out;
  }, [view]);
  const addToBuild = async () => {
    if (!view) return;
    await store.mutate("Adding the crafted item…", () =>
      api.addItem(view.raw, slot),
    );
  };
  // Recraft: the worn item becomes the simulated one (same place in the build; Ctrl+Z undoes it)
  const replaceWorn = async () => {
    if (!view || !recraft) return;
    const ok = await store.mutate("Replacing your item…", () => api.addItem(view.raw, recraft.slot, recraft.itemId));
    if (ok) {
      setRecraft({ ...recraft, original: item });
      setSteps([]);
    }
  };

  const c = ctx ? counts(ctx, item) : { Prefix: 0, Suffix: 0 };
  const lim =
    item.rarity === "MAGIC"
      ? { Prefix: 1, Suffix: 1 }
      : item.rarity === "RARE"
        ? { Prefix: pool?.prefixLimit ?? 3, Suffix: pool?.suffixLimit ?? 3 }
        : { Prefix: 0, Suffix: 0 };

  return (
    <div className="page-inner craft-page">
      <div className="page-head">
        <div>
          <h1>Craft</h1>
          <p className="muted">
            {tab === "sim"
              ? "Use currencies and omens on a base and watch it change."
              : "Pick the affixes you want to see which currency or omen adds each one and how many tries to plan for."}{" "}
            Odds use estimated affix weights: PoE2 does not publish the real
            ones.
          </p>
        </div>
      </div>

      <div className="segmented" role="tablist" aria-label="Craft view">
        <button
          role="tab"
          aria-selected={tab === "sim"}
          className={tab === "sim" ? "active" : ""}
          onClick={() => setTab("sim")}
        >
          Simulator
        </button>
        <button
          role="tab"
          aria-selected={tab === "guide"}
          className={tab === "guide" ? "active" : ""}
          onClick={() => setTab("guide")}
        >
          Craft guide{targets.length ? ` (${targets.length})` : ""}
        </button>
      </div>

      <div className="craft-base card">
        <label className="field">
          <span>Item type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <optgroup label="Weapons and off-hands">
              {typeList.weapons.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </optgroup>
            <optgroup label="Other items">
              {typeList.other.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="field wide">
          <span>Base</span>
          <select value={plainBase} onChange={(e) => pickBase(runeforged && listed.some((b) => b.name === e.target.value && b.runeforged) ? `Runeforged ${e.target.value}` : e.target.value)}>
            {baseList.map((b) => (
              <option key={b.name} value={b.name}>
                {b.label || b.name}
                {b.level ? ` (level ${b.level})` : ""}
              </option>
            ))}
          </select>
        </label>
        {canRuneforge && (
          <label
            className="check runeforge-check"
            title="Verisium: the Runeforged version of this base has less Armour, Evasion and Energy Shield, and Runic Ward. Its affix pool is the engine's for that base."
          >
            <input type="checkbox" checked={runeforged} onChange={(e) => pickBase(e.target.checked ? `Runeforged ${plainBase}` : plainBase)} />
            <span>Runeforged</span>
          </label>
        )}
        <label className="field narrow">
          <span>Item level</span>
          <input
            type="number"
            min={1}
            max={100}
            value={ilvl}
            onChange={(e) =>
              setIlvl(Math.max(1, Math.min(100, Number(e.target.value) || 1)))
            }
          />
        </label>
        {tab === "sim" && (
          <button
            className="btn ghost"
            onClick={() => startOver()}
            disabled={!steps.length && item.rarity === "NORMAL"}
          >
            New item
          </button>
        )}
      </div>

      {err && <div className="banner warn">{err}</div>}

      {tab === "sim" && recraft && (
        <div className="banner craft-recraft">
          <div>
            <b>
              Recrafting your {recraft.name}
              {recraft.slot ? ` (${slotName(recraft.slot)})` : ""}
            </b>
            <p className="muted small">
              Craft freely: quality and runes stay, and the build only changes
              when you replace the item.
            </p>
            {recraft.unknown.length > 0 && (
              <details className="small">
                <summary className="warn-text">
                  {recraft.unknown.length === 1
                    ? "1 line is not an affix this base can roll: it is left out"
                    : `${recraft.unknown.length} lines are not affixes this base can roll: they are left out`}
                </summary>
                <ul className="craft-unknown">
                  {recraft.unknown.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="row gap">
            <button
              className="btn small"
              disabled={!steps.length && item === recraft.original}
              onClick={() => {
                setItem(recraft.original);
                setSteps([]);
                setErr(null);
              }}
            >
              Back to my item
            </button>
            <button className="btn small ghost" onClick={() => startOver()}>
              Stop recrafting
            </button>
          </div>
        </div>
      )}

      {tab === "sim" && (
        <div className="craft-grid">
          <section className="card craft-item">
            <div className={`craft-item-head r-${item.rarity.toLowerCase()}`}>
              <b>{item.rarity === "RARE" ? (recraft?.name ?? "Simulated craft") : base}</b>
              {item.rarity !== "NORMAL" && <span>{base}</span>}
              <small>
                {item.rarity.charAt(0) + item.rarity.slice(1).toLowerCase()}
                {item.corrupted && ", corrupted"}, item level {ilvl}
              </small>
            </div>
            {ctx &&
              (["Prefix", "Suffix"] as const).map((t) => (
                <div key={t} className="craft-affixes">
                  {item.mods
                    .filter((m) => ctx.index.get(m.id)?.type === t)
                    .map((m) => {
                      const p = ctx.index.get(m.id)!;
                      return (
                        <div
                          key={m.id}
                          className={`craft-affix src-${affixSource(m)}`}
                          title={`${p.affix ?? ""}, level ${p.level}, tier ${p.tier} of ${p.tiers}`}
                        >
                          <span
                            className={`tag ${t === "Prefix" ? "prefix" : "suffix"}`}
                          >
                            {t === "Prefix" ? "P" : "S"}
                          </span>
                          <span className="craft-affix-text">
                            {isHidden(m.id)
                              ? p.lines[0]
                              : p.lines
                                  .map((l) => rolledLine(l, m.roll))
                                  .join(" / ")}
                          </span>
                          {!isHidden(m.id) && !p.desecratedOnly && (
                            <span
                              className={`craft-tier t${Math.min(p.tier, 4)}`}
                            >
                              T{p.tier}
                            </span>
                          )}
                          {m.fractured && <SourceChip kind="fractured" />}
                          {m.crafted && <SourceChip kind="essence" />}
                          {m.desecrated && (
                            <SourceChip
                              kind={isHidden(m.id) ? "hidden" : "desecrated"}
                              lord={p.lord}
                            />
                          )}
                        </div>
                      );
                    })}
                  {Array.from(
                    { length: Math.max(0, lim[t] - c[t]) },
                    (_, i) => (
                      <div key={i} className="craft-affix empty">
                        <span
                          className={`tag ${t === "Prefix" ? "prefix" : "suffix"}`}
                        >
                          {t === "Prefix" ? "P" : "S"}
                        </span>
                        <span className="muted">Open {t.toLowerCase()}</span>
                      </div>
                    ),
                  )}
                </div>
              ))}
            {store.overview && headline.length > 0 && (
              <div className="craft-headline">
                {headline.map((h) => (
                  <span
                    key={h.text}
                    style={h.color ? { color: h.color } : undefined}
                  >
                    {h.text}
                  </span>
                ))}
              </div>
            )}
            {ctx && item.choices && (
              <div className="craft-well">
                <b>Well of Souls: keep one</b>
                {item.choices.map((id) => {
                  const m = ctx.index.get(id)!;
                  return (
                    <button
                      key={id}
                      className={`craft-well-choice ${m.desecratedOnly ? "src-desecrated" : ""}`}
                      onClick={() => use("choose", { pick: id, omens: [] })}
                    >
                      <span
                        className={`tag ${m.type === "Prefix" ? "prefix" : "suffix"}`}
                      >
                        {m.type === "Prefix" ? "P" : "S"}
                      </span>
                      <span className="craft-affix-text">
                        {m.lines.join(" / ")}
                      </span>
                      {m.desecratedOnly ? (
                        <SourceChip kind="desecrated" lord={m.lord} />
                      ) : (
                        <span className="small muted">T{m.tier}</span>
                      )}
                    </button>
                  );
                })}
                {item.echo && (
                  <button
                    className="btn ghost small"
                    onClick={() => use("reroll", { omens: [] })}
                  >
                    Reroll the choices (Omen of Abyssal Echoes)
                  </button>
                )}
              </div>
            )}
            {item.rarity === "NORMAL" && (
              <p className="muted small">
                {pool && pool.prefixLimit + pool.suffixLimit <= 2
                  ? "Start with an Orb of Transmutation: flasks and charms stay magic."
                  : "Start with an Orb of Transmutation or an Orb of Alchemy."}
              </p>
            )}
            <div className="row gap craft-actions">
              {recraft && (
                <button
                  className="btn primary"
                  disabled={!view || !store.overview}
                  onClick={() => void replaceWorn()}
                  title="The item you wear becomes this one (Ctrl+Z undoes it)"
                >
                  Replace my {recraft.slot ? slotName(recraft.slot) : "item"}
                </button>
              )}
              <button
                className={`btn ${recraft ? "ghost" : "primary"}`}
                disabled={!view || !store.overview || item.rarity === "NORMAL"}
                onClick={() => void addToBuild()}
              >
                {recraft ? "Add as a new item" : `Add to build${slot ? ` (${slotName(slot)})` : ""}`}
              </button>
              <button
                className="btn ghost"
                disabled={!view}
                onClick={() =>
                  view && openItemEditor({ mode: "paste", raw: view.raw, slot })
                }
              >
                Open in the item editor
              </button>
            </div>
            {view && (
              <details className="craft-tip" open>
                <summary>{slot ? `Against your ${slotName(slot).toLowerCase() === "tree socket" ? "jewel in this socket" : slotName(slot)}` : "Item"}</summary>
                <TipLines lines={view.lines} className="editor-tip" />
              </details>
            )}
          </section>

          <section className="card craft-bench">
            <h3>Currency</h3>
            <div
              className="seg-toggle small craft-tiers"
              role="radiogroup"
              aria-label="Orb tier"
            >
              {(["normal", "greater", "perfect"] as OrbTier[]).map((t) => (
                <button
                  key={t}
                  role="radio"
                  aria-checked={tier === t}
                  className={tier === t ? "on" : ""}
                  onClick={() => setTier(t)}
                >
                  {t === "normal"
                    ? "Regular"
                    : t === "greater"
                      ? "Greater"
                      : "Perfect"}
                </button>
              ))}
            </div>
            <div className="craft-currencies">
              {CURRENCIES.map((cur) => {
                const act: Action = {
                  currency: cur.id,
                  tier: cur.tiers ? tier : undefined,
                  omens: omens.filter((o) => omenById(o).on === cur.id),
                };
                const why = ctx ? cannotUse(ctx, item, act) : "Loading";
                const min =
                  cur.tiers && tier !== "normal" ? cur.tiers[tier] : undefined;
                return (
                  <button
                    key={cur.id}
                    className={`craft-orb ${why ? "off" : ""}`}
                    onClick={() => use(cur.id)}
                    onMouseEnter={() => setFocus(cur.id)}
                    onMouseLeave={() => setFocus(null)}
                    onFocus={() => setFocus(cur.id)}
                    onBlur={() => setFocus(null)}
                    aria-disabled={!!why}
                    title={`${actionName(act)}: ${cur.does}${min ? ` (affixes of level ${min} or more)` : ""}${why ? `\n${why}` : ""}`}
                  >
                    <img src={CDN + cur.art} alt="" loading="lazy" />
                    {cur.tiers && tier !== "normal" && (
                      <span className="craft-orb-tier">
                        {tier === "greater" ? "G" : "P"}
                      </span>
                    )}
                    <span className="craft-orb-name">
                      {cur.name.replace(/^Orb of /, "")}
                    </span>
                  </button>
                );
              })}
            </div>

            {pool && pool.essences.length > 0 && ctx && (
              <>
                <h3>Essences</h3>
                <div className="craft-essence">
                  <select
                    value={essence}
                    onChange={(e) => setEssence(e.target.value)}
                    aria-label="Essence"
                  >
                    <option value="">Pick an essence…</option>
                    <optgroup label="On a magic item (makes it rare)">
                      {pool.essences
                        .filter((e) => !e.rare)
                        .map((e) => (
                          <option key={e.name} value={e.name}>
                            {e.name}:{" "}
                            {ctx.index.get(e.modId)?.lines.join(" / ")}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="On a rare item (in place of an affix)">
                      {pool.essences
                        .filter((e) => e.rare)
                        .map((e) => (
                          <option key={e.name} value={e.name}>
                            {e.name}:{" "}
                            {ctx.index.get(e.modId)?.lines.join(" / ")}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                  {(() => {
                    const act: Action = {
                      currency: "essence",
                      essence,
                      omens: omens.filter((o) => omenById(o).on === "essence"),
                    };
                    const why = essence
                      ? cannotUse(ctx, item, act)
                      : "Pick an essence";
                    return (
                      <button
                        className={`btn ${why ? "ghost" : "primary"}`}
                        aria-disabled={!!why}
                        title={why ?? `Use ${essence}`}
                        onClick={() => use("essence")}
                      >
                        {prices?.images[essence] && (
                          <img src={prices.images[essence]} alt="" />
                        )}
                        Use
                      </button>
                    );
                  })()}
                </div>
              </>
            )}

            {pool && ctx && boneKind(pool.type) && (
              <>
                <h3>Desecration</h3>
                <div className="craft-bones">
                  {BONE_TIERS.map((b) => {
                    const name = `${b.tier} ${boneKind(pool.type)}`;
                    const act: Action = {
                      currency: "bone",
                      bone: name,
                      omens: omens.filter((o) => omenById(o).on === "bone"),
                    };
                    const why = cannotUse(ctx, item, act);
                    return (
                      <button
                        key={b.tier}
                        className={`craft-orb ${why ? "off" : ""}`}
                        aria-disabled={!!why}
                        title={`${name}: ${b.does}${why ? `\n${why}` : ""}`}
                        onClick={() => use("bone", { bone: name })}
                      >
                        {prices?.images[name] ? (
                          <img
                            src={prices.images[name]}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          <span className="craft-orb-blank" />
                        )}
                        <span className="craft-orb-name">{name}</span>
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const act: Action = {
                    currency: "reveal",
                    omens: omens.filter((o) => omenById(o).on === "reveal"),
                  };
                  const why = cannotUse(ctx, item, act);
                  return (
                    <button
                      className={`btn ${why ? "ghost" : "primary"} craft-reveal`}
                      aria-disabled={!!why}
                      title={why ?? "Reveal the desecrated affix: pick 1 of 3"}
                      onClick={() => use("reveal")}
                    >
                      Reveal at the Well of Souls
                    </button>
                  );
                })()}
              </>
            )}

            <h3>Omens</h3>
            <p className="small muted">
              Click an omen to turn it on: the next orb it affects uses it up.
            </p>
            <div className="craft-omens">
              {OMENS.map((o) => (
                <button
                  key={o.id}
                  className={`craft-omen ${omens.includes(o.id) ? "on" : ""}`}
                  onClick={() => toggleOmen(o.id)}
                  title={o.does}
                  aria-pressed={omens.includes(o.id)}
                >
                  <img
                    src={prices?.images[o.name] ?? CDN + OMEN_ART}
                    alt=""
                    loading="lazy"
                  />
                  <span>{o.name.replace(/^Omen of /, "")}</span>
                </button>
              ))}
            </div>

            <h3>
              Steps
              {steps.length > 0 && (
                <button
                  className="btn ghost small"
                  onClick={undo}
                  title="Undo the last currency"
                >
                  Undo
                </button>
              )}
            </h3>
            {steps.length === 0 ? (
              <p className="small muted">Nothing used yet.</p>
            ) : (
              <ol className="craft-steps">
                {steps.map((s, i) => (
                  <li key={i}>
                    <b>{actionName(s.action)}</b>
                    {s.action.omens?.length ? (
                      <span className="muted">
                        {" "}
                        with{" "}
                        {s.action.omens
                          .map((o) => omenById(o).name.replace(/^Omen of /, ""))
                          .join(", ")}
                      </span>
                    ) : null}
                    <div className="small muted">{s.note}</div>
                  </li>
                ))}
              </ol>
            )}
            {used.length > 0 && (
              <div className="craft-used">
                <h4>Used</h4>
                {used.map(([n, k]) => (
                  <div key={n} className="small">
                    {k} × {n}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card craft-pool">
            <h3>Affixes</h3>
            <p className="small muted">
              Odds for the next{" "}
              {actionName({
                currency: shown,
                tier: currencyById(shown).tiers ? tier : undefined,
              })}
              {chances.size === 0 ? ": it adds nothing to this item." : "."}{" "}
              Hover a currency to see its odds.
            </p>
            <div className="craft-legend" aria-label="Colour key">
              <span className="src-rolled">Rolled by orbs</span>
              <span className="src-essence">Essence</span>
              <span className="src-desecrated">Desecrated (bones)</span>
              <span className="src-fractured">Fractured</span>
            </div>
            <PoolFilterBar text={filter} onText={setFilter} value={pf} onChange={setPf} tags={poolTags} sim placeholder="Search (life, fire, attack…)" />
            {!pool ? (
              <p className="muted">Loading…</p>
            ) : (
              (["Prefix", "Suffix"] as const).filter((t) => pf.side === "both" || pf.side === t).map((t) => (
                <div key={t} className="craft-pool-col">
                  <h4>{t === "Prefix" ? "Prefixes" : "Suffixes"}</h4>
                  {families
                    .filter((f) => f.type === t && (!pf.possible || (chances.get(f.fam) ?? 0) > 0))
                    .sort((a, b) =>
                      pf.sort === "name"
                        ? a.label.localeCompare(b.label)
                        : pf.sort === "level"
                          ? b.open[0].level - a.open[0].level || a.label.localeCompare(b.label)
                          : (chances.get(b.fam) ?? 0) - (chances.get(a.fam) ?? 0) || a.label.localeCompare(b.label),
                    )
                    .map((f) => {
                      const p = chances.get(f.fam) ?? 0;
                      const best = f.open[0];
                      const src = f.mods.every((m) => m.desecratedOnly)
                        ? "desecrated"
                        : f.mods.every((m) => m.essenceOnly)
                          ? "essence"
                          : "rolled";
                      return (
                        <details
                          key={f.fam}
                          className={`craft-fam src-${src} ${onItem.has(f.fam) ? "have" : ""} ${p === 0 ? "zero" : ""}`}
                        >
                          <summary>
                            <button
                              className={`craft-want ${wanted.has(f.fam) ? "on" : ""}`}
                              onClick={(e) => {
                                e.preventDefault();
                                toggleTarget(
                                  f.fam,
                                  f.open[f.open.length - 1].tier,
                                );
                              }}
                              aria-pressed={wanted.has(f.fam)}
                              title={
                                wanted.has(f.fam)
                                  ? "Wanted: click to remove from the cost estimate"
                                  : "Want this affix (cost estimate below)"
                              }
                            >
                              {wanted.has(f.fam) ? "★" : "☆"}
                            </button>
                            <span className="craft-fam-label">{f.label}</span>
                            {src === "rolled" && essenceFams.has(f.fam) && (
                              <span
                                className="src-dot src-essence"
                                title={`An essence gives it: ${essenceFams.get(f.fam)}`}
                              >
                                E
                              </span>
                            )}
                            <span className="craft-fam-tiers small muted">
                              T{best.tier}–T{f.open[f.open.length - 1].tier}
                            </span>
                            <span className="craft-fam-pct">
                              {p > 0
                                ? `${fmt(p * 100, p < 0.01 ? 2 : 1)}%`
                                : onItem.has(f.fam)
                                  ? "on item"
                                  : f.mods.every((m) => m.essenceOnly)
                                    ? "essence"
                                    : f.mods.every((m) => m.desecratedOnly)
                                      ? (f.mods[0].lord ?? "bone")
                                      : "–"}
                            </span>
                            <span
                              className="craft-fam-bar"
                              style={{ width: `${Math.min(100, p * 400)}%` }}
                            />
                          </summary>
                          <ul>
                            {f.mods.map((m) => (
                              <li
                                key={m.id}
                                className={m.level > ilvl ? "muted" : ""}
                              >
                                <span
                                  className={`craft-tier t${Math.min(m.tier, 4)}`}
                                >
                                  T{m.tier}
                                </span>
                                {essenceMods.has(m.id) && (
                                  <span
                                    className="src-dot src-essence"
                                    title={essenceMods.get(m.id)}
                                  >
                                    E
                                  </span>
                                )}
                                <span>{m.lines.join(" / ")}</span>
                                <span className="small muted">
                                  {m.affix}, level {m.level}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      );
                    })}
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {tab === "guide" && (
        <div className="craft-guide-grid">
          <section className="card craft-pick">
            <h3>Affixes you want</h3>
            <p className="small muted">Search an affix and pick it, then set its minimum tier in the guide.</p>
            {!pool ? (
              <p className="muted">Loading…</p>
            ) : (
              (["Prefix", "Suffix"] as const).map((t) => (
                <AffixPicker
                  key={t}
                  type={t}
                  families={allFamilies.filter((f) => f.type === t)}
                  wanted={wanted}
                  essenceFams={essenceFams}
                  onToggle={(f) => toggleTarget(f.fam, f.open[f.open.length - 1].tier)}
                />
              ))
            )}
          </section>
          <div className="craft-guide-main">
            {pool && (
              <CraftPlanPanel
                pool={pool}
                ilvl={ilvl}
                targets={targets}
                setTargets={setTargets}
                pricing={pricing}
                runSignal={runSignal}
                from={fromAi}
                onShowRun={(log) => {
                  setSteps(log);
                  setItem(log.length ? log[log.length - 1].after : EMPTY);
                  setOmens([]);
                  setErr(null);
                  setTab("sim");
                  window.setTimeout(
                    () =>
                      document
                        .querySelector(".craft-grid")
                        ?.scrollIntoView({ behavior: "smooth" }),
                    50,
                  );
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type PoolFilter = {
  side: "both" | "Prefix" | "Suffix";
  src: "all" | "rolled" | "essence" | "desecrated";
  tags: string[];
  sort: "chance" | "name" | "level";
  possible: boolean;
};
const NO_POOL_FILTER: PoolFilter = { side: "both", src: "all", tags: [], sort: "chance", possible: false };

/** Where an affix family comes from: only bones, only essences, or rolled by orbs. */
function famSource(mods: api.PoolMod[]): PoolFilter["src"] {
  if (mods.every((m) => m.desecratedOnly)) return "desecrated";
  if (mods.every((m) => m.essenceOnly)) return "essence";
  return "rolled";
}

/** Filters of the affix lists: search (names, lines, tags), prefix / suffix, source, tags; in the simulator also
 * the order and "can roll now". */
function PoolFilterBar({
  text,
  onText,
  value,
  onChange,
  tags,
  sim,
  placeholder,
}: {
  text: string;
  onText: (t: string) => void;
  value: PoolFilter;
  onChange: (f: PoolFilter) => void;
  tags: string[];
  sim?: boolean;
  placeholder: string;
}) {
  const set = (p: Partial<PoolFilter>) => onChange({ ...value, ...p });
  const busy = text || value.side !== "both" || value.src !== "all" || value.tags.length || value.possible;
  return (
    <div className="craft-filters">
      <div className="craft-filters-row">
        <input className="craft-filter" placeholder={placeholder} value={text} onChange={(e) => onText(e.target.value)} aria-label="Search affixes" />
        <div className="seg-toggle small" role="radiogroup" aria-label="Prefixes or suffixes">
          {(["both", "Prefix", "Suffix"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={value.side === k} className={value.side === k ? "on" : ""} onClick={() => set({ side: k })}>
              {k === "both" ? "All" : k === "Prefix" ? "Prefixes" : "Suffixes"}
            </button>
          ))}
        </div>
        <select className="small-select" value={value.src} onChange={(e) => set({ src: e.target.value as PoolFilter["src"] })} aria-label="Source">
          <option value="all">Any source</option>
          <option value="rolled">Rolled by orbs</option>
          <option value="essence">Essence only</option>
          <option value="desecrated">Desecrated only</option>
        </select>
        {sim && (
          <select className="small-select" value={value.sort} onChange={(e) => set({ sort: e.target.value as PoolFilter["sort"] })} aria-label="Order">
            <option value="chance">Most likely first</option>
            <option value="level">Best tier level first</option>
            <option value="name">By name</option>
          </select>
        )}
        {sim && (
          <label className="check small">
            <input type="checkbox" checked={value.possible} onChange={(e) => set({ possible: e.target.checked })} /> Can roll now
          </label>
        )}
        {busy ? (
          <button className="btn ghost small" onClick={() => (onText(""), onChange({ ...NO_POOL_FILTER, sort: value.sort }))}>
            Clear
          </button>
        ) : null}
      </div>
      {tags.length > 0 && (
        <div className="craft-tag-chips" role="group" aria-label="Affix tags">
          {tags.map((t) => {
            const on = value.tags.includes(t);
            return (
              <button key={t} className={`fchip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => set({ tags: on ? value.tags.filter((x) => x !== t) : [...value.tags, t] })}>
                {t.replace(/_/g, " ")}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}


type Family = { fam: string; label: string; type: string; mods: api.PoolMod[]; open: api.PoolMod[] };

/** Searchable drop-down of the prefixes or suffixes a base can roll (name, lines, tags), with the picked ones under it. */
function AffixPicker({
  type,
  families,
  wanted,
  essenceFams,
  onToggle,
}: {
  type: "Prefix" | "Suffix";
  families: Family[];
  wanted: Set<string>;
  essenceFams: Map<string, string>;
  onToggle: (f: Family) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = families
    .filter((f) =>
      words.every((w) => f.label.toLowerCase().includes(w) || f.mods.some((m) => m.tags.some((t) => t.includes(w)) || m.lines.some((l) => l.toLowerCase().includes(w)))),
    )
    .sort((a, b) => a.label.localeCompare(b.label));
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const picked = families.filter((f) => wanted.has(f.fam));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(shown.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && open && shown[active]) {
      e.preventDefault();
      onToggle(shown[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };
  const label = type === "Prefix" ? "prefix" : "suffix";
  return (
    <div className="affix-picker" ref={box}>
      <div className="affix-picker-head">
        <span className={`affix-picker-kind ${label}`}>{type === "Prefix" ? "Prefixes" : "Suffixes"}</span>
        <span className="muted small">{families.length} possible</span>
      </div>
      <div className={`affix-combo ${open ? "open" : ""}`}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          value={q}
          onChange={(e) => (setQ(e.target.value), setOpen(true))}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKey}
          placeholder={`Search a ${label} (life, fire, spell…)`}
          role="combobox"
          aria-expanded={open}
          aria-label={`Search a ${label}`}
        />
        <button className="affix-combo-toggle" onClick={() => setOpen((v) => !v)} aria-label={open ? "Close the list" : "Open the list"} tabIndex={-1}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
            <path d={open ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
          </svg>
        </button>
        {open && (
          <ul className="affix-combo-list" ref={list} role="listbox">
            {shown.length === 0 && <li className="muted small affix-combo-empty">No {label} matches “{q}”.</li>}
            {shown.map((f, i) => {
              const on = wanted.has(f.fam);
              const s = famSource(f.mods);
              return (
                <li
                  key={f.fam}
                  data-i={i}
                  role="option"
                  aria-selected={on}
                  className={`craft-pick-row src-${s} ${on ? "on" : ""} ${i === active ? "active" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onToggle(f)}
                  title={f.open[0].lines.join(" / ")}
                >
                  <span className="craft-want">{on ? "★" : "☆"}</span>
                  <span className="craft-fam-label">{f.label}</span>
                  {s === "rolled" && essenceFams.has(f.fam) && (
                    <span className="src-dot src-essence" title={`An essence gives it: ${essenceFams.get(f.fam)}`}>
                      E
                    </span>
                  )}
                  <span className="small muted">{s === "desecrated" ? (f.mods[0].lord ?? "bone") : `T${f.open[0].tier}–T${f.open[f.open.length - 1].tier}`}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {picked.length > 0 && (
        <ul className="affix-picked">
          {picked.map((f) => (
            <li key={f.fam} className={`src-${famSource(f.mods)}`}>
              <span className="craft-fam-label">{f.label}</span>
              <button className="affix-remove" onClick={() => onToggle(f)} aria-label={`Remove ${f.label}`} title="Remove from the guide">
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

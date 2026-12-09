// Items tab, a slot picked on the doll: the build-items block turns into two columns that scroll on their own.
// Left: recommended items (uniques with similar stats or effects, measured by the engine in that slot; better bases
// of the same type for a rare). Right: the item the slot holds, with its full tooltip, then every item of the build
// that fits the slot.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt } from "../hooks";
import { hoverTip, TipLines } from "./hovertip";
import { ItemArt } from "./sprites";
import { DbDetail, matchWords } from "./ItemCatalog";
import { openItemEditor } from "./ItemEditor";
import { sendRecraft, sendToCraft } from "../craft/handoff";
import { Modal } from "./ui";
import { fitsSlot, kindOf, offHandRule, RARITY_COLOR, RARITY_LABEL, slotName, type OffHandRule } from "../itemTypes";

type Db = { uniques: api.DbEntry[]; bases: api.DbEntry[] };

/** "Adds (5-8) to 12 Fire Damage" and "Adds 3 to 9 Fire Damage" have the same shape. */
const shape = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(-?[\d.]+-+-?[\d.]+\)/g, "#")
    .replace(/-?\d+(\.\d+)?/g, "#")
    .replace(/\+#/g, "#")
    .replace(/\s+/g, " ")
    .trim();
const KEYWORDS = [
  "fire", "cold", "lightning", "chaos", "physical", "elemental", "spell", "attack", "critical", "maximum life", "mana", "energy shield", "armour", "evasion",
  "projectile", "minion", "ignite", "poison", "bleed", "shock", "freeze", "chill", "cast speed", "attack speed", "movement speed", "resistance", "level of all",
  "spirit", "strength", "dexterity", "intelligence", "block", "leech", "regenerat", "charm", "flask", "rarity", "stun", "area", "duration", "cooldown", "curse",
  "totem", "companion", "ailment", "energy", "skill",
];
const keywordsOf = (mods: string[]) => {
  const text = mods.join(" ").toLowerCase();
  return new Set(KEYWORDS.filter((k) => text.includes(k)));
};

interface Candidate {
  e: api.DbEntry;
  shared: number;
  sameKind: boolean;
  after?: api.SlotSample;
  failed?: boolean;
}

/** Magic, rare and normal items can be crafted on; uniques cannot. */
export const canRecraft = (it?: { rarity: string } | null) => !!it && (it.rarity === "MAGIC" || it.rarity === "RARE" || it.rarity === "NORMAL");

/** Why the off hand only takes some pieces (null when it takes the usual ones). */
export function offHandNote(r?: OffHandRule): string | null {
  if (!r) return null;
  const w = r.mainName ?? r.main;
  if (r.kind === "quiver") return `With a bow (${w}), the off hand takes a quiver.`;
  if (r.kind === "focus") return `Instruments of Power: with a staff, the off hand takes a focus.`;
  if (r.kind === "sceptre") return `Lord of the Wilds: with a talisman, the off hand takes a non-unique sceptre.`;
  if (r.kind === "none") return `${w ?? "The main-hand weapon"} takes both hands: the off hand stays empty.`;
  if (r.noWeapon) return `With a ${(r.main ?? "").toLowerCase()} in the main hand, the off hand takes a shield, a focus or a sceptre.`;
  return null;
}

const CHUNK = 5;
const MAX_UNIQUES = 16;
/** A search in the slot: every unique and base of the game that fits it, the first ones measured by the engine */
const MAX_FOUND_UNIQUES = 30;
const MAX_FOUND_BASES = 12;

export function SlotFocus({ slot, db, owned, onClose, query = "" }: { slot: api.ItemSlot; db: Db | null; owned: ReactNode; onClose: () => void; query?: string }) {
  const searching = query.trim().length > 0;
  const [view, setView] = useState<"reco" | "buy">(() => (localStorage.getItem("slotFocus:view") === "buy" ? "buy" : "reco"));
  const pick = (v: "reco" | "buy") => (localStorage.setItem("slotFocus:view", v), setView(v));
  const buying = view === "buy" && !searching && !!slot.itemId;
  const store = useStore();
  const item = slot.item;
  const [tip, setTip] = useState<api.TooltipLine[] | null>(null);
  useEffect(() => {
    setTip(null);
    if (!slot.itemId) return;
    let live = true;
    api.itemTooltip(slot.itemId, slot.name).then((t) => live && setTip(t.lines), () => {});
    return () => {
      live = false;
    };
  }, [slot.itemId, slot.name, store.version]);

  return (
    <div className="slot-focus">
      <section className="slot-col" aria-label="Recommended items">
        {searching ? (
          <h4>Every item for this slot matching “{query.trim()}”</h4>
        ) : (
          <div className="segmented slot-view" role="tablist" aria-label="Left column">
            <button role="tab" aria-selected={!buying} className={!buying ? "active" : ""} onClick={() => pick("reco")}>
              Recommended
            </button>
            <button
              role="tab"
              aria-selected={buying}
              className={buying ? "active" : ""}
              disabled={!slot.itemId}
              onClick={() => pick("buy")}
              title="What to search in the trade for this slot: what a replacement must keep, then the affixes worth the most for your build"
            >
              To buy
            </button>
          </div>
        )}
        {/^Weapon 2/.test(slot.name) && offHandNote(offHandRule(slot.name)) && <p className="muted small">{offHandNote(offHandRule(slot.name))}</p>}
        {buying ? <ToBuy slot={slot} /> : <Recommended slot={slot} db={db} query={query} />}
      </section>
      <section className="slot-col" aria-label="Item in this slot">
        <div className="slot-current">
          <div className="slot-current-head">
            <span className={`thumb-box big ${item ? `rarity-${item.rarity.toLowerCase()}` : ""}`}>{item && <ItemArt item={item} slot={slot.name} />}</span>
            <span className="slot-current-name">
              <span className="muted small">{slotName(slot.name)}</span>
              <span style={item ? { color: RARITY_COLOR[item.rarity] } : undefined}>{item?.name ?? "Empty slot"}</span>
            </span>
            <span className="grow" />
            <button
              className="btn small"
              onClick={() =>
                slot.itemId ? openItemEditor({ mode: "edit", itemId: slot.itemId, slot: slot.name, replaceId: slot.itemId }) : openItemEditor({ mode: "create", slot: slot.name })
              }
            >
              {slot.itemId ? "Edit" : "New item"}
            </button>
            {slot.itemId && canRecraft(item) && (
              <button
                className="btn small"
                onClick={() => sendRecraft({ itemId: slot.itemId!, slot: slot.name })}
                title="Open this item in the Craft simulator: try currencies on it and see what each one changes against what you wear"
              >
                Recraft
              </button>
            )}
            <button className="btn small ghost" onClick={onClose} title="Back to every item of the build">
              All slots
            </button>
          </div>
          {item && (tip ? <TipLines lines={tip} className="slot-current-tip" /> : <p className="muted small">Loading the item…</p>)}
        </div>
        <h4>Your items for this slot</h4>
        {owned}
      </section>
    </div>
  );
}

/** Uniques close to the slot's item (shared stat lines, keywords, same type) with the engine's DPS / life / eHP in
 * that slot, plus better bases of the same type. */
export function Recommended({ slot, db, onPicked, query = "" }: { slot: api.ItemSlot; db: Db | null; onPicked?: () => void; query?: string }) {
  // Typed words, taken once the typing pauses: each search has the engine measure its items
  const [typed, setTyped] = useState(query);
  useEffect(() => {
    const t = window.setTimeout(() => setTyped(query), 250);
    return () => window.clearTimeout(t);
  }, [query]);
  const qWords = useMemo(() => typed.toLowerCase().split(/\s+/).filter(Boolean), [typed]);
  const searching = qWords.length > 0;
  const store = useStore();
  const level = store.overview?.level ?? 100;
  const item = slot.item;
  const [mods, setMods] = useState<string[] | null>(null);
  const [before, setBefore] = useState<api.SlotSample | null>(null);
  const [measured, setMeasured] = useState<Map<string, { after?: api.SlotSample; failed?: boolean }>>(new Map());
  const [sel, setSel] = useState<api.DbEntry | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setMods(null);
    setErr(null);
    api.slotCompare(slot.name, [], true).then(
      (r) => {
        if (!live) return;
        setMods(r.mods ?? []);
        setBefore(r.before ?? null);
      },
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [slot.name, slot.itemId, store.version]);

  const curBase = db?.bases.find((b) => b.key === item?.baseName);
  const curKind = curBase ? kindOf(curBase) : item ? kindOf({ type: item.type }) : null;

  const candidates = useMemo<Candidate[]>(() => {
    if (!db || !mods) return [];
    if (searching) {
      // The whole database: every unique of this slot whose name, base or effects hold the words
      const shapes = new Set(mods.map(shape));
      return db.uniques
        .filter((e) => fitsSlot(e.type, slot.name) && e.name !== item?.name && matchWords(qWords, `${e.name} ${e.base ?? ""} ${e.type}`, e.mods).ok)
        .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name))
        .slice(0, MAX_FOUND_UNIQUES)
        .map((e) => ({ e, shared: e.mods.filter((m) => shapes.has(shape(m))).length, sameKind: curKind !== null && kindOf(e) === curKind }));
    }
    const shapes = new Set(mods.map(shape));
    const words = keywordsOf(mods);
    const scored = db.uniques
      .filter((e) => fitsSlot(e.type, slot.name) && e.name !== item?.name)
      .map((e) => {
        const shared = e.mods.filter((m) => shapes.has(shape(m))).length;
        const kw = [...keywordsOf(e.mods)].filter((k) => words.has(k)).length;
        const sameKind = curKind !== null && kindOf(e) === curKind;
        return { e, shared, sameKind, score: shared * 3 + kw + (sameKind ? 4 : 0) };
      })
      .sort((a, b) => b.score - a.score || b.e.level - a.e.level);
    return scored.slice(0, MAX_UNIQUES).map(({ e, shared, sameKind }) => ({ e, shared, sameKind }));
  }, [db, mods, slot.name, item?.name, curKind, searching, qWords]);

  // The engine measures them a few at a time, so the rest of the app stays responsive
  useEffect(() => {
    if (!candidates.length) return;
    let live = true;
    setMeasured(new Map());
    (async () => {
      for (let i = 0; i < candidates.length && live; i += CHUNK) {
        const part = candidates.slice(i, i + CHUNK);
        try {
          const r = await api.slotCompare(
            slot.name,
            part.map((c) => ({ kind: "unique" as const, key: c.e.key })),
          );
          if (!live) return;
          setMeasured((m) => {
            const next = new Map(m);
            for (const x of r.items) next.set(x.key, { after: x.after, failed: !x.after });
            return next;
          });
        } catch {
          if (!live) return;
          setMeasured((m) => {
            const next = new Map(m);
            for (const c of part) next.set(c.e.key, { failed: true });
            return next;
          });
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [candidates, slot.name]);

  // Better bases of the same type: higher item level than the current base (rare / magic / normal items), else the best ones
  const jewelSlot = /^Jewel/.test(slot.name);
  const bases = useMemo(() => {
    if (!db) return [];
    if (searching)
      return db.bases
        .filter((b) => fitsSlot(b.type, slot.name) && matchWords(qWords, `${b.name} ${b.type}`, b.mods).ok)
        .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name))
        .slice(0, MAX_FOUND_BASES);
    // A jewel socket: every jewel base (few of them), to craft a new one
    if (jewelSlot) return db.bases.filter((b) => fitsSlot(b.type, slot.name)).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
    if (!curKind) return [];
    const isUnique = item?.rarity === "UNIQUE" || item?.rarity === "RELIC";
    return db.bases
      .filter((b) => fitsSlot(b.type, slot.name) && kindOf(b) === curKind && b.key !== item?.baseName && (isUnique || !curBase || b.level > curBase.level))
      .sort((a, b) => b.level - a.level)
      .slice(0, isUnique ? 3 : 4);
  }, [db, curKind, curBase, item, slot.name, jewelSlot, searching, qWords]);

  if (err) return <p className="neg small">{err}</p>;
  if (!db || !mods) return <p className="muted small">Looking for similar items…</p>;

  const rows = candidates
    .map((c) => ({ ...c, ...measured.get(c.e.key) }))
    .sort((a, b) => {
      // Measured first, most damage first (or most eHP for a build without damage)
      const ka = a.after && before ? (before.dps > 0 ? a.after.dps - before.dps : a.after.ehp - before.ehp) : -Infinity;
      const kb = b.after && before ? (before.dps > 0 ? b.after.dps - before.dps : b.after.ehp - before.ehp) : -Infinity;
      return kb - ka;
    });
  const pending = candidates.length - [...measured.keys()].length;
  const art = (e: api.DbEntry, rarity: string) => <ItemArt item={{ name: e.name, title: e.name, baseName: e.base ?? e.name, rarity }} />;

  return (
    <>
      {rows.length === 0 && (
        <p className="muted small">{searching ? (bases.length ? "No unique of this slot matches." : "No unique or base of this slot matches.") : "No unique fits this slot."}</p>
      )}
      {searching && rows.length >= MAX_FOUND_UNIQUES && <p className="muted small">The first {MAX_FOUND_UNIQUES} uniques: add words to narrow the search.</p>}
      <ul className="reco-list">
        {rows.map((c) => (
          <li key={c.e.key} onClick={() => setSel(c.e)} {...hoverTip(`db:unique:${c.e.key}:${slot.name}`, () => api.dbTooltip("unique", c.e.key), art(c.e, "UNIQUE"))}>
            <span className="thumb-box rarity-unique">{art(c.e, "UNIQUE")}</span>
            <span className="reco-main">
              <span className="unique-name">{c.e.name}</span>
              <span className="muted small">
                {c.e.base}
                {c.shared > 0 ? `, ${c.shared} similar stat${c.shared > 1 ? "s" : ""}` : c.sameKind ? ", same type" : ", similar effects"}
                {c.e.level > level && <span className="neg">, needs level {c.e.level}</span>}
              </span>
            </span>
            <Deltas before={before} after={c.after} failed={c.failed} />
          </li>
        ))}
      </ul>
      {pending > 0 && <p className="muted small">The engine measures {pending} more…</p>}
      {bases.length > 0 && (
        <>
          <h5 className="reco-sub">{searching ? "Bases" : jewelSlot ? "Bases to craft a new jewel" : item?.rarity === "UNIQUE" || item?.rarity === "RELIC" ? "Best bases to craft a rare" : curBase ? `Better bases than ${curBase.name}` : "Highest bases of this type"}</h5>
          <ul className="reco-list">
            {bases.map((b) => (
              <li
                key={b.key}
                onClick={() => (onPicked?.(), openItemEditor({ mode: "create", base: b.key, slot: slot.name }))}
                title="Click: craft a rare on this base"
                {...hoverTip(`db:base:${b.key}:${slot.name}`, () => api.dbTooltip("base", b.key), art(b, "NORMAL"))}
              >
                <span className="thumb-box">{art(b, "NORMAL")}</span>
                <span className="reco-main">
                  <span className="base-name">{b.name}</span>
                  <span className="muted small">{jewelSlot ? b.mods?.join(", ") || b.type : baseStats(b, curBase)}</span>
                </span>
                {b.level > 0 && (
                  <span className="tag ilvl" title="Item level the base drops from: higher bases roll higher tiers">
                    ilvl {b.level}
                  </span>
                )}
                <button
                  className="btn small ghost row-action"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPicked?.();
                    sendToCraft({ base: b.key, ilvl: 82, ids: [], from: "", slot: slot.name });
                  }}
                  title="Open this base in the Craft simulator"
                >
                  Craft
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small reco-foot">
        With the item in {slotName(slot.name)}
        {item ? ` instead of your ${RARITY_LABEL[item.rarity]?.toLowerCase() ?? ""} item` : ""}.
      </p>
      {sel && (
        <Modal title={sel.name} onClose={() => setSel(null)}>
          <DbDetail
            kind="unique"
            entry={sel}
            slot={slot.name}
            onDone={() => {
              setSel(null);
              onPicked?.();
            }}
          />
        </Modal>
      )}
    </>
  );
}

const keepText = (k: api.HardWarning) =>
  k.kind === "resist" ? `+${k.short}% ${k.stat}` : k.kind === "attribute" ? `+${Math.ceil(k.short)} ${k.stat}` : `+${Math.ceil(k.short)} Spirit`;
const pctText = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v) < 0.05 ? "0" : Math.abs(v).toFixed(1)}%`;

/** What to look for in the trade for this slot: the limits a replacement must keep (without the worn item a
 * resistance falls under its cap, an attribute or Spirit runs short), then the affixes of its base that add the
 * most, measured by the engine, weighted between damage and defence. */
function ToBuy({ slot }: { slot: api.ItemSlot }) {
  const store = useStore();
  const [res, setRes] = useState<api.SlotShopping | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [w, setW] = useState(() => Number(localStorage.getItem("toBuy:weight") ?? 50));
  useEffect(() => {
    let live = true;
    setRes(null);
    setErr(null);
    api.slotShopping(slot.name).then(
      (r) => live && setRes(r),
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [slot.name, slot.itemId, store.version]);
  if (err) return <p className="neg small">{err}</p>;
  if (!res) return <p className="muted small">The engine tries every affix of this base on your item…</p>;
  const weight = res.hasDps ? w / 100 : 0;
  const rows = res.mods
    .map((m) => ({ ...m, score: weight * m.dps + (1 - weight) * m.ehp }))
    .filter((m) => m.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, 14);
  const max = Math.max(1e-9, ...rows.map((r) => r.score));
  return (
    <>
      <h5 className="reco-sub">A replacement must bring</h5>
      {res.keep.length ? (
        <ul className="to-buy-keep">
          {res.keep.map((k) => (
            <li key={k.stat}>{keepText(k)}</li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Nothing required: without this item your resistances stay capped, your requirements and Spirit stay met.</p>
      )}
      <h5 className="reco-sub">Then look for</h5>
      {res.hasDps && (
        <label className="to-buy-weight">
          <span>Defence</span>
          <input
            type="range"
            min={0}
            max={100}
            step={10}
            value={w}
            onChange={(e) => (setW(Number(e.target.value)), localStorage.setItem("toBuy:weight", e.target.value))}
            aria-label="Weight between defence and damage"
          />
          <span>Damage</span>
        </label>
      )}
      {rows.length === 0 ? (
        <p className="muted small">No affix of this base adds damage or eHP to your build.</p>
      ) : (
        <ul className="to-buy-list">
          {rows.map((r) => (
            <li key={r.mod}>
              <span className="to-buy-mod">
                {r.mod}
                <span className="muted small"> {r.kind.toLowerCase()}</span>
              </span>
              <span className="to-buy-gain small key-gain">
                {res.hasDps && <span className={r.dps > 0.05 ? "pos" : "muted"}>DPS {pctText(r.dps)}</span>}
                <span className={r.ehp > 0.05 ? "pos" : "muted"}>eHP {pctText(r.ehp)}</span>
              </span>
              <span className="bar-track" aria-hidden>
                <span className="bar-fill" style={{ width: `${Math.max(6, (r.score / max) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small reco-foot">
        Best tier up to item level 82, middle roll, added to your {res.item}. Search these in the in-game trade, then hover a listing and press the
        overlay's analysis key: it says if the item is better for your build.
      </p>
    </>
  );
}

const STAT_LABEL: Record<string, string> = { Armour: "Armour", Evasion: "Evasion", EnergyShield: "Energy shield", Ward: "Ward", BlockChance: "Block" };
/** Base stats, with the difference to the current base when it has the same stat. */
function baseStats(b: api.DbEntry, cur?: api.DbEntry) {
  const s = b.stats ?? {};
  if (s.PhysicalMax) {
    const avg = ((s.PhysicalMin ?? 0) + s.PhysicalMax) / 2;
    const c = cur?.stats?.PhysicalMax ? ((cur.stats.PhysicalMin ?? 0) + cur.stats.PhysicalMax) / 2 : 0;
    return `${s.PhysicalMin}-${s.PhysicalMax} physical${c ? ` (${avg >= c ? "+" : ""}${fmt(avg - c, 1)} average)` : ""}${s.Crit ? `, ${s.Crit}% crit` : ""}`;
  }
  const parts = Object.entries(STAT_LABEL)
    .filter(([k]) => s[k])
    .map(([k, label]) => {
      const c = cur?.stats?.[k];
      return `${s[k]} ${label.toLowerCase()}${c ? ` (${s[k] >= c ? "+" : ""}${s[k] - c})` : ""}`;
    });
  return parts.join(", ") || b.mods.join(", ") || b.type;
}

/** Engine deltas: DPS %, life, energy shield, eHP %. */
export function Deltas({ before, after, failed }: { before: api.SlotSample | null; after?: api.SlotSample; failed?: boolean }) {
  if (failed) return <span className="muted small">not measured</span>;
  if (!after || !before) return <span className="muted small">…</span>;
  const pct = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : 0);
  // DPS and eHP first and bold: the two numbers that decide
  const chips: { label: string; v: number; text: string; key?: boolean }[] = [];
  if (before.dps > 0) {
    const p = pct(after.dps, before.dps);
    chips.push({ label: "DPS", v: p, text: `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`, key: true });
  }
  const ph = pct(after.ehp, before.ehp);
  if (Math.abs(ph) >= 0.1) chips.push({ label: "eHP", v: ph, text: `${ph > 0 ? "+" : ""}${ph.toFixed(1)}%`, key: true });
  const dl = after.life - before.life;
  if (Math.abs(dl) >= 1) chips.push({ label: "Life", v: dl, text: `${dl > 0 ? "+" : ""}${fmt(dl)}` });
  const de = after.es - before.es;
  if (Math.abs(de) >= 1) chips.push({ label: "ES", v: de, text: `${de > 0 ? "+" : ""}${fmt(de)}` });
  if (!chips.length) return <span className="muted small">no change</span>;
  return (
    <span className="reco-deltas">
      {chips.slice(0, 3).map((c) => (
        <span key={c.label} className={`delta ${c.v > 0 ? "pos" : c.v < 0 ? "neg" : ""} ${c.key ? "key" : ""}`}>
          <span className="delta-label">{c.label}</span> {c.text}
        </span>
      ))}
    </span>
  );
}

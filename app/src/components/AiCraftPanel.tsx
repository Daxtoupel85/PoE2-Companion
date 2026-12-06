// Best craft: pick a base, the engine finds the prefixes and suffixes that raise the chosen number the most for this
// build (each affix family tried alone, then the item built affix by affix). Every number comes from PoB.
import { useEffect, useMemo, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt } from "../hooks";
import { openItemEditor } from "./ItemEditor";
import { sendToCraft } from "../craft/handoff";

export const WEAPONS = [
  "Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Sceptre", "Spear",
  "Staff", "Staff: Warstaff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword", "Wand", "Quiver", "Focus",
];
const METRICS: [api.AiMetric, string][] = [
  ["fullDps", "Full DPS"],
  ["mainDps", "Main skill DPS"],
  ["ehp", "Effective hit pool"],
  ["life", "Life"],
];

// Last search, kept while the app runs (switching tabs keeps it)
let lastResult: { r: api.AiCraftResult; version: number } | null = null;

export function AiCraftPanel() {
  const store = useStore();
  const [bases, setBases] = useState<api.CraftBases | null>(null);
  const [type, setType] = useState("Staff");
  const [base, setBase] = useState("");
  const [metric, setMetric] = useState<api.AiMetric>("fullDps");
  const [ilvl, setIlvl] = useState(82);
  const [quality, setQuality] = useState<api.AiQuality>("common");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState(lastResult);

  useEffect(() => {
    api.craftBases().then(setBases, (e) => setErr(String(e)));
  }, []);
  const typeList = useMemo(() => {
    const all = bases?.types.map((t) => t.type) ?? [];
    return { weapons: all.filter((t) => WEAPONS.includes(t)), other: all.filter((t) => !WEAPONS.includes(t) && !/^(Flask|Charm|Jewel|Fishing)/.test(t)) };
  }, [bases]);
  const baseList = bases?.types.find((t) => t.type === type)?.bases ?? [];
  // Default base: the highest level one of the type
  useEffect(() => {
    if (baseList.length && !baseList.some((b) => b.name === base)) setBase([...baseList].sort((a, b) => b.level - a.level)[0].name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, bases]);

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.aiCraft({ base, metric, ilvl, quality });
      lastResult = { r, version: store.version };
      setRes(lastResult);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  const equip = async () => {
    if (!res) return;
    await store.mutate("Equipping the crafted item…", () => api.addItem(res.r.raw, res.r.slot));
  };

  const r = res?.r;
  const pct = (a: number, b: number) => (b > 0 ? ` (${a >= b ? "+" : ""}${fmt(((a - b) / b) * 100, 1)}%)` : "");

  return (
    <div className="ai-craft">
      <p className="muted small">
        Pick a base and a target ("Common" for an easy item, "Mirror tier" for the best): the engine finds the best affixes for your build, runes not
        counted.
      </p>
      <div className="ai-craft-form">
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
          <select value={base} onChange={(e) => setBase(e.target.value)}>
            {baseList.map((b) => (
              <option key={b.name} value={b.name}>
                {b.label || b.name}
                {b.level ? ` (level ${b.level})` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Goal</span>
          <select value={metric} onChange={(e) => setMetric(e.target.value as api.AiMetric)}>
            {METRICS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field narrow">
          <span>Item level</span>
          <input type="number" min={1} max={100} value={ilvl} onChange={(e) => setIlvl(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
        </label>
        <label className="field">
          <span>Item quality</span>
          <select value={quality} onChange={(e) => setQuality(e.target.value as api.AiQuality)} title="Which tier of each affix the craft may use">
            <option value="common">Common: tier 3 affixes, average rolls</option>
            <option value="good">Good: tier 2 affixes, average rolls</option>
            <option value="mirror">Mirror tier: best affixes, best rolls</option>
          </select>
        </label>
        <button className="btn primary" disabled={busy || !base || !store.overview} onClick={() => void run()}>
          {busy ? "Searching…" : "Find the best affixes"}
        </button>
      </div>

      {err && <div className="banner error">{err}</div>}

      {r && (
        <div className="ai-craft-result">
          {res!.version !== store.version && <p className="small muted">The build changed since this craft: run it again for current numbers.</p>}
          <div className="ai-craft-kpis">
            <div>
              <span className="muted small">{r.metricLabel} with your {r.slot}</span>
              <b>{fmt(r.current)}</b>
            </div>
            <div className="accent">
              <span className="muted small">With the best craft</span>
              <b>
                {fmt(r.after)}
                <small className={r.after >= r.current ? "pos" : "neg"}>{pct(r.after, r.current)}</small>
              </b>
            </div>
            <div>
              <span className="muted small">Base without affixes</span>
              <b>{fmt(r.empty)}</b>
            </div>
          </div>

          {r.warnings.length > 0 && (
            <div className="banner warn" role="alert">
              {r.warnings.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
          )}

          <div className="ai-craft-cols">
            <section>
              <h4>
                {r.base}: chosen affixes
              </h4>
              <ul className="ai-craft-mods">
                {r.chosen.map((c) => (
                  <li key={c.id}>
                    <span className={`tag ${c.type === "Prefix" ? "prefix" : "suffix"}`}>{c.type}</span>
                    <span className="ai-craft-text">{c.text}</span>
                    <span className="small muted" title={`Tier ${c.tier} of ${c.tiers} at this item level`}>T{c.tier}</span>
                    <span className="pos small">+{fmt(c.gain ?? 0)}</span>
                  </li>
                ))}
                {r.freePrefixes + r.freeSuffixes > 0 && (
                  <li className="muted small">
                    {r.freePrefixes > 0 && `${r.freePrefixes} prefix${r.freePrefixes > 1 ? "es" : ""} `}
                    {r.freeSuffixes > 0 && `${r.freeSuffixes} suffix${r.freeSuffixes > 1 ? "es" : ""} `}
                    free (nothing adds to {r.metricLabel.toLowerCase()}): fill them with life or resistances.
                  </li>
                )}
              </ul>
              <p className="muted small">
                Each number is what the affix adds on top of the ones above it. {r.evaluations} items calculated in {fmt(r.seconds, 1)} s, item level {r.ilvl},{" "}
                {r.quality === "mirror" ? "best tiers and rolls" : `tier ${r.quality === "good" ? 2 : 3} affixes with average rolls`}.
              </p>
              <div className="row gap">
                <button className="btn primary" onClick={() => void equip()}>
                  Equip in {r.slot}
                </button>
                <button className="btn ghost" onClick={() => openItemEditor({ mode: "paste", raw: r.raw, slot: r.slot })}>
                  Open in the item editor
                </button>
                <button
                  className="btn ghost"
                  disabled={!r.chosen.length}
                  onClick={() => sendToCraft({ base: r.base, ilvl: r.ilvl, ids: r.chosen.map((c) => c.id), from: `Best craft (${r.metricLabel})` })}
                  title="Open the Craft tab with these affixes wanted, and estimate what they cost to craft"
                >
                  Cost to craft it
                </button>
              </div>
            </section>
            <section>
              <h4>What changes against your {r.slot}</h4>
              <ul className="ai-craft-lines">
                {r.lines.map((l, i) => (
                  <li key={i} style={l.color ? { color: l.color } : undefined}>
                    {l.text}
                  </li>
                ))}
              </ul>
              <details className="ai-craft-singles">
                <summary>Best affixes alone ({r.singles.length})</summary>
                <ul>
                  {r.singles.map((c) => (
                    <li key={c.id}>
                      <span className={`tag ${c.type === "Prefix" ? "prefix" : "suffix"}`}>{c.type}</span>
                      <span className="ai-craft-text">{c.text}</span>
                      <span className="small muted">+{fmt(c.alone)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

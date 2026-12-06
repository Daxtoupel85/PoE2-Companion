// Configuration page: character and enemy states and skill options,
// exactly the options PoB considers relevant for this build (or all of them, on request).
import { useEffect, useMemo, useState } from "react";
import { useStore } from "../store";
import { SetPicker } from "../components/LoadoutPicker";
import * as api from "../api";
import { usePageData } from "../hooks";
import { CustomMods } from "../components/CustomMods";

const SECTION_FR: Record<string, string> = {
  General: "General",
  "Skill Options": "Skill options",
  "When In Combat": "In combat (you)",
  "For Effective DPS": "Enemy state (effective DPS)",
  "Enemy Stats": "Enemy stats",
  "Custom Modifiers": "Custom modifiers",
  "Quest Rewards": "Quest rewards",
};

export function ConfigPage() {
  const store = useStore();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const { data, error } = usePageData(() => api.getConfig(all), [all]);

  const sections = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.sections
      .map((sec) => ({
        ...sec,
        options: sec.options.filter(
          (o) =>
            (!s || o.label.toLowerCase().includes(s) || (o.tooltip ?? "").toLowerCase().includes(s)) &&
            (!onlyActive || isSet(o)),
        ),
      }))
      .filter((sec) => sec.options.length > 0);
  }, [data, q, onlyActive]);

  if (error) return <div className="page-inner neg">{error}</div>;
  if (!data) return <div className="page-inner muted">Loading…</div>;

  const set = (v: string, value: unknown) => store.mutate("Updating configuration…", () => api.setConfig(v, value));
  const activeCount = data.sections.reduce((n, s) => n + s.options.filter(isSet).length, 0);
  // Typed stat lines: shown unless the search looks for something else or only active options are asked for
  const term = q.trim().toLowerCase();
  const showCustom = !onlyActive && (!term || "custom modifiers stat lines mods".includes(term));

  return (
    <div className="page-inner">
      <div className="page-head">
        <h2>Config</h2>
        <SetPicker kind="config" label="Config set" />
        <span className="muted small">Set your states, the ones you inflict and the enemy you face: every calculation uses them.</span>
      </div>
      <div className="toolbar">
        <label className="field grow">
          <span>Search</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. shock, boss, frenzy, low life" />
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /> Only active options ({activeCount})
        </label>
        <label className="check" title="PoB hides options that have no effect on this build">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All options{!all && data.hidden > 0 ? ` (+${data.hidden} hidden)` : ""}
        </label>
      </div>
      {sections.length === 0 && !showCustom ? (
        <p className="muted">No matching options.</p>
      ) : (
        <div className="config-cols">
          {showCustom && (
            <section className="config-card custom">
              <h3>Custom modifiers</h3>
              <CustomMods />
            </section>
          )}
          {sections.map((sec) => (
            <section key={sec.name} className={`config-card ${sec.name === "For Effective DPS" || sec.name === "Enemy Stats" ? "enemy" : ""}`}>
              <h3>{SECTION_FR[sec.name] ?? sec.name}</h3>
              <div className="config-sec">
                {sec.options.map((o) => (
                  <ConfigRow key={o.index} o={o} onChange={(v) => set(o.var, v)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function isSet(o: api.ConfigOption) {
  return o.value !== undefined && o.value !== null && o.value !== false && o.value !== o.default && !(o.type !== "check" && o.value === 0 && o.type !== "countAllowZero");
}

function ConfigRow({ o, onChange }: { o: api.ConfigOption; onChange: (v: unknown) => void }) {
  const active = isSet(o);
  const label = (
    <span className="cfg-label" style={o.labelColor ? { color: o.labelColor } : undefined}>
      {o.label}
      {o.tooltip && (
        <span className="cfg-help" title={o.tooltip}>
          ?
        </span>
      )}
    </span>
  );
  if (o.type === "check") {
    return (
      <label className={`cfg-row check ${active ? "active" : ""} ${o.shown ? "" : "dim"}`}>
        <input type="checkbox" checked={o.value === true} onChange={(e) => onChange(e.target.checked ? true : null)} />
        {label}
      </label>
    );
  }
  if (o.type === "list") {
    const cur = o.value ?? o.default ?? o.list?.[0]?.val;
    return (
      <div className={`cfg-row ${active ? "active" : ""} ${o.shown ? "" : "dim"}`}>
        {label}
        <select value={String(cur)} onChange={(e) => {
          const item = o.list?.find((l) => String(l.val) === e.target.value);
          onChange(item ? item.val : null);
        }}>
          {o.list?.map((l) => (
            <option key={String(l.val)} value={String(l.val)}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <div className={`cfg-row ${active ? "active" : ""} ${o.shown ? "" : "dim"}`}>
      {label}
      <NumberInput value={typeof o.value === "number" ? o.value : undefined} placeholder={o.placeholder ?? (typeof o.default === "number" && o.default !== 0 ? o.default : undefined)} onCommit={onChange} float={o.type === "float"} />
    </div>
  );
}

function NumberInput({ value, placeholder, onCommit, float }: { value?: number; placeholder?: number | string; onCommit: (v: number | null) => void; float?: boolean }) {
  const [txt, setTxt] = useState(value === undefined ? "" : String(value));
  useEffect(() => setTxt(value === undefined ? "" : String(value)), [value]);
  const commit = () => {
    const t = txt.trim().replace(",", ".");
    const n = t === "" ? null : float ? parseFloat(t) : Math.round(Number(t));
    if (n !== null && Number.isNaN(n)) return;
    if ((n ?? undefined) !== value) onCommit(n);
  };
  return (
    <input
      className="cfg-num"
      inputMode="decimal"
      value={txt}
      placeholder={placeholder !== undefined ? String(placeholder) : ""}
      onChange={(e) => setTxt(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

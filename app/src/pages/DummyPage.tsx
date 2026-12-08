// Dummy: a rotation on a training dummy for a set fight length. Steps are skills (and their variants: Fire-Infused
// Firebolts, a Lightning-Infused beam…) used in order, again and again until the time runs out. The engine gives each
// step's damage per use, use time and cooldown; this page only lays the casts on the timeline and adds them up.
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt, usePageData } from "../hooks";

/** `statSets`: the variants one use deals together (Projectile + Explosion; + Firebolts when Fire-Infused) */
/** Infused uses: the first `n` uses of the step in each `every` seconds consume an infusion */
type Infusion = { on: boolean; n: number; every: number };
type Step = { id: string; group: number; skill: number; statSets: number[]; count: number; infusion?: Infusion; combo?: number };
type Saved = { steps: Step[]; seconds: number; background: string[] };

const skillKey = (s: { group: number; skill: number }) => `${s.group}:${s.skill}`;
const stepKey = (s: { group: number; skill: number; statSet: number }) => `${s.group}:${s.skill}:${s.statSet}`;
const newId = () => Math.random().toString(36).slice(2, 9);
const COLORS = ["#d9a441", "#5aa9e6", "#7bc96f", "#e0705c", "#b48ef0", "#4fc1b5", "#e889c0", "#c9c96a"];

function load(key: string): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    if (!v || !Array.isArray(v.steps)) return null;
    v.steps = v.steps.map((s: Step & { statSet?: number }) => ({ ...s, statSets: s.statSets?.length ? s.statSets : [s.statSet ?? 1] }));
    return v;
  } catch {
    return null;
  }
}

const canInfuse = (sk?: api.DummySkill) => !!(sk?.infused?.length || sk?.infusionOption);
const infusionLabel = (sk: api.DummySkill) => sk.infused?.[0]?.label ?? sk.infusionOption?.label ?? "Infused";

/** Engine measures of one use of a step: one per variant, with the step's own Configuration (infused or not, Combo) */
function stepKeys(s: Step, sk: api.DummySkill | undefined, infused: boolean): string[] {
  const cfg: [string, boolean | number][] = [];
  if (sk?.infusionOption) cfg.push([sk.infusionOption.var, infused]);
  if (sk?.combo && s.combo) cfg.push(["multiplierCombo", s.combo]);
  let sets = s.statSets;
  if (infused && sk?.infused?.length) {
    const inf = sk.infused.map((x) => x.index);
    const base = sk.statSets[0]?.index ?? 1;
    sets = [...new Set([...sets.filter((x) => x !== base && !inf.includes(x)), inf[0]])].sort((a, b) => a - b);
  }
  const suffix = cfg.length ? "|" + cfg.map(([k, v]) => `${k}=${v}`).join(",") : "";
  return sets.map((v) => stepKey({ ...s, statSet: v }) + suffix);
}

function parseKey(k: string) {
  const [main, cfg] = k.split("|");
  const [group, skill, statSet] = main.split(":").map(Number);
  const config = cfg
    ? Object.fromEntries(
        cfg.split(",").map((p) => {
          const [a, b] = p.split("=");
          return [a, b === "true" ? true : b === "false" ? false : Number(b)] as [string, boolean | number];
        }),
      )
    : undefined;
  return { group, skill, statSet, config };
}

/** One use of a step: its variants' damage added up (they come from the same cast), its use time and cooldown */
function useOf(keys: string[], info: Map<string, api.DummyStep>) {
  const parts = keys.map((k) => info.get(k));
  if (!parts.length || parts.some((p) => !p)) return undefined;
  const ps = parts as api.DummyStep[];
  return {
    damage: ps.reduce((a, p) => a + p.damage, 0),
    time: ps[0].time,
    cooldown: Math.max(0, ...ps.map((p) => p.cooldown ?? 0)) || undefined,
    parts: ps,
  };
}

type Cast = { step: number; start: number; end: number; infused: boolean };
type KeysOf = (s: Step, infused: boolean) => string[];

/** Lays the rotation on the fight: steps in order, again and again; a skill on cooldown waits; a use that would end
 * after the fight is left out. */
function simulate(steps: Step[], info: Map<string, api.DummyStep>, seconds: number, keysOf: KeysOf) {
  const casts: Cast[] = [];
  const perStep = new Map<string, { damage: number; uses: number; infused: number }>();
  // Infused uses of each step in the current window
  const window = new Map<string, { w: number; used: number }>();
  const ready = new Map<string, number>();
  let t = 0;
  let total = 0;
  let idle = 0;
  const usable = steps.some((s) => (useOf(keysOf(s, false), info)?.time ?? 0) > 0);
  if (!usable) return { casts, perStep, total, idle };
  let guard = 0;
  outer: while (t < seconds && guard++ < 20000) {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const plain = useOf(keysOf(s, false), info);
      if (!plain || !plain.time) continue;
      for (let c = 0; c < Math.max(1, s.count); c++) {
        const r = ready.get(skillKey(s)) ?? 0;
        if (r > t) {
          idle += Math.min(r, seconds) - t;
          t = r;
        }
        // An infusion left in this window: this use consumes it
        let infused = false;
        let inf = plain;
        if (s.infusion?.on && s.infusion.n > 0 && s.infusion.every > 0) {
          const w = Math.floor(t / s.infusion.every + 1e-9);
          const cur = window.get(s.id);
          const used = cur && cur.w === w ? cur.used : 0;
          const infUse = used < s.infusion.n ? useOf(keysOf(s, true), info) : undefined;
          if (infUse?.time) {
            infused = true;
            inf = infUse;
            window.set(s.id, { w, used: used + 1 });
          }
        }
        if (t + (inf.time ?? 0) > seconds + 1e-9) break outer;
        casts.push({ step: i, start: t, end: t + inf.time!, infused });
        if (inf.cooldown) ready.set(skillKey(s), t + inf.cooldown);
        t += inf.time!;
        total += inf.damage;
        const p = perStep.get(s.id) ?? { damage: 0, uses: 0, infused: 0 };
        p.damage += inf.damage;
        p.uses += 1;
        if (infused) p.infused += 1;
        perStep.set(s.id, p);
      }
    }
  }
  if (t < seconds) idle += seconds - t;
  return { casts, perStep, total, idle };
}

export function DummyPage() {
  const store = useStore();
  const { data: skills, error } = usePageData(api.dummySkills);
  const storeKey = `dummy:${store.path ?? store.overview?.name ?? "build"}`;
  const [state, setState] = useState<Saved>(() => load(storeKey) ?? { steps: [], seconds: 10, background: [] });
  // Another build: its own rotation
  const keyRef = useRef(storeKey);
  useEffect(() => {
    if (keyRef.current === storeKey) return;
    keyRef.current = storeKey;
    setState(load(storeKey) ?? { steps: [], seconds: 10, background: [] });
  }, [storeKey]);
  const save = (next: Saved) => {
    setState(next);
    localStorage.setItem(storeKey, JSON.stringify(next));
  };

  // Engine numbers of every step and background skill, asked one by one, again after each build change
  const [info, setInfo] = useState<Map<string, api.DummyStep>>(new Map());
  const [measuring, setMeasuring] = useState(false);
  // Every skill's first variant (to sort them: cast in the rotation, or firing on its own), plus the steps' variants
  const firstKey = (sk: api.DummySkill) => stepKey({ ...sk, statSet: sk.statSets[0]?.index ?? 1 });
  const keysOf: KeysOf = (s, infused) => stepKeys(s, skills?.find((x) => x.group === s.group && x.skill === s.skill), infused);
  const wanted = useMemo(() => {
    const keys = new Set((skills ?? []).map(firstKey));
    for (const s of state.steps) {
      for (const k of keysOf(s, false)) keys.add(k);
      if (s.infusion?.on) for (const k of keysOf(s, true)) keys.add(k);
    }
    return [...keys];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.steps, skills]);
  const versionRef = useRef(store.version);
  useEffect(() => {
    let alive = true;
    const fresh = versionRef.current !== store.version;
    versionRef.current = store.version;
    const base = fresh ? new Map<string, api.DummyStep>() : new Map(info);
    if (fresh) setInfo(base);
    const todo = wanted.filter((k) => !base.has(k));
    if (!todo.length) return;
    setMeasuring(true);
    void (async () => {
      for (const k of todo) {
        const { group, skill, statSet, config } = parseKey(k);
        try {
          const r = await api.dummyStep(group, skill, statSet, config);
          if (!alive) return;
          base.set(k, r);
          setInfo(new Map(base));
        } catch {
          /* a skill the engine cannot use: left out */
        }
      }
      if (alive) setMeasuring(false);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, store.version]);

  // Cast: has a use time (it takes the character's time). Auto: triggered, or firing on its own (a spell's stars, a
  // totem…) with damage but no use time: it runs the whole fight. Skills with neither are left out.
  const kindOf = (sk: api.DummySkill): "cast" | "auto" | "none" | "unknown" => {
    const inf = info.get(firstKey(sk));
    if (!inf) return "unknown";
    const dps = (inf.hitDps ?? 0) + (inf.minionDps ?? 0);
    if (sk.triggered) return dps > 0 ? "auto" : "none";
    if (inf.time) return "cast";
    return dps > 0 ? "auto" : "none";
  };
  const allKnown = !!skills && skills.every((sk) => kindOf(sk) !== "unknown");

  // A first rotation, once every skill is sorted: the cast skill dealing the most, again and again; the skills firing
  // on their own that count in Full DPS run all fight
  useEffect(() => {
    if (!skills || !allKnown || state.steps.length || state.background.length) return;
    const casts = skills.filter((sk) => kindOf(sk) === "cast").sort((a, b) => (info.get(firstKey(b))?.hitDps ?? 0) - (info.get(firstKey(a))?.hitDps ?? 0));
    const auto = skills.filter((sk) => kindOf(sk) === "auto" && sk.fullDPS).map(skillKey);
    if (!casts.length && !auto.length) return;
    save({
      ...state,
      steps: casts.length ? [{ id: newId(), group: casts[0].group, skill: casts[0].skill, statSets: [casts[0].statSets[0]?.index ?? 1], count: 1 }] : [],
      background: auto,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allKnown, skills]);

  const seconds = Math.max(1, Math.min(600, state.seconds || 10));
  const sim = useMemo(
    () => simulate(state.steps, info, seconds, keysOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.steps, info, seconds, skills],
  );

  // Background skills (triggered spells, totems…) deal their own DPS the whole fight
  const background = (skills ?? [])
    .filter((s) => state.background.includes(skillKey(s)))
    .map((s) => ({ s, inf: info.get(stepKey({ ...s, statSet: s.statSets[0]?.index ?? 1 })) }));
  const bgDamage = background.reduce((a, b) => a + ((b.inf?.hitDps ?? 0) + (b.inf?.minionDps ?? 0)) * seconds, 0);
  // Ailments and skill DoTs do not stack between skills: the strongest of the skills used, kept up all fight
  const used = [
    ...state.steps.filter((s) => sim.perStep.get(s.id)).flatMap((s) => [
      ...(useOf(keysOf(s, false), info)?.parts ?? []),
      ...((sim.perStep.get(s.id)?.infused ?? 0) > 0 ? (useOf(keysOf(s, true), info)?.parts ?? []) : []),
    ]),
    ...background.map((b) => b.inf),
  ].filter(Boolean) as api.DummyStep[];
  const best = (k: "ignite" | "bleed" | "poison" | "dot") => Math.max(0, ...used.map((u) => u[k] ?? 0));
  const ailments = [
    { label: "Ignite", dps: best("ignite") },
    { label: "Bleed", dps: best("bleed") },
    { label: "Poison", dps: best("poison") },
    { label: "Damage over time", dps: best("dot") },
  ].filter((a) => a.dps > 0);
  const ailDamage = ailments.reduce((a, b) => a + b.dps * seconds, 0);
  const totalDamage = sim.total + bgDamage + ailDamage;

  const skillOf = (s: { group: number; skill: number }) => skills?.find((x) => x.group === s.group && x.skill === s.skill);
  const setStep = (id: string, patch: Partial<Step>) => save({ ...state, steps: state.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const move = (i: number, d: number) => {
    const steps = [...state.steps];
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    save({ ...state, steps });
  };

  if (error) return <div className="page-inner"><div className="banner warn">{error}</div></div>;
  if (!skills) return <div className="page-inner"><p className="muted">Reading the skills…</p></div>;
  const castable = skills.filter((s) => kindOf(s) === "cast" || kindOf(s) === "unknown");
  const autos = skills.filter((s) => kindOf(s) === "auto");

  return (
    <div className="page-inner dummy-page">
      <div className="page-head">
        <h2>Dummy</h2>
        <div className="row-actions dummy-length">
          <span className="muted small">Fight length</span>
          {[5, 10, 30, 60].map((n) => (
            <button key={n} className={`btn small ${seconds === n ? "primary" : "ghost"}`} onClick={() => save({ ...state, seconds: n })}>
              {n} s
            </button>
          ))}
          <input type="number" min={1} max={600} value={state.seconds} aria-label="Fight length in seconds" onChange={(e) => save({ ...state, seconds: Number(e.target.value) || 1 })} />
        </div>
      </div>

      <div className="dummy-grid">
        <section className="card">
          <h3>Rotation</h3>
          <p className="muted small">Used in this order, again and again until the end of the fight. A skill still on cooldown waits.</p>
          <ol className="dummy-steps">
            {state.steps.map((s, i) => {
              const sk = skillOf(s);
              const inf = useOf(keysOf(s, false), info);
              const infUse = s.infusion?.on ? useOf(keysOf(s, true), info) : undefined;
              const p = sim.perStep.get(s.id);
              return (
                <li key={s.id} style={{ borderLeftColor: COLORS[i % COLORS.length] }}>
                  <div className="dummy-step-main">
                    <select
                      value={skillKey(s)}
                      aria-label="Skill"
                      onChange={(e) => {
                        const [group, skill] = e.target.value.split(":").map(Number);
                        const next = skills.find((x) => x.group === group && x.skill === skill);
                        setStep(s.id, { group, skill, statSets: [next?.statSets[0]?.index ?? 1], infusion: undefined, combo: undefined });
                      }}
                    >
                      {castable.map((x) => (
                        <option key={skillKey(x)} value={skillKey(x)}>
                          {x.name}
                          {x.groupLabel && x.groupLabel !== x.name ? ` (${x.groupLabel})` : ""}
                        </option>
                      ))}
                    </select>
                    {sk && sk.statSets.length > 1 && (
                      <span className="dummy-variants" role="group" aria-label="Parts of one use">
                        {sk.statSets.map((v) => {
                          const on = s.statSets.includes(v.index);
                          return (
                            <button
                              key={v.index}
                              className={`chip ${on ? "on" : ""}`}
                              aria-pressed={on}
                              title={on ? "Counted in each use: click to leave it out" : "Click to count it in each use"}
                              onClick={() => {
                                const next = on ? s.statSets.filter((x) => x !== v.index) : [...s.statSets, v.index].sort((a, b) => a - b);
                                if (next.length) setStep(s.id, { statSets: next });
                              }}
                            >
                              {v.label}
                            </button>
                          );
                        })}
                      </span>
                    )}
                    {sk && canInfuse(sk) && (
                      <span className="dummy-infusion" title="Uses that consume an infusion: the first ones of the step in each window. Only this page counts them; the build's numbers do not change.">
                        <label className="check small">
                          <input
                            type="checkbox"
                            checked={!!s.infusion?.on}
                            onChange={(e) => setStep(s.id, { infusion: { n: s.infusion?.n ?? 1, every: s.infusion?.every ?? 10, on: e.target.checked } })}
                          />
                          {infusionLabel(sk)}
                        </label>
                        {s.infusion?.on && (
                          <>
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={s.infusion.n}
                              aria-label="Infused uses per window"
                              onChange={(e) => setStep(s.id, { infusion: { ...s.infusion!, n: Math.max(1, Math.min(50, Number(e.target.value) || 1)) } })}
                            />
                            <span className="muted small">every</span>
                            <input
                              type="number"
                              min={1}
                              max={600}
                              value={s.infusion.every}
                              aria-label="Window in seconds"
                              onChange={(e) => setStep(s.id, { infusion: { ...s.infusion!, every: Math.max(1, Math.min(600, Number(e.target.value) || 1)) } })}
                            />
                            <span className="muted small">s</span>
                          </>
                        )}
                      </span>
                    )}
                    {sk?.combo && (
                      <label className="dummy-count" title="Combo count when this skill is used (the build's Configuration is not changed)">
                        Combo
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={s.combo ?? 0}
                          onChange={(e) => setStep(s.id, { combo: Math.max(0, Math.min(50, Number(e.target.value) || 0)) || undefined })}
                        />
                      </label>
                    )}
                    <label className="dummy-count" title="Uses in a row">
                      ×
                      <input type="number" min={1} max={20} value={s.count} onChange={(e) => setStep(s.id, { count: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} />
                    </label>
                    <span className="dummy-step-tools">
                      <button className="btn ghost small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                        ↑
                      </button>
                      <button className="btn ghost small" disabled={i === state.steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                        ↓
                      </button>
                      <button className="btn ghost small" onClick={() => save({ ...state, steps: state.steps.filter((x) => x.id !== s.id) })} aria-label="Remove the step">
                        ✕
                      </button>
                    </span>
                  </div>
                  <div className="dummy-step-nums muted small">
                    {inf ? (
                      inf.time ? (
                        <>
                          {fmt(inf.damage)} per use · {inf.time.toFixed(2)} s
                          {inf.cooldown ? ` · ${inf.cooldown.toFixed(2)} s cooldown` : ""}
                          {s.infusion?.on && sk ? (infUse ? ` · ${fmt(infUse.damage)} per ${infusionLabel(sk)} use` : " · measuring the infused use…") : ""}
                          {p ? ` · ${p.uses} use${p.uses > 1 ? "s" : ""}${p.infused ? ` (${p.infused} infused)` : ""}, ${fmt(p.damage)} in the fight` : " · not used in this fight"}
                        </>
                      ) : (
                        "This skill has no use time: it cannot be cast in a rotation."
                      )
                    ) : (
                      "Measuring…"
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {!castable.length && <p className="muted small">No damaging skill of this build is cast by hand: everything below fires on its own.</p>}
          <button
            className="btn small"
            disabled={!castable.length}
            onClick={() => {
              const last = state.steps[state.steps.length - 1];
              const base = last ?? { group: castable[0].group, skill: castable[0].skill, statSets: [castable[0].statSets[0]?.index ?? 1], count: 1 };
              save({ ...state, steps: [...state.steps, { ...base, id: newId(), count: 1 }] });
            }}
          >
            Add a step
          </button>

          {autos.length > 0 && (
            <>
              <h4>Running all fight</h4>
              <p className="muted small">Triggered skills and skills that fire on their own use no cast time: their own DPS counts over the whole fight.</p>
              <div className="dummy-bg">
                {autos
                  .map((s) => (
                    <label key={skillKey(s)} className="check">
                      <input
                        type="checkbox"
                        checked={state.background.includes(skillKey(s))}
                        onChange={(e) =>
                          save({ ...state, background: e.target.checked ? [...state.background, skillKey(s)] : state.background.filter((k) => k !== skillKey(s)) })
                        }
                      />
                      {s.name}
                      {s.groupLabel && s.groupLabel !== s.name ? ` (${s.groupLabel})` : ""}
                    </label>
                  ))}
              </div>
            </>
          )}
        </section>

        <section className="card dummy-result">
          <h3>Over {seconds} seconds</h3>
          <div className="dummy-kpis">
            <div>
              <div className="dummy-kpi">{fmt(totalDamage / seconds)}</div>
              <div className="muted small">Rotation DPS{measuring ? " (measuring…)" : ""}</div>
            </div>
            <div>
              <div className="dummy-kpi">{fmt(totalDamage)}</div>
              <div className="muted small">Total damage</div>
            </div>
          </div>

          <div className="dummy-timeline" aria-label="Timeline of the casts">
            {sim.casts.map((c, i) => (
              <span
                key={i}
                style={{ left: `${(c.start / seconds) * 100}%`, width: `${((c.end - c.start) / seconds) * 100}%`, background: COLORS[c.step % COLORS.length] }}
                className={c.infused ? "infused" : undefined}
                title={`${skillOf(state.steps[c.step])?.name ?? ""}${c.infused ? " (infused)" : ""} at ${c.start.toFixed(2)} s`}
              />
            ))}
          </div>
          <div className="dummy-scale muted small">
            <span>0 s</span>
            <span>{sim.idle > 0.01 ? `${sim.idle.toFixed(1)} s without a cast` : ""}</span>
            <span>{seconds} s</span>
          </div>

          <table className="dummy-table">
            <tbody>
              {state.steps.map((s, i) => {
                const p = sim.perStep.get(s.id);
                if (!p) return null;
                const sk = skillOf(s);
                const v = sk && sk.statSets.length > 1 ? sk.statSets.filter((x) => s.statSets.includes(x.index)).map((x) => x.label).join(" + ") : "";
                return (
                  <tr key={s.id}>
                    <td>
                      <span className="dummy-dot" style={{ background: COLORS[i % COLORS.length] }} />
                      {sk?.name}
                      {v ? <span className="muted"> ({v})</span> : null}
                      {p.infused ? <span className="muted"> · {p.infused} infused</span> : null}
                    </td>
                    <td className="num">{fmt(p.damage)}</td>
                    <td className="num muted">{totalDamage > 0 ? `${((p.damage / totalDamage) * 100).toFixed(1)}%` : ""}</td>
                  </tr>
                );
              })}
              {background.map(({ s, inf }) =>
                inf ? (
                  <tr key={skillKey(s)}>
                    <td>{s.name} ({s.triggered ? "triggered" : "on its own"})</td>
                    <td className="num">{fmt(((inf.hitDps ?? 0) + (inf.minionDps ?? 0)) * seconds)}</td>
                    <td className="num muted">{totalDamage > 0 ? `${((((inf.hitDps ?? 0) + (inf.minionDps ?? 0)) * seconds) / totalDamage * 100).toFixed(1)}%` : ""}</td>
                  </tr>
                ) : null,
              )}
              {ailments.map((a) => (
                <tr key={a.label}>
                  <td>{a.label} (the strongest, kept up)</td>
                  <td className="num">{fmt(a.dps * seconds)}</td>
                  <td className="num muted">{totalDamage > 0 ? `${(((a.dps * seconds) / totalDamage) * 100).toFixed(1)}%` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

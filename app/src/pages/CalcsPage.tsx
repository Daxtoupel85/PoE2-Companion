// Calculations page: visual summary (damage by type, control, defences, EHP) and the full
// detail of PoB's Calcs tab, each value opening its calculation breakdown.
import { useMemo, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt, usePageData } from "../hooks";
import { BreakdownModal, Segs, segsText } from "../components/ui";
import { Board } from "../components/Board";
import { MainSkillCard } from "./SkillsPage";

const TYPE_FR: Record<string, { label: string; color: string }> = {
  Physical: { label: "Physical", color: "var(--phys)" },
  Fire: { label: "Fire", color: "var(--fire)" },
  Cold: { label: "Cold", color: "var(--cold)" },
  Lightning: { label: "Lightning", color: "var(--lightning)" },
  Chaos: { label: "Chaos", color: "var(--chaos)" },
};

export function CalcsPage() {
  const [tab, setTab] = useState<"summary" | "detail">("summary");
  return (
    <div className="page-inner wide">
      <div className="page-head">
        <h2>Calculations</h2>
        <div className="segmented">
          <button className={tab === "summary" ? "active" : ""} onClick={() => setTab("summary")}>
            Summary
          </button>
          <button className={tab === "detail" ? "active" : ""} onClick={() => setTab("detail")}>
            Full detail
          </button>
        </div>
      </div>
      <CalcsSkill />
      {tab === "summary" ? <SummaryView /> : <DetailView />}
    </div>
  );
}

// The skill the numbers are for: same choices as on the Skills tab
function CalcsSkill() {
  const { data } = usePageData(api.getSkills);
  if (!data || data.groups.length === 0) return null;
  return <MainSkillCard main={data.main} groups={data.groups} />;
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function SummaryView() {
  const { data, error } = usePageData(api.getSummary);
  if (error) return <p className="neg">{error}</p>;
  if (!data) return <p className="muted">Calculating…</p>;
  const o = data.out;
  const v = (k: string) => o[k] ?? 0;
  const totalHit = data.types.reduce((s, t) => s + t.hit, 0);
  const ailments = [
    { label: "Ignite (DPS)", value: o.IgniteDPS ?? o.TotalIgniteDPS },
    { label: "Bleed (DPS)", value: o.BleedDPS ?? o.TotalBleedDPS },
    { label: "Poison (DPS)", value: o.PoisonDPS ?? o.TotalPoisonDPS },
    { label: "Damage over time", value: o.TotalDotDPS ?? o.TotalDot },
  ].filter((a) => a.value);
  const dealt = new Set<string>(data.types.filter((t) => t.hit > 0).map((t) => t.type));
  const resRows = (data.enemyRes ?? []).filter((r) => dealt.has(r.type));

  return (
    <Board
      id="calcs-summary"
      items={[
        {
          id: "attack",
          title: "Offence",
          span: 2,
          body: (
            <div className="calc-flow">
              <div className="kpis">
                <Kpi label="Combined DPS" value={fmt(v("CombinedDPS"))} accent />
                <Kpi label="Hit DPS" value={fmt(v("TotalDPS"))} />
                {o.FullDPS ? <Kpi label="Full DPS (all skills)" value={fmt(v("FullDPS"))} /> : null}
                <Kpi label="Average hit" value={fmt(v("AverageHit"))} />
                <Kpi label={data.isAttack ? "Attacks / s" : "Casts / s"} value={fmt(v("Speed"), 2)} />
                <Kpi label="Crit chance" value={`${fmt(v("CritChance"), 2)}%`} />
                {v("CritMultiplier") > 0 && <Kpi label="Crit multiplier" value={`×${fmt(v("CritMultiplier"), 2)}`} />}
                {data.isAttack && <Kpi label="Hit chance" value={`${fmt(v("HitChance"))}%`} />}
              </div>
              {(v("AverageHit") > 0 || totalHit > 0) && !(v("TotalDPS") > 0) && (
                <p className="calc-note">
                  Path of Building computes a hit for this skill but no hit DPS (its own calculation, the same in Path of
                  Building): only its damage over time and ailments count in its DPS. Skills that build stages while
                  channelled (Incinerate…) are not fully calculated yet.
                </p>
              )}
              {totalHit > 0 ? (
                <section className="calc-flow">
                  <h4>Damage by type (average hit)</h4>
                  <div className="stackbar">
                    {data.types
                      .filter((t) => t.hit > 0)
                      .map((t) => (
                        <div
                          key={t.type}
                          style={{ width: `${(t.hit / totalHit) * 100}%`, background: TYPE_FR[t.type].color }}
                          title={`${TYPE_FR[t.type].label}: ${fmt(t.hit)}`}
                        />
                      ))}
                  </div>
                  <table className="grid compact">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th className="num">Min – max</th>
                        <th className="num">Average</th>
                        <th className="num">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.types
                        .filter((t) => t.hit > 0 || t.max > 0)
                        .map((t) => (
                          <tr key={t.type}>
                            <td>
                              <span className="dot" style={{ background: TYPE_FR[t.type].color }} /> {TYPE_FR[t.type].label}
                            </td>
                            <td className="num">{t.max > 0 ? `${fmt(t.min)} – ${fmt(t.max)}` : "—"}</td>
                            <td className="num">{fmt(t.hit)}</td>
                            <td className="num">{fmt((t.hit / totalHit) * 100, 1)}%</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </section>
              ) : (
                <p className="muted small">The main skill deals no direct damage.</p>
              )}
              {resRows.length > 0 && (
                <section className="calc-flow">
                  <h4>Enemy resistance and penetration</h4>
                  <table className="grid compact">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th className="num">Enemy resistance</th>
                        <th className="num">Your penetration</th>
                        <th className="num">Resistance on hit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resRows.map((r) => (
                        <tr key={r.type}>
                          <td>
                            <span className="dot" style={{ background: TYPE_FR[r.type].color }} /> {TYPE_FR[r.type].label}
                          </td>
                          <td className={`num ${r.resist < 0 ? "pos" : ""}`}>{fmt(r.resist)}%</td>
                          <td className="num">
                            {r.pen ? `${fmt(r.pen)}%` : "—"}
                            {r.wasted > 0 && <span className="muted"> ({fmt(r.wasted)}% unused)</span>}
                          </td>
                          <td className={`num ${r.effective < 0 ? "pos" : ""}`}>{fmt(r.effective)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="muted small">
                    Use curses and exposure to push enemy resistance below 0% (penetration stops at 0%), and set the boss type in Configuration.
                  </p>
                </section>
              )}
              {ailments.length > 0 && (
                <div className="kpis small-kpis">
                  {ailments.map((a) => (
                    <Kpi key={a.label} label={a.label} value={fmt(a.value ?? 0)} />
                  ))}
                </div>
              )}
              {data.skillDps.length > 0 && (
                <section className="calc-flow">
                  <h4>DPS by skill (ticked for Full DPS)</h4>
                  <ul className="bars">
                    {data.skillDps.map((s, i) => {
                      const max = Math.max(...data.skillDps.map((x) => x.dps * x.count));
                      return (
                        <li key={i}>
                          <span className="bar-label">
                            {s.count > 1 ? `${s.count}× ` : ""}
                            {s.name}
                            {s.part ? <span className="muted"> ({s.part})</span> : null}
                            {s.trigger ? <span className="muted"> (by {s.trigger})</span> : s.source ? <span className="muted"> ({s.source})</span> : null}
                          </span>
                          <span className="bar-track">
                            <span className="bar-fill" style={{ width: `${((s.dps * s.count) / max) * 100}%` }} />
                          </span>
                          <span className="bar-value">{fmt(s.dps * s.count)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          ),
        },
        {
          id: "ailments",
          title: "Ailments and control",
          body: (
            <div className="calc-flow">
              <dl className="kv">
                <Kv
                  label="Shock chance"
                  value={data.shockBlock ? `cannot shock (${data.shockBlock})` : pct(o.ShockChance)}
                  color="var(--lightning)"
                />
                {o.ShockChance ? <Kv label="Shock effect" value={`×${fmt(o.ShockEffectMod ?? 1, 2)}`} color="var(--lightning)" /> : null}
                <Kv label="Ignite chance" value={pct(o.IgniteChance)} color="var(--fire)" />
                <Kv label="Freeze chance" value={pct(o.FreezeChance)} color="var(--cold)" />
                <Kv label="Bleed chance" value={pct(o.BleedChance)} color="var(--phys)" />
                <Kv label="Poison chance" value={pct(o.PoisonChance)} color="var(--chaos)" />
                <Kv label="Freeze buildup / hit" value={pct(o.FreezeBuildupAvg)} color="var(--cold)" />
                <Kv label="Electrocute buildup / hit" value={pct(o.ElectrocuteBuildupAvg)} color="var(--lightning)" />
                <Kv label="Heavy stun buildup / hit" value={pct(o.HeavyStunBuildupAvg)} />
                <Kv label="Pin buildup / hit" value={pct(o.PinBuildupAvg)} />
                <Kv label="Enemy ailment threshold" value={o.EnemyAilmentThreshold ? fmt(o.EnemyAilmentThreshold) : undefined} />
                <Kv label="Armour break / hit" value={o.ArmourBreakPerHit ? fmt(o.ArmourBreakPerHit) : undefined} />
                <Kv label="Culling" value={pct(o.CullPercent)} />
                <Kv label="Knockback chance" value={pct(o.KnockbackChance)} />
              </dl>
            </div>
          ),
        },
        {
          id: "pools",
          title: "Pools and recovery",
          body: (
            <div className="calc-flow">
              <dl className="kv">
                <Kv
                  label="Life"
                  value={
                    o.Life
                      ? `${fmt(v("Life"))}${o.LifeUnreserved !== undefined && o.LifeUnreserved !== o.Life ? ` (unreserved ${fmt(v("LifeUnreserved"))})` : ""}`
                      : undefined
                  }
                  color="var(--life)"
                />
                <Kv label="Energy shield" value={o.EnergyShield ? fmt(v("EnergyShield")) : undefined} color="var(--es)" />
                <Kv
                  label="Mana"
                  value={
                    o.Mana
                      ? `${fmt(v("Mana"))}${o.ManaUnreserved !== undefined && o.ManaUnreserved !== o.Mana ? ` (unreserved ${fmt(v("ManaUnreserved"))})` : ""}`
                      : undefined
                  }
                  color="var(--mana)"
                />
                <Kv label="Spirit" value={o.Spirit ? `${fmt(v("SpiritUnreserved"))} / ${fmt(v("Spirit"))} unreserved` : undefined} color="var(--spirit)" />
                <Kv label="Life regen / s" value={o.LifeRegenRecovery ? fmt(v("LifeRegenRecovery"), 1) : undefined} />
                <Kv label="Mana regen / s" value={o.ManaRegenRecovery ? fmt(v("ManaRegenRecovery"), 1) : undefined} />
                <Kv label="Mana cost" value={o.ManaCost ? fmt(v("ManaCost"), 1) : undefined} />
                <Kv label="Movement speed" value={o.EffectiveMovementSpeedMod ? `${fmt((v("EffectiveMovementSpeedMod") - 1) * 100)}%` : undefined} />
              </dl>
              <h4>Attributes</h4>
              <div className="attrs">
                <Attr label="Str" v={v("Str")} req={v("ReqStr")} color="#e0705a" />
                <Attr label="Dex" v={v("Dex")} req={v("ReqDex")} color="#6fcf7f" />
                <Attr label="Int" v={v("Int")} req={v("ReqInt")} color="#6f9cf0" />
              </div>
            </div>
          ),
        },
        {
          id: "resists",
          title: "Resistances",
          body: (
            <div className="calc-flow">
              {(["Fire", "Cold", "Lightning", "Chaos"] as const).map((t) => {
                const res = v(`${t}Resist`);
                const missing = v(`Missing${t}Resist`);
                const max = res + missing;
                const over = v(`${t}ResistOverCap`);
                return (
                  <div key={t} className="resist">
                    <span className="resist-label" style={{ color: TYPE_FR[t].color }}>
                      {TYPE_FR[t].label}
                    </span>
                    <span className="resist-track">
                      <span className="resist-fill" style={{ width: `${Math.max(0, Math.min(100, res))}%`, background: TYPE_FR[t].color }} />
                      <span className="resist-cap" style={{ left: `${Math.min(100, max)}%` }} title={`Maximum: ${fmt(max)}%`} />
                    </span>
                    {t === "Chaos" && o.ChaosImmune ? (
                      <span className="resist-value" title="Immune to chaos damage">immune</span>
                    ) : (
                      <span className={`resist-value ${res < 0 ? "neg" : missing > 0 ? "warn-text" : ""}`}>
                        {fmt(res)}%{over > 0 && <span className="muted small"> (+{fmt(over)})</span>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ),
        },
        {
          id: "defences",
          title: "Defences",
          body: (
            <div className="calc-flow">
              <dl className="kv">
                <Kv label="Armour" value={o.Armour ? fmt(v("Armour")) : undefined} />
                <Kv label="Physical damage reduction" value={pct(o.PhysicalDamageReduction)} />
                <Kv label="Evasion" value={o.Evasion ? `${fmt(v("Evasion"))} (${fmt(v("EvadeChance"))}%)` : undefined} />
                <Kv label="Deflection" value={o.DeflectionRating ? `${fmt(v("DeflectionRating"))} (${fmt(v("DeflectChance"))}%)` : undefined} />
                <Kv label="Block" value={pct(o.EffectiveBlockChance ?? o.BlockChance)} />
                <Kv label="Spell block" value={pct(o.EffectiveSpellBlockChance ?? o.SpellBlockChance)} />
                <Kv label="Stun threshold" value={o.StunThreshold ? fmt(v("StunThreshold")) : undefined} />
                <Kv label="Stun avoidance" value={pct(o.StunAvoidChance)} />
                <Kv label="Ailment threshold" value={o.AilmentThreshold ? fmt(v("AilmentThreshold")) : undefined} />
              </dl>
            </div>
          ),
        },
        {
          id: "ehp",
          title: "Survivability (Effective Health Pool)",
          body: (
            <div className="calc-flow">
              <div className="kpis">
                <Kpi label="Total EHP" value={fmt(v("TotalEHP"))} accent />
              </div>
              <h4>Maximum hit taken</h4>
              <ul className="bars">
                {data.types.map((t) => {
                  const max = Math.max(...data.types.map((x) => x.maxHit ?? 0));
                  return (
                    <li key={t.type}>
                      <span className="bar-label" style={{ color: TYPE_FR[t.type].color }}>
                        {TYPE_FR[t.type].label}
                      </span>
                      <span className="bar-track">
                        <span className="bar-fill" style={{ width: `${((t.maxHit ?? 0) / (max || 1)) * 100}%`, background: TYPE_FR[t.type].color }} />
                      </span>
                      <span className="bar-value">{fmt(t.maxHit ?? 0)}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="muted small">Set the enemy's level, boss type and damage in Configuration to change these numbers.</p>
            </div>
          ),
        },
      ]}
    />
  );
}

function pct(v?: number) {
  return v ? `${fmt(v, v < 10 ? 1 : 0)}%` : undefined;
}

function Kpi({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`kpi ${accent ? "accent" : ""}`}>
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
    </div>
  );
}

function Kv({ label, value, color }: { label: string; value?: string; color?: string }) {
  if (value === undefined) return null;
  return (
    <div className="kv-row">
      <dt>{label}</dt>
      <dd style={color ? { color } : undefined}>{value}</dd>
    </div>
  );
}

function Attr({ label, v, req, color }: { label: string; v: number; req: number; color: string }) {
  return (
    <div className="attr" style={{ borderColor: color }}>
      <strong style={{ color }}>{fmt(v)}</strong>
      <span className="muted small">
        {label}
        {req > 0 && <span className={req > v ? "neg" : ""}> · required {fmt(req)}</span>}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Full detail (PoB's Calcs tab)
// ---------------------------------------------------------------------------

const BUFF_MODES = [
  { val: "EFFECTIVE", label: "Effective (against the configured enemy)" },
  { val: "COMBAT", label: "In combat" },
  { val: "BUFFED", label: "Buffed" },
  { val: "UNBUFFED", label: "Unbuffed" },
];

/** PoB's calc sections gathered by theme, so related numbers sit in one panel (wide panels for the wide tables). */
const CALC_GROUPS: { id: string; title: string; ids: string[]; span?: number }[] = [
  { id: "hit", title: "Hit damage", ids: ["HitDamage"], span: 2 },
  { id: "speed", title: "Speed, crits and accuracy", ids: ["Speed", "Crit", "HitChance"] },
  { id: "dot", title: "Damage over time", ids: ["Dot", "Ignite", "Bleed", "Poison", "Decay"], span: 2 },
  { id: "skill", title: "Skill stats", ids: ["SkillTypeStats", "Warcries", "Impale"] },
  { id: "effects", title: "Ailments, leech and other effects", ids: ["EleAilments", "LeechGain", "MiscEffects"], span: 2 },
  { id: "attributes", title: "Attributes", ids: ["Attributes"] },
  { id: "pools", title: "Life, mana, spirit and energy shield", ids: ["Life", "Mana", "Spirit", "EnergyShield", "Ward"], span: 2 },
  { id: "mitigation", title: "Resistances, armour and evasion", ids: ["Resist", "Armour", "Evasion"], span: 2 },
  { id: "avoidance", title: "Avoidance and other defences", ids: ["DamageAvoidance", "MiscDefences"] },
  { id: "taken", title: "Damage taken", ids: ["DamageTaken"], span: 2 },
  { id: "flasks", title: "Flasks, rage and charges", ids: ["Flasks", "Rage", "Charges"] },
];
const OPEN_KEY = "calcs:open";
/** Result rows (totals, DPS, pools) stand out from the lines that build them up. */
function rowKind(label: string) {
  if (/^(total|skill dps|skill average hit|effective hit pool|effective dot pool|total pool|time before death|crit chance|casts per second|attacks per second)\b/i.test(label.trim())) return "calc-result";
  return undefined;
}
const PLAIN_KEY = "calcs:plain";

function DetailView() {
  const store = useStore();
  const { data, error, reload } = usePageData(api.getCalcs);
  const [q, setQ] = useState("");
  // Folded / unfolded sub-sections, kept between sessions
  const [open, setOpenState] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}");
    } catch {
      return {};
    }
  });
  const setOpen = (f: (o: Record<string, boolean>) => Record<string, boolean>) =>
    setOpenState((o) => {
      const next = f(o);
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      return next;
    });
  const [detail, setDetail] = useState<{ title: string; ref: string } | null>(null);
  // Panels (moved and resized freely) or a plain list of the numbers, one theme after the other
  const [plain, setPlainState] = useState(() => localStorage.getItem(PLAIN_KEY) === "1");
  const setPlain = (v: boolean) => {
    setPlainState(v);
    if (v) localStorage.setItem(PLAIN_KEY, "1");
    else localStorage.removeItem(PLAIN_KEY);
  };

  const filtered = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    if (!s) return data.sections;
    return data.sections
      .map((sec) => ({
        ...sec,
        subs: sec.subs
          .map((sub) => ({
            ...sub,
            rows: sub.label.toLowerCase().includes(s) ? sub.rows : sub.rows.filter((r) => (r.label ?? "").toLowerCase().includes(s)),
          }))
          .filter((sub) => sub.rows.length > 0),
      }))
      .filter((sec) => sec.subs.length > 0);
  }, [data, q]);

  if (error) return <p className="neg">{error}</p>;
  if (!data) return <p className="muted">Calculating…</p>;

  // Sections gathered by theme; a section no group names gets its own panel
  const byId = new Map(filtered.map((sec) => [sec.id, sec]));
  const named = new Set(CALC_GROUPS.flatMap((g) => g.ids));
  const groups = [
    ...CALC_GROUPS.map((g) => ({ ...g, secs: g.ids.map((id) => byId.get(id)).filter((x): x is api.CalcSection => !!x) })),
    ...filtered.filter((sec) => !named.has(sec.id)).map((sec) => ({ id: sec.id, title: sec.subs[0]?.label ?? sec.id, span: undefined, secs: [sec] })),
  ].filter((g) => g.secs.length > 0);

  const setInput = async (key: string, value: unknown) => {
    try {
      await api.setCalcsInput(key, value);
      await reload();
    } catch (e) {
      store.setError(String(e));
    }
  };

  return (
    <>
      <div className="toolbar">
        <label className="field">
          <span>Skill</span>
          <select value={data.skill} onChange={(e) => setInput("skill_number", Number(e.target.value))}>
            {data.skills.map((s) => (
              <option key={s.index} value={s.index}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Mode</span>
          <select value={data.buffMode} onChange={(e) => setInput("misc_buffMode", e.target.value)}>
            {BUFF_MODES.map((m) => (
              <option key={m.val} value={m.val}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {data.hasMinion && (
          <label className="check">
            <input type="checkbox" checked={data.showMinion} onChange={(e) => setInput("showMinion", e.target.checked)} /> Minion stats
          </label>
        )}
        <label className="field grow">
          <span>Filter</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. crit, resist, leech" />
        </label>
        <div className="seg-toggle small" role="group" aria-label="Layout">
          <button className={plain ? "" : "on"} aria-pressed={!plain} onClick={() => setPlain(false)} title="Panels you can move and resize">
            Panels
          </button>
          <button className={plain ? "on" : ""} aria-pressed={plain} onClick={() => setPlain(true)} title="Just the numbers, one theme after the other">
            List
          </button>
        </div>
      </div>
      <p className="muted small calc-hint">Click a value to see how the engine calculated it.</p>
      {plain ? (
        <div className="calc-plain">
          {groups.map((g) => (
            <section key={g.id} className={`calc-plain-group ${g.id === "hit" || g.id === "taken" ? "wide" : ""}`} style={g.secs[0].colour ? ({ "--sec": g.secs[0].colour } as React.CSSProperties) : undefined}>
              <h3>{g.title}</h3>
              {groupBody(g)}
            </section>
          ))}
        </div>
      ) : (
        <Board
          id={q ? "calcs-groups-filter2" : "calcs-groups2"}
          minCol={380}
          // The two wide panels first, one under the other: the narrow ones then stack beside and below them without holes
          items={[...groups.filter((g) => g.id === "hit" || g.id === "taken"), ...groups.filter((g) => g.id !== "hit" && g.id !== "taken")].map((g) => ({
            id: g.id,
            title: g.title,
            // Wide: only the tables with one column per damage type. Every other panel is one column wide, its
            // sections one under the other, so the panels stack without leaving holes.
            span: g.id === "hit" || g.id === "taken" ? 2 : undefined,
            accent: g.secs[0].colour ?? undefined,
            body: groupBody(g),
          }))}
        />
      )}
      {detail && <BreakdownModal title={detail.title} load={() => api.calcBreakdown(detail.ref)} onClose={() => setDetail(null)} />}
    </>
  );

  function groupBody(g: (typeof groups)[number]) {
    return (
            <div className={`calc-group ${g.secs.length > 1 ? "multi" : ""}`}>
              {g.secs.map((sec) => (
                <div key={sec.id} className="calc-sec" style={sec.colour ? ({ "--sec": sec.colour } as React.CSSProperties) : undefined}>
                  {sec.subs.map((sub, si) => {
                    const key = `${sec.id}/${sub.label}`;
                    const isOpen = q ? true : (open[key] ?? !sub.collapsed);
                    // Columns per damage type: each column takes the colour of its heading (Physical, Fire…)
                    const head = sub.rows.find((r) => !r.label);
                    const colColour = head ? head.cells.map((c) => c.segs?.find((x) => x.c)?.c) : [];
                    return (
                      <div key={si} className="calc-sub">
                        <button className="calc-sub-head" onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))} aria-expanded={isOpen}>
                          <span className="chev">{isOpen ? "▾" : "▸"}</span>
                          <span className="calc-sub-title">{sub.label}</span>
                          {sub.extra && <span className="muted small"> {sub.extra}</span>}
                        </button>
                        {isOpen && (
                          <table className={`calc-table ${sub.rows.some((r) => r.cells.length > 1) ? "cols" : ""}`}>
                            <tbody>
                              {sub.rows.map((r, ri) => (
                                <tr key={ri} className={r.label ? (rowKind(r.label) ?? "") : "calc-header-row"}>
                                  <th style={r.color ? { color: r.color } : undefined}>{r.label ?? ""}</th>
                                  {r.cells.map((c, ci) => (
                                    <td
                                      key={ci}
                                      style={r.label && colColour[ci] ? ({ "--col": colColour[ci] } as React.CSSProperties) : undefined}
                                      className={`${c.ref && r.label ? "clickable" : ""} ${r.label && colColour[ci] ? "typed" : ""} ${/^\s*-\d/.test(segsText(c.segs)) ? "minus" : ""}`}
                                      onClick={c.ref && r.label ? () => setDetail({ title: `${r.label}: ${segsText(c.segs)}`, ref: c.ref! }) : undefined}
                                    >
                                      <Segs segs={c.segs} />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
    );
  }
}

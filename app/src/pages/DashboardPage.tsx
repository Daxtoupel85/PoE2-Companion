// Dashboard: build overview (key numbers, equipment, skills dealing the most DPS,
// ascendancy, zoomable mini tree). Equal-height, movable blocks.
import { useEffect, useMemo, useState } from "react";
import { RenameBuildModal } from "../components/RenameBuild";
import * as api from "../api";
import { useStore } from "../store";
import { fmt, usePageData, useSkillDps } from "../hooks";
import { Board } from "../components/Board";
import { EquipmentDoll } from "../components/EquipmentDoll";
import { TreeCanvas, type TreeData, type TreeNode } from "../components/TreeCanvas";
import { jewelMap } from "../components/sprites";
import { SpriteIcon } from "../components/sprites";
import { loadTreeData } from "./TreePage";
import { focusOn, goToPage } from "../nav";
import { AtlasSummary } from "../components/AtlasSummary";
import { TreeJewels } from "../components/TreeJewels";
import { NotesPreview } from "./NotesPage";
import { GroupIcon } from "../components/SkillCards";
import { hoverTip } from "../components/hovertip";
import { bestUpgrades, statAdvice, type AdviceKind, type Metric, type StatAdvice, type UpgradeSlot } from "../theorycraft";


export function DashboardPage() {
  const store = useStore();
  const { data: sum } = usePageData(api.getSummary);
  const { data: items } = usePageData(api.getItems);
  const { data: skills } = usePageData(api.getSkills);
  const dps = useSkillDps();
  const { data: state } = usePageData(api.treeState);
  const [tree, setTree] = useState<TreeData | null>(null);
  useEffect(() => {
    loadTreeData(state?.version).then(setTree, () => {});
  }, [state?.version]);

  const [renaming, setRenaming] = useState(false);
  const ov = store.overview!;
  const o = sum?.out ?? {};
  const v = (k: string) => o[k] ?? 0;
  const loading = <p className="muted">Loading…</p>;

  return (
    <div className="page-inner dashboard">
      <div className="dash-hero">
        <div>
          <h1 className="dash-title">
            {ov.name || "Untitled build"}
            <button className="icon-btn rename-btn" onClick={() => setRenaming(true)} title="Rename this build" aria-label="Rename this build">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
          </h1>
          {renaming && <RenameBuildModal onClose={() => setRenaming(false)} />}
          <div className="muted">
            {ov.ascendancy ?? ov.className}, level {ov.level}
            {ov.mainSkill ? `, ${ov.mainSkill}` : ""}
          </div>
        </div>
        {sum && (
          <div className="dash-kpis">
            {v("HasFullDPS") > 0 && v("FullDPS") > 0 ? (
              <Kpi label="Full DPS" value={fmt(v("FullDPS"))} accent title="Sum of the skill groups marked Full DPS" />
            ) : (
              <Kpi label={v("MinionCombinedDPS") > 0 ? "DPS incl. minions" : "Combined DPS"} value={fmt(v("MainDPS"))} accent title="Main skill DPS, minions included" />
            )}
            <Kpi label="Life" value={fmt(v("Life"))} color="var(--life)" />
            {v("EnergyShield") > 0 && <Kpi label="Energy shield" value={fmt(v("EnergyShield"))} color="var(--es)" />}
            <Kpi label="Mana" value={fmt(v("Mana"))} color="var(--mana)" />
            <Kpi label="eHP" value={fmt(v("TotalEHP"))} />
            <Kpi
              label="Resistances"
              value={
                <>
                  <span style={{ color: "var(--fire)" }}>{fmt(v("FireResist"))}</span>
                  <span className="sep">/</span>
                  <span style={{ color: "var(--cold)" }}>{fmt(v("ColdResist"))}</span>
                  <span className="sep">/</span>
                  <span style={{ color: "var(--lightning)" }}>{fmt(v("LightningResist"))}</span>
                  <span className="sep">/</span>
                  <span style={{ color: "var(--chaos)" }} title={o.ChaosImmune ? "Immune to chaos damage" : undefined}>
                    {o.ChaosImmune ? "immune" : fmt(v("ChaosResist"))}
                  </span>
                </>
              }
            />
          </div>
        )}
      </div>

      <Board
        id="dashboard4"
        minCol={560}
        maxHeight={580}
        items={[
          {
            id: "equipment",
            title: "Equipment",
            extra: <PageLink page="items" />,
            // The doll and the jewels row under it, whole
            height: 680,
            body: items ? (
              <div className="equip-layout">
                <EquipmentDoll data={items} onSelect={(s) => focusOn({ kind: "items", slot: s.name })} />
                <TreeJewels data={items} onPick={(s) => focusOn({ kind: "items", slot: s.name })} />
              </div>
            ) : (
              loading
            ),
          },
          {
            id: "skills",
            title: "Skills by DPS",
            extra: <PageLink page="skills" />,
            body: skills ? (
              <TopSkills groups={skills.groups} dps={dps} main={skills.main.group} full={sum && sum.out.HasFullDPS ? { lines: sum.skillDps, total: sum.out.FullDPS ?? 0 } : null} />
            ) : (
              loading
            ),
          },
          {
            id: "tree",
            title: "Passive tree",
            extra: <PageLink page="tree" />,
            // The map fills its panel: it needs a height of its own
            height: 520,
            body: tree && state ? <MiniTree tree={tree} state={state} /> : loading,
          },
          {
            id: "ascendancy",
            title: "Ascendancy",
            extra: <PageLink page="tree" />,
            body: tree && state ? <AscendancyPanel tree={tree} state={state} /> : loading,
          },
          {
            id: "notes",
            title: "Notes",
            extra: <PageLink page="notes" />,
            body: <NotesPreview />,
          },
          {
            id: "stats",
            title: "Best stats",
            body: <BestStats />,
          },
          {
            id: "atlas",
            title: "Atlas (endgame)",
            extra: <PageLink page="endgame" />,
            // A map like the passive tree's: it needs a height of its own
            height: 520,
            body: <AtlasSummary />,
          },
        ]}
      />
    </div>
  );
}

function PageLink({ page }: { page: string }) {
  return (
    <button className="link-btn" onClick={() => goToPage(page)}>
      Open
    </button>
  );
}

function Kpi({ label, value, accent, color, title }: { label: string; value: React.ReactNode; accent?: boolean; color?: string; title?: string }) {
  return (
    <div className={`kpi ${accent ? "accent" : ""}`} title={title}>
      <div className="kpi-value" style={color ? { color } : undefined}>
        {value}
      </div>
      <div className="kpi-label">{label}</div>
    </div>
  );
}

/** Every skill group with its supports, ranked by DPS (engine numbers); groups without damage come last. Click = Skills tab. */
function TopSkills({
  groups,
  dps,
  main,
  full,
}: {
  groups: api.SkillGroup[];
  dps: { index: number; dps?: number; full?: number }[] | null;
  main: number;
  /** PoB's Full DPS breakdown and total, when the build uses Full DPS */
  full: { lines: api.Summary["skillDps"]; total: number } | null;
}) {
  const [showUtility, setShowUtility] = useState(false);
  // With Full DPS, a group in it shows its share of Full DPS, computed by PoB; the ignite, bleed or poison PoB counts
  // once for the whole build (the strongest) and culling get their own lines, as in PoB: the lines add up to Full DPS.
  const best = useMemo(() => (full?.lines ?? []).filter((s) => (/^Best /.test(s.name) || s.name === "Full Culling DPS") && s.dps > 0), [full]);
  const ranked = useMemo(() => {
    const byIdx = new Map((dps ?? []).map((d) => [d.index, d]));
    return groups
      .map((g) => {
        const r = byIdx.get(g.index);
        const d = r ? (full && g.fullDPS && r.full !== undefined ? r.full : (r.dps ?? 0)) : undefined;
        return { g, d, active: g.gems.find((x) => !x.support) };
      })
      .filter((x) => x.active)
      .sort((a, b) => (b.d ?? -1) - (a.d ?? -1) || a.g.index - b.g.index);
  }, [groups, dps, full]);
  if (ranked.length === 0) return <p className="muted">No skill in this build yet.</p>;
  // Check: once every group of Full DPS is known, the lines must make PoB's total. Anything left (a case this split
  // does not cover) shows on its own line rather than being hidden.
  const fullRows = ranked.filter((x) => x.g.fullDPS && x.g.enabled);
  const known = full && fullRows.every((x) => dps?.find((d) => d.index === x.g.index)?.full !== undefined);
  const rest = known ? full!.total - fullRows.reduce((a, x) => a + (x.d ?? 0), 0) - best.reduce((a, b) => a + b.dps, 0) : 0;
  const extra = Math.abs(rest) >= 1 ? [...best, { name: "Rest of Full DPS", dps: rest, count: 1 }] : best;
  const max = Math.max(1, ...ranked.map((x) => x.d ?? 0), ...extra.map((b) => b.dps));
  // Auras, buffs and other utility skills: one line, opened on demand.
  const utility = dps ? ranked.filter((x) => x.d === 0) : [];
  const shown = showUtility ? ranked : ranked.filter((x) => !utility.includes(x));
  return (
    <div className="top-skills">
      <ul>
        {shown.map(({ g, d, active }) => (
          <li key={g.index}>
            <button className="top-skill" onClick={() => focusOn({ kind: "skills", group: g.index })}>
              <GroupIcon g={g} active={active!} size={30} small />
              <span className="top-skill-main">
                <span className="top-skill-name" style={{ color: active!.color }}>
                  {g.label || active!.name}
                  {g.index === main && <span className="tag">main</span>}
                  {g.fullDPS && <span className="tag">Full DPS</span>}
                </span>
                <span className="top-skill-supports">
                  {g.gems
                    .filter((x) => x.support && x.enabled)
                    .map((x) => (
                      <span key={x.name} style={{ color: x.color }}>
                        {x.name}
                      </span>
                    ))}
                </span>
              </span>
              <span className="top-skill-dps">
                <span className="num">{d === undefined ? (dps ? "…" : "") : d > 0 ? fmt(d) : "No damage"}</span>
                {!!d && (
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(d / max) * 100}%` }} />
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
        {extra.map((b) => (
          <li key={b.name}>
            <div className="top-skill pooled" title="Counted once for the whole build: the strongest of all skills">
              <span className="gem-icon-box small" aria-hidden />
              <span className="top-skill-main">
                <span className="top-skill-name">{b.name.replace(/ DPS$/, "")}</span>
                {b.source && <span className="top-skill-supports">from {b.source}</span>}
              </span>
              <span className="top-skill-dps">
                <span className="num">{fmt(b.dps)}</span>
                <span className="bar-track">
                  <span className="bar-fill" style={{ width: `${(b.dps / max) * 100}%` }} />
                </span>
              </span>
            </div>
          </li>
        ))}
      </ul>
      {utility.length > 0 && (
        <button className="btn ghost small top-skills-more" onClick={() => setShowUtility((v) => !v)} aria-expanded={showUtility}>
          {showUtility ? "Hide utility skills" : `${utility.length} utility skill${utility.length > 1 ? "s" : ""} without damage (auras, buffs…)`}
        </button>
      )}
    </div>
  );
}

/** Stats that help the build, in three lists: Offensive (for every skill of the picked group, the meta gem's triggered
 * spells included, measured on that group's DPS), Defensive (measured on eHP…) and Utility (movement speed, spirit,
 * mana…). Every number comes from the engine. */
const KINDS: [AdviceKind, string, string][] = [
  ["offence", "Offensive", "Stats for the skills of this group, measured on its DPS (triggered spells included)"],
  ["defence", "Defensive", "Life, energy shield, armour, evasion and resistances, measured on your eHP"],
  ["utility", "Utility", "Movement speed, spirit, mana and stun threshold"],
];

const slotLabel = (slot?: string) =>
  slot === "Jewel" ? "on a jewel" : slot === "Anywhere" || !slot ? "" : `on your ${slot === "Weapon 1" ? "weapon" : slot === "Weapon 2" ? "off-hand" : slot.replace(/ \d$/, "").toLowerCase()}`;
const slotTitle = (slot: string) => (slot === "Weapon 1" ? "Weapon" : slot === "Weapon 2" ? "Off-hand" : slot);

/** How a gain reads for its metric: a % for DPS and eHP, the engine's own unit for the rest. */
function gainText(r: { metric?: Metric; gain?: number; pct?: number; before?: number; after?: number }) {
  const g = r.gain ?? 0;
  switch (r.metric ?? "dps") {
    case "dps":
    case "ehp":
      return `+${(r.pct ?? 0).toFixed(1)}%`;
    case "EffectiveMovementSpeedMod":
      return `+${(g * 100).toFixed(1)}% speed`;
    case "LifeRegenRecovery":
    case "ManaRegenRecovery":
    case "EnergyShieldRegenRecovery":
      return `+${fmt(g, 1)}/s`;
    default:
      return `+${fmt(g)}`;
  }
}
/** A stat as a generic line ("+# to Level of all Spell Skills"): what to look for on items, not one roll. */
const generic = (r: { mod: string; line?: string }) => (r.mod.includes("#") || !r.line ? r.mod : r.line);
const isGain = (r: { metric?: Metric; gain?: number; pct?: number }) => {
  const g = r.gain ?? 0;
  if (r.metric === "EffectiveMovementSpeedMod") return g > 0.0005;
  if (!r.metric || r.metric === "dps") return g > 0.5 && (r.pct ?? 0) >= 0.05;
  if (r.metric === "ehp") return (r.pct ?? 0) >= 0.05;
  return g > 0.05;
};

function BestStats() {
  const { version, overview } = useStore();
  const { data: skillData } = usePageData(api.getSkills);
  const groupDps = useSkillDps();
  // Skill group picked (0: the group dealing the most damage)
  const [pick, setPick] = useState(0);
  useEffect(() => {
    if (pick && skillData && !skillData.groups.some((g) => g.index === pick)) setPick(0);
  }, [skillData, pick]);
  const [kind, setKind] = useState<AdviceKind>(() => {
    const k = localStorage.getItem("bestStats:kind") as AdviceKind | null;
    return k && KINDS.some(([id]) => id === k) ? k : "offence";
  });
  const options = useMemo(
    () =>
      (skillData?.groups ?? [])
        .map((g) => ({
          index: g.index,
          label: g.label || (g.gems.find((x) => !x.support) ?? g.gems[0])?.name || `Group ${g.index}`,
          dps: (groupDps ?? []).filter((d) => d.index === g.index).reduce((m, d) => Math.max(m, d.dps ?? 0), 0),
        }))
        .filter((o) => o.dps > 0)
        .sort((x, y) => y.dps - x.dps),
    [skillData, groupDps],
  );
  const group = pick || options[0]?.index || 0;
  const [res, setRes] = useState<StatAdvice | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!overview || !group) return;
    let live = true;
    setErr(null);
    setRes((r) => (r && r.kind === kind && r.skill ? r : null));
    statAdvice(kind, group, version).then(
      (r) => live && setRes(r),
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [version, group, kind, overview]);
  const show = (k: AdviceKind) => {
    setKind(k);
    localStorage.setItem("bestStats:kind", k);
  };
  if (err) return <p className="error-text">{err}</p>;
  if (!groupDps) return <p className="muted">The engine measures your skills…</p>;
  if (!options.length) return <p className="muted">No skill dealing damage yet: add one in the Skills tab.</p>;
  return (
    <div className="best-stats">
      <div className="best-stats-head">
        <span className="muted small">For</span>
        {options.length > 1 ? (
          <select value={group} onChange={(e) => setPick(Number(e.target.value))} aria-label="Skill group of the build" title="Skill group the stats are chosen and measured for">
            {options.map((o) => (
              <option key={o.index} value={o.index}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <b>{options[0].label}</b>
        )}
        {res?.archetypes.map((x) => (
          <span key={x.part} className="tag" title={`Kind of ${x.part}, from its gem tags`}>
            {res.archetypes.length > 1 ? `${x.part}: ` : ""}
            {x.a.label}
          </span>
        ))}
      </div>
      <div className="seg-toggle small" role="tablist" aria-label="Kind of stats">
        {KINDS.map(([id, label, title]) => (
          <button key={id} role="tab" aria-selected={kind === id} className={kind === id ? "on" : ""} title={title} onClick={() => show(id)}>
            {label}
          </button>
        ))}
      </div>
      {!res || res.kind !== kind ? (
        <p className="muted">The engine measures each stat on your build…</p>
      ) : (
        <>
          {kind === "offence" && <OffenceIntro res={res} />}
          <StatsMeasured res={res} />
          {kind === "offence" && res.results.length > 0 && <BestUpgrade key={`${version}:${group}`} res={res} group={group} />}
        </>
      )}
    </div>
  );
}

/** What the offensive list is based on: the kinds of skill, and how a meta gem's spells scale. */
function OffenceIntro({ res }: { res: StatAdvice }) {
  const s = res.skill;
  const spells = (s.parts ?? []).filter((p) => !p.meta);
  return (
    <div className="best-stats-intro">
      {s.trigger && spells.length > 0 && (
        <p className="best-stats-trigger">
          <b>{spells.map((p) => p.name).join(", ")}</b> {spells.length > 1 ? "are" : "is"} cast by <b>{s.meta ?? "a meta gem"}</b>: every stat below is measured on
          the total damage of the spells it casts.
        </p>
      )}
      {res.archetypes.map((x) => (
        <p key={x.part} className="best-stats-notes muted">
          {res.archetypes.length > 1 && <b>{x.part}: </b>}
          {x.a.notes}
        </p>
      ))}
      {!res.archetypes.length && <p className="muted">No stat guide fits these skills yet.</p>}
    </div>
  );
}

function StatsMeasured({ res }: { res: StatAdvice }) {
  const measured = res.results.filter((r) => r.gain !== undefined && !r.unsupported && isGain(r));
  const flat = res.results.filter((r) => r.gain !== undefined && !r.unsupported && !isGain(r));
  const other = res.results.filter((r) => r.gain === undefined || r.unsupported);
  const max = Math.max(1e-9, ...measured.map((r) => r.pct ?? 0));
  return (
    <>
      {measured.length === 0 && <p className="muted">None of these stats changes anything on your build right now.</p>}
      <ul className="best-stats-list">
        {measured.map((r) => (
          <li
            key={r.mod}
            title={[r.why, r.for && r.for.length ? `For ${r.for.join(", ")}` : "", `${gainText(r)}${r.line ? ` with ${r.line}` : ""}`]
              .filter(Boolean)
              .join("\n")}
          >
            <span className="best-stats-line">
              {generic(r)}
              <span className="muted"> {slotLabel(r.slot)}</span>
              {r.desecrated && <span className="tag">desecrated</span>}
              {res.archetypes.length > 1 && r.for?.length === 1 && <span className="tag faint">{r.for[0]}</span>}
            </span>
            <span className="bar-track best-stats-weight" aria-hidden>
              <span className="bar-fill" style={{ width: `${Math.max(6, ((r.pct ?? 0) / max) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {flat.length > 0 && (
        <p className="muted best-stats-foot">
          No gain now: {flat.map((r) => generic(r)).join("; ")}
          {res.kind === "defence" ? " (resistances already capped give nothing)." : "."}
        </p>
      )}
      {other.length > 0 && (
        <p className="muted best-stats-foot">
          Not measured:{" "}
          {other.map((r, i) => (
            <span key={r.mod} title={r.why}>
              {i > 0 ? "; " : ""}
              {r.mod} ({r.unsupported ? "not calculated" : r.note})
            </span>
          ))}
        </p>
      )}
      <p className="muted best-stats-foot">
        Best first{res.kind === "offence" ? " for this group's damage" : res.kind === "defence" ? " for your eHP" : ""}. Hover a line to see why it matters.
      </p>
    </>
  );
}

/** Per item worn: the offensive stat that would add the most DPS on it, best slot first. */
function BestUpgrade({ res, group }: { res: StatAdvice; group: number }) {
  const [open, setOpen] = useState(() => localStorage.getItem("bestStats:upgrades") === "1");
  const [data, setData] = useState<{ full: boolean; slots: UpgradeSlot[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    bestUpgrades(res.results, group).then(
      (d) => live && setData(d),
      (e) => live && setErr(String(e)),
    );
    return () => {
      live = false;
    };
  }, [res, group, open]);
  const toggle = () => {
    localStorage.setItem("bestStats:upgrades", open ? "0" : "1");
    setOpen(!open);
  };
  const useful = (data?.slots ?? []).filter((s) => s.options[0] && s.options[0].gain > 0.5);
  const locked = (data?.slots ?? []).filter((s) => s.unique || s.corrupted);
  const max = Math.max(1e-9, ...useful.map((s) => s.options[0].gain));
  return (
    <div className="best-upgrade-wrap">
      <button className="best-upgrade-toggle" onClick={toggle} aria-expanded={open}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d={open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"} />
        </svg>
        Best upgrade per item
      </button>
      {open &&
        (err ? (
          <p className="error-text">{err}</p>
        ) : !data ? (
          <p className="muted">The engine tries each stat on each of your items…</p>
        ) : !useful.length ? (
          <p className="muted">None of these stats can roll on the items you wear, or none adds damage.</p>
        ) : (
          <>
            <ul className="best-stats-list best-upgrade">
              {useful.map((s, i) => (
                <li
                  key={s.slot}
                  title={
                    [`+${s.options[0].pct.toFixed(1)}% with ${s.options[0].line}`, ...s.options.slice(1, 4).map((o) => `Then ${o.mod}`)].join("\n")
                  }
                >
                  <span className="best-stats-line">
                    <span className="best-upgrade-slot">
                      {i === 0 && <span className="tag">best</span>}
                      {slotTitle(s.slot)}
                      <span className="muted"> {s.slot === "Jewel" ? "" : s.item}</span>
                    </span>
                    {s.options[0].mod}
                  </span>
                  <span className="bar-track best-stats-weight" aria-hidden>
                    <span className="bar-fill" style={{ width: `${Math.max(6, (s.options[0].gain / max) * 100)}%` }} />
                  </span>
                </li>
              ))}
            </ul>
            {locked.length > 0 && <p className="muted best-stats-foot">Not tried: {locked.map((s) => `${slotTitle(s.slot)} (${s.unique ? "unique" : "corrupted"})`).join(", ")}.</p>}
          </>
        ))}
    </div>
  );
}

function AscendancyPanel({ tree, state }: { tree: TreeData; state: api.TreeState }) {
  const cls = tree.classes.find((c) => c.id === state.classId);
  const asc = cls?.ascendancies.find((a) => a.id === state.ascId);
  const alloc = new Set(state.alloc);
  const nodes = tree.nodes.filter((n) => n.asc && n.asc === state.ascInternal && alloc.has(n.id) && n.type !== "AscendClassStart");
  const notables = nodes.filter((n) => n.type === "Notable");
  // A choice node (Implanted Gems…) has no stats of its own: the option taken, a linked node, holds them
  const byId = new Map(tree.nodes.map((n) => [n.id, n]));
  const choiceOf = (n: TreeNode) => {
    if (n.stats.length) return undefined;
    for (const e of tree.edges) {
      const other = e.a === n.id ? e.b : e.b === n.id ? e.a : undefined;
      const o = other !== undefined ? byId.get(other) : undefined;
      if (o && o.asc === n.asc && o.type !== "Notable" && o.stats.length && alloc.has(o.id)) return o;
    }
    return undefined;
  };
  const tip = (n: TreeNode, shown: TreeNode) =>
    hoverTip(
      `asc-node:${shown.id}`,
      async () => {
        const i = await api.nodeInfo(shown.id);
        const lines: api.TooltipLine[] = [
          { segs: [{ t: n.name, c: "#e8c46c" }], size: 15 },
          ...(shown !== n ? [{ segs: [{ t: `Chosen: ${shown.name}` }] }] : []),
          { sep: true },
          ...(shown.stats.length ? shown.stats : ["No stats for this node."]).map((t) => ({ segs: [{ t, c: "#8888ff" }] })),
        ];
        if (i.single.length) {
          lines.push({ sep: true }, { segs: [{ t: "Without it:", c: "#a0a0a0" }] });
          for (const l of i.single) lines.push({ segs: [{ t: l.text, c: l.color }] });
        }
        return { lines };
      },
      <SpriteIcon sprite={n.art?.icon ? tree.sprites?.[n.art.icon] : undefined} root={tree.version} size={56} className="round" />,
    );
  if (!asc) return <p className="muted">No ascendancy chosen.</p>;
  const sprite = asc.bg?.image ? tree.sprites?.[asc.bg.image] : undefined;
  return (
    <div className="asc-panel">
      <div className="asc-art">
        <SpriteIcon sprite={sprite} root={tree.version} size={96} className="round" />
        <div>
          <div className="asc-name">{asc.name}</div>
          <div className="muted small">{cls?.name}</div>
          <div className="asc-points">
            <strong>{state.points.ascUsed}</strong> / {state.points.ascMax} points
          </div>
        </div>
      </div>
      {notables.length === 0 ? (
        <p className="muted small">No ascendancy notable allocated.</p>
      ) : (
        <ul className="asc-notables">
          {notables.map((n) => {
            const choice = choiceOf(n);
            const shown = choice ?? n;
            return (
              <li key={n.id} {...tip(n, shown)}>
                <SpriteIcon sprite={n.art?.icon ? tree.sprites?.[n.art.icon] : undefined} root={tree.version} size={30} className="round" />
                <div>
                  <div className="asc-notable-name">
                    {n.name}
                    {choice && <span className="muted"> ({choice.name})</span>}
                  </div>
                  <div className="muted small">{shown.stats.join(" ")}</div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function MiniTree({ tree, state }: { tree: TreeData; state: api.TreeState }) {
  const [hover, setHover] = useState<{ node: TreeNode; x: number; y: number } | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const view = useMemo(
    () => ({
      alloc: new Set(state.alloc),
      highlight: new Set<number>(),
      preview: new Set<number>(),
      removePreview: new Set<number>(),
      classId: state.classId,
      ascendancy: state.ascInternal,
      nodeColor: new Map<number, string>(),
      ws1: new Set(state.ws1),
      ws2: new Set(state.ws2),
      ws3: new Set(state.ws3 ?? []),
      jewels: jewelMap(state.jewels),
    }),
    [state],
  );
  return (
    <div className="mini-tree">
      <TreeCanvas data={tree} view={view} fitKey={fitKey} onHover={(n, p) => setHover(n && p ? { node: n, x: p.x, y: p.y } : null)} onClick={(n) => focusOn({ kind: "tree", id: n.id })} />
      <div className="mini-tree-bar">
        <span className="muted small">Scroll to zoom, drag to pan, click a passive to open it in the tree</span>
        <button className="btn ghost small" onClick={() => setFitKey((k) => k + 1)}>
          Recenter
        </button>
      </div>
      {hover && (
        <div className="mini-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.node.name}</strong>
          {hover.node.stats.map((s, i) => (
            <div key={i} className="small">
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

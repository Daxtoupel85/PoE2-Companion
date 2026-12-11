// Optimizer: overall recommendations and detailed analyses (passives, support gems, pasted item).
// Every number comes from the Path of Building engine: the app never computes or invents any DPS or defence number.
// Hovering a passive = preview in the tree; click = open the relevant tab with the element highlighted.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "../store";
import * as api from "../api";
import { fmt, usePageData } from "../hooks";
import { Board } from "../components/Board";
import { hoverTip } from "../components/hovertip";
import { SpriteIcon } from "../components/sprites";
import { TreeCanvas, type TreeData, type TreeView } from "../components/TreeCanvas";
import { jewelMap } from "../components/sprites";
import { loadTreeData } from "./TreePage";
import { AiCraftPanel } from "../components/AiCraftPanel";
import { focusOn, goToPage } from "../nav";

// ---------- Types returned by the engine ----------

interface Stat {
  key: string;
  label: string;
  value: number;
}
interface Summary {
  stats: Stat[];
}
interface VariantResult {
  slot: string;
  replaced: string | null;
  new_item: string;
  before: Summary;
  after: Summary;
}
interface GemReport {
  skill: string;
  base_dps: number;
  removals: { name: string; dps: number }[];
  candidates: {
    name: string;
    lineage: boolean;
    family_of: string | null;
    add: number;
    own_skill?: string | null;
    swaps: { replaces: string; dps: number }[];
  }[];
  evaluations: number;
  full_dps?: boolean;
}
type Goal = "dps" | "life" | "es" | "ehp";
interface Metrics {
  dps: number;
  life: number;
  es: number;
  ehp: number;
}
interface PassiveOption {
  id: number;
  name: string;
  kind: string;
  points: number;
  stats: string[];
  m: Metrics;
  via: string[];
  alone: Metrics | null;
  path: number[];
}
interface PassiveReport {
  base: Metrics;
  adds: PassiveOption[];
  removes: PassiveOption[];
  used: number;
  full_dps?: boolean;
}

const GOAL_LABEL: Record<Goal, string> = { dps: "DPS", life: "Life", es: "Energy shield", ehp: "EHP" };
const KIND_LABEL: Record<string, string> = { Notable: "notable", Keystone: "keystone", Socket: "jewel socket" };

function pct(before: number, after: number) {
  if (before === 0) return after === 0 ? "=" : "new";
  const v = ((after - before) / before) * 100;
  if (Math.abs(v) < 0.05) return "=";
  return `${v > 0 ? "+" : "−"}${fmt(Math.abs(v), 1)}%`;
}
const rel = (base: number, v: number) => (base !== 0 ? ((v - base) / base) * 100 : 0);
const tone = (d: number) => (Math.abs(d) < 1e-9 ? "same" : d > 0 ? "pos" : "neg");
const signed = (v: number, digits = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), digits)}%`;

// Gem list (to find a gem's icon and id from its name)
function useGemIndex() {
  const [list, setList] = useState<api.GemListEntry[]>([]);
  useEffect(() => {
    api.gemList().then(setList, () => {});
  }, []);
  return useMemo(() => new Map(list.map((g) => [g.name, g])), [list]);
}

// ---------------------------------------------------------------------------

export function OptimizerPage() {
  const store = useStore();
  const gems = useGemIndex();
  const buildKey = store.path ?? `unsaved:${store.overview?.name ?? ""}`;
  const passives = useRunner<PassiveReport>(`${buildKey}:passives`);
  const gemRep = useRunner<GemReport>(`${buildKey}:gems`);
  const [peek, setPeek] = useState<{ opt: PassiveOption; x: number; y: number; removing: boolean } | null>(null);
  const [depth, setDepth] = useState(4);
  // Current summary and skills (shared with the other pages, refreshed on every build change): "Apply" must find
  // the gem to replace in the build as it is now, not as it was when the analysis ran.
  const { data: summary } = usePageData(api.getSummary);
  const { data: skills } = usePageData(api.getSkills);
  const busyAll = passives.busy || gemRep.busy;
  const hasSaved = !!(passives.result || gemRep.result);

  const runAll = async () => {
    await Promise.all([
      passives.run(() => api.engineInvoke<PassiveReport>("passive_report", { maxDepth: depth })),
      gemRep.run(() => api.engineInvoke<GemReport>("gem_report")),
    ]);
  };

  const peekProps = (opt: PassiveOption, removing = false) => ({
    onMouseEnter: (e: React.MouseEvent) => setPeek({ opt, x: e.clientX, y: e.clientY, removing }),
    onMouseMove: (e: React.MouseEvent) => setPeek((p) => (p && p.opt === opt ? { ...p, x: e.clientX, y: e.clientY } : p)),
    onMouseLeave: () => setPeek(null),
    onClick: () => {
      setPeek(null);
      focusOn({ kind: "tree", id: opt.id });
    },
  });

  const mainGroup = skills?.main.group ?? 1;
  const gemProps = (name: string, flash?: string) => {
    const g = gems.get(name);
    return {
      ...(g ? hoverTip(`gemdb:${g.id}`, () => api.gemTooltip({ gemId: g.id, level: 20 }), g.icon ? <SpriteIcon sprite={g.icon} size={56} /> : undefined) : {}),
      onClick: () => focusOn({ kind: "skills", group: mainGroup, gem: flash ?? name }),
    };
  };

  // Replaces a support of the main group with another one (the engine then recalculates the whole build).
  const applySwap = async (replaces: string, name: string) => {
    const g = gems.get(name);
    const group = skills?.groups[mainGroup - 1];
    const idx = group?.gems.findIndex((x) => x.name === replaces) ?? -1;
    if (!g || !group || idx < 0) return;
    await store.mutate(`${name} instead of ${replaces}…`, async () => {
      await api.removeGem(group.index, idx + 1);
      await api.addGem(group.index, g.id);
    });
  };

  return (
    <div className="page-inner optimizer">
      <div className="page-head">
        <div>
          <h1>Optimizer</h1>
          <p className="muted">
            Click Apply to put a suggestion in your build.
          </p>
        </div>
        <div className="row gap">
          <label className="field">
            <span>Passives in reach</span>
            <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
              {[2, 3, 4, 6, 8].map((d) => (
                <option key={d} value={d}>
                  up to {d} points
                </option>
              ))}
            </select>
          </label>
          {hasSaved && (
            <button className="btn primary" disabled={busyAll} onClick={runAll}>
              {busyAll ? "Analysing…" : "Run again"}
            </button>
          )}
        </div>
      </div>

      <Board
        id="optimizer2"
        minCol={460}
        aligned
        items={[
          {
            id: "reco",
            title: "Overall recommendations",
            span: 2,
            body: (
              <Recommendations
                passives={passives.result}
                gems={gemRep.result}
                summary={summary}
                stale={passives.stale || gemRep.stale}
                busy={busyAll}
                onRun={runAll}
                peekProps={peekProps}
                gemProps={gemProps}
                applySwap={applySwap}
              />
            ),
          },
          {
            id: "passives",
            title: "Passives",
            body: <PassivesPanel r={passives} depth={depth} peekProps={peekProps} />,
          },
          {
            id: "gems",
            title: "Support gems",
            body: <GemsPanel r={gemRep} gemProps={gemProps} applySwap={applySwap} canApply={!!skills} />,
          },
          { id: "craft", title: "Best craft", span: 2, body: <AiCraftPanel /> },
          { id: "item", title: "Test an item", span: 3, body: <ItemPanel /> },
        ]}
      />
      {peek && <TreePeek opt={peek.opt} x={peek.x} y={peek.y} removing={peek.removing} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

// Analyses are kept per build: in memory while the app runs (switching tabs keeps them), and in localStorage so
// they come back after a restart. A result from an earlier session is shown as possibly outdated (version -1).
type Saved<T> = { v: number; r: T; at: number };
const memory = new Map<string, Saved<unknown>>();
function loadSaved<T>(key: string): Saved<T> | null {
  const m = memory.get(key) as Saved<T> | undefined;
  if (m) return m;
  try {
    const s = JSON.parse(localStorage.getItem(`ai:${key}`) ?? "null") as Saved<T> | null;
    return s ? { ...s, v: -1 } : null;
  } catch {
    return null;
  }
}
function storeSaved<T>(key: string, d: Saved<T>) {
  memory.set(key, d);
  try {
    localStorage.setItem(`ai:${key}`, JSON.stringify(d));
  } catch {
    /* storage full: the in-memory copy is enough for this session */
  }
}

function useRunner<T>(key?: string) {
  const { version } = useStore();
  const [data, setData] = useState<Saved<T> | null>(() => (key ? loadSaved<T>(key) : null));
  useEffect(() => {
    if (key) setData(loadSaved<T>(key));
  }, [key]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ms, setMs] = useState(0);
  // Another build opened while an analysis runs: its result is saved for its own build, not shown on this one
  const keyRef = useRef(key);
  keyRef.current = key;
  const run = async (f: () => Promise<T>) => {
    const runKey = key;
    setBusy(true);
    setErr(null);
    const t0 = performance.now();
    try {
      const d = { v: version, r: await f(), at: Date.now() };
      if (runKey) storeSaved(runKey, d);
      if (keyRef.current === runKey) {
        setData(d);
        setMs(Math.round(performance.now() - t0));
      }
    } catch (e) {
      if (keyRef.current === runKey) setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  // A result computed on an older version of the build is flagged as outdated.
  return { result: data?.r ?? null, stale: !!data && data.v !== version, savedAt: data?.at ?? null, busy, err, ms, run };
}
type Runner<T> = ReturnType<typeof useRunner<T>>;
type PeekProps = (opt: PassiveOption, removing?: boolean) => Record<string, unknown>;
type GemProps = (name: string, flash?: string) => Record<string, unknown>;

// ---------- Overall recommendations ----------

interface Reco {
  key: string;
  kind: "passive" | "remove" | "gem" | "resist" | "warn";
  title: ReactNode;
  detail?: ReactNode;
  gain?: string;
  gainTone?: string;
  props?: Record<string, unknown>;
  action?: ReactNode;
}

const KIND_FR: Record<Reco["kind"], string> = { passive: "Passive", remove: "Refundable point", gem: "Support", resist: "Defence", warn: "Warning" };

function Recommendations({
  passives,
  gems,
  summary,
  stale,
  busy,
  onRun,
  peekProps,
  gemProps,
  applySwap,
}: {
  passives: PassiveReport | null;
  gems: GemReport | null;
  summary: api.Summary | null;
  stale: boolean;
  busy: boolean;
  onRun: () => void;
  peekProps: PeekProps;
  gemProps: GemProps;
  applySwap: (replaces: string, name: string) => void;
}) {
  const { overview } = useStore();
  const recos: Reco[] = [];

  // Engine warnings (negative spirit, requirements…)
  for (const w of overview?.warnings ?? []) recos.push({ key: `w${w}`, kind: "warn", title: w });

  // Resistances below the cap (values and caps read from the engine)
  if (summary) {
    const o = summary.out;
    const res: [string, string, string][] = [
      ["Fire", "Fire", "var(--fire)"],
      ["Cold", "Cold", "var(--cold)"],
      ["Lightning", "Lightning", "var(--lightning)"],
      ["Chaos", "Chaos", "var(--chaos)"],
    ];
    for (const [k, fr, col] of res) {
      const missing = o[`Missing${k}Resist`] ?? 0;
      const v = o[`${k}Resist`] ?? 0;
      if (missing > 0 && (k !== "Chaos" || (v < 0 && !o.ChaosImmune)))
        recos.push({
          key: `r${k}`,
          kind: "resist",
          title: (
            <>
              <span style={{ color: col }}>{fr}</span> resistance at {fmt(v)}%
            </>
          ),
          detail: `${fmt(missing)}% short of the cap. Look for it on gear.`,
          gain: `−${fmt(missing)}%`,
          gainTone: "neg",
          props: { onClick: () => goToPage("items") },
        });
    }
  }

  // Passives: best DPS gain per point
  if (passives) {
    const b = passives.base.dps;
    passives.adds
      .filter((n) => n.m.dps > b * 1.001)
      .sort((x, y) => rel(b, y.m.dps) / y.points - rel(b, x.m.dps) / x.points)
      .slice(0, 4)
      .forEach((n) =>
        recos.push({
          key: `p${n.id}`,
          kind: "passive",
          title: (
            <>
              Take <strong>{n.name}</strong> {KIND_LABEL[n.kind] && <span className="tag">{KIND_LABEL[n.kind]}</span>}
            </>
          ),
          detail: `${n.points} point${n.points > 1 ? "s" : ""}${n.via.length ? `, via ${n.via.join(", ")}` : ""}`,
          gain: `${signed(rel(b, n.m.dps), 2)} DPS`,
          gainTone: "pos",
          props: peekProps(n),
        }),
      );
    // Refundable points: removing costs almost nothing (no DPS, life or EHP)
    passives.removes
      .filter((n) => (["dps", "life", "ehp"] as Goal[]).every((g) => rel(passives.base[g], n.m[g]) > -0.1))
      .sort((x, y) => y.points - x.points)
      .slice(0, 3)
      .forEach((n) =>
        recos.push({
          key: `x${n.id}`,
          kind: "remove",
          title: (
            <>
              Remove <strong>{n.name}</strong>
            </>
          ),
          detail: `Refunds ${n.points} point${n.points > 1 ? "s" : ""} with no notable loss of DPS, life or EHP.`,
          gain: `${signed(rel(passives.base.dps, n.m.dps), 2)} DPS`,
          gainTone: "same",
          props: peekProps(n, true),
        }),
      );
  }

  // Gems: best replacement for a support of the main group
  if (gems) {
    const base = gems.base_dps;
    const best = gems.candidates
      .flatMap((c) => c.swaps.map((s) => ({ ...s, name: c.name, family_of: c.family_of })))
      .filter((s) => (!s.family_of || s.family_of === s.replaces) && s.dps > base * 1.01)
      .sort((a, b) => b.dps - a.dps)
      .slice(0, 2);
    for (const s of best)
      recos.push({
        key: `g${s.name}${s.replaces}`,
        kind: "gem",
        title: (
          <>
            <strong>{s.name}</strong> instead of {s.replaces}
          </>
        ),
        detail: `On ${gems.skill}.`,
        gain: `${pct(base, s.dps)} DPS`,
        gainTone: "pos",
        props: gemProps(s.name, s.replaces),
        action: (
          <button
            className="btn small"
            onClick={(e) => {
              e.stopPropagation();
              applySwap(s.replaces, s.name);
            }}
          >
            Apply
          </button>
        ),
      });
  }

  const analysed = !!(passives || gems);
  return (
    <div className="reco">
      {!analysed ? (
        <div className="reco-empty">
          <p>Click Analyse build to test the passives in reach and your supports, and see which defences to complete.</p>
          <button className="btn primary" disabled={busy} onClick={onRun}>
            {busy ? "Analysing…" : "Analyse build"}
          </button>
        </div>
      ) : (
        <>
          {stale && (
            <p className="tag warn reco-stale">
              The build changed since the analysis: run it again for up-to-date numbers.
            </p>
          )}
          {recos.length === 0 ? (
            <p className="muted">Nothing to report: no passive in reach or support does better, and your resistances are capped.</p>
          ) : (
            <ul className="reco-list">
              {recos.map((r) => (
                <li key={r.key} className={`reco-item kind-${r.kind} ${r.props ? "clickable" : ""}`} {...r.props}>
                  <span className="reco-kind">
                    {KIND_FR[r.kind]}
                  </span>
                  <div className="reco-main">
                    <div className="reco-title">{r.title}</div>
                    {r.detail && <div className="muted small">{r.detail}</div>}
                  </div>
                  {r.gain && <span className={`reco-gain ${r.gainTone ?? ""}`}>{r.gain}</span>}
                  {r.action}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ---------- Tree preview when hovering a passive ----------

let peekKey = 0;
function TreePeek({ opt, x, y, removing }: { opt: PassiveOption; x: number; y: number; removing: boolean }) {
  const [tree, setTree] = useState<TreeData | null>(null);
  const { data: state } = usePageData(api.treeState);
  useEffect(() => {
    if (state) loadTreeData(state.version).then(setTree, () => {});
  }, [state]);
  const focus = useMemo(() => ({ id: opt.id, key: ++peekKey, zoom: 0.11 }), [opt.id]);
  const view: TreeView | null = useMemo(
    () =>
      state && {
        alloc: new Set(state.alloc),
        highlight: new Set<number>(),
        preview: new Set(removing ? [] : opt.path),
        removePreview: new Set(removing ? opt.path : []),
        classId: state.classId,
        ascendancy: state.ascInternal,
        nodeColor: new Map(),
        ws1: new Set(state.ws1),
        ws2: new Set(state.ws2),
        ws3: new Set(state.ws3 ?? []),
        jewels: jewelMap(state.jewels),
        focus: new Set([opt.id]),
      },
    [state, opt, removing],
  );
  const ref = useRef<HTMLDivElement>(null);
  const W = 380, H = 280;
  const left = x + 24 + W > window.innerWidth ? x - W - 24 : x + 24;
  const top = Math.min(Math.max(8, y - H / 2), window.innerHeight - H - 8);
  return (
    <div ref={ref} className="tree-peek" style={{ left, top, width: W, height: H }}>
      {tree && view ? (
        <TreeCanvas data={tree} view={view} fitKey={0} focusNode={focus} onHover={() => {}} onClick={() => {}} />
      ) : (
        <span className="muted small">Loading the tree…</span>
      )}
      <div className="tree-peek-label">
        {opt.name} <span className="muted">· click to open it in the tree</span>
      </div>
    </div>
  );
}

// ---------- Passives ----------

function PassivesPanel({ r, depth, peekProps }: { r: Runner<PassiveReport>; depth: number; peekProps: PeekProps }) {
  const [goal, setGoal] = useState<Goal>("dps");
  const rep = r.result;
  const base = rep ? rep.base[goal] : 0;
  const gain = (n: PassiveOption) => (base !== 0 ? ((n.m[goal] - base) / base) * 100 : n.m[goal] - base);
  const adds = rep ? rep.adds.filter((n) => n.m[goal] - base > 1e-6).sort((a, b) => gain(b) / b.points - gain(a) / a.points).slice(0, 15) : [];
  const removes = rep ? [...rep.removes].sort((a, b) => gain(b) / b.points - gain(a) / a.points).slice(0, 10) : [];

  const name = (n: PassiveOption) => (
    <td>
      <div className="opt-name">
        {n.name} {KIND_LABEL[n.kind] && <span className="tag">{KIND_LABEL[n.kind]}</span>}
      </div>
      {n.stats.length > 0 && <div className="muted small">{n.stats.join("; ")}</div>}
      {n.via.length > 0 && (
        <div className="muted small">
          Path: {n.via.join(", ")}
          {n.alone && Math.abs(n.alone[goal] - base) < 1e-6 && " (the gain comes from the path, this node alone adds nothing)"}
        </div>
      )}
    </td>
  );

  return (
    <div>
      <div className="row gap panel-tools">
        <label className="field">
          <span>Goal</span>
          <select value={goal} onChange={(e) => setGoal(e.target.value as Goal)}>
            {Object.entries(GOAL_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <span className="grow" />
        <button className="btn" disabled={r.busy} onClick={() => r.run(() => api.engineInvoke<PassiveReport>("passive_report", { maxDepth: depth }))}>
          {r.busy ? "Analysing…" : "Analyse passives"}
        </button>
      </div>
      {r.err && <div className="banner error">{r.err}</div>}
      {!rep && !r.busy && <p className="muted small">Click Analyse passives to test every node in reach and every allocated one.</p>}
      {rep && (
        <>
          <p className="result-head">
            Current {goal === "dps" && rep.full_dps ? "Full DPS" : GOAL_LABEL[goal]}: <strong>{fmt(base)}</strong>, {rep.used} points spent, {rep.adds.length} nodes in reach ({r.ms} ms)
            {r.stale && <span className="tag warn">build changed since</span>}
          </p>
          <h4>To take, best gain per point</h4>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th className="num">Points</th>
                <th className="num">Gain</th>
                <th className="num">Per point</th>
              </tr>
            </thead>
            <tbody>
              {adds.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No node in reach increases {GOAL_LABEL[goal]}.
                  </td>
                </tr>
              )}
              {adds.map((n) => (
                <tr key={n.id} className="clickable" {...peekProps(n)}>
                  {name(n)}
                  <td className="num">{n.points}</td>
                  <td className="num pos">{signed(gain(n), 2)}</td>
                  <td className="num pos">{signed(gain(n) / n.points, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>To remove, lowest cost per point refunded</h4>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th className="num">Points</th>
                <th className="num">Loss</th>
                <th className="num">Per point</th>
              </tr>
            </thead>
            <tbody>
              {removes.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No allocated passives.
                  </td>
                </tr>
              )}
              {removes.map((n) => (
                <tr key={n.id} className="clickable" {...peekProps(n, true)}>
                  {name(n)}
                  <td className="num">{n.points}</td>
                  <td className={`num ${tone(gain(n))}`}>{signed(gain(n), 2)}</td>
                  <td className={`num ${tone(gain(n))}`}>{signed(gain(n) / n.points, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ---------- Gems ----------

function GemsPanel({
  r,
  gemProps,
  applySwap,
  canApply,
}: {
  r: Runner<GemReport>;
  gemProps: GemProps;
  applySwap: (replaces: string, name: string) => void;
  canApply: boolean;
}) {
  const [lineage, setLineage] = useState(true);
  const rep = r.result;
  const base = rep?.base_dps ?? 0;
  const cands = rep ? rep.candidates.filter((c) => lineage || !c.lineage) : [];
  const swaps = cands
    .flatMap((c) => c.swaps.map((s) => ({ ...s, name: c.name, lineage: c.lineage, family_of: c.family_of, own_skill: c.own_skill })))
    .filter((s) => !s.family_of || s.family_of === s.replaces)
    .filter((s) => s.dps > base * 1.0005)
    .sort((a, b) => b.dps - a.dps)
    .slice(0, 12);
  const adds = cands
    .filter((c) => !c.family_of && c.add > base * 1.0005)
    .sort((a, b) => b.add - a.add)
    .slice(0, 12);
  const lin = (on: boolean) => on && <span className="tag">lineage</span>;
  // A support whose gain is a hit of its own in Full DPS (e.g. an explosion when an enemy dies)
  const own = (name?: string | null) =>
    name && (
      <span className="tag warn" title={`Most of this gain is ${name}, counted as a separate hit in Full DPS: it may not happen on a single boss`}>
        adds {name}
      </span>
    );

  return (
    <div>
      <div className="row gap panel-tools">
        <label className="check">
          <input type="checkbox" checked={lineage} onChange={(e) => setLineage(e.target.checked)} /> Lineage gems
        </label>
        <span className="grow" />
        <button className="btn" disabled={r.busy} onClick={() => r.run(() => api.engineInvoke<GemReport>("gem_report"))}>
          {r.busy ? "Analysing…" : "Analyse supports"}
        </button>
      </div>
      {r.err && <div className="banner error">{r.err}</div>}
      {!rep && !r.busy && <p className="muted small">Click Analyse supports to test every compatible support on your main skill, added or swapped in.</p>}
      {rep && (
        <>
          <p className="result-head">
            {rep.full_dps ? (
              <>
                {rep.skill} group: <strong>{fmt(base)}</strong> Full DPS (all ticked skills),
              </>
            ) : (
              <>
                {rep.skill}: <strong>{fmt(base)}</strong> DPS,
              </>
            )}{" "}
            {rep.evaluations} combinations ({r.ms} ms)
            {r.stale && <span className="tag warn">build changed since</span>}
          </p>
          <h4>Your current supports</h4>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th className="num">DPS without it</th>
                <th className="num">What it adds</th>
              </tr>
            </thead>
            <tbody>
              {rep.removals.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">
                    No active support in this group.
                  </td>
                </tr>
              )}
              {rep.removals.map((g) => (
                <tr key={g.name} className="clickable" {...gemProps(g.name)}>
                  <td className="opt-name">{g.name}</td>
                  <td className="num">{fmt(g.dps)}</td>
                  <td className={`num ${tone(base - g.dps)}`}>{pct(g.dps, base)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Best replacements</h4>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th>Replaces</th>
                <th className="num">Change</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {swaps.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No replacement does better than your current supports.
                  </td>
                </tr>
              )}
              {swaps.map((s, i) => (
                <tr key={i} className="clickable" {...gemProps(s.name, s.replaces)}>
                  <td className="opt-name">
                    {s.name} {lin(s.lineage)} {own(s.own_skill)}
                  </td>
                  <td className="muted">{s.replaces}</td>
                  <td className="num pos">{pct(base, s.dps)}</td>
                  <td className="num">
                    {canApply && (
                      <button
                        className="btn small"
                        onClick={(e) => {
                          e.stopPropagation();
                          applySwap(s.replaces, s.name);
                        }}
                      >
                        Apply
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Best additions, if you have a free slot</h4>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th className="num">DPS</th>
                <th className="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {adds.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">
                    No addition increases DPS.
                  </td>
                </tr>
              )}
              {adds.map((c) => (
                <tr key={c.name} className="clickable" {...gemProps(c.name)}>
                  <td className="opt-name">
                    {c.name} {lin(c.lineage)} {own(c.own_skill)}
                  </td>
                  <td className="num">{fmt(c.add)}</td>
                  <td className="num pos">{pct(base, c.add)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ---------- Pasted item ----------

function ItemPanel() {
  const r = useRunner<VariantResult>();
  const [text, setText] = useState("");
  const v = r.result;
  const rows = v
    ? (() => {
        const after = new Map(v.after.stats.map((s) => [s.key, s.value]));
        const before = new Map(v.before.stats.map((s) => [s.key, s.value]));
        const labels = new Map([...v.before.stats, ...v.after.stats].map((s) => [s.key, s.label]));
        return [...new Set([...before.keys(), ...after.keys()])]
          .map((k) => ({ k, label: labels.get(k) ?? k, b: before.get(k) ?? 0, a: after.get(k) ?? 0 }))
          .filter((x) => x.a !== 0 || x.b !== 0);
      })()
    : [];
  return (
    <div className="item-panel">
      <p className="muted small">
        Paste an item copied in game or on the trade site (Ctrl+C) to compare it with the one in its slot, without changing your build.
      </p>
      <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={"Item Class: Quarterstaves\nRarity: Rare\n…"} />
      <div className="row gap top">
        <button className="btn primary" disabled={r.busy || !text.trim()} onClick={() => r.run(() => api.engineInvoke<VariantResult>("try_item", { item: text.trim(), slot: null }))}>
          {r.busy ? "Calculating…" : "Compare"}
        </button>
        {v && (
          <button className="btn ghost" onClick={() => focusOn({ kind: "items", slot: v.slot })}>
            Show slot {v.slot}
          </button>
        )}
      </div>
      {r.err && <div className="banner error">{r.err}</div>}
      {v && (
        <>
          <p className="result-head">
            "{v.new_item}" in {v.slot}
            {v.replaced ? ` instead of "${v.replaced}"` : " (empty slot)"}
          </p>
          <table className="grid">
            <thead>
              <tr>
                <th></th>
                <th className="num">Current</th>
                <th className="num">With the item</th>
                <th className="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.k}>
                  <td>{x.label}</td>
                  <td className="num">{fmt(x.b, 2)}</td>
                  <td className="num">{fmt(x.a, 2)}</td>
                  <td className={`num ${tone(x.a - x.b)}`}>{pct(x.b, x.a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

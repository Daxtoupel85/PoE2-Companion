// PoB stat column, reordered: DPS (large), then survivability (Effective Hit Pool), then attributes,
// then the rest. By default only key stats are shown; a toggle shows PoB's full list.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../store";
import * as api from "../api";
import { BreakdownModal } from "./ui";
import { IconWarn } from "./icons";

type Row = api.DisplayStat;

// Preference order for the highlighted DPS number (PoB labels).
const HERO_DPS = [/^Full DPS/i, /^Combined DPS/i, /^Total DPS inc/i, /^Total DPS/i, /^Hit DPS/i, /DPS$/i];

// Key stats (short view): PoB labels.
const KEY_STATS = [
  /DPS/i,
  /^Average (Hit|Damage)$/i,
  /^(Cast|Attack) Rate$/i,
  /^Crit(ical Strike)? Chance$/i,
  /^Effective Hit Pool$/i,
  /^(Total )?Life$/i,
  /^(Total )?Energy Shield$/i,
  /^(Total )?Mana$/i,
  /^Total Spirit$/i,
  /^(Fire|Cold|Lightning|Chaos) Resistance$/i,
  /^(Strength|Dexterity|Intelligence)$/i,
  /^Armour$/i,
  /^Evasion( rating)?$/i,
  /^Movement Speed Modifier$/i,
];
const isKey = (r: Row) => KEY_STATS.some((re) => re.test(r.label ?? ""));

/** Splits PoB's list into blocks (separated by PoB's blank lines). */
function blocks(stats: Row[]): Row[][] {
  const out: Row[][] = [[]];
  for (const s of stats) {
    if (s.sep) {
      if (out[out.length - 1].length) out.push([]);
    } else out[out.length - 1].push(s);
  }
  return out.filter((b) => b.length);
}

const has = (b: Row[], re: RegExp) => b.some((r) => !r.header && re.test(r.label ?? ""));

export function StatSidebar() {
  const { overview } = useStore();
  const [detail, setDetail] = useState<Row | null>(null);
  const [all, setAll] = useState(() => localStorage.getItem("sidebar:all") === "1");
  if (!overview) return <div className="sidebar-empty muted">Build stats will show up here.</div>;

  const list = blocks(overview.stats);
  // PoB puts Full DPS near the end of its list, followed by the DPS of each skill counted in it: both come
  // first here, Full DPS as the big number.
  const fullIdx = list.findIndex((b) => has(b, /^Full DPS$/i));
  const fullBlock = fullIdx >= 0 ? list[fullIdx] : null;
  const perSkill = fullBlock && list[fullIdx + 1] && !has(list[fullIdx + 1], /Effective Hit Pool|^Strength$/i) ? list[fullIdx + 1] : null;
  const offence = list.find((b) => b !== fullBlock && has(b, /DPS/)) ?? null;
  const ehp = list.find((b) => b !== offence && b !== fullBlock && has(b, /Effective Hit Pool/i)) ?? null;
  const attrs = list.find((b) => b !== offence && b !== ehp && b !== fullBlock && has(b, /^Strength$/)) ?? null;
  const rest = list.filter((b) => b !== offence && b !== attrs && b !== ehp && b !== fullBlock && b !== perSkill);

  let hero: Row | null = fullBlock?.find((r) => !r.header && /^Full DPS$/i.test(r.label ?? "")) ?? null;
  if (!hero && offence) for (const re of HERO_DPS) if ((hero = offence.find((r) => !r.header && re.test(r.label ?? "")) ?? null)) break;
  const heroIsFull = !!hero && fullBlock?.includes(hero);

  const open = (s: Row) => s.breakdown && setDetail(s);
  const keep = (b: Row[]) => b.filter((s) => s !== hero && (all || (!s.header && isKey(s))));
  const head = (label: string): Row => ({ header: true, label }) as Row;
  const ordered = [
    // Every skill counted in Full DPS (always shown: it is the point of Full DPS)
    perSkill ? [head("Full DPS by skill"), ...perSkill.filter((s) => !s.header)] : null,
    offence && heroIsFull && overview.mainSkill ? [head(`Main skill: ${overview.mainSkill}`), ...keep(offence)] : offence && keep(offence),
    ehp && keep(ehp),
    attrs && keep(attrs),
    ...rest.map(keep),
    fullBlock && keep(fullBlock),
  ].filter((b): b is Row[] => !!b && b.some((s) => !s.header));

  return (
    <div className="statlist">
      {hero && (
        <button className={`dps-hero ${hero.breakdown ? "clickable" : ""}`} onClick={() => open(hero!)} title={hero.breakdown ? "Show the calculation" : undefined}>
          <span className="dps-hero-label">{hero.label}</span>
          <span className="dps-hero-value">{hero.value}</span>
          <span className="dps-hero-skill">{heroIsFull ? "All skills ticked for Full DPS" : overview.mainSkill}</span>
          {(overview.weaponSet ?? 1) > 1 && (
            <span className="dps-hero-ws" title="Numbers use another weapon set than the first (Items tab: I / II / III above the weapons)">
              With weapon set {"I".repeat(overview.weaponSet ?? 1)}
            </span>
          )}
        </button>
      )}
      {overview.warnings.length > 0 && <Warnings list={overview.warnings} />}
      <div className="stat-mode seg-toggle small" role="radiogroup" aria-label="Stats shown">
        <button
          role="radio"
          aria-checked={!all}
          className={!all ? "on" : ""}
          onClick={() => {
            setAll(false);
            localStorage.setItem("sidebar:all", "0");
          }}
        >
          Key stats
        </button>
        <button
          role="radio"
          aria-checked={all}
          className={all ? "on" : ""}
          onClick={() => {
            setAll(true);
            localStorage.setItem("sidebar:all", "1");
          }}
        >
          All stats
        </button>
      </div>
      {ordered.map((b, bi) => (
        <dl key={bi} className="stat-block">
          {b.map((s, i) =>
            s.header ? (
              <div key={i} className="stat-head" style={s.color ? { color: s.color } : undefined}>
                {s.label}
              </div>
            ) : (
              <div key={i} className={`stat-row ${s.breakdown ? "clickable" : ""}`} onClick={() => open(s)} title={s.breakdown ? "Show the calculation" : undefined}>
                <dt style={s.color ? { color: s.color } : undefined}>{s.label}</dt>
                <dd style={s.valueColor ? { color: s.valueColor } : undefined}>{s.value}</dd>
              </div>
            ),
          )}
        </dl>
      ))}
      {detail && detail.index !== undefined && (
        <BreakdownModal
          title={
            <>
              {detail.label}: <span className="accent">{detail.value}</span>
            </>
          }
          load={() => api.statBreakdown(detail.index!)}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}

/** PoB warnings (negative spirit, unmet requirements…): a short red chip; the list shows in a bubble on hover, and
 * stays open after a click (click again, click outside or Escape to close). */
function Warnings({ list }: { list: string[] }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const open = hover || pinned;
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ left: r.right + 10, top: Math.max(8, Math.min(r.top, window.innerHeight - 40 - list.length * 22)) });
  }, [open, list.length]);
  useEffect(() => {
    if (!pinned) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !bubble.current?.contains(e.target as Node)) setPinned(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setPinned(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [pinned]);
  return (
    <>
      <button
        ref={ref}
        className={`warn-chip ${pinned ? "on" : ""}`}
        onClick={() => setPinned((v) => !v)}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        aria-expanded={open}
        aria-label={`${list.length} warning${list.length > 1 ? "s" : ""}: ${list.join("; ")}`}
      >
        <IconWarn />
        <span className="grow">
          {list.length} warning{list.length > 1 ? "s" : ""}
        </span>
        <span className="warn-hint">{pinned ? "Close" : "Details"}</span>
      </button>
      {open &&
        pos &&
        createPortal(
          <div className="warn-bubble" ref={bubble} style={{ left: pos.left, top: pos.top }} role="tooltip" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
            <ul>
              {list.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
}

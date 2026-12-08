// Gem picker: search and list to change a skill or support gem (or add one to a group). Hovering a gem asks the
// engine what the swap would change (DPS before and after, compare lines); "Rank by DPS" does it for the list.
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { useStore } from "../store";
import { fmt } from "../hooks";
import { Modal } from "./ui";
import { hoverTip } from "./hovertip";
import { ItemArt, SpriteIcon } from "./sprites";

let gemListCache: api.GemListEntry[] | null = null;
export function useGemList() {
  const [gems, setGems] = useState(gemListCache);
  useEffect(() => {
    if (!gemListCache)
      api.gemList().then((g) => {
        gemListCache = g;
        setGems(g);
      });
  }, []);
  return gems;
}

const GEM_COLOR: Record<number, string> = { 1: "#e0705a", 2: "#6fcf7f", 3: "#6f9cf0" };
const COLOR_NAME: Record<number, string> = { 1: "Strength (red)", 2: "Dexterity (green)", 3: "Intelligence (blue)" };

// PoB's weapon names for skills, with a label and a base whose picture stands for the weapon.
const WEAPONS: Record<string, { label: string; base: string }> = {
  Bow: { label: "Bow", base: "Composite Bow" },
  Crossbow: { label: "Crossbow", base: "Bombard Crossbow" },
  Spear: { label: "Spear", base: "Barbed Spear" },
  Staff: { label: "Quarterstaff", base: "Barbarous Quarterstaff" },
  "One Hand Mace": { label: "One-handed mace", base: "Flanged Mace" },
  "Two Hand Mace": { label: "Two-handed mace", base: "Felled Greatclub" },
  Talisman: { label: "Talisman", base: "Changeling Talisman" },
  Flail: { label: "Flail", base: "Chain Flail" },
  Dagger: { label: "Dagger", base: "Parrying Dagger" },
  Claw: { label: "Claw", base: "Crude Claw" },
  "One Hand Sword": { label: "One-handed sword", base: "Sickle Sword" },
  "Two Hand Sword": { label: "Two-handed sword", base: "Commander Sword" },
  "One Hand Axe": { label: "One-handed axe", base: "Hook Axe" },
  "Two Hand Axe": { label: "Two-handed axe", base: "Battle Axe" },
};
const weaponLabel = (w: string) => WEAPONS[w]?.label ?? w;
/** Weapons a skill is tied to. Skills usable with almost any weapon (heralds, warcries…) are not weapon skills. */
const weaponsOf = (g: api.GemListEntry) => (g.weapons && g.weapons.length <= 3 ? g.weapons : []);
// Spell schools, from the gem's tags: elemental (fire, cold, lightning) and occult (chaos, physical, curses, minions)
const isSpell = (g: api.GemListEntry) => !g.support && /(^|,\s*)Spell(,|$)/.test(g.gemType ?? "");
const hasTag = (g: api.GemListEntry, re: RegExp) => re.test(g.tags ?? "");
const ELEMENTAL = /\b(Fire|Cold|Lightning)\b/;
const OCCULT = /\b(Chaos|Physical|Curse|Minion|Corpse)\b/;
const isMinion = (g: api.GemListEntry) => !g.support && /(^|,\s*)Minion(,|$)/.test(g.gemType ?? "");
const SCHOOLS: Record<string, { label: string; title: string; test: (g: api.GemListEntry) => boolean }> = {
  "@elemental": { label: "Elemental spells", title: "Fire, cold and lightning spells", test: (g) => isSpell(g) && hasTag(g, ELEMENTAL) && !hasTag(g, OCCULT) },
  "@occult": {
    label: "Occult spells",
    title: "Chaos, physical and corpse spells, curses and minions",
    test: (g) => (isSpell(g) || isMinion(g)) && hasTag(g, OCCULT),
  },
};
/** The weapon filter, or a spell school ("@elemental", "@occult") */
const matchesWeapon = (g: api.GemListEntry, w: string | null) => !w || (SCHOOLS[w] ? SCHOOLS[w].test(g) : weaponsOf(g).includes(w));
type Preview = { lines: api.CompareLine[]; dpsBefore: number; dpsAfter: number };
type Kind = "all" | "skill" | "support";
/** Most gems "Rank by DPS" measures (the compatible ones only, so it is rarely reached) */
const RANK_LIMIT = 300;

export interface GemPickerRequest {
  group: number;
  /** 1-based index of the gem to replace; absent = add a gem to the group */
  gem?: number;
  current?: { name: string; support?: boolean };
  /** Open on the support gems (a support slot of the group was clicked). */
  support?: boolean;
  /** Supports already in the group: not offered again (a support works once per skill). */
  taken?: string[];
}

export function GemPicker({ req, onClose }: { req: GemPickerRequest; onClose: () => void }) {
  const store = useStore();
  const gems = useGemList();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>(req.support ? "support" : req.current ? (req.current.support ? "support" : "skill") : "all");
  // Supports that can work with the group's skills (PoB's rules): the others are not offered. Null while loading, or
  // when the group has no skill to support yet.
  const [fit, setFit] = useState<Set<string> | null>(null);
  useEffect(() => {
    api.gemCandidates(req.group).then(
      (ids) => {
        const set = new Set(ids);
        // no support fits at all: the group has no active skill (empty or disabled), keep the full list
        if ((gemListCache ?? []).some((g) => g.support && set.has(g.id))) setFit(set);
      },
      () => {},
    );
  }, [req.group, gems]);
  const taken = useMemo(() => new Set((req.taken ?? []).filter((n) => n !== req.current?.name)), [req.taken, req.current?.name]);
  const [colors, setColors] = useState<Set<number>>(new Set());
  const [weapon, setWeapon] = useState<string | null>(null);
  // Supports: gemcutter tier (level of the uncut support gem) or lineage supports
  const [tier, setTier] = useState<number | "lineage" | null>(null);
  const weaponsInList = useMemo(() => {
    const seen = new Set<string>();
    for (const g of gems ?? []) for (const w of weaponsOf(g)) seen.add(w);
    return [...seen].sort((a, b) => weaponLabel(a).localeCompare(weaponLabel(b)));
  }, [gems]);
  const resetView = () => {
    setCursor(0);
    setRanked(false);
  };
  const [hover, setHover] = useState<api.GemListEntry | null>(null);
  const [previews, setPreviews] = useState<Record<string, Preview | "error">>({});
  const [ranking, setRanking] = useState<{ done: number; total: number } | null>(null);
  const [ranked, setRanked] = useState(false);
  const [cursor, setCursor] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  // Engine calls go one after another so hovering quickly never piles up recalculations.
  const asked = useRef(new Map<string, Promise<Preview | "error">>());
  const preview = (g: api.GemListEntry): Promise<Preview | "error"> => {
    const had = asked.current.get(g.id);
    if (had) return had;
    const p = queue.current.then(async (): Promise<Preview | "error"> => {
      if (cancelled.current) return "error";
      try {
        const r = await api.gemPreview(req.group, g.id, req.gem);
        setPreviews((m) => ({ ...m, [g.id]: r }));
        return r;
      } catch {
        setPreviews((m) => ({ ...m, [g.id]: "error" }));
        return "error";
      }
    });
    queue.current = p;
    asked.current.set(g.id, p);
    return p;
  };
  /** Floating tooltip of a gem row: what it changes on the build, as on the tree and the items. */
  const tipFor = (g: api.GemListEntry) =>
    hoverTip(`gem-preview:${req.group}:${req.gem ?? "add"}:${g.id}`, async () => {
      const p = await preview(g);
      const title: api.TooltipLine = { segs: [{ t: g.name, c: GEM_COLOR[g.color ?? 0] }], center: true };
      if (p === "error") return { lines: [title, { segs: [{ t: "This gem cannot go in this group." }], center: true }] };
      const d = p.dpsAfter - p.dpsBefore;
      return {
        lines: [
          title,
          { sep: true },
          { segs: [{ t: `Group DPS ${fmt(p.dpsBefore)} to ` }, { t: fmt(p.dpsAfter), c: d > 0.5 ? "#33FF77" : d < -0.5 ? "#FF5555" : undefined }], center: true },
          ...p.lines.map((l) => ({ segs: [{ t: l.text, c: l.color }], center: true })),
          ...(p.lines.length === 0 && Math.abs(d) <= 0.5 ? [{ segs: [{ t: "No change on this build." }], center: true }] : []),
        ],
      };
    });

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out = (gems ?? []).filter(
      (g) =>
        (kind === "all" || (kind === "support") === g.support) &&
        (!g.support || ((!fit || fit.has(g.id)) && !taken.has(g.name))) &&
        (colors.size === 0 || colors.has(g.color ?? 0)) &&
        (kind === "support" ? tier === null || (tier === "lineage" ? !!g.lineage : g.tier === tier && !g.lineage) : matchesWeapon(g, weapon)) &&
        words.every((w) => `${g.name} ${g.tags ?? ""}`.toLowerCase().includes(w)),
    );
    if (ranked) {
      const gain = (g: api.GemListEntry) => {
        const p = previews[g.id];
        return p && p !== "error" ? p.dpsAfter - p.dpsBefore : -Infinity;
      };
      out.sort((a, b) => gain(b) - gain(a));
    }
    return out;
  }, [gems, q, kind, colors, weapon, tier, ranked, previews, fit, taken]);

  const shown = list.slice(0, 200);
  const rank = async () => {
    // Only the gems that can work in this group (PoB's support rules): the supports that fit one of its skills, and
    // active gems only when an active gem is being replaced
    let fit: Set<string> | null = null;
    try {
      fit = new Set(await api.gemCandidates(req.group));
    } catch {
      /* engine error: measure the list as it is */
    }
    const replacingActive = !!req.gem && req.current?.support === false;
    const todo = list.filter((g) => (!fit || fit.has(g.id)) && (g.support || replacingActive)).slice(0, RANK_LIMIT);
    setRanking({ done: 0, total: todo.length });
    for (let i = 0; i < todo.length && !cancelled.current; i++) {
      await preview(todo[i]);
      setRanking({ done: i + 1, total: todo.length });
    }
    setRanking(null);
    setRanked(true);
  };

  const pick = async (g: api.GemListEntry) => {
    const ok = await store.mutate(req.gem ? `Switching to ${g.name}…` : `Adding ${g.name}…`, () =>
      req.gem ? api.replaceGem(req.group, req.gem, g.id) : api.addGem(req.group, g.id),
    );
    if (ok !== undefined) onClose();
  };

  const shownGem = hover ?? shown[cursor] ?? null;
  const p = shownGem ? previews[shownGem.id] : undefined;
  useEffect(() => {
    if (shownGem) void preview(shownGem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownGem?.id]);

  return (
    <Modal title={req.gem ? `Replace ${req.current?.name ?? "gem"}` : "Add a gem"} onClose={onClose} wide>
      <div className="gem-picker">
        <div className="gem-picker-left">
          <div className="gem-picker-filters">
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setCursor(0);
                setRanked(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") (e.preventDefault(), setHover(null), setCursor((c) => Math.min(shown.length - 1, c + 1)));
                else if (e.key === "ArrowUp") (e.preventDefault(), setHover(null), setCursor((c) => Math.max(0, c - 1)));
                else if (e.key === "Enter" && shown[cursor]) void pick(shown[cursor]);
              }}
              placeholder="Name or tag: fire, projectile, minion…"
              aria-label="Search gems"
            />
            <div className="seg-toggle small">
              {(["all", "skill", "support"] as const).map((k) => (
                <button
                  key={k}
                  className={kind === k ? "on" : ""}
                  onClick={() => {
                    setKind(k);
                    setCursor(0);
                    setRanked(false);
                  }}
                >
                  {k === "all" ? "All" : k === "skill" ? "Skills" : "Supports"}
                </button>
              ))}
            </div>
            <button className="btn small" disabled={!!ranking || list.length === 0} onClick={rank} title="Measure every gem of the list that can support this group's skills, then sort by DPS gain">
              {ranking ? `Ranking ${ranking.done}/${ranking.total}` : "Rank by DPS"}
            </button>
          </div>
          <div className="gem-picker-filters secondary">
            <div className="color-filter" role="group" aria-label="Gem colour">
              {[1, 2, 3].map((c) => (
                <button
                  key={c}
                  className={`color-dot ${colors.has(c) ? "on" : ""}`}
                  style={{ "--dot": GEM_COLOR[c] } as React.CSSProperties}
                  title={COLOR_NAME[c]}
                  aria-label={COLOR_NAME[c]}
                  aria-pressed={colors.has(c)}
                  onClick={() => {
                    setColors((cur) => {
                      const next = new Set(cur);
                      if (next.has(c)) next.delete(c);
                      else next.add(c);
                      return next;
                    });
                    resetView();
                  }}
                />
              ))}
            </div>
            {kind === "support" ? (
              <div className="weapon-filter" role="group" aria-label="Gemcutter tier">
                {([1, 2, 3, 4, 5, "lineage"] as const).map((t) => (
                  <button
                    key={t}
                    className={`weapon-chip tier-chip ${t === "lineage" ? "lineage" : ""} ${tier === t ? "on" : ""}`}
                    title={t === "lineage" ? "Lineage supports" : `Supports cut from a level ${t} uncut support gem`}
                    aria-pressed={tier === t}
                    onClick={() => {
                      setTier((cur) => (cur === t ? null : t));
                      resetView();
                    }}
                  >
                    <span>{t === "lineage" ? "Lineage" : `Tier ${t}`}</span>
                  </button>
                ))}
              </div>
            ) : (
            <div className="weapon-filter" role="group" aria-label="Weapon or spell school">
              {Object.entries(SCHOOLS).map(([k, sc]) => (
                <button
                  key={k}
                  className={`weapon-chip school-chip ${weapon === k ? "on" : ""}`}
                  title={sc.title}
                  aria-pressed={weapon === k}
                  onClick={() => {
                    setWeapon((cur) => (cur === k ? null : k));
                    resetView();
                  }}
                >
                  <span>{sc.label}</span>
                </button>
              ))}
              {weaponsInList.map((w) => (
                <button
                  key={w}
                  className={`weapon-chip ${weapon === w ? "on" : ""}`}
                  title={`Skills that need a ${weaponLabel(w).toLowerCase()}`}
                  aria-pressed={weapon === w}
                  onClick={() => {
                    setWeapon((cur) => (cur === w ? null : w));
                    resetView();
                  }}
                >
                  <span className="weapon-art">
                    <ItemArt item={{ baseName: WEAPONS[w]?.base ?? w, name: WEAPONS[w]?.base ?? w, rarity: "NORMAL" }} />
                  </span>
                  <span>{weaponLabel(w)}</span>
                </button>
              ))}
            </div>
            )}
          </div>
          {fit && kind !== "skill" && <p className="muted small">Only the supports that work with this group's skills are listed.</p>}
          <ul className="gem-picker-list" onMouseLeave={() => setHover(null)}>
            {!gems && <li className="muted">Loading gems…</li>}
            {shown.map((g, i) => {
              const pv = previews[g.id];
              const gain = pv && pv !== "error" ? pv.dpsAfter - pv.dpsBefore : null;
              return (
                <li
                  key={g.id}
                  className={`${i === cursor && !hover ? "cursor" : ""} ${req.current?.name === g.name ? "current" : ""}`}
                  onClick={() => pick(g)}
                  {...(() => {
                    // The row's own hover (side panel) and the floating tooltip both run on enter
                    const t = tipFor(g);
                    return { ...t, onMouseEnter: (e: React.MouseEvent) => (setHover(g), t.onMouseEnter(e)) };
                  })()}
                >
                  {g.icon ? <SpriteIcon sprite={g.icon} size={24} className="gem-mini" /> : <span className="dot" style={{ background: GEM_COLOR[g.color ?? 0] ?? "var(--muted)" }} />}
                  <span className={`gem-pick-name ${g.lineage ? "lineage-name" : ""}`} style={g.lineage ? undefined : { color: GEM_COLOR[g.color ?? 0] }}>
                    {g.name}
                  </span>
                  {weaponsOf(g).map((w) => (
                    <span key={w} className="weapon-mini" title={weaponLabel(w)}>
                      <ItemArt item={{ baseName: WEAPONS[w]?.base ?? w, name: WEAPONS[w]?.base ?? w, rarity: "NORMAL" }} />
                    </span>
                  ))}
                  {g.support && <span className="tag">support</span>}
                  {gain !== null && <span className={`gem-pick-gain small ${gain > 0.5 ? "pos" : gain < -0.5 ? "neg" : "same"}`}>{signed(gain, pv as Preview)}</span>}
                </li>
              );
            })}
            {gems && shown.length === 0 && <li className="muted">No gem matches.</li>}
          </ul>
        </div>
        <aside className="gem-picker-side" aria-live="polite">
          {!shownGem ? (
            <p className="muted">Hover a gem to see what it changes on this build.</p>
          ) : (
            <>
              <div className="row gap">
                {shownGem.icon && <SpriteIcon sprite={shownGem.icon} size={40} />}
                <div>
                  <strong style={{ color: GEM_COLOR[shownGem.color ?? 0] }}>{shownGem.name}</strong>
                  {shownGem.tags && <div className="muted small">{shownGem.tags}</div>}
                </div>
              </div>
              {!p ? (
                <p className="muted small">Computing…</p>
              ) : p === "error" ? (
                <p className="muted small">This gem cannot go in this group.</p>
              ) : (
                <>
                  <div>
                    <div className="muted small">Group DPS</div>
                    <div className="gem-picker-dps">
                      {fmt(p.dpsBefore)} <span className="muted">to</span> <span className={p.dpsAfter >= p.dpsBefore ? "pos" : "neg"}>{fmt(p.dpsAfter)}</span>
                    </div>
                    <div className={`small ${p.dpsAfter - p.dpsBefore > 0.5 ? "pos" : p.dpsAfter - p.dpsBefore < -0.5 ? "neg" : "muted"}`}>{signed(p.dpsAfter - p.dpsBefore, p)}</div>
                  </div>
                  {p.lines.length > 0 && (
                    <div className="compare-block">
                      {p.lines.map((l, i) => (
                        <div key={i} className="compare-line" style={l.color ? { color: l.color } : undefined}>
                          {l.text}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              <button className="btn primary" onClick={() => pick(shownGem)}>
                {req.gem ? "Use this gem" : "Add this gem"}
              </button>
            </>
          )}
        </aside>
      </div>
    </Modal>
  );
}

function signed(gain: number, p: Preview) {
  const pct = p.dpsBefore > 0 ? ` (${gain >= 0 ? "+" : ""}${((gain / p.dpsBefore) * 100).toFixed(1)}%)` : "";
  return `${gain >= 0 ? "+" : ""}${fmt(gain)} DPS${pct}`;
}

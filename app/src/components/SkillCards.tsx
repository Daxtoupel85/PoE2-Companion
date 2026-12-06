// Skill cards: active gem (game icon, name in the gem's colour, type) and its
// supports linked as a tree, each in its colour (red = Strength, green = Dexterity, blue = Intelligence).
import * as api from "../api";
import { fmt } from "../hooks";
import { useStore } from "../store";
import { hoverTip } from "./hovertip";
import { SpriteIcon } from "./sprites";
import type { GemPickerRequest } from "./GemPicker";

/** Support sockets of an active gem (PoE 2: up to 5). */
export const SUPPORT_SLOTS = 5;

const GEM_TYPE_FR: Record<string, string> = {
  Spell: "Spell",
  Attack: "Attack",
  Buff: "Buff",
  Minion: "Minion",
  Warcry: "Warcry",
  Totem: "Totem",
  Trap: "Trap",
  Persistent: "Persistent",
  Meta: "Meta",
};

export function gemTypeLabel(g: api.Gem) {
  if (g.gemType)
    return g.gemType
      .split(/,\s*/)
      .map((t) => GEM_TYPE_FR[t] ?? t)
      .join(", ");
  return g.tags?.split(",")[0] ?? (g.support ? "Support" : "Skill");
}

/** A meta gem (Cast on Dodge, Cast on Crit…) triggers the spells socketed with it: the group shows the first one's
 * icon, with the meta gem's as a small badge. */
export function GroupIcon({ g, active, size, small }: { g: api.SkillGroup; active: api.Gem; size: number; small?: boolean }) {
  const triggered = /(^|, )Meta(,|$)/.test(active.tags ?? "") ? g.gems.find((x) => x !== active && !x.support && x.icon) : undefined;
  const shown = triggered ?? active;
  return (
    <span className={`gem-icon-box ${small ? "small" : ""}`} style={{ borderColor: shown.color }} title={triggered ? `${active.name} triggers ${triggered.name}` : undefined}>
      <SpriteIcon sprite={shown.icon} size={size} />
      {triggered && (
        <span className="gem-meta-badge">
          <SpriteIcon sprite={active.icon} size={small ? 14 : 18} />
        </span>
      )}
    </span>
  );
}

export function SkillCards({
  groups,
  mainGroup,
  dps,
  selected,
  onSelect,
  onAdd,
  onSlot,
}: {
  groups: api.SkillGroup[];
  /** Skills page: each group on a row, its skill then its support slots (click = add or change a support). */
  onSlot?: (req: GemPickerRequest) => void;
  mainGroup?: number;
  dps?: { index: number; dps?: number }[] | null;
  selected?: number;
  onSelect?: (index: number) => void;
  onAdd?: () => void;
}) {
  const store = useStore();
  const dpsOf = (i: number) => dps?.find((d) => d.index === i)?.dps;
  const maxDps = Math.max(1, ...(dps ?? []).map((d) => d.dps ?? 0));
  return (
    <div className={onSlot ? "skill-rows" : "skill-cards"}>
      {groups.map((g) => {
        const active = g.gems.find((x) => !x.support) ?? g.gems[0];
        const supports = g.gems.filter((x) => x !== active);
        const isMain = mainGroup === g.index;
        const d = dpsOf(g.index);
        const card = (
          <div
            key={g.index}
            className={`skill-card ${selected === g.index ? "selected" : ""} ${g.enabled ? "" : "disabled"} ${onSelect ? "clickable" : ""}`}
            onClick={() => onSelect?.(g.index)}
          >
            {active ? (
              <div
                className="skill-head"
                {...hoverTip(
                  `gem:${g.index}:${g.gems.indexOf(active)}:${active.name}:${active.level}:${active.quality}`,
                  () => api.gemTooltip({ group: g.index, gem: g.gems.indexOf(active) + 1 }),
                  active.icon ? <SpriteIcon sprite={active.icon} size={56} /> : undefined,
                )}
              >
                <GroupIcon g={g} active={active} size={40} />
                <div className="skill-title">
                  <span className="skill-name" style={{ color: active.color }}>
                    {g.label || active.name}
                  </span>
                  <span className="skill-type">
                    {gemTypeLabel(active)} · lvl {active.level}
                    {active.quality ? ` · ${active.quality}%` : ""}
                  </span>
                </div>
                {onSelect && (
                  <button
                    className={`star ${isMain ? "on" : ""}`}
                    title={isMain ? "Main skill" : "Make this the main skill"}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isMain) void store.mutate("Setting main skill…", () => api.setMainSkill({ group: g.index }));
                    }}
                  >
                    ★
                  </button>
                )}
              </div>
            ) : (
              <div className="skill-head muted">Empty group</div>
            )}
            {!onSlot && supports.length > 0 && (
              <ul className="support-tree">
                {supports.map((s) => {
                  const i = g.gems.indexOf(s);
                  return (
                    <li key={i} style={{ "--gem": s.color ?? "var(--muted)" } as React.CSSProperties} className={s.enabled ? "" : "off"}>
                      <span
                        {...hoverTip(
                          `gem:${g.index}:${i}:${s.name}:${s.level}:${s.quality}`,
                          () => api.gemTooltip({ group: g.index, gem: i + 1 }),
                          s.icon ? <SpriteIcon sprite={s.icon} size={56} /> : undefined,
                        )}
                      >
                        {s.name}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="skill-foot">
              {g.source && <span className="tag">item / tree</span>}
              {d !== undefined && d > 0 ? (
                <>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(d / maxDps) * 100}%` }} />
                  </span>
                  <span className="small num">{fmt(d)} DPS</span>
                </>
              ) : (
                <span className="grow" />
              )}
              {g.weaponSets && <WeaponSets g={g} />}
              {active && !active.support && (g.fullDPS || (d ?? 0) > 0) && (
                <button
                  className={`fulldps-toggle ${g.fullDPS ? "on" : ""}`}
                  aria-pressed={g.fullDPS}
                  title={g.fullDPS ? "Counted in Full DPS: click to remove" : "Add this group to Full DPS"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void store.mutate("Updating Full DPS…", () => api.setGroup(g.index, { fullDPS: !g.fullDPS }));
                  }}
                >
                  {g.fullDPS ? "In Full DPS" : "+ Full DPS"}
                </button>
              )}
            </div>
          </div>
        );
        if (!onSlot) return card;
        const taken = supports.map((x) => x.name);
        const canSupport = !!active && !active.support;
        return (
          <div key={g.index} className={`skill-row ${g.enabled ? "" : "disabled"}`}>
            {card}
            <div className="support-slots">
              {supports.map((s) => {
                const i = g.gems.indexOf(s);
                return (
                  <button
                    key={i}
                    className={`support-slot ${s.enabled ? "" : "off"}`}
                    style={{ "--gem": s.color ?? "var(--muted)" } as React.CSSProperties}
                    disabled={s.fixed}
                    onClick={() => onSlot({ group: g.index, gem: i + 1, current: { name: s.name, support: s.support }, taken })}
                    aria-label={`${s.name}: change this support`}
                    {...hoverTip(
                      `gem:${g.index}:${i}:${s.name}:${s.level}:${s.quality}`,
                      () => api.gemTooltip({ group: g.index, gem: i + 1 }),
                      s.icon ? <SpriteIcon sprite={s.icon} size={56} /> : undefined,
                    )}
                  >
                    {s.icon ? <SpriteIcon sprite={s.icon} size={22} className="support-slot-icon" /> : <span className="support-gem" aria-hidden />}
                    <span className="support-slot-name">{s.name}</span>
                  </button>
                );
              })}
              {canSupport &&
                Array.from({ length: Math.max(0, SUPPORT_SLOTS - supports.length) }, (_, k) => (
                  <button
                    key={`empty${k}`}
                    className="support-slot empty"
                    onClick={() => onSlot({ group: g.index, support: true, taken })}
                    title="Add a support gem"
                    aria-label="Add a support gem"
                  >
                    <span className="support-slot-plus" aria-hidden>+</span>
                    <span className="support-slot-name">Support</span>
                  </button>
                ))}
            </div>
          </div>
        );
      })}
      {onAdd && (
        <button className="skill-card add-card" onClick={onAdd}>
          <span className="gem-icon-box empty" />
          <span className="muted">Add a skill…</span>
        </button>
      )}
    </div>
  );
}

/** Weapon sets the group is used in: "I" and "II", as PoB's Set 1 / Set 2 boxes. */
function WeaponSets({ g }: { g: api.SkillGroup }) {
  const store = useStore();
  const w = g.weaponSets!;
  const fixed = w.locked || w.forcedBoth;
  const why = w.forcedBoth
    ? "This skill reserves Spirit: it is used in both weapon sets."
    : w.locked
      ? "Granted by a weapon: used only in that weapon's set."
      : "";
  const button = (set: 1 | 2) => {
    const on = set === 1 ? w.set1 : w.set2;
    const valid = set === 1 ? w.valid1 : w.valid2;
    const other = set === 1 ? w.set2 : w.set1;
    const title = !valid
      ? `The weapons of set ${set === 1 ? "I" : "II"} cannot use this skill`
      : fixed
        ? why
        : on
          ? other
            ? `Used with weapon set ${set === 1 ? "I" : "II"}: click to stop`
            : "A skill must be used in at least one weapon set"
          : `Also use it with weapon set ${set === 1 ? "I" : "II"}`;
    return (
      <button
        className={`ws-set ws${set} ${on ? "on" : ""} ${valid ? "" : "invalid"}`}
        aria-pressed={on}
        disabled={fixed || (on && !other)}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          void store.mutate("Changing weapon sets…", () => api.setGroup(g.index, set === 1 ? { set1: !on } : { set2: !on }));
        }}
      >
        {set === 1 ? "I" : "II"}
      </button>
    );
  };
  return (
    <span className="ws-sets" title={fixed ? why : "Weapon sets this skill is used in"}>
      {button(1)}
      {button(2)}
    </span>
  );
}

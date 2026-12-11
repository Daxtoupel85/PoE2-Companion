// Skill cards: active gem (game icon, name in the gem's colour, type) and its
// supports linked as a tree, each in its colour (red = Strength, green = Dexterity, blue = Intelligence).
import * as api from "../api";
import { confirmAction } from "./ui";
import { useContextMenu, type MenuAction } from "./ContextMenu";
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
  const ctx = useContextMenu();
  const groupMenu = (g: api.SkillGroup, active: api.Gem | undefined, isMain: boolean): MenuAction[] => {
    const out: MenuAction[] = [];
    if (onSelect) out.push({ label: "Edit group…", onClick: () => onSelect(g.index) });
    if (active && !active.support && !isMain)
      out.push({ label: "Make it the main skill", onClick: () => void store.mutate("Setting main skill…", () => api.setMainSkill({ group: g.index })) });
    if (active && !active.support)
      out.push({ label: g.fullDPS ? "Remove from fDPS" : "Add to fDPS", onClick: () => void store.mutate("Updating Full DPS…", () => api.setGroup(g.index, { fullDPS: !g.fullDPS })) });
    out.push({ label: g.enabled ? "Disable group" : "Enable group", onClick: () => void store.mutate("Updating the group…", () => api.setGroup(g.index, { enabled: !g.enabled })) });
    if (!g.source)
      out.push({
        label: "Delete group",
        danger: true,
        separated: true,
        onClick: async () => {
          if (await confirmAction("Delete this skill group?", { confirm: "Delete" })) void store.mutate("Deleting the group…", () => api.deleteGroup(g.index));
        },
      });
    return out;
  };
  const dpsOf = (i: number) => dps?.find((d) => d.index === i)?.dps;
  const totalDps = groups.reduce((a, g) => a + (g.enabled ? (dpsOf(g.index) ?? 0) : 0), 0);
  const rowsWithDps = groups.filter((g) => g.enabled && (dpsOf(g.index) ?? 0) > 0).length;
  const ordered = onSlot
    ? [...groups].sort((a, b) => {
        const ca = CATEGORY_ORDER.indexOf(category(a, activeOf(a), dpsOf(a.index)));
        const cb = CATEGORY_ORDER.indexOf(category(b, activeOf(b), dpsOf(b.index)));
        return ca - cb || (b.index === mainGroup ? 1 : 0) - (a.index === mainGroup ? 1 : 0) || (dpsOf(b.index) ?? 0) - (dpsOf(a.index) ?? 0) || a.index - b.index;
      })
    : groups;
  const shownCats: Category[] = [];
  return (
    <div className={onSlot ? "skill-rows" : "skill-cards"}>
      {ordered.map((g) => {
        const active = g.gems.find((x) => !x.support) ?? g.gems[0];
        const supports = g.gems.filter((x) => x !== active);
        const isMain = mainGroup === g.index;
        const d = dpsOf(g.index);
        const card = (
          <div
            key={g.index}
            className={`skill-card ${selected === g.index ? "selected" : ""} ${g.enabled ? "" : "disabled"} ${onSelect ? "clickable" : ""}`}
            onClick={() => onSelect?.(g.index)}
            onContextMenu={(e) => ctx.open(e, groupMenu(g, active, isMain))}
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
                {g.weaponSets && <WeaponSets g={g} />}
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
            {!onSlot && (
            <div className="skill-foot">
              {g.source && <span className="tag">item / tree</span>}
              {d !== undefined && d > 0 ? <span className="small num skill-dps">{fmt(d)} DPS</span> : null}
              <span className="grow" />
              {active && !active.support && (g.fullDPS || (d ?? 0) > 0) && (
                <button
                  className={`fulldps-toggle ${g.fullDPS ? "on" : ""}`}
                  aria-pressed={g.fullDPS}
                  title={g.fullDPS ? "Counted in Full DPS (fDPS): click to remove" : "Add this group to Full DPS (fDPS)"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void store.mutate("Updating Full DPS…", () => api.setGroup(g.index, { fullDPS: !g.fullDPS }));
                  }}
                >
                  {g.fullDPS ? "fDPS" : "+ fDPS"}
                </button>
              )}
            </div>
            )}
          </div>
        );
        if (!onSlot) return card;
        const taken = supports.map((x) => x.name);
        const canSupport = !!active && !active.support;
        const share = d !== undefined && d > 0 && totalDps > 0 ? d / totalDps : 0;
        const row = (
          <div key={g.index} className={`skill-row ${g.enabled ? "" : "disabled"} ${isMain ? "main" : ""}`}>
            {card}
            <div className="support-slots">
              {supports.map((s) => {
                const i = g.gems.indexOf(s);
                return (
                  <button
                    key={i}
                    className={`support-slot ${s.enabled ? "" : "off"} ${s.lineage ? "lineage" : ""}`}
                    style={{ "--gem": s.color ?? "var(--muted)" } as React.CSSProperties}
                    disabled={s.fixed}
                    onClick={() => onSlot({ group: g.index, gem: i + 1, current: { name: s.name, support: s.support }, taken })}
                    onContextMenu={(e) =>
                      ctx.open(
                        e,
                        s.fixed
                          ? []
                          : [
                              { label: "Change support…", onClick: () => onSlot({ group: g.index, gem: i + 1, current: { name: s.name, support: s.support }, taken }) },
                              {
                                label: s.enabled ? "Disable" : "Enable",
                                onClick: () => void store.mutate("Updating the gem…", () => api.setGem(g.index, i + 1, { enabled: !s.enabled })),
                              },
                              { label: "Remove", danger: true, separated: true, onClick: () => void store.mutate("Removing the gem…", () => api.removeGem(g.index, i + 1)) },
                            ],
                      )
                    }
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
                    onContextMenu={(e) => ctx.open(e, [{ label: "Add a support…", onClick: () => onSlot({ group: g.index, support: true, taken }) }])}
                    title="Add a support gem"
                    aria-label="Add a support gem"
                  >
                    <span className="support-slot-plus" aria-hidden>+</span>
                    <span className="support-slot-name">Support</span>
                  </button>
                ))}
            </div>
            <div className="skill-side">
              {d !== undefined && d > 0 ? (
                <>
                  <span className="skill-side-dps num">{fmt(d)}</span>
                  <span className="skill-side-sub">DPS{share >= 0.005 && rowsWithDps > 1 ? ` · ${Math.round(share * 100)}% of all` : ""}</span>
                </>
              ) : (
                <span className="skill-side-sub">{g.source ? "item / tree" : category(g, active, d) === "buff" ? "aura / buff" : "no damage"}</span>
              )}
              {active && !active.support && (g.fullDPS || (d ?? 0) > 0) && (
                <button
                  className={`fulldps-toggle ${g.fullDPS ? "on" : ""}`}
                  aria-pressed={g.fullDPS}
                  title={g.fullDPS ? "Counted in Full DPS (fDPS): click to remove" : "Add this group to Full DPS (fDPS)"}
                  onClick={() => void store.mutate("Updating Full DPS…", () => api.setGroup(g.index, { fullDPS: !g.fullDPS }))}
                >
                  {g.fullDPS ? "fDPS" : "+ fDPS"}
                </button>
              )}
            </div>
          </div>
        );
        const cat = category(g, active, d);
        const prev = shownCats.at(-1);
        if (prev === cat) return row;
        shownCats.push(cat);
        return [
          <h3 key={`h-${cat}`} className="skill-section">
            {CATEGORY_LABEL[cat]}
          </h3>,
          row,
        ];
      })}
      {ctx.menu}
      {onAdd && (
        <button className="skill-card add-card" onClick={onAdd}>
          <span className="gem-icon-box empty" />
          <span className="muted">Add a skill…</span>
        </button>
      )}
    </div>
  );
}

type Category = "damage" | "buff" | "other" | "off";
const CATEGORY_ORDER: Category[] = ["damage", "buff", "other", "off"];
const CATEGORY_LABEL: Record<Category, string> = { damage: "Damage", buff: "Auras and buffs", other: "Other skills", off: "Disabled" };
const activeOf = (g: api.SkillGroup) => g.gems.find((x) => !x.support) ?? g.gems[0];
/** Where a group goes on the Skills page: disabled, dealing damage (the engine's DPS), a persistent buff, or other */
function category(g: api.SkillGroup, active: api.Gem | undefined, dps: number | undefined): Category {
  if (!g.enabled) return "off";
  if ((dps ?? 0) > 0) return "damage";
  const t = `${active?.tags ?? ""},${active?.gemType ?? ""}`;
  if (/Persistent|Aura|Buff|Herald|Banner|Reservation/i.test(t)) return "buff";
  return "other";
}

/** Weapon sets the group is used in: "I", "II" (and "III" with a third set), as PoB's Set boxes. */
function WeaponSets({ g }: { g: api.SkillGroup }) {
  const store = useStore();
  const w = g.weaponSets!;
  const fixed = w.locked || w.forcedBoth;
  const why = w.forcedBoth
    ? "This skill reserves Spirit: it is used in every weapon set."
    : w.locked
      ? "Granted by a weapon: used only in that weapon's set."
      : "";
  // A third set only with "Gain an additional Weapon Set" (PoB 1.0)
  const count = w.count === 3 ? 3 : 2;
  const ons = [w.set1, w.set2, w.set3 !== false];
  const valids = [w.valid1, w.valid2, w.valid3 !== false];
  const roman = (n: number) => "I".repeat(n);
  const button = (set: 1 | 2 | 3) => {
    const on = ons[set - 1];
    const valid = valids[set - 1];
    const other = ons.slice(0, count).some((v, i) => v && i !== set - 1);
    const title = !valid
      ? `The weapons of set ${roman(set)} cannot use this skill`
      : fixed
        ? why
        : on
          ? other
            ? `Used with weapon set ${roman(set)}: click to stop`
            : "A skill must be used in at least one weapon set"
          : `Also use it with weapon set ${roman(set)}`;
    return (
      <button
        key={set}
        className={`ws-set ws${set} ${on ? "on" : ""} ${valid ? "" : "invalid"}`}
        aria-pressed={on}
        disabled={fixed || (on && !other)}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          void store.mutate("Changing weapon sets…", () => api.setGroup(g.index, { [`set${set}`]: !on }));
        }}
      >
        {roman(set)}
      </button>
    );
  };
  return (
    <span className="ws-sets" title={fixed ? why : "Weapon sets this skill is used in"}>
      {([1, 2, 3] as const).slice(0, count).map(button)}
    </span>
  );
}

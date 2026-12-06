// Skills page: gem groups, main skill, levels and quality, DPS of each group computed by the engine.
// Clicking a gem opens the gem picker (search, list, DPS gain on hover); "Add a gem" opens it for the group.
import { useEffect, useState } from "react";
import { useStore } from "../store";
import * as api from "../api";
import { usePageData, useSkillDps } from "../hooks";
import { Modal, confirmAction } from "../components/ui";
import { hoverTip } from "../components/hovertip";
import { SkillCards } from "../components/SkillCards";
import { SpriteIcon } from "../components/sprites";
import { FOCUS_EVENT, takeFocus } from "../nav";
import { GemPicker, type GemPickerRequest } from "../components/GemPicker";
import { SetPicker } from "../components/LoadoutPicker";

export function SkillsPage() {
  const store = useStore();
  const { data, error } = usePageData(api.getSkills);
  const dps = useSkillDps();
  // Group shown in the pop-up editor (null = closed). Another tab (optimizer, Dashboard) can ask for a group and a gem.
  const [open, setOpen] = useState<number | null>(() => takeFocus("skills")?.group ?? null);
  const [flash, setFlash] = useState<string | undefined>();
  const [pasting, setPasting] = useState(false);
  // Support slot clicked on a group's row: the gem picker, on the supports that fit
  const [slotPicker, setSlotPicker] = useState<GemPickerRequest | null>(null);
  useEffect(() => {
    const on = () => {
      const f = takeFocus("skills");
      if (!f) return;
      setOpen(f.group);
      setFlash(f.gem);
    };
    window.addEventListener(FOCUS_EVENT, on);
    return () => window.removeEventListener(FOCUS_EVENT, on);
  }, []);

  if (error) return <div className="page-inner neg">{error}</div>;
  if (!data) return <div className="page-inner muted">Loading…</div>;
  const group = open ? data.groups[open - 1] : undefined;
  const newGroup = async () => {
    const r = await store.mutate("New group…", () => api.addGroup());
    if (r) setOpen(r.index);
  };

  return (
    <div className="page-inner">
      <div className="page-head">
        <h2>Skills</h2>
        <div className="row-actions">
          <SetPicker kind="skills" label="Skill set" />
          <button className="btn" onClick={() => setPasting(true)}>
            Paste gems
          </button>
          <button className="btn primary" onClick={newGroup}>
            New group
          </button>
        </div>
      </div>

      <section className="card main-skill-card">
        <MainSkillCard main={data.main} groups={data.groups} />
      </section>
      <SkillCards
        groups={data.groups}
        mainGroup={data.main.group}
        dps={dps}
        selected={open ?? undefined}
        onSelect={(i) => (setOpen(i), setFlash(undefined))}
        onAdd={newGroup}
        onSlot={setSlotPicker}
      />
      {slotPicker && <GemPicker req={slotPicker} onClose={() => setSlotPicker(null)} />}

      {group && (
        <Modal title={group.displayLabel || group.label || `Group ${group.index}`} onClose={() => setOpen(null)} wide>
          <GroupEditor key={group.index} group={group} flash={flash} onDeleted={() => setOpen(null)} />
        </Modal>
      )}
      {pasting && (
        <PasteModal
          onClose={() => setPasting(false)}
          onDone={(i) => {
            setPasting(false);
            setOpen(i);
          }}
        />
      )}
    </div>
  );
}

export function MainSkillCard({ main, groups }: { main: api.MainSkill; groups: api.SkillGroup[] }) {
  const store = useStore();
  const g = groups[main.group - 1];
  const set = (args: Parameters<typeof api.setMainSkill>[0]) => store.mutate("Main skill…", () => api.setMainSkill(args));
  if (!g) return null;
  return (
    <div className="main-skill">
      <div className="toolbar">
        <label className="field">
          <span>Main skill</span>
          <select value={main.group} onChange={(e) => set({ group: Number(e.target.value) })}>
            {groups.map((x) => (
              <option key={x.index} value={x.index}>
                {x.displayLabel || x.label || `Group ${x.index}`}
              </option>
            ))}
          </select>
        </label>
        {g.activeSkills.length > 1 && (
          <label className="field">
            <span>Active skill</span>
            <select value={main.skill ?? 1} onChange={(e) => set({ skill: Number(e.target.value) })}>
              {g.activeSkills.map((s, i) => (
                <option key={i} value={i + 1}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
        {main.statSets && main.statSets.length > 1 && (
          <label className="field">
            <span>Calculated effect</span>
            <select value={main.statSet ?? 1} onChange={(e) => set({ statSet: Number(e.target.value) })}>
              {main.statSets.map((s) => (
                <option key={s.index} value={s.index}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {main.parts && (
          <label className="field">
            <span>Part</span>
            <select value={main.part ?? 1} onChange={(e) => set({ part: Number(e.target.value) })}>
              {main.parts.map((s) => (
                <option key={s.index} value={s.index}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {main.stages !== undefined && (
          <label className="field">
            <span>Stages</span>
            <input
              key={`${main.group}:${main.stages}`}
              type="number"
              min={1}
              defaultValue={main.stages}
              onBlur={(e) => {
                const n = Number(e.target.value);
                if (n >= 1 && n !== main.stages) void set({ stages: n });
              }}
            />
          </label>
        )}
        {main.minions && main.minions.length > 0 && (
          <label className="field">
            <span>Minion</span>
            <select value={main.minion} onChange={(e) => set({ minion: e.target.value })}>
              {main.minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {main.minionSkills && main.minionSkills.length > 0 && (
          <label className="field">
            <span>Minion skill</span>
            <select value={main.minionSkill ?? 1} onChange={(e) => set({ minionSkill: Number(e.target.value) })}>
              {main.minionSkills.map((m) => (
                <option key={m.index} value={m.index}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

function GroupEditor({ group, flash, onDeleted }: { group: api.SkillGroup; flash?: string; onDeleted?: () => void }) {
  const store = useStore();
  const [label, setLabel] = useState(group.label);
  const [picker, setPicker] = useState<GemPickerRequest | null>(null);
  const supportNames = group.gems.filter((g) => g.support).map((g) => g.name);
  const editGem = (i: number, args: Parameters<typeof api.setGem>[2]) => store.mutate("Updating the gem…", () => api.setGem(group.index, i + 1, args));
  return (
    <div className="group-editor">
      <div className="toolbar">
        <label className="field grow">
          <span>Group name</span>
          <input
            value={label}
            placeholder={group.displayLabel}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => label !== group.label && store.mutate("Renaming the group…", () => api.setGroup(group.index, { label }))}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={group.enabled}
            onChange={(e) => {
              const on = e.target.checked;
              void store.mutate("Updating the group…", () => api.setGroup(group.index, { enabled: on }));
            }}
          />{" "}
          Enabled
        </label>
        <label className="check" title="Count this group in the total DPS (Full DPS)">
          <input
            type="checkbox"
            checked={group.fullDPS}
            onChange={(e) => {
              const on = e.target.checked;
              void store.mutate("Updating the group…", () => api.setGroup(group.index, { fullDPS: on }));
            }}
          />{" "}
          Full DPS
        </label>
        {!group.source && (
          <button
            className="btn small ghost danger"
            onClick={async () => {
              if (await confirmAction("Delete this skill group?", { confirm: "Delete" })) void store.mutate("Deleting the group…", () => api.deleteGroup(group.index)).then((r) => r !== undefined && onDeleted?.());
            }}
          >
            Delete group
          </button>
        )}
      </div>
      <table className="grid gems">
        <thead>
          <tr>
            <th>Gem</th>
            <th className="num">Level</th>
            <th className="num">Quality</th>
            <th>Enabled</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {group.gems.map((gem, i) => (
            <tr key={i} className={`${gem.enabled ? "" : "off"} ${flash && gem.name === flash ? "flash" : ""}`}>
              <td>
                {gem.icon ? (
                  <SpriteIcon sprite={gem.icon} size={22} className="gem-mini" />
                ) : (
                  <span className="dot" style={{ background: gem.color ?? "var(--muted)" }} />
                )}
                <button
                  className={`gem-name-btn ${gem.support ? "support-name" : "active-name"}`}
                  disabled={gem.fixed}
                  title={gem.fixed ? undefined : "Change this gem"}
                  onClick={() => setPicker({ group: group.index, gem: i + 1, current: { name: gem.name, support: gem.support }, taken: supportNames })}
                  {...hoverTip(
                    `gem:${group.index}:${i}:${gem.name}:${gem.level}:${gem.quality}`,
                    () => api.gemTooltip({ group: group.index, gem: i + 1 }),
                    gem.icon ? <SpriteIcon sprite={gem.icon} size={56} /> : undefined,
                  )}
                >
                  {gem.name}
                </button>
                {gem.err && <div className="neg small">{gem.err}</div>}
              </td>
              <td className="num">
                <StepNumber value={gem.level} min={1} max={(gem.maxLevel ?? 20) + 5} onCommit={(v) => editGem(i, { level: v })} disabled={gem.fixed} />
              </td>
              <td className="num">
                <StepNumber value={gem.quality} min={0} max={23} onCommit={(v) => editGem(i, { quality: v })} disabled={gem.fixed} />
              </td>
              <td>
                <input type="checkbox" checked={gem.enabled} onChange={(e) => editGem(i, { enabled: e.target.checked })} />
              </td>
              <td>
                {!gem.fixed && (
                  <button className="btn ghost small" title="Remove" aria-label={`Remove ${gem.name}`} onClick={() => store.mutate("Removing the gem…", () => api.removeGem(group.index, i + 1))}>
                    ✕
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row-actions">
        <button className="btn" onClick={() => setPicker({ group: group.index, taken: supportNames })}>
          Add a gem
        </button>
      </div>
      {picker && <GemPicker req={picker} onClose={() => setPicker(null)} />}
    </div>
  );
}

function StepNumber({ value, min, max, onCommit, disabled }: { value: number; min: number; max: number; onCommit: (v: number) => void; disabled?: boolean }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  const commit = (v: number) => {
    const n = Math.min(max, Math.max(min, Math.round(v)));
    if (n !== value) onCommit(n);
    else setTxt(String(value));
  };
  return (
    <span className="stepper">
      <button className="btn ghost small" disabled={disabled || value <= min} onClick={() => commit(value - 1)}>
        −
      </button>
      <input
        value={txt}
        disabled={disabled}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => commit(Number(txt) || value)}
        onKeyDown={(e) => e.key === "Enter" && commit(Number(txt) || value)}
      />
      <button className="btn ghost small" disabled={disabled || value >= max} onClick={() => commit(value + 1)}>
        +
      </button>
    </span>
  );
}

function PasteModal({ onClose, onDone }: { onClose: () => void; onDone: (index: number) => void }) {
  const store = useStore();
  const [txt, setTxt] = useState("");
  return (
    <Modal title="Paste gems" onClose={onClose}>
      <p className="muted small">Type one gem per line as name level/quality (for example Fireball 20/0), or paste a group copied in PoB.</p>
      <textarea
        className="paste-area"
        rows={8}
        value={txt}
        onChange={(e) => setTxt(e.target.value)}
        placeholder={"Fireball 20/0  1\nFire Penetration I 1/0  1"}
        autoFocus
      />
      <div className="row-actions">
        <span className="grow" />
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!txt.trim()}
          onClick={async () => {
            const r = await store.mutate("Adding the group…", () => api.addGroup(txt));
            if (r) onDone(r.index);
          }}
        >
          Add group
        </button>
      </div>
    </Modal>
  );
}
